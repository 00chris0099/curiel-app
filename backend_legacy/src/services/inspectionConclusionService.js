const { createHash, randomUUID } = require('node:crypto');
const config = require('../config');
const { prisma } = require('../lib/databases');
const { AppError } = require('../middlewares/errorHandler');
const { assertReportAccess } = require('../middlewares/inspectionPermissions');
const { buildConclusionEvidence, conclusionHighlights, fieldSelection } = require('../pdf/inspectionConclusionDraft');
const { assertReportTextLimits, normalizeReportText, summaryFields } = require('../utils/reportTextLimits');
const { scheduleReportPreparation, wakeReportPreparation } = require('./reportPreparation');
const { writeConclusion } = require('./openRouterConclusion');
const logger = require('../utils/logger');

const REVIEW = 'lista_revision';
const enabled = () => Boolean(config.conclusions?.openRouterEnabled && config.conclusions.openRouterKey);
const whereId = inspectionId => ({ inspectionId });
const draftKey = (inspectionId, sourceVersion) => ({ inspectionId_sourceVersion: { inspectionId, sourceVersion } });
let timer;
let running = false;

async function readEvidence(db, inspectionId) {
    const findings = await db.inspectionObservation.findMany({ where: whereId(inspectionId), select: fieldSelection });
    return buildConclusionEvidence(findings);
}

async function scheduleConclusionDraft(tx, inspectionId, evidence) {
    if (!enabled() || !evidence.buckets.length) return;
    await tx.inspectionConclusionDraft.createMany({
        data: { inspectionId, sourceVersion: evidence.sourceVersion, selection: [] }, skipDuplicates: true,
    });
}

function viewDraft(evidence, row, currentConclusion) {
    const same = row?.sourceVersion === evidence.sourceVersion;
    const ready = same && row.status === 'ready';
    const selection = ready ? row.selection ?? [] : [];
    const revision = createHash('sha256').update(JSON.stringify([evidence.sourceVersion, selection, currentConclusion])).digest('hex');
    return {
        revision,
        status: same && enabled() && !ready ? row.status : 'ready',
        source: ready && row.usedAi ? 'ai' : 'local',
        reviewed: ready && Boolean(row.approvedAt),
        canPrepare: !same && enabled() && evidence.buckets.length > 0,
        suggestedConclusion: (ready && row.usedAi && row.selection?.conclusion) || evidence.general,
        currentConclusion,
        highlights: conclusionHighlights(evidence, selection),
    };
}

function assertReview(inspection, actor) {
    if (!inspection) throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
    assertReportAccess(inspection, actor);
    if (inspection.status !== REVIEW) throw new AppError('La conclusión se revisa antes de finalizar la inspección.', 409, 'REVIEW_REQUIRED');
}

async function readDraft(db, inspectionId, evidence) {
    const where = whereId(inspectionId);
    const input = evidence || await readEvidence(db, inspectionId);
    const [row, summary] = await Promise.all([
        db.inspectionConclusionDraft.findUnique({ where: draftKey(inspectionId, input.sourceVersion) }),
        db.inspectionSummary.findUnique({ where, select: { generalConclusion: true } }),
    ]);
    return { evidence: input, row, currentConclusion: summary?.generalConclusion ?? '' };
}

async function getConclusionDraft(inspection, actor) {
    assertReview(inspection, actor);
    const { evidence, row, currentConclusion } = await readDraft(prisma.inspecciones, inspection.id);
    return viewDraft(evidence, row, currentConclusion);
}

async function lockReview(tx, id, actor) {
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id}::uuid FOR UPDATE`;
    assertReview(await tx.inspection.findUnique({ where: { id } }), actor);
    if (!actor.isMasterAdmin && !['admin', 'arquitecto'].includes(actor.userRole)) {
        throw new AppError('No tienes permisos para revisar la conclusión del informe.', 403, 'FORBIDDEN');
    }
}

async function prepareConclusionDraft(id, actor) {
    const view = await prisma.inspecciones.$transaction(async tx => {
        await lockReview(tx, id, actor);
        const evidence = await readEvidence(tx, id);
        await scheduleConclusionDraft(tx, id, evidence);
        const { row, currentConclusion } = await readDraft(tx, id, evidence);
        return viewDraft(evidence, row, currentConclusion);
    });
    wakeConclusionDrafts();
    return view;
}

async function saveReviewedConclusion(id, actor, { revision, generalConclusion }) {
    const view = await prisma.inspecciones.$transaction(async tx => {
        await lockReview(tx, id, actor);
        const evidence = await readEvidence(tx, id);
        await tx.$queryRaw`SELECT inspection_id FROM inspection_conclusion_drafts WHERE inspection_id = ${id}::uuid AND source_version = ${evidence.sourceVersion} FOR UPDATE`;
        const { row, currentConclusion } = await readDraft(tx, id, evidence);
        const current = viewDraft(evidence, row, currentConclusion);
        if (current.revision !== revision) throw new AppError('Cambió la propuesta o el informe. Vuelve a consultar antes de guardar.', 409, 'CONCLUSION_CHANGED');
        const changes = { generalConclusion: normalizeReportText(generalConclusion) };
        if (!changes.generalConclusion) throw new AppError('Escribe una conclusión antes de guardarla.', 422, 'CONCLUSION_REQUIRED');
        assertReportTextLimits({ generalConclusion: summaryFields.generalConclusion }, changes, { generalConclusion: currentConclusion });
        if (current.reviewed && changes.generalConclusion === currentConclusion) return current;
        await tx.inspectionSummary.update({ where: whereId(id), data: changes });
        const same = row?.sourceVersion === evidence.sourceVersion && row.status === 'ready';
        const fields = { status: 'ready', dueAt: new Date(),
            selection: same ? row.selection ?? [] : [], usedAi: same && row.usedAi, approvedAt: new Date() };
        const accepted = await tx.inspectionConclusionDraft.upsert({ where: draftKey(id, evidence.sourceVersion), update: fields,
            create: { inspectionId: id, sourceVersion: evidence.sourceVersion, ...fields } });
        await scheduleReportPreparation(tx, id, randomUUID());
        return viewDraft(evidence, accepted, changes.generalConclusion);
    });
    wakeReportPreparation();
    return view;
}

async function processConclusionDrafts() {
    if (running || !enabled()) return;
    running = true;
    try {
        const db = prisma.inspecciones;
        const drafts = db.inspectionConclusionDraft;
        const dueAt = { lte: new Date() };
        // A worker can die after handing off the HTTP request. Recover locally,
        // never send that same version again just because the worker restarted.
        await drafts.updateMany({ where: { status: 'processing', dueAt },
            data: { status: 'ready', usedAi: false, selection: [] } });
        const job = await drafts.findFirst({ where: { status: 'pending', dueAt }, orderBy: [{ dueAt: 'asc' }, { inspectionId: 'asc' }] });
        if (!job) return;
        const fields = { inspectionId: job.inspectionId, sourceVersion: job.sourceVersion };
        const claim = await drafts.updateMany({ where: { ...fields, status: 'pending' },
            data: { status: 'processing', dueAt: new Date(Date.now() + 45_000) } });
        if (!claim.count) return;
        const inspection = await db.inspection.findUnique({ where: { id: job.inspectionId }, select: { status: true, clientName: true, clientEmail: true, address: true, projectName: true } });
        const evidence = inspection?.status === REVIEW ? await readEvidence(db, job.inspectionId) : null;
        const conclusion = evidence?.sourceVersion === job.sourceVersion
            ? await writeConclusion(evidence, config.conclusions.openRouterKey,
                [inspection.clientName, inspection.clientEmail, inspection.address, inspection.projectName]) : null;
        const applied = await db.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${job.inspectionId}::uuid FOR UPDATE`;
            const saved = await tx.inspectionConclusionDraft.updateMany({ where: { ...fields, status: 'processing' },
                data: { status: 'ready', selection: conclusion ? { conclusion } : [], usedAi: Boolean(conclusion) } });
            if (!saved.count || !conclusion) return false;
            const current = await tx.inspection.findUnique({ where: { id: job.inspectionId }, select: { status: true } });
            if (current?.status !== REVIEW) return false;
            // Only the automatic summary is replaced; whatever a person wrote stays.
            const replaced = await tx.inspectionSummary.updateMany({
                where: { inspectionId: job.inspectionId, generalConclusion: evidence.general }, data: { generalConclusion: conclusion } });
            if (replaced.count) await scheduleReportPreparation(tx, job.inspectionId, randomUUID());
            return replaced.count > 0;
        });
        if (applied) wakeReportPreparation();
    } finally {
        running = false;
    }
}

function wakeConclusionDrafts() {
    if (timer) void processConclusionDrafts().catch(() => logger.warn('No se pudo consultar la cola de conclusiones'));
}

function startConclusionDrafts() {
    if (timer || !enabled()) return;
    timer = setInterval(wakeConclusionDrafts, 5_000);
    timer.unref();
    wakeConclusionDrafts();
}

function stopConclusionDrafts() { clearInterval(timer); timer = undefined; }

module.exports = { readEvidence, scheduleConclusionDraft, getConclusionDraft, prepareConclusionDraft, saveReviewedConclusion,
    processConclusionDrafts, wakeConclusionDrafts, startConclusionDrafts, stopConclusionDrafts };

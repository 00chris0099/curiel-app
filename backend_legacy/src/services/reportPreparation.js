const { randomUUID } = require('node:crypto');
const { prisma } = require('../lib/databases');
const { AppError } = require('../middlewares/errorHandler');
const { assertReportAccess } = require('../middlewares/inspectionPermissions');
const inspectionReportService = require('./inspectionReportService');
const reportJobQueue = require('./reportJobQueue');
const logger = require('../utils/logger');

const REVIEW = 'lista_revision';
const ACTIVE = ['pending', 'processing'];
const MAX_ATTEMPTS = 3;
const POLL_MS = 8_000;
const LEASE_MS = 120_000;
const after = (delay) => new Date(Date.now() + delay);
let timer;
let running = false;

function scheduleReportPreparation(tx, inspectionId, submissionId) {
    const fields = { submissionId, status: 'pending', attempts: 0, nextAttempt: new Date(), version: null };
    return tx.inspectionReportPreparation.upsert({
        where: { inspectionId }, create: { inspectionId, ...fields }, update: fields
    });
}

async function getReportPreparation(inspection) {
    if (inspection.status !== REVIEW) return { status: 'idle' };
    const job = await prisma.inspecciones.inspectionReportPreparation.findUnique({ where: { inspectionId: inspection.id } });
    if (!job) return { status: 'idle' };
    if (job.status !== 'ready') return { status: job.status };
    const snapshot = await inspectionReportService.loadSnapshot(inspection);
    if (job.version !== snapshot.version || !await inspectionReportService.findExport(snapshot, 'pdf')) return { status: 'idle' };
    return { status: 'ready', version: job.version };
}

async function retryReportPreparation(inspection, actor) {
    const status = await getReportPreparation(inspection);
    if (status.status === 'ready') return status;
    const data = await prisma.inspecciones.$transaction(async (tx) => {
        const inspectionId = inspection.id;
        await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
        const current = await tx.inspection.findUnique({ where: { id: inspectionId } });
        if (!current) throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
        assertReportAccess(current, actor);
        if (current.status !== REVIEW) {
            throw new AppError('La inspección debe estar en revisión para preparar el borrador', 409, 'REVIEW_REQUIRED');
        }
        const job = await tx.inspectionReportPreparation.findUnique({ where: { inspectionId } });
        if (job && ACTIVE.includes(job.status)) return { status: job.status };
        await scheduleReportPreparation(tx, inspectionId, randomUUID());
        return { status: 'pending' };
    });
    wakeReportPreparation();
    return data;
}

async function processReportPreparations() {
    if (running) return;
    running = true;
    try {
        const db = prisma.inspecciones;
        const jobs = db.inspectionReportPreparation;
        const due = { lte: new Date() };
        const job = await jobs.findFirst({
            where: { status: { in: ACTIVE }, nextAttempt: due },
            orderBy: [{ nextAttempt: 'asc' }, { inspectionId: 'asc' }]
        });
        if (!job) return;
        const { inspectionId, submissionId } = job;
        const attempts = job.attempts + 1;
        const owner = { inspectionId, submissionId, status: 'processing', attempts };
        const claimed = await jobs.updateMany({
            where: { inspectionId, submissionId, status: job.status, attempts: job.attempts, nextAttempt: due },
            data: { status: 'processing', attempts, nextAttempt: after(LEASE_MS) }
        });
        if (!claimed.count) return;
        // A worker that exits mid-render leaves a recoverable claim. Keep it alive while Chromium or the export queue is busy.
        const renew = setInterval(() => {
            void jobs.updateMany({ where: owner, data: { nextAttempt: after(LEASE_MS) } })
                .catch(() => logger.warn('No se pudo renovar la preparación del PDF', { inspectionId }));
        }, LEASE_MS / 4);
        renew.unref();
        try {
            const inspection = await db.inspection.findUnique({ where: { id: inspectionId } });
            if (inspection?.status !== REVIEW) {
                await jobs.deleteMany({ where: owner });
                return;
            }
            const snapshot = await inspectionReportService.loadSnapshot(inspection);
            if (!await inspectionReportService.findExport(snapshot, 'pdf')) {
                if (job.attempts >= MAX_ATTEMPTS) {
                    await jobs.updateMany({ where: owner, data: { status: 'failed', attempts: job.attempts } });
                    return;
                }
                reportJobQueue.forgetCompleted(inspectionId, snapshot.version, 'pdf');
                const result = await inspectionReportService.queueExport(snapshot, 'pdf', { retry: true }).done;
                if (result.status !== 'completed' || !await inspectionReportService.findExport(snapshot, 'pdf')) {
                    throw new AppError('El PDF no quedó disponible', 500, 'PDF_EXPORT_FAILED');
                }
            }
            await jobs.updateMany({ where: owner, data: { status: 'ready', version: snapshot.version } });
        } catch (error) {
            const queueFull = error.code === 'REPORT_QUEUE_FULL';
            logger.warn('No se completó la preparación del borrador', { inspectionId, code: error.code || 'PDF_PREPARATION_FAILED', attempts });
            await jobs.updateMany({ where: owner, data: {
                status: queueFull || attempts < MAX_ATTEMPTS ? 'pending' : 'failed',
                attempts: queueFull ? job.attempts : attempts,
                nextAttempt: after(queueFull ? POLL_MS : 10_000 * attempts)
            } });
        } finally {
            clearInterval(renew);
        }
    } finally {
        running = false;
    }
}

function wakeReportPreparation() {
    if (!timer) return;
    void processReportPreparations().catch(() => logger.error('No se pudo consultar la cola de borradores'));
}

function startReportPreparation() {
    if (timer) return;
    timer = setInterval(wakeReportPreparation, POLL_MS);
    timer.unref();
    wakeReportPreparation();
}

function stopReportPreparation() {
    clearInterval(timer);
    timer = undefined;
}

module.exports = { scheduleReportPreparation, getReportPreparation, retryReportPreparation, processReportPreparations, wakeReportPreparation, startReportPreparation, stopReportPreparation };

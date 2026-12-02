const { prisma } = require('../lib/databases');
const { AppError } = require('../middlewares/errorHandler');
const inspectionReportService = require('./inspectionReportService');

const metadata = { version: true, sourceVersion: true, createdAt: true };

function assertFinalized(inspection) {
    if (inspection.status !== 'finalizada') {
        throw new AppError('Solo una inspección finalizada admite una copia histórica.', 409, 'REPORT_REISSUE_REQUIRES_FINAL');
    }
}

async function listReissues(inspection) {
    assertFinalized(inspection);
    const db = prisma.inspecciones;
    const [original, copies] = await Promise.all([
        db.finalInspectionReport.findUnique({ where: { inspectionId: inspection.id }, select: { version: true } }),
        db.inspectionReportReissue.findMany({
            where: { inspectionId: inspection.id }, select: metadata, orderBy: [{ createdAt: 'desc' }, { version: 'desc' }]
        })
    ]);
    return { origin: original ? 'archived' : 'reconstructed', copies };
}

async function createReissue(inspection, userId) {
    assertFinalized(inspection);
    // loadSnapshot prefers the approved snapshot. For pre-archive inspections it reads only stored inspection data.
    const source = await inspectionReportService.loadSnapshot(inspection);
    const snapshot = inspectionReportService.buildReissueSnapshot(source);
    const copies = prisma.inspecciones.inspectionReportReissue;
    const { version, report } = snapshot;
    const key = { inspectionId: inspection.id, version };
    const saved = await copies.createMany({
        data: { ...key, sourceVersion: report.reissue.sourceVersion, snapshot: JSON.parse(JSON.stringify(report)), createdById: userId },
        skipDuplicates: true
    });
    const copy = await copies.findUniqueOrThrow({ where: { inspectionId_version: key }, select: metadata });
    return { copy, created: saved.count === 1, snapshot };
}

async function loadReissue(inspection, version, { includeSnapshot = true } = {}) {
    assertFinalized(inspection);
    if (typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) {
        throw new AppError('La versión de la copia no es válida.', 400, 'INVALID_REPORT_VERSION');
    }
    const row = await prisma.inspecciones.inspectionReportReissue.findUnique({
        where: { inspectionId_version: { inspectionId: inspection.id, version } },
        select: { version: true, snapshot: includeSnapshot }
    });
    if (!row) throw new AppError('No se encontró esa copia del informe.', 404, 'REPORT_REISSUE_NOT_FOUND');
    return { version: row.version, report: row.snapshot, reissued: true };
}

module.exports = { listReissues, createReissue, loadReissue };

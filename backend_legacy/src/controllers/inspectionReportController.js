const fs = require('fs/promises');
const inspectionReportService = require('../services/inspectionReportService');
const reportJobQueue = require('../services/reportJobQueue');
const { asyncHandler, AppError } = require('../middlewares/errorHandler');
const { createAuditLog } = require('../middlewares/auditLog');
const { buildInspectionReportHtml } = require('../pdf/inspectionReportTemplate');
const { downloadAndSaveToDrive } = require('../services/googleDocsService');
const { getTokens } = require('../services/googleTokenStore');
const { startAuthorization } = require('../services/googleOAuthService');

const versionPattern = /^[\da-f]{64}$/;
const reportTypes = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function requestedVersion(req) {
    const requested = req.query.version;
    if (requested !== undefined && (typeof requested !== 'string' || !versionPattern.test(requested))) {
        throw new AppError('La versión del informe no es válida', 400, 'INVALID_REPORT_VERSION');
    }
    return requested;
}

async function currentSnapshot(req) {
    const requested = requestedVersion(req);
    const snapshot = await inspectionReportService.loadSnapshot(req.inspection);
    if (requested && requested !== snapshot.version) {
        throw new AppError('La inspección cambió. Actualiza la vista previa para descargar la última versión.', 409, 'REPORT_VERSION_CHANGED');
    }
    return snapshot;
}

function jobStatus(job, version) {
    return {
        version,
        status: job?.status || 'idle',
        retries: job?.retries || 0,
        enqueuedAt: job?.enqueuedAt,
        completedAt: job?.completedAt,
        ...(job?.status === 'failed' ? { error: job.error || 'No se pudo generar el informe' } : {}),
    };
}

async function reportForDownload(req, res, format) {
    const snapshot = await currentSnapshot(req);
    const available = await inspectionReportService.findExport(snapshot, format);
    if (available) return { ...available, version: snapshot.version };
    let job = inspectionReportService.queueExport(snapshot, format, { retry: req.query.retry === '1' });
    if (job.status === 'completed' && job.result.path) {
        const exists = await fs.access(job.result.path).then(() => true, () => false);
        if (!exists) {
            reportJobQueue.forgetCompleted(req.params.id, snapshot.version, format, snapshot.archived);
            job = inspectionReportService.queueExport(snapshot, format);
        }
    }
    if (job.status === 'failed') {
        throw new AppError(job.error || 'No se pudo generar el informe', 422, 'REPORT_EXPORT_FAILED');
    }
    if (job.status !== 'completed') {
        res.set({ 'Retry-After': '3', 'X-Report-Version': snapshot.version }).status(202).json({ success: true, data: jobStatus(job, snapshot.version) });
        return null;
    }
    return { ...job.result, version: snapshot.version };
}

const download = (format) => asyncHandler(async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    const result = await reportForDownload(req, res, format);
    if (!result) return;
    await createAuditLog(req.userId, format === 'pdf' ? 'download_inspection_report' : 'download_inspection_report_docx', 'Inspection', req.params.id);
    res.set({ 'Content-Type': reportTypes[format], 'X-Report-Version': result.version });
    return res.download(result.path, result.filename, { cacheControl: false }, (error) => {
        if (error) next(error);
    });
});

const getReportJobStatus = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const format = req.query.format ?? 'pdf';
    if (format !== 'pdf' && format !== 'docx') {
        throw new AppError('Formato de informe inválido', 400, 'INVALID_REPORT_FORMAT');
    }
    const { version, archived } = await inspectionReportService.getExportScope(req.inspection, requestedVersion(req));
    const job = reportJobQueue.getStatus(req.params.id, version, format, archived);
    return res.json({ success: true, data: jobStatus(job, version) });
});

const getReportDelivery = asyncHandler(async (req, res) => {
    const data = await require('../services/finalReportDelivery').getDeliveryStatus(req.params.id);
    res.set('Cache-Control', 'private, no-store').json({ success: true, data });
});

const retryReportDelivery = asyncHandler(async (req, res) => {
    const data = await require('../services/finalReportDelivery').retryDelivery(req.params.id);
    await createAuditLog(req.userId, 'retry_inspection_report_delivery', 'Inspection', req.params.id);
    res.set('Cache-Control', 'private, no-store').status(202).json({ success: true, data });
});

const getReportPreview = asyncHandler(async (req, res) => {
    const snapshot = await currentSnapshot(req);
    const html = buildInspectionReportHtml(snapshot.report, { preview: true, archived: snapshot.archived });
    try {
        inspectionReportService.queueExport(snapshot, 'pdf');
    } catch (error) {
        if (error.code !== 'REPORT_QUEUE_FULL') throw error;
    }
    return res.set({
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; sandbox",
        'Referrer-Policy': 'no-referrer',
        'X-Report-Version': snapshot.version,
        'Content-Type': 'text/html; charset=utf-8',
    }).send(html);
});

const openInGoogleDocs = asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'private, no-store');
    throw new AppError('La creación automática de Google Docs se retiró. Usa Descargar Word para obtener un informe editable.', 410, 'GOOGLE_DOCS_EXPORT_RETIRED');
});

const downloadAndSaveToDriveController = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const userTokens = getTokens(req.userId);
    if (!userTokens) {
        const authUrl = startAuthorization(res, req.userId, req.params.id);
        return res.json({ success: false, requiresAuth: true, data: { authUrl } });
    }
    const report = await reportForDownload(req, res, 'pdf');
    if (!report) return;
    const pdfBuffer = await fs.readFile(report.path);
    await downloadAndSaveToDrive(pdfBuffer, report.filename, userTokens);
    await createAuditLog(req.userId, 'download_and_save_to_drive', 'Inspection', req.params.id);
    return res.attachment(report.filename).type('pdf').send(pdfBuffer);
});

module.exports = {
    downloadInspectionReport: download('pdf'),
    downloadInspectionReportDocx: download('docx'),
    getReportJobStatus,
    getReportDelivery,
    retryReportDelivery,
    getReportPreview,
    openInGoogleDocs,
    downloadAndSaveToDriveController
};

const fs = require('fs/promises');
const Joi = require('joi');
const inspectionReportService = require('../services/inspectionReportService');
const reportJobQueue = require('../services/reportJobQueue');
const { getReportPreparation, retryReportPreparation } = require('../services/reportPreparation');
const { getConclusionDraft, prepareConclusionDraft, saveReviewedConclusion } = require('../services/inspectionConclusionService');
const { listReissues, createReissue, loadReissue } = require('../services/reportReissueService');
const { asyncHandler, AppError } = require('../middlewares/errorHandler');
const { createAuditLog } = require('../middlewares/auditLog');
const { buildInspectionReportHtml } = require('../pdf/inspectionReportTemplate');
const { downloadAndSaveToDrive } = require('../services/googleDocsService');
const { getTokens } = require('../services/googleTokenStore');
const { startAuthorization } = require('../services/googleOAuthService');
const logger = require('../utils/logger');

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
    const snapshot = req.params.reissueVersion
        ? await loadReissue(req.inspection, req.params.reissueVersion)
        : await inspectionReportService.loadSnapshot(req.inspection);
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
            reportJobQueue.forgetCompleted(req.params.id, snapshot.version, format, snapshot.reissued ? 'reissues' : snapshot.archived);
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
    const auditAction = req.params.reissueVersion ? `download_inspection_report_reissue_${format}`
        : format === 'pdf' ? 'download_inspection_report' : 'download_inspection_report_docx';
    await createAuditLog(req.userId, auditAction, 'Inspection', req.params.id, req.params.reissueVersion ? { version: result.version } : null);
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
    const requested = requestedVersion(req);
    const { version, archived, reissued } = req.params.reissueVersion
        ? await loadReissue(req.inspection, req.params.reissueVersion, { includeSnapshot: false })
        : await inspectionReportService.getExportScope(req.inspection, requested);
    if (reissued && requested && version !== requested) {
        throw new AppError('La versión no corresponde a esta copia.', 409, 'REPORT_VERSION_CHANGED');
    }
    const job = reportJobQueue.getStatus(req.params.id, version, format, reissued ? 'reissues' : archived);
    return res.json({ success: true, data: jobStatus(job, version) });
});

const getPreparation = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, data: await getReportPreparation(req.inspection) });
});

const retryPreparation = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const data = await retryReportPreparation(req.inspection, req);
    return res.status(data.status === 'ready' ? 200 : 202).json({ success: true, data });
});

const readConclusion = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store').json({ success: true, data: await getConclusionDraft(req.inspection, req) });
});

const prepareConclusion = asyncHandler(async (req, res) => {
    const data = await prepareConclusionDraft(req.inspection.id, req);
    res.set('Cache-Control', 'private, no-store').status(data.status === 'ready' ? 200 : 202).json({ success: true, data });
});

const conclusionReviewSchema = Joi.object({
    revision: Joi.string().pattern(versionPattern).required(),
    generalConclusion: Joi.string().max(30000).required(),
}).required();

const saveConclusion = asyncHandler(async (req, res) => {
    const { error, value } = conclusionReviewSchema.validate(req.body);
    if (error) throw new AppError('Envía el texto de la conclusión y la versión revisada.', 422, 'VALIDATION_ERROR');
    const data = await saveReviewedConclusion(req.inspection.id, req, value);
    await createAuditLog(req.userId, 'review_inspection_conclusion', 'Inspection', req.inspection.id);
    res.set('Cache-Control', 'private, no-store').json({ success: true, data });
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

const getReportReissues = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, data: await listReissues(req.inspection) });
});

function warmPdf(snapshot) {
    void inspectionReportService.findExport(snapshot, 'pdf').then(available => {
        if (!available) inspectionReportService.queueExport(snapshot, 'pdf');
    }).catch(error => {
        if (error.code !== 'REPORT_QUEUE_FULL') logger.warn('No se pudo adelantar la preparación del PDF', { code: error.code });
    });
}

const createReportReissue = asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { copy, created, snapshot } = await createReissue(req.inspection, req.userId);
    if (created) await createAuditLog(req.userId, 'create_inspection_report_reissue', 'Inspection', req.params.id, { version: copy.version });
    warmPdf(snapshot);
    return res.status(created ? 201 : 200).json({ success: true, data: copy });
});

const getReportPreview = asyncHandler(async (req, res) => {
    const snapshot = await currentSnapshot(req);
    const html = buildInspectionReportHtml(snapshot.report, { preview: true, archived: snapshot.archived });
    warmPdf(snapshot);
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
    getPreparation,
    retryPreparation,
    readConclusion,
    prepareConclusion,
    saveConclusion,
    getReportDelivery,
    retryReportDelivery,
    getReportReissues,
    createReportReissue,
    getReportPreview,
    openInGoogleDocs,
    downloadAndSaveToDriveController
};

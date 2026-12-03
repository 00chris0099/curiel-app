const jwt = require('jsonwebtoken');
const { createHmac } = require('crypto');
const config = require('../config');
const { prisma } = require('../lib/databases');
const { AppError, asyncHandler } = require('../middlewares/errorHandler');
const logger = require('../utils/logger');
const reportFileCache = require('./reportFileCache');
const emailService = require('./emailService');
const { SMTP_CONFIGURATION_FAILURES } = emailService;

const purpose = 'curiel:final-report:v1';
const signingKey = () => createHmac('sha256', config.jwt.secret).update(purpose).digest();
const linkLifetime = 48 * 60 * 60 * 1000;
const maxAttempts = 8;
const lease = 15 * 60 * 1000;
const resendCooldown = 5 * 60 * 1000;

const deliverySelect = {
    deliveryTo: true, attempts: true, nextAttempt: true, completedAt: true, linkExpires: true, lastFailure: true
};

function deliveryStatus(row, now = new Date()) {
    if (!row?.deliveryTo) return { status: 'not_requested', canRetry: false };
    const claimed = row.attempts > 0 && !row.lastFailure && row.nextAttempt > now;
    const status = row.completedAt ? 'sent'
        : SMTP_CONFIGURATION_FAILURES.includes(row.lastFailure) ? 'failed'
        : claimed ? 'sending'
        : row.attempts >= maxAttempts ? 'failed'
        : 'pending';
    return {
        status,
        attempts: row.attempts,
        sentAt: row.completedAt,
        linkExpires: row.completedAt ? row.linkExpires : null,
        nextAttempt: status === 'pending' ? row.nextAttempt : null,
        lastFailure: row.lastFailure,
        canRetry: status === 'failed' || (status === 'sent' && now - row.completedAt >= resendCooldown)
    };
}

const deliveryRecord = (inspectionId) => prisma.inspecciones.finalInspectionReport.findUnique({
    where: { inspectionId }, select: deliverySelect
});

async function getDeliveryStatus(inspectionId) {
    return deliveryStatus(await deliveryRecord(inspectionId));
}

async function retryDelivery(inspectionId) {
    const row = await deliveryRecord(inspectionId);
    const now = new Date();
    if (!deliveryStatus(row, now).canRetry) {
        throw new AppError('No hay un envío que se pueda reintentar ahora', 409, 'REPORT_DELIVERY_RETRY_UNAVAILABLE');
    }
    const changed = await prisma.inspecciones.finalInspectionReport.updateMany({
        where: {
            inspectionId, attempts: row.attempts, completedAt: row.completedAt,
            nextAttempt: row.nextAttempt, lastFailure: row.lastFailure
        },
        data: { attempts: 0, completedAt: null, nextAttempt: now, lastFailure: null }
    });
    if (!changed.count) throw new AppError('El estado del envío cambió. Vuelve a consultarlo.', 409, 'REPORT_DELIVERY_RETRY_UNAVAILABLE');
    return getDeliveryStatus(inspectionId);
}

function makeLink(row, linkExpires) {
    const token = jwt.sign({
        sub: row.inspectionId, ver: row.version, exp: Math.floor(linkExpires.getTime() / 1000)
    }, signingKey(), { algorithm: 'HS256', audience: purpose, noTimestamp: true });
    const url = new URL('/api/' + config.server.apiVersion + '/public/final-report', config.urls.backend);
    if (url.protocol !== 'https:') throw new Error('PUBLIC_HTTPS_REQUIRED');
    url.searchParams.set('token', token);
    return url.toString();
}

const downloadFinalReport = asyncHandler(async (req, res, next) => {
    res.set({
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
    });
    const unavailable = new AppError('El enlace del informe es inválido o ha vencido', 404, 'REPORT_LINK_INVALID');
    let claims;
    try {
        if (typeof req.query.token !== 'string' || req.query.token.length > 600) throw unavailable;
        claims = jwt.verify(req.query.token, signingKey(), { algorithms: ['HS256'], audience: purpose });
    } catch {
        throw unavailable;
    }
    if (typeof claims.sub !== 'string' || !/^[a-f\d-]{36}$/i.test(claims.sub)
        || typeof claims.ver !== 'string' || !/^[a-f\d]{64}$/.test(claims.ver)) throw unavailable;
    const row = await prisma.inspecciones.finalInspectionReport.findUnique({
        where: { inspectionId: claims.sub },
        select: { version: true, linkExpires: true, deliveryTo: true }
    });
    if (!row?.deliveryTo || row.version !== claims.ver || !row.linkExpires
        || row.linkExpires <= new Date() || Math.floor(row.linkExpires.getTime() / 1000) !== claims.exp) throw unavailable;
    const file = await reportFileCache.find(claims.sub, claims.ver, 'pdf', true);
    if (!file) throw new AppError('El informe no está disponible temporalmente', 503, 'REPORT_FILE_UNAVAILABLE');
    res.type('pdf').download(file, 'Informe de inspección.pdf', { cacheControl: false }, error => { if (error) next(error); });
});

async function archivePdf(row) {
    const existing = await reportFileCache.find(row.inspectionId, row.version, 'pdf', true);
    if (existing) return;
    const reportService = require('./inspectionReportService');
    const job = await reportService.queueExport({ report: row.snapshot, version: row.version, archived: true }, 'pdf', { retry: true }).done;
    if (job.status !== 'completed') throw new Error('PDF_EXPORT_FAILED');
    if (!await reportFileCache.find(row.inspectionId, row.version, 'pdf', true)) {
        throw new Error('PDF_ARCHIVE_PENDING');
    }
}

async function processFinalReports(now = new Date()) {
    const reports = prisma.inspecciones.finalInspectionReport;
    const rows = await reports.findMany({
        where: { completedAt: null, nextAttempt: { lte: now }, attempts: { lt: maxAttempts },
            OR: [{ lastFailure: null }, { lastFailure: { notIn: SMTP_CONFIGURATION_FAILURES } }] },
        orderBy: [{ nextAttempt: 'asc' }, { inspectionId: 'asc' }],
        take: 4,
    });
    for (const row of rows) {
        const attempts = row.attempts + 1;
        const claimUntil = new Date(Date.now() + lease);
        const claim = await reports.updateMany({
            where: { inspectionId: row.inspectionId, attempts: row.attempts, completedAt: null, nextAttempt: { lte: now } },
            data: { nextAttempt: claimUntil, attempts, lastFailure: null }
        });
        if (!claim.count) continue;
        const claimed = { inspectionId: row.inspectionId, attempts, completedAt: null, nextAttempt: claimUntil };
        try {
            await archivePdf(row);
            if (row.deliveryTo) {
                const expires = row.attempts > 0 && row.linkExpires > new Date(Date.now() + lease)
                    ? row.linkExpires : new Date(Date.now() + linkLifetime);
                const link = makeLink(row, expires);
                const active = await reports.updateMany({ where: claimed, data: { linkExpires: expires } });
                if (!active.count) continue;
                const { isDepaInspectLayout, DEPAINSPECT_NAME } = require('../pdf/inspectionReportTemplateHtml');
                const brand = isDepaInspectLayout(row.snapshot?.layoutVersion) ? DEPAINSPECT_NAME : 'CURIEL';
                const result = await emailService.sendEmail({
                    to: row.deliveryTo, subject: `Tu informe de inspección ${brand}`,
                    text: 'Tu informe de inspección está listo. Descárgalo con este enlace privado (vence en 48 horas y no debes compartirlo):\n\n' + link,
                    messageId: '<informe-' + row.inspectionId + '-' + expires.getTime() + '@' + new URL(config.urls.backend).hostname + '>'
                });
                if (!result.success || result.dryRun) throw new Error(result.code || 'SMTP_NOT_DELIVERED');
            }
            await reports.updateMany({
                where: claimed,
                data: { completedAt: new Date(), lastFailure: null }
            });
        } catch (error) {
            const lastFailure = [...SMTP_CONFIGURATION_FAILURES, 'SMTP_NOT_DELIVERED', 'PUBLIC_HTTPS_REQUIRED', 'PDF_EXPORT_FAILED', 'PDF_ARCHIVE_PENDING']
                .includes(error.message) ? error.message : 'DELIVERY_RETRY';
            await reports.updateMany({
                where: claimed,
                data: { lastFailure, nextAttempt: new Date(Date.now() + Math.min(6 * 60, 2 ** attempts) * 60 * 1000) }
            });
            logger.warn('Informe final pendiente de procesar', { inspectionId: row.inspectionId, attempts, lastFailure });
        }
    }
}

function startFinalReportDelivery() {
    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try { await processFinalReports(); } catch (error) {
            logger.error('No se pudo procesar la cola de informes', { code: error.code });
        } finally { running = false; }
    };
    void run();
    return setInterval(run, 30_000).unref();
}

module.exports = { downloadFinalReport, processFinalReports, startFinalReportDelivery, makeLink, getDeliveryStatus, retryDelivery };

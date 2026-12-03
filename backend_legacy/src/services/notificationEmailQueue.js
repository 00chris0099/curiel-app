const { prisma } = require('../lib/databases');
const { sendEmail, SMTP_CONFIGURATION_FAILURES } = require('./emailService');
const { evaluationEmail } = require('../utils/emailTemplates');
const preferences = require('./notificationPreferenceService');
const logger = require('../utils/logger');
const smtpConfigDelay = 30 * 60_000;
const unconfirmed = (result) => Object.assign(new Error('No se confirmó el correo'), { code: result.code || 'SMTP_NOT_DELIVERED' });

async function processNotificationEmails(now = new Date()) {
    const db = prisma.notificaciones;
    const entries = await db.notification.findMany({
        where: { emailNextAttempt: { lte: now }, sentAt: null },
        orderBy: [{ emailNextAttempt: 'asc' }, { id: 'asc' }], take: 12
    });
    for (const entry of entries) {
        const emailAttempts = entry.emailAttempts + 1;
        const where = { id: entry.id, emailAttempts, sentAt: null };
        const claimed = await db.notification.updateMany({
            where: { ...where, emailAttempts: entry.emailAttempts, emailNextAttempt: { lte: now } },
            data: { emailAttempts, emailNextAttempt: new Date(Date.now() + 5 * 60_000) },
        });
        if (!claimed.count) continue;
        try {
            const user = await db.user.findUnique({ where: { id: entry.userId }, select: { email: true, fullName: true, isActive: true } });
            const evaluationId = entry.type === 'evaluation_confirmed' && entry.metadata?.evaluationId;
            const evaluation = evaluationId && await db.evaluation.findUnique({ where: { id: evaluationId } });
            const eligible = user?.isActive && user.email && (evaluationId
                ? evaluation?.status === 'confirmada' && evaluation.evaluatedUserId === entry.userId
                : await preferences.shouldNotify(entry.userId, entry.category, 'email'));
            if (!eligible) {
                await db.notification.updateMany({ where, data: { emailNextAttempt: null } });
                continue;
            }
            const content = evaluation ? evaluationEmail(user, {
                score: Number(evaluation.compositeScore), weekStart: evaluation.weekStart,
                weekEnd: evaluation.weekEnd, comment: evaluation.notes,
            }) : { subject: entry.title, text: entry.message };
            const result = await sendEmail({ to: user.email, ...content, messageId: '<aviso-' + entry.id + '@curiel.local>' });
            if (!result.success || result.dryRun) throw unconfirmed(result);
            await db.$transaction(async tx => {
                const saved = await tx.notification.updateMany({ where, data: { sentAt: new Date(), emailNextAttempt: null } });
                if (saved.count && evaluationId) {
                    await tx.evaluation.updateMany({ where: { id: evaluationId, status: 'confirmada' }, data: { status: 'enviada' } });
                }
            });
        } catch (error) {
            const misconfigured = SMTP_CONFIGURATION_FAILURES.includes(error.code);
            await db.notification.updateMany({ where, data: misconfigured
                ? { emailAttempts: entry.emailAttempts, emailNextAttempt: new Date(Date.now() + smtpConfigDelay) }
                : { emailNextAttempt: emailAttempts < 8
                    ? new Date(Date.now() + Math.min(360, 2 ** emailAttempts) * 60_000) : null } });
            logger.warn('No se confirmó el correo de una notificación', { notificationId: entry.id, emailAttempts, code: error.code });
        }
    }
}

async function processClientStatusEmails(now = new Date()) {
    const db = prisma.notificaciones.clientStatusEmail;
    const entries = await db.findMany({
        where: { sentAt: null, nextAttempt: { lte: now }, attempts: { lt: 8 } },
        orderBy: [{ nextAttempt: 'asc' }, { id: 'asc' }], take: 8,
    });
    for (const entry of entries) {
        const attempts = entry.attempts + 1;
        const claimed = await db.updateMany({
            where: { id: entry.id, attempts: entry.attempts, sentAt: null, nextAttempt: { lte: now } },
            data: { attempts, nextAttempt: new Date(Date.now() + 5 * 60_000) }
        });
        if (!claimed.count) continue;
        try {
            const result = await sendEmail({ to: entry.recipient, subject: entry.subject, text: entry.body,
                messageId: '<inspeccion-' + entry.id + '@curiel.local>' });
            if (!result.success || result.dryRun) throw unconfirmed(result);
            await db.updateMany({ where: { id: entry.id, attempts }, data: { sentAt: new Date() } });
        } catch (error) {
            const misconfigured = SMTP_CONFIGURATION_FAILURES.includes(error.code);
            await db.updateMany({ where: { id: entry.id, attempts }, data: misconfigured
                ? { attempts: entry.attempts, nextAttempt: new Date(Date.now() + smtpConfigDelay) }
                : { nextAttempt: new Date(Date.now() + Math.min(360, 2 ** attempts) * 60_000) } });
            logger.warn('No se confirmó el correo de un cambio de estado', { eventId: entry.id, attempts, code: error.code });
        }
    }
}

function startNotificationEmailQueue() {
    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try { await Promise.all([processNotificationEmails(), processClientStatusEmails()]); } catch (error) {
            logger.warn('No se pudo procesar la cola de correos', { code: error.code });
        } finally { running = false; }
    };
    void run();
    return setInterval(run, 30_000).unref();
}

module.exports = { processNotificationEmails, startNotificationEmailQueue };

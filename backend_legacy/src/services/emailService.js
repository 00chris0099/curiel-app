const nodemailer = require('nodemailer');
const config = require('../config');
const logger = require('../utils/logger');
const { emailsSent } = require('../utils/metrics');

let transporter = null;
let authRetryAt = 0;
const SMTP_CONFIGURATION_FAILURES = ['SMTP_AUTH_FAILED', 'SMTP_NOT_CONFIGURED'];

const getTransporter = () => {
    if (transporter) return transporter;

    const { host, port, secure } = config.email;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASSWORD;

    if (!user || !pass) {
        logger.warn('SMTP credentials not configured. Emails will be logged but not sent.');
        return null;
    }

    transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        requireTLS: !secure,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
        auth: { user, pass }
    });

    return transporter;
};

const sendEmail = async ({ to, subject, html, text, messageId }) => {
    const transport = getTransporter();
    const from = `"${config.email.from.name}" <${config.email.from.email}>`;

    const mailOptions = { from, to, subject, html, text, messageId };

    if (!transport) {
        logger.info('[DRY-RUN] Correo no entregado: SMTP sin configurar');
        emailsSent.inc({ status: 'dry_run', type: 'unknown' });
        return { success: true, dryRun: true, code: 'SMTP_NOT_CONFIGURED' };
    }

    if (Date.now() < authRetryAt) return { success: false, code: 'SMTP_AUTH_FAILED' };
    try {
        const info = await transport.sendMail(mailOptions);
        if (Array.isArray(info.accepted) && !info.accepted.length) throw new Error('SMTP no aceptó al destinatario');
        logger.info('Correo aceptado por SMTP', { messageId: info.messageId });
        emailsSent.inc({ status: 'sent', type: 'unknown' });
        return { success: true, messageId: info.messageId };
    } catch (error) {
        logger.error('SMTP no confirmó el correo', { code: error.code, responseCode: error.responseCode });
        emailsSent.inc({ status: 'failed', type: 'unknown' });
        const reply = Number(error.responseCode);
        const configFailure = reply === 535 || (error.code === 'EAUTH' && (!reply || reply >= 500));
        if (configFailure) authRetryAt = Date.now() + 60_000;
        return { success: false, code: configFailure ? 'SMTP_AUTH_FAILED' : 'SMTP_NOT_DELIVERED' };
    }
};

const resetTransporter = () => {
    transporter = null;
    authRetryAt = 0;
};

module.exports = { sendEmail, resetTransporter, SMTP_CONFIGURATION_FAILURES };

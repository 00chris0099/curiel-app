const nodemailer = require('nodemailer');
const config = require('../config');
const logger = require('../utils/logger');
const { emailsSent } = require('../utils/metrics');

let transporter = null;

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
        return { success: true, dryRun: true };
    }

    try {
        const info = await transport.sendMail(mailOptions);
        if (Array.isArray(info.accepted) && !info.accepted.length) throw new Error('SMTP no aceptó al destinatario');
        logger.info('Correo aceptado por SMTP', { messageId: info.messageId });
        emailsSent.inc({ status: 'sent', type: 'unknown' });
        return { success: true, messageId: info.messageId };
    } catch (error) {
        logger.error('SMTP no confirmó el correo', { code: error.code, responseCode: error.responseCode });
        emailsSent.inc({ status: 'failed', type: 'unknown' });
        return { success: false, error: error.message };
    }
};

const resetTransporter = () => {
    transporter = null;
};

module.exports = { sendEmail, resetTransporter };

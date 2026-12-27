const { prisma } = require('../lib/databases');
const logger = require('../utils/logger');

class AdminSettingsService {
    async getDefaultConsideracion() {
        try {
            const rows = await prisma.admin.$queryRawUnsafe(
                `SELECT value FROM admin_settings WHERE key = 'default_consideracion'`
            );
            const value = rows && rows.length > 0 ? String(rows[0].value || '') : '';
            return { text: value || null };
        } catch (error) {
            logger.warn('Error reading default consideracion', { error: error.message });
            return { text: null };
        }
    }

    async setDefaultConsideracion(text) {
        const value = String(text || '').trim();

        await prisma.admin.$executeRawUnsafe(
            `INSERT INTO admin_settings (key, value, updated_at)
             VALUES ('default_consideracion', $1, NOW())
             ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
            value
        );

        logger.info('Default consideracion updated');

        return { text: value || null };
    }

    async getReportContact(db = prisma.admin, strict = false) {
        try {
            const rows = await db.$queryRawUnsafe(
                `SELECT key, value FROM admin_settings
                 WHERE key IN ('report_contact_phone', 'report_contact_email')`
            );
            const saved = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
            return { phone: saved.report_contact_phone || null, email: saved.report_contact_email || null };
        } catch (error) {
            if (strict) throw error;
            logger.warn('Error reading report contact', { error: error.message });
            return { phone: null, email: null };
        }
    }

    async setReportContact({ phone, email }) {
        await prisma.admin.$executeRawUnsafe(
            `INSERT INTO admin_settings (key, value, updated_at)
             VALUES ('report_contact_phone', $1, NOW()), ('report_contact_email', $2, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            phone, email
        );
        return { phone: phone || null, email: email || null };
    }
}

module.exports = new AdminSettingsService();

const { prisma } = require('../lib/databases');
const logger = require('../utils/logger');

class AdminSettingsService {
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

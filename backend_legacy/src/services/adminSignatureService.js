const { prisma } = require('../lib/databases');
const { uploadToCloudinary } = require('../utils/cloudinary');
const logger = require('../utils/logger');
const { AppError } = require('../middlewares/errorHandler');

// The empty margin around the ink would make the signature look tiny in the report.
async function fitSignature(buffer) {
    try {
        const image = require('sharp')(buffer, { limitInputPixels: 60_000_000 }).rotate();
        return await image.trim({ threshold: 25 }).resize({ width: 1200, height: 500, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    } catch {
        throw new AppError('No se pudo leer la imagen de la firma. Usa un PNG o JPG con la firma visible.', 400, 'INVALID_SIGNATURE_IMAGE');
    }
}

class AdminSignatureService {
    async getSignature(db = prisma.admin, strict = false) {
        try {
            const rows = await db.$queryRawUnsafe(
                `SELECT key, value FROM admin_settings
                 WHERE key IN ('admin_signature_url', 'admin_signature_name')`
            );

            const settings = {};
            for (const row of rows) {
                settings[row.key] = row.value;
            }

            return {
                url: settings.admin_signature_url || null,
                name: settings.admin_signature_name || null
            };
        } catch (error) {
            if (strict) throw error;
            logger.warn('Error reading admin signature', { error: error.message });
            return { url: null, name: null };
        }
    }

    async uploadSignature(file, userId) {
        const result = await uploadToCloudinary(await fitSignature(file.buffer), {
            folder: 'curiel/admin/signature',
            resource_type: 'image',
            format: 'png'
        });

        await prisma.admin.$executeRawUnsafe(
            `INSERT INTO admin_settings (key, value, updated_at)
             VALUES ('admin_signature_url', $1, NOW())
             ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
            result.url
        );

        await prisma.admin.$executeRawUnsafe(
            `INSERT INTO admin_settings (key, value, updated_at)
             VALUES ('admin_signature_name', $1, NOW())
             ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`,
            userId
        );

        logger.info('Admin signature uploaded', { url: result.url });

        return {
            url: result.url,
            name: userId
        };
    }

    async deleteSignature() {
        await prisma.admin.$executeRawUnsafe(
            `DELETE FROM admin_settings
             WHERE key IN ('admin_signature_url', 'admin_signature_name')`
        );

        logger.info('Admin signature deleted');
    }
}

module.exports = new AdminSignatureService();
module.exports.fitSignature = fitSignature;

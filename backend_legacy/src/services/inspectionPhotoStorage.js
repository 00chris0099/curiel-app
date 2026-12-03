const { createHash } = require('crypto');
const { prisma } = require('../lib/databases');
const { uploadToCloudinary, cloudinary } = require('../utils/cloudinary');
const { AppError } = require('../middlewares/errorHandler');
const { readOriginal, storeOriginal } = require('./inspectionPhotoOriginal');
const { photoFields, assertReportTextLimits } = require('../utils/reportTextLimits');

const hash = (value) => createHash('sha256').update(value).digest('hex');

async function persistInspectionPhoto(data, file, save = (record) => prisma.media.photo.create({ data: record }), originalFile) {
    const { inspectionId, clientId, areaId, observationId, checklistItemId, type } = data;
    if (!file?.buffer && !data.url) {
        throw new AppError('Debes adjuntar una foto o indicar una URL válida', 400, 'PHOTO_SOURCE_REQUIRED');
    }

    const context = [areaId || null, observationId || null, checklistItemId || null, type];
    const original = readOriginal(originalFile);
    const fingerprint = hash(JSON.stringify([...context, file?.buffer ? hash(file.buffer) : data.url, ...(original ? [original.digest] : [])]));
    const uploadKey = clientId || null;
    const findExisting = async () => {
        if (uploadKey) {
            const existing = await prisma.media.photo.findUnique({ where: { inspectionId_uploadKey: { inspectionId, uploadKey } } });
            if (existing) {
                if (existing.type !== type || existing.areaId !== context[0] || existing.observationId !== context[1] ||
                    existing.checklistItemId !== context[2] || (existing.fingerprint && existing.fingerprint !== fingerprint)) {
                    throw new AppError('La clave de carga ya corresponde a otra foto', 409, 'PHOTO_UPLOAD_CONFLICT');
                }
                return existing;
            }
        }
        return prisma.media.photo.findFirst({
            where: {
                inspectionId,
                OR: [
                    { fingerprint },
                    ...(!file && data.url ? [{
                        areaId: context[0], observationId: context[1], checklistItemId: context[2], type, url: data.url
                    }] : [])
                ]
            },
            orderBy: { createdAt: 'asc' }
        });
    };
    const confirmExisting = async (existing) => {
        if (original) {
            if (existing.originalDigest !== original.digest || existing.originalFormat !== original.format) {
                throw new AppError('La foto registrada no coincide con este original. Conserva el archivo local antes de resolver el conflicto.', 409, 'PHOTO_ORIGINAL_CONFLICT');
            }
            // A replay after losing a volume or a response must not acknowledge a missing original.
            await storeOriginal(inspectionId, original);
        }
        return existing;
    };
    const existing = await findExisting();
    if (existing) return confirmExisting(existing);
    assertReportTextLimits(photoFields, data);
    if (original) await storeOriginal(inspectionId, original);

    let { url } = data;
    let publicId = null;
    if (file) {
        const assetId = `curiel/inspections/${inspectionId}/execution/sync-${fingerprint}`;
        const result = await uploadToCloudinary(file, { folder: undefined, public_id: assetId, overwrite: false });
        publicId = result.public_id || assetId;
        url = result.secure_url || (result.existing && cloudinary.url(publicId, { secure: true, format: 'webp' }));
        if (!url) throw new AppError('El almacenamiento no confirmó la foto', 502, 'PHOTO_UPLOAD_UNCONFIRMED');
    }

    try {
        return await save({
            ...data, url, publicId, uploadKey, fingerprint,
            ...(original ? { originalDigest: original.digest, originalFormat: original.format } : {}),
        });
    } catch (error) {
        if (error.code !== 'P2002') throw error;
        const stored = await findExisting();
        if (!stored) throw error;
        return confirmExisting(stored);
    }
}

module.exports = { persistInspectionPhoto };

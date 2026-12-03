const { prisma } = require('../lib/databases');
const { deleteFromCloudinary } = require('../utils/cloudinary');
const { persistInspectionPhoto } = require('../services/inspectionPhotoStorage');
const logger = require('../utils/logger');
const { assertExecutionWrite } = require('../middlewares/inspectionPermissions');
const { asyncHandler, AppError } = require('../middlewares/errorHandler');
const { createAuditLog } = require('../middlewares/auditLog');
const { assertExecutionRevision } = require('../middlewares/executionRevision');
const { photoFields, assertReportTextLimits } = require('../utils/reportTextLimits');

const editInspectionPhoto = (req, inspectionId, action) => prisma.media.$transaction(async tx => {
    const locked = await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
    if (!locked.length) throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
    assertExecutionWrite(await tx.inspection.findUnique({ where: { id: inspectionId } }), req);
    return action(tx);
});

const savePhoto = (req, inspectionId) => data =>
    editInspectionPhoto(req, inspectionId, tx => tx.photo.create({ data }));

const uploadInspectionPhoto = asyncHandler(async (req, res) => {
    const { inspectionId } = req.params;
    const { description, caption, checklistItemId } = req.body;

    if (!req.file) {
        throw new AppError('No se recibió archivo', 400, 'NO_FILE');
    }

    if (checklistItemId) {
        const item = await prisma.admin.checklistItem.findUnique({ where: { id: checklistItemId } });
        if (!item) {
            throw new AppError('Item de checklist no encontrado', 404, 'CHECKLIST_ITEM_NOT_FOUND');
        }
    }

    const clientId = req.body.clientId;
    if (clientId && (typeof clientId !== 'string' || clientId.length > 64)) {
        throw new AppError('Identificador de carga inválido', 400, 'INVALID_UPLOAD_KEY');
    }
    const photo = await persistInspectionPhoto({
        inspectionId,
        checklistItemId: checklistItemId || null,
        uploadedById: req.userId,
        caption: description || caption || null,
        type: 'general',
        clientId: clientId || null
    }, req.file, savePhoto(req, inspectionId));

    await createAuditLog(req.userId, 'upload_photo', 'Photo', photo.id, {
        inspectionId,
        checklistItemId
    });

    res.status(201).json({
        success: true,
        message: 'Foto subida exitosamente',
        data: { photo }
    });
});

const uploadMultipleInspectionPhotos = asyncHandler(async (req, res) => {
    const { inspectionId } = req.params;

    if (!req.files || req.files.length === 0) {
        throw new AppError('No se proporcionaron imágenes', 400, 'NO_FILES');
    }

    const uploaded = await Promise.all(req.files.map((file) =>
        persistInspectionPhoto({
            inspectionId,
            uploadedById: req.userId,
            type: 'general'
        }, file, savePhoto(req, inspectionId))
    ));
    const photos = [...new Map(uploaded.map((photo) => [photo.id, photo])).values()];

    await createAuditLog(req.userId, 'upload_multiple_photos', 'Photo', null, {
        inspectionId,
        count: photos.length
    });

    res.status(201).json({
        success: true,
        message: `${photos.length} fotos subidas exitosamente`,
        data: { photos }
    });
});

const getInspectionPhotos = asyncHandler(async (req, res) => {
    const { inspectionId } = req.params;

    const photos = await prisma.media.photo.findMany({
        where: { inspectionId },
        orderBy: { createdAt: 'desc' }
    });

    res.json({
        success: true,
        data: { photos, count: photos.length }
    });
});

const getPhotoById = asyncHandler(async (req, res) => {
    const photo = req.photo;

    res.json({
        success: true,
        data: { photo }
    });
});

const updatePhoto = asyncHandler(async (req, res) => {
    const { description, caption } = req.body;

    const photo = req.photo;

    const updated = await editInspectionPhoto(req, photo.inspectionId, async tx => {
        const current = await tx.photo.findFirst({ where: { id: photo.id, inspectionId: photo.inspectionId } });
        if (!current) throw new AppError('Foto no encontrada', 404, 'PHOTO_NOT_FOUND');
        const data = { caption: description || caption || null };
        assertReportTextLimits(photoFields, data, current);
        return tx.photo.update({ where: { id: photo.id }, data });
    });

    await createAuditLog(req.userId, 'update_photo', 'Photo', photo.id, {
        caption: updated.caption
    });

    res.json({
        success: true,
        message: 'Foto actualizada exitosamente',
        data: { photo: updated }
    });
});

const deletePhoto = asyncHandler(async (req, res) => {
    const photo = await editInspectionPhoto(req, req.photo.inspectionId, async tx => {
        const current = await tx.photo.findUnique({ where: { id: req.params.id } });
        if (!current) throw new AppError('Foto no encontrada', 404, 'PHOTO_NOT_FOUND');
        assertExecutionRevision(current, req.query.expectedUpdatedAt);
        return tx.photo.delete({ where: { id: current.id } });
    });
    if (photo.publicId) {
        try {
            const stillUsed = await prisma.media.photo.count({ where: { OR: [{ publicId: photo.publicId }, { url: photo.url }] } });
            if (!stillUsed) await deleteFromCloudinary(photo.publicId);
        } catch (error) {
            logger.warn('La foto salió de la inspección; no se pudo limpiar su archivo externo', { photoId: photo.id, code: error.code });
        }
    }

    await createAuditLog(req.userId, 'delete_photo', 'Photo', photo.id, {
        inspectionId: photo.inspectionId
    });

    res.json({
        success: true,
        message: 'Foto eliminada exitosamente'
    });
});

module.exports = {
    uploadInspectionPhoto,
    uploadMultipleInspectionPhotos,
    getInspectionPhotos,
    getPhotoById,
    updatePhoto,
    deletePhoto
};

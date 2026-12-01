const express = require('express');
const router = express.Router();
const { authenticate } = require('../middlewares/auth');
const { validateExecutionRevision } = require('../middlewares/executionRevision');
const { uploadSingle, uploadMultiple } = require('../middlewares/upload');
const {
    requireInspectionAccess,
    requireExecutionWriteAccess,
    requireInspectionPhotoRead,
    requireInspectionPhotoWrite
} = require('../middlewares/inspectionPermissions');
const photoController = require('../controllers/photoController');

// Todas las rutas requieren autenticación
router.use(authenticate);

// POST /api/v1/photos/inspection/:inspectionId - Subir foto individual
router.post(
    '/inspection/:inspectionId',
    requireExecutionWriteAccess,
    uploadSingle,
    photoController.uploadInspectionPhoto
);

// POST /api/v1/photos/inspection/:inspectionId/multiple - Subir múltiples fotos
router.post(
    '/inspection/:inspectionId/multiple',
    requireExecutionWriteAccess,
    uploadMultiple,
    photoController.uploadMultipleInspectionPhotos
);

// GET /api/v1/photos/inspection/:inspectionId - Obtener fotos de inspección
router.get(
    '/inspection/:inspectionId',
    requireInspectionAccess,
    photoController.getInspectionPhotos
);

// GET /api/v1/photos/:id - Obtener foto por ID
router.get('/:id', requireInspectionPhotoRead, photoController.getPhotoById);

// PUT /api/v1/photos/:id - Actualizar foto
router.put('/:id', requireInspectionPhotoWrite, photoController.updatePhoto);

// DELETE /api/v1/photos/:id - Eliminar foto
router.delete('/:id', requireInspectionPhotoWrite, validateExecutionRevision, photoController.deletePhoto);

module.exports = router;

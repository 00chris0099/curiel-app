const express = require('express');
const router = express.Router();
const multer = require('multer');
const Joi = require('joi');
const { authenticate, authorize } = require('../middlewares/auth');
const { asyncHandler, AppError } = require('../middlewares/errorHandler');
const adminSignatureService = require('../services/adminSignatureService');
const adminSettingsService = require('../services/adminSettingsService');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (['image/png', 'image/jpeg'].includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new AppError('Solo se aceptan imágenes PNG o JPG', 400, 'INVALID_FILE_TYPE'));
        }
    }
});

router.use(authenticate);
router.use(authorize('admin'));

router.get('/signature', asyncHandler(async (req, res) => {
    const signature = await adminSignatureService.getSignature();
    res.json({ success: true, data: signature });
}));

router.put('/signature', upload.single('signature'), asyncHandler(async (req, res) => {
    if (!req.file) {
        throw new AppError('Debe proporcionar una imagen PNG o JPG', 400, 'FILE_REQUIRED');
    }
    const signature = await adminSignatureService.uploadSignature(req.file, req.userId);
    res.json({ success: true, data: signature, message: 'Firma actualizada correctamente' });
}));

router.delete('/signature', asyncHandler(async (req, res) => {
    await adminSignatureService.deleteSignature();
    res.json({ success: true, message: 'Firma eliminada correctamente' });
}));

router.get('/consideracion', asyncHandler(async (req, res) => {
    const result = await adminSettingsService.getDefaultConsideracion();
    res.json({ success: true, data: result });
}));

router.put('/consideracion', asyncHandler(async (req, res) => {
    const text = String(req.body?.text ?? '');
    const result = await adminSettingsService.setDefaultConsideracion(text);
    res.json({ success: true, data: result, message: 'Consideración por defecto actualizada correctamente' });
}));

const masterOnly = (req, _res, next) => next(req.isMasterAdmin ? undefined
    : new AppError('Solo el superadministrador puede ver o cambiar estos datos', 403, 'MASTER_ADMIN_REQUIRED'));

// The limits keep both values on the single footer line of the report.
const contactSchema = Joi.object({
    phone: Joi.string().trim().allow('').max(20).pattern(/^[\d\s+()-]{6,20}$/).required()
        .messages({ 'string.pattern.base': 'Escribe un celular válido', 'string.max': 'El celular admite hasta 20 caracteres' }),
    email: Joi.string().trim().allow('').max(40).email({ tlds: { allow: false } }).required()
        .messages({ 'string.email': 'Escribe un correo válido', 'string.max': 'El correo admite hasta 40 caracteres' }),
}).required();

router.get('/report-contact', masterOnly, asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await adminSettingsService.getReportContact(undefined, true) });
}));

router.put('/report-contact', masterOnly, asyncHandler(async (req, res) => {
    const { error, value } = contactSchema.validate(req.body);
    if (error) throw new AppError(error.details[0].message, 422, 'VALIDATION_ERROR');
    res.json({ success: true, data: await adminSettingsService.setReportContact(value), message: 'Datos de contacto actualizados' });
}));

module.exports = router;

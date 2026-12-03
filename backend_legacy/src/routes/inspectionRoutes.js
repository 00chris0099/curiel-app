const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middlewares/auth');
const validateJoi = require('../middlewares/validateJoi');
const {
    createInspectionSchema,
    listInspectionsSchema,
    updateInspectionSchema,
    updateStatusSchema
} = require('../validators/inspectionValidator');
const {
    requireInspectionAccess,
    requireInspectionEditAccess,
    requireInspectionStatusAccess,
    requireInspectionReportAccess,
    requireInspectionReportExport,
} = require('../middlewares/inspectionPermissions');
const inspectionController = require('../controllers/inspectionController');
const inspectionExecutionRoutes = require('./inspectionExecutionRoutes');
const inspectionReportController = require('../controllers/inspectionReportController');
const pdfDraftRoutes = require('./pdfDraftRoutes');

router.use(authenticate);

// GET /api/v1/inspections/stats - Estadisticas
router.get('/stats', inspectionController.getInspectionStats);

// GET /api/v1/inspections - Listar inspecciones
router.get('/', validateJoi(listInspectionsSchema, 'query'), inspectionController.getAllInspections);

// POST /api/v1/inspections - Crear inspeccion (admin/arquitecto/supervisor)
router.post(
    '/',
    authorize('admin', 'arquitecto', 'supervisor'),
    validateJoi(createInspectionSchema),
    inspectionController.createInspection
);

// GET /api/v1/inspections/:id/report - Generar informe PDF profesional
router.get(
    '/:id/report',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionReportAccess,
    inspectionReportController.downloadInspectionReport
);

// GET /api/v1/inspections/:id/report/docx - Descargar informe Word editable
router.get(
    '/:id/report/docx',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionReportAccess,
    inspectionReportController.downloadInspectionReportDocx
);

// GET /api/v1/inspections/:id/report/status - Estado del trabajo de generación
router.get(
    '/:id/report/status',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionReportAccess,
    inspectionReportController.getReportJobStatus
);

router.get('/:id/report/delivery', authorize('admin', 'arquitecto'), requireInspectionReportAccess, inspectionReportController.getReportDelivery);
router.post('/:id/report/delivery/retry', authorize('admin', 'arquitecto'), requireInspectionReportAccess, inspectionReportController.retryReportDelivery);
router.get('/:id/report/preparation', authorize('admin', 'arquitecto', 'supervisor', 'inspector'), requireInspectionReportAccess, inspectionReportController.getPreparation);
router.post('/:id/report/preparation/retry', authorize('admin', 'arquitecto', 'supervisor', 'inspector'), requireInspectionReportAccess, inspectionReportController.retryPreparation);
router.get('/:id/report/conclusion', authorize('admin', 'arquitecto', 'supervisor', 'inspector'), requireInspectionReportAccess, inspectionReportController.readConclusion);
router.post('/:id/report/conclusion/prepare', authorize('admin', 'arquitecto'), requireInspectionReportAccess, inspectionReportController.prepareConclusion);
router.put('/:id/report/conclusion', authorize('admin', 'arquitecto'), requireInspectionReportAccess, inspectionReportController.saveConclusion);

const reissues = express.Router({ mergeParams: true });
reissues.get('/', inspectionReportController.getReportReissues);
reissues.post('/', inspectionReportController.createReportReissue);
reissues.get('/:reissueVersion/preview', inspectionReportController.getReportPreview);
reissues.get('/:reissueVersion/status', inspectionReportController.getReportJobStatus);
reissues.get('/:reissueVersion/docx', inspectionReportController.downloadInspectionReportDocx);
reissues.get('/:reissueVersion', inspectionReportController.downloadInspectionReport);
router.use('/:id/report/reissues', authorize('admin', 'arquitecto'), requireInspectionReportAccess, reissues);

// GET /api/v1/inspections/:id/report/preview - Vista previa HTML del informe
router.get(
    '/:id/report/preview',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionReportAccess,
    inspectionReportController.getReportPreview
);

// Ruta antigua: responde 410. El Word editable se descarga desde /report/docx.
router.post(
    '/:id/report/open-in-docs',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionReportExport,
    inspectionReportController.openInGoogleDocs
);

// POST /api/v1/inspections/:id/report/download-and-drive - Descargar PDF y guardar en Google Drive
router.post(
    '/:id/report/download-and-drive',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionReportExport,
    inspectionReportController.downloadAndSaveToDriveController
);

// GET /api/v1/inspections/:id - Obtener inspeccion por ID
router.get(
    '/:id',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionAccess,
    inspectionController.getInspectionById
);

// /api/v1/inspections/:id/execution - Modulo de ejecucion tecnica
router.use('/:id/execution', inspectionExecutionRoutes);

// PUT /api/v1/inspections/:id - Actualizar inspeccion
router.put(
    '/:id',
    authorize('admin', 'arquitecto', 'supervisor'),
    requireInspectionEditAccess,
    validateJoi(updateInspectionSchema),
    inspectionController.updateInspection
);

// PATCH /api/v1/inspections/:id/status - Cambiar estado
router.patch(
    '/:id/status',
    authorize('admin', 'arquitecto', 'supervisor', 'inspector'),
    requireInspectionStatusAccess,
    validateJoi(updateStatusSchema),
    inspectionController.updateInspectionStatus
);

// DELETE /api/v1/inspections/:id - Eliminar inspeccion (solo admin)
router.delete(
    '/:id',
    authorize('admin'),
    inspectionController.deleteInspection
);

// PDF Editor: Drafts y Versiones
router.use(pdfDraftRoutes);

module.exports = router;

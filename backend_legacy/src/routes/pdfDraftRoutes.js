const express = require('express');
const router = express.Router();
const { requireInspectionEditAccess } = require('../middlewares/inspectionPermissions');
const pdfDraftController = require('../controllers/pdfDraftController');

// Montado después de authenticate en inspectionRoutes.
router.get('/:id/pdf-draft', requireInspectionEditAccess, pdfDraftController.getDraft);
router.post('/:id/pdf-draft', requireInspectionEditAccess, pdfDraftController.saveDraft);

router.get('/:id/pdf-versions', requireInspectionEditAccess, pdfDraftController.getVersions);
router.post('/:id/pdf-versions', requireInspectionEditAccess, pdfDraftController.createVersion);
router.post('/:id/pdf-versions/:version/restore', requireInspectionEditAccess, pdfDraftController.restoreVersion);

module.exports = router;

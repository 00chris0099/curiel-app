const express = require('express');
const inspectionExecutionController = require('../controllers/inspectionExecutionController');
const { uploadExecutionEvidence } = require('../middlewares/upload');
const { validateExecutionRevision } = require('../middlewares/executionRevision');
const { authorize } = require('../middlewares/auth');
const { requireInspectionAccess, requireExecutionWriteAccess } = require('../middlewares/inspectionPermissions');

const router = express.Router({ mergeParams: true });

router.use(authorize('admin', 'arquitecto', 'inspector'));
router.use(requireInspectionAccess);

router.get('/', inspectionExecutionController.getInspectionExecution);
router.post('/areas/default', inspectionExecutionController.createDefaultAreas);
router.post('/areas', inspectionExecutionController.createArea);
router.put('/areas/:areaId', inspectionExecutionController.updateArea);
router.delete('/areas/:areaId', validateExecutionRevision, inspectionExecutionController.deleteArea);
router.post('/observations', inspectionExecutionController.createObservation);
router.put('/observations/:observationId', inspectionExecutionController.updateObservation);
router.delete('/observations/:observationId', validateExecutionRevision, inspectionExecutionController.deleteObservation);
router.get('/photos/:photoId/original', inspectionExecutionController.downloadOriginalPhoto);
router.post('/photos', requireExecutionWriteAccess, uploadExecutionEvidence, inspectionExecutionController.createPhoto);
router.put('/photos/:photoId', inspectionExecutionController.updatePhoto);
router.put('/summary', inspectionExecutionController.updateSummary);
router.post('/complete', inspectionExecutionController.completeInspection);

module.exports = router;

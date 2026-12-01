const express = require('express');
const Joi = require('joi');
const router = express.Router();
const { authenticate, authorize } = require('../middlewares/auth');
const evaluationController = require('../controllers/evaluationController');
const validateJoi = require('../middlewares/validateJoi');
const { createEvaluationSchema, updateEvaluationSchema, dateRangeSchema, rankingRangeSchema, evaluationFiltersSchema } = require('../validators/evaluationValidator');
const idSchema = Joi.object({ id: Joi.string().uuid().required() });

router.use(authenticate);

// GET /api/v1/evaluations/dashboard-kpis - KPIs agregados del dashboard
router.get('/dashboard-kpis', authorize('supervisor', 'admin'), evaluationController.getDashboardKPIs);

// GET /api/v1/evaluations/ranking/inspectors - Ranking inspectores
router.get('/ranking/inspectors', authorize('supervisor', 'admin'), validateJoi(rankingRangeSchema, 'query'), evaluationController.getInspectorRanking);

// GET /api/v1/evaluations/ranking/architects - Ranking arquitectos
router.get('/ranking/architects', authorize('supervisor', 'admin'), validateJoi(rankingRangeSchema, 'query'), evaluationController.getArchitectRanking);

// POST /api/v1/evaluations/bulk - Generar evaluaciones masivas
router.post('/bulk', authorize('supervisor'), validateJoi(dateRangeSchema), evaluationController.generateBulkEvaluations);

// GET /api/v1/evaluations - Listar evaluaciones
router.get('/', authorize('supervisor', 'admin'), validateJoi(evaluationFiltersSchema, 'query'), evaluationController.getAllEvaluations);

// GET /api/v1/evaluations/:id - Obtener evaluacion por ID
router.get('/:id', authorize('supervisor', 'admin'), validateJoi(idSchema, 'params'), evaluationController.getEvaluationById);

// POST /api/v1/evaluations - Crear evaluacion
router.post('/', authorize('supervisor'), validateJoi(createEvaluationSchema), evaluationController.createEvaluation);

// PUT /api/v1/evaluations/:id - Actualizar evaluacion
router.put('/:id', authorize('supervisor'), validateJoi(idSchema, 'params'), validateJoi(updateEvaluationSchema), evaluationController.updateEvaluation);

module.exports = router;

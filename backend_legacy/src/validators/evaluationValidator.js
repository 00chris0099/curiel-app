const Joi = require('joi');
const weekRange = {
    weekStart: Joi.date().iso().required(),
    weekEnd: Joi.date().iso().min(Joi.ref('weekStart')).required(),
};
const evaluationStatus = Joi.string().valid('borrador', 'confirmada', 'enviada');
const dateRangeSchema = Joi.object(weekRange);
const rankingRangeSchema = Joi.object({
    weekStart: Joi.date().iso(),
    weekEnd: Joi.date().iso().min(Joi.ref('weekStart')),
}).and('weekStart', 'weekEnd');
const evaluationFiltersSchema = Joi.object({
    evaluatedUserId: Joi.string().uuid(),
    supervisorId: Joi.string().uuid(),
    status: evaluationStatus,
    page: Joi.number().integer().min(1).max(100000).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
});

const createEvaluationSchema = Joi.object({
    evaluatedUserId: Joi.string().uuid().required().messages({
        'any.required': 'El usuario evaluado es requerido'
    }),
    weekStart: Joi.date().iso().required().messages({
        'date.iso': 'La fecha de inicio debe ser una fecha valida',
        'any.required': 'La fecha de inicio es requerida'
    }),
    weekEnd: Joi.date().iso().min(Joi.ref('weekStart')).required().messages({
        'date.min': 'La fecha de fin debe ser posterior a la de inicio',
        'any.required': 'La fecha de fin es requerida'
    }),
    notes: Joi.string().optional().allow('', null),
    actions: Joi.string().optional().allow('', null)
});

const updateEvaluationSchema = Joi.object({
    notes: Joi.string().optional().allow('', null),
    actions: Joi.string().optional().allow('', null),
    status: evaluationStatus.optional()
});

module.exports = {
    createEvaluationSchema,
    updateEvaluationSchema, dateRangeSchema, rankingRangeSchema, evaluationFiltersSchema,
};

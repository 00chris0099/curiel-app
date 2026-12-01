const Joi = require('joi');
const alertStatus = Joi.string().valid('abierta', 'en_revision', 'resuelta');
const gravity = Joi.number().valid(1, 2, 3);
const alertFiltersSchema = Joi.object({
    status: alertStatus,
    gravityLevel: gravity,
    page: Joi.number().integer().min(1).max(100000).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
});

const createAlertSchema = Joi.object({
    inspectionId: Joi.string().uuid().optional(),
    suspensionId: Joi.string().uuid().optional(),
    gravityLevel: Joi.number().valid(1, 2, 3).required().messages({
        'any.required': 'El nivel de gravedad es requerido',
        'any.only': 'El nivel de gravedad debe ser 1, 2 o 3'
    }),
    title: Joi.string().min(5).max(200).required().messages({
        'string.min': 'El titulo debe tener al menos 5 caracteres',
        'any.required': 'El titulo es requerido'
    }),
    description: Joi.string().min(10).required().messages({
        'string.min': 'La descripcion debe tener al menos 10 caracteres',
        'any.required': 'La descripcion es requerida'
    })
});

const updateAlertSchema = Joi.object({
    status: alertStatus.optional(),
    gravityLevel: gravity.optional()
});

module.exports = {
    createAlertSchema,
    updateAlertSchema, alertFiltersSchema,
    alertIdSchema: Joi.object({ id: Joi.string().uuid().required() }),
    alertLevelSchema: Joi.object({ level: gravity.required() }),
};

const Joi = require('joi');

/**
 * Validadores para módulo de inspecciones
 */

const listInspectionsSchema = Joi.object({
    status: Joi.string().valid('pendiente', 'en_proceso', 'lista_revision', 'finalizada', 'cancelada', 'reprogramada'),
    inspectorId: Joi.string().uuid(),
    startDate: Joi.date().iso(),
    endDate: Joi.when('startDate', { is: Joi.exist(), then: Joi.date().iso().min(Joi.ref('startDate')), otherwise: Joi.date().iso() }),
    search: Joi.string().trim().max(120).allow(''),
    page: Joi.number().integer().min(1).max(100000).default(1),
    limit: Joi.number().integer().min(1).max(100).default(10)
});

const createInspectionSchema = Joi.object({
    projectName: Joi.string().min(3).required().messages({
        'string.min': 'El nombre del proyecto debe tener al menos 3 caracteres',
        'any.required': 'El nombre del proyecto es requerido'
    }),
    clientName: Joi.string().min(3).required().messages({
        'string.min': 'El nombre del cliente debe tener al menos 3 caracteres',
        'any.required': 'El nombre del cliente es requerido'
    }),
    clientEmail: Joi.string().email().optional().allow('', null).messages({
        'string.email': 'El email del cliente debe ser válido'
    }),
    clientPhone: Joi.string().optional().allow('', null),
    address: Joi.string().min(5).required().messages({
        'string.min': 'La dirección debe tener al menos 5 caracteres',
        'any.required': 'La dirección es requerida'
    }),
    city: Joi.string().optional().allow('', null),
    state: Joi.string().optional().allow('', null),
    zipCode: Joi.string().optional().allow('', null),
    inspectionType: Joi.string().required().messages({
        'any.required': 'El tipo de inspección es requerido'
    }),
    scheduledDate: Joi.date().iso().required().messages({
        'date.base': 'La fecha programada debe ser válida',
        'any.required': 'La fecha programada es requerida'
    }),
    inspectorId: Joi.string().uuid().required().messages({
        'string.guid': 'El ID del inspector debe ser un UUID válido',
        'any.required': 'El inspector es requerido'
    }),
    notes: Joi.string().optional().allow('', null),
    clientId: Joi.string().uuid().optional().allow(null).messages({
        'string.guid': 'El ID del cliente debe ser un UUID valido'
    }),
    latitude: Joi.number().min(-90).max(90).optional().allow(null).messages({
        'number.min': 'La latitud debe estar entre -90 y 90',
        'number.max': 'La latitud debe estar entre -90 y 90'
    }),
    longitude: Joi.number().min(-180).max(180).optional().allow(null).messages({
        'number.min': 'La longitud debe estar entre -180 y 180',
        'number.max': 'La longitud debe estar entre -180 y 180'
    })
});

const updateInspectionSchema = Joi.object({
    projectName: Joi.string().min(3).optional(),
    clientName: Joi.string().min(3).optional(),
    clientEmail: Joi.string().email().optional().allow('', null),
    clientPhone: Joi.string().optional().allow('', null),
    address: Joi.string().min(5).optional(),
    city: Joi.string().optional().allow('', null),
    state: Joi.string().optional().allow('', null),
    zipCode: Joi.string().optional().allow('', null),
    inspectionType: Joi.string().optional(),
    scheduledDate: Joi.date().iso().optional(),
    inspectorId: Joi.string().uuid().optional(),
    notes: Joi.string().optional().allow('', null),
    clientId: Joi.string().uuid().optional().allow(null),
    latitude: Joi.number().min(-90).max(90).optional().allow(null),
    longitude: Joi.number().min(-180).max(180).optional().allow(null)
}).min(1);

const validReasonCodes = [
    // cancelación
    'cliente_reprogramo', 'cliente_no_responde', 'cliente_cancelo_servicio',
    'inspector_no_disponible', 'direccion_incorrecta', 'pago_no_confirmado',
    'acceso_no_autorizado', 'problema_interno',
    // reprogramación
    'cliente_solicito_cambio', 'inspector_solicito_cambio', 'falta_acceso',
    'emergencia', 'conflicto_horario',
    // corrección
    'faltan_fotos', 'faltan_observaciones', 'mediciones_incompletas',
    'recomendaciones_insuficientes', 'error_datos_inmueble', 'informe_poco_claro',
    // genérico
    'otro'
];

const updateStatusSchema = Joi.object({
    status: Joi.string()
        .valid('pendiente', 'en_proceso', 'lista_revision', 'finalizada', 'cancelada', 'reprogramada')
        .required()
        .messages({
            'any.only': 'El estado debe ser pendiente, en_proceso, lista_revision, finalizada, cancelada o reprogramada',
            'any.required': 'El estado es requerido'
        }),
    reasonCode: Joi.string().valid(...validReasonCodes).optional().allow('', null).messages({
        'any.only': 'El código de motivo no es válido'
    }),
    reasonLabel: Joi.string().trim().max(255).optional().allow('', null),
    comment: Joi.string().optional().allow('', null),
    notifyClient: Joi.boolean().optional(),
    notifyInspector: Joi.boolean().optional(),
    scheduledDate: Joi.date().iso().optional().allow(null).messages({
        'date.base': 'La nueva fecha programada debe ser válida'
    })
});

module.exports = {
    listInspectionsSchema,
    createInspectionSchema,
    updateInspectionSchema,
    updateStatusSchema
};

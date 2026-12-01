const Joi = require('joi');
const validateJoi = require('./validateJoi');
const { AppError } = require('./errorHandler');

const validateExecutionRevision = validateJoi(Joi.object({
    expectedUpdatedAt: Joi.date().iso()
}), 'query');

function assertExecutionRevision(record, expectedUpdatedAt) {
    if (!expectedUpdatedAt) {
        throw new AppError('Falta la versión del registro. Actualiza la aplicación y revisa los datos antes de eliminarlo.', 409, 'EXECUTION_EDIT_CONFLICT');
    }
    if (new Date(record.updatedAt).getTime() !== expectedUpdatedAt.getTime()) {
        throw new AppError('El registro cambió en otro dispositivo. Revisa la versión actual antes de eliminarlo.', 409, 'EXECUTION_EDIT_CONFLICT');
    }
}

module.exports = { validateExecutionRevision, assertExecutionRevision };

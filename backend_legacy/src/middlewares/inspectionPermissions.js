const { prisma } = require('../lib/databases');
const { AppError, asyncHandler } = require('./errorHandler');

const reviewStatuses = ['lista_revision', 'finalizada'];
const lockedExecutionStatuses = [...reviewStatuses, 'cancelada'];
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const isEditor = ({ userRole, isMasterAdmin }) =>
    isMasterAdmin || ['admin', 'arquitecto'].includes(userRole);
const isAssignedInspector = (inspection, { userRole, userId }) =>
    userRole === 'inspector' && inspection.inspectorId === userId;
const forbidden = (message) => new AppError(message, 403, 'FORBIDDEN');

const loadInspection = async (inspectionId) => {
    if (typeof inspectionId !== 'string' || !uuidPattern.test(inspectionId)) {
        throw new AppError('Identificador de inspección inválido', 400, 'INVALID_INSPECTION_ID');
    }

    const inspection = await prisma.inspecciones.inspection.findUnique({
        where: { id: inspectionId }
    });

    if (!inspection) {
        throw new AppError('Inspeccion no encontrada', 404, 'INSPECTION_NOT_FOUND');
    }

    return inspection;
};

const ensureInspectionLoaded = async (req) => {
    if (req.inspection) {
        return req.inspection;
    }

    const inspection = await loadInspection(req.params.inspectionId || req.params.id);
    req.inspection = inspection;
    return inspection;
};

function assertInspectionRead(inspection, actor) {
    if (!isEditor(actor) && actor.userRole !== 'supervisor' && !isAssignedInspector(inspection, actor)) {
        throw forbidden('No tienes permisos para acceder a esta inspección');
    }
}

function assertExecutionWrite(inspection, actor) {
    if (!isEditor(actor) && !isAssignedInspector(inspection, actor)) {
        throw forbidden('No tienes permisos para modificar esta inspección');
    }
    if (['finalizada', 'cancelada'].includes(inspection.status)) {
        throw new AppError('Una inspección cerrada no se puede editar', 400, 'INSPECTION_COMPLETED');
    }
    if (isEditor(actor)) return;
    if (lockedExecutionStatuses.includes(inspection.status)) {
        throw new AppError('La inspección ya no está disponible para edición del inspector', 400, 'INSPECTION_COMPLETED');
    }
}

function assertReportAccess(inspection, actor) {
    assertInspectionRead(inspection, actor);
    if (!isEditor(actor) && !reviewStatuses.includes(inspection.status)) {
        throw forbidden('El informe está disponible cuando la inspección está lista para revisión o finalizada');
    }
}

function assertReportExport(inspection, actor) {
    assertReportAccess(inspection, actor);
    if (!isEditor(actor) && !isAssignedInspector(inspection, actor)) {
        throw forbidden('No tienes permisos para enviar este informe a un servicio externo');
    }
}

const guard = (check) => asyncHandler(async (req, res, next) => {
    check(await ensureInspectionLoaded(req), req);
    next();
});

const requireInspectionAccess = guard(assertInspectionRead);
const requireInspectionEditAccess = guard((_inspection, actor) => {
    if (!isEditor(actor)) throw forbidden('No tienes permisos para editar esta inspección');
});
const requireInspectionStatusAccess = requireInspectionAccess;
const requireInspectionReportAccess = guard(assertReportAccess);
const requireInspectionReportExport = guard(assertReportExport);
const requireExecutionWriteAccess = guard(assertExecutionWrite);

const requireInspectionPhoto = (check) => asyncHandler(async (req, res, next) => {
    if (!uuidPattern.test(req.params.id || '')) {
        throw new AppError('Identificador de foto inválido', 400, 'INVALID_PHOTO_ID');
    }
    const photo = await prisma.media.photo.findUnique({ where: { id: req.params.id } });
    if (!photo) {
        throw new AppError('Foto no encontrada', 404, 'PHOTO_NOT_FOUND');
    }
    req.inspection = await loadInspection(photo.inspectionId);
    check(req.inspection, req);
    req.photo = photo;
    next();
});

module.exports = {
    loadInspection,
    assertInspectionRead,
    assertExecutionWrite,
    assertReportAccess,
    assertReportExport,
    requireInspectionAccess,
    requireInspectionEditAccess,
    requireInspectionStatusAccess,
    requireInspectionReportAccess,
    requireInspectionReportExport,
    requireExecutionWriteAccess,
    requireInspectionPhotoRead: requireInspectionPhoto(assertInspectionRead),
    requireInspectionPhotoWrite: requireInspectionPhoto(assertExecutionWrite),
};

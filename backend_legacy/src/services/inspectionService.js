const { prisma } = require('../lib/databases');
const { AppError } = require('../middlewares/errorHandler');
const notificationService = require('./notificationService');
const inspectionReportService = require('./inspectionReportService');
const inspectionExecutionService = require('./inspectionExecutionService');
const logger = require('../utils/logger');
const { declaredSquareMeters } = require('../utils/wallMeasurements');

const inspectionStatuses = ['pendiente', 'en_proceso', 'lista_revision', 'finalizada', 'cancelada', 'reprogramada'];

const cancellationReasons = {
    cliente_reprogramo: 'Cliente reprogramó la visita',
    cliente_no_responde: 'Cliente no responde',
    cliente_cancelo_servicio: 'Cliente canceló el servicio',
    inspector_no_disponible: 'Inspector no disponible',
    direccion_incorrecta: 'Dirección incorrecta',
    pago_no_confirmado: 'Pago no confirmado',
    acceso_no_autorizado: 'Acceso no autorizado',
    problema_interno: 'Problema interno',
    otro: 'Otro'
};

const rescheduleReasons = {
    cliente_solicito_cambio: 'Cliente solicitó cambio',
    inspector_solicito_cambio: 'Inspector solicitó cambio',
    falta_acceso: 'Falta acceso al inmueble',
    emergencia: 'Emergencia',
    conflicto_horario: 'Conflicto horario',
    otro: 'Otro'
};

const correctionReasons = {
    faltan_fotos: 'Faltan fotos',
    faltan_observaciones: 'Faltan observaciones',
    mediciones_incompletas: 'Mediciones incompletas',
    recomendaciones_insuficientes: 'Recomendaciones insuficientes',
    error_datos_inmueble: 'Error en datos del inmueble',
    informe_poco_claro: 'Informe poco claro',
    otro: 'Otro'
};

const statusReasonCatalog = {
    cancelada: cancellationReasons,
    reprogramada: rescheduleReasons,
    correction_return: correctionReasons
};

class InspectionService {
    async getAllInspections(filters = {}, userId, userRole, isMasterAdmin = false) {
        const { status, inspectorId, startDate, endDate, search, page = 1, limit = 10 } = filters;

        const where = {};

        if (!isMasterAdmin && userRole === 'inspector') {
            where.inspectorId = userId;
        }

        if (status) where.status = status;
        if (inspectorId && (userRole !== 'inspector' || isMasterAdmin)) where.inspectorId = inspectorId;

        if (startDate || endDate) {
            where.scheduledDate = {
                ...(startDate ? { gte: new Date(startDate) } : {}),
                ...(endDate ? { lte: new Date(endDate) } : {}),
            };
        }

        if (search) {
            where.OR = [
                { projectName: { contains: search, mode: 'insensitive' } },
                { clientName: { contains: search, mode: 'insensitive' } },
                ...['address', 'city', 'state', 'inspectionType'].map(field =>
                    ({ [field]: { contains: search, mode: 'insensitive' } }))
            ];
        }

        const skip = (parseInt(page) - 1) * parseInt(limit);

        const [inspections, total] = await Promise.all([
            prisma.inspecciones.inspection.findMany({
                where,
                take: parseInt(limit),
                skip,
                orderBy: [{ scheduledDate: 'desc' }, { id: 'desc' }]
            }),
            prisma.inspecciones.inspection.count({ where })
        ]);

        return {
            inspections,
            pagination: {
                total,
                page: parseInt(page),
                limit: parseInt(limit),
                totalPages: Math.ceil(total / limit)
            }
        };
    }

    async getInspectionById(inspectionId, userId, userRole, isMasterAdmin = false) {
        const inspection = await prisma.inspecciones.inspection.findUnique({
            where: { id: inspectionId },
            include: {
                statusHistory: { orderBy: { createdAt: 'desc' } },
                areas: {
                    include: {
                        observations: true
                    },
                    orderBy: { sortOrder: 'asc' }
                },
                summary: true,
                responses: true
            }
        });

        if (!inspection) {
            throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
        }

        if (!isMasterAdmin && userRole === 'inspector' && inspection.inspectorId !== userId) {
            throw new AppError('No tienes permisos para ver esta inspección', 403, 'FORBIDDEN');
        }

        return inspection;
    }

    async createInspection(inspectionData, creatorId) {
        const {
            projectName, clientName, clientEmail, clientPhone,
            address, city, state, zipCode, inspectionType,
            scheduledDate, inspectorId, notes, latitude, longitude,
            clientId
        } = inspectionData;

        const inspector = await prisma.auth.user.findUnique({
            where: { id: inspectorId },
            select: {
                id: true,
                roles: { select: { role: { select: { name: true } } } }
            }
        });

        if (!inspector) {
            throw new AppError('Inspector no encontrado', 404, 'INSPECTOR_NOT_FOUND');
        }

        const inspectorRoles = inspector.roles.map(r => r.role.name);
        if (!inspectorRoles.includes('inspector') && !inspectorRoles.includes('arquitecto')) {
            throw new AppError('El usuario asignado no es inspector ni arquitecto', 400, 'INVALID_INSPECTOR');
        }

        const inspection = await prisma.inspecciones.inspection.create({
            data: {
                projectName,
                clientName,
                clientEmail,
                clientPhone,
                address,
                city,
                state,
                zipCode,
                inspectionType,
                scheduledDate,
                inspectorId,
                createdById: creatorId,
                notes,
                latitude,
                longitude,
                clientId: clientId || null,
                status: 'pendiente'
            }
        });

        const district = state || city || 'Lima';
        await notificationService.createAndNotify(inspectorId, {
            inspectionId: inspection.id,
            type: 'inspection_assigned',
            title: 'Nueva inspección asignada',
            message: `Se te asignó la inspección del departamento ${projectName} en ${district}.`,
            category: 'inspection',
            sendEmail: true
        });

        return inspection;
    }

    async updateInspection(inspectionId, updateData, userId, userRole, isMasterAdmin = false) {
        const inspection = await prisma.inspecciones.inspection.findUnique({
            where: { id: inspectionId }
        });

        if (!inspection) {
            throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
        }

        if (!isMasterAdmin && !['admin', 'arquitecto'].includes(userRole)) {
            throw new AppError('No tienes permisos para editar esta inspección', 403, 'FORBIDDEN');
        }

        if (['finalizada', 'cancelada'].includes(inspection.status)) {
            throw new AppError('No se puede editar una inspección finalizada', 400, 'INSPECTION_COMPLETED');
        }

        const allowedFields = [
            'projectName', 'clientName', 'clientEmail', 'clientPhone',
            'address', 'city', 'state', 'zipCode', 'inspectionType',
            'scheduledDate', 'notes', 'latitude', 'longitude'
        ];

        const data = {};
        allowedFields.forEach(field => {
            if (updateData[field] !== undefined) {
                data[field] = updateData[field];
            }
        });

        if (updateData.inspectorId && (userRole === 'admin' || userRole === 'arquitecto' || isMasterAdmin)) {
            const inspector = await prisma.auth.user.findUnique({
                where: { id: updateData.inspectorId }
            });
            if (!inspector) {
                throw new AppError('Inspector no encontrado', 404, 'INSPECTOR_NOT_FOUND');
            }
            data.inspectorId = updateData.inspectorId;
        }

        const update = async (db, recalculate = false) => {
            const updated = await db.inspection.updateMany({
                where: { id: inspectionId, updatedAt: inspection.updatedAt, status: { notIn: ['finalizada', 'cancelada'] } },
                data
            });
            if (!updated.count) throw new AppError('La inspección cambió. Vuelve a cargarla.', 409, 'STATUS_CONFLICT');
            if (recalculate) await inspectionExecutionService.refreshAreaMeasurements(inspectionId, db);
            return db.inspection.findUnique({ where: { id: inspectionId } });
        };
        if (data.notes !== undefined && declaredSquareMeters(data.notes) !== declaredSquareMeters(inspection.notes)) {
            // UPDATE holds the inspection row lock until both the new total and the derived area commit.
            return prisma.inspecciones.$transaction(tx => update(tx, true));
        }
        return update(prisma.inspecciones);
    }

    async updateInspectionStatus(inspectionId, statusData, userId, userRole, isMasterAdmin = false) {
        const {
            status: newStatus, reasonCode, reasonLabel, comment,
            notifyClient = false, notifyInspector = false, scheduledDate
        } = statusData;

        const inspection = await prisma.inspecciones.inspection.findUnique({
            where: { id: inspectionId },
            include: { statusHistory: { orderBy: { createdAt: 'desc' }, take: 1 } }
        });

        if (!inspection) {
            throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
        }

        if (!inspectionStatuses.includes(newStatus)) {
            throw new AppError('Estado inválido', 400, 'INVALID_STATUS');
        }

        if (!isMasterAdmin && userRole === 'inspector' && inspection.inspectorId !== userId) {
            throw new AppError('No tienes permisos para cambiar el estado', 403, 'FORBIDDEN');
        }

        if (inspection.status === newStatus) {
            throw new AppError('La inspección ya se encuentra en ese estado', 400, 'STATUS_UNCHANGED');
        }

        if (['finalizada', 'cancelada'].includes(inspection.status)) {
            throw new AppError('No se puede cambiar el estado de una inspección finalizada o cancelada', 400, 'STATUS_LOCKED');
        }

        const oldStatus = inspection.status;
        this._assertAllowedStatusTransition(oldStatus, newStatus, userRole, isMasterAdmin);

        const resolvedReasonLabel = this._resolveReasonLabel(oldStatus, newStatus, reasonCode, reasonLabel);
        this._validateStatusTransitionPayload(oldStatus, newStatus, {
            reasonCode, comment, scheduledDate, reasonLabel: resolvedReasonLabel
        });

        if (newStatus === 'lista_revision') {
            const result = await inspectionExecutionService.completeInspection(inspectionId, {}, userId, userRole, isMasterAdmin, {
                reasonCode, reasonLabel: resolvedReasonLabel, comment, notifyClient, notifyInspector
            });
            return { ...result, oldStatus: result.history.fromStatus, newStatus };
        }
        if (newStatus === 'finalizada' && oldStatus !== 'lista_revision') {
            throw new AppError('Envía primero la inspección a revisión con toda su evidencia sincronizada', 400, 'REVIEW_REQUIRED');
        }

        const shouldNotifyClient = Boolean(notifyClient) && ['finalizada', 'cancelada', 'reprogramada'].includes(newStatus);
        if (shouldNotifyClient && !inspection.clientEmail) {
            throw new AppError('Agrega el correo del cliente antes de solicitar el aviso', 400, 'CLIENT_EMAIL_REQUIRED');
        }
        const normalizedComment = comment?.trim() || null;
        const nextScheduledDate = scheduledDate ? new Date(scheduledDate) : null;

        const updateFields = { status: newStatus };
        if (newStatus === 'reprogramada' && nextScheduledDate) {
            updateFields.scheduledDate = nextScheduledDate;
        }
        if (newStatus === 'finalizada') {
            updateFields.completedDate = new Date();
        } else if (['pendiente', 'en_proceso', 'lista_revision', 'reprogramada'].includes(newStatus)) {
            updateFields.completedDate = null;
        }

        let history;
        await prisma.inspecciones.$transaction(async (tx) => {
            const updated = await tx.inspection.updateMany({
                where: { id: inspectionId, status: oldStatus, updatedAt: inspection.updatedAt },
                data: updateFields
            });
            if (!updated.count) {
                throw new AppError('El estado cambió. Vuelve a cargar la inspección.', 409, 'STATUS_CONFLICT');
            }
            if (oldStatus === 'lista_revision') {
                await tx.inspectionReportPreparation.deleteMany({ where: { inspectionId } });
            }
            if (newStatus === 'finalizada') {
                await inspectionExecutionService.assertRequiredReportPhotos(inspectionId, tx);
                await inspectionExecutionService.confirmWallMeasurement(inspectionId, userId, tx);
                await inspectionExecutionService.refreshAreaMeasurements(inspectionId, tx);
                const approval = await tx.inspectionSummary.updateMany({
                    where: { inspectionId, reportStatus: { in: ['listo_para_revision', 'aprobado'] } },
                    data: { reportStatus: 'aprobado' }
                });
                if (!approval.count) {
                    throw new AppError('El cierre técnico todavía no está registrado', 400, 'REVIEW_REQUIRED');
                }
                const approved = await tx.inspection.findUnique({ where: { id: inspectionId } });
                if (notifyClient && !approved.clientEmail) throw new AppError('Agrega el correo del cliente antes de solicitar el envío del informe', 400, 'CLIENT_EMAIL_REQUIRED');
                const snapshot = await inspectionReportService.loadSnapshot(approved, tx);
                await tx.finalInspectionReport.create({ data: {
                    inspectionId, version: snapshot.version, snapshot: JSON.parse(JSON.stringify(snapshot.report)),
                    deliveryTo: notifyClient ? approved.clientEmail : null
                } });
            }

            history = await tx.inspectionStatusHistory.create({
                data: {
                    inspectionId,
                    changedByUserId: userId,
                    fromStatus: oldStatus,
                    toStatus: newStatus,
                    reasonCode: reasonCode || null,
                    reasonLabel: resolvedReasonLabel,
                    comment: normalizedComment,
                    notifyClient: shouldNotifyClient,
                    notifyInspector: Boolean(notifyInspector)
                }
            });
            if (shouldNotifyClient && newStatus !== 'finalizada') {
                const rescheduled = newStatus === 'reprogramada';
                const newDate = nextScheduledDate?.toLocaleString('es-PE', { timeZone: 'America/Lima' });
                await tx.clientStatusEmail.create({ data: {
                    id: history.id, recipient: inspection.clientEmail,
                    subject: rescheduled ? 'Tu inspección CURIEL fue reprogramada' : 'Tu inspección CURIEL fue cancelada',
                    body: rescheduled ? `Tu inspección se reprogramó para el ${newDate} (hora de Lima).` : 'Tu inspección CURIEL se canceló. Contáctanos si necesitas volver a programarla.'
                } });
            }
        });

        const updatedInspection = await prisma.inspecciones.inspection.findUnique({
            where: { id: inspectionId },
            include: {
                statusHistory: { orderBy: { createdAt: 'desc' } }
            }
        });

        try {
            await this._createStatusNotifications({
                inspection: updatedInspection, history, notifyInspector: Boolean(notifyInspector)
            });
        } catch (error) {
            logger.warn('No se pudo notificar el cambio de estado', { inspectionId, code: error.code });
        }

        return { inspection: updatedInspection, oldStatus, newStatus, history };
    }

    async deleteInspection(inspectionId) {
        const inspection = await prisma.inspecciones.inspection.findUnique({
            where: { id: inspectionId }
        });

        if (!inspection) {
            throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
        }

        if (inspection.status === 'finalizada') {
            throw new AppError('No se puede eliminar una inspección finalizada', 400, 'CANNOT_DELETE_COMPLETED');
        }

        await prisma.inspecciones.inspection.delete({ where: { id: inspectionId } });

        return inspection;
    }

    async getInspectionStats(userId, userRole, isMasterAdmin = false) {
        const baseWhere = {};
        if (!isMasterAdmin && userRole === 'inspector') {
            baseWhere.inspectorId = userId;
        }

        const [total, pendiente, enProceso, listaRevision, finalizada, cancelada, reprogramada] = await Promise.all([
            prisma.inspecciones.inspection.count({ where: baseWhere }),
            prisma.inspecciones.inspection.count({ where: { ...baseWhere, status: 'pendiente' } }),
            prisma.inspecciones.inspection.count({ where: { ...baseWhere, status: 'en_proceso' } }),
            prisma.inspecciones.inspection.count({ where: { ...baseWhere, status: 'lista_revision' } }),
            prisma.inspecciones.inspection.count({ where: { ...baseWhere, status: 'finalizada' } }),
            prisma.inspecciones.inspection.count({ where: { ...baseWhere, status: 'cancelada' } }),
            prisma.inspecciones.inspection.count({ where: { ...baseWhere, status: 'reprogramada' } })
        ]);

        return { total, pendiente, en_proceso: enProceso, lista_revision: listaRevision, finalizada, cancelada, reprogramada };
    }

    _assertAllowedStatusTransition(fromStatus, toStatus, userRole, isMasterAdmin) {
        if (isMasterAdmin) return;

        if (userRole === 'inspector') {
            const allowed = { pendiente: ['en_proceso'], en_proceso: ['lista_revision'] };
            if (!(allowed[fromStatus] || []).includes(toStatus)) {
                throw new AppError('No tienes permisos para realizar esta transición de estado', 403, 'FORBIDDEN_STATUS_TRANSITION');
            }
            return;
        }

        if (!['admin', 'arquitecto', 'supervisor'].includes(userRole)) {
            throw new AppError('No tienes permisos para cambiar el estado de esta inspección', 403, 'FORBIDDEN_STATUS_TRANSITION');
        }

        const allowed = {
            pendiente: ['en_proceso', 'cancelada', 'reprogramada'],
            en_proceso: ['lista_revision', 'cancelada', 'reprogramada', 'finalizada'],
            lista_revision: ['en_proceso', 'cancelada', 'reprogramada', 'finalizada'],
            reprogramada: ['pendiente', 'en_proceso', 'cancelada', 'lista_revision', 'finalizada']
        };

        if (!(allowed[fromStatus] || []).includes(toStatus)) {
            throw new AppError('La transición de estado no está permitida para tu rol', 403, 'FORBIDDEN_STATUS_TRANSITION');
        }

        if (userRole === 'supervisor' && toStatus === 'finalizada') {
            throw new AppError('El supervisor no puede finalizar inspecciones', 403, 'SUPERVISOR_CANNOT_FINALIZE');
        }
    }

    _resolveReasonLabel(fromStatus, toStatus, reasonCode, customReasonLabel) {
        if (!reasonCode) return null;
        if (customReasonLabel?.trim()) return customReasonLabel.trim();
        if (toStatus === 'en_proceso' && fromStatus === 'lista_revision') {
            return statusReasonCatalog.correction_return[reasonCode] || null;
        }
        return statusReasonCatalog[toStatus]?.[reasonCode] || null;
    }

    _validateStatusTransitionPayload(fromStatus, toStatus, payload) {
        const requiresReason = toStatus === 'cancelada'
            || toStatus === 'reprogramada'
            || (toStatus === 'en_proceso' && fromStatus === 'lista_revision');

        if (requiresReason && !payload.reasonCode) {
            throw new AppError('Debes seleccionar un motivo para este cambio de estado', 422, 'MISSING_REASON_CODE');
        }

        if (toStatus === 'cancelada' && payload.reasonCode && !cancellationReasons[payload.reasonCode]) {
            throw new AppError('Motivo de cancelación inválido', 422, 'INVALID_REASON_CODE');
        }

        if (toStatus === 'reprogramada') {
            if (!rescheduleReasons[payload.reasonCode]) {
                throw new AppError('Motivo de reprogramación inválido', 422, 'INVALID_REASON_CODE');
            }
            if (!payload.scheduledDate) {
                throw new AppError('Debes indicar la nueva fecha y hora al reprogramar', 422, 'MISSING_SCHEDULED_DATE');
            }
        }

        if (toStatus === 'en_proceso' && fromStatus === 'lista_revision' && !correctionReasons[payload.reasonCode]) {
            throw new AppError('Motivo de devolución inválido', 422, 'INVALID_REASON_CODE');
        }
    }

    async _createStatusNotifications({ inspection, history, notifyInspector }) {
        const district = inspection.state || inspection.city || 'Lima';
        const inspectionLabel = inspection.projectName || 'inspección';

        if (history.fromStatus === 'pendiente' && history.toStatus === 'en_proceso') {
            await notificationService.createAndNotifyForRoles(['admin', 'arquitecto', 'supervisor'], {
                inspectionId: inspection.id,
                type: 'inspection_started',
                title: 'Inspección iniciada',
                message: `El inspector inició la inspección del departamento ${inspectionLabel} en ${district}.`,
                category: 'inspection',
                sendEmail: true
            }, [inspection.inspectorId]);
        }

        if (history.toStatus === 'lista_revision') {
            await notificationService.createAndNotifyForRoles(['admin', 'arquitecto', 'supervisor'], {
                inspectionId: inspection.id,
                type: 'inspection_ready_for_review',
                title: 'Inspección lista para revisión',
                message: `El informe de la inspección ${inspectionLabel} está listo para revisión.`,
                category: 'inspection',
                sendEmail: true
            }, [inspection.inspectorId]);
        }

        if (history.toStatus === 'cancelada' && notifyInspector && inspection.inspectorId) {
            await notificationService.createAndNotify(inspection.inspectorId, {
                inspectionId: inspection.id,
                type: 'inspection_cancelled',
                title: 'Inspección cancelada',
                message: history.reasonLabel
                    ? `La inspección ${inspectionLabel} fue cancelada. Motivo: ${history.reasonLabel}.`
                    : `La inspección ${inspectionLabel} fue cancelada.`,
                category: 'inspection',
                priority: 'high',
                sendEmail: true
            });

            await notificationService.createAndNotifyForRoles(['admin', 'arquitecto', 'supervisor'], {
                inspectionId: inspection.id,
                type: 'inspection_cancelled',
                title: 'Inspección cancelada',
                message: `La inspección ${inspectionLabel} fue cancelada.`,
                category: 'inspection',
                priority: 'high'
            }, [inspection.inspectorId]);
        }

        if (history.toStatus === 'reprogramada' && inspection.inspectorId) {
            await notificationService.createAndNotify(inspection.inspectorId, {
                inspectionId: inspection.id,
                type: 'inspection_rescheduled',
                title: 'Inspección reprogramada',
                message: `La inspección ${inspectionLabel} fue reprogramada${history.reasonLabel ? `: ${history.reasonLabel}` : ''}.`,
                category: 'inspection',
                priority: 'high',
                sendEmail: true
            });

            await notificationService.createAndNotifyForRoles(['admin', 'arquitecto', 'supervisor'], {
                inspectionId: inspection.id,
                type: 'inspection_rescheduled',
                title: 'Inspección reprogramada',
                message: `La inspección ${inspectionLabel} fue reprogramada.`,
                category: 'inspection'
            }, [inspection.inspectorId]);
        }

        if (history.fromStatus === 'lista_revision' && history.toStatus === 'en_proceso' && inspection.inspectorId) {
            await notificationService.createAndNotify(inspection.inspectorId, {
                inspectionId: inspection.id,
                type: 'inspection_returned_for_correction',
                title: 'Correcciones solicitadas',
                message: history.comment
                    ? `La inspección ${inspectionLabel} volvió a corrección. ${history.comment}`
                    : `La inspección ${inspectionLabel} volvió a corrección${history.reasonLabel ? `: ${history.reasonLabel}` : ''}.`,
                category: 'inspection',
                priority: 'high',
                sendEmail: true
            });
        }

        if (notifyInspector && inspection.inspectorId && !['cancelada', 'reprogramada', 'finalizada'].includes(history.toStatus)
            && !(history.fromStatus === 'lista_revision' && history.toStatus === 'en_proceso')) {
            await notificationService.createAndNotify(inspection.inspectorId, {
                inspectionId: inspection.id, type: 'inspection_status_changed', title: 'Estado de inspección actualizado',
                message: `Cambió el estado de la inspección ${inspectionLabel}.`, category: 'inspection', sendEmail: true
            });
        }

        if (history.toStatus === 'finalizada' && inspection.inspectorId) {
            await notificationService.createAndNotify(inspection.inspectorId, {
                inspectionId: inspection.id,
                type: 'inspection_finalized',
                title: 'Inspección finalizada',
                message: `El informe de la inspección ${inspectionLabel} fue aprobado.`,
                category: 'inspection',
                sendEmail: true
            });

            await notificationService.createAndNotifyForRoles(['admin', 'arquitecto', 'supervisor'], {
                inspectionId: inspection.id,
                type: 'inspection_finalized',
                title: 'Inspección finalizada',
                message: `La inspección ${inspectionLabel} fue finalizada y aprobada.`,
                category: 'inspection'
            }, [inspection.inspectorId]);

        }
    }

}

module.exports = new InspectionService();

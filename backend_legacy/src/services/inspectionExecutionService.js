const { prisma } = require('../lib/databases');
const { AppError } = require('../middlewares/errorHandler');
const { assertExecutionRevision } = require('../middlewares/executionRevision');
const { persistInspectionPhoto } = require('./inspectionPhotoStorage');
const { originalPath } = require('./inspectionPhotoOriginal');
const notificationService = require('./notificationService');
const { scheduleReportPreparation, wakeReportPreparation } = require('./reportPreparation');
const logger = require('../utils/logger');

const defaultAreas = [
    { name: 'BALCÓN', category: 'exterior' },
    { name: 'SALA Y COMEDOR', category: 'social' },
    { name: 'KITCHENETTE', category: 'cocina' },
    { name: 'CENTRO DE LAVADO', category: 'servicio' },
    { name: 'DORMITORIO PRINCIPAL', category: 'privado' },
    { name: 'BAÑO PRINCIPAL', category: 'baño' },
    { name: 'PASADIZO', category: 'interior' },
    { name: 'MUROS Y VANOS', category: 'estructura/acabados' },
    { name: 'DEPÓSITO Y ALMACÉN', category: 'servicio' }
];

class InspectionExecutionService {
    constructor() {
        this._defaultConsideracionCache = null;
    }

    async getExecutionData(inspectionId, userId, userRole, isMasterAdmin = false) {
        const inspection = await this._getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin);

        const [areas, observations, photos, summary] = await Promise.all([
            prisma.inspecciones.inspectionArea.findMany({
                where: { inspectionId },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
            }),
            prisma.inspecciones.inspectionObservation.findMany({
                where: { inspectionId },
                orderBy: { createdAt: 'desc' }
            }),
            prisma.media.photo.findMany({
                where: { inspectionId },
                orderBy: { createdAt: 'desc' }
            }),
            prisma.inspecciones.inspectionSummary.findUnique({ where: { inspectionId } })
        ]);

        return {
            inspection,
            areas: areas.map(area => this._serializeArea(area)),
            observations: observations.map(obs => this._serializeObservation(obs)),
            photos: photos.map(photo => this._serializePhoto(photo)),
            summary: this._serializeSummary(summary),
            stats: this._buildExecutionStats(summary, areas, observations, photos)
        };
    }

    async createDefaultAreas(inspectionId, userId, userRole, isMasterAdmin = false) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            const existingAreas = await tx.inspectionArea.findMany({
                where: { inspectionId },
                select: { name: true, sortOrder: true }
            });

            const existingNames = new Set(existingAreas.map(a => String(a.name || '').trim().toUpperCase()));
            const maxSortOrder = existingAreas.reduce((max, a) => Math.max(max, a.sortOrder || 0), 0);
            const areasToCreate = defaultAreas
                .filter(a => !existingNames.has(String(a.name || '').trim().toUpperCase()))
                .map((a, index) => ({
                    inspectionId,
                    name: a.name,
                    category: a.category,
                    status: 'pendiente',
                    sortOrder: maxSortOrder + index + 1,
                    syncKey: `default:${a.name}`
                }));

            const createdCount = areasToCreate.length
                ? (await tx.inspectionArea.createMany({ data: areasToCreate, skipDuplicates: true })).count
                : 0;

            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                createdCount,
                summary: this._serializeSummary(summary),
                areas: areasToCreate
            };
        });
    }

    async createArea(inspectionId, areaData, userId, userRole, isMasterAdmin = false) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            const maxResult = await tx.inspectionArea.aggregate({
                _max: { sortOrder: true },
                where: { inspectionId }
            });

            const syncKey = areaData.syncKey;
            const name = this._normalizeAreaName(areaData.name);
            const measurementMode = name === 'MUROS Y VANOS' ? areaData.measurementMode : null;
            if (measurementMode === 'manual' && this._calculateArea(areaData.lengthM, areaData.widthM) == null) {
                throw new AppError('Ingresa la medida manual de Muros y vanos.', 422, 'WALL_MEASUREMENT_REQUIRED');
            }
            const existingDefault = syncKey === `default:${name}`
                ? await tx.inspectionArea.findFirst({ where: { inspectionId, name: { equals: name, mode: 'insensitive' } } })
                : null;
            const area = existingDefault || await this._createOnce(tx.inspectionArea, {
                inspectionId,
                syncKey,
                name,
                category: areaData.category,
                lengthM: this._toNullableDecimal(areaData.lengthM),
                widthM: this._toNullableDecimal(areaData.widthM),
                measurementMode,
                ceilingHeightM: this._toNullableDecimal(areaData.ceilingHeightM),
                calculatedAreaM2: this._calculateArea(areaData.lengthM, areaData.widthM),
                notes: this._toNullableText(areaData.notes),
                status: areaData.status || 'pendiente',
                sortOrder: areaData.sortOrder ?? ((maxResult._max.sortOrder || 0) + 1)
            });

            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                area: this._serializeArea(await this._getAreaOrThrow(area.id, inspectionId, tx)),
                summary: this._serializeSummary(summary)
            };
        });
    }

    async updateArea(inspectionId, areaId, areaData, userId, userRole, isMasterAdmin = false) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            const current = await this._getAreaOrThrow(areaId, inspectionId, tx);

            const data = {};
            if (areaData.name !== undefined) data.name = this._normalizeAreaName(areaData.name);
            if (areaData.category !== undefined) data.category = areaData.category;
            if (areaData.lengthM !== undefined) data.lengthM = this._toNullableDecimal(areaData.lengthM);
            if (areaData.widthM !== undefined) data.widthM = this._toNullableDecimal(areaData.widthM);
            if (areaData.ceilingHeightM !== undefined) data.ceilingHeightM = this._toNullableDecimal(areaData.ceilingHeightM);
            if (areaData.notes !== undefined) data.notes = this._toNullableText(areaData.notes);
            if (areaData.status !== undefined) data.status = areaData.status;
            if (areaData.sortOrder !== undefined) data.sortOrder = areaData.sortOrder;
            if (data.name !== undefined || areaData.measurementMode !== undefined) {
                const isWalls = (data.name ?? current.name).trim().toUpperCase() === 'MUROS Y VANOS';
                data.measurementMode = isWalls ? areaData.measurementMode ?? current.measurementMode : null;
            }

            const expected = areaData.expected && { ...areaData.expected };
            if (expected && current.measurementMode !== 'manual' && data.measurementMode === 'manual') {
                // Automatic dimensions can legitimately change while a manual draft is being edited.
                delete expected.lengthM;
                delete expected.widthM;
            }
            this._assertExpectedEdit(current, expected, data, 'El área');
            if (data.lengthM !== undefined || data.widthM !== undefined) {
                data.calculatedAreaM2 = this._calculateArea(
                    data.lengthM !== undefined ? data.lengthM : current.lengthM,
                    data.widthM !== undefined ? data.widthM : current.widthM
                );
            }
            if ((data.measurementMode === undefined ? current.measurementMode : data.measurementMode) === 'manual' &&
                (data.calculatedAreaM2 !== undefined ? data.calculatedAreaM2 : current.calculatedAreaM2) == null) {
                throw new AppError('Ingresa la medida manual de Muros y vanos.', 422, 'WALL_MEASUREMENT_REQUIRED');
            }

            const area = await tx.inspectionArea.update({
                where: { id: areaId },
                data
            });

            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                area: this._serializeArea(await this._getAreaOrThrow(area.id, inspectionId, tx)),
                summary: this._serializeSummary(summary)
            };
        });
    }

    async deleteArea(inspectionId, areaId, userId, userRole, isMasterAdmin = false, expectedUpdatedAt) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            assertExecutionRevision(await this._getAreaOrThrow(areaId, inspectionId, tx), expectedUpdatedAt);

            const [observationCount, photoCount] = await Promise.all([
                tx.inspectionObservation.count({ where: { areaId, inspectionId } }),
                tx.photo.count({ where: { areaId, inspectionId } })
            ]);

            if (observationCount > 0 || photoCount > 0) {
                throw new AppError('No se puede eliminar un área que ya tiene observaciones o fotos asociadas', 400, 'AREA_HAS_DATA');
            }

            const area = await tx.inspectionArea.delete({ where: { id: areaId } });
            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                area: this._serializeArea(area),
                summary: this._serializeSummary(summary)
            };
        });
    }

    async createObservation(inspectionId, observationData, userId, userRole, isMasterAdmin = false) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            await this._getAreaOrThrow(observationData.areaId, inspectionId, tx);

            const observation = await this._createOnce(tx.inspectionObservation, {
                inspectionId,
                syncKey: observationData.syncKey,
                areaId: observationData.areaId,
                title: observationData.title,
                description: observationData.description || '',
                severity: observationData.severity,
                type: observationData.type,
                recommendation: this._toNullableText(observationData.recommendation),
                metricValue: this._toNullableDecimal(observationData.metricValue),
                metricUnit: this._toNullableText(observationData.metricUnit),
                status: observationData.status || 'pendiente',
                createdBy: userId
            });

            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                observation: this._serializeObservation(observation),
                summary: this._serializeSummary(summary)
            };
        });
    }

    async updateObservation(inspectionId, observationId, observationData, userId, userRole, isMasterAdmin = false) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            const current = await this._getObservationOrThrow(observationId, inspectionId, tx);

            if (observationData.areaId) {
                await this._getAreaOrThrow(observationData.areaId, inspectionId, tx);
            }

            const data = {};
            if (observationData.areaId !== undefined) data.areaId = observationData.areaId;
            if (observationData.title !== undefined) data.title = observationData.title;
            if (observationData.description !== undefined) data.description = observationData.description || '';
            if (observationData.severity !== undefined) data.severity = observationData.severity;
            if (observationData.type !== undefined) data.type = observationData.type;
            if (observationData.recommendation !== undefined) data.recommendation = this._toNullableText(observationData.recommendation);
            if (observationData.metricValue !== undefined) data.metricValue = this._toNullableDecimal(observationData.metricValue);
            if (observationData.metricUnit !== undefined) data.metricUnit = this._toNullableText(observationData.metricUnit);
            if (observationData.status !== undefined) data.status = observationData.status;

            this._assertExpectedEdit(current, observationData.expected, data, 'La observación');
            const observation = await tx.inspectionObservation.update({ where: { id: observationId }, data });
            if (data.areaId) {
                await tx.photo.updateMany({ where: { inspectionId, observationId }, data: { areaId: data.areaId } });
            }

            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                observation: this._serializeObservation(observation),
                summary: this._serializeSummary(summary)
            };
        });
    }

    async deleteObservation(inspectionId, observationId, userId, userRole, isMasterAdmin = false, expectedUpdatedAt) {
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            const observation = await this._getObservationOrThrow(observationId, inspectionId, tx);
            assertExecutionRevision(observation, expectedUpdatedAt);

            await tx.photo.updateMany({
                where: { observationId, inspectionId },
                data: { observationId: null, type: 'area', areaId: observation.areaId }
            });

            await tx.inspectionObservation.delete({ where: { id: observationId } });

            const summary = await this._refreshLockedSummary(tx, inspectionId, defaults);

            return {
                observation: this._serializeObservation(observation),
                summary: this._serializeSummary(summary)
            };
        });
    }

    async _createOnce(model, data) {
        if (!data.syncKey) return model.create({ data });
        const where = { inspectionId_syncKey: { inspectionId: data.inspectionId, syncKey: data.syncKey } };
        try {
            return await model.upsert({ where, create: data, update: {} });
        } catch (error) {
            if (error.code !== 'P2002') throw error;
            const existing = await model.findUnique({ where });
            if (!existing) throw error;
            return existing;
        }
    }

    async createPhoto(inspectionId, payload, file, userId, userRole, isMasterAdmin = false, original) {
        const inspection = await this._getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin);
        this._assertInspectionEditable(inspection, userRole, isMasterAdmin);

        let areaId = payload.areaId || null;
        const observationId = payload.observationId || null;

        if (areaId) {
            await this._getAreaOrThrow(areaId, inspectionId);
        }

        if (observationId) {
            const observation = await this._getObservationOrThrow(observationId, inspectionId);
            if (areaId && areaId !== observation.areaId) {
                throw new AppError('La observación no pertenece al área indicada', 400, 'PHOTO_AREA_MISMATCH');
            }
            areaId = observation.areaId;
        }

        if (payload.type === 'observacion' && !observationId) {
            throw new AppError('Las fotos de observación deben asociarse a una observación técnica', 400, 'OBSERVATION_REQUIRED');
        }

        if (payload.type === 'area' && !areaId) {
            throw new AppError('Selecciona el área a la que pertenece la foto', 400, 'AREA_REQUIRED');
        }

        const defaults = await this._getDefaultConsideracion();
        const photo = await persistInspectionPhoto({
            inspectionId,
            areaId,
            observationId,
            checklistItemId: null,
            type: payload.type,
            url: payload.url,
            caption: this._toNullableText(payload.caption),
            latitude: this._toNullableDecimal(payload.latitude),
            longitude: this._toNullableDecimal(payload.longitude),
            clientId: this._toNullableText(payload.clientId),
            isMain: Boolean(payload.isMain),
            uploadedById: userId
        }, file, (data) => prisma.inspecciones.$transaction(async (tx) => {
            await this._lockInspection(tx, inspectionId);
            const current = await this._getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin, tx);
            this._assertInspectionEditable(current, userRole, isMasterAdmin);
            if (areaId) await this._getAreaOrThrow(areaId, inspectionId, tx);
            if (observationId && (await this._getObservationOrThrow(observationId, inspectionId, tx)).areaId !== areaId) {
                throw new AppError('El área de la observación cambió durante la carga', 409, 'PHOTO_AREA_MISMATCH');
            }
            const saved = await tx.photo.create({ data });
            if (data.isMain && areaId) await this._unsetMainPhotosExcept(inspectionId, areaId, saved.id, tx);
            await tx.inspectionSummary.upsert({ where: { inspectionId }, create: {
                inspectionId, generalConclusion: defaults,
            }, update: {} });
            return saved;
        }), original);

        const summary = await prisma.inspecciones.inspectionSummary.findUnique({ where: { inspectionId } });
        return { photo: this._serializePhoto(photo), summary: summary && this._serializeSummary(summary) };
    }

    async getOriginalPhoto(inspectionId, photoId, userId, userRole, isMasterAdmin = false) {
        await this._getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin);
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(photoId)) {
            throw new AppError('No se encontró el original de esta foto', 404, 'PHOTO_ORIGINAL_NOT_FOUND');
        }
        const photo = await prisma.media.photo.findFirst({
            where: { id: photoId, inspectionId }, select: { originalDigest: true, originalFormat: true }
        });
        if (!photo?.originalDigest || !photo.originalFormat) {
            throw new AppError('No se encontró el original de esta foto', 404, 'PHOTO_ORIGINAL_NOT_FOUND');
        }
        return { path: originalPath(inspectionId, photo.originalDigest, photo.originalFormat), format: photo.originalFormat };
    }

    async updatePhoto(inspectionId, photoId, photoData, userId, userRole, isMasterAdmin = false) {
        const data = {};
        if (photoData.caption !== undefined) data.caption = this._toNullableText(photoData.caption);
        if (photoData.isMain !== undefined) data.isMain = Boolean(photoData.isMain);

        const updated = await prisma.inspecciones.$transaction(async (tx) => {
            await this._lockInspection(tx, inspectionId);
            const inspection = await this._getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin, tx);
            this._assertInspectionEditable(inspection, userRole, isMasterAdmin);
            const photo = await tx.photo.findFirst({ where: { id: photoId, inspectionId } });
            if (!photo) throw new AppError('Foto no encontrada en esta inspección', 404, 'PHOTO_NOT_FOUND');
            this._assertExpectedEdit(photo, photoData.expected, data, 'La foto');
            if (data.isMain && photo.areaId) {
                await this._unsetMainPhotosExcept(inspectionId, photo.areaId, photo.id, tx);
            }
            return tx.photo.update({ where: { id: photoId }, data });
        });
        return { photo: this._serializePhoto(updated) };
    }

    async _unsetMainPhotosExcept(inspectionId, areaId, keepPhotoId, db = prisma.media) {
        await db.photo.updateMany({
            where: {
                inspectionId,
                areaId,
                isMain: true,
                NOT: { id: keepPhotoId }
            },
            data: { isMain: false }
        });
    }

    async updateSummary(inspectionId, summaryData, userId, userRole, isMasterAdmin = false) {
        if (summaryData.reportStatus === 'aprobado' && !['admin', 'arquitecto'].includes(userRole) && !isMasterAdmin) {
            throw new AppError('Solo admin o arquitecto pueden aprobar el informe', 403, 'FORBIDDEN');
        }
        return this._editExecution(inspectionId, userId, userRole, isMasterAdmin, async (tx, defaults) => {
            const current = await this._refreshLockedSummary(tx, inspectionId, defaults);
            const data = {};
            for (const key of ['generalConclusion', 'finalRecommendations', 'metricNotes', 'reportStatus']) {
                if (summaryData[key] === undefined) continue;
                const next = key === 'reportStatus' ? summaryData[key] : this._toNullableText(summaryData[key]);
                this._assertExpectedSummary(current, key, summaryData.expected?.[key], next);
                data[key] = next;
            }
            const updated = await tx.inspectionSummary.update({ where: { inspectionId }, data });
            return this._serializeSummary(updated);
        });
    }

    _assertExpectedEdit(current, expected, changes, subject) {
        if (!expected) return; // Compatibilidad con clientes anteriores.
        const conflicts = [];
        for (const [field, next] of Object.entries(changes)) {
            if (!Object.hasOwn(expected, field)) continue;
            const base = expected[field];
            const normalize = (value) => {
                if (value == null) return null;
                if (typeof base === 'number' || typeof next === 'number') return Number(value);
                if (value === '' && (base === null || next === null)) return null;
                return value;
            };
            const stored = normalize(current[field]);
            if (stored !== normalize(base) && stored !== normalize(next)) conflicts.push(field);
        }
        if (conflicts.length) {
            throw new AppError(`${subject} cambió en otro dispositivo. Tus cambios no se aplicaron.`, 409, 'EXECUTION_EDIT_CONFLICT', { fields: conflicts });
        }
    }

    _assertExpectedSummary(current, field, expected, next) {
        const previous = current?.[field] ?? null;
        if (expected !== undefined && previous !== expected && previous !== next) {
            throw new AppError('El resumen cambió en otro dispositivo. Revisa la versión actual antes de volver a guardar.', 409, 'EXECUTION_EDIT_CONFLICT');
        }
    }

    async _editExecution(inspectionId, userId, userRole, isMasterAdmin, edit) {
        const defaults = await this._getDefaultConsideracion();
        return prisma.inspecciones.$transaction(async tx => {
            await this._lockInspection(tx, inspectionId);
            this._assertInspectionEditable(await this._getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin, tx), userRole, isMasterAdmin);
            return edit(tx, defaults);
        });
    }

    async _refreshLockedSummary(tx, inspectionId, defaults) {
        await this._recalculateMurosYVanosArea(inspectionId, tx);
        return this._recalculateSummary(inspectionId, tx, defaults);
    }

    async completeInspection(inspectionId, payload, userId, userRole, isMasterAdmin = false, statusChange) {
        if (!payload.completionId) {
            const inspection = await this._getInspectionWithAccess(
                inspectionId, userId, userRole, isMasterAdmin, prisma.inspecciones, Boolean(statusChange)
            );
            this._assertInspectionEditable(inspection, userRole, isMasterAdmin);
        }
        const defaults = await this._getDefaultConsideracion();
        const result = await prisma.inspecciones.$transaction(async (tx) => {
            await this._lockInspection(tx, inspectionId);
            const current = await this._getInspectionWithAccess(
                inspectionId, userId, userRole, isMasterAdmin, tx, Boolean(statusChange)
            );

            if (payload.completionId) {
                const history = await tx.inspectionStatusHistory.findUnique({ where: { id: payload.completionId } });
                if (history) {
                    if (history.inspectionId !== inspectionId || history.changedByUserId !== userId || history.toStatus !== 'lista_revision') {
                        throw new AppError('La solicitud de cierre ya fue utilizada', 409, 'COMPLETION_CONFLICT');
                    }
                    const summary = await tx.inspectionSummary.findUnique({ where: { inspectionId } });
                    return { inspection: current, summary: this._serializeSummary(summary), history, repeated: true };
                }
            }

            this._assertInspectionEditable(current, userRole, isMasterAdmin);
            if (!['pendiente', 'en_proceso', 'reprogramada'].includes(current.status)) {
                throw new AppError('La inspección debe estar en ejecución para enviarla a revisión', 400, 'INVALID_COMPLETION_STATUS');
            }

            await this.assertRequiredReportPhotos(inspectionId, tx);

            if (await this._recalculateMurosYVanosArea(inspectionId, tx) === 'inconsistent') {
                throw new AppError('Los ambientes superan el área total del inmueble. Revisa las medidas en Áreas o registra Muros y vanos manualmente.', 422, 'WALL_AREA_INCONSISTENT');
            }
            const areas = await tx.inspectionArea.findMany({
                where: { inspectionId },
                select: { id: true, name: true, calculatedAreaM2: true }
            });
            const muros = areas.find((area) => area.name.trim().toLowerCase() === 'muros y vanos');
            const total = areas.reduce((sum, area) => sum + this._toNumber(area.calculatedAreaM2), 0);
            if (!muros || muros.calculatedAreaM2 === null || total <= 0) {
                throw new AppError('Registra las medidas y el área Muros y vanos antes de finalizar', 400, 'MURS_Y_VANOS_REQUIRED');
            }

            const storedSummary = await tx.inspectionSummary.findUnique({ where: { inspectionId } });
            for (const key of ['generalConclusion', 'finalRecommendations', 'metricNotes']) {
                if (payload[key] !== undefined) this._assertExpectedSummary(storedSummary, key, payload.expected?.[key], this._toNullableText(payload[key]));
            }
            const generalConclusion = payload.generalConclusion === undefined
                ? storedSummary?.generalConclusion ?? (storedSummary ? null : defaults)
                : this._toNullableText(payload.generalConclusion);
            const finalRecommendations = payload.finalRecommendations === undefined
                ? storedSummary?.finalRecommendations
                : this._toNullableText(payload.finalRecommendations);
            if (!generalConclusion && !finalRecommendations) {
                throw new AppError('Completa la conclusión general o las recomendaciones finales antes de finalizar', 400, 'SUMMARY_REQUIRED');
            }
            const walls = this._toNumber(muros.calculatedAreaM2);
            await this._upsertMurosObservation(inspectionId, muros.id, walls / total * 100, walls, total, userId, tx);
            await this._recalculateSummary(inspectionId, tx, defaults);

            const canApprove = isMasterAdmin || ['admin', 'arquitecto'].includes(userRole);
            const requestedStatus = payload.reportStatus || storedSummary?.reportStatus;
            const summary = await tx.inspectionSummary.update({
                where: { inspectionId },
                data: {
                    generalConclusion,
                    finalRecommendations,
                    ...(payload.metricNotes !== undefined ? { metricNotes: this._toNullableText(payload.metricNotes) } : {}),
                    reportStatus: canApprove && requestedStatus === 'aprobado' ? 'aprobado' : 'listo_para_revision'
                }
            });
            const inspection = await tx.inspection.update({
                where: { id: inspectionId },
                data: { status: 'lista_revision', completedDate: null }
            });
            const history = await tx.inspectionStatusHistory.create({
                data: {
                    id: payload.completionId,
                    inspectionId,
                    changedByUserId: userId,
                    fromStatus: current.status,
                    toStatus: 'lista_revision',
                    reasonCode: statusChange?.reasonCode || null,
                    reasonLabel: statusChange?.reasonLabel || null,
                    comment: this._toNullableText(statusChange?.comment),
                    notifyClient: Boolean(statusChange?.notifyClient),
                    notifyInspector: Boolean(statusChange?.notifyInspector)
                }
            });
            await scheduleReportPreparation(tx, inspectionId, history.id);
            return { inspection, summary: this._serializeSummary(summary), history };
        });

        if (!result.repeated) {
            wakeReportPreparation();
            try {
                await notificationService.createAndNotifyForRoles(['admin', 'arquitecto', 'supervisor'], {
                    inspectionId,
                    type: 'inspection_ready_for_review',
                    title: 'Inspección lista para revisión',
                    message: `La inspección ${result.inspection.projectName} está lista para revisión. El borrador PDF se prepara automáticamente.`,
                    category: 'inspection',
                    sendEmail: true
                }, [result.inspection.inspectorId]);
            } catch (error) {
                logger.warn('No se pudo notificar el cierre de la inspección', { inspectionId, error: error.message });
            }
        }
        return result;
    }

    async _lockInspection(db, inspectionId) {
        await db.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
    }

    async assertRequiredReportPhotos(inspectionId, db) {
        const evidence = await db.photo.findMany({
            where: { inspectionId, type: { in: ['edificio', 'plano'] } },
            select: { type: true },
            distinct: ['type']
        });
        if (evidence.length < 2) {
            throw new AppError('Sincroniza la foto del edificio y el plano antes de finalizar', 400, 'REPORT_PHOTOS_REQUIRED');
        }
    }

    async _getInspectionWithAccess(inspectionId, userId, userRole, isMasterAdmin = false, db = prisma.inspecciones, allowSupervisor = false) {
        const inspection = await db.inspection.findUnique({
            where: { id: inspectionId }
        });

        if (!inspection) {
            throw new AppError('Inspección no encontrada', 404, 'INSPECTION_NOT_FOUND');
        }

        if (!isMasterAdmin && !['admin', 'arquitecto', 'inspector'].includes(userRole) &&
            !(allowSupervisor && userRole === 'supervisor')) {
            throw new AppError('No tienes permisos para acceder a esta inspección', 403, 'FORBIDDEN');
        }

        if (!isMasterAdmin && userRole === 'inspector' && inspection.inspectorId !== userId) {
            throw new AppError('No tienes permisos para acceder a esta inspección', 403, 'FORBIDDEN');
        }

        return inspection;
    }

    async _getAreaOrThrow(areaId, inspectionId, db = prisma.inspecciones) {
        const area = await db.inspectionArea.findFirst({
            where: { id: areaId, inspectionId }
        });

        if (!area) {
            throw new AppError('Área de inspección no encontrada', 404, 'AREA_NOT_FOUND');
        }

        return area;
    }

    async _getObservationOrThrow(observationId, inspectionId, db = prisma.inspecciones) {
        const observation = await db.inspectionObservation.findFirst({
            where: { id: observationId, inspectionId }
        });

        if (!observation) {
            throw new AppError('Observación técnica no encontrada', 404, 'OBSERVATION_NOT_FOUND');
        }

        return observation;
    }

    async _recalculateMurosYVanosArea(inspectionId, db = prisma.inspecciones) {
        const inspection = await db.inspection.findUnique({ where: { id: inspectionId }, select: { notes: true } });
        const match = inspection?.notes?.match(/\[department-inspection-meta\]([\s\S]*?)\[\/department-inspection-meta\]/);
        if (!match) return;
        let squareMeters;
        try {
            squareMeters = Number(JSON.parse(match[1]).squareMeters);
        } catch {
            return; // Historial sin metadatos válidos.
        }
        if (!Number.isFinite(squareMeters) || squareMeters <= 0) return;

        const areas = await db.inspectionArea.findMany({
            where: { inspectionId },
            select: { id: true, name: true, calculatedAreaM2: true, measurementMode: true }
        });
        const muros = areas.find((area) => area.name.trim().toLowerCase() === 'muros y vanos');
        if (!muros || muros.measurementMode === 'manual') return;
        const otherArea = areas.filter((area) => area.id !== muros.id)
            .reduce((sum, area) => sum + this._toNumber(area.calculatedAreaM2), 0);
        const difference = this._roundToTwo(squareMeters - otherArea);
        if (difference < 0) return 'inconsistent';
        if (muros.calculatedAreaM2 !== null && this._toNumber(muros.calculatedAreaM2) === difference) return;

        await db.inspectionArea.update({
            where: { id: muros.id },
            data: { calculatedAreaM2: difference, lengthM: difference, widthM: 1 }
        });
    }

    async _recalculateSummary(inspectionId, db, defaultConsideracion) {

        const [areas, observations] = await Promise.all([
            db.inspectionArea.findMany({ where: { inspectionId }, select: { calculatedAreaM2: true } }),
            db.inspectionObservation.findMany({ where: { inspectionId }, select: { severity: true } })
        ]);
        const counts = {
            totalAreaM2: this._roundToTwo(areas.reduce((sum, area) => sum + this._toNumber(area.calculatedAreaM2), 0)),
            totalObservations: observations.length,
            criticalObservations: observations.filter((item) => item.severity === 'critica').length,
            highObservations: observations.filter((item) => item.severity === 'alta').length,
            mediumObservations: observations.filter((item) => item.severity === 'media').length,
            lightObservations: observations.filter((item) => item.severity === 'leve').length
        };
        const summary = await db.inspectionSummary.upsert({
            where: { inspectionId },
            create: { inspectionId, ...counts, ...(defaultConsideracion ? { generalConclusion: defaultConsideracion } : {}) },
            update: counts
        });
        return summary;
    }

    async _getDefaultConsideracion() {
        const now = Date.now();
        if (this._defaultConsideracionCache && now - this._defaultConsideracionCache.ts < 60 * 1000) {
            return this._defaultConsideracionCache.value;
        }
        try {
            const rows = await prisma.admin.$queryRawUnsafe(
                `SELECT value FROM admin_settings WHERE key = 'default_consideracion'`
            );
            const value = rows && rows.length > 0 ? String(rows[0].value || '') : '';
            this._defaultConsideracionCache = { value: value.trim() || null, ts: now };
            return this._defaultConsideracionCache.value;
        } catch (error) {
            return null;
        }
    }

    _assertInspectionEditable(inspection, userRole, isMasterAdmin) {
        if (['finalizada', 'cancelada'].includes(inspection.status)) {
            throw new AppError('Una inspección cerrada no se puede editar', 400, 'INSPECTION_COMPLETED');
        }
        if (!isMasterAdmin && userRole === 'inspector' && inspection.status === 'lista_revision') {
            throw new AppError('La inspección ya no está disponible para edición del inspector', 400, 'INSPECTION_COMPLETED');
        }
    }

    async _upsertMurosObservation(inspectionId, areaId, percentage, murosM2, totalM2, userId, tx) {
        const isExceeded = percentage > 12;
        const pctText = percentage.toFixed(1);

        const title = isExceeded
            ? 'Superficie de muros y vanos fuera de rango'
            : 'Superficie de muros y vanos dentro de parámetros';

        const description = isExceeded
            ? `El área de muros y vanos representa el ${pctText}% del total del inmueble (${murosM2} m² de ${totalM2} m²). Esto supera el límite aceptable del 12%, lo que indica una proporción excesiva de superficie no habitable.`
            : `El área de muros y vanos representa el ${pctText}% del total del inmueble (${murosM2} m² de ${totalM2} m²). Se encuentra dentro del límite aceptable del 12%.`;

        const severity = isExceeded ? 'critica' : 'leve';
        const recommendation = isExceeded
            ? 'Revisar la distribución espacial del inmueble. Evaluar si la proporción de muros y vanos es funcional o representa un déficit de superficie habitable. Considerar ajustes en la distribución de ambientes.'
            : null;

        const db = tx.inspectionObservation;
        const current = await db.findFirst({
            where: {
                inspectionId,
                areaId,
                title: { in: ['Superficie de muros y vanos fuera de rango', 'Superficie de muros y vanos dentro de parámetros'] }
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
        });
        const fields = { title, description, severity, recommendation };
        if (current) {
            await db.update({ where: { id: current.id }, data: fields });
        } else {
            await db.create({
                data: {
                    ...fields,
                    inspectionId,
                    areaId,
                    type: 'estructura',
                    status: 'pendiente',
                    createdBy: userId
                }
            });
        }
    }

    _buildExecutionStats(summary, areas, observations, photos) {
        return {
            totalAreaM2: this._roundToTwo(areas.reduce((sum, area) => sum + this._toNumber(area.calculatedAreaM2), 0)),
            areasRegistered: areas.length,
            totalObservations: observations.length,
            criticalObservations: observations.filter(i => i.severity === 'critica').length,
            highObservations: observations.filter(i => i.severity === 'alta').length,
            mediumObservations: observations.filter(i => i.severity === 'media').length,
            lightObservations: observations.filter(i => i.severity === 'leve').length,
            photosCount: photos.length,
            reportStatus: summary?.reportStatus || 'borrador'
        };
    }

    _serializeArea(area) {
        return {
            ...area,
            lengthM: this._toNumber(area.lengthM, null),
            widthM: this._toNumber(area.widthM, null),
            ceilingHeightM: this._toNumber(area.ceilingHeightM, null),
            calculatedAreaM2: this._toNumber(area.calculatedAreaM2, null)
        };
    }

    _serializeObservation(obs) {
        return { ...obs, metricValue: this._toNumber(obs.metricValue, null) };
    }

    _serializePhoto(photo) {
        const { originalDigest, originalFormat, ...visible } = photo;
        return {
            ...visible,
            hasOriginal: Boolean(originalDigest && originalFormat),
            originalFormat: originalDigest ? originalFormat : undefined,
            latitude: this._toNumber(photo.latitude, null),
            longitude: this._toNumber(photo.longitude, null)
        };
    }

    _serializeSummary(summary) {
        if (!summary) return null;
        return { ...summary, totalAreaM2: this._toNumber(summary.totalAreaM2, 0) };
    }

    _calculateArea(lengthM, widthM) {
        const length = this._toNullableDecimal(lengthM);
        const width = this._toNullableDecimal(widthM);
        if (length === null || width === null) return null;
        return this._roundToTwo(length * width);
    }

    _toNullableDecimal(value) {
        if (value === undefined || value === null || value === '') return null;
        return this._roundToTwo(Number(value));
    }

    _toNullableText(value) {
        if (value === undefined || value === null) return null;
        const trimmed = String(value).trim();
        return trimmed ? trimmed : null;
    }

    _normalizeAreaName(value) {
        if (value === undefined || value === null) return '';
        return String(value).trim().toUpperCase();
    }

    _toNumber(value, fallback = 0) {
        if (value === undefined || value === null || value === '') return fallback;
        return Number(value);
    }

    _roundToTwo(value) {
        return Number(Number(value).toFixed(2));
    }
}

module.exports = new InspectionExecutionService();

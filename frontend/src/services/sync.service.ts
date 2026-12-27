import axios from 'axios'
import { getApiErrorMessage, isNetworkError } from '../api/axios'
import { assertSessionCurrent, currentSession } from '../auth/sessionIdentity'
import authService from './auth.service'
import { syncTransportAvailable } from './connectivity'
import inspectionService from './inspection.service'
import { areaFields, observationFields, photoFields } from '../utils/offlineEdits'
import { hasUnsavedPhotos } from '../utils/unsavedPhotos'
import { normalizeReportText, reportTextErrorCode, reportTextFields, reportTextState, summaryTextFields, type ReportTextField } from '../utils/reportTextLimits'
import {
    acknowledgeSyncItem,
    getPendingQueueItems,
    getServerIdForLocalId,
    getServerRevisionForLocalId,
    getUnsubmittedFieldDrafts,
    isCompletionItem,
    discardSyncQueueItem,
    updateSyncQueueItem,
    type OfflineSyncItem,
    type SyncReceipt,
} from '../utils/offlineDb'

// The server accepts originals up to this size. A larger one stays on the phone and the prepared photo is sent.
const maxOriginalBytes = 16 * 1024 * 1024

class OriginalNotConfirmed extends Error {}
class ConnectionPaused extends Error {
    constructor() { super('La conexión cambió. Los cambios pendientes siguen guardados en este teléfono.') }
}

class OfflineReviewRequired extends Error {
    readonly code = 'OFFLINE_REVIEW_REQUIRED'
}

const resolveId = async (accountId: string, id?: string) => {
    if (!id?.startsWith('local-')) return id
    const serverId = await getServerIdForLocalId(accountId, id)
    if (!serverId) throw new Error('La entidad asociada aún no se ha sincronizado')
    return serverId
}

export const needsOfflineReview = (item: OfflineSyncItem) =>
    item.errorCode === 'EXECUTION_EDIT_CONFLICT' || item.errorCode === 'OFFLINE_REVIEW_REQUIRED'

// The photo is safe on the phone; only the image storage is missing or not answering.
export const waitsForCloud = (item: OfflineSyncItem) => item.syncStatus === 'failed' && item.entityType === 'photo'
    && Boolean(item.nextRetryAt) && isCloudCode(item.errorCode)

// Everything else that fails is retried alone. The person is only asked when a retry will not solve it.
export const needsAttention = (item: OfflineSyncItem) => item.syncStatus === 'failed' && !waitsForCloud(item)
    && (!item.nextRetryAt || (item.attempts ?? 0) >= 6)

const isCloudCode = (code?: unknown) => typeof code === 'string' && (code.startsWith('CLOUDINARY_') || code === 'PHOTO_UPLOAD_UNCONFIRMED')

export function pendingReportTextFields(item: OfflineSyncItem) {
    if (item.errorCode !== reportTextErrorCode || !('data' in item)) return []
    const keys: readonly ReportTextField[] = item.entityType === 'observation' ? ['description', 'recommendation']
        : item.entityType === 'photo' ? ['caption']
            : item.entityType === 'summary' || item.entityType === 'completion' ? summaryTextFields : []
    const data = item.data as Record<string, unknown>
    return keys.flatMap(field => {
        const value = data[field]
        const { kind, label } = reportTextFields[field]
        return typeof value === 'string' && (item.textLimitFields?.length ? item.textLimitFields.includes(field) : reportTextState(kind, value).invalid)
            ? [{ field, kind, label, value }] : []
    })
}

function extractTextLimitFields(details: unknown): ReportTextField[] | undefined {
    if (!Array.isArray(details)) return
    return details.flatMap(item => {
        const field: unknown = item?.field
        return typeof field === 'string' && Object.hasOwn(reportTextFields, field) ? [field as ReportTextField] : []
    })
}

type ConflictValue = string | number | boolean | null
export type OfflineConflictReview = {
    item: OfflineSyncItem
    fields: { key: string; server: ConflictValue; proposed: ConflictValue }[]
    expected: Record<string, ConflictValue>
    expectedUpdatedAt?: string
}

async function getConflictReview(accountId: string, item: OfflineSyncItem): Promise<OfflineConflictReview> {
    const session = currentSession()
    assertSessionCurrent(session)
    if (authService.getCurrentUser()?.id !== accountId || !needsOfflineReview(item)) {
        throw new Error('Ese cambio ya no requiere revisión en esta sesión.')
    }
    if (item.action !== 'update' && item.action !== 'delete' && item.entityType !== 'summary') {
        throw new Error('Este envío no se puede combinar aquí. Cancela solo la solicitud de envío para conservar sus notas.')
    }
    const latest = await inspectionService.getExecution(item.inspectionId)
    assertSessionCurrent(session)
    let before: object
    let expectedUpdatedAt: string | undefined
    if (item.entityType === 'summary') {
        before = {
            generalConclusion: latest.summary?.generalConclusion ?? null,
            finalRecommendations: latest.summary?.finalRecommendations ?? null,
            metricNotes: latest.summary?.metricNotes ?? null,
            reportStatus: latest.summary?.reportStatus ?? 'borrador',
        }
    } else {
        const target = await resolveId(accountId, item.targetId)
        if (item.entityType === 'area') {
            const area = latest.areas.find(value => value.id === target)
            if (!area) throw new Error('El área ya no existe en el servidor. El cambio local se conserva.')
            before = areaFields(area)
            expectedUpdatedAt = area.updatedAt
        } else if (item.entityType === 'observation') {
            const observation = latest.observations.find(value => value.id === target)
            if (!observation) throw new Error('La observación ya no existe en el servidor. Tu texto sigue guardado aquí.')
            before = observationFields(observation)
            expectedUpdatedAt = observation.updatedAt
        } else {
            const photo = latest.photos.find(value => value.id === target)
            if (!photo) throw new Error('La foto ya no está en el servidor. El cambio local se conserva.')
            before = photoFields(photo)
            expectedUpdatedAt = photo.updatedAt
        }
    }
    const current = before as Record<string, ConflictValue>
    if (item.action === 'delete') {
        if (!expectedUpdatedAt) throw new Error('No hay una versión verificable. La eliminación sigue pendiente.')
        return {
            item, expectedUpdatedAt, expected: {},
            fields: Object.entries(current).map(([key, server]) => ({ key, server: server ?? null, proposed: null })),
        }
    }
    const fields = Object.entries(item.data)
        .filter(([key, value]) => key in current && value !== undefined)
        .map(([key, value]) => ({ key, server: current[key] ?? null, proposed: (value ?? null) as ConflictValue }))
    return { item, fields, expected: Object.fromEntries(fields.map(({ key, server }) => [key, server])) }
}

async function sendItem(accountId: string, item: OfflineSyncItem, assertActive: () => void): Promise<SyncReceipt> {
    const send = <T>(request: () => Promise<T>) => {
        assertActive()
        if (!syncTransportAvailable()) throw new ConnectionPaused()
        return request()
    }
    const id = item.inspectionId
    const deleteVersion = async () => {
        const known = item.action === 'delete' && (item.expectedUpdatedAt || (item.targetId?.startsWith('local-')
            ? await getServerRevisionForLocalId(accountId, item.targetId) : undefined))
        if (!known) {
            throw new OfflineReviewRequired('No se borró este registro. Compáralo con la versión del servidor para confirmar la eliminación.')
        }
        return known
    }
    switch (item.entityType) {
        case 'area': {
            if (item.action === 'create') {
                return send(() => inspectionService.createExecutionArea(id, { ...item.data, syncKey: item.data.syncKey || item.clientId }))
            }
            const target = (await resolveId(accountId, item.targetId))!
            if (item.action === 'update') {
                if (!item.data.expected) throw new OfflineReviewRequired('Este cambio previo a la actualización se guardó sin una versión de referencia. Compáralo antes de enviarlo.')
                return send(() => inspectionService.updateExecutionArea(id, target, item.data))
            }
            const expected = await deleteVersion()
            const { summary } = await send(() => inspectionService.deleteExecutionArea(id, target, expected))
            return { deletedId: target, summary }
        }
        case 'observation': {
            if (item.action !== 'delete' && item.data.areaId === 'metrico') {
                return send(() => inspectionService.updateExecutionSummary(id, { metricNotes: item.data.description || null }))
            }
            if (item.action === 'create') {
                const areaId = await resolveId(accountId, item.data.areaId)
                if (!areaId) throw new Error('Selecciona un área para la observación')
                return send(() => inspectionService.createExecutionObservation(id, { ...item.data, areaId, syncKey: item.clientId }))
            }
            const target = (await resolveId(accountId, item.targetId))!
            if (item.action === 'update') {
                if (!item.data.expected) throw new OfflineReviewRequired('Esta observación pendiente necesita compararse con la versión actual antes de enviarse.')
                const areaId = await resolveId(accountId, item.data.areaId)
                const expectedAreaId = await resolveId(accountId, item.data.expected.areaId)
                return send(() => inspectionService.updateExecutionObservation(id, target, {
                    ...item.data, areaId, expected: { ...item.data.expected, areaId: expectedAreaId },
                }))
            }
            const expected = await deleteVersion()
            const { summary } = await send(() => inspectionService.deleteExecutionObservation(id, target, expected))
            return { deletedId: target, summary }
        }
        case 'photo': {
            if (item.action === 'create') {
                const [areaId, observationId] = await Promise.all([
                    resolveId(accountId, item.data.areaId), resolveId(accountId, item.data.observationId),
                ])
                if (item.data.type === 'observacion' && !observationId) {
                    throw new Error('Selecciona una observación para esta foto')
                }
                if (item.data.type === 'area' && !areaId && !observationId) {
                    throw new Error('Selecciona el área a la que pertenece esta foto')
                }
                const file = item.file
                    ? new File([item.file], item.fileName || 'offline-photo.jpg', {
                        type: item.fileType || item.file.type || 'image/jpeg',
                    })
                    : undefined
                const payload = { ...item.data, areaId, observationId, clientId: item.clientId }
                if (!item.originalFile || (file && item.originalFile.size > maxOriginalBytes)) return send(() => inspectionService.createExecutionPhoto(id, payload, file))
                const receipt = await send(() => inspectionService.createExecutionPhoto(id, payload, file, item.originalFile))
                if (!receipt.photo.hasOriginal) throw new OriginalNotConfirmed('El servidor todavía no confirmó el original. Se conserva en este equipo.')
                return receipt
            }
            const target = (await resolveId(accountId, item.targetId))!
            if (item.action === 'update') {
                return { photo: await send(() => inspectionService.updateExecutionPhoto(id, target, item.data)) }
            }
            const expected = await deleteVersion()
            await send(() => inspectionService.deletePhoto(target, expected))
            return { deletedId: target }
        }
        case 'summary':
            return send(() => inspectionService.updateExecutionSummary(id, item.data))
        case 'status':
            return item.data.status === 'lista_revision'
                ? send(() => inspectionService.completeExecution(id))
                : { inspection: await send(() => inspectionService.updateStatus(id, item.data)) }
        case 'completion':
            return send(() => inspectionService.completeExecution(id, item.data))
    }
}

type SyncResult = { id: string; success: boolean; message?: string }

function rank(item: OfflineSyncItem) {
    if (item.entityType === 'area') return item.action === 'delete' ? 5 : 0
    if (item.entityType === 'observation') return item.action === 'delete' ? 4 : item.data.areaId === 'metrico' ? 6 : 1
    if (item.entityType === 'photo') return item.action === 'delete' ? 3 : 2
    if (item.entityType === 'summary') return 6
    return 7
}

function linkedTo(item: OfflineSyncItem, prior: OfflineSyncItem) {
    if (item.inspectionId !== prior.inspectionId) return false
    const subject = 'targetId' in prior ? prior.targetId : 'clientId' in prior ? prior.clientId : undefined
    if ('targetId' in item && item.targetId === subject && item.entityType === prior.entityType) return true
    const references = (change: OfflineSyncItem) => 'data' in change ? change.data : {}
    const data = references(item)
    const priorData = references(prior)
    if (prior.action === 'create' && subject) {
        if (prior.entityType === 'area' && 'areaId' in data && data.areaId === subject) return true
        if (prior.entityType === 'observation' && 'observationId' in data && data.observationId === subject) return true
    }
    if (item.action === 'delete') {
        if (item.entityType === 'area' && 'areaId' in priorData && priorData.areaId === item.targetId) return true
        if (item.entityType === 'observation' && 'observationId' in priorData && priorData.observationId === item.targetId) return true
    }
    return rank(item) === 6 && rank(prior) === 6
}

const missingDeleteCode = { area: 'AREA_NOT_FOUND', observation: 'OBSERVATION_NOT_FOUND', photo: 'PHOTO_NOT_FOUND' }

let localLock: Promise<unknown> = Promise.resolve()

function withSyncLock<T>(accountId: string, action: (assertActive: () => void) => Promise<T>): Promise<T> {
    const session = currentSession()
    const assertActive = () => {
        assertSessionCurrent(session)
        if (!accountId || authService.getCurrentUser()?.id !== accountId) throw new Error('La cuenta cambió durante la sincronización')
    }
    const guarded = () => { assertActive(); return action(assertActive) }
    // Web Locks also serializes tabs. The fallback serializes consumers in this tab.
    const run = async (): Promise<T> => {
        if (globalThis.navigator?.locks) return await navigator.locks.request(`curiel-inspection-sync:${accountId}`, guarded)
        return guarded()
    }
    const task = localLock.then(run, run)
    localLock = task.catch(() => undefined)
    return task
}

async function runSync(accountId: string, assertActive: () => void, inspectionId?: string, automatic = false, retryAfterReconnect = false): Promise<SyncResult[]> {
    const results: SyncResult[] = []
    const deferred = new Set<string>()
    const pausedInspections = new Set<string>()
    let cloudDown = false
    for (;;) {
        assertActive()
        if (!syncTransportAvailable()) return results
        const queue = await getPendingQueueItems(accountId, inspectionId)
        if (!queue.length) break
        let progressed = false
        const ordered = queue.sort((left, right) => rank(left) - rank(right))
        const waiting: OfflineSyncItem[] = []
        const cloudPaused = automatic && !retryAfterReconnect && queue.some(item => waitsForCloud(item) && item.nextRetryAt! > Date.now())
        for (const item of ordered) {
            if (!syncTransportAvailable()) return results
            if (pausedInspections.has(item.inspectionId) || deferred.has(item.id) || waiting.some(prior => linkedTo(item, prior))
                || ('waitsFor' in item && item.waitsFor?.some(id => !results.some(result => result.success && result.id === id)
                    && queue.some(change => change.id === id)))) {
                waiting.push(item)
                continue
            }
            if (((cloudPaused || cloudDown) && item.entityType === 'photo' && item.action === 'create')
                || needsOfflineReview(item) || (item.errorCode === reportTextErrorCode && pendingReportTextFields(item).length > 0)
                || (automatic && item.syncStatus === 'failed' && (!item.nextRetryAt || (!retryAfterReconnect && item.nextRetryAt > Date.now())))) {
                waiting.push(item)
                continue
            }
            if (isCompletionItem(item)) {
                const pending = await getPendingQueueItems(accountId, item.inspectionId)
                if (pending.some((change) => !isCompletionItem(change)) || hasUnsavedPhotos(accountId, item.inspectionId)) continue
            }
            try {
                if (isCompletionItem(item)) {
                    const drafts = await getUnsubmittedFieldDrafts(accountId, item.inspectionId)
                    if (drafts.length) throw new Error('Hay borradores guardados que todavía no se han adjuntado: ' + drafts.join(', ') + '.')
                    if (hasUnsavedPhotos(accountId, item.inspectionId)) continue
                }
                const receipt = await sendItem(accountId, item, assertActive)
                assertActive()
                await acknowledgeSyncItem(accountId, item, receipt)
                progressed = true
                results.push({ id: item.id, success: true })
            } catch (error) {
                assertActive()
                if (error instanceof ConnectionPaused) return results
                if (item.action === 'delete' && axios.isAxiosError(error) && error.response?.status === 404
                    && error.response.data?.error?.code === missingDeleteCode[item.entityType]) {
                    await acknowledgeSyncItem(accountId, item, { deletedId: await resolveId(accountId, item.targetId) })
                    progressed = true
                    results.push({ id: item.id, success: true })
                    continue
                }
                if (isCompletionItem(item) && item.entityType === 'status' && axios.isAxiosError(error) &&
                    ['INSPECTION_COMPLETED', 'INVALID_COMPLETION_STATUS'].includes(error.response?.data?.error?.code)) {
                    const current = await inspectionService.getExecution(item.inspectionId).catch(() => null)
                    if (current && ['lista_revision', 'finalizada'].includes(current.inspection.status)) {
                        await acknowledgeSyncItem(accountId, item, current)
                        progressed = true
                        results.push({ id: item.id, success: true })
                        continue
                    }
                }
                const message = getApiErrorMessage(error, 'Error al sincronizar')
                const status = axios.isAxiosError(error) ? error.response?.status : undefined
                const transient = error instanceof OriginalNotConfirmed || isNetworkError(error)
                    || status === 408 || status === 429 || (status ?? 0) >= 500
                const code = error instanceof OfflineReviewRequired ? error.code
                    : error instanceof OriginalNotConfirmed ? 'PHOTO_ORIGINAL_NOT_CONFIRMED'
                    : axios.isAxiosError(error) ? error.response?.data?.error?.code : undefined
                const cloud = item.entityType === 'photo' && isCloudCode(code) && transient
                const attempts = (item.attempts ?? 0) + 1
                await updateSyncQueueItem(accountId, item.id, {
                    syncStatus: 'failed', errorMessage: message, errorCode: typeof code === 'string' ? code : null,
                    textLimitFields: code === reportTextErrorCode && axios.isAxiosError(error)
                        ? extractTextLimitFields(error.response?.data?.error?.details) : undefined,
                    attempts, nextRetryAt: transient ? Date.now() + Math.min(cloud ? 600_000 : 120_000, 2000 * 2 ** Math.min(attempts, 9)) : undefined,
                })
                waiting.push(item)
                deferred.add(item.id)
                // Without image storage, areas, measurements and notes must still reach the server.
                if (cloud) cloudDown = true
                else if (transient || status === 401 || status === 403) pausedInspections.add(item.inspectionId)
                results.push({ id: item.id, success: false, message })
            }
        }
        if (!progressed) break
    }
    return results
}

export default {
    syncPendingInspectionChanges: (accountId: string, inspectionId?: string, forceSync = true, automatic = false, retryAfterReconnect = false) =>
        forceSync ? withSyncLock(accountId, (assertActive) => runSync(accountId, assertActive, inspectionId, automatic, retryAfterReconnect)) : Promise.resolve([]),
    getConflictReview,
    correctReportText: (accountId: string, original: OfflineSyncItem, values: Partial<Record<ReportTextField, string>>) =>
        withSyncLock(accountId, async () => {
            const item = (await getPendingQueueItems(accountId, original.inspectionId)).find(value => value.id === original.id)
            if (!item || !('data' in item) || item.updatedAt !== original.updatedAt || item.errorCode !== reportTextErrorCode) {
                throw new Error('El cambio pendiente varió. Vuelve a abrirlo para corregir su texto.')
            }
            const fields = pendingReportTextFields(item)
            if (!fields.length) throw new Error('No se encontraron los campos que requieren corrección.')
            const data = { ...item.data }
            const edits: Partial<Record<ReportTextField, string | null>> = {}
            for (const { field, kind, label } of fields) {
                const text = values[field]
                if (text === undefined || reportTextState(kind, text).invalid) {
                    throw new Error(`${label}: revisa la longitud antes de guardar.`)
                }
                edits[field] = normalizeReportText(text) || null
            }
            await updateSyncQueueItem(accountId, item.id, {
                data: { ...data, ...edits }, syncStatus: 'pending', errorCode: null, errorMessage: null, textLimitFields: undefined,
                nextRetryAt: undefined, attempts: 0,
            } as Partial<OfflineSyncItem>)
        }),
    confirmConflictReview: (accountId: string, review: OfflineConflictReview) =>
        withSyncLock(accountId, async () => {
            const item = (await getPendingQueueItems(accountId, review.item.inspectionId)).find(value => value.id === review.item.id)
            if (!item || item.updatedAt !== review.item.updatedAt || !needsOfflineReview(item)) {
                throw new Error('El cambio pendiente varió. Vuelve a compararlo antes de confirmar.')
            }
            if (item.action === 'delete' && !review.expectedUpdatedAt) throw new Error('No se pudo verificar la versión del registro.')
            if (item.action !== 'delete' && item.action !== 'update' && item.entityType !== 'summary') throw new Error('El cambio no admite una nueva base.')
            const patch = item.action === 'delete' ? { expectedUpdatedAt: review.expectedUpdatedAt }
                : { data: { ...item.data, expected: review.expected } }
            await updateSyncQueueItem(accountId, item.id, {
                ...item, ...patch, syncStatus: 'pending', errorCode: null, errorMessage: null, nextRetryAt: undefined,
            } as Partial<OfflineSyncItem>)
        }),
    discardChange: (accountId: string, id: string) => withSyncLock(accountId, () => discardSyncQueueItem(accountId, id)),
    afterInspectionSync: <T>(accountId: string, inspectionId: string, action: () => Promise<T>) =>
        withSyncLock(accountId, async (assertActive) => {
            if (hasUnsavedPhotos(accountId, inspectionId)) throw new Error('Resuelve las fotos que todavía no se han guardado antes de enviar.')
            const drafts = await getUnsubmittedFieldDrafts(accountId, inspectionId)
            if (drafts.length) throw new Error('Guarda o adjunta los borradores antes de enviar: ' + drafts.join(', ') + '.')
            await runSync(accountId, assertActive, inspectionId)
            if ((await getPendingQueueItems(accountId, inspectionId)).length > 0 || hasUnsavedPhotos(accountId, inspectionId)) {
                throw new Error('Todavía hay cambios que deben sincronizarse antes de cerrar la inspección')
            }
            assertActive()
            if (!syncTransportAvailable()) throw new ConnectionPaused()
            return action()
        }),
}

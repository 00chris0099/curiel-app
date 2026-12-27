import { openDB, type DBSchema } from 'idb'
import { publishOfflineChange } from './offlineEvents'
import { hasUnsavedPhotos, PhotoInputError } from './unsavedPhotos'
import { parseDepartmentInspectionNotes } from './inspectionMetadata'
import { areaMeasurement, calculateWallMeasurement, isWallArea } from './wallMeasurements'
import { createBoundedBitmap } from './inspectionPhotoInput'
import { captureDraftHasChanges } from './captureDraftChanges'
import { archivePhoto } from './photoArchive'
import type { ReportTextField } from './reportTextLimits'
import type {
  Inspection,
  InspectionExecutionData,
  UpdateInspectionExecutionSummaryDto,
  UpdateInspectionStatusDto,
  CreateInspectionAreaDto,
  UpdateInspectionAreaDto,
  CreateInspectionObservationDto,
  UpdateInspectionObservationDto,
  CreateInspectionPhotoDto,
  CompleteInspectionDto,
  UpdateInspectionPhotoDto,
  InspectionArea,
  InspectionObservation,
  InspectionPhoto,
} from '../types'

export type OfflineSyncStatus = 'pending' | 'synced' | 'failed'
export type OfflineEntityType = 'area' | 'observation' | 'photo' | 'summary' | 'status' | 'completion'
export type OfflineEntityAction = 'create' | 'update' | 'delete' | 'upsert'

export type ExecutionDraft = {
  inspectionId: string
  areaForm?: Record<string, unknown>
  manualAreaForm?: Record<string, unknown>
  observationForm?: Record<string, unknown>
  summaryForm?: Record<string, unknown>
  metricNotes?: string | null
  expected?: UpdateInspectionExecutionSummaryDto['expected']
  generalPhotoForm?: Record<string, unknown>
  areaPhotoForm?: Record<string, unknown>
  selectedAreaId?: string | null
  updatedAt: string
  fieldValue?: unknown
}

export type OfflineSyncItemPayload =
  | ({ entityType: 'area'; action: 'create'; data: CreateInspectionAreaDto; clientId: string })
  | ({ entityType: 'area'; action: 'update'; targetId: string; data: UpdateInspectionAreaDto })
  | ({ entityType: 'area'; action: 'delete'; targetId: string; expectedUpdatedAt?: string })
  | ({ entityType: 'observation'; action: 'create'; data: CreateInspectionObservationDto; clientId: string })
  | ({ entityType: 'observation'; action: 'update'; targetId: string; data: UpdateInspectionObservationDto })
  | ({ entityType: 'observation'; action: 'delete'; targetId: string; expectedUpdatedAt?: string })
  | ({ entityType: 'photo'; action: 'create'; data: CreateInspectionPhotoDto; clientId: string; file?: Blob | null; fileName?: string; fileType?: string; originalFile?: File; previewUrl?: string; waitsFor?: string[] })
  | ({ entityType: 'photo'; action: 'update'; targetId: string; data: UpdateInspectionPhotoDto })
  | ({ entityType: 'photo'; action: 'delete'; targetId: string; expectedUpdatedAt?: string })
  | ({ entityType: 'summary'; action: 'upsert'; data: UpdateInspectionExecutionSummaryDto })
  | ({ entityType: 'status'; action: 'upsert'; data: UpdateInspectionStatusDto })
  | ({ entityType: 'completion'; action: 'upsert'; data: CompleteInspectionDto })

export type OfflineSyncItem = {
  id: string
  inspectionId: string
  syncStatus: OfflineSyncStatus
  errorMessage?: string | null
  errorCode?: string | null
  textLimitFields?: ReportTextField[]
  nextRetryAt?: number
  attempts?: number
  createdAt: string
  updatedAt: string
} & OfflineSyncItemPayload

type LocalIdMapping = {
  localId: string
  serverId: string
  serverUpdatedAt?: string
  updatedAt: string
}

type CachedInspection = {
  id: string
  data: Inspection
  inspectorId?: string
  updatedAt: string
}

type CachedInspectionDetail = {
  inspectionId: string
  data: Inspection
  updatedAt: string
}

type CachedExecutionData = {
  inspectionId: string
  data: InspectionExecutionData
  updatedAt: string
}

export type SyncReceipt = Partial<Pick<InspectionExecutionData, 'inspection' | 'summary'>> & {
  area?: InspectionArea
  observation?: InspectionObservation
  photo?: InspectionPhoto
  deletedId?: string
}

interface OfflineDbSchema extends DBSchema {
  cached_inspections: {
    key: string
    value: CachedInspection
    indexes: {
      'by-inspector': string
    }
  }
  cached_inspection_details: {
    key: string
    value: CachedInspectionDetail
  }
  cached_execution_data: {
    key: string
    value: CachedExecutionData
  }
  cached_photo_previews: {
    key: string
    value: { key: string; blob: Blob; savedAt: number }
    indexes: { 'by-age': number }
  }
  executionDrafts: {
    key: string
    value: ExecutionDraft
  }
  syncQueue: {
    key: string
    value: OfflineSyncItem
    indexes: {
      'by-inspection': string
      'by-status': OfflineSyncStatus
    }
  }
  localIdMappings: {
    key: string
    value: LocalIdMapping
  }
}

const DB_VERSION = 4
const localReadDeadline = 4500

async function withinLocalReadDeadline<T>(read: Promise<T>, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([read, new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout?.()
        reject(new Error('No se pudo acceder a los datos guardados en este teléfono.'))
      }, localReadDeadline)
    })])
  } finally { clearTimeout(timer) }
}

// El almacén antiguo no identificaba al propietario. Nunca se abre ni se migra a otra cuenta.
const databases = new Map<string, ReturnType<typeof openAccountDatabase>>()

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    // A page kept alive by the browser must not hold the local store open for the next page.
    // Closing a connection lets its already-started transactions finish; it does not delete any data.
    for (const pending of databases.values()) void pending.then(db => db.close(), () => undefined)
    databases.clear()
  })
}

function dbForAccount(accountId: string) {
  if (!accountId) throw new Error('Inicia sesión para acceder a datos guardados en este equipo')
  let pending = databases.get(accountId)
  if (!pending) {
    const nativeOpen = openAccountDatabase(accountId)
    const attempt = withinLocalReadDeadline(nativeOpen, () => {
      // The native request may still finish after our timeout. Don't leave an unused connection open.
      void nativeOpen.then(db => db.close(), () => undefined)
    })
    pending = attempt
    databases.set(accountId, pending)
    void attempt.catch(() => { if (databases.get(accountId) === attempt) databases.delete(accountId) })
  }
  return pending
}

const openAccountDatabase = (accountId: string) => openDB<OfflineDbSchema>(
  `curiel-offline-account-${encodeURIComponent(accountId)}`, DB_VERSION, {
  blocking(_version, _next, event) {
    // A tab from an older release must not hold a new tab's IndexedDB upgrade open.
    (event.target as IDBDatabase | null)?.close()
    databases.delete(accountId)
  },
  terminated() { databases.delete(accountId) },
  upgrade(db, oldVersion, _newVersion, transaction) {
    if (oldVersion < 1) {
      if (!db.objectStoreNames.contains('executionDrafts')) {
        db.createObjectStore('executionDrafts', { keyPath: 'inspectionId' })
      }

      if (!db.objectStoreNames.contains('syncQueue')) {
        const store = db.createObjectStore('syncQueue', { keyPath: 'id' })
        store.createIndex('by-inspection', 'inspectionId')
        store.createIndex('by-status', 'syncStatus')
      }

      if (!db.objectStoreNames.contains('localIdMappings')) {
        db.createObjectStore('localIdMappings', { keyPath: 'localId' })
      }
    }

    if (oldVersion < 2) {
      if (!db.objectStoreNames.contains('cached_inspections')) {
        db.createObjectStore('cached_inspections', { keyPath: 'id' })
      }

      if (!db.objectStoreNames.contains('cached_inspection_details')) {
        db.createObjectStore('cached_inspection_details', { keyPath: 'inspectionId' })
      }

      if (!db.objectStoreNames.contains('cached_execution_data')) {
        db.createObjectStore('cached_execution_data', { keyPath: 'inspectionId' })
      }
    }

    if (oldVersion < 4 && !db.objectStoreNames.contains('cached_photo_previews')) {
      const store = db.createObjectStore('cached_photo_previews', { keyPath: 'key' })
      store.createIndex('by-age', 'savedAt')
    }

    if (oldVersion < 3) {
      if (db.objectStoreNames.contains('cached_inspections')) {
        const store = transaction.objectStore('cached_inspections')
        if (!store.indexNames.contains('by-inspector')) {
          store.createIndex('by-inspector', 'inspectorId')
        }
      }
    }
  },
})

const photoPreviewKey = (photo: InspectionPhoto) => JSON.stringify([photo.inspectionId, photo.id, photo.url])
const photoPreviewLimit = 96
const photoPreviewBytes = 768 * 1024

export async function getOfflinePhotoPreviews(accountId: string, photos: InspectionPhoto[]) {
  const db = await dbForAccount(accountId)
  const tx = db.transaction('cached_photo_previews')
  const results = await Promise.all(photos.map(async photo => {
    const saved = await tx.store.get(photoPreviewKey(photo))
    return saved ? [photo.id, saved.blob] as const : undefined
  }))
  return new Map(results.filter(result => result !== undefined))
}

async function retrievePhotoPreview(photo: InspectionPhoto, signal: AbortSignal) {
  const source = new URL(photo.url)
  if (source.origin !== 'https://res.cloudinary.com' || source.username || source.password) return
  // Reducir imágenes públicas estándar sin copiar credenciales ni enlaces firmados.
  source.pathname = source.pathname.replace(/^(\/[^/]+\/image\/upload\/)(v\d+\/)/, '$1c_limit,w_900,h_900,q_auto:good,f_jpg/$2')
  const response = await fetch(source, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), cache: 'no-store',
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  const type = response.headers.get('Content-Type')?.split(';')[0]
  if (!response.ok || !response.body || !type || !/^image\/(jpeg|png|webp|avif)$/i.test(type)) return
  const stream = response.body.getReader()
  const pieces: Uint8Array<ArrayBuffer>[] = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await stream.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > photoPreviewBytes) return
      pieces.push(value.slice())
    }
    if (bytes) return new Blob(pieces, { type })
  } finally {
    await stream.cancel().catch(() => undefined)
  }
}

type PreviewEntry = { key: string; blob: Blob; savedAt: number }

async function writePhotoPreviews(accountId: string, entries: PreviewEntry[]) {
  if (!entries.length) return
  const db = await dbForAccount(accountId)
  const tx = db.transaction('cached_photo_previews', 'readwrite')
  await Promise.all(entries.map(item => tx.store.put(item)))
  const excess = (await tx.store.count()) - photoPreviewLimit
  if (excess > 0) {
    const oldKeys = await tx.store.index('by-age').getAllKeys(undefined, excess)
    await Promise.all(oldKeys.map(key => tx.store.delete(key)))
  }
  await tx.done
}

async function localPhotoPreview(file: Blob): Promise<Blob | null> {
  if (file.size <= photoPreviewBytes) return file
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const image = await createBoundedBitmap(file, 960, 640, 'low')
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 960 / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const thumbnail = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82))
    return thumbnail && thumbnail.size <= photoPreviewBytes ? thumbnail : null
  } finally {
    image.close()
  }
}

export async function prepareOfflinePhotos(accountId: string, photos: InspectionPhoto[], signal: AbortSignal) {
  const db = await dbForAccount(accountId)
  const selected = photos.filter(photo => photo.url.startsWith('https://res.cloudinary.com/')).slice(0, photoPreviewLimit)
  for (let offset = 0; offset < selected.length && !signal.aborted; offset += 4) {
    const batch = await Promise.all(selected.slice(offset, offset + 4).map(async photo => {
      const key = photoPreviewKey(photo)
      const existing = await db.get('cached_photo_previews', key)
      const blob = existing?.blob ?? await retrievePhotoPreview(photo, signal).catch(() => undefined)
      return blob && { key, blob, savedAt: Date.now() }
    }))
    if (signal.aborted) return
    await writePhotoPreviews(accountId, batch.filter(item => item !== undefined))
  }
}

export const safeArray = <T,>(value: T[] | null | undefined): T[] => Array.isArray(value) ? value : []

export const createLocalId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`

export const completionQueueId = (inspectionId: string) => `complete:${inspectionId}`

export const isCompletionItem = (item: OfflineSyncItem) =>
  item.entityType === 'completion' || (item.entityType === 'status' && item.data.status === 'lista_revision')

export const photoQueueKey = async (file: Blob, context: Pick<CreateInspectionPhotoDto, 'type' | 'areaId' | 'observationId'>) => {
  if (!globalThis.crypto?.subtle) return createLocalId('local-photo')
  const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const signature = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  const key = new TextEncoder().encode(JSON.stringify([signature, context.type, context.areaId, context.observationId]))
  return `local-photo-${hex(await crypto.subtle.digest('SHA-256', key)).slice(0, 48)}`
}

// The hash part of a key. A photo attached again after deleting it adds a suffix to stay distinct.
const photoKeyStem = (key: string) => key.length >= 60 && key.startsWith('local-photo-') ? key.slice(0, 48) : key

// Attaching a photo again while its deletion is still queued is a new photo, not a repeat of the old one.
// It waits for that deletion: otherwise the server would match the old copy and then delete it.
export async function newPhotoIdentity(accountId: string, inspectionId: string, file: Blob, context: Pick<CreateInspectionPhotoDto, 'type' | 'areaId' | 'observationId'>) {
  const clientId = await photoQueueKey(file, context)
  const queue = await getPendingQueueItems(accountId, inspectionId)
  const deletions = queue.filter(item => item.entityType === 'photo' && item.action === 'delete')
  if (!deletions.length) return { clientId }
  const db = await dbForAccount(accountId)
  const mappings = await db.getAll('localIdMappings')
  // The same photo may have been taken before its area or observation received a server ID.
  const aliases = (id?: string) => [id, ...mappings.filter(mapping => id && mapping.serverId === id).map(mapping => mapping.localId)]
  const stems = new Set<string>([photoKeyStem(clientId)])
  for (const areaId of aliases(context.areaId)) {
    for (const observationId of aliases(context.observationId)) {
      if (areaId !== context.areaId || observationId !== context.observationId) {
        stems.add(photoKeyStem(await photoQueueKey(file, { ...context, areaId, observationId })))
      }
    }
  }
  const saved = (await db.get('cached_execution_data', inspectionId))?.data.photos ?? []
  const deletedKeys = (targetId: string) => [targetId, saved.find(photo => photo.id === targetId)?.clientId,
    ...mappings.filter(mapping => mapping.serverId === targetId).map(mapping => mapping.localId)]
  const matches = (key?: string | null) => Boolean(key && stems.has(photoKeyStem(key)))
  const waitsFor = deletions.filter(item => 'targetId' in item && deletedKeys(item.targetId).some(matches)).map(item => item.id)
  if (!waitsFor.length) return { clientId }
  const removed = new Set(deletions.flatMap(item => 'targetId' in item ? [item.targetId] : []))
  const repeated = queue.find(item => item.entityType === 'photo' && item.action === 'create'
    && matches(item.clientId) && !removed.has(item.clientId))
  if (repeated && 'clientId' in repeated) return { clientId: repeated.clientId }
  return { clientId: `${photoKeyStem(clientId).slice(0, 48)}-${Math.random().toString(36).slice(2, 10).padEnd(11, '0')}`, waitsFor }
}

// Cached inspections list
export const saveCachedInspections = async (accountId: string, inspections: Inspection[]) => {
  const db = await dbForAccount(accountId)
  const updatedAt = new Date().toISOString()
  const tx = db.transaction('cached_inspections', 'readwrite')
  for (const inspection of inspections) {
    await tx.store.put({
      id: inspection.id,
      data: inspection,
      inspectorId: inspection.inspectorId || '',
      updatedAt,
    })
  }
  await tx.done
}

export const getCachedInspections = async (accountId: string, inspectorId?: string) => {
  const db = await dbForAccount(accountId)
  if (inspectorId) {
    return db.getAllFromIndex('cached_inspections', 'by-inspector', inspectorId)
  }
  return db.getAll('cached_inspections')
}

// Cached inspection details
export const saveCachedInspectionDetail = async (accountId: string, inspectionId: string, data: Inspection) => {
  const db = await dbForAccount(accountId)
  await db.put('cached_inspection_details', { inspectionId, data, updatedAt: new Date().toISOString() })
}

export const getCachedInspectionDetail = async (accountId: string, inspectionId: string) => {
  const db = await dbForAccount(accountId)
  return db.get('cached_inspection_details', inspectionId)
}

// Cached execution data
const executionStamp = (previous?: string) => new Date(Math.max(Date.now(), (Date.parse(previous ?? '') || 0) + 1)).toISOString()

export async function cacheDeclaredAreaUpdate(accountId: string, inspection: Inspection) {
  const db = await dbForAccount(accountId)
  const tx = db.transaction(['cached_execution_data', 'cached_inspection_details'], 'readwrite')
  const execution = tx.objectStore('cached_execution_data')
  const snapshot = await execution.get(inspection.id)
  if (snapshot?.data.inspection && Date.parse(snapshot.data.inspection.updatedAt) <= Date.parse(inspection.updatedAt)) {
    await execution.put({ ...snapshot, updatedAt: executionStamp(snapshot.updatedAt), data: {
      ...snapshot.data,
      inspection: { ...snapshot.data.inspection, notes: inspection.notes, updatedAt: inspection.updatedAt },
    } })
  }
  await tx.objectStore('cached_inspection_details').put({ inspectionId: inspection.id, data: inspection, updatedAt: new Date().toISOString() })
  await tx.done
}

export const saveCachedExecutionData = async (accountId: string, inspectionId: string, data: InspectionExecutionData, expectedStamp?: string | null) => {
  const db = await dbForAccount(accountId)
  const tx = db.transaction('cached_execution_data', 'readwrite')
  const current = await tx.store.get(inspectionId)
  if (expectedStamp !== undefined && expectedStamp !== (current?.updatedAt ?? null)) {
    await tx.done
    return current?.data
  }
  await tx.store.put({ inspectionId, data, updatedAt: executionStamp(current?.updatedAt) })
  await tx.done
  return data
}

export const forgetExecutionSnapshot = async (accountId: string, inspectionId: string) => {
  const db = await dbForAccount(accountId)
  const tx = db.transaction(['cached_execution_data', 'cached_inspection_details', 'cached_inspections'], 'readwrite')
  await Promise.all([
    tx.objectStore('cached_execution_data').delete(inspectionId),
    tx.objectStore('cached_inspection_details').delete(inspectionId),
    tx.objectStore('cached_inspections').delete(inspectionId),
  ])
  await tx.done
}

export const getCachedExecutionData = async (accountId: string, inspectionId: string) => {
  const db = await dbForAccount(accountId)
  return db.get('cached_execution_data', inspectionId)
}

// Backward compatibility aliases
export const saveExecutionSnapshot = saveCachedExecutionData
export const getExecutionSnapshot = getCachedExecutionData

export const getExecutionDraft = async (accountId: string, inspectionId: string) => {
  const db = await dbForAccount(accountId)
  return withinLocalReadDeadline(db.get('executionDrafts', inspectionId))
}

// A second tab may read the same draft. Only edit or clear the version this tab actually read or wrote.
export const writeExecutionDraft = async (
  accountId: string, inspectionId: string, expectedStamp: string | null,
  draft: Pick<ExecutionDraft, 'metricNotes' | 'summaryForm' | 'expected'> | null,
): Promise<{ saved: true; stamp: string | null } | { saved: false }> => {
  const db = await dbForAccount(accountId)
  const tx = db.transaction('executionDrafts', 'readwrite')
  const current = await tx.store.get(inspectionId)
  if ((current?.updatedAt ?? null) !== expectedStamp) {
    await tx.done
    return { saved: false }
  }
  const other: Partial<ExecutionDraft> = { ...current }
  delete other.inspectionId
  delete other.updatedAt
  delete other.summaryForm
  delete other.metricNotes
  delete other.expected
  if (!draft && !Object.keys(other).length) {
    if (current) await tx.store.delete(inspectionId)
    await tx.done
    return { saved: true, stamp: null }
  }
  const stamp = executionStamp(current?.updatedAt)
  await tx.store.put({ ...other, ...draft, inspectionId, updatedAt: stamp })
  await tx.done
  return { saved: true, stamp }
}

const observationCatalogKey = 'catalog:observations'
export const getObservationCatalog = async (accountId: string) => {
  const db = await dbForAccount(accountId)
  const record = await db.get('executionDrafts', observationCatalogKey)
  if (!record) return undefined
  if (!Array.isArray(record.fieldValue) || !record.fieldValue.every(item => typeof item === 'string')) {
    throw new Error('El catálogo local no se pudo leer.')
  }
  return record.fieldValue as string[]
}
export const saveObservationCatalog = async (accountId: string, entries: string[]) => {
  if (entries.length > 40 || entries.some(item => !item.trim() || item.length > 240)) {
    throw new Error('El catálogo admite hasta 40 textos de 240 caracteres.')
  }
  const db = await dbForAccount(accountId)
  await db.put('executionDrafts', { inspectionId: observationCatalogKey, fieldValue: entries, updatedAt: new Date().toISOString() })
}

const fieldDraftWrites = new Map<string, Promise<void>>()

const fieldDraftKey = (inspectionId: string, subject: string, field: string) =>
  'field:' + JSON.stringify([inspectionId, subject, field])

// A draft made under a local area ID remains available after that area receives its server ID.
async function fieldDraftKeys(accountId: string, inspectionId: string, subject: string, field: string) {
  const db = await dbForAccount(accountId)
  const canonical = subject.startsWith('local-') ? (await db.get('localIdMappings', subject))?.serverId || subject : subject
  const aliases = (await db.getAll('localIdMappings')).filter(mapping => mapping.serverId === canonical).map(mapping => mapping.localId)
  return { db, keys: [...new Set([canonical, subject, ...aliases])].map(id => fieldDraftKey(inspectionId, id, field)) }
}

export async function getFieldDraft<T>(accountId: string, inspectionId: string, subject: string, field: string) {
  await fieldDraftWrites.get(fieldDraftKey(accountId, inspectionId, 'writes'))?.catch(() => undefined)
  const { db, keys } = await fieldDraftKeys(accountId, inspectionId, subject, field)
  const values = await Promise.all(keys.map(key => db.get('executionDrafts', key)))
  return values.filter(value => value !== undefined).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.fieldValue as T | undefined
}

export function saveFieldDraft(accountId: string, inspectionId: string, subject: string, field: string, value: unknown, recoveryStartedAt?: number) {
  const scope = fieldDraftKey(accountId, inspectionId, 'writes')
  const write = async () => {
    const { db, keys } = await fieldDraftKeys(accountId, inspectionId, subject, field)
    const tx = db.transaction('executionDrafts', 'readwrite')
    if (recoveryStartedAt !== undefined) {
      const current = await Promise.all(keys.map(key => tx.store.get(key)))
      if (current.some(draft => draft && Date.parse(draft.updatedAt) > recoveryStartedAt)) {
        await tx.done
        throw new PhotoInputError('Ya hay un borrador más reciente. Guarda una copia de esta captura y vuelve a adjuntarla desde la inspección.')
      }
    }
    if (value === null) {
      await Promise.all(keys.map(key => tx.store.delete(key)))
    } else {
      const [key, ...aliases] = keys
      await tx.store.put({ inspectionId: key, fieldValue: value, updatedAt: new Date().toISOString() })
      await Promise.all(aliases.map(alias => tx.store.delete(alias)))
    }
    await tx.done
  }
  const task = (fieldDraftWrites.get(scope) || Promise.resolve()).then(write, write)
  fieldDraftWrites.set(scope, task)
  const cleanup = () => { if (fieldDraftWrites.get(scope) === task) fieldDraftWrites.delete(scope) }
  void task.then(cleanup, cleanup)
  return task
}

export type InspectionDraftIssue = {
  field: string
  subject: string
  label: string
  hasPhoto: boolean
}

export async function getInspectionDraftIssues(accountId: string, inspectionId: string) {
  await fieldDraftWrites.get(fieldDraftKey(accountId, inspectionId, 'writes'))
  const db = await dbForAccount(accountId)
  const prefix = 'field:' + JSON.stringify([inspectionId]).slice(0, -1) + ','
  const records = await db.getAll('executionDrafts', IDBKeyRange.bound(prefix, prefix + '\uffff'))
  const issues: InspectionDraftIssue[] = []
  for (const record of records) {
    const [, subject, field] = JSON.parse(record.inspectionId.slice(6)) as [string, string, string]
    const value = record.fieldValue
    const add = (label: string, hasPhoto = false, where = subject) => issues.push({ field, subject: where, label, hasPhoto })
    if (typeof value === 'string') {
      if (value.trim()) add('notas de fotos')
      continue
    }
    if (!value || typeof value !== 'object') continue
    const draft = value as {
      file?: Blob; caption?: string; description?: string; targetId?: string | null; areaId?: string;
      observation?: { id?: string; description?: string; severity?: string }; priority?: string;
      informativePhoto?: { id: string; caption?: string | null; isMain?: boolean }; isMain?: boolean;
      values?: { title?: string; description?: string; recommendation?: string; metricValue?: string };
      form?: { name?: string };
      rows?: Record<string, unknown>;
    }
    if (field === 'area' || (field === 'edit-area' && (!draft.rows || Object.keys(draft.rows).length > 0)) || (field === 'new-area' && draft.form?.name?.trim())) add('medidas o datos de ambientes')
    if (field === 'observation' && (draft.targetId || draft.values?.title?.trim() || draft.values?.description?.trim()
      || draft.values?.recommendation?.trim() || draft.values?.metricValue?.trim())) add('observaciones')
    if (field === 'area-capture' && captureDraftHasChanges(draft)) {
      if (draft.file) add('fotos pendientes de adjuntar', true, draft.areaId)
      else if (draft.observation?.id || (draft.description?.trim() && draft.priority && draft.priority !== 'informativa')) {
        add('observaciones', false, draft.areaId)
      } else if (draft.description?.trim() || draft.informativePhoto) add('notas de fotos', false, draft.areaId)
    }
    if (field === 'photo-caption' || field.startsWith('caption-')) {
      if (draft.file) add('fotos pendientes de adjuntar', true)
      else if (draft.caption?.trim()) add('notas de fotos')
    }
  }
  return Promise.all(issues.map(async (issue) => {
    if (!issue.subject.startsWith('local-')) return issue
    const mapping = await db.get('localIdMappings', issue.subject)
    return { ...issue, subject: mapping?.serverId || issue.subject }
  }))
}

export async function getUnsubmittedFieldDrafts(accountId: string, inspectionId: string) {
  return [...new Set((await getInspectionDraftIssues(accountId, inspectionId)).map(issue => issue.label))]
}

let persistenceRequested = false
export function requestOfflinePersistence() {
  if (persistenceRequested || !globalThis.navigator?.storage?.persist) return
  persistenceRequested = true
  void navigator.storage.persist().catch(() => undefined)
}

// Sync queue
type NewSyncItem = ({ inspectionId: string } & OfflineSyncItemPayload) & { id?: string; syncStatus?: OfflineSyncStatus; errorMessage?: string | null }

export const addSyncQueueItem = async (accountId: string, item: NewSyncItem) => {
  if (item.entityType === 'completion' || (item.entityType === 'status' && item.data.status === 'lista_revision')) {
    if (hasUnsavedPhotos(accountId, item.inspectionId)) throw new Error('Resuelve las fotos sin guardar antes de enviar la inspección.')
    const drafts = await getUnsubmittedFieldDrafts(accountId, item.inspectionId)
    if (drafts.length) throw new Error('Guarda o adjunta los borradores antes de enviar: ' + drafts.join(', ') + '.')
  }
  const [saved] = await enqueueInspectionChanges(accountId, item.inspectionId, [item])
  return saved
}

// One commit for every edited room: walls are never recalculated from half a set.
export function addAreaMeasurementChanges(accountId: string, inspectionId: string, items: Extract<NewSyncItem, { entityType: 'area' }>[]) {
  return enqueueInspectionChanges(accountId, inspectionId, items)
}

type CaptureDraftTransition = { areaId: string; mutationId?: string; editRevision?: string; nextAreaId: string }

// Save all evidence and close the draft in one IndexedDB commit. A reload
// must see either the open draft or everything queued and the selected area.
export function addObservationEditorChanges(accountId: string, inspectionId: string, items: Extract<NewSyncItem, { entityType: 'observation' | 'photo' }>[], transition: CaptureDraftTransition) {
  return enqueueInspectionChanges(accountId, inspectionId, items, transition)
}

async function enqueueInspectionChanges(accountId: string, inspectionId: string, items: NewSyncItem[], transition?: CaptureDraftTransition) {
  if (!items.length && !transition) return []
  if (items.some(item => item.inspectionId !== inspectionId)) throw new Error('Los cambios no pertenecen a la misma inspección.')
  const db = await dbForAccount(accountId)
  const tx = db.transaction(['syncQueue', 'executionDrafts'], 'readwrite')
  const queue = tx.objectStore('syncQueue')
  const completionId = completionQueueId(inspectionId)
  const currentCompletion = await queue.get(completionId)
  if (currentCompletion && (transition || items.some(item => item.entityType !== 'completion'))) {
    await tx.done
    throw new Error('Cancela el envío pendiente antes de registrar más cambios')
  }
  const saved: OfflineSyncItem[] = []
  let added = false
  try {
    if (transition) {
      const drafts = tx.objectStore('executionDrafts')
      const key = fieldDraftKey(inspectionId, 'inspection', 'area-capture')
      const current = (await drafts.get(key))?.fieldValue as Partial<CaptureDraftTransition> | undefined
      if (!current || current.areaId !== transition.areaId || current.mutationId !== transition.mutationId || current.editRevision !== transition.editRevision) {
        throw new Error('El borrador cambió en otra pantalla. Vuelve a abrir el área para revisar lo guardado.')
      }
      await drafts.put({ inspectionId: key, fieldValue: { areaId: transition.nextAreaId, description: '', file: null }, updatedAt: new Date().toISOString() })
    }
    for (const item of items) {
      const id = item.entityType === 'completion'
        ? completionId
        : item.id || (item.entityType === 'photo' && item.action === 'create'
          ? `photo:${inspectionId}:${item.clientId}`
          : createLocalId('queue'))
      const existing = await queue.get(id)
      if (existing) {
        saved.push(existing)
        continue
      }
      const now = new Date().toISOString()
      const queueItem: OfflineSyncItem = {
        ...item, id, syncStatus: item.syncStatus || 'pending', createdAt: now, updatedAt: now,
      } as OfflineSyncItem
      await queue.add(queueItem)
      saved.push(queueItem)
      added = true
    }
    await tx.done
  } catch (error) {
    try { tx.abort() } catch { /* The store may already have aborted the transaction. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
  if (added) publishOfflineChange({ accountId, inspectionId, kind: 'queued' })
  return saved
}

export const updateSyncQueueItem = async (accountId: string, id: string, patch: Partial<OfflineSyncItem>) => {
  const db = await dbForAccount(accountId)
  const tx = db.transaction('syncQueue', 'readwrite')
  const current = await tx.store.get(id)
  if (!current) { await tx.done; return null }
  const updated = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  }
  await tx.store.put(updated as OfflineSyncItem)
  await tx.done
  publishOfflineChange({ accountId, inspectionId: current.inspectionId, kind: 'state' })
  return updated as OfflineSyncItem
}

export const removeSyncQueueItem = async (accountId: string, id: string) => {
  const db = await dbForAccount(accountId)
  await db.delete('syncQueue', id)
}

export const discardSyncQueueItem = async (accountId: string, id: string) => {
  const db = await dbForAccount(accountId)
  const tx = db.transaction('syncQueue', 'readwrite')
  const item = await tx.store.get(id)
  if (item?.entityType === 'completion') {
    const { generalConclusion, finalRecommendations, metricNotes } = item.data
    const notes = { generalConclusion, finalRecommendations, metricNotes }
    if (Object.values(notes).some((value) => value !== undefined)) {
      const data = Object.fromEntries(Object.entries(notes).filter(([, value]) => value !== undefined))
      await tx.store.add({
        id: createLocalId('queue'), inspectionId: item.inspectionId, entityType: 'summary', action: 'upsert',
        data: { ...data, expected: item.data.expected }, syncStatus: 'pending', createdAt: item.createdAt, updatedAt: item.updatedAt,
      })
    }
  }
  await tx.store.delete(id)
  await tx.done
  if (item) publishOfflineChange({ accountId, inspectionId: item.inspectionId, kind: 'discarded' })
}

export const getExecutionWorkspace = async (accountId: string, inspectionId: string, subjectId?: string) => {
  const db = await dbForAccount(accountId)
  const tx = db.transaction(['cached_execution_data', 'syncQueue', 'localIdMappings'])
  const [snapshot, stored, subject] = await Promise.all([
    tx.objectStore('cached_execution_data').get(inspectionId),
    tx.objectStore('syncQueue').index('by-inspection').getAll(inspectionId),
    subjectId?.startsWith('local-') ? tx.objectStore('localIdMappings').get(subjectId) : undefined,
  ])
  const mapped = async (id?: string) =>
    id?.startsWith('local-') ? (await tx.objectStore('localIdMappings').get(id))?.serverId || id : id
  const items = stored.filter(item => item.syncStatus === 'pending' || item.syncStatus === 'failed')
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  const queue = await Promise.all(items.map(async (item): Promise<OfflineSyncItem> => {
    if (item.entityType === 'photo' && item.action === 'create') {
      const [areaId, observationId] = await Promise.all([mapped(item.data.areaId), mapped(item.data.observationId)])
      return { ...item, data: { ...item.data, areaId, observationId } }
    }
    if (item.entityType === 'observation' && item.action === 'create') {
      return { ...item, data: { ...item.data, areaId: (await mapped(item.data.areaId)) || item.data.areaId } }
    }
    if ('targetId' in item) return { ...item, targetId: (await mapped(item.targetId)) || item.targetId }
    return item
  }))
  await tx.done
  return { snapshot, queue, subjectId: subject?.serverId || subjectId }
}

export const getPendingQueueItems = async (accountId: string, inspectionId?: string) => {
  const db = await dbForAccount(accountId)
  const items = inspectionId
    ? await db.getAllFromIndex('syncQueue', 'by-inspection', inspectionId)
    : await db.getAll('syncQueue')

  return items
    .filter((item) => item.syncStatus === 'pending' || item.syncStatus === 'failed')
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

export const getPendingQueueCount = async (accountId: string, inspectionId?: string) => {
  const items = await getPendingQueueItems(accountId, inspectionId)
  return items.length
}

// Keep the best local version of a synced photo. This is optional: it never holds back the confirmation.
async function keepSyncedPhoto(accountId: string, item: OfflineSyncItem) {
  if (item.entityType !== 'photo' || item.action !== 'create') return
  const file = item.originalFile ?? item.file
  if (!file) return
  await withinLocalReadDeadline(archivePhoto(accountId, {
    key: item.id, inspectionId: item.inspectionId, file, fileName: item.originalFile?.name || item.fileName || 'foto.jpg',
    caption: item.data.caption, takenAt: item.createdAt, syncedAt: Date.now(),
  }))
}

export const acknowledgeSyncItem = async (accountId: string, item: OfflineSyncItem, receipt: SyncReceipt = {}) => {
  if (receipt.photo) await keepSyncedPhoto(accountId, item).catch(() => undefined)
  const db = await dbForAccount(accountId)
  const tx = db.transaction(['syncQueue', 'localIdMappings', 'cached_execution_data'], 'readwrite')
  const serverId = receipt.area?.id || receipt.observation?.id || receipt.photo?.id
  if (serverId && 'clientId' in item) {
    const serverUpdatedAt = (receipt.area || receipt.observation || receipt.photo)?.updatedAt
    await tx.objectStore('localIdMappings').put({ localId: item.clientId, serverId, serverUpdatedAt, updatedAt: new Date().toISOString() })
  }
  const cache = tx.objectStore('cached_execution_data')
  const snapshot = await cache.get(item.inspectionId)
  if (snapshot) {
    const data = snapshot.data
    const put = <T extends { id: string }>(items: T[], value: T) =>
      items.some(({ id }) => id === value.id) ? items.map((item) => item.id === value.id ? value : item) : [...items, value]
    if (receipt.inspection) data.inspection = { ...data.inspection, ...receipt.inspection }
    if (receipt.summary) data.summary = receipt.summary
    if (receipt.area) data.areas = put(data.areas, receipt.area)
    if (receipt.observation) {
      data.observations = put(data.observations, receipt.observation)
      const observation = receipt.observation
      data.photos = data.photos.map((photo) => photo.observationId === observation.id ? { ...photo, areaId: observation.areaId } : photo)
    }
    if (receipt.photo) {
      const photo = receipt.photo
      data.photos = put(photo.isMain && photo.areaId
        ? data.photos.map((item) => item.areaId === photo.areaId ? { ...item, isMain: false } : item)
        : data.photos, photo)
    }
    if (receipt.deletedId) {
      if (item.entityType === 'area') data.areas = data.areas.filter(({ id }) => id !== receipt.deletedId)
      if (item.entityType === 'observation') {
        data.observations = data.observations.filter(({ id }) => id !== receipt.deletedId)
        data.photos = data.photos.map((photo) => photo.observationId === receipt.deletedId
          ? { ...photo, observationId: null, type: 'area' }
          : photo)
      }
      if (item.entityType === 'photo') data.photos = data.photos.filter(({ id }) => id !== receipt.deletedId)
    }
    await cache.put({ ...snapshot, data, updatedAt: executionStamp(snapshot.updatedAt) })
  }
  await tx.objectStore('syncQueue').delete(item.id)
  await tx.done
  if (receipt.photo && item.entityType === 'photo' && item.action === 'create' && item.file) {
    // The receipt is durable before the optional thumbnail allocates any image memory.
    const blob = await localPhotoPreview(item.file).catch(() => null)
    if (blob) await writePhotoPreviews(accountId, [{ key: photoPreviewKey(receipt.photo), blob, savedAt: Date.now() }]).catch(() => undefined)
  }
  publishOfflineChange({ accountId, inspectionId: item.inspectionId, kind: 'confirmed' })
}

export const getServerIdForLocalId = async (accountId: string, localId: string) => {
  const db = await dbForAccount(accountId)
  const mapping = await db.get('localIdMappings', localId)
  return mapping?.serverId || null
}

export const getServerRevisionForLocalId = async (accountId: string, localId: string) => {
  const db = await dbForAccount(accountId)
  return (await db.get('localIdMappings', localId))?.serverUpdatedAt
}

// Merge execution data with pending queue items
export const mergeExecutionWithQueue = (base: InspectionExecutionData, queueItems: OfflineSyncItem[]): InspectionExecutionData => {
  const active = Boolean(base.inspection && !['finalizada', 'cancelada'].includes(base.inspection.status))
  const result: InspectionExecutionData = {
    inspection: base.inspection,
    areas: [...safeArray(base.areas)],
    observations: [...safeArray(base.observations)],
    photos: [...safeArray(base.photos)],
    summary: base.summary ? { ...base.summary } : null,
    stats: { ...base.stats },
  }

  const applySummary = (item: OfflineSyncItem, data: UpdateInspectionExecutionSummaryDto) => {
    result.summary = {
      ...(result.summary || {
        id: 'offline-summary', inspectionId: item.inspectionId, totalAreaM2: 0,
        totalObservations: 0, criticalObservations: 0, highObservations: 0,
        mediumObservations: 0, lightObservations: 0, reportStatus: 'borrador',
        createdAt: item.createdAt, updatedAt: item.updatedAt,
      }),
      ...data,
      updatedAt: item.updatedAt,
    }
  }

  for (const item of queueItems) {
    switch (item.entityType) {
      case 'area': {
        if (item.action === 'create') {
          const walls = active && isWallArea(item.data.name)
          if (walls && result.areas.some(area => isWallArea(area.name))) break
          const area: InspectionArea = {
            id: item.clientId,
            inspectionId: item.inspectionId,
            name: item.data.name,
            category: item.data.category,
            lengthM: walls ? null : item.data.lengthM ?? null,
            widthM: walls ? null : item.data.widthM ?? null,
            calculatedAreaM2: walls ? null : areaMeasurement(item.data.lengthM ?? null, item.data.widthM ?? null),
            measurementMode: walls ? 'automatico' : item.data.measurementMode ?? null,
            ceilingHeightM: item.data.ceilingHeightM ?? null,
            notes: item.data.notes || null,
            status: item.data.status || 'pendiente',
            sortOrder: item.data.sortOrder || result.areas.length + 1,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          }
          result.areas = [...result.areas.filter((existing) => existing.id !== area.id), area]
        }

        if (item.action === 'update') {
          result.areas = result.areas.map(area => {
            if (area.id !== item.targetId) return area
            if (active && isWallArea(area.name)) {
              return { ...area, category: item.data.category ?? area.category, status: item.data.status ?? area.status,
                notes: item.data.notes === undefined ? area.notes : item.data.notes,
                ceilingHeightM: item.data.ceilingHeightM === undefined ? area.ceilingHeightM : item.data.ceilingHeightM }
            }
            if (active && item.data.name && isWallArea(item.data.name)) return area
            const lengthM = item.data.lengthM === undefined ? area.lengthM : item.data.lengthM
            const widthM = item.data.widthM === undefined ? area.widthM : item.data.widthM
            return { ...area, ...item.data, lengthM, widthM,
              calculatedAreaM2: item.data.lengthM !== undefined || item.data.widthM !== undefined
                ? areaMeasurement(lengthM, widthM)
                : area.calculatedAreaM2 }
          })
        }

        if (item.action === 'delete' && item.syncStatus !== 'failed') {
          if (active && result.areas.find(area => isWallArea(area.name))?.id === item.targetId) break
          result.areas = result.areas.filter((area) => area.id !== item.targetId)
          result.observations = result.observations.filter((observation) => observation.areaId !== item.targetId)
          result.photos = result.photos.filter((photo) => photo.areaId !== item.targetId)
        }
        break
      }
      case 'observation': {
        if ((item.action === 'create' || item.action === 'update') && item.data.areaId === 'metrico') {
          applySummary(item, { metricNotes: item.data.description })
          break
        }
        if (item.action === 'create') {
          const observation: InspectionObservation = {
            id: item.clientId,
            inspectionId: item.inspectionId,
            areaId: item.data.areaId,
            title: item.data.title,
            description: item.data.description,
            severity: item.data.severity,
            type: item.data.type,
            recommendation: item.data.recommendation || null,
            metricValue: item.data.metricValue ?? null,
            metricUnit: item.data.metricUnit || null,
            status: item.data.status || 'pendiente',
            createdBy: 'offline',
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          }
          result.observations = [...result.observations.filter((existing) => existing.id !== observation.id), observation]
        }

        if (item.action === 'update') {
          result.observations = result.observations.map((observation) => observation.id === item.targetId ? { ...observation, ...item.data } : observation)
          const areaId = item.data.areaId
          if (areaId) result.photos = result.photos.map((photo) => photo.observationId === item.targetId ? { ...photo, areaId } : photo)
        }

        if (item.action === 'delete' && item.syncStatus !== 'failed') {
          result.observations = result.observations.filter((observation) => observation.id !== item.targetId)
          result.photos = result.photos.map((photo) => photo.observationId === item.targetId
            ? { ...photo, observationId: null, type: 'area' }
            : photo)
        }
        break
      }
      case 'photo': {
        if (item.action === 'create') {
          if (result.photos.some((photo) => photo.clientId === item.clientId)) break
          const photo: InspectionPhoto = {
            id: item.clientId,
            inspectionId: item.inspectionId,
            areaId: item.data.areaId,
            observationId: item.data.observationId,
            type: item.data.type,
            url: item.previewUrl || item.data.url || '',
            caption: item.data.caption || null,
            clientId: item.clientId,
            isMain: Boolean(item.data.isMain),
            hasOriginal: Boolean(item.originalFile),
            uploadedById: 'offline',
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          }
          const areaPhotos = photo.isMain && photo.areaId
            ? result.photos.map(existing => existing.areaId === photo.areaId ? { ...existing, isMain: false } : existing)
            : result.photos
          result.photos = [...areaPhotos.filter((existing) => existing.id !== photo.id), photo]
        }
        if (item.action === 'update') {
          const areaId = result.photos.find((photo) => photo.id === item.targetId)?.areaId
          result.photos = result.photos.map((photo) => photo.id === item.targetId
            ? { ...photo, ...item.data }
            : item.data.isMain && areaId && photo.areaId === areaId ? { ...photo, isMain: false } : photo)
        }
        if (item.action === 'delete' && item.syncStatus !== 'failed') result.photos = result.photos.filter((photo) => photo.id !== item.targetId)
        break
      }
      case 'summary': {
        applySummary(item, item.data)
        break
      }
      case 'status': {
        if (!isCompletionItem(item)) {
          result.inspection = {
            ...result.inspection,
            status: item.data.status,
            scheduledDate: item.data.scheduledDate || result.inspection.scheduledDate,
          }
        }
        break
      }
      case 'completion': {
        const { generalConclusion, finalRecommendations, metricNotes } = item.data
        const notes = { generalConclusion, finalRecommendations, metricNotes }
        if (Object.values(notes).some((value) => value !== undefined)) {
          applySummary(item, Object.fromEntries(Object.entries(notes).filter(([, value]) => value !== undefined)))
        }
        break
      }
    }
  }

  const metric = active ? calculateWallMeasurement(parseDepartmentInspectionNotes(result.inspection.notes).metadata?.squareMeters, result.areas) : null
  if (metric) {
    const wall = result.areas.find(area => isWallArea(area.name))
    result.areas = result.areas.map(area => {
      if (!isWallArea(area.name)) return area
      const value = area.id === wall?.id && metric.state === 'ready' ? metric.difference : null
      return { ...area, calculatedAreaM2: value, lengthM: value, widthM: value === null ? null : 1, measurementMode: 'automatico' }
    })
  }

  const totalAreaM2 = metric ? metric.state === 'ready' ? metric.total! : metric.measured
    : result.summary?.totalAreaM2 ?? result.areas.reduce((sum, area) => sum + Number(area.calculatedAreaM2 || 0), 0)
  const totalObservations = result.observations.length
  const criticalObservations = result.observations.filter((item) => item.severity === 'critica').length
  const highObservations = result.observations.filter((item) => item.severity === 'alta').length
  const mediumObservations = result.observations.filter((item) => item.severity === 'media').length
  const lightObservations = result.observations.filter((item) => item.severity === 'leve').length

  result.stats = {
    totalAreaM2,
    areasRegistered: result.areas.length,
    totalObservations,
    criticalObservations,
    highObservations,
    mediumObservations,
    lightObservations,
    photosCount: result.photos.length,
    reportStatus: result.summary?.reportStatus || 'borrador',
  }

  if (result.summary) {
    result.summary = {
      ...result.summary,
      totalAreaM2,
      totalObservations,
      criticalObservations,
      highObservations,
      mediumObservations,
      lightObservations,
    }
  }

  return result
}

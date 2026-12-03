// @vitest-environment node
import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, it, vi } from 'vitest'
import type { Inspection, InspectionArea, InspectionExecutionData, InspectionPhoto } from '../types'
import {
    acknowledgeSyncItem, addSyncQueueItem, getCachedInspectionDetail, getCachedInspections,
    getExecutionDraft, getPendingQueueItems, getServerIdForLocalId, getOfflinePhotoPreviews, prepareOfflinePhotos,
    saveCachedInspectionDetail, saveCachedInspections, writeExecutionDraft, saveFieldDraft, getFieldDraft, getUnsubmittedFieldDrafts, getInspectionDraftIssues,
    saveExecutionSnapshot, getExecutionWorkspace, forgetExecutionSnapshot, getObservationCatalog, saveObservationCatalog,
} from '../utils/offlineDb'

it('mantiene los textos frecuentes separados por cuenta y respeta un catálogo vacío', async () => {
    await saveObservationCatalog('catalog-owner', ['Texto de prueba'])
    expect(await getObservationCatalog('catalog-guest')).toBeUndefined()
    expect(await getObservationCatalog('catalog-owner')).toEqual(['Texto de prueba'])
    await saveObservationCatalog('catalog-owner', [])
    expect(await getObservationCatalog('catalog-owner')).toEqual([])
})

it('sale de una apertura bloqueada sin borrar el borrador y vuelve a abrirlo cuando se libera', async () => {
    const account = 'account-draft-blocked-by-old-tab'
    const draft = { inspectionId: 'visit', updatedAt: '2026-12-02', metricNotes: 'Medida aún sin enviar' }
    const previous = await openDB(`curiel-offline-account-${account}`, 1, { upgrade(db) {
        db.createObjectStore('executionDrafts', { keyPath: 'inspectionId' })
    } })
    await previous.put('executionDrafts', draft)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
        const blocked = expect(getExecutionDraft(account, draft.inspectionId)).rejects.toThrow('datos guardados')
        await vi.advanceTimersByTimeAsync(5000)
        await blocked
    } finally {
        previous.close()
        vi.useRealTimers()
    }
    expect(await getExecutionDraft(account, draft.inspectionId)).toEqual(draft)
})

it('separa la lista, detalles, borradores, fotos y asociaciones entre cuentas del mismo equipo', async () => {
    const inspection = { id: 'shared-inspection', projectName: 'Visible solo para la cuenta A' } as Inspection
    await saveCachedInspections('account-a', [inspection])
    await saveCachedInspectionDetail('account-a', inspection.id, inspection)
    await writeExecutionDraft('account-a', inspection.id, null, { summaryForm: { note: 'privada' } })
    const photo = await addSyncQueueItem('account-a', {
        inspectionId: inspection.id, entityType: 'photo', action: 'create', clientId: 'local-photo',
        data: { type: 'edificio' }, file: new Blob(['evidencia privada'], { type: 'image/jpeg' }),
    })

    expect(await getCachedInspections('account-b')).toEqual([])
    expect(await getCachedInspectionDetail('account-b', inspection.id)).toBeUndefined()
    expect(await getExecutionDraft('account-b', inspection.id)).toBeUndefined()
    expect(await getPendingQueueItems('account-b')).toEqual([])
    const queue = await getPendingQueueItems('account-a')
    expect(queue).toHaveLength(1)
    expect(queue[0]).toHaveProperty('file.size', 17)
    await acknowledgeSyncItem('account-a', photo, { photo: { id: 'server-photo' } as InspectionPhoto })
    expect(await getServerIdForLocalId('account-a', 'local-photo')).toBe('server-photo')
    expect(await getServerIdForLocalId('account-b', 'local-photo')).toBeNull()
    expect((await getCachedInspectionDetail('account-a', inspection.id))?.data).toEqual(inspection)
})

it('recupera el último borrador del ambiente tras convertir su ID local al ID del servidor', async () => {
    const key = 'local-area-with-draft'
    const create = await addSyncQueueItem('writer', {
        entityType: 'area', action: 'create', inspectionId: 'inspection', clientId: key,
        data: { name: 'SALA', category: 'interior' },
    })
    const first = saveFieldDraft('writer', 'inspection', key, 'area', { notes: 'primera' })
    const latest = saveFieldDraft('writer', 'inspection', key, 'area', { notes: 'última' })
    expect(await getFieldDraft('writer', 'inspection', key, 'area')).toEqual({ notes: 'última' })
    await Promise.all([first, latest])
    await acknowledgeSyncItem('writer', create, { area: { id: 'confirmed-area' } as InspectionArea })
    expect(await getFieldDraft('writer', 'inspection', 'confirmed-area', 'area')).toEqual({ notes: 'última' })
    expect(await getFieldDraft('other-writer', 'inspection', 'confirmed-area', 'area')).toBeUndefined()
    await saveFieldDraft('writer', 'inspection', 'confirmed-area', 'area', null)
    expect(await getFieldDraft('writer', 'inspection', key, 'area')).toBeUndefined()
})

it('una lectura tardía no reemplaza una confirmación y revocar la copia no borra la cola', async () => {
    const accountId = 'workspace-test'
    const inspection = { id: 'visit', projectName: 'Visita de prueba' } as Inspection
    const original: InspectionExecutionData = {
        inspection, areas: [], observations: [], photos: [], summary: null,
        stats: {
            totalAreaM2: 0, areasRegistered: 0, totalObservations: 0, criticalObservations: 0,
            highObservations: 0, mediumObservations: 0, lightObservations: 0, photosCount: 0, reportStatus: 'borrador',
        },
    }
    await saveExecutionSnapshot(accountId, inspection.id, original)
    const queued = await addSyncQueueItem(accountId, {
        inspectionId: inspection.id, entityType: 'area', action: 'create',
        clientId: 'local-room', data: { name: 'Sala', category: 'interior' },
    })
    const reading = await getExecutionWorkspace(accountId, inspection.id, 'local-room')
    expect(reading.queue).toHaveLength(1)
    const room = { id: 'server-room', name: 'Sala' } as InspectionArea
    await acknowledgeSyncItem(accountId, queued, { area: room })
    const saved = await saveExecutionSnapshot(accountId, inspection.id, original, reading.snapshot?.updatedAt)
    expect(saved?.areas).toEqual([room])
    const confirmed = await getExecutionWorkspace(accountId, inspection.id, 'local-room')
    expect(confirmed).toMatchObject({ subjectId: room.id, queue: [], snapshot: { data: { areas: [room] } } })
    await addSyncQueueItem(accountId, {
        inspectionId: inspection.id, entityType: 'area', action: 'update', targetId: room.id, data: { notes: 'No perder' },
    })
    await forgetExecutionSnapshot(accountId, inspection.id)
    expect((await getExecutionWorkspace(accountId, inspection.id)).snapshot).toBeUndefined()
    expect(await getPendingQueueItems(accountId, inspection.id)).toHaveLength(1)
})

it('no permite encolar el cierre con una observación que todavía está en borrador', async () => {
    const account = 'before-completion'
    await saveFieldDraft(account, 'visit', 'kitchen', 'observation', { values: { title: 'Hallazgo sin enviar' } })
    expect(await getUnsubmittedFieldDrafts(account, 'visit')).toEqual(['observaciones'])
    await expect(addSyncQueueItem(account, { entityType: 'completion', action: 'upsert', inspectionId: 'visit', data: {} }))
        .rejects.toThrow('Guarda o adjunta los borradores')
    expect(await getPendingQueueItems(account)).toEqual([])
    await saveFieldDraft(account, 'visit', 'kitchen', 'observation', null)
    await expect(addSyncQueueItem(account, { entityType: 'completion', action: 'upsert', inspectionId: 'visit', data: {} }))
        .resolves.toHaveProperty('entityType', 'completion')
})

it('protege una foto de ambiente sin nota, aunque ya esté marcada como principal', async () => {
    const account = 'before-photo-completion'
    const file = new Blob(['imagen de prueba'], { type: 'image/jpeg' })
    const photo = { type: 'area', caption: '', observationId: '', file, isMain: true, quarterTurns: 1 }
    await saveFieldDraft(account, 'visit', 'kitchen', 'photo-caption', photo)
    const restored = await getFieldDraft<typeof photo>(account, 'visit', 'kitchen', 'photo-caption')
    expect(restored).toMatchObject({ isMain: true, quarterTurns: 1 })
    expect(await restored?.file.text()).toBe('imagen de prueba')
    expect(await getUnsubmittedFieldDrafts(account, 'visit')).toEqual(['fotos pendientes de adjuntar'])
    await expect(addSyncQueueItem(account, { entityType: 'completion', action: 'upsert', inspectionId: 'visit', data: {} }))
        .rejects.toThrow('Guarda o adjunta los borradores')
})

it('identifica qué borrador abrir al terminar, sin incluir otras inspecciones ni selecciones vacías', async () => {
    const user = 'draft-checklist';
    await saveFieldDraft(user, 'visit', 'inspection', 'caption-edificio', { caption: 'Nota sin foto' });
    await saveFieldDraft(user, 'visit', 'inspection', 'area-capture', { areaId: 'sala', description: '', file: null });
    await saveFieldDraft(user, 'visit', 'cocina', 'photo-caption', { caption: 'Foto con nota', file: new Blob(['foto']) });
    await saveFieldDraft(user, 'visit-another', 'terraza', 'photo-caption', { caption: 'Otra visita', file: new Blob(['otra']) });
    expect(await getInspectionDraftIssues(user, 'visit')).toEqual(expect.arrayContaining([
        { field: 'caption-edificio', subject: 'inspection', label: 'notas de fotos', hasPhoto: false },
        { field: 'photo-caption', subject: 'cocina', label: 'fotos pendientes de adjuntar', hasPhoto: true },
    ]));
    expect(await getInspectionDraftIssues(user, 'visit')).toHaveLength(2);
    await saveFieldDraft(user, 'visit', 'cocina', 'photo-caption', null);
    expect(await getUnsubmittedFieldDrafts(user, 'visit')).toEqual(['notas de fotos']);
});

it('no reemplaza ni borra el borrador de una visita desde dos pestañas con la misma versión', async () => {
    const account = 'account-shared-execution-draft'
    const inspection = 'same-visit'
    const initial = await writeExecutionDraft(account, inspection, null, { metricNotes: 'original' })
    if (!initial.saved) throw new Error('No se creó el borrador de prueba')
    const [newer, stale] = await Promise.all([
        writeExecutionDraft(account, inspection, initial.stamp, { metricNotes: 'nuevo' }),
        writeExecutionDraft(account, inspection, initial.stamp, null),
    ])
    expect(newer.saved).toBe(true)
    expect(stale).toEqual({ saved: false })
    expect(await writeExecutionDraft(account, inspection, initial.stamp, { metricNotes: 'otra pestaña' })).toEqual({ saved: false })
    expect(await getExecutionDraft(account, inspection)).toMatchObject({ metricNotes: 'nuevo' })
    if (!newer.saved) throw new Error('No se guardó el cambio de prueba')
    expect(await writeExecutionDraft(account, inspection, newer.stamp, null)).toEqual({ saved: true, stamp: null })
    expect(await getExecutionDraft(account, inspection)).toBeUndefined()
})

it('un reintento de rescate no sobrescribe una captura más nueva del mismo borrador', async () => {
    const newer = { description: 'Borrador nuevo' }
    const older = { description: 'Nunca reemplazar al nuevo' }
    await saveFieldDraft('photo-recovery-owner', 'visit', 'inspection', 'area-capture', newer)
    await expect(saveFieldDraft('photo-recovery-owner', 'visit', 'inspection', 'area-capture', older, Date.now() - 2000))
        .rejects.toThrow('borrador más reciente')
    expect(await getFieldDraft('photo-recovery-owner', 'visit', 'inspection', 'area-capture')).toEqual(newer)
})

it('conserva una copia de la foto confirmada aunque desaparezca la cola de carga', async () => {
    const queued = await addSyncQueueItem('photo-fixture', {
        entityType: 'photo', action: 'create', inspectionId: 'inspection', clientId: 'local-photo-fresh',
        data: { type: 'area' }, file: new Blob(['datos'], { type: 'image/jpeg' }),
    })
    const saved = { id: 'saved-photo', inspectionId: 'inspection', url: 'https://example.test/fixture.jpg' } as InspectionPhoto
    await acknowledgeSyncItem('photo-fixture', queued, { photo: saved })
    expect(await getPendingQueueItems('photo-fixture')).toEqual([])
    expect((await getOfflinePhotoPreviews('photo-fixture', [saved])).get(saved.id)?.size).toBe(5)
    expect((await getOfflinePhotoPreviews('other-photo-fixture', [saved])).size).toBe(0)
})

it('no atribuye copias antiguas sin propietario a la siguiente sesión', async () => {
    const legacy = await openDB('curiel-offline-db', 1, { upgrade(db) { db.createObjectStore('cached_inspections', { keyPath: 'id' }) } })
    try {
        await legacy.put('cached_inspections', { id: 'legacy', data: { clientName: 'Dato sin propietario' } })
        expect(await getCachedInspections('new-account')).toEqual([])
        expect((await legacy.getAll('cached_inspections')).length).toBe(1)
        await expect(getPendingQueueItems('')).rejects.toThrow('Inicia sesión')
    } finally {
        legacy.close()
    }
})

it('conserva la miniatura fuera de línea solo para su cuenta y no consulta hosts ajenos', async () => {
    const stored = { id: 'photo', inspectionId: 'inspection', url: 'https://res.cloudinary.com/demo/image/upload/v1/photo.jpg' } as InspectionPhoto
    const external = { ...stored, id: 'external', url: 'https://example.test/image.jpg' }
    const oversized = { ...stored, id: 'large', url: 'https://res.cloudinary.com/demo/image/upload/v1/large.jpg' }
    const download = vi.fn(async (url: URL) => new Response(
        new Uint8Array(url.pathname.endsWith('large.jpg') ? 800 * 1024 : 12),
        { headers: { 'Content-Type': 'image/jpeg' } },
    ))
    vi.stubGlobal('fetch', download)
    try {
        await prepareOfflinePhotos('photo-owner', [stored, external, oversized], new AbortController().signal)
        expect(download).toHaveBeenCalledTimes(2)
        const pictures = await getOfflinePhotoPreviews('photo-owner', [stored, external, oversized])
        expect([...pictures.keys()]).toEqual(['photo'])
        expect(pictures.get('photo')?.size).toBe(12)
        expect((await getOfflinePhotoPreviews('another-account', [stored])).size).toBe(0)
    } finally {
        vi.unstubAllGlobals()
    }
})

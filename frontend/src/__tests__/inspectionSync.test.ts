import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OfflineSyncItem, OfflineSyncItemPayload, SyncReceipt } from '../utils/offlineDb'
import { clearUnsavedPhoto, protectPhotoWrite } from '../utils/unsavedPhotos'

const { api, db } = vi.hoisted(() => ({
    api: {
        createExecutionArea: vi.fn(),
        createExecutionObservation: vi.fn(),
        createExecutionPhoto: vi.fn(),
        deletePhoto: vi.fn(),
        updateExecutionSummary: vi.fn(),
        updateExecutionArea: vi.fn(),
        deleteExecutionArea: vi.fn(),
        deleteExecutionObservation: vi.fn(),
        getExecution: vi.fn(),
        completeExecution: vi.fn(),
        updateStatus: vi.fn(),
    },
    db: {
        getPendingQueueItems: vi.fn(),
        acknowledgeSyncItem: vi.fn(),
        getServerIdForLocalId: vi.fn(),
        getServerRevisionForLocalId: vi.fn(),
        getUnsubmittedFieldDrafts: vi.fn(),
        updateSyncQueueItem: vi.fn(),
        discardSyncQueueItem: vi.fn(),
    },
}))

vi.mock('../api/axios', () => ({
    getApiErrorMessage: (error: Error) => error.message,
    isNetworkError: () => false,
}))
vi.mock('../services/inspection.service', () => ({ default: api }))
vi.mock('../services/auth.service', () => ({ default: { getCurrentUser: () => ({ id: activeAccount }) } }))
vi.mock('../utils/offlineDb', () => ({
    ...db,
    isCompletionItem: (item: OfflineSyncItem) =>
        item.entityType === 'completion' || (item.entityType === 'status' && item.data.status === 'lista_revision'),
}))

import syncService, { needsAttention, pendingReportTextFields, waitsForCloud } from '../services/sync.service'

const item = (id: string, payload: OfflineSyncItemPayload): OfflineSyncItem => ({
    ...payload,
    id,
    inspectionId: 'inspection',
    syncStatus: 'pending',
    createdAt: '2026-11-30T00:00:00Z',
    updatedAt: '2026-11-30T00:00:00Z',
})
const completion = item('completion', { entityType: 'completion', action: 'upsert', data: { completionId: 'stable-id' } })
const cover = item('cover', {
    entityType: 'photo', action: 'create', clientId: 'local-cover', data: { type: 'edificio', url: 'https://example.test/cover.jpg' },
})
let queue: OfflineSyncItem[]
let activeAccount: string

beforeEach(() => {
    vi.resetAllMocks()
    queue = []
    activeAccount = 'test-account'
    const mappings = new Map<string, string>()
    db.getPendingQueueItems.mockImplementation(async () => [...queue])
    db.getUnsubmittedFieldDrafts.mockResolvedValue([])
    db.updateSyncQueueItem.mockImplementation(async (_account: string, id: string, patch: Partial<OfflineSyncItem>) => {
        queue = queue.map(entry => entry.id === id ? { ...entry, ...patch } as OfflineSyncItem : entry)
    })
    db.acknowledgeSyncItem.mockImplementation(async (_account: string, change: OfflineSyncItem, receipt: SyncReceipt) => {
        const serverId = receipt.area?.id || receipt.observation?.id || receipt.photo?.id
        if (serverId && 'clientId' in change) mappings.set(change.clientId, serverId)
        queue = queue.filter(({ id }) => id !== change.id)
    })
    db.getServerIdForLocalId.mockImplementation(async (_account: string, id: string) => mappings.get(id))
    api.createExecutionArea.mockResolvedValue({ area: { id: 'db-area' } })
    api.createExecutionObservation.mockResolvedValue({ observation: { id: 'db-observation' } })
    api.createExecutionPhoto.mockResolvedValue({ photo: { id: 'db-photo' } })
    api.completeExecution.mockResolvedValue({ inspection: { status: 'lista_revision' } })
    api.updateExecutionSummary.mockResolvedValue({})
})

describe('sincronización de inspecciones', () => {
    it('permite corregir un pie de foto antiguo en cola sin perder el original ni cambiar su identificador', async () => {
        const originalFile = new File(['original'], 'evidence.jpg');
        const file = new File(['derivada'], 'small.jpg');
        queue = [{ ...cover, file, originalFile, data: { type: 'edificio', caption: 'á'.repeat(251) } } as OfflineSyncItem];
        api.createExecutionPhoto.mockRejectedValueOnce(Object.assign(new Error('Pie de foto excedido'), {
            isAxiosError: true,
            response: { status: 422, data: { error: { code: 'REPORT_TEXT_TOO_LONG', details: [{ field: 'caption' }] } } },
        }));
        api.createExecutionPhoto.mockResolvedValue({ photo: { id: 'db-photo', hasOriginal: true } });
        await syncService.syncPendingInspectionChanges(activeAccount);
        const pending = queue[0];
        expect(pendingReportTextFields(pending)).toMatchObject([{ field: 'caption', value: 'á'.repeat(251) }]);
        await syncService.syncPendingInspectionChanges(activeAccount);
        expect(api.createExecutionPhoto).toHaveBeenCalledOnce();
        await syncService.correctReportText(activeAccount, pending, { caption: 'Vista del edificio' });
        await syncService.syncPendingInspectionChanges(activeAccount);
        expect(api.createExecutionPhoto).toHaveBeenLastCalledWith('inspection',
            expect.objectContaining({ clientId: 'local-cover', caption: 'Vista del edificio' }), expect.any(File), originalFile);
        expect(queue).toEqual([]);
    });
    it('elimina un área creada sin conexión usando solo la revisión confirmada de su creación', async () => {
        const revision = '2026-12-02T00:00:05.000Z';
        queue = [
            item('new-area', { entityType: 'area', action: 'create', clientId: 'local-area', data: { name: 'Área temporal', category: 'interior' } }),
            item('delete-area', { entityType: 'area', action: 'delete', targetId: 'local-area' }),
        ];
        api.createExecutionArea.mockResolvedValue({ area: { id: 'db-area', updatedAt: revision } });
        api.deleteExecutionArea.mockResolvedValue({});
        db.getServerRevisionForLocalId.mockImplementation(async () =>
            api.createExecutionArea.mock.calls.length ? revision : undefined);
        await syncService.syncPendingInspectionChanges(activeAccount);
        expect(api.deleteExecutionArea).toHaveBeenCalledExactlyOnceWith('inspection', 'db-area', revision);
        expect(queue).toEqual([]);
    });

    it('resuelve las dependencias locales y consulta al servidor antes de confirmar el cierre', async () => {
        queue = [
            completion,
            item('evidence', {
                entityType: 'photo', action: 'create', clientId: 'local-photo',
                data: { type: 'observacion', areaId: 'local-area', observationId: 'local-observation', url: 'https://example.test/photo.jpg' },
            }),
            item('observation', {
                entityType: 'observation', action: 'create', clientId: 'local-observation',
                data: { areaId: 'local-area', title: 'Detalle', description: '', severity: 'leve', type: 'otro' },
            }),
            item('area', {
                entityType: 'area', action: 'create', clientId: 'local-area',
                data: { name: 'SALA', category: 'interior' },
            }),
        ]
        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(api.createExecutionPhoto).toHaveBeenCalledWith('inspection', expect.objectContaining({
            areaId: 'db-area', observationId: 'db-observation', clientId: 'local-photo',
        }), undefined)
        expect(db.acknowledgeSyncItem.mock.calls.map(([, change]) => change.id)).toEqual(['area', 'observation', 'evidence', 'completion'])
        expect(api.updateStatus).not.toHaveBeenCalled()
    })

    it('mantiene pendiente el cierre si se pierde la respuesta de una foto y reintenta con la misma clave', async () => {
        queue = [cover, completion]
        api.createExecutionPhoto.mockRejectedValueOnce(new Error('Se perdió la respuesta'))
        const first = await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(first).toEqual([{ id: 'cover', success: false, message: 'Se perdió la respuesta' }])
        expect(api.completeExecution).not.toHaveBeenCalled()
        expect(queue.map(({ id }) => id)).toEqual([cover.id, completion.id])

        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(api.createExecutionPhoto.mock.calls[0][1]).toEqual(api.createExecutionPhoto.mock.calls[1][1])
        expect(api.completeExecution).toHaveBeenCalledOnce()
        expect(queue).toEqual([])
    })

    it('recupera notas métricas y cierres que quedaron en la cola de la versión anterior', async () => {
        queue = [
            item('status', { entityType: 'status', action: 'upsert', data: { status: 'lista_revision' } }),
            item('legacy-metric', {
                entityType: 'observation', action: 'create', clientId: 'local-observation',
                data: { areaId: 'metrico', title: 'Obs. Métrica', description: 'Nota recuperada', severity: 'leve', type: 'otro' },
            }),
        ]
        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(api.updateExecutionSummary).toHaveBeenCalledWith('inspection', { metricNotes: 'Nota recuperada' })
        expect(api.createExecutionObservation).not.toHaveBeenCalled()
        expect(api.completeExecution).toHaveBeenCalledOnce()
    })

    it('reintenta con la misma clave y el mismo original; no cierra hasta tener ambos archivos confirmados', async () => {
        const original = new File(['bytes originales'], 'original.heif', { type: 'image/heif' })
        const visible = new File(['versión marcada'], 'evidencia.jpg', { type: 'image/jpeg' })
        queue = [item('marked', {
            entityType: 'photo', action: 'create', clientId: 'stable-marked',
            file: visible, fileName: visible.name, fileType: visible.type, originalFile: original,
            data: { areaId: 'server-area', type: 'area', isMain: true },
        }), completion]
        api.createExecutionPhoto.mockRejectedValueOnce(new Error('Se cortó la conexión'))
            .mockResolvedValueOnce({ photo: { id: 'db-photo', hasOriginal: true } })
        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(api.completeExecution).not.toHaveBeenCalled()
        expect(queue).toHaveLength(2)
        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(api.createExecutionPhoto.mock.calls.map(call => call[1].clientId)).toEqual(['stable-marked', 'stable-marked'])
        expect(api.createExecutionPhoto.mock.calls.map(call => call[3])).toEqual([original, original])
        expect(api.completeExecution).toHaveBeenCalledOnce()
        expect(queue).toEqual([])
    })

    it('retiene el original local cuando un backend anterior no lo confirma', async () => {
        const original = new File(['sin confirmar'], 'original.jpg', { type: 'image/jpeg' })
        queue = [item('marked', { entityType: 'photo', action: 'create', clientId: 'stable', originalFile: original,
            data: { areaId: 'server-area', type: 'area' } }), completion]
        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(db.acknowledgeSyncItem).not.toHaveBeenCalled()
        expect(api.completeExecution).not.toHaveBeenCalled()
        expect(queue[0]).toMatchObject({ syncStatus: 'failed', originalFile: original })
    })

    it('aísla una foto rechazada y confirma otras evidencias, pero no envía el cierre', async () => {
        const invalid = { ...cover, id: 'heic', clientId: 'local-heic' }
        queue = [invalid, cover, completion]
        api.createExecutionPhoto.mockRejectedValueOnce(Object.assign(new Error('Foto incompatible'), {
            isAxiosError: true, response: { status: 400, data: { error: { code: 'INVALID_FILE_TYPE' } } },
        }))
        await syncService.syncPendingInspectionChanges('test-account', 'inspection', true, true)
        expect(api.createExecutionPhoto).toHaveBeenCalledTimes(2)
        expect(queue.map(({ id }) => id)).toEqual(['heic', 'completion'])
        expect(queue[0]).toMatchObject({ errorCode: 'INVALID_FILE_TYPE', syncStatus: 'failed' })
        await syncService.syncPendingInspectionChanges('test-account', 'inspection', true, true)
        expect(api.createExecutionPhoto).toHaveBeenCalledTimes(2)
        expect(api.completeExecution).not.toHaveBeenCalled()
    })

    it('revisa eliminaciones antiguas sin versión y confirma solo la versión comparada', async () => {
        const updatedAt = '2026-12-01T12:00:00.000Z'
        queue = [item('delete', { entityType: 'observation', action: 'delete', targetId: 'observation-server' })]
        await syncService.syncPendingInspectionChanges('test-account')
        expect(api.deleteExecutionObservation).not.toHaveBeenCalled()
        api.getExecution.mockResolvedValue({ observations: [{ id: 'observation-server', updatedAt, title: 'Editada' }] })
        const review = await syncService.getConflictReview('test-account', queue[0])
        expect(review.fields).toContainEqual({ key: 'title', server: 'Editada', proposed: null })
        await syncService.confirmConflictReview('test-account', review)
        api.deleteExecutionObservation.mockResolvedValue({})
        await syncService.syncPendingInspectionChanges('test-account')
        expect(api.deleteExecutionObservation).toHaveBeenCalledWith('inspection', 'observation-server', updatedAt)
    })

    it('espera a guardar o descartar explícitamente una captura temporal antes del cierre', async () => {
        queue = [completion]
        const file = new File(['original'], 'evidencia.jpg', { type: 'image/jpeg' })
        await protectPhotoWrite('test-account', 'inspection', file, async () => { throw new Error('Sin espacio') }, 'test-recovery')
        try {
            await syncService.syncPendingInspectionChanges('test-account', 'inspection')
            expect(api.completeExecution).not.toHaveBeenCalled()
            expect(queue).toEqual([completion])
        } finally { clearUnsavedPhoto('test-recovery') }
        await syncService.syncPendingInspectionChanges('test-account', 'inspection')
        expect(api.completeExecution).toHaveBeenCalledOnce()
    })

    it('borra la foto anterior antes de enviar la misma foto adjuntada de nuevo', async () => {
        const order: string[] = []
        api.deletePhoto.mockImplementation(async () => { order.push('borrar') })
        api.createExecutionPhoto.mockImplementation(async () => { order.push('crear'); return { photo: { id: 'nueva' } } })
        queue = [
            item('borrado', { entityType: 'photo', action: 'delete', targetId: 'anterior', expectedUpdatedAt: 'v1' }),
            item('foto-nueva', { entityType: 'photo', action: 'create', clientId: 'local-nueva', waitsFor: ['borrado'], data: { type: 'edificio' } }),
        ]
        await syncService.syncPendingInspectionChanges('test-account')
        expect(order).toEqual(['borrar', 'crear'])
        expect(queue).toEqual([])
    })

    it('envía la foto preparada cuando el original supera lo que admite el servidor', async () => {
        const original = new File(['x'], 'original.jpg')
        Object.defineProperty(original, 'size', { value: 20 * 1024 * 1024 })
        api.createExecutionPhoto.mockResolvedValue({ photo: { id: 'foto' } })
        queue = [item('grande', { entityType: 'photo', action: 'create', clientId: 'local-grande', data: { type: 'edificio' },
            file: new Blob(['reducida'], { type: 'image/jpeg' }), originalFile: original })]
        await syncService.syncPendingInspectionChanges('test-account')
        expect(api.createExecutionPhoto).toHaveBeenCalledExactlyOnceWith('inspection', expect.anything(), expect.any(File))
        expect(queue).toEqual([])
    })

    it('dos disparos simultáneos no reenvían las operaciones ya confirmadas', async () => {
        queue = [cover]
        await Promise.all([
            syncService.syncPendingInspectionChanges('test-account', 'inspection'),
            syncService.syncPendingInspectionChanges('test-account', 'inspection'),
        ])
        expect(api.createExecutionPhoto).toHaveBeenCalledOnce()
    })

    it('conserva la confirmación de la foto si se va la red y no manda el siguiente cambio hasta reconectar', async () => {
        let connected = true;
        const link = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected);
        queue = [cover, completion];
        api.createExecutionPhoto.mockImplementationOnce(async () => {
            connected = false;
            return { photo: { id: 'db-photo' } };
        });
        try {
            await syncService.syncPendingInspectionChanges(activeAccount, 'inspection');
            expect(queue).toEqual([completion]);
            expect(api.completeExecution).not.toHaveBeenCalled();
            connected = true;
            await syncService.syncPendingInspectionChanges(activeAccount, 'inspection', true, true, true);
            expect(api.createExecutionPhoto).toHaveBeenCalledOnce();
            expect(api.completeExecution).toHaveBeenCalledOnce();
        } finally { link.mockRestore(); }
    });

    it('reintenta inmediatamente errores temporales al reconectar, sin reenviar un error de validación', async () => {
        queue = [
            { ...cover, syncStatus: 'failed', nextRetryAt: Date.now() + 90_000 },
            { ...item('invalid', { entityType: 'summary', action: 'upsert', data: {} }), syncStatus: 'failed' },
        ];
        await syncService.syncPendingInspectionChanges(activeAccount, 'inspection', true, true);
        expect(api.createExecutionPhoto).not.toHaveBeenCalled();
        await syncService.syncPendingInspectionChanges(activeAccount, 'inspection', true, true, true);
        expect(api.createExecutionPhoto).toHaveBeenCalledOnce();
        expect(api.updateExecutionSummary).not.toHaveBeenCalled();
        expect(queue.map(entry => entry.id)).toEqual(['invalid']);
    });

    it('sin nube de fotos envía lo demás, no insiste con cada foto y las manda solas cuando vuelve', async () => {
        const cloudError = Object.assign(new Error('Faltan variables'), {
            isAxiosError: true, response: { status: 500, data: { error: { code: 'CLOUDINARY_CONFIG_ERROR' } } },
        })
        api.createExecutionPhoto.mockRejectedValueOnce(cloudError)
        queue = [cover, { ...cover, id: 'second', clientId: 'local-second' } as OfflineSyncItem,
            item('notes', { entityType: 'summary', action: 'upsert', data: { metricNotes: 'Texto' } })]
        await syncService.syncPendingInspectionChanges(activeAccount, 'inspection', true, true)
        expect(api.updateExecutionSummary).toHaveBeenCalledOnce()
        expect(api.createExecutionPhoto).toHaveBeenCalledOnce()
        expect(queue.map(entry => entry.id)).toEqual(['cover', 'second'])
        expect(waitsForCloud(queue[0])).toBe(true)
        expect(queue.some(needsAttention)).toBe(false)
        await syncService.syncPendingInspectionChanges(activeAccount, 'inspection', true, true)
        expect(api.createExecutionPhoto).toHaveBeenCalledOnce()
        queue = queue.map(entry => ({ ...entry, nextRetryAt: entry.nextRetryAt && Date.now() - 1 }) as OfflineSyncItem)
        await syncService.syncPendingInspectionChanges(activeAccount, 'inspection', true, true)
        expect(queue).toEqual([])
    })

    it('conserva cambios antiguos sin base y solo los envía después de comparar con el servidor', async () => {
        queue = [item('old-change', { entityType: 'area', action: 'update', targetId: 'area-server', data: { notes: 'Texto local' } })]
        db.updateSyncQueueItem.mockImplementation(async (_account: string, id: string, patch: Partial<OfflineSyncItem>) => {
            queue = queue.map(entry => entry.id === id ? { ...entry, ...patch } as OfflineSyncItem : entry)
        })
        await syncService.syncPendingInspectionChanges('test-account', undefined, true, true)
        expect(api.updateExecutionArea).not.toHaveBeenCalled()
        expect(queue[0].errorCode).toBe('OFFLINE_REVIEW_REQUIRED')
        await syncService.syncPendingInspectionChanges('test-account')
        expect(api.updateExecutionArea).not.toHaveBeenCalled()
        api.getExecution.mockResolvedValue({ areas: [{ id: 'area-server', notes: 'Texto actual' }] })
        const review = await syncService.getConflictReview('test-account', queue[0])
        expect(review.fields).toEqual([{ key: 'notes', server: 'Texto actual', proposed: 'Texto local' }])
        await syncService.confirmConflictReview('test-account', review)
        api.updateExecutionArea.mockResolvedValue({})
        await syncService.syncPendingInspectionChanges('test-account', undefined, true, true)
        expect(api.updateExecutionArea).toHaveBeenCalledWith('inspection', 'area-server', {
            notes: 'Texto local', expected: { notes: 'Texto actual' },
        })
        expect(queue).toEqual([])
    })

    it('no envía mutaciones de una cuenta anterior al cambiar de cuenta durante la cola', async () => {
        queue = [cover];
        db.getPendingQueueItems.mockImplementationOnce(async () => {
            activeAccount = 'other-account'
            return queue
        })
        await expect(syncService.syncPendingInspectionChanges('test-account', 'inspection')).rejects.toThrow('La cuenta cambió')
        expect(api.createExecutionPhoto).not.toHaveBeenCalled()
        expect(db.acknowledgeSyncItem).not.toHaveBeenCalled()
        expect(db.updateSyncQueueItem).not.toHaveBeenCalled()
    })
})

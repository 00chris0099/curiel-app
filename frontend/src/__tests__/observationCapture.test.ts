// @vitest-environment node
import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { newObservationCapture, saveObservationCapture, type ObservationCaptureDraft } from '../services/observationCapture.service';
import { getPendingQueueItems, addSyncQueueItem, getFieldDraft, getUnsubmittedFieldDrafts, saveFieldDraft } from '../utils/offlineDb';
import { unrotatePhotoPoint } from '../utils/inspectionPhotoInput';

const photo = () => new File([Uint8Array.from([0xff, 0xd8, 0xff])], 'evidencia.jpg', { type: 'image/jpeg' });
const persist = (user: string, draft: ObservationCaptureDraft) => saveFieldDraft(user, 'visita', 'inspection', 'area-capture', draft);
const reopen = (user: string) => getFieldDraft<ObservationCaptureDraft>(user, 'visita', 'inspection', 'area-capture');

it('guarda el hallazgo y su foto juntos, con la misma asociación al repetir el guardado', async () => {
    const user = 'capture-batch';
    const draft = { ...newObservationCapture('cocina'), description: 'Hay juntas abiertas.', priority: 'media' as const, file: photo(), isMain: true };
    await persist(user, draft);
    await saveObservationCapture(user, 'visita', 'cocina', draft);
    expect(await reopen(user)).toEqual({ areaId: 'cocina', description: '', file: null });
    expect(await getUnsubmittedFieldDrafts(user, 'visita')).toEqual([]);
    await persist(user, draft);
    await saveObservationCapture(user, 'visita', 'cocina', draft);
    const queue = await getPendingQueueItems(user, 'visita');
    expect(queue).toHaveLength(2);
    expect(queue.find(item => item.entityType === 'observation')).toMatchObject({
        clientId: draft.mutationId, data: { areaId: 'cocina', severity: 'media', description: draft.description },
    });
    expect(queue.find(item => item.entityType === 'photo')).toMatchObject({
        data: { type: 'observacion', areaId: 'cocina', observationId: draft.mutationId, isMain: true },
    });
});

it('no encola un hallazgo a medias si falla la preparación de la foto', async () => {
    const user = 'capture-invalid-file';
    const draft = { ...newObservationCapture('cocina'), description: 'Editar acabado.', file: new File(['no es una foto'], 'error.jpg') };
    await persist(user, draft);
    await expect(saveObservationCapture(user, 'visita', 'cocina', draft)).rejects.toThrow('formato admitido');
    expect(await getPendingQueueItems(user, 'visita')).toEqual([]);
    expect(await reopen(user)).toMatchObject({ description: draft.description, editRevision: draft.editRevision });
});

it('conserva un borrador excedido y encola la recomendación completa cuando se ajusta', async () => {
    const user = 'capture-report-text-limit';
    const draft = { ...newObservationCapture('sala'), description: 'Descripción del acabado.', recommendation: 'r'.repeat(351) };
    await persist(user, draft);
    await expect(saveObservationCapture(user, 'visita', 'sala', draft)).rejects.toThrow('máximo 350');
    expect(await getPendingQueueItems(user, 'visita')).toEqual([]);
    expect(await reopen(user)).toMatchObject({ recommendation: draft.recommendation });
    const fixed = { ...draft, recommendation: 'r'.repeat(350) };
    await persist(user, fixed);
    await saveObservationCapture(user, 'visita', 'sala', fixed);
    expect(await getPendingQueueItems(user, 'visita')).toMatchObject([{
        entityType: 'observation', data: { description: draft.description, recommendation: fixed.recommendation },
    }]);
});

it('una foto informativa no fabrica un hallazgo y un informe enviado no acepta más fotos', async () => {
    const user = 'capture-informative';
    const draft = { ...newObservationCapture('sala'), description: 'Vista general.', priority: 'informativa' as const, file: photo() };
    await persist(user, draft);
    await saveObservationCapture(user, 'visita', 'sala', draft);
    expect(await getPendingQueueItems(user, 'visita')).toMatchObject([
        { entityType: 'photo', data: { type: 'area', caption: 'Vista general.' } },
    ]);
    await addSyncQueueItem(user, { inspectionId: 'visita', entityType: 'completion', action: 'upsert', data: {} });
    const pending = { ...draft, priority: 'leve' as const };
    await persist(user, pending);
    await expect(saveObservationCapture(user, 'visita', 'cocina', pending)).rejects.toThrow('envío pendiente');
    expect(await reopen(user)).toMatchObject({ description: draft.description, priority: 'leve' });
});

it('mantiene la severidad crítica de una observación existente al editar su descripción', async () => {
    const user = 'capture-keep-critical';
    const draft = {
        ...newObservationCapture('sala'), file: null, description: 'Descripción editada.', priority: 'critica',
        observation: { id: 'existente', severity: 'critica', description: 'Descripción anterior.' },
    } satisfies ObservationCaptureDraft;
    await persist(user, draft);
    await saveObservationCapture(user, 'visita', 'sala', draft);
    const [queued] = await getPendingQueueItems(user, 'visita');
    expect(queued).toMatchObject({ targetId: 'existente', data: { description: 'Descripción editada.', expected: { description: 'Descripción anterior.' } } });
    expect(queued).not.toHaveProperty('data.severity');
});

it('no pisa el borrador que cambió en otra pantalla mientras se preparaba la foto', async () => {
    const user = 'capture-concurrent-edit';
    const previous = { ...newObservationCapture('sala'), description: 'Texto inicial.', file: photo() };
    await persist(user, previous);
    await persist(user, { ...previous, description: 'Texto actualizado en otra pantalla.', editRevision: 'edit-2' });
    await expect(saveObservationCapture(user, 'visita', 'sala', previous)).rejects.toThrow('El borrador cambió');
    expect(await getPendingQueueItems(user, 'visita')).toEqual([]);
    expect(await reopen(user)).toMatchObject({ editRevision: 'edit-2', description: 'Texto actualizado en otra pantalla.' });
});

it('conserva el punto de una marca al girar la foto', () => {
    expect(unrotatePhotoPoint({ x: 0.75, y: 0.2 }, 1)).toEqual({ x: 0.2, y: 0.25 });
    const rotated = unrotatePhotoPoint({ x: 0.25, y: 0.8 }, 3);
    expect(rotated.x).toBeCloseTo(0.2);
    expect(rotated.y).toBeCloseTo(0.25);
});

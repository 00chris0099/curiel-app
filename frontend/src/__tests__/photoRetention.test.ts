// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { keepPhoneCopy, phoneCopyName, savePhoneCopies } from '../services/phoneCopy.service';
import { acknowledgeSyncItem, addSyncQueueItem, getPendingQueueItems, mergeExecutionWithQueue, newPhotoIdentity, saveCachedExecutionData } from '../utils/offlineDb';
import { archivePhoto, getArchivedPhotos, hasLowPhotoSpace, photoArchiveDays, pruneArchivedPhotos, withoutPhoneCopy } from '../utils/photoArchive';
import { downloadPhotoCopy } from '../utils/unsavedPhotos';
import type { InspectionExecutionData, InspectionPhoto } from '../types';

vi.mock('../utils/unsavedPhotos', async original => ({ ...await original<object>(), downloadPhotoCopy: vi.fn() }));

const context = { type: 'area' as const, areaId: 'sala' };
const photo = (name = 'a') => new File([Uint8Array.from([0xff, 0xd8, 0xff]), name], 'evidencia.jpg', { type: 'image/jpeg', lastModified: 1_700_000_000_000 });
const execution = (photos: Partial<InspectionPhoto>[] = []) => ({
    inspection: { id: 'visita', status: 'en_proceso' }, areas: [], observations: [], photos, summary: null, stats: {},
}) as unknown as InspectionExecutionData;

async function attach(user: string, file: File) {
    const identity = await newPhotoIdentity(user, 'visita', file, context);
    await addSyncQueueItem(user, { inspectionId: 'visita', entityType: 'photo', action: 'create', data: context, file, fileName: file.name, ...identity });
    return identity;
}
const remove = (user: string, targetId: string) =>
    addSyncQueueItem(user, { inspectionId: 'visita', entityType: 'photo', action: 'delete', targetId, expectedUpdatedAt: 'v1' });
const visible = async (user: string, base = execution()) =>
    mergeExecutionWithQueue(base, await getPendingQueueItems(user, 'visita')).photos.map(item => item.id);

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('volver a adjuntar una foto borrada sin sincronizar la conserva, una sola vez, y espera al borrado', async () => {
    const user = 'readjuntar-local';
    const first = await attach(user, photo());
    expect(await attach(user, photo())).toEqual(first);
    const deletion = await remove(user, first.clientId);
    expect(await visible(user)).toEqual([]);

    const again = await attach(user, photo());
    expect(again.clientId).not.toBe(first.clientId);
    expect(again.clientId.length).toBeLessThanOrEqual(64);
    expect(again.waitsFor).toEqual([deletion.id]);
    expect((await attach(user, photo())).clientId).toBe(again.clientId);
    expect(await visible(user)).toEqual([again.clientId]);

    await remove(user, again.clientId);
    expect(await visible(user)).toEqual([]);
    const third = await attach(user, photo());
    expect(third.waitsFor).toHaveLength(2);
    expect(await visible(user)).toEqual([third.clientId]);
});

it('reconoce también la foto que ya estaba en la nube y no frena fotos distintas', async () => {
    const user = 'readjuntar-nube';
    const { clientId } = await newPhotoIdentity(user, 'visita', photo(), context);
    const base = execution([{ id: 'servidor-1', clientId, areaId: 'sala' }]);
    await saveCachedExecutionData(user, 'visita', base);
    const deletion = await remove(user, 'servidor-1');
    expect(await attach(user, photo('otra'))).not.toHaveProperty('waitsFor');
    const again = await attach(user, photo());
    expect(again.waitsFor).toEqual([deletion.id]);
    expect(await visible(user, base)).toContain(again.clientId);
});

it('conserva el original al confirmarse el envío y lo retira a los 30 días', async () => {
    const user = 'archivo';
    await attach(user, photo());
    const [item] = await getPendingQueueItems(user, 'visita');
    await acknowledgeSyncItem(user, item, { photo: { id: 'servidor-1', inspectionId: 'visita' } as InspectionPhoto });
    expect(await getPendingQueueItems(user, 'visita')).toEqual([]);
    const [saved] = await getArchivedPhotos(user, 'visita');
    expect(saved.file.size).toBe(photo().size);
    const day = 24 * 60 * 60 * 1000;
    await pruneArchivedPhotos(user, Date.now() + (photoArchiveDays - 1) * day);
    expect(await getArchivedPhotos(user, 'visita')).toHaveLength(1);
    await pruneArchivedPhotos(user, Date.now() + (photoArchiveDays + 1) * day);
    expect(await getArchivedPhotos(user, 'visita')).toEqual([]);
});

it('con poco espacio libera primero lo más antiguo ya sincronizado', async () => {
    const user = 'espacio';
    const save = (index: number) => archivePhoto(user, { key: `f${index}`, inspectionId: 'visita', file: photo(), fileName: 'f.jpg',
        takenAt: new Date(index).toISOString(), syncedAt: Date.now() - 1000 + index });
    for (let index = 0; index < 12; index++) await save(index);
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 1000, usage: 900 }) } });
    expect(await hasLowPhotoSpace()).toBe(true);
    await save(12);
    expect((await getArchivedPhotos(user, 'visita')).map(item => item.key)).toEqual(['f10', 'f11', 'f12']);
});

it('cada foto tomada deja una copia en el celular, sin depender de la conexión', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Android', maxTouchPoints: 5 });
    const user = 'copias';
    const files = [{ file: photo() }];
    expect(await withoutPhoneCopy(user, files)).toEqual(files);
    expect(await keepPhoneCopy(user, files[0].file)).toBe(true);
    expect(downloadPhotoCopy).toHaveBeenCalledExactlyOnceWith(files[0].file, expect.stringMatching(/^CURIEL_2023-11-1\d_[\d-]+\.jpg$/));
    expect(await withoutPhoneCopy(user, files)).toEqual([]);
    expect(phoneCopyName(new File([], 'IMG.HEIC', { lastModified: 1 }))).toMatch(/\.heic$/);
});

it('en iPhone reúne las copias en una sola hoja y no las da por guardadas si se cancela', async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException('', 'AbortError')).mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { userAgent: 'iPhone', maxTouchPoints: 5, canShare: () => true, share });
    const user = 'iphone';
    const files = [{ file: photo('a') }, { file: photo('bb') }];
    expect(await keepPhoneCopy(user, files[0].file)).toBe(false);
    await expect(savePhoneCopies(user, files.map(({ file }) => file))).rejects.toThrow();
    expect(await withoutPhoneCopy(user, files)).toEqual(files);
    await savePhoneCopies(user, files.map(({ file }) => file));
    expect(share.mock.calls[1][0].files).toHaveLength(2);
    expect(await withoutPhoneCopy(user, files)).toEqual([]);
    expect(downloadPhotoCopy).not.toHaveBeenCalled();
});

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { phoneCopyName, savePhoneCopy } from '../../services/phoneCopy.service';
import { getPendingQueueItems } from '../../utils/offlineDb';
import { subscribeOfflineChanges } from '../../utils/offlineEvents';
import { getArchivedPhotos, hasLowPhotoSpace, photoArchiveDays, pruneArchivedPhotos, withoutPhoneCopy, type ArchivedPhoto } from '../../utils/photoArchive';
import { downloadPhotoCopy } from '../../utils/unsavedPhotos';

type Props = { accountId: string; inspectionId: string };
type State = { pending: number; uncopied: File[]; archived: ArchivedPhoto[]; lowSpace: boolean };

const pause = () => new Promise(resolve => setTimeout(resolve, 500));

async function readPhotos(accountId: string, inspectionId: string): Promise<State> {
    const queue = await getPendingQueueItems(accountId, inspectionId);
    const deleted = new Set(queue.flatMap(item => item.entityType === 'photo' && item.action === 'delete' ? [item.targetId] : []));
    const files = queue.flatMap(item => {
        if (item.entityType !== 'photo' || item.action !== 'create' || !item.file || deleted.has(item.clientId)) return [];
        const stored = item.originalFile ?? item.file;
        return [{ file: stored instanceof File ? stored
            : new File([stored], item.fileName || 'foto.jpg', { type: item.fileType, lastModified: Date.parse(item.createdAt) }) }];
    });
    const [uncopied, archived, lowSpace] = await Promise.all([
        withoutPhoneCopy(accountId, files).catch(() => files),
        pruneArchivedPhotos(accountId).then(() => getArchivedPhotos(accountId, inspectionId)).catch(() => []),
        hasLowPhotoSpace(),
    ]);
    return { pending: files.length, uncopied: uncopied.map(({ file }) => file), archived, lowSpace };
}

export function PhonePhotoCopies({ accountId, inspectionId }: Props) {
    const [state, setState] = useState<State>();
    const [saving, setSaving] = useState(false);
    const reload = useRef<() => void>(() => undefined);

    useEffect(() => {
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const load = () => void readPhotos(accountId, inspectionId).then(value => { if (active) setState(value); }, () => undefined);
        reload.current = load;
        load();
        const unsubscribe = subscribeOfflineChanges(change => {
            if (change.accountId !== accountId || change.inspectionId !== inspectionId) return;
            clearTimeout(timer);
            timer = setTimeout(load, 300);
        });
        return () => { active = false; clearTimeout(timer); unsubscribe(); };
    }, [accountId, inspectionId]);

    if (!state || (!state.pending && !state.archived.length && !state.lowSpace)) return null;

    const saveCopies = async () => {
        setSaving(true);
        try {
            for (const file of state.uncopied) {
                await savePhoneCopy(accountId, file);
                await pause();
            }
            toast.success('Copias enviadas a Descargas del teléfono.');
        } catch {
            toast.error('No se pudieron guardar todas las copias. Vuelve a intentarlo.');
        } finally {
            setSaving(false);
            reload.current();
        }
    };

    return (
        <section aria-label="Fotos en este teléfono" className="mb-3 space-y-2 text-sm">
            {state.lowSpace && <p role="alert" className="rounded-xl border border-amber-300 p-3 dark:border-amber-700">
                Queda poco espacio en este teléfono. Libera espacio antes de tomar más fotos.
            </p>}
            {state.uncopied.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p>{state.uncopied.length === 1 ? '1 foto sin sincronizar no tiene copia fuera de la app.'
                        : `${state.uncopied.length} fotos sin sincronizar no tienen copia fuera de la app.`}</p>
                    <button type="button" className="btn btn-secondary min-h-11" disabled={saving} onClick={() => void saveCopies()}>
                        {saving ? 'Guardando copias…' : 'Guardar copias en el teléfono'}
                    </button>
                </div>
            )}
            {state.archived.length > 0 && (
                <details>
                    <summary className="flex min-h-11 cursor-pointer items-center">Fotos conservadas en este teléfono ({state.archived.length})</summary>
                    <p className="text-xs text-gray-600 dark:text-gray-400">Ya se enviaron a la nube. Se conservan aquí {photoArchiveDays} días, o menos si falta espacio.</p>
                    <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-700">
                        {state.archived.map(photo => (
                            <li key={photo.key} className="flex items-center justify-between gap-2 py-1">
                                <span className="min-w-0 truncate">{photo.caption || 'Foto'} · {new Date(photo.takenAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}</span>
                                <button type="button" className="btn btn-secondary min-h-11 shrink-0"
                                    onClick={() => downloadPhotoCopy(photo.file, phoneCopyName(photo.file, Date.parse(photo.takenAt)))}>Guardar copia</button>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>
    );
}

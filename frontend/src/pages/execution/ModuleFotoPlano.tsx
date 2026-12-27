import { memo, useRef, useState } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import type { InspectionExecutionData } from '../../types';
import type { OfflineSyncItem } from '../../utils/offlineDb';
import { useFieldDraft } from '../../hooks/useFieldDraft';
import { useInspectionPhotoPicker } from '../../hooks/useInspectionPhotoPicker';

type ModuleFotoPlanoProps = {
    accountId: string;
    inspectionId?: string;
    photos: InspectionExecutionData['photos'];
    busyAction: string | null;
    canEdit: boolean;
    getEntitySyncState: (entityType: OfflineSyncItem['entityType'], entityId: string) => 'pending' | 'failed' | 'synced';
    onUploadPhoto: (type: 'plano', caption: string, file: File) => Promise<boolean>;
    onDeletePhoto: (photoId: string) => void;
};

export const ModuleFotoPlano = memo(({
    accountId, inspectionId,
    photos,
    busyAction,
    canEdit,
    getEntitySyncState,
    onUploadPhoto,
    onDeletePhoto,
}: ModuleFotoPlanoProps) => {
    const draft = useFieldDraft<{ caption: string; file?: File }>(accountId, inspectionId, 'inspection', 'caption-plano');
    // The plan is only an image. A description from an older draft is not sent with it.
    const oldCaption = draft.value?.caption?.trim();
    const caption = '';
    const [isAttaching, setIsAttaching] = useState(false);
    const attaching = useRef(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const planoPhotos = photos.filter((p) => p.type === 'plano');
    const mainPhoto = planoPhotos[0] || null;

    const attach = async (selected: { caption: string; file: File }, persistFirst = false) => {
        if (attaching.current) return false;
        attaching.current = true;
        setIsAttaching(true);
        try {
            const current = persistFirst ? selected : draft.value;
            if (persistFirst && !await draft.setValue(selected)) return false;
            if (await onUploadPhoto('plano', selected.caption, selected.file) && current) await draft.clearIfCurrent(current);
            return Boolean(current);
        } finally {
            attaching.current = false;
            setIsAttaching(false);
        }
    };

    const isUploading = isAttaching || busyAction === 'photo-plano';
    const picker = useInspectionPhotoPicker({
        accountId,
        scope: JSON.stringify([accountId, inspectionId, 'plano']),
        canPick: canEdit && draft.ready && !isUploading && !draft.value?.file
            && draft.status !== 'saving' && draft.status !== 'error',
        onPhoto: (file, source) => source === 'camera' ? draft.setValue({ caption, file }) : attach({ caption, file }, true),
    });

    const handleDelete = async (photoId: string) => {
        setDeletingId(photoId);
        try {
            await onDeletePhoto(photoId);
        } finally {
            setDeletingId(null);
        }
    };

    return (
        <div className="space-y-3">
            {mainPhoto ? (
                <div className="relative overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-700">
                    <img
                        src={mainPhoto.url || undefined}
                        alt="Foto del plano"
                        className="max-h-[55vh] w-full bg-gray-100 object-contain dark:bg-gray-800"
                    />
                    <div className="flex items-center justify-between p-3">
                        <div>
                            <p className="text-sm font-medium text-gray-900 dark:text-white">Plano</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                {getEntitySyncState('photo', mainPhoto.id) === 'pending' && 'Pendiente de sincronizar'}
                                {getEntitySyncState('photo', mainPhoto.id) === 'failed' && 'Error al sincronizar'}
                                {(getEntitySyncState('photo', mainPhoto.id) === 'synced' || getEntitySyncState('photo', mainPhoto.id) === undefined) && 'Guardado'}
                            </p>
                        </div>
                        {canEdit && (
                            <button
                                type="button"
                                onClick={() => handleDelete(mainPhoto.id)}
                                disabled={deletingId === mainPhoto.id}
                                className="flex size-11 items-center justify-center rounded-lg text-red-500 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
                                aria-label="Eliminar foto del plano"
                            >
                                <CustomIcon name="trash" size="xs" tone="rose" />
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-4 sm:p-6 text-center dark:border-gray-600 dark:bg-gray-900/40">
                    <CustomIcon name="ruler" size="md" tone="mist" />
                    <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Aún no hay imagen del plano.</p>
                </div>
            )}

            {canEdit && mainPhoto && !draft.value?.file && !isAttaching && (
                <p className="text-sm text-gray-600 dark:text-gray-300">El informe lleva una sola imagen del plano. Para cambiarla, elimina la actual.</p>
            )}
            {canEdit && (!mainPhoto || draft.value?.file || isAttaching) && (
                <div className="space-y-3">
                    {draft.status === 'error' && <div role="alert" className="space-y-2 text-sm text-red-700 dark:text-red-300">
                        <p>No se pudo guardar en este teléfono. Revisa el espacio antes de salir.</p>
                        <button type="button" className="btn btn-secondary min-h-11" onClick={() => void draft.retry()}>Reintentar guardar borrador</button>
                    </div>}
                    {picker.notice && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">{picker.notice}</p>}
                    {draft.value?.file && !isAttaching && (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span>Imagen sin adjuntar: {draft.value.file.name}</span>
                            <button type="button" className="btn btn-secondary min-h-11" disabled={draft.status !== 'saved'} onClick={() => {
                                if (draft.value?.file) void attach({ caption, file: draft.value.file });
                            }}>Guardar imagen</button>
                            <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                                if (window.confirm('¿Descartar la imagen sin adjuntar?')) void draft.setValue(null);
                            }}>Descartar</button>
                        </div>
                    )}
                    {oldCaption && !draft.value?.file && !isAttaching && (
                        <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                            if (window.confirm('¿Quitar la descripción que no tiene foto?')) void draft.setValue(null);
                        }}>Quitar descripción sin foto</button>
                    )}

                    <input {...picker.galleryInput} className="hidden" />

                    <button type="button" onClick={picker.openGallery} disabled={picker.disabled}
                        className="btn btn-primary min-h-12 w-full gap-2 text-base">
                        <CustomIcon name={isUploading ? 'sync' : 'image'} size="xs" tone="white" spin={isUploading} />
                        Subir imagen
                    </button>
                </div>
            )}
        </div>
    );
});
ModuleFotoPlano.displayName = 'ModuleFotoPlano';

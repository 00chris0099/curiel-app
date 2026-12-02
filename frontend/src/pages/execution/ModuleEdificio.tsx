import { memo, useRef, useState, type ChangeEvent } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import { InspectionCamera } from '../../components/InspectionCamera';
import type { InspectionExecutionData } from '../../types';
import type { OfflineSyncItem } from '../../utils/offlineDb';
import { useFieldDraft } from '../../hooks/useFieldDraft';
import { photoGalleryAccept } from '../../utils/inspectionPhotoInput';

type ModuleEdificioProps = {
    accountId: string;
    inspectionId?: string;
    photos: InspectionExecutionData['photos'];
    busyAction: string | null;
    canEdit: boolean;
    getEntitySyncState: (entityType: OfflineSyncItem['entityType'], entityId: string) => 'pending' | 'failed' | 'synced';
    onUploadPhoto: (type: 'edificio', caption: string, file: File) => Promise<boolean>;
    onDeletePhoto: (photoId: string) => void;
};

export const ModuleEdificio = memo(({
    accountId, inspectionId,
    photos,
    busyAction,
    canEdit,
    getEntitySyncState,
    onUploadPhoto,
    onDeletePhoto,
}: ModuleEdificioProps) => {
    const draft = useFieldDraft<{ caption: string; file?: File }>(accountId, inspectionId, 'inspection', 'caption-edificio');
    const caption = draft.value?.caption ?? '';
    const [isAttaching, setIsAttaching] = useState(false);
    const [cameraOpen, setCameraOpen] = useState(false);
    const attaching = useRef(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const galleryInputRef = useRef<HTMLInputElement>(null);
    const cameraInputRef = useRef<HTMLInputElement>(null);

    const edificioPhotos = photos.filter((p) => p.type === 'edificio');
    const mainPhoto = edificioPhotos[0] || null;

    const attach = async (selected: { caption: string; file: File }, persistFirst = false) => {
        if (attaching.current) return false;
        attaching.current = true;
        setIsAttaching(true);
        try {
            const current = persistFirst ? selected : draft.value;
            if (persistFirst && !await draft.setValue(selected)) return false;
            if (await onUploadPhoto('edificio', selected.caption, selected.file) && current) await draft.clearIfCurrent(current);
            return Boolean(current);
        } finally {
            attaching.current = false;
            setIsAttaching(false);
        }
    };

    const handleFileSelected = (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file && draft.ready && canEdit && !draft.value?.file) void attach({ caption, file }, true);
    };

    const handleDelete = async (photoId: string) => {
        setDeletingId(photoId);
        try {
            await onDeletePhoto(photoId);
        } finally {
            setDeletingId(null);
        }
    };

    const isUploading = isAttaching || busyAction === 'photo-edificio';

    return (
        <div className="space-y-4">
            {mainPhoto ? (
                <div className="relative overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-700">
                    <img
                        src={mainPhoto.url || undefined}
                        alt="Foto del edificio"
                        className="h-48 w-full object-cover sm:h-64"
                    />
                    <div className="flex items-center justify-between p-3">
                        <div>
                            <p className="text-sm font-medium text-gray-900 dark:text-white">{mainPhoto.caption || 'Foto del edificio'}</p>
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
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-red-500 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
                                aria-label="Eliminar foto del edificio"
                            >
                                <CustomIcon name="trash" size="xs" tone="rose" />
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center dark:border-gray-600 dark:bg-gray-900/40">
                    <CustomIcon name="buildings" size="md" tone="mist" />
                    <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No hay foto del edificio registrada.</p>
                </div>
            )}

            {canEdit && (
                <div className="space-y-3">
                    {draft.status === 'error' && <p role="alert" className="text-sm text-red-700 dark:text-red-300">No se pudo guardar en este teléfono. Revisa el espacio antes de salir.</p>}
                    {draft.value?.file && !isAttaching && (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span>Foto sin adjuntar: {draft.value.file.name}</span>
                            <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                                if (draft.value?.file) void attach({ caption, file: draft.value.file });
                            }}>Guardar foto</button>
                            <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                                if (window.confirm('¿Descartar la foto y su descripción sin adjuntar?')) void draft.setValue(null);
                            }}>Descartar borrador de foto</button>
                        </div>
                    )}
                    <input
                        type="text"
                        className="input w-full"
                        placeholder="Descripción u observaciones del edificio..."
                        value={caption}
                        disabled={!draft.ready || Boolean(draft.value?.file) || isAttaching}
                        onChange={(e) => { void draft.setValue({ caption: e.target.value }); }}
                    />
                    {caption.trim() && !draft.value?.file && !isAttaching && (
                        <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                            if (window.confirm('¿Quitar la descripción que no tiene foto?')) void draft.setValue(null);
                        }}>Quitar descripción sin foto</button>
                    )}

                    {/* Hidden inputs */}
                    <input
                        ref={galleryInputRef}
                        type="file"
                        accept={photoGalleryAccept}
                        className="hidden"
                        onChange={handleFileSelected}
                    />
                    <input
                        ref={cameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={handleFileSelected}
                    />

                    {/* Action buttons */}
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <button
                            type="button"
                            onClick={() => galleryInputRef.current?.click()}
                            disabled={cameraOpen || isUploading || !draft.ready || Boolean(draft.value?.file)}
                            className="btn btn-secondary flex-1 inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold"
                        >
                            <CustomIcon name={isUploading ? 'sync' : 'image'} size="xs" tone="mist" spin={isUploading} />
                            Subir foto
                        </button>

                        <button
                            type="button"
                            onClick={() => setCameraOpen(true)}
                            disabled={cameraOpen || isUploading || !draft.ready || Boolean(draft.value?.file)}
                            className="btn btn-primary flex-1 inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold"
                        >
                            <CustomIcon name={isUploading ? 'sync' : 'camera'} size="xs" tone="white" spin={isUploading} />
                            Tomar foto
                        </button>
                    </div>
                    {cameraOpen && <InspectionCamera onPhoto={file => attach({ caption, file }, true)}
                        onClose={() => setCameraOpen(false)} onFallback={() => {
                            setCameraOpen(false);
                            cameraInputRef.current?.click();
                        }} />}
                </div>
            )}
        </div>
    );
});
ModuleEdificio.displayName = 'ModuleEdificio';

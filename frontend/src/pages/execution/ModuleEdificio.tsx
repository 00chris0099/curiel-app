import { memo, useRef, useState } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import { ReportTextFeedback } from '../../components/ReportTextFeedback';
import { PhoneCameraControl } from '../../components/inspections/PhoneCameraControl';
import type { InspectionExecutionData } from '../../types';
import type { OfflineSyncItem } from '../../utils/offlineDb';
import { useFieldDraft } from '../../hooks/useFieldDraft';
import { useInspectionPhotoPicker } from '../../hooks/useInspectionPhotoPicker';
import { reportTextState } from '../../utils/reportTextLimits';
import { guardReportTextEdit } from '../../utils/guardReportTextEdit';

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
    const captionInvalid = reportTextState('photoCaption', caption).invalid;
    const [isAttaching, setIsAttaching] = useState(false);
    const attaching = useRef(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const edificioPhotos = photos.filter((p) => p.type === 'edificio');
    const mainPhoto = edificioPhotos[0] || null;

    const attach = async (selected: { caption: string; file: File }, persistFirst = false) => {
        if (attaching.current) return false;
        attaching.current = true;
        setIsAttaching(true);
        try {
            const current = persistFirst ? selected : draft.value;
            if (persistFirst && !await draft.setValue(selected)) return false;
            if (reportTextState('photoCaption', selected.caption).invalid) return Boolean(current);
            if (await onUploadPhoto('edificio', selected.caption, selected.file) && current) await draft.clearIfCurrent(current);
            return Boolean(current);
        } finally {
            attaching.current = false;
            setIsAttaching(false);
        }
    };

    const isUploading = isAttaching || busyAction === 'photo-edificio';
    const picker = useInspectionPhotoPicker({
        accountId,
        scope: JSON.stringify([accountId, inspectionId, 'edificio']),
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
                        alt="Foto del edificio"
                        className="max-h-[55vh] w-full bg-gray-100 object-contain dark:bg-gray-800"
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
                                className="flex size-11 items-center justify-center rounded-lg text-red-500 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
                                aria-label="Eliminar foto del edificio"
                            >
                                <CustomIcon name="trash" size="xs" tone="rose" />
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-4 sm:p-6 text-center dark:border-gray-600 dark:bg-gray-900/40">
                    <CustomIcon name="buildings" size="md" tone="mist" />
                    <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No hay foto del edificio registrada.</p>
                </div>
            )}

            {canEdit && mainPhoto && !draft.value?.file && !isAttaching && (
                <p className="text-sm text-gray-600 dark:text-gray-300">El informe lleva una sola foto de la fachada. Para cambiarla, elimina la actual.</p>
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
                            <span>Foto sin adjuntar: {draft.value.file.name}</span>
                            <button type="button" className="btn btn-secondary min-h-11" disabled={captionInvalid || draft.status !== 'saved'} onClick={() => {
                                if (draft.value?.file) void attach({ caption, file: draft.value.file });
                            }}>Guardar foto</button>
                            <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                                if (window.confirm('¿Descartar la foto y su descripción sin adjuntar?')) void draft.setValue(null);
                            }}>Descartar borrador de foto</button>
                        </div>
                    )}
                    <textarea
                        rows={2}
                        className="input w-full !min-h-16"
                        placeholder="Descripción u observaciones del edificio..."
                        value={caption}
                        aria-label="Pie de foto del edificio"
                        aria-describedby="caption-edificio-count" aria-invalid={captionInvalid || undefined}
                        disabled={!draft.ready || isAttaching}
                        onChange={(e) => {
                            const nextCaption = e.target.value;
                            if (guardReportTextEdit('photoCaption', caption, nextCaption)) void draft.setValue(previous => ({ ...previous, caption: nextCaption }));
                        }}
                    />
                    <ReportTextFeedback id="caption-edificio-count" kind="photoCaption" value={caption} />
                    {caption.trim() && !draft.value?.file && !isAttaching && (
                        <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                            if (window.confirm('¿Quitar la descripción que no tiene foto?')) void draft.setValue(null);
                        }}>Quitar descripción sin foto</button>
                    )}

                    <input {...picker.galleryInput} className="hidden" />

                    {/* Action buttons */}
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={picker.openGallery}
                            disabled={picker.disabled}
                            className="btn btn-secondary flex-1 inline-flex items-center justify-center gap-2 px-2 py-2.5 text-sm font-semibold leading-tight"
                        >
                            <CustomIcon name={isUploading ? 'sync' : 'image'} size="xs" tone="mist" spin={isUploading} />
                            Subir foto
                        </button>

                        <PhoneCameraControl picker={picker}
                            className="btn btn-primary flex-1 inline-flex items-center justify-center gap-2 px-2 py-2.5 text-sm font-semibold leading-tight"
                        >
                            <CustomIcon name={isUploading ? 'sync' : 'camera'} size="xs" tone="white" spin={isUploading} />
                            Cámara del teléfono
                        </PhoneCameraControl>
                    </div>
                </div>
            )}
        </div>
    );
});
ModuleEdificio.displayName = 'ModuleEdificio';

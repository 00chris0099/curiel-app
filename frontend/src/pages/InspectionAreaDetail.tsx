import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '../api/axios';
import { CustomIcon } from '../components/CustomIcon';
import { AutoResizeTextarea } from '../components/AutoResizeTextarea';
import { ReportTextFeedback } from '../components/ReportTextFeedback';
import { Loader } from '../components/Loader';
import ConnectionStatus from '../components/ConnectionStatus';
import OfflineConflictControl from '../components/OfflineConflictControl';
import { PendingReportTextCorrection } from '../components/PendingReportTextCorrection';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { useFieldDraft } from '../hooks/useFieldDraft';
import { useCapturePreview } from '../hooks/useCapturePreview';
import { PhoneCameraControl } from '../components/inspections/PhoneCameraControl';
import { useInspectionPhotoPicker } from '../hooks/useInspectionPhotoPicker';
import { useOfflinePhotoDisplay } from '../hooks/useOfflinePhotoDisplay';
import { syncTransportAvailable } from '../services/connectivity';
import { areaFields, fieldsChanged, observationFields, photoFields } from '../utils/offlineEdits';
import { areaMeasurement, calculateWallMeasurement, isWallArea, wallMeasurementMessage } from '../utils/wallMeasurements';
import { parseDepartmentInspectionNotes } from '../utils/inspectionMetadata';
import { reportTextState } from '../utils/reportTextLimits';
import { guardReportTextEdit } from '../utils/guardReportTextEdit';
import { loadFieldExecution } from '../services/fieldExecution.service';
import { saveFieldCapture } from '../services/fieldCapture.service';
import { downloadPhotoCopy } from '../utils/unsavedPhotos';
import syncService from '../services/sync.service';
import { useAuthStore } from '../store/authStore';
import type {
    ExecutionAreaStatus,
    InspectionArea,
    InspectionExecutionData,
    InspectionObservation,
    ObservationSeverity,
    ObservationType,
    ExecutionPhotoType,
    ObservationResolutionStatus,
    UpdateInspectionAreaDto,
    UpdateInspectionObservationDto,
} from '../types';
import {
    addSyncQueueItem,
    createLocalId,
    type OfflineSyncItem,
    isCompletionItem,
    mergeExecutionWithQueue,
} from '../utils/offlineDb';
import { getAreaCategoryIcon, observationSeverityIconMap } from '../utils/iconSystem';
import { canManageExecutionContent } from '../utils/inspectionPermissions';

const areaStatusOptions: ExecutionAreaStatus[] = ['pendiente', 'en_revision', 'observado', 'aprobado'];
const observationSeverityOptions: ObservationSeverity[] = ['leve', 'media', 'alta', 'critica'];
const observationPriority: Record<ObservationSeverity, { label: string; hint: string; dot: string }> = {
    leve: { label: 'Baja', hint: 'Normal', dot: 'bg-emerald-500' },
    media: { label: 'Media', hint: 'Prioritaria', dot: 'bg-amber-500' },
    alta: { label: 'Grave', hint: 'Urgente', dot: 'bg-rose-500' },
    critica: { label: 'Crítica', hint: 'Inmediata', dot: 'bg-red-800' },
};
const areaPhotoTypeOptions: ExecutionPhotoType[] = ['area', 'observacion'];

type ObservationFormState = {
    title: string;
    description: string;
    severity: ObservationSeverity;
    type: ObservationType;
    recommendation: string;
    metricValue: string;
    metricUnit: string;
    status: ObservationResolutionStatus;
};

const emptyObservationForm: ObservationFormState = {
    title: '',
    description: '',
    severity: 'leve',
    type: 'acabados',
    recommendation: '',
    metricValue: '',
    metricUnit: '',
    status: 'pendiente',
};

type PhotoFormState = {
    type: ExecutionPhotoType;
    caption: string;
    observationId: string;
    file?: File | null;
    isMain?: boolean;
    quarterTurns?: number;
};

const emptyAreaPhotoForm: PhotoFormState = {
    type: 'area',
    caption: '',
    observationId: '',
};

type AreaFields = NonNullable<UpdateInspectionAreaDto['expected']>;
type ObservationFields = NonNullable<UpdateInspectionObservationDto['expected']>;
type AreaFormState = {
    name: string; category: string; lengthM: string; widthM: string;
    ceilingHeightM: string; status: ExecutionAreaStatus; notes: string;
};

const blankArea: AreaFormState = {
    name: '', category: 'interior', lengthM: '', widthM: '', ceilingHeightM: '', status: 'pendiente', notes: '',
};

const toAreaForm = (area: InspectionArea): AreaFormState => ({
    name: area.name, category: area.category || 'interior', lengthM: area.lengthM?.toString() || '',
    widthM: area.widthM?.toString() || '', ceilingHeightM: area.ceilingHeightM?.toString() || '',
    status: area.status, notes: area.notes || '',
});

type ObservationDraft = { targetId: string | null; clientId: string; base?: ObservationFields; values: ObservationFormState };

export const InspectionAreaDetail = () => {
    const { id, areaId } = useParams<{ id: string; areaId: string }>();
    const { hash } = useLocation();
    const navigate = useNavigate();
    const { user } = useAuthStore();
    const accountId = user?.id || '';
    const scope = `${accountId}:${id}:${areaId}`;
    const [loadedExecution, setLoadedExecution] = useState<{ scope: string; data: InspectionExecutionData } | null>(null);
    const execution = loadedExecution?.scope === scope ? loadedExecution.data : null;
    const [resolvedAreaId, setResolvedAreaId] = useState<string>();
    const [queueItems, setQueueItems] = useState<OfflineSyncItem[]>([]);
    const activeLoad = useRef<AbortController | null>(null);
    const localRefresh = useRef<AbortController | null>(null);
    const cancelLoads = useCallback(() => {
        activeLoad.current?.abort();
        localRefresh.current?.abort();
    }, []);
    const hasPendingCompletion = queueItems.some(isCompletionItem);
    const [isLoading, setIsLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const areaDraft = useFieldDraft<{ base: AreaFields; values: AreaFormState }>(accountId, id, areaId, 'area');
    const observationDraft = useFieldDraft<ObservationDraft>(accountId, id, areaId, 'observation');
    const photoDraft = useFieldDraft<PhotoFormState>(accountId, id, areaId, 'photo-caption');
    const observationForm = observationDraft.value?.values ?? emptyObservationForm;
    const areaPhotoForm = photoDraft.value ?? emptyAreaPhotoForm;
    const savedObservation = observationDraft.value?.base;
    const observationDescriptionInvalid = reportTextState('observationDescription', observationForm.description, savedObservation?.description).invalid;
    const observationRecommendationInvalid = reportTextState('observationRecommendation', observationForm.recommendation, savedObservation?.recommendation).invalid;
    const photoCaptionInvalid = reportTextState('photoCaption', areaPhotoForm.caption).invalid;
    const editingObservationId = observationDraft.value?.targetId ?? null;
    const [isSaving, setIsSaving] = useState(false);
    const [isSavingObservation, setIsSavingObservation] = useState(false);
    const [localWriteError, setLocalWriteError] = useState<string | null>(null);
    const savingPhoto = useRef(false);
    const [isSavingPhoto, setIsSavingPhoto] = useState(false);
    const pendingPhoto = areaPhotoForm.file;
    const { url: previewUrl, loading: previewLoading } = useCapturePreview(pendingPhoto, photoDraft.status === 'saved');

    const {
        effectiveOnline: isOnline,
        pendingCount,
        isSyncing,
        lastSyncError,
        serverConfirmed,
        syncNow,
        refreshPendingCount,
    } = useOfflineSync(id, async () => {
        await loadExecution(true);
    });

    const loadExecution = useCallback(async (preferSnapshot = false, initial = false) => {
        if (!id) return;
        const slot = preferSnapshot ? localRefresh : activeLoad;
        slot.current?.abort();
        if (!preferSnapshot) localRefresh.current?.abort();
        const controller = new AbortController();
        slot.current = controller;
        if (initial) setIsLoading(true);
        setErrorMessage(null);

        try {
            await loadFieldExecution({
                accountId, inspectionId: id, subjectId: areaId, online: syncTransportAvailable(),
                localOnly: preferSnapshot, signal: controller.signal,
                onCacheError: () => setLocalWriteError('No se pudo actualizar la copia sin conexión. Revisa el espacio disponible.'),
                present: (data, pending, normalizedArea) => {
                    setQueueItems(pending);
                    setResolvedAreaId(normalizedArea);
                    setLoadedExecution({ scope, data: mergeExecutionWithQueue(data, pending) });
                    setIsLoading(false);
                },
            });
        } catch (error: unknown) {
            if (controller.signal.aborted) return;
            if (!preferSnapshot) localRefresh.current?.abort();
            const message = getApiErrorMessage(error, 'No se pudo cargar la ejecución de la inspección');
            setLoadedExecution(null);
            setErrorMessage(message);
            toast.error(message);
        } finally {
            if (!controller.signal.aborted) setIsLoading(false);
        }
    }, [accountId, areaId, id, scope]);

    useEffect(() => {
        void loadExecution(false, true);
        return cancelLoads;
    }, [loadExecution, cancelLoads]);
    const wasOnline = useRef(isOnline);
    useEffect(() => {
        if (isOnline && !wasOnline.current) void loadExecution();
        wasOnline.current = isOnline;
    }, [isOnline, loadExecution]);

    const selectedArea: InspectionArea | undefined = useMemo(() => {
        return execution?.areas.find((area) => area.id === (resolvedAreaId || areaId));
    }, [execution?.areas, areaId, resolvedAreaId]);
    const selectedAreaKey = selectedArea?.id;
    useEffect(() => {
        if (isLoading || !selectedAreaKey || !['#fotos-del-area', '#observaciones-del-area'].includes(hash)) return;
        const frame = requestAnimationFrame(() => {
            const section = document.getElementById(hash.slice(1));
            section?.scrollIntoView({ block: 'start' });
            section?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [hash, isLoading, selectedAreaKey]);

    const areaObservations: InspectionObservation[] = useMemo(() => {
        return execution?.observations.filter((obs) => obs.areaId === (resolvedAreaId || areaId)) || [];
    }, [execution?.observations, areaId, resolvedAreaId]);

    const areaPhotos = useMemo(() => {
        return execution?.photos.filter((photo) => photo.areaId === (resolvedAreaId || areaId)) || [];
    }, [execution?.photos, areaId, resolvedAreaId]);
    const canEditExecutionContent = areaDraft.ready && observationDraft.ready && photoDraft.ready
        && !hasPendingCompletion && canManageExecutionContent(execution?.inspection ?? null, user || null);
    const areaForm = areaDraft.value?.values ?? (selectedArea ? toAreaForm(selectedArea) : blankArea);
    const wall = Boolean(selectedArea && isWallArea(selectedArea.name));
    const historical = execution?.inspection?.status === 'finalizada' || execution?.inspection?.status === 'cancelada';
    const photoSource = useOfflinePhotoDisplay(accountId, id, areaPhotos, queueItems, isOnline);
    const draftStatus = [areaDraft.status, observationDraft.status, photoDraft.status];

    const areaCalculated = areaMeasurement(areaForm.lengthM ? Number(areaForm.lengthM) : null, areaForm.widthM ? Number(areaForm.widthM) : null);
    const measurement = calculateWallMeasurement(parseDepartmentInspectionNotes(execution?.inspection?.notes).metadata?.squareMeters,
        (execution?.areas ?? []).map(area => area.id === selectedArea?.id && !wall ? {
            ...area, name: areaForm.name || area.name, category: areaForm.category, calculatedAreaM2: areaCalculated,
        } : area));

    const handleAreaFormChange = <K extends keyof AreaFormState>(field: K, value: AreaFormState[K]) => {
        if (!selectedArea || !canEditExecutionContent) return;
        void areaDraft.setValue(previous => ({
            base: previous?.base ?? areaFields(selectedArea),
            values: { ...(previous?.values ?? toAreaForm(selectedArea)), [field]: value },
        }));
    };

    const saveArea = async () => {
        const draft = areaDraft.value;
        if (!id || !areaId || !draft || !canEditExecutionContent || isSaving) return;
        if (!wall && isWallArea(draft.values.name)) {
            toast.error('El nombre Muros y vanos está reservado para el cálculo automático.');
            return;
        }
        if (!wall && measurement.state === 'excess' && (draft.values.lengthM !== (draft.base.lengthM?.toString() ?? '')
            || draft.values.widthM !== (draft.base.widthM?.toString() ?? '') || draft.values.category !== draft.base.category)) {
            toast.error(wallMeasurementMessage(measurement));
            return;
        }
        const data = fieldsChanged(draft.base, {
            ...(wall ? {} : {
                name: draft.values.name.trim().toUpperCase(),
                lengthM: draft.values.lengthM ? Number(draft.values.lengthM) : null,
                widthM: draft.values.widthM ? Number(draft.values.widthM) : null,
            }),
            category: draft.values.category.trim(),
            ceilingHeightM: draft.values.ceilingHeightM ? Number(draft.values.ceilingHeightM) : null,
            notes: draft.values.notes.trim() || null, status: draft.values.status,
        });
        if (!draft.values.name.trim()) return;
        setIsSaving(true);
        try {
            if (!await areaDraft.flush()) throw new Error('El borrador no se pudo guardar en este equipo');
            if (data) {
                await addSyncQueueItem(accountId, { inspectionId: id, entityType: 'area', action: 'update', targetId: areaId, data });
            }
            await areaDraft.clearIfCurrent(draft);
            await loadExecution(true);
            if (data) toast.success('Cambio guardado en este teléfono. Pendiente de confirmar.');
        } catch (error) {
            toast.error(getApiErrorMessage(error, 'No se pudo guardar el área. Conserva el borrador e inténtalo de nuevo.'));
        } finally {
            setIsSaving(false);
        }
    };

    const handleSaveArea = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void saveArea();
    };

    const openObservation = (observation?: InspectionObservation) => {
        if (!canEditExecutionContent) return;
        if (observationDraft.value) {
            toast.error('Guarda o cancela la observación que tienes abierta primero.');
            return;
        }
        void observationDraft.setValue({
            targetId: observation?.id ?? null,
            clientId: createLocalId('local-observation'),
            base: observation ? observationFields(observation) : undefined,
            values: observation ? {
                title: observation.title, description: observation.description || '', severity: observation.severity,
                type: observation.type, recommendation: observation.recommendation || '',
                metricValue: observation.metricValue?.toString() || '', metricUnit: observation.metricUnit || '',
                status: observation.status,
            } : emptyObservationForm,
        });
    };

    const setObservationForm = (patch: (values: ObservationFormState) => ObservationFormState) => {
        void observationDraft.setValue(previous => previous ? { ...previous, values: patch(previous.values) } : null);
    };

    const setAreaPhotoForm = (patch: (values: PhotoFormState) => PhotoFormState) => {
        return photoDraft.setValue(previous => patch(previous ?? emptyAreaPhotoForm));
    };

    const prepareObservationPhoto = (observationId: string) => {
        if (savingPhoto.current) return;
        if ((areaPhotoForm.file || areaPhotoForm.caption.trim()) && areaPhotoForm.observationId !== observationId) {
            toast.error('Ya tienes una nota de foto sin guardar. Guarda esa foto antes de vincular otra.');
            return;
        }
        setAreaPhotoForm(form => ({ ...form, type: 'observacion', observationId }));
    };

    const handleObservationSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const draft = observationDraft.value;
        if (!id || !areaId || !draft || !canEditExecutionContent || isSavingObservation) return;
        if (observationDescriptionInvalid || observationRecommendationInvalid) return;
        const payload = {
            areaId: resolvedAreaId || areaId, title: draft.values.title.trim(), description: draft.values.description.trim(),
            severity: draft.values.severity, type: draft.values.type, recommendation: draft.values.recommendation.trim() || null,
            metricValue: draft.values.metricValue ? Number(draft.values.metricValue) : null,
            metricUnit: draft.values.metricUnit.trim() || null, status: draft.values.status,
        };
        if (payload.title.length < 2) {
            toast.error('Escribe un título de al menos dos caracteres.');
            return;
        }
        setIsSavingObservation(true);
        try {
            if (!await observationDraft.flush()) throw new Error('El borrador no se pudo guardar en este equipo');
            if (draft.targetId && draft.base) {
                // Moving between local and server IDs is not itself an edit to the area.
                const data = fieldsChanged(draft.base, { ...payload, areaId: undefined });
                if (data) await addSyncQueueItem(accountId, {
                    inspectionId: id, entityType: 'observation', action: 'update', targetId: draft.targetId, data,
                });
            } else {
                await addSyncQueueItem(accountId, {
                    id: 'observation:' + draft.clientId, inspectionId: id,
                    entityType: 'observation', action: 'create', clientId: draft.clientId, data: payload,
                });
            }
            await observationDraft.clearIfCurrent(draft);
            await loadExecution(true);
            toast.success('Observación guardada en este teléfono.');
        } catch (error) {
            toast.error(getApiErrorMessage(error, 'No se pudo guardar la observación. El borrador sigue en el equipo.'));
        } finally {
            setIsSavingObservation(false);
        }
    };

    const handleDeleteObservation = async (observationId: string) => {
        const observation = execution?.observations.find(item => item.id === observationId);
        if (!id || !observation || !window.confirm('¿Eliminar esta observación? Se comprobará que no haya cambiado en el servidor.')) return;

        try {
            await addSyncQueueItem(accountId, {
                inspectionId: id,
                entityType: 'observation',
                action: 'delete',
                targetId: observationId,
                expectedUpdatedAt: observation.id.startsWith('local-') ? undefined : observation.updatedAt,
            });

            await loadExecution(true);
            await refreshPendingCount();

            if (isOnline) {
                await syncNow();
            }
        } catch (error) {
            toast.error(getApiErrorMessage(error, 'Error al eliminar observación'));
        }
    };

    const handleDeletePhoto = async (photoId: string) => {
        const photo = execution?.photos.find(item => item.id === photoId);
        if (!id || !photo || !window.confirm('¿Eliminar esta foto? Se comprobará que no haya cambiado en el servidor.')) return;

        try {
            await addSyncQueueItem(accountId, { inspectionId: id, entityType: 'photo', action: 'delete', targetId: photoId,
                expectedUpdatedAt: photo.id.startsWith('local-') ? undefined : photo.updatedAt });
            await loadExecution(true);
            await refreshPendingCount();
            if (isOnline) void syncNow();
        } catch (error) {
            toast.error(getApiErrorMessage(error, 'Error al eliminar foto'));
        }
    };

    const handleSetMainPhoto = async (photoId: string, isMain: boolean) => {
        if (!id) return;

        try {
            const current = areaPhotos.find(photo => photo.id === photoId);
            if (!current) return;
            const data = fieldsChanged(photoFields(current), { isMain });
            if (!data) return;
            await addSyncQueueItem(accountId, { inspectionId: id, entityType: 'photo', action: 'update', targetId: photoId, data });
            await loadExecution(true);
            await refreshPendingCount();
            if (isOnline) void syncNow();
        } catch (error) {
            toast.error(getApiErrorMessage(error, 'Error al marcar foto principal'));
        }
    };

    const photoPicker = useInspectionPhotoPicker({
        accountId,
        scope: JSON.stringify([accountId, id, 'area', areaId]),
        canPick: Boolean(id && areaId && canEditExecutionContent && photoDraft.ready && !isSavingPhoto
            && photoDraft.status !== 'saving' && photoDraft.status !== 'error'
            && (areaPhotoForm.type !== 'observacion' || areaPhotoForm.observationId)),
        replacePrompt: pendingPhoto ? '¿Reemplazar la captura que todavía no adjuntaste?' : undefined,
        onPhoto: file => setAreaPhotoForm(form => ({ ...form, file, quarterTurns: 0 })),
    });

    const handleSaveAreaPhoto = async () => {
        const draft = photoDraft.value;
        if (!id || !areaId || !draft?.file || !canEditExecutionContent || savingPhoto.current) return;
        if (photoCaptionInvalid) return;
        if (draft.type === 'observacion' && !draft.observationId) {
            toast.error('Elige el hallazgo para conservar la prioridad de la foto.');
            return;
        }
        savingPhoto.current = true;
        setIsSavingPhoto(true);
        const context = {
            type: draft.type, areaId: resolvedAreaId || areaId,
            observationId: draft.type === 'observacion' ? draft.observationId : undefined,
            caption: draft.caption.trim() || undefined, isMain: draft.isMain || undefined,
        };
        try {
            if (!await photoDraft.flush()) {
                toast.error('No se pudo guardar el borrador. Reintenta o descarga el original.');
                return;
            }
            await saveFieldCapture(accountId, id, draft.file, context, () => {
                if (!activeLoad.current?.signal.aborted) void photoDraft.clearIfCurrent(draft);
                toast.success('Foto guardada en este teléfono.');
            }, draft.quarterTurns);
        } finally {
            savingPhoto.current = false;
            setIsSavingPhoto(false);
        }
    };

    const handleBack = async () => {
        if (savingPhoto.current || photoPicker.receiving) {
            toast.error('Espera a que termine de guardarse la foto.');
            return;
        }
        const [areaSaved, observationSaved, photoSaved] = await Promise.all([
            areaDraft.flush(), observationDraft.flush(), photoDraft.flush(),
        ]);
        if (!areaSaved || !observationSaved || !photoSaved) {
            toast.error('Todavía no se pudo guardar este borrador. No salgas hasta resolver el error de almacenamiento.');
            return;
        }
        navigate(`/inspections/${id}/execute`, { state: { selectedAreaId: areaId } });
    };

    if (isLoading) {
        return <Loader fullScreen />;
    }

    if (errorMessage || !selectedArea) {
        return (
            <div className="space-y-6">
                <div className="card text-center py-12">
                    <p className="text-red-600">{errorMessage || 'Área no encontrada'}</p>
                    <button
                        onClick={() => navigate(`/inspections/${id}/execute`, { state: { selectedAreaId: areaId } })}
                        className="btn btn-primary mt-4 flex items-center gap-2"
                    >
                        <CustomIcon name="arrow-left" size="xs" tone="white" />
                        Volver a áreas
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-5 sm:space-y-6">
            {/* Header with back button */}
            <div className="flex items-start gap-3 sm:items-center sm:gap-4">
                <button
                    onClick={handleBack}
                    aria-label="Volver a la inspección"
                    className="min-h-11 shrink-0 rounded-lg border border-gray-200 bg-white p-2 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 dark:border-gray-700 dark:hover:bg-gray-700"
                >
                    <CustomIcon name="arrow-left" size="sm" tone="mist" />
                </button>
                <div className="min-w-0">
                    <div className="flex items-start gap-3 sm:items-center">
                        <CustomIcon name={getAreaCategoryIcon(selectedArea.category, selectedArea.name)} size="sm" tone="cream" />
                        <h1 className="text-2xl font-bold leading-tight">{selectedArea.name}</h1>
                    </div>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-400 sm:text-base">{selectedArea.category}</p>
                </div>
            </div>

            <ConnectionStatus
                pendingCount={pendingCount}
                onSyncNow={syncNow}
                isSyncing={isSyncing}
            />
            {pendingCount > 0 ? <p role="status" className="text-sm">
                {pendingCount} {pendingCount === 1 ? 'cambio guardado' : 'cambios guardados'} en este teléfono. Pendiente de confirmación del servidor.
            </p> : serverConfirmed && <p role="status" className="text-sm">Cambios confirmados por el servidor.</p>}
            {(lastSyncError || localWriteError || draftStatus.includes('error')) && (
                <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                    {localWriteError || lastSyncError || 'No se pudo guardar el borrador en este teléfono. Revisa el espacio antes de salir.'}
                </p>
            )}
            {draftStatus.includes('error') && <button type="button" className="btn btn-secondary min-h-11"
                onClick={() => {
                    for (const draft of [areaDraft, observationDraft, photoDraft]) if (draft.status === 'error') void draft.retry();
                }}>Reintentar guardar borrador</button>}
            {draftStatus.includes('saving') ? <p role="status" className="text-sm">Guardando borrador en este teléfono…</p>
                : [areaDraft.value, observationDraft.value, photoDraft.value].some(Boolean) && !draftStatus.includes('error')
                ? <p role="status" className="text-sm">Borrador guardado en este teléfono.</p> : null}

            {queueItems.filter(item => item.syncStatus === 'failed').map(item => (
                <div key={item.id} className="rounded-lg border border-amber-300 p-3 text-sm dark:border-amber-700">
                    <p>{item.errorMessage || 'El cambio sigue pendiente en este teléfono.'}</p>
                    <PendingReportTextCorrection key={item.updatedAt} accountId={accountId} item={item} disabled={isSyncing}
                        onCorrected={() => {
                            void loadExecution(true);
                            void refreshPendingCount();
                            if (isOnline) void syncNow();
                        }} />
                    <OfflineConflictControl accountId={accountId} item={item} />
                    <div className="mt-2 flex flex-wrap gap-2">
                        {item.entityType === 'photo' && item.action === 'create' && item.file &&
                            <button type="button" className="btn btn-secondary" onClick={() => downloadPhotoCopy(item.file!, item.fileName || 'foto')}>Guardar una copia</button>}
                        {item.action === 'delete' && <button type="button" className="btn btn-secondary" onClick={async () => {
                            if (!window.confirm('¿Cancelar esta eliminación y conservar el registro?')) return;
                            try { await syncService.discardChange(accountId, item.id); }
                            catch { toast.error('No se pudo cancelar la eliminación local.'); }
                        }}>Cancelar eliminación</button>}
                    </div>
                </div>
            ))}

            {/* Area Details Form */}
            <form id="area-form" onSubmit={handleSaveArea} className="card">
                <h2 className="text-lg font-semibold mb-4">Medidas del área</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className="block text-sm font-medium mb-2">Nombre</label>
                        <input
                            type="text"
                            value={wall ? selectedArea.name : areaForm.name}
                            readOnly={wall}
                            onChange={(e) => handleAreaFormChange('name', e.target.value.toUpperCase())}
                            className="input uppercase"
                            required
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium mb-2">Categoría</label>
                        <select
                            value={areaForm.category}
                            onChange={(e) => handleAreaFormChange('category', e.target.value)}
                            className="input"
                        >
                            <option value="interior">Interior</option>
                            <option value="social">Social</option>
                            <option value="cocina">Cocina</option>
                            <option value="servicio">Servicio</option>
                            <option value="exterior">Exterior</option>
                            <option value="privado">Privado</option>
                            <option value="baño">Baño</option>
                            <option value="estructura/acabados">Estructura/Acabados</option>
                            <option value="metraje del inmueble">Incluido en el área declarada</option>
                            <option value="anexo">Anexo (fuera del área declarada)</option>
                        </select>
                    </div>
                    {!wall && <div>
                        <label className="block text-sm font-medium mb-2">Largo (m)</label>
                        <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={areaForm.lengthM}
                            onChange={(e) => handleAreaFormChange('lengthM', e.target.value)}
                            className="input"
                        />
                    </div>}
                    {!wall && <div>
                        <label className="block text-sm font-medium mb-2">Ancho (m)</label>
                        <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={areaForm.widthM}
                            onChange={(e) => handleAreaFormChange('widthM', e.target.value)}
                            className="input"
                        />
                    </div>}
                    <div>
                        <label className="block text-sm font-medium mb-2">Altura (m) - opcional</label>
                        <input
                            type="number"
                            step="0.01"
                            value={areaForm.ceilingHeightM}
                            onChange={(e) => handleAreaFormChange('ceilingHeightM', e.target.value)}
                            className="input"
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium mb-2">Área calculada</label>
                        <div className="input bg-gray-50 dark:bg-gray-800">
                            {wall ? historical
                                ? selectedArea.calculatedAreaM2 == null ? 'Sin medida registrada' : `${selectedArea.calculatedAreaM2} m²`
                                : wallMeasurementMessage(measurement)
                                : areaCalculated === null ? 'Sin medida' : `${areaCalculated.toFixed(2)} m²`}
                        </div>
                    </div>
                    <div>
                        <label className="block text-sm font-medium mb-2">Estado</label>
                        <select
                            value={areaForm.status}
                            onChange={(e) => handleAreaFormChange('status', e.target.value as ExecutionAreaStatus)}
                            className="input"
                        >
                            {areaStatusOptions.map(opt => (
                                <option key={opt} value={opt}>{opt}</option>
                            ))}
                        </select>
                    </div>
                </div>
                {!wall && !historical && <p role="status" className="mt-2 text-sm">Muros y vanos: {wallMeasurementMessage(measurement)}</p>}
                <div className="mt-4">
                    <label className="block text-sm font-medium mb-2">Notas</label>
                    <textarea
                        value={areaForm.notes}
                        onChange={(e) => handleAreaFormChange('notes', e.target.value)}
                        className="input min-h-[100px]"
                    />
                </div>
                {canEditExecutionContent && (
                    <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                        <button
                            type="submit"
                            disabled={isSaving || !areaDraft.value}
                            className="btn btn-primary flex items-center gap-2"
                        >
                            {isSaving ? <CustomIcon name="sync" size="xs" tone="white" spin /> : <CustomIcon name="save" size="xs" tone="white" />}
                            Guardar cambios
                        </button>
                    </div>
                )}
            </form>

            {/* Observations */}
            <div className="card">
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <h2 id="observaciones-del-area" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold">Observaciones técnicas</h2>
                    {canEditExecutionContent && (
                        <button
                            onClick={() => openObservation()}
                            className="btn btn-secondary w-full gap-2 sm:w-auto"
                        >
                            <CustomIcon name="plus" size="xs" tone="white" />
                            Agregar observación
                        </button>
                    )}
                </div>

                {observationDraft.value && (
                    <form onSubmit={handleObservationSubmit} className="mb-4 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">
                        <h3 className="font-semibold mb-3">{editingObservationId ? 'Editar' : 'Nueva'} observación</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-medium mb-2">Título</label>
                                <input
                                    type="text"
                                    value={observationForm.title}
                                    onChange={(e) => setObservationForm(prev => ({ ...prev, title: e.target.value }))}
                                    className="input"
                                    required
                                />
                            </div>
                            <fieldset className="min-w-0 md:col-span-2">
                                <legend className="mb-2 text-sm font-medium">Prioridad en el informe</legend>
                                <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
                                    {observationSeverityOptions.map(value => {
                                        const { label, hint, dot } = observationPriority[value];
                                        return (
                                            <label key={value} className="block cursor-pointer">
                                                <input className="peer sr-only" type="radio" name="observation-priority"
                                                    value={value} checked={observationForm.severity === value}
                                                    onChange={() => setObservationForm(prev => ({ ...prev, severity: value }))} />
                                                <span className="flex min-h-12 items-start gap-2 rounded-lg border border-gray-200 bg-white px-2 py-2 text-sm peer-checked:border-primary-600 peer-checked:bg-blue-50 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-600 dark:border-gray-700 dark:bg-gray-900 dark:peer-checked:bg-gray-800">
                                                    <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${dot}`} />
                                                    <span><strong className="block leading-tight">{label}</strong><span className="block text-xs leading-tight text-gray-500 dark:text-gray-400">{hint}</span></span>
                                                </span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </fieldset>
                            <div className="md:col-span-2">
                                <label htmlFor="area-observation-description" className="block text-sm font-medium mb-2">Descripción</label>
                                <AutoResizeTextarea id="area-observation-description" value={observationForm.description}
                                    reportTextKind="observationDescription"
                                    aria-describedby="area-observation-description-count" aria-invalid={observationDescriptionInvalid}
                                    onChange={(value) => setObservationForm(prev => ({ ...prev, description: value }))}
                                    minHeightClass="!min-h-[160px] sm:!min-h-[200px]" />
                                <ReportTextFeedback id="area-observation-description-count" kind="observationDescription"
                                    value={observationForm.description} saved={savedObservation?.description} />
                            </div>
                            <details className="md:col-span-2" open={observationRecommendationInvalid || undefined}>
                                <summary className="cursor-pointer text-sm font-semibold">Recomendación (opcional)</summary>
                                <label htmlFor="area-observation-recommendation" className="sr-only">Recomendación del hallazgo</label>
                                <textarea id="area-observation-recommendation" rows={3} value={observationForm.recommendation}
                                    className="input mt-2" aria-describedby="area-observation-recommendation-count"
                                    aria-invalid={observationRecommendationInvalid || undefined}
                                    onChange={(event) => {
                                        const recommendation = event.target.value;
                                        if (guardReportTextEdit('observationRecommendation', observationForm.recommendation, recommendation))
                                            setObservationForm(prev => ({ ...prev, recommendation }));
                                    }} />
                                <ReportTextFeedback id="area-observation-recommendation-count" kind="observationRecommendation"
                                    value={observationForm.recommendation} saved={savedObservation?.recommendation} />
                            </details>
                        </div>
                        {canEditExecutionContent && (
                            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                                <button type="submit" className="btn btn-primary" disabled={isSavingObservation || observationDescriptionInvalid || observationRecommendationInvalid}>
                                    {editingObservationId ? 'Actualizar' : 'Guardar'} observación
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { if (window.confirm('¿Descartar el borrador de esta observación?')) void observationDraft.setValue(null); }}
                                    className="btn btn-secondary"
                                >
                                    Cancelar
                                </button>
                            </div>
                        )}
                    </form>
                )}

                <div className="space-y-3">
                    {areaObservations.map((obs) => (
                        <div key={obs.id} className="p-3 border border-gray-200 dark:border-gray-700 rounded-lg">
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div>
                                    <h4 className="font-medium">{obs.title}</h4>
                                    <p className="text-sm text-gray-600 dark:text-gray-400">{obs.description}</p>
                                    <p className="mt-1 inline-flex items-center gap-2 text-xs text-gray-500">
                                        <CustomIcon name={observationSeverityIconMap[obs.severity] ?? 'warning'} size="xs" tone="mist" />
                                        {observationPriority[obs.severity]?.label ?? obs.severity} · {obs.type}
                                    </p>
                                </div>
                                {canEditExecutionContent && (
                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            onClick={() => openObservation(obs)}
                                            className="text-primary-600 hover:text-primary-700"
                                        >
                                            <span className="inline-flex items-center gap-2"><CustomIcon name="pencil" size="xs" tone="mist" />Editar</span>
                                        </button>
                                        <a href="#fotos-del-area"
                                            onClick={() => prepareObservationPhoto(obs.id)}
                                            className="inline-flex items-center gap-1 text-sm text-primary-600 hover:text-primary-700">
                                            <CustomIcon name="camera" size="xs" tone="mist" /> Agregar evidencia
                                        </a>
                                        <button
                                            onClick={() => handleDeleteObservation(obs.id)}
                                            className="text-red-600 hover:text-red-700"
                                        >
                                            <CustomIcon name="trash" size="xs" tone="rose" />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                    {areaObservations.length === 0 && (
                        <p className="text-gray-500 text-center py-4">No hay observaciones para esta área</p>
                    )}
                </div>
            </div>

            {/* Photos */}
            <div id="fotos-del-area" tabIndex={-1} className="card scroll-mt-24">
                <h2 className="text-lg font-semibold mb-4">Fotos del área</h2>
                <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
                    Marca una foto como principal para darle una página propia. Vincula las fotos de hallazgos a su observación para incluir su prioridad y descripción en el PDF.
                </p>
                <fieldset disabled={isSavingPhoto || photoPicker.receiving} className="mb-6 min-w-0 space-y-4">
                    {pendingPhoto && (
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-gray-700 dark:bg-gray-900">
                            <div className="grid aspect-[4/3] max-h-72 place-items-center overflow-hidden bg-slate-900">
                                {previewUrl ? <img src={previewUrl} alt="Vista previa de la evidencia" decoding="async"
                                    className={`max-h-full max-w-full object-contain ${(areaPhotoForm.quarterTurns ?? 0) % 2 ? 'scale-75' : ''}`}
                                    style={{ transform: `rotate(${(areaPhotoForm.quarterTurns ?? 0) * 90}deg)` }} />
                                    : <p role="status" className="px-4 text-center text-sm text-slate-200">
                                        {previewLoading ? 'Cargando foto…' : 'Este equipo no pudo mostrar la foto. El archivo se conserva en el borrador.'}
                                    </p>}
                            </div>
                            {canEditExecutionContent && (
                                <div className="flex flex-wrap gap-2 p-3">
                                    <button type="button" className="btn btn-secondary min-h-11"
                                        onClick={() => setAreaPhotoForm(form => ({ ...form, quarterTurns: ((form.quarterTurns ?? 0) + 1) % 4 }))}>
                                        Girar 90°
                                    </button>
                                    <button type="button" className={`btn min-h-11 ${areaPhotoForm.isMain ? 'btn-primary' : 'btn-secondary'}`}
                                        aria-pressed={Boolean(areaPhotoForm.isMain)}
                                        onClick={() => setAreaPhotoForm(form => ({ ...form, isMain: !form.isMain }))}>
                                        {areaPhotoForm.isMain ? '★ Foto principal' : '☆ Principal'}
                                    </button>
                                    <button type="button" className="btn btn-secondary min-h-11"
                                        onClick={() => setAreaPhotoForm(form => ({ ...form, file: null, isMain: false, quarterTurns: 0 }))}>
                                        Quitar del borrador
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm font-medium mb-2">Tipo de foto</label>
                            <select
                                value={areaPhotoForm.type}
                                onChange={(e) => setAreaPhotoForm(prev => ({ ...prev, type: e.target.value as ExecutionPhotoType, observationId: '' }))}
                                className="input"
                            >
                                {areaPhotoTypeOptions.map(opt => (
                                    <option key={opt} value={opt}>{opt === 'area' ? 'Informativa del área' : 'Evidencia de un hallazgo'}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="area-photo-caption" className="block text-sm font-medium mb-2">Descripción (opcional)</label>
                            <textarea
                                id="area-photo-caption"
                                rows={2}
                                value={areaPhotoForm.caption}
                                aria-describedby="area-photo-caption-count" aria-invalid={photoCaptionInvalid || undefined}
                                onChange={(e) => {
                                    const caption = e.target.value;
                                    if (guardReportTextEdit('photoCaption', areaPhotoForm.caption, caption)) setAreaPhotoForm(prev => ({ ...prev, caption }));
                                }}
                                className="input"
                                placeholder="Referencia o nota de la foto..."
                            />
                            <ReportTextFeedback id="area-photo-caption-count" kind="photoCaption" value={areaPhotoForm.caption} />
                        </div>
                    </div>

                    {areaPhotoForm.type === 'observacion' && (
                        <label className="block text-sm font-medium">
                            Observación asociada
                            <select className="input mt-1" value={areaPhotoForm.observationId}
                                onChange={(event) => setAreaPhotoForm((form) => ({ ...form, observationId: event.target.value }))}>
                                <option value="">Selecciona una observación</option>
                                {areaObservations.map((item) => <option key={item.id} value={item.id}>
                                    {observationPriority[item.severity]?.label ?? item.severity} · {item.title}
                                </option>)}
                            </select>
                        </label>
                    )}

                    {canEditExecutionContent && (
                        <div>
                            <input {...photoPicker.galleryInput} className="hidden" />

                            {/* Action buttons */}
                            <div className="flex flex-col gap-2 sm:flex-row">
                                <button
                                    type="button"
                                    onClick={photoPicker.openGallery}
                                    disabled={photoPicker.disabled}
                                    className="btn btn-secondary flex-1 inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold"
                                >
                                    <CustomIcon name="image" size="xs" tone="mist" />
                                    Galería
                                </button>
                                <PhoneCameraControl picker={photoPicker}
                                    className="btn btn-primary flex-1 inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold"
                                >
                                    <CustomIcon name="camera" size="xs" tone="white" />
                                    Cámara del teléfono
                                </PhoneCameraControl>
                            </div>
                            {photoPicker.notice && <p role="status" className="mt-2 text-sm text-amber-800 dark:text-amber-200">{photoPicker.notice}</p>}
                        </div>
                    )}
                    {canEditExecutionContent && (pendingPhoto || areaPhotoForm.caption.trim()) && (
                        <div className="space-y-2">
                            <p role="status" className="text-sm text-gray-600 dark:text-gray-300">
                                {isSavingPhoto || photoPicker.receiving ? 'Guardando en este equipo…' : pendingPhoto
                                    ? 'Captura en borrador. Pulsa «Guardar foto» para adjuntarla a esta área.'
                                    : 'La descripción no tiene una foto. Elige una o quita la descripción.'}
                            </p>
                            {pendingPhoto
                                ? <button type="button" className="btn btn-primary min-h-11 w-full" disabled={photoCaptionInvalid || photoPicker.receiving || isSavingPhoto || photoDraft.status !== 'saved'} onClick={() => void handleSaveAreaPhoto()}>
                                    {isSavingPhoto ? 'Guardando foto…' : 'Guardar foto'}
                                </button>
                                : <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                                    if (window.confirm('¿Quitar la descripción que no tiene foto?')) setAreaPhotoForm(form => ({ ...form, caption: '' }));
                                }}>Quitar descripción</button>}
                        </div>
                    )}
                </fieldset>

                <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3">
                    {areaPhotos.map((photo) => {
                        const observation = areaObservations.find(item => item.id === photo.observationId);
                        return (
                        <div key={photo.id} className="relative">
                            <img
                                src={photoSource(photo)}
                                alt={photoSource(photo) ? photo.caption || 'Foto' : 'Foto pendiente de descargar para consultar sin señal'}
                                loading="lazy"
                                className="aspect-[4/3] w-full rounded-lg object-cover min-[420px]:h-36"
                            />
                            {photo.isMain && (
                                <span className="absolute left-1.5 top-1.5 z-10 rounded-full bg-amber-400 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-950 shadow">
                                    Principal
                                </span>
                            )}
                            {canEditExecutionContent && (
                                <div className="absolute right-1.5 top-1.5 z-10 flex gap-1.5">
                                    {!photo.isMain && (
                                        <button
                                            type="button"
                                            onClick={() => handleSetMainPhoto(photo.id, true)}
                                            className="flex min-h-11 items-center justify-center gap-1 rounded-full bg-white px-2 text-[11px] font-semibold text-amber-900 shadow focus-visible:ring-2 focus-visible:ring-amber-500"
                                            title="Marcar como foto principal"
                                        >
                                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                                            </svg>
                                            Principal
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => handleDeletePhoto(photo.id)}
                                        className="flex size-11 items-center justify-center rounded-full bg-red-600 text-white shadow focus-visible:ring-2 focus-visible:ring-red-400"
                                        title="Eliminar foto"
                                    >
                                        <CustomIcon name="trash" size="xs" tone="white" />
                                    </button>
                                </div>
                            )}
                            {photo.caption && (
                                <p className="text-xs mt-1 text-gray-600 dark:text-gray-400">{photo.caption}</p>
                            )}
                            {observation && (
                                <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                                    <strong>{observationPriority[observation.severity]?.label ?? observation.severity}</strong>
                                    {' · '}{observation.description || observation.title}
                                </p>
                            )}
                            {photo.id.startsWith('local-') && (
                                <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Guardada en este equipo · pendiente de sincronizar</p>
                            )}
                        </div>
                        );
                    })}
                </div>
            </div>

            {/* Back button */}
            <div className="flex justify-start">
                <button
                    onClick={handleBack}
                    className="btn btn-secondary w-full gap-2 sm:w-auto"
                >
                    <CustomIcon name="arrow-left" size="xs" tone="mist" />
                    Volver a áreas
                </button>
            </div>
        </div>
    );
};

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '../api/axios';
import { Loader } from '../components/Loader';
import { type CustomIconName } from '../components/CustomIcon';
import ConnectionStatus from '../components/ConnectionStatus';
import OfflineConflictControl from '../components/OfflineConflictControl';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { useOfflinePhotoDisplay } from '../hooks/useOfflinePhotoDisplay';
import { fieldsChanged, photoFields } from '../utils/offlineEdits';
import { getManualOnline } from '../hooks/useOnlineStatus';
import inspectionService from '../services/inspection.service';
import { loadFieldExecution } from '../services/fieldExecution.service';
import { saveFieldCapture } from '../services/fieldCapture.service';
import { downloadPhotoCopy } from '../utils/unsavedPhotos';
import syncService from '../services/sync.service';
import { useAuthStore } from '../store/authStore';
import { useConfirmDialog } from '../components/common/useConfirmDialog';
import type {
    CreateInspectionAreaDto,
    InspectionArea,
    InspectionExecutionData,
    UpdateInspectionAreaDto,
    UpdateInspectionExecutionSummaryDto,
} from '../types';
import {
    canApproveInspectionReport,
    canManageExecutionContent,
    canSendExecutionToReview,
} from '../utils/inspectionPermissions';
import { parseDepartmentInspectionNotes } from '../utils/inspectionMetadata';
import {
    addSyncQueueItem,
    createLocalId,
    getExecutionDraft,
    getOfflinePhotoPreviews,
    prepareOfflinePhotos,
    saveExecutionDraft,
    clearExecutionDraft,
    mergeExecutionWithQueue,
    isCompletionItem,
    type OfflineSyncItem,
} from '../utils/offlineDb';
import {
    defaultAreaDefinitions,
} from './execution/executionConstants';
import {
    type AreaFormState,
    type SummaryFormState,
    emptySummaryForm,
} from './execution/executionTypes';
import { ModuleGrid } from './execution/ModuleGrid';
import { ModuleEdificio } from './execution/ModuleEdificio';
import { ModuleFotoPlano } from './execution/ModuleFotoPlano';
import { ModuleAreas } from './execution/ModuleAreas';
import { ModuleObsMetrica } from './execution/ModuleObsMetrica';
import { ModuleObservaciones } from './execution/ModuleObservaciones';
import { ModuleConsideraciones } from './execution/ModuleConsideraciones';

export const InspectionExecution = () => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const { user } = useAuthStore();
    const accountId = user?.id || '';
    const { confirm, ConfirmDialog } = useConfirmDialog();
    const [loadedExecution, setLoadedExecution] = useState<{ scope: string; data: InspectionExecutionData } | null>(null);
    const activeLoad = useRef<AbortController | null>(null);
    const localRefresh = useRef<AbortController | null>(null);
    const cancelLoads = useCallback(() => {
        activeLoad.current?.abort();
        localRefresh.current?.abort();
    }, []);
    const [isLoading, setIsLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [summaryDraft, setSummaryDraft] = useState<SummaryFormState | null>(null);
    const [metricDraft, setMetricDraft] = useState<string | null>(null);
    const [draftExpected, setDraftExpected] = useState<UpdateInspectionExecutionSummaryDto['expected']>();
    const draftScope = `${accountId}:${id || ''}`;
    const execution = loadedExecution?.scope === draftScope ? loadedExecution.data : null;
    const [restoredDraftScope, setRestoredDraftScope] = useState('');
    const draftWrite = useRef(Promise.resolve());
    const submitting = useRef(false);
    const [queueItems, setQueueItems] = useState<OfflineSyncItem[]>([]);
    const [previewRevision, setPreviewRevision] = useState(0);
    const preparingPhotos = useRef<AbortController | null>(null);

    const loadExecution = useCallback(async (isInitialLoad = false, preferSnapshot = false) => {
        if (!id) {
            navigate('/inspections', { replace: true });
            return;
        }

        const slot = preferSnapshot ? localRefresh : activeLoad;
        slot.current?.abort();
        if (!preferSnapshot) localRefresh.current?.abort();
        const controller = new AbortController();
        slot.current = controller;
        if (isInitialLoad) {
            setIsLoading(true);
        }
        setErrorMessage(null);

        try {
            await loadFieldExecution({
                accountId, inspectionId: id, online: navigator.onLine && getManualOnline(),
                localOnly: preferSnapshot, signal: controller.signal,
                present: (data, pending) => {
                    setQueueItems(pending);
                    setLoadedExecution({ scope: draftScope, data: mergeExecutionWithQueue(data, pending) });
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
    }, [accountId, draftScope, id, navigate]);

    const {
        effectiveOnline: isOnline,
        pendingCount,
        isSyncing,
        serverConfirmed,
        syncNow,
        refreshPendingCount,
    } = useOfflineSync(id, async () => {
        await loadExecution(false, true);
    });

    useEffect(() => {
        void loadExecution(true);
        return cancelLoads;
    }, [loadExecution, cancelLoads]);

    useEffect(() => {
        if (!id || !accountId) return;
        let active = true;
        void draftWrite.current.then(() => getExecutionDraft(accountId, id)).catch(() => undefined).then(draft => {
            if (!active) return;
            const form = draft?.summaryForm;
            const status = form?.reportStatus;
            setSummaryDraft(typeof form?.generalConclusion === 'string' && typeof form.finalRecommendations === 'string'
                && (status === 'borrador' || status === 'listo_para_revision' || status === 'aprobado')
                ? { generalConclusion: form.generalConclusion, finalRecommendations: form.finalRecommendations, reportStatus: status }
                : null);
            setMetricDraft(typeof draft?.metricNotes === 'string' ? draft.metricNotes : null);
            setDraftExpected(draft?.expected);
            setRestoredDraftScope(draftScope);
        });
        return () => { active = false; };
    }, [accountId, draftScope, id]);

    useEffect(() => {
        if (!id || !accountId || draftScope !== restoredDraftScope) return;
        draftWrite.current = draftWrite.current.then(() => summaryDraft || metricDraft !== null
            ? saveExecutionDraft(accountId, {
                inspectionId: id, summaryForm: summaryDraft ? { ...summaryDraft } : undefined,
                metricNotes: metricDraft, expected: draftExpected, updatedAt: new Date().toISOString(),
            })
            : clearExecutionDraft(accountId, id))
            .catch(() => { toast.error('No se pudo guardar el borrador local. Guarda los cambios antes de salir.', { id: 'draft-storage' }); });
    }, [accountId, draftExpected, draftScope, id, metricDraft, restoredDraftScope, summaryDraft]);

    const prevIsOnlineRef = useRef(isOnline);
    useEffect(() => {
        if (isOnline && !prevIsOnlineRef.current) {
            loadExecution();
        }
        prevIsOnlineRef.current = isOnline;
    }, [isOnline, loadExecution]);

    const areas = useMemo(() => Array.isArray(execution?.areas) ? execution.areas : [], [execution?.areas]);
    const observations = useMemo(() => Array.isArray(execution?.observations) ? execution.observations : [], [execution?.observations]);
    const sourcePhotos = useMemo(() => Array.isArray(execution?.photos) ? execution.photos : [], [execution?.photos]);
    useEffect(() => () => { preparingPhotos.current?.abort(); }, [draftScope]);
    const photoSource = useOfflinePhotoDisplay(accountId, id, sourcePhotos, queueItems, isOnline, previewRevision);
    const photos = sourcePhotos.map(photo => ({ ...photo, url: photoSource(photo) || '' }));
    const summary = execution?.summary ?? null;
    const inspection = execution?.inspection || null;
    const canApproveReport = canApproveInspectionReport(user || null);
    const pendingCompletion = queueItems.find(isCompletionItem);
    const canEditExecutionContent = draftScope === restoredDraftScope && !pendingCompletion && canManageExecutionContent(inspection, user || null);
    const canCompleteExecution = canSendExecutionToReview(inspection, user || null);

    const summaryForm = summaryDraft ?? (summary ? {
        generalConclusion: summary.generalConclusion || '',
        finalRecommendations: summary.finalRecommendations || '',
        reportStatus: summary.reportStatus,
    } : emptySummaryForm);
    const getEntitySyncState = useCallback((entityType: OfflineSyncItem['entityType'], entityId: string) => {
        const related = queueItems.find((item) => item.entityType === entityType && (
            ('clientId' in item && item.clientId === entityId)
            || ('targetId' in item && item.targetId === entityId)
        ));

        return related?.syncStatus || 'synced';
    }, [queueItems]);

    const withBusyAction = async (action: string, callback: () => Promise<void>) => {
        if (submitting.current) return false;
        submitting.current = true;
        setBusyAction(action);
        try {
            await callback();
            return true;
        } catch (error) {
            toast.error(getApiErrorMessage(error, 'No se pudo guardar el cambio'));
            return false;
        } finally {
            submitting.current = false;
            setBusyAction(null);
        }
    };

    const queueMutation = async (item: Parameters<typeof addSyncQueueItem>[1]) => {
        await addSyncQueueItem(accountId, item);
        await loadExecution(false, true);
        await refreshPendingCount();
    };

    const handleCreateDefaultAreas = async () => {
        if (!id) return;

        await withBusyAction('default-areas', async () => {
            if (!isOnline) {
                const existingNames = new Set(areas.map((area) => String(area.name || '').trim().toUpperCase()));
                const missingAreas = defaultAreaDefinitions.filter((definition) => !existingNames.has(String(definition.name || '').trim().toUpperCase()));

                for (const definition of missingAreas) {
                    await addSyncQueueItem(accountId, {
                        inspectionId: id,
                        entityType: 'area',
                        action: 'create',
                        clientId: createLocalId('local-area'),
                        data: {
                            name: definition.name,
                            syncKey: `default:${definition.name.trim().toUpperCase()}`,
                            category: definition.category,
                            status: 'pendiente',
                        },
                    })
                }

                await refreshPendingCount();
                await loadExecution(false, true);
                return;
            }

            await inspectionService.createDefaultAreas(id);
            await loadExecution();
        });
    };

    const handleCreateArea = async (form: AreaFormState, clientId: string) => {
        if (!id) return false;

        return withBusyAction('create-area', async () => {
            const payload: CreateInspectionAreaDto = {
                name: form.name.trim().toUpperCase(),
                category: form.category.trim() || 'interior',
                lengthM: form.lengthM ? Number(form.lengthM) : null,
                widthM: form.widthM ? Number(form.widthM) : null,
                ceilingHeightM: form.ceilingHeightM ? Number(form.ceilingHeightM) : null,
                status: form.status,
                notes: form.notes.trim() || undefined,
            };

            await queueMutation({
                inspectionId: id,
                entityType: 'area',
                action: 'create',
                id: 'area:' + clientId,
                clientId,
                data: payload,
            });
        });
    };

    const handleUpdateArea = async (areaId: string, form: AreaFormState, base: NonNullable<UpdateInspectionAreaDto['expected']>, initialM2: string) => {
        if (!id) return false;
        return withBusyAction(`update-area-${areaId}`, async () => {
            const data = fieldsChanged(base, {
                name: form.name.trim().toUpperCase(), category: form.category.trim() || 'interior',
                ...(form.lengthM !== initialM2 ? { lengthM: form.lengthM ? Number(form.lengthM) : null, widthM: form.lengthM ? 1 : null } : {}),
                status: form.status, notes: form.notes.trim() || null,
            });
            if (data) await queueMutation({ inspectionId: id, entityType: 'area', action: 'update', targetId: areaId, data });
        });
    };

    const handleDeleteArea = async (area: InspectionArea) => {
        if (!id) return;
        if (!await confirmDelete('el área')) return;

        await withBusyAction(`delete-area-${area.id}`, async () => {
            await queueMutation({
                inspectionId: id,
                entityType: 'area',
                action: 'delete',
                targetId: area.id,
                expectedUpdatedAt: area.id.startsWith('local-') ? undefined : area.updatedAt,
            });
        });
    };

    const handleDeleteObservation = async (observationId: string) => {
        const observation = observations.find(item => item.id === observationId);
        if (!id || !observation || !await confirmDelete('la observación')) return;

        await withBusyAction(`delete-observation-${observationId}`, async () => {
            await queueMutation({
                inspectionId: id,
                entityType: 'observation',
                action: 'delete',
                targetId: observationId,
                expectedUpdatedAt: observation.id.startsWith('local-') ? undefined : observation.updatedAt,
            });
        });
    };

    const handleSaveMetric = async () => {
        if (!id || metricDraft === null) return;
        await withBusyAction('save-metric', async () => {
            await queueMutation({
                inspectionId: id,
                entityType: 'summary',
                action: 'upsert',
                data: { metricNotes: metricDraft.trim() || null, expected: { metricNotes: draftExpected?.metricNotes === undefined ? (summary?.metricNotes ?? null) : draftExpected.metricNotes } },
            });
            setMetricDraft((current) => current === metricDraft ? null : current);
        });
    };

    const handleSaveSummary = async (event?: FormEvent<HTMLFormElement>) => {
        event?.preventDefault();
        if (!id) return;

        await withBusyAction('save-summary', async () => {
            await queueMutation({
                inspectionId: id,
                entityType: 'summary',
                action: 'upsert',
                data: {
                    generalConclusion: summaryForm.generalConclusion.trim() || null,
                    finalRecommendations: summaryForm.finalRecommendations.trim() || null,
                    reportStatus: summaryForm.reportStatus,
                    expected: draftExpected ?? (summary ? {
                        generalConclusion: summary.generalConclusion ?? null,
                        finalRecommendations: summary.finalRecommendations ?? null,
                        reportStatus: summary.reportStatus,
                    } : undefined),
                },
            });
            setSummaryDraft((current) => current === summaryDraft ? null : current);
        });
    };

    const handleUploadPhoto = async (
        type: 'edificio' | 'plano' | 'area',
        caption: string,
        file: File | null,
        areaId?: string
    ) => {
        if (!id) return false;

        if (!file) {
            toast.error('Debes seleccionar una imagen');
            return false;
        }

        if (type === 'area' && !areaId) {
            toast.error('Selecciona el área a la que pertenece la foto');
            return false;
        }

        return saveFieldCapture(accountId, id, file, { type, areaId, caption: caption.trim() || undefined }, () => {
            toast.success('Foto guardada en este equipo.');
        });
    };

    const handleCompleteInspection = async () => {
        if (!id) return;

        const hasEdificio = photos.some((p) => p.type === 'edificio');
        const hasPlano = photos.some((p) => p.type === 'plano');
        if (!hasEdificio || !hasPlano) {
            const faltantes = [];
            if (!hasEdificio) faltantes.push('foto del edificio');
            if (!hasPlano) faltantes.push('plano del departamento');
            toast.error(`Debes subir: ${faltantes.join(' y ')}`);
            return;
        }

        const confirmed = await confirm({
            title: 'Finalizar Inspección',
            message: '¿Deseas finalizar esta inspección y enviarla a revisión?',
            confirmText: 'Sí, finalizar',
            cancelText: 'Cancelar',
            variant: 'info'
        });
        if (!confirmed) return;

        await withBusyAction('complete-inspection', async () => {
            const reportStatus = canApproveReport && summaryForm.reportStatus === 'aprobado'
                ? 'aprobado'
                : 'listo_para_revision';
            await queueMutation({
                inspectionId: id,
                entityType: 'completion',
                action: 'upsert',
                data: {
                    completionId: crypto.randomUUID(),
                    reportStatus,
                    expected: draftExpected,
                    ...(summaryDraft ? {
                        generalConclusion: summaryForm.generalConclusion.trim() || null,
                        finalRecommendations: summaryForm.finalRecommendations.trim() || null,
                    } : {}),
                    ...(metricDraft !== null ? { metricNotes: metricDraft.trim() || null } : {}),
                },
            });
            toast.success('Solicitud guardada. Se enviará cuando el servidor confirme todos los cambios.');
        });
    };

    const confirmDelete = (subject: string) => confirm({
        title: `¿Eliminar ${subject}?`,
        message: 'El servidor comprobará que el registro no haya cambiado antes de borrarlo.',
        confirmText: 'Eliminar', cancelText: 'Cancelar', variant: 'danger',
    });

    const handleDeletePhoto = async (photoId: string) => {
        const photo = sourcePhotos.find(item => item.id === photoId);
        if (!id || !photo || !await confirmDelete('la foto')) return;
        await withBusyAction('delete-photo', () => queueMutation({
            inspectionId: id, entityType: 'photo', action: 'delete', targetId: photoId,
            expectedUpdatedAt: photo.id.startsWith('local-') ? undefined : photo.updatedAt,
        }));
    };

    const handleSetMainPhoto = async (photoId: string, isMain: boolean) => {
        const photo = sourcePhotos.find(item => item.id === photoId);
        if (!id || !photo) return;
        const data = fieldsChanged(photoFields(photo), { isMain });
        if (!data) return;
        await withBusyAction('main-photo', () => queueMutation({
            inspectionId: id, entityType: 'photo', action: 'update', targetId: photoId, data,
        }));
    };

    const handleDiscardChange = async (item: OfflineSyncItem) => {
        const completion = isCompletionItem(item);
        const confirmed = await confirm({
            title: completion ? 'Cancelar envío pendiente' : 'Descartar cambio local',
            message: completion
                ? 'La evidencia guardada se conserva. Podrás volver a enviar la inspección.'
                : 'Se quitará este cambio de la cola. Los cambios ya recibidos por el servidor se conservan.',
            confirmText: completion ? 'Cancelar envío' : 'Descartar cambio',
            cancelText: 'Volver',
            variant: 'info',
        });
        if (!confirmed) return;
        await withBusyAction('discard-change', async () => {
            await syncService.discardChange(accountId, item.id);
            await refreshPendingCount();
            await loadExecution();
        });
    };

    if (isLoading) {
        return <Loader fullScreen />;
    }

    if (errorMessage) {
        return (
            <div className="mx-auto max-w-3xl pb-10 pt-6">
                <div className="card space-y-4 text-center">
                    <div className="flex justify-center">
                        <span className="text-4xl">⚠️</span>
                    </div>
                    <div>
                        <h1 className="text-xl font-bold">No se pudo cargar la ejecución</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">{errorMessage}</p>
                    </div>
                    <div className="flex flex-col justify-center gap-3 sm:flex-row">
                        <button type="button" className="btn btn-secondary" onClick={() => navigate('/inspections')}>
                            Volver a inspecciones
                        </button>
                        <button type="button" className="btn btn-primary" onClick={() => loadExecution()}>
                            Reintentar
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    if (!inspection) {
        return (
            <div className="mx-auto max-w-3xl pb-10 pt-6">
                <div className="card space-y-4 text-center">
                    <div className="flex justify-center">
                        <span className="text-4xl">🏠</span>
                    </div>
                    <div>
                        <h1 className="text-xl font-bold">Inspección no disponible</h1>
                        <p className="mt-2 text-gray-600 dark:text-gray-400">
                            No se encontraron datos suficientes para mostrar esta ejecución.
                        </p>
                    </div>
                    <button type="button" className="btn btn-primary" onClick={() => navigate('/inspections')}>
                        Volver a inspecciones
                    </button>
                </div>
            </div>
        );
    }

    const moduleDefinitions: { id: string; title: string; icon: CustomIconName; count: number }[] = [
        { id: 'edificio', title: 'Edificio', icon: 'buildings', count: photos.filter((p) => p.type === 'edificio').length },
        { id: 'plano', title: 'Foto Plano', icon: 'ruler', count: photos.filter((p) => p.type === 'plano').length },
        { id: 'areas', title: 'Áreas', icon: 'rooms', count: areas.length },
        { id: 'obs_metrica', title: 'Obs. Métrica', icon: 'note-pencil', count: (metricDraft ?? summary?.metricNotes) ? 1 : 0 },
        { id: 'observaciones', title: 'Observaciones', icon: 'rooms', count: observations.filter((o) => o.areaId !== 'metrico' && o.areaId !== 'consideraciones').length },
        { id: 'consideraciones', title: 'Consideraciones', icon: 'note-pencil', count: 0 },
    ];

    return (
        <div className="flex min-h-[calc(100vh-8rem)] flex-col pb-24 lg:pb-10">
            <ConfirmDialog />
            {sourcePhotos.length > 0 && (
                <div className="mb-3 flex items-center justify-between gap-2 text-sm">
                    {isOnline ? (
                        <button type="button" className="btn btn-secondary" disabled={Boolean(busyAction)} onClick={() => {
                            void withBusyAction('offline-photos', async () => {
                                const controller = new AbortController();
                                preparingPhotos.current = controller;
                                try {
                                    await prepareOfflinePhotos(accountId, sourcePhotos, controller.signal);
                                    if (controller.signal.aborted) return;
                                    const saved = await getOfflinePhotoPreviews(accountId, sourcePhotos);
                                    setPreviewRevision(rev => rev + 1);
                                    toast.success(`${saved.size} de ${sourcePhotos.length} fotos guardadas para consulta sin conexión`);
                                } finally {
                                    if (preparingPhotos.current === controller) preparingPhotos.current = null;
                                }
                            });
                        }}>{busyAction === 'offline-photos' ? 'Guardando fotos…' : 'Guardar fotos para usar sin conexión'}</button>
                    ) : (
                        <p role="status">Algunas fotos pueden requerir conexión si no se guardaron antes en este equipo.</p>
                    )}
                </div>
            )}
            {(pendingCompletion || queueItems.some((item) => item.syncStatus === 'failed')) && (
                <div className="card mb-3 space-y-2 px-4 py-3 text-sm" role="status">
                    {pendingCompletion && (
                        <div className="flex items-center justify-between gap-3">
                            <span>Envío guardado en este equipo. Se confirmará al sincronizar toda la evidencia.</span>
                            <button type="button" className="btn btn-secondary" disabled={isSyncing}
                                onClick={() => handleDiscardChange(pendingCompletion)}>Cancelar envío</button>
                        </div>
                    )}
                    {queueItems.filter((item) => item.syncStatus === 'failed').map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-3">
                            <span className="text-red-700 dark:text-red-300">{item.errorMessage || 'Cambio pendiente de reintento'}</span>
                            {!isCompletionItem(item) && (
                                <div className="flex flex-wrap gap-2">
                                    <OfflineConflictControl accountId={accountId} item={item} />
                                    {item.entityType === 'photo' && item.action === 'create' && item.file &&
                                        <button type="button" className="btn btn-secondary" onClick={() => downloadPhotoCopy(item.file!, item.fileName || 'foto')}>Guardar una copia</button>}
                                    <button type="button" className="btn btn-secondary" disabled={isSyncing}
                                    onClick={() => handleDiscardChange(item)}>Descartar cambio</button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
            {/* 6 Modules Grid */}
            <div className="mt-4 flex-1">
                <ModuleGrid modules={moduleDefinitions}>
                    <ModuleEdificio
                        accountId={accountId} inspectionId={id}
                        photos={photos}
                        busyAction={busyAction}
                        canEdit={canEditExecutionContent}
                        getEntitySyncState={getEntitySyncState}
                        onUploadPhoto={handleUploadPhoto}
                        onDeletePhoto={handleDeletePhoto}
                    />
                    <ModuleFotoPlano
                        accountId={accountId} inspectionId={id}
                        photos={photos}
                        busyAction={busyAction}
                        canEdit={canEditExecutionContent}
                        getEntitySyncState={getEntitySyncState}
                        onUploadPhoto={handleUploadPhoto}
                        onDeletePhoto={handleDeletePhoto}
                    />
                    <ModuleAreas
                        accountId={accountId} inspectionId={id}
                        areas={areas}
                        totalSquareMeters={(() => {
                            if (!inspection?.notes) return null;
                            const { metadata } = parseDepartmentInspectionNotes(inspection.notes);
                            return metadata?.squareMeters ? Number(metadata.squareMeters) : null;
                        })()}
                        busyAction={busyAction}
                        canEdit={canEditExecutionContent}
                        getEntitySyncState={getEntitySyncState}
                        onCreateDefaultAreas={handleCreateDefaultAreas}
                        onCreateArea={handleCreateArea}
                        onUpdateArea={handleUpdateArea}
                        onDeleteArea={handleDeleteArea}
                    />
                    <ModuleObsMetrica
                        areas={areas}
                        metricNotes={metricDraft ?? summary?.metricNotes ?? ''}
                        hasUnsavedChanges={metricDraft !== null}
                        canEdit={canEditExecutionContent}
                        onChange={(value) => {
                            if (metricDraft === null) setDraftExpected(previous => ({ ...previous, metricNotes: summary?.metricNotes ?? null }));
                            setMetricDraft(value);
                        }}
                        onSaveMetric={handleSaveMetric}
                    />
                    <ModuleObservaciones
                        accountId={accountId} inspectionId={id}
                        areas={areas}
                        observations={observations}
                        photos={photos}
                        busyAction={busyAction}
                        canEdit={canEditExecutionContent}
                        onDeleteObservation={handleDeleteObservation}
                        onUploadPhoto={handleUploadPhoto}
                        onDeletePhoto={handleDeletePhoto}
                        onSetMainPhoto={handleSetMainPhoto}
                    />
                    <ModuleConsideraciones
                        summaryForm={summaryForm}
                        busyAction={busyAction}
                        canEdit={canEditExecutionContent}
                        onSummaryChange={(update) => {
                            if (!summaryDraft) setDraftExpected(previous => ({
                                ...previous, generalConclusion: summary?.generalConclusion ?? null,
                                finalRecommendations: summary?.finalRecommendations ?? null,
                                reportStatus: summary?.reportStatus ?? 'borrador',
                            }));
                            setSummaryDraft(current => update(current ?? summaryForm));
                        }}
                        onSaveSummary={handleSaveSummary}
                    />
                </ModuleGrid>
            </div>

            {/* Bottom bar: Connection status + Terminado button */}
            <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur-sm dark:border-gray-700 dark:bg-gray-900/95 lg:hidden">
                <div className="flex items-center justify-between gap-3">
                    {/* Offline/Online toggle */}
                    <div className="flex items-center gap-2">
                        <ConnectionStatus
                            pendingCount={pendingCount}
                            onSyncNow={syncNow}
                            isSyncing={isSyncing}
                        />
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                            {pendingCount > 0 ? `${pendingCount} por confirmar` : serverConfirmed ? 'Confirmado por el servidor' : isOnline ? 'Sin cambios pendientes' : 'Sin conexión'}
                        </span>
                    </div>

                    {/* Terminado button */}
                    {canCompleteExecution && !pendingCompletion && (
                        <button
                            type="button"
                            onClick={handleCompleteInspection}
                            disabled={Boolean(busyAction)}
                            className="flex items-center gap-2 rounded-xl bg-[#17324a] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#17324a]/20 transition-all hover:bg-[#1d3d5c] active:scale-[0.97] disabled:opacity-50 dark:bg-primary-600 dark:hover:bg-primary-700"
                        >
                            {busyAction === 'complete-inspection' ? (
                                <>
                                    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                    </svg>
                                    Enviando...
                                </>
                            ) : (
                                <>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                                        <polyline points="22 4 12 14.01 9 11.01" />
                                    </svg>
                                    Terminado
                                </>
                            )}
                        </button>
                    )}
                </div>
            </div>

            {/* Desktop: keep terminado in header area but also show connection status */}
            {(canCompleteExecution || pendingCount > 0 || inspection.status === 'lista_revision') && (
                <div className="mb-4 hidden lg:flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-900">
                    <div className="flex items-center gap-3">
                        <ConnectionStatus
                            pendingCount={pendingCount}
                            onSyncNow={syncNow}
                            isSyncing={isSyncing}
                        />
                        <span className="text-sm text-gray-600 dark:text-gray-400">
                            {pendingCount > 0 ? `${pendingCount} cambio${pendingCount > 1 ? 's' : ''} pendiente${pendingCount > 1 ? 's' : ''} de sincronizar` : inspection.status === 'lista_revision' ? 'Envío confirmado por el servidor' : 'Sin cambios pendientes'}
                        </span>
                    </div>
                    {canCompleteExecution && !pendingCompletion && <button
                        type="button"
                        onClick={handleCompleteInspection}
                        disabled={Boolean(busyAction)}
                        className="flex items-center gap-2 rounded-xl bg-[#17324a] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#17324a]/20 transition-all hover:bg-[#1d3d5c] active:scale-[0.97] disabled:opacity-50 dark:bg-primary-600 dark:hover:bg-primary-700"
                    >
                        {busyAction === 'complete-inspection' ? (
                            <>
                                <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                                Enviando a revision...
                            </>
                        ) : (
                            <>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                                    <polyline points="22 4 12 14.01 9 11.01" />
                                </svg>
                                Enviar a revision
                            </>
                        )}
                    </button>}
                </div>
            )}
        </div>
    );
};

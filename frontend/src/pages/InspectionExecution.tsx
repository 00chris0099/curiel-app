import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '../api/axios';
import { Loader } from '../components/Loader';
import { type CustomIconName } from '../components/CustomIcon';
import ConnectionStatus from '../components/ConnectionStatus';
import OfflineConflictControl from '../components/OfflineConflictControl';
import { PendingReportTextCorrection } from '../components/PendingReportTextCorrection';
import { ReportPreparationStatus } from '../components/inspections/ReportPreparationStatus';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { useInspectionSteps } from '../hooks/useInspectionSteps';
import { useOfflinePhotoDisplay } from '../hooks/useOfflinePhotoDisplay';
import { fieldsChanged, photoFields } from '../utils/offlineEdits';
import { automaticMetricNote, calculateWallMeasurement, isWallArea, wallMeasurementMessage } from '../utils/wallMeasurements';
import { syncTransportAvailable } from '../services/connectivity';
import inspectionService from '../services/inspection.service';
import { loadFieldExecution } from '../services/fieldExecution.service';
import { PhonePhotoCopies } from '../components/inspections/PhonePhotoCopies';
import { saveFieldCapture } from '../services/fieldCapture.service';
import { downloadPhotoCopy, hasUnsavedPhotos } from '../utils/unsavedPhotos';
import syncService from '../services/sync.service';
import { useAuthStore } from '../store/authStore';
import { useConfirmDialog } from '../components/common/useConfirmDialog';
import type {
    CreateInspectionAreaDto,
    InspectionArea,
    InspectionExecutionData,
    UpdateInspectionExecutionSummaryDto,
} from '../types';
import {
    canApproveInspectionReport,
    canGenerateInspectionReport,
    canManageExecutionContent,
    canSendExecutionToReview,
} from '../utils/inspectionPermissions';
import { parseDepartmentInspectionNotes } from '../utils/inspectionMetadata';
import { reportTextFields, reportTextState, summaryTextFields } from '../utils/reportTextLimits';
import {
    addAreaMeasurementChanges, addSyncQueueItem,
    createLocalId,
    getExecutionDraft,
    getExecutionWorkspace,
    getFieldDraft,
    getInspectionDraftIssues,
    getOfflinePhotoPreviews,
    prepareOfflinePhotos,
    saveFieldDraft,
    writeExecutionDraft,
    mergeExecutionWithQueue,
    isCompletionItem,
    type OfflineSyncItem,
    type InspectionDraftIssue,
} from '../utils/offlineDb';
import {
    defaultAreaDefinitions,
} from './execution/executionConstants';
import {
    type AreaFormState,
    type AreaMeasurementEdit,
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

type CompletionBlocker = {
    key: string;
    title: string;
    hint: string;
    action?: string;
    open?: () => void;
    discard?: () => void;
};

type ExecutionDraftState = {
    scope: string;
    stamp: string | null;
    summary: SummaryFormState | null;
    metric: string | null;
    expected: UpdateInspectionExecutionSummaryDto['expected'];
    conflict: boolean;
};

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
    const steps = useInspectionSteps();
    const { module: activeModule, setModule: setActiveModule } = steps;
    const [completionBlockers, setCompletionBlockers] = useState<CompletionBlocker[]>([]);
    const checkingCompletion = useRef(false);
    const completionPanel = useRef<HTMLElement>(null);
    const [summaryDraft, setSummaryDraft] = useState<SummaryFormState | null>(null);
    const [metricDraft, setMetricDraft] = useState<string | null>(null);
    const [draftExpected, setDraftExpected] = useState<UpdateInspectionExecutionSummaryDto['expected']>();
    const draftScope = `${accountId}:${id || ''}`;
    const execution = loadedExecution?.scope === draftScope ? loadedExecution.data : null;
    const [restoredDraftScope, setRestoredDraftScope] = useState('');
    const [draftReadErrorScope, setDraftReadErrorScope] = useState('');
    const [draftReadAttempt, setDraftReadAttempt] = useState(0);
    const draftWrite = useRef(Promise.resolve());
    const trackedDraft = useRef<ExecutionDraftState | null>(null);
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
                accountId, inspectionId: id, online: syncTransportAvailable(),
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
        void draftWrite.current.then(async () => {
            try { return await getExecutionDraft(accountId, id); }
            catch (error) {
                if (!active) throw error;
                return getExecutionDraft(accountId, id);
            }
        }).then(draft => {
            if (!active) return;
            const form = draft?.summaryForm;
            const status = form?.reportStatus;
            const restoredSummary: SummaryFormState | null = typeof form?.generalConclusion === 'string' && typeof form.finalRecommendations === 'string'
                && (status === 'borrador' || status === 'listo_para_revision' || status === 'aprobado')
                ? { generalConclusion: form.generalConclusion, finalRecommendations: form.finalRecommendations, reportStatus: status }
                : null;
            const restoredMetric = typeof draft?.metricNotes === 'string' ? draft.metricNotes : null;
            trackedDraft.current = { scope: draftScope, stamp: draft?.updatedAt ?? null, summary: restoredSummary,
                metric: restoredMetric, expected: draft?.expected, conflict: false };
            setSummaryDraft(restoredSummary);
            setMetricDraft(restoredMetric);
            setDraftExpected(draft?.expected);
            setDraftReadErrorScope('');
            setRestoredDraftScope(draftScope);
        }).catch(() => {
            if (active) setDraftReadErrorScope(draftScope);
        });
        return () => { active = false; };
    }, [accountId, draftReadAttempt, draftScope, id]);

    useEffect(() => {
        if (!id || !accountId || draftScope !== restoredDraftScope) return;
        const tracked = trackedDraft.current;
        if (!tracked || tracked.scope !== draftScope || tracked.conflict
            || (tracked.summary === summaryDraft && tracked.metric === metricDraft && tracked.expected === draftExpected)) return;
        Object.assign(tracked, { summary: summaryDraft, metric: metricDraft, expected: draftExpected });
        draftWrite.current = draftWrite.current.then(async () => {
            if (tracked.conflict) return;
            const result = await writeExecutionDraft(accountId, id, tracked.stamp, summaryDraft || metricDraft !== null ? {
                summaryForm: summaryDraft ? { ...summaryDraft } : undefined,
                metricNotes: metricDraft, expected: draftExpected,
            } : null);
            if (result.saved) {
                tracked.stamp = result.stamp;
            } else {
                tracked.conflict = true;
                if (trackedDraft.current === tracked) toast.error('Otra pestaña cambió el borrador. Se conservó esa copia; pulsa Guardar para dejar tus cambios en la cola antes de salir.', { id: 'draft-storage', duration: 9000 });
            }
        }).catch(() => { toast.error('No se pudo guardar el borrador local. Guarda los cambios antes de salir.', { id: 'draft-storage' }); });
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
    const totalSquareMeters = parseDepartmentInspectionNotes(inspection?.notes).metadata?.squareMeters ?? null;
    const historicalAreas = inspection?.status === 'finalizada' || inspection?.status === 'cancelada';
    const canApproveReport = canApproveInspectionReport(user || null);
    const pendingCompletion = queueItems.find(isCompletionItem);
    const canEditExecutionContent = draftScope === restoredDraftScope && !pendingCompletion && canManageExecutionContent(inspection, user || null);
    const canCompleteExecution = draftScope === restoredDraftScope && canSendExecutionToReview(inspection, user || null);

    const summaryForm = summaryDraft ?? (summary ? {
        generalConclusion: summary.generalConclusion || '',
        finalRecommendations: summary.finalRecommendations || '',
        reportStatus: summary.reportStatus,
    } : emptySummaryForm);
    const savedReportTexts = {
        generalConclusion: draftExpected?.generalConclusion === undefined ? summary?.generalConclusion : draftExpected.generalConclusion,
        finalRecommendations: draftExpected?.finalRecommendations === undefined ? summary?.finalRecommendations : draftExpected.finalRecommendations,
        metricNotes: draftExpected?.metricNotes === undefined ? summary?.metricNotes : draftExpected.metricNotes,
    };
    const reportDraftTexts = { generalConclusion: summaryForm.generalConclusion, finalRecommendations: summaryForm.finalRecommendations, metricNotes: metricDraft };
    const tooLong = summaryTextFields.filter(field =>
        (field === 'metricNotes' ? metricDraft !== null : Boolean(summaryDraft)) &&
        reportTextState(reportTextFields[field].kind, reportDraftTexts[field], savedReportTexts[field]).invalid);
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
            const walls = isWallArea(form.name);
            const payload: CreateInspectionAreaDto = {
                name: walls ? 'MUROS Y VANOS' : form.name.trim().toUpperCase(),
                category: form.category.trim() || 'interior',
                lengthM: !walls && form.lengthM ? Number(form.lengthM) : null,
                widthM: !walls && form.widthM ? Number(form.widthM) : null,
                measurementMode: walls ? 'automatico' : undefined,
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

    const handleUpdateAreas = async (edits: Record<string, AreaMeasurementEdit>) => {
        if (!id) return false;
        return withBusyAction('update-areas', async () => {
            const items: Parameters<typeof addAreaMeasurementChanges>[2] = [];
            for (const [areaId, { base, initialM2, name, category, m2 }] of Object.entries(edits)) {
                const measured = m2 === '' ? null : Number(m2);
                const data = fieldsChanged(base, {
                    name: name.trim().toUpperCase(),
                    category,
                    // An untouched size keeps its recorded length and width.
                    ...(measured !== (initialM2 === '' ? null : Number(initialM2)) ? { lengthM: measured, widthM: measured === null ? null : 1 } : {}),
                });
                if (data) items.push({ inspectionId: id, entityType: 'area', action: 'update', targetId: areaId, data });
            }
            if (!items.length) return;
            await addAreaMeasurementChanges(accountId, id, items);
            await loadExecution(false, true);
            await refreshPendingCount();
            toast.success('Medidas guardadas. Muros y vanos se recalculó.');
        });
    };

    const handleDeleteArea = async (area: InspectionArea) => {
        if (areas.find(item => isWallArea(item.name))?.id === area.id) return;
        if (observations.some(item => item.areaId === area.id) || sourcePhotos.some(photo => photo.areaId === area.id)) {
            toast.error('El área tiene fotos u observaciones. Revisa o mueve su contenido antes de eliminarla.');
            return;
        }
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

    const automaticMetric = historicalAreas ? '' : automaticMetricNote(calculateWallMeasurement(totalSquareMeters, areas));
    // Leaving the automatic wording in place keeps it linked to the measurements.
    const metricToSave = (text: string) => text.trim() === automaticMetric ? null : text.trim() || null;

    const handleSaveMetric = async () => {
        if (!id || metricDraft === null || tooLong.includes('metricNotes')) return;
        await withBusyAction('save-metric', async () => {
            await queueMutation({
                inspectionId: id,
                entityType: 'summary',
                action: 'upsert',
                data: { metricNotes: metricToSave(metricDraft), expected: { metricNotes: draftExpected?.metricNotes === undefined ? (summary?.metricNotes ?? null) : draftExpected.metricNotes } },
            });
            setMetricDraft((current) => current === metricDraft ? null : current);
        });
    };

    const handleSaveSummary = async (event?: FormEvent<HTMLFormElement>) => {
        event?.preventDefault();
        if (!id || tooLong.some(field => field !== 'metricNotes')) return;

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

    const recoveryFor = (draft: InspectionDraftIssue): CompletionBlocker => {
        const area = areas.find(item => item.id === draft.subject);
        if (id && !area && draft.field === 'photo-caption') return {
            key: `${draft.subject}:${draft.field}`,
            title: 'Borrador de un área que ya no está en la inspección',
            hint: draft.hasPhoto ? 'Descarga el original para adjuntarlo en otra área antes de retirar el borrador.'
                : 'Puedes retirar esta descripción si ya no pertenece a ningún área.',
            action: 'Descargar original',
            open: draft.hasPhoto ? () => {
                void getFieldDraft<{ file?: File }>(accountId, id, draft.subject, draft.field).then(saved => {
                    if (saved?.file) downloadPhotoCopy(saved.file, saved.file.name || 'evidencia');
                    else toast.error('No se encontró el archivo original en este equipo.');
                }).catch(() => toast.error('No se pudo leer el archivo original de este equipo.'));
            } : undefined,
            discard: () => {
                void (async () => {
                    if (!await confirm({
                        title: '¿Quitar el borrador del área?',
                        message: draft.hasPhoto ? 'Confirma que ya conservaste una copia. Al quitar este borrador se puede perder el original.'
                            : 'Se eliminará la descripción que quedó sin adjuntar.',
                        confirmText: 'Quitar borrador', cancelText: 'Cancelar', variant: 'danger',
                    })) return;
                    await saveFieldDraft(accountId, id, draft.subject, draft.field, null);
                    await checkCompletion();
                })().catch(() => toast.error('No se pudo quitar el borrador.'));
            },
        };
        const module = draft.field === 'caption-edificio' ? 'edificio' : draft.field === 'caption-plano' ? 'plano'
            : draft.field === 'area-capture' ? 'observaciones' : 'areas';
        const location = area?.name ?? (module === 'edificio' ? 'Edificio' : module === 'plano' ? 'Foto Plano'
            : module === 'observaciones' ? 'Observaciones' : 'Áreas');
        return {
            key: `${draft.subject}:${draft.field}`,
            title: `${location} · ${draft.hasPhoto ? 'Foto sin adjuntar' : draft.label === 'notas de fotos' ? 'Descripción sin foto' : draft.label}`,
            hint: draft.hasPhoto ? 'Abre el borrador y pulsa «Guardar foto». No necesitas conexión.'
                : draft.label === 'notas de fotos' ? 'Adjunta una foto o quita la descripción si ya no la necesitas.'
                    : 'Abre el borrador y guarda el cambio antes de terminar.',
            action: 'Abrir borrador',
            open: () => {
                if (id && area && draft.field !== 'area-capture' && ['photo-caption', 'area', 'observation'].includes(draft.field)) {
                    const focus = draft.field === 'photo-caption' ? '#fotos-del-area' : draft.field === 'observation' ? '#observaciones-del-area' : '';
                    navigate(`/inspections/${id}/execute/areas/${area.id}${focus}`);
                } else if (draft.field === 'area-capture') steps.openObservationDraft(draft.subject);
                else setActiveModule(module);
            },
        };
    };

    const checkCompletion = async () => {
        if (!id) return false;
        const drafts = await getInspectionDraftIssues(accountId, id);
        const blockers = drafts.map(recoveryFor);
        for (const field of tooLong) {
            const { kind, label } = reportTextFields[field];
            const { excess, limit } = reportTextState(kind, reportDraftTexts[field], savedReportTexts[field]);
            blockers.push({ key: `report-text-${field}`, title: label,
                hint: `Sobran ${excess} caracteres (máximo ${limit}). Tu borrador se conserva.`,
                action: 'Corregir texto', open: () => setActiveModule(field === 'metricNotes' ? 'obs_metrica' : 'consideraciones') });
        }
        const workspace = await getExecutionWorkspace(accountId, id);
        const latest = workspace.snapshot ? mergeExecutionWithQueue(workspace.snapshot.data, workspace.queue) : null;
        const measurement = calculateWallMeasurement(latest
            ? parseDepartmentInspectionNotes(latest.inspection?.notes).metadata?.squareMeters : totalSquareMeters,
        latest?.areas ?? areas);
        if (measurement.state !== 'ready') {
            blockers.push({ key: 'walls', title: 'Revisa Muros y vanos',
                hint: wallMeasurementMessage(measurement),
                action: 'Abrir Áreas', open: () => setActiveModule('areas') });
        }
        if (hasUnsavedPhotos(accountId, id)) blockers.unshift({
            key: 'recovery', title: 'Captura todavía sin guardar',
            hint: 'Si sigue procesándose, espera unos segundos. Si hubo un error, reintenta desde el aviso de recuperación o conserva el original.',
            action: 'Ver recuperación',
            open: () => {
                const recovery = document.getElementById('fotos-por-recuperar');
                if (recovery) recovery.scrollIntoView({ block: 'center' });
                else toast('La captura todavía se está guardando. Espera y vuelve a comprobar.');
            },
        });
        let requiredPhotos = sourcePhotos;
        if (!['edificio', 'plano'].every(type => requiredPhotos.some(photo => photo.type === type))) {
            if (latest) requiredPhotos = latest.photos;
        }
        for (const [type, title] of [['edificio', 'Foto del edificio'], ['plano', 'Foto del plano']] as const) {
            if (requiredPhotos.some(photo => photo.type === type) || drafts.some(draft => draft.field === 'caption-' + type)) continue;
            blockers.push({
                key: type, title: `Falta: ${title}`, hint: 'Toma la foto o elige una desde la galería.',
                action: 'Abrir ' + title.toLowerCase(), open: () => setActiveModule(type),
            });
        }
        setCompletionBlockers(blockers);
        if (blockers.length) requestAnimationFrame(() => {
            completionPanel.current?.focus({ preventScroll: true });
            completionPanel.current?.scrollIntoView({ block: 'nearest' });
        });
        return blockers.length === 0;
    };

    const handleCompleteInspection = async () => {
        if (!id || checkingCompletion.current || submitting.current) return;
        checkingCompletion.current = true;
        try {
            if (!await checkCompletion()) return;
            const confirmed = await confirm({
                title: 'Finalizar Inspección',
                message: '¿Deseas finalizar esta inspección y enviarla a revisión?',
                confirmText: 'Sí, finalizar',
                cancelText: 'Cancelar',
                variant: 'info'
            });
            if (!confirmed || !await checkCompletion()) return;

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
                        ...(metricDraft !== null ? { metricNotes: metricToSave(metricDraft) } : {}),
                    },
                });
                toast.success('Cierre guardado. El PDF y la propuesta de conclusión se preparan al sincronizar.');
            });
        } catch {
            toast.error('No se pudo comprobar qué falta guardar. Reintenta antes de cerrar la inspección.');
        } finally {
            checkingCompletion.current = false;
        }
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
            {draftScope !== restoredDraftScope && canManageExecutionContent(inspection, user) && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" role="status">
                    {draftReadErrorScope === draftScope ? <>
                        <span>No se pudieron abrir los borradores del teléfono. Reintenta antes de editar; no se han borrado.</span>
                        <button type="button" className="btn btn-secondary" onClick={() => {
                            setDraftReadErrorScope('');
                            setDraftReadAttempt(attempt => attempt + 1);
                        }}>Reintentar borradores</button>
                    </> : <span>Recuperando los borradores del teléfono…</span>}
                </div>
            )}
            {completionBlockers.length > 0 && (
                <section ref={completionPanel} tabIndex={-1} aria-labelledby="completion-blockers-title"
                    className="card mb-3 space-y-3 border border-amber-300 px-4 py-4 dark:border-amber-700">
                    <h2 id="completion-blockers-title" className="font-semibold">Antes de terminar</h2>
                    <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                        {completionBlockers.map(blocker => (
                            <li key={blocker.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                                <div><p className="font-semibold">{blocker.title}</p><p>{blocker.hint}</p></div>
                                <div className="flex flex-wrap gap-2">
                                    {blocker.open && <button type="button" className="btn btn-secondary min-h-11" onClick={blocker.open}>{blocker.action}</button>}
                                    {blocker.discard && <button type="button" className="btn btn-secondary min-h-11" onClick={blocker.discard}>Quitar borrador</button>}
                                </div>
                            </li>
                        ))}
                    </ul>
                    <button type="button" className="btn btn-secondary min-h-11" onClick={() => void handleCompleteInspection()}>Volver a comprobar</button>
                </section>
            )}
            {id && inspection.status === 'lista_revision' && !pendingCompletion && canGenerateInspectionReport(inspection, user || null) && (
                <div className="mb-3">
                    <ReportPreparationStatus key={draftScope} inspectionId={id} online={isOnline} />
                </div>
            )}
            {id && accountId && <PhonePhotoCopies key={draftScope} accountId={accountId} inspectionId={id} />}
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
                            <span>Cierre guardado en este equipo. El PDF se preparará cuando se sincronice toda la evidencia.</span>
                            <button type="button" className="btn btn-secondary" disabled={isSyncing}
                                onClick={() => handleDiscardChange(pendingCompletion)}>Cancelar envío</button>
                        </div>
                    )}
                    {queueItems.filter((item) => item.syncStatus === 'failed').map((item) => (
                        <div key={item.id} className="space-y-2">
                            <span className="text-red-700 dark:text-red-300">{item.errorMessage || 'Cambio pendiente de reintento'}</span>
                            <div>
                                <PendingReportTextCorrection key={item.updatedAt} accountId={accountId} item={item} disabled={isSyncing}
                                    onCorrected={() => {
                                        void loadExecution(false, true);
                                        void refreshPendingCount();
                                        if (isOnline) void syncNow();
                                    }} />
                            </div>
                            {!isCompletionItem(item) && (
                                <div className="flex flex-wrap gap-2">
                                    <OfflineConflictControl accountId={accountId} item={item} />
                                    {item.entityType === 'photo' && item.action === 'create' && item.file &&
                                        <button type="button" className="btn btn-secondary" onClick={() => downloadPhotoCopy(item.file!, item.fileName || 'foto')}>Guardar una copia</button>}
                                    {item.entityType === 'photo' && item.action === 'create' && item.originalFile &&
                                        <button type="button" className="btn btn-secondary" onClick={() => {
                                            if (item.originalFile) downloadPhotoCopy(item.originalFile, item.originalFile.name || 'evidencia-original');
                                        }}>Guardar original</button>}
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
                <ModuleGrid modules={moduleDefinitions} activeModule={activeModule} onActiveModuleChange={setActiveModule}>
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
                        totalSquareMeters={totalSquareMeters}
                        historical={historicalAreas}
                        registeredTotal={summary?.totalAreaM2}
                        onReviewDeclaredArea={id ? () => navigate(`/inspections/${id}#area-declarada`) : undefined}
                        busyAction={busyAction}
                        canEdit={canEditExecutionContent}
                        getEntitySyncState={getEntitySyncState}
                        onCreateDefaultAreas={handleCreateDefaultAreas}
                        onCreateArea={handleCreateArea}
                        onUpdateAreas={handleUpdateAreas}
                        onDeleteArea={handleDeleteArea}
                    />
                    <ModuleObsMetrica
                        areas={areas}
                        totalSquareMeters={totalSquareMeters}
                        historical={historicalAreas}
                        registeredTotal={summary?.totalAreaM2}
                        automaticNote={automaticMetric}
                        metricNotes={metricDraft ?? summary?.metricNotes ?? ''}
                        savedMetricNotes={savedReportTexts.metricNotes}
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
                        canEdit={canEditExecutionContent}
                        steps={steps.observations}
                        online={isOnline} pendingCount={pendingCount} syncing={isSyncing}
                        onSync={() => void syncNow()}
                        onSaved={() => void loadExecution(false, true)}
                        onDeleteObservation={handleDeleteObservation}
                        onDeletePhoto={handleDeletePhoto}
                        onSetMainPhoto={handleSetMainPhoto}
                    />
                    <ModuleConsideraciones
                        summaryForm={summaryForm}
                        savedConclusion={savedReportTexts.generalConclusion}
                        savedRecommendations={savedReportTexts.finalRecommendations}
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

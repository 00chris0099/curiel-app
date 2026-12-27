import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import { CustomIcon } from '../../components/CustomIcon';
import { useFieldDraft } from '../../hooks/useFieldDraft';
import { editInformativePhoto, newObservationCapture, saveObservationCapture, type ObservationCaptureDraft } from '../../services/observationCapture.service';
import type { ObservationSteps } from '../../hooks/useInspectionSteps';
import { captureDraftHasChanges } from '../../utils/captureDraftChanges';
import type { InspectionArea, InspectionObservation, InspectionPhoto } from '../../types';
import { isWallArea } from '../../utils/wallMeasurements';
import { createLocalId, getPendingQueueItems, getServerIdForLocalId } from '../../utils/offlineDb';
import { downloadPhotoCopy } from '../../utils/unsavedPhotos';
import inspectionService from '../../services/inspection.service';
import { useSheetHeader } from './sheetHeader';
import { ObservationCaptureEditor } from './ObservationCaptureEditor';

type Props = {
    steps?: ObservationSteps;
    accountId: string;
    inspectionId?: string;
    areas: InspectionArea[];
    observations: InspectionObservation[];
    photos: InspectionPhoto[];
    canEdit: boolean;
    online: boolean;
    onSaved: () => void;
    onDeleteObservation: (observationId: string) => void;
    onDeletePhoto: (photoId: string) => void;
    onSetMainPhoto: (photoId: string, isMain: boolean) => void;
};

const priorityLabels = { leve: 'Baja', media: 'Media', alta: 'Grave', critica: 'Grave' };
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const repeatsTitle = ({ title, description }: InspectionObservation) => plain(description).startsWith(plain(title));
const emptySelection = (areaId: string): ObservationCaptureDraft => ({ areaId, description: '', file: null });

export const ModuleObservaciones = memo(({
    accountId, inspectionId, areas, observations, photos, canEdit, online, steps,
    onSaved, onDeleteObservation, onDeletePhoto, onSetMainPhoto,
}: Props) => {
    const draft = useFieldDraft<ObservationCaptureDraft>(accountId, inspectionId, 'inspection', 'area-capture');
    const current = draft.value;
    const savedAreaId = steps ? steps.areaId : current?.areaId;
    const [areaAlias, setAreaAlias] = useState<{ local: string; server: string } | null>(null);
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState('');
    const submitting = useRef(false);
    const areaId = areaAlias && areaAlias.local === savedAreaId ? areaAlias.server : savedAreaId;
    const area = areas.find(item => item.id === areaId);
    const editing = Boolean(current && (current.editor || current.file || current.description.trim()));
    const dirty = current && captureDraftHasChanges(current);
    const showEditor = steps ? steps.editing : editing;
    const areaPhotos = photos.filter(photo => photo.areaId === areaId);
    // Walls are only a calculated figure. Keep them reachable if they already hold evidence.
    const capturable = areas.filter(item => !isWallArea(item.name) || photos.some(photo => photo.areaId === item.id)
        || observations.some(observation => observation.areaId === item.id && !observation.title.startsWith('Superficie de muros y vanos ')));
    const areaObservations = observations.filter(observation => observation.areaId === areaId);

    useEffect(() => {
        if (!savedAreaId?.startsWith('local-') || areas.some(item => item.id === savedAreaId)) return;
        let active = true;
        void getServerIdForLocalId(accountId, savedAreaId).then(server => {
            if (active && server) setAreaAlias({ local: savedAreaId, server });
        }).catch(() => undefined);
        return () => { active = false; };
    }, [accountId, areas, savedAreaId]);

    const openEditor = (observation?: InspectionObservation, informativePhoto?: InspectionPhoto) => {
        if (!draft.ready || !canEdit || !area || submitting.current) return;
        setFeedback('');
        if (steps && dirty && current) {
            if ((current.areaId !== savedAreaId && current.areaId !== area.id) || current.observation?.id !== observation?.id
                || current.informativePhoto?.id !== informativePhoto?.id) {
                toast.error('Ya hay un borrador. Continúa ese borrador o descártalo antes de editar otra observación.');
                return;
            }
        } else void draft.setValue(informativePhoto ? editInformativePhoto(area.id, informativePhoto) : newObservationCapture(area.id, observation));
        steps?.openEditor();
    };

    const closeEditor = () => {
        if (submitting.current || !areaId || !current) return;
        if (steps) { steps.closeEditor(); return; }
        const changed = captureDraftHasChanges(current);
        if (changed && !window.confirm('¿Salir del editor? Los cambios no grabados de este borrador se descartarán.')) return;
        void draft.replaceIfCurrent(current, emptySelection(areaId));
    };

    const save = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!inspectionId || !area || !current || submitting.current || !canEdit) return;
        submitting.current = true;
        setSaving(true);
        try {
            if (!await draft.flush()) throw new Error('No se pudo guardar el borrador. El original sigue disponible para recuperar.');
            const selection = await saveObservationCapture(accountId, inspectionId, area.id, current);
            draft.adoptCommitted(current, selection);
            steps?.closeEditor();
            onSaved();
            setFeedback(current.file || current.informativePhoto ? 'Foto guardada en esta área.' : 'Observación guardada en esta área.');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'No se pudo grabar. El borrador sigue en este equipo.');
        } finally {
            submitting.current = false;
            setSaving(false);
        }
    };

    const leaveArea = () => {
        if (steps) { steps.closeArea(); return; }
        if (editing && !window.confirm('¿Volver a las áreas y descartar este borrador?')) return;
        setFeedback('');
        void draft.setValue(null);
    };

    const editorOpen = Boolean(area && showEditor && current && canEdit && (current.areaId === areaId || current.areaId === savedAreaId));
    const editorTitle = current?.informativePhoto ? 'Editar foto informativa' : current?.observation ? 'Editar observación' : 'Nueva observación';
    useSheetHeader(area && (editorOpen ? editorTitle : area.name), editorOpen ? area?.name : 'Observaciones', editorOpen ? closeEditor : leaveArea);

    const draftError = draft.status === 'error' && (
        <div role="alert" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            <p>No se pudo guardar el borrador en este equipo.</p>
            <button type="button" className="btn btn-secondary min-h-10" onClick={() => void draft.retry()}>Reintentar guardar borrador</button>
        </div>
    );

    const savedDraft = steps && dirty && current && !showEditor && (
        <aside className="rounded-xl border border-blue-200 p-3 text-sm dark:border-slate-700">
            <p className="font-medium">Hay un borrador guardado en este teléfono.</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-secondary min-h-10" onClick={() => {
                    if (current.areaId === areaId || current.areaId === savedAreaId) steps.openEditor();
                    else steps.select(current.areaId);
                }}>Continuar borrador</button>
                <button type="button" className="min-h-10 px-2 text-rose-700 dark:text-rose-300" onClick={() => {
                    if (window.confirm('¿Descartar este borrador sin guardar?')) void draft.clearIfCurrent(current);
                }}>Descartar borrador</button>
            </div>
        </aside>
    );

    if (!areaId || !area) return (
        <div className="space-y-2">
            {draftError}
            {savedDraft}
            {areaId && editing && (
                <div className="space-y-2 rounded-xl border border-amber-300 p-3 text-sm">
                    <p>Hay un borrador de un área que todavía no está disponible. No lo reemplaces sin conservar una copia.</p>
                    {current?.file && <button type="button" className="btn btn-secondary min-h-10"
                        onClick={() => current.file && downloadPhotoCopy(current.file, current.file.name)}>Guardar original</button>}
                    <button type="button" className="btn btn-secondary min-h-10" onClick={() => {
                        if (window.confirm('¿Descartar este borrador? Guarda una copia de la foto antes de continuar.')) void draft.clearIfCurrent(current);
                    }}>Descartar borrador</button>
                </div>
            )}
            {!draft.ready && <p role="status" className="p-3 text-sm">Recuperando el borrador de observaciones…</p>}
            {capturable.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-slate-500">Crea un área para registrar fotos y observaciones.</p>}
            {capturable.map(item => (
                <button key={item.id} type="button" disabled={!draft.ready || Boolean(areaId && editing)}
                    onClick={() => { setFeedback(''); if (steps) steps.select(item.id); else void draft.setValue(emptySelection(item.id)); }}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800">
                    <CustomIcon name="rooms" size="xs" tone="blue" />
                    <span className="min-w-0 flex-1 break-words font-semibold">{item.name}</span>
                    <CustomIcon name="arrow-right" size="xs" tone="mist" />
                </button>
            ))}
        </div>
    );

    if (editorOpen && current) {
        const savedPhotos = current.observation ? areaPhotos.filter(photo => photo.observationId === current.observation?.id)
            : areaPhotos.filter(photo => photo.id === current.informativePhoto?.id);
        return <div className="space-y-2">
            {draftError}
            <ObservationCaptureEditor accountId={accountId} inspectionId={inspectionId} draft={current} saving={saving} draftStatus={draft.status}
                storedPreview={(savedPhotos.find(photo => photo.isMain) ?? savedPhotos[0])?.url}
                onSave={save} onChange={transform => submitting.current ? Promise.resolve(false)
                    : draft.setValue(previous => previous ? transform({
                        ...previous, mutationId: previous.mutationId ?? createLocalId('local-observation'),
                        editRevision: createLocalId('capture-edit'),
                    }) : null)} />
        </div>;
    }

    // A single photo uses the whole width instead of leaving half of the row empty.
    const photoList = (items: InspectionPhoto[]) => items.length > 0 &&
        <ul className={`grid gap-2 ${items.length === 1 ? 'grid-cols-1 sm:max-w-md' : 'grid-cols-2 sm:grid-cols-3'}`}>{items.map(photoTile)}</ul>;

    const downloadOriginal = async (photo: InspectionPhoto) => {
        if (!inspectionId) return;
        try {
            const pending = (await getPendingQueueItems(accountId, inspectionId)).find(item =>
                item.entityType === 'photo' && item.action === 'create' && item.clientId === (photo.clientId || photo.id));
            if (pending?.entityType === 'photo' && pending.action === 'create' && pending.originalFile) {
                downloadPhotoCopy(pending.originalFile, pending.originalFile.name || 'evidencia-original');
                return;
            }
            if (!online) {
                toast.error('Conéctate para descargar el original archivado.');
                return;
            }
            const blob = await inspectionService.downloadExecutionPhotoOriginal(inspectionId, photo.id);
            downloadPhotoCopy(blob, `evidencia-original.${photo.originalFormat || 'bin'}`);
        } catch {
            toast.error('No se pudo descargar el original. Verifica la conexión o el estado de sincronización.');
        }
    };

    const photoTile = (photo: InspectionPhoto) => (
        <li key={photo.id} className="relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
            {!photo.observationId && canEdit && <button type="button" aria-label={`Editar foto: ${photo.caption || 'evidencia informativa'}`}
                onClick={() => openEditor(undefined, photo)} className="absolute inset-0 z-[1] rounded-xl hover:bg-blue-500/5 focus-visible:ring-2 focus-visible:ring-blue-600" />}
            {photo.url ? <img src={photo.url} alt={photo.caption || 'Evidencia del área'} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" />
                : <p className="p-2 text-xs">Foto aún no disponible en este equipo.</p>}
            <div className="space-y-1 px-2 py-2 text-xs">
                {photo.caption && <p className="break-words">{photo.caption}</p>}
                {photo.isMain && <p className="font-semibold text-amber-800 dark:text-amber-200">★ Principal</p>}
                {photo.hasOriginal && <button type="button" className="relative z-10 min-h-10 font-semibold text-blue-700 dark:text-blue-300"
                    onClick={() => void downloadOriginal(photo)}>Descargar original</button>}
                {canEdit && <div className="flex flex-wrap gap-x-2">
                    {!photo.isMain && <button type="button" className="relative z-10 min-h-10 font-semibold text-blue-700 dark:text-blue-300"
                        onClick={() => onSetMainPhoto(photo.id, true)}>Hacer principal</button>}
                    <button type="button" className="relative z-10 min-h-10 font-semibold text-rose-700 dark:text-rose-300"
                        onClick={() => onDeletePhoto(photo.id)}>Quitar foto</button>
                </div>}
            </div>
        </li>
    );

    return (
        <div className="space-y-3">
            {draftError}
            {savedDraft}
            {canEdit && <button type="button" className="btn btn-primary min-h-11 w-full sm:w-auto" onClick={() => openEditor()}>Nueva observación</button>}
            {feedback && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{feedback}</p>}
            {areaObservations.map(observation => (
                <article key={observation.id} className="relative space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                    {canEdit && <button type="button" aria-label={`Editar: ${observation.title}`} onClick={() => openEditor(observation)}
                        className="absolute inset-0 z-[1] rounded-xl hover:bg-blue-500/5 focus-visible:ring-2 focus-visible:ring-blue-600" />}
                    <div className="flex items-start justify-between gap-2">
                        {/* The title is cut from the description: show the text once. */}
                        <h4 className="min-w-0 flex-1 whitespace-pre-wrap break-words font-semibold">{repeatsTitle(observation) ? observation.description : observation.title}</h4>
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold dark:bg-slate-800">{priorityLabels[observation.severity]}</span>
                    </div>
                    {!repeatsTitle(observation) && <p className="whitespace-pre-wrap text-sm">{observation.description}</p>}
                    {photoList(areaPhotos.filter(photo => photo.observationId === observation.id))}
                    {canEdit && <div className="flex flex-wrap gap-2">
                        <button type="button" className="relative z-10 min-h-11 px-2 text-sm font-medium text-rose-700 dark:text-rose-300"
                            onClick={() => onDeleteObservation(observation.id)}>Eliminar observación</button>
                    </div>}
                </article>
            ))}
            {areaPhotos.some(photo => !photo.observationId) && (
                <section aria-label="Fotos informativas" className="space-y-2">
                    <h4 className="text-sm font-semibold">Fotos informativas</h4>
                    {photoList(areaPhotos.filter(photo => !photo.observationId))}
                </section>
            )}
            {!areaPhotos.length && !areaObservations.length && <p className="text-sm text-slate-500">Todavía no hay evidencias en esta área.</p>}
        </div>
    );
});
ModuleObservaciones.displayName = 'ModuleObservaciones';

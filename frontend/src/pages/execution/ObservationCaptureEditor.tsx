import { useState, type FormEvent } from 'react';
import { Camera, Brush, Images, RotateCw, Star, type LucideIcon } from 'lucide-react';
import { useCapturePreview } from '../../hooks/useCapturePreview';
import { ReportTextFeedback } from '../../components/ReportTextFeedback';
import { PhoneCameraControl } from '../../components/inspections/PhoneCameraControl';
import { useInspectionPhotoPicker } from '../../hooks/useInspectionPhotoPicker';
import type { CapturePriority, ObservationCaptureDraft } from '../../services/observationCapture.service';
import { reportTextState } from '../../utils/reportTextLimits';
import { guardReportTextEdit } from '../../utils/guardReportTextEdit';
import { PhotoBrush } from './PhotoBrush';
import { ObservationDescriptionCatalog } from './ObservationDescriptionCatalog';

const priorities: { value: CapturePriority; title: string; dot: string }[] = [
    { value: 'informativa', title: 'Informativa', dot: 'bg-slate-400' },
    { value: 'leve', title: 'Baja', dot: 'bg-emerald-500' },
    { value: 'media', title: 'Media', dot: 'bg-amber-500' },
    { value: 'alta', title: 'Grave', dot: 'bg-rose-500' },
];

type Props = {
    accountId: string;
    inspectionId?: string;
    draft: ObservationCaptureDraft;
    storedPreview?: string;
    saving: boolean;
    draftStatus?: 'idle' | 'saving' | 'saved' | 'error';
    onChange: (transform: (value: ObservationCaptureDraft) => ObservationCaptureDraft) => Promise<boolean>;
    onSave: (event: FormEvent<HTMLFormElement>) => void;
};

function PhotoTool({ name, icon: Icon, onClick, disabled, active }: {
    name: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; active?: boolean;
}) {
    return (
        <button type="button" onClick={onClick} disabled={disabled} aria-pressed={active}
            className={`flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-xs font-semibold leading-tight focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-45 ${active
                ? 'border-blue-500 bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100'
                : 'border-slate-200 bg-white text-[#004ba8] hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300'}`}>
            <Icon aria-hidden="true" className={`size-5 ${active && name === 'Principal' ? 'fill-amber-400 text-amber-600' : ''}`} />
            {name}
        </button>
    );
}

export function ObservationCaptureEditor({ accountId, inspectionId, draft, storedPreview, saving, draftStatus,
    onChange, onSave }: Props) {
    const [marking, setMarking] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const { url: thumbnail, loading } = useCapturePreview(draft.file, !draftStatus || draftStatus === 'saved');
    const preview = draft.file ? thumbnail : storedPreview;
    const turns = draft.turns ?? 0;
    const marks = draft.marks ?? [];
    const strokes = draft.strokes ?? [];
    const priority = draft.priority ?? 'informativa';
    const informative = priority === 'informativa' || Boolean(draft.informativePhoto);
    const descriptionKind = informative ? 'photoCaption' : 'observationDescription';
    const savedDescription = informative ? draft.informativePhoto?.caption : draft.observation?.description;
    const descriptionInvalid = reportTextState(descriptionKind, draft.description, savedDescription).invalid;
    const recommendation = draft.recommendation ?? draft.observation?.recommendation ?? '';
    const recommendationInvalid = !informative && reportTextState('observationRecommendation', recommendation, draft.observation?.recommendation).invalid;
    const hasRequiredContent = informative ? Boolean(draft.file || draft.informativePhoto) : Boolean(draft.observation || draft.description.trim().length >= 2);
    const canSave = hasRequiredContent && !descriptionInvalid && !recommendationInvalid;

    const picker = useInspectionPhotoPicker({
        accountId,
        scope: JSON.stringify([accountId, inspectionId, 'observacion', draft.mutationId ?? draft.areaId]),
        canPick: !saving && !draft.informativePhoto && draftStatus !== 'saving' && draftStatus !== 'error',
        replacePrompt: draft.file ? '¿Reemplazar la captura sin guardar? La descripción se conserva.' : undefined,
        onPhoto: (file) => {
            setMarking(false);
            return onChange(value => ({ ...value, file, turns: 0, marks: [], strokes: [] }));
        },
    });

    return (
        <form onSubmit={event => {
            event.preventDefault();
            if (!picker.receiving && !saving && canSave) onSave(event);
        }} className="relative -mx-3 -mt-3 space-y-3 pt-3 bg-[#f1f6fd] dark:bg-slate-950 sm:mx-0 sm:mt-0 sm:rounded-2xl sm:border sm:border-slate-200 sm:dark:border-slate-700">
            {picker.notice && <p role="status" className="px-3 text-xs text-amber-800 dark:text-amber-200">{picker.notice}</p>}
            <fieldset disabled={saving || picker.receiving} className="min-w-0 space-y-3 px-3 sm:px-4">
                <legend className="sr-only">Foto, prioridad y descripción</legend>
                <input {...picker.galleryInput} className="hidden" />
                <div className={`relative grid place-items-center overflow-hidden rounded-xl bg-slate-900 text-white ${preview ? '' : 'h-40'}`}>
                    {preview ? (
                        <div className="grid w-full place-items-center" style={turns % 2 ? { aspectRatio: '1 / 1' } : undefined}>
                            <div className="relative" style={{ transform: `rotate(${turns * 90}deg)` }}>
                                <img src={preview} alt="Vista previa de la evidencia" decoding="async" draggable={false}
                                    className={`block w-auto max-w-full object-contain ${turns % 2 ? 'max-h-[min(24rem,85vw)]' : 'max-h-[24rem]'}`} />
                                {marks.map((point, index) => (
                                    <span key={index} aria-hidden="true" className="pointer-events-none absolute aspect-square w-[9%] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-rose-500 ring-1 ring-white"
                                        style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} />
                                ))}
                                <svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
                                    {strokes.map((stroke, index) => (
                                        <polyline key={index} fill="none" stroke={stroke.color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round"
                                            vectorEffect="non-scaling-stroke"
                                            points={(stroke.points.length > 1 ? stroke.points : [...stroke.points, ...stroke.points]).map(({ x, y }) => `${x},${y}`).join(' ')} />
                                    ))}
                                </svg>
                            </div>
                        </div>
                    ) : <p role="status" className="max-w-64 px-4 text-center text-sm text-slate-200">
                        {draft.file ? loading ? 'Cargando foto…' : 'Este equipo no pudo mostrar la foto. El archivo se conserva en el borrador.'
                            : 'Toma una foto o elígela de la galería.'}
                    </p>}
                    {draft.file && <button type="button" aria-label="Quitar foto del borrador"
                        className="absolute right-2 top-2 grid size-11 place-items-center rounded-full bg-slate-950/80 text-xl text-white hover:bg-slate-900"
                        onClick={() => {
                            if (!window.confirm('¿Quitar la foto del borrador? La descripción se conserva.')) return;
                            setMarking(false);
                            onChange(value => ({ ...value, file: null, marks: [], strokes: [], turns: 0, isMain: false }));
                        }}>×</button>}
                </div>
                <div className="grid grid-cols-5 gap-1.5" aria-label="Herramientas de foto">
                    <PhoneCameraControl picker={picker} className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-xl border border-slate-200 bg-white px-1 py-1.5 text-center text-xs font-semibold leading-tight text-[#004ba8] hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300">
                        <Camera aria-hidden="true" className="size-5" />
                        Cámara
                    </PhoneCameraControl>
                    <PhotoTool name="Galería" icon={Images} onClick={picker.openGallery} disabled={picker.disabled} />
                    <PhotoTool name="Marcar" icon={Brush} onClick={() => setMarking(true)} disabled={!draft.file || !thumbnail} active={marks.length + strokes.length > 0} />
                    <PhotoTool name="Girar" icon={RotateCw} onClick={() => onChange(value => ({ ...value, turns: ((value.turns ?? 0) + 1) % 4 }))} disabled={!draft.file} />
                    <PhotoTool name="Principal" icon={Star} onClick={() => onChange(value => ({ ...value, isMain: !value.isMain }))} disabled={!draft.file && !draft.informativePhoto} active={Boolean(draft.isMain)} />
                </div>
                {marking && thumbnail && <PhotoBrush photo={thumbnail} turns={turns} marks={marks} strokes={strokes} onClose={() => setMarking(false)}
                    onAdd={stroke => { void onChange(value => ({ ...value, strokes: [...(value.strokes ?? []), stroke] })); }}
                    onUndo={() => { void onChange(value => value.strokes?.length ? { ...value, strokes: value.strokes.slice(0, -1) }
                        : { ...value, marks: (value.marks ?? []).slice(0, -1) }); }} />}
                <fieldset className="min-w-0">
                    <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">Prioridad</legend>
                    <div className="grid grid-cols-4 gap-1.5">
                        {priorities.map(option => (
                            <label key={option.value} className="cursor-pointer">
                                <input type="radio" name="capture-priority" className="peer sr-only"
                                    disabled={Boolean(draft.informativePhoto) || option.value === 'informativa' && Boolean(draft.observation)}
                                    checked={priority === option.value || option.value === 'alta' && priority === 'critica'}
                                    onChange={() => onChange(value => ({ ...value, priority: option.value }))} />
                                <span className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-1 text-xs peer-checked:border-blue-500 peer-checked:bg-white peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-disabled:opacity-45 dark:peer-checked:bg-slate-900">
                                    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${option.dot}`} />
                                    <strong className="text-slate-900 dark:text-white">{option.title}</strong>
                                </span>
                            </label>
                        ))}
                    </div>
                </fieldset>
                <div className="overflow-hidden rounded-xl border border-slate-200 border-l-4 border-l-blue-600 bg-white dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-700">
                        <label htmlFor="observation-capture-description" className="text-xs font-bold uppercase tracking-wide text-[#004ba8] dark:text-blue-300">Descripción</label>
                        <button type="button" aria-expanded={showSuggestions} onClick={() => setShowSuggestions(value => !value)}
                            className="min-h-10 rounded-full border border-blue-500 px-2.5 text-xs font-semibold text-[#004ba8] dark:text-blue-300">
                            Elegir de una lista
                        </button>
                    </div>
                    {showSuggestions && <ObservationDescriptionCatalog accountId={accountId}
                        onClose={() => setShowSuggestions(false)} onInsert={suggestion => {
                            const description = draft.description.trim() ? `${draft.description.trimEnd()}\n${suggestion}` : suggestion;
                            if (guardReportTextEdit(descriptionKind, draft.description, description)) onChange(value => ({ ...value, description }));
                        }} />}
                    <textarea id="observation-capture-description" rows={4} value={draft.description}
                        aria-describedby="observation-capture-description-count" aria-invalid={descriptionInvalid || undefined}
                        onChange={event => {
                            const description = event.target.value;
                            if (guardReportTextEdit(descriptionKind, draft.description, description)) onChange(value => ({ ...value, description }));
                        }}
                        placeholder="¿Qué encontraste y dónde?" className="block w-full resize-y bg-transparent px-3 py-2 text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600" />
                    <div className="px-3 pb-2">
                        <ReportTextFeedback id="observation-capture-description-count" kind={descriptionKind} value={draft.description} saved={savedDescription} />
                    </div>
                </div>
                {!informative && (
                    <details className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900" open={recommendationInvalid || undefined}>
                        <summary className="cursor-pointer text-sm font-semibold">
                            Recomendación (opcional){recommendationInvalid ? ' · Requiere ajuste' : ''}
                        </summary>
                        <label htmlFor="observation-capture-recommendation" className="sr-only">Recomendación del hallazgo</label>
                        <textarea id="observation-capture-recommendation" rows={3} value={recommendation}
                            aria-describedby="observation-capture-recommendation-count" aria-invalid={recommendationInvalid || undefined}
                            onChange={event => {
                                const value = event.target.value;
                                if (guardReportTextEdit('observationRecommendation', recommendation, value)) onChange(previous => ({ ...previous, recommendation: value }));
                            }}
                            className="input mt-2 w-full" />
                        <ReportTextFeedback id="observation-capture-recommendation-count" kind="observationRecommendation" value={recommendation} saved={draft.observation?.recommendation} />
                    </details>
                )}
            </fieldset>
            <footer className="sticky -bottom-3 z-10 sm:bottom-0 sm:rounded-b-2xl border-t border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900 sm:px-4">
                <p role="status" className="mb-1.5 text-center text-xs text-slate-600 dark:text-slate-300">
                    {picker.receiving ? 'Guardando foto en este teléfono…'
                        : draftStatus === 'saving' ? 'Guardando borrador en este teléfono…'
                            : descriptionInvalid || recommendationInvalid ? 'Ajusta el texto marcado para grabar. Tu borrador se conserva.'
                                : !canSave ? informative ? 'Adjunta una foto para grabar la evidencia informativa.' : 'Escribe una descripción para grabar el hallazgo.'
                                    : draftStatus === 'saved' ? 'Borrador guardado en este teléfono.' : ''}
                </p>
                <button type="submit" disabled={picker.receiving || saving || !canSave}
                    className="min-h-12 w-full rounded-xl bg-[#0960da] px-3 py-2 text-base font-bold text-white hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-55">
                    {saving ? 'Guardando en este equipo…' : 'Grabar'}
                </button>
            </footer>
        </form>
    );
}

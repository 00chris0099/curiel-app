import { useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react';
import { ArrowLeft, Camera, Images, PencilLine, RotateCw, Star, type LucideIcon } from 'lucide-react';
import { InspectionCamera } from '../../components/InspectionCamera';
import { useCapturePreview } from '../../hooks/useCapturePreview';
import type { CapturePriority, ObservationCaptureDraft } from '../../services/observationCapture.service';
import { photoGalleryAccept, unrotatePhotoPoint } from '../../utils/inspectionPhotoInput';
import { downloadPhotoCopy } from '../../utils/unsavedPhotos';
import { ObservationDescriptionCatalog } from './ObservationDescriptionCatalog';

const priorities: { value: CapturePriority; title: string; hint: string; dot: string }[] = [
    { value: 'informativa', title: 'Informativa', hint: 'Sin acción', dot: 'bg-slate-400' },
    { value: 'leve', title: 'Baja', hint: 'Normal', dot: 'bg-emerald-500' },
    { value: 'media', title: 'Media', hint: 'Prioritaria', dot: 'bg-amber-500' },
    { value: 'alta', title: 'Grave', hint: 'Inmediata', dot: 'bg-rose-500' },
];

type Props = {
    accountId: string;
    areaName: string;
    draft: ObservationCaptureDraft;
    storedPreview?: string;
    saving: boolean;
    draftStatus?: 'idle' | 'saving' | 'saved' | 'error';
    online: boolean;
    pendingCount: number;
    syncing: boolean;
    onSync: () => void;
    onChange: (transform: (value: ObservationCaptureDraft) => ObservationCaptureDraft) => Promise<boolean>;
    onSave: (event: FormEvent<HTMLFormElement>) => void;
    onClose: () => void;
};

function PhotoTool({ name, icon: Icon, onClick, disabled, active }: {
    name: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; active?: boolean;
}) {
    return (
        <button type="button" onClick={onClick} disabled={disabled} aria-pressed={active}
            className={`flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-[11px] font-semibold leading-tight focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-45 ${active
                ? 'border-blue-500 bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100'
                : 'border-slate-200 bg-white text-[#004ba8] hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300'}`}>
            <Icon aria-hidden="true" className={`size-5 ${active && name === 'Principal' ? 'fill-amber-400 text-amber-600' : ''}`} />
            {name}
        </button>
    );
}

export function ObservationCaptureEditor({ accountId, areaName, draft, storedPreview, saving, draftStatus, online, pendingCount, syncing,
    onSync, onChange, onSave, onClose }: Props) {
    const camera = useRef<HTMLInputElement>(null);
    const gallery = useRef<HTMLInputElement>(null);
    const [marking, setMarking] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [cameraOpen, setCameraOpen] = useState(false);
    const { url: thumbnail, loading } = useCapturePreview(draft.file, !draftStatus || draftStatus === 'saved');
    const preview = draft.file ? thumbnail : storedPreview;
    const turns = draft.turns ?? 0;
    const marks = draft.marks ?? [];
    const priority = draft.priority ?? 'informativa';
    const canSave = priority === 'informativa' ? Boolean(draft.file || draft.informativePhoto) : Boolean(draft.observation || draft.description.trim().length >= 2);

    const accept = (file: File) => {
        if (saving || (draft.file && draft.file !== file && !window.confirm('¿Reemplazar la captura sin guardar? La descripción se conserva.'))) return Promise.resolve(false);
        setMarking(false);
        return onChange(value => value.file === file ? value : { ...value, file, turns: 0, marks: [] });
    };

    const pick = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void accept(file);
    };

    const addMark = (event: MouseEvent<HTMLButtonElement>) => {
        if (!marking || !draft.file) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const point = event.detail === 0 ? { x: 0.5, y: 0.5 } : {
            x: Math.min(.95, Math.max(.05, (event.clientX - rect.left) / rect.width)),
            y: Math.min(.95, Math.max(.05, (event.clientY - rect.top) / rect.height)),
        };
        onChange(value => ({ ...value, marks: [...(value.marks ?? []), unrotatePhotoPoint(point, turns)].slice(0, 8) }));
    };

    return (
        <form onSubmit={onSave} className="relative space-y-3 rounded-2xl border border-slate-200 bg-[#f1f6fd] dark:border-slate-700 dark:bg-slate-950">
            <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-2xl bg-[#0654cc] px-3 py-2.5 text-white">
                <button type="button" onClick={onClose} disabled={saving} aria-label="Volver al área"
                    className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-left hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-white">
                    <ArrowLeft aria-hidden="true" className="size-5 shrink-0" />
                        <span><span className="block font-semibold">{draft.informativePhoto ? 'Editar foto informativa' : draft.observation ? 'Editar observación' : 'Nueva observación'}</span>
                        <span className="block text-xs text-blue-100">{areaName}</span></span>
                </button>
                <button type="button" onClick={onSync} disabled={!online || syncing || !pendingCount}
                    aria-label="Sincronizar cambios guardados"
                    className="min-h-9 rounded-full border border-blue-200/40 bg-blue-800 px-2.5 text-xs font-medium disabled:opacity-85">
                    {syncing ? 'Sincronizando…' : !online ? 'Sin conexión' : pendingCount ? `${pendingCount} por sincronizar ↻` : 'En línea'}
                </button>
            </header>
            <p role="status" className="min-h-4 px-3 text-xs text-slate-600 dark:text-slate-300">
                {draftStatus === 'saving' ? 'Guardando borrador en este teléfono…'
                    : draftStatus === 'saved' ? 'Borrador guardado en este teléfono.' : ''}
            </p>
            <fieldset disabled={saving} className="min-w-0 space-y-3 px-2.5 sm:px-4">
                <legend className="sr-only">Foto, prioridad y descripción</legend>
                <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} />
                <input ref={gallery} type="file" accept={photoGalleryAccept} className="hidden" onChange={pick} />
                {cameraOpen && <InspectionCamera onPhoto={accept} onClose={() => setCameraOpen(false)} onFallback={() => {
                    setCameraOpen(false);
                    camera.current?.click();
                }} />}
                <div className="grid grid-cols-[minmax(0,1fr)_4.55rem] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_6rem] sm:gap-3">
                    <div className="relative grid min-h-64 max-h-[25rem] aspect-[4/5] place-items-center overflow-hidden rounded-xl bg-slate-900 text-white sm:aspect-[4/3]">
                        {preview ? (
                            <button type="button" onClick={addMark} disabled={!marking || marks.length >= 8}
                                aria-label="Poner una marca sobre la foto" className={`relative grid max-w-full place-items-center rounded-md ${marking ? 'cursor-crosshair ring-2 ring-white' : ''}`}
                                style={{ transform: `rotate(${turns * 90}deg) scale(${turns % 2 ? .69 : 1})` }}>
                                <img src={preview} alt="Vista previa de la evidencia" decoding="async" draggable={false}
                                    className="block max-h-[21rem] w-auto max-w-full object-contain" />
                                {marks.map((point, index) => (
                                    <span key={index} aria-hidden="true" className="pointer-events-none absolute aspect-square w-[9%] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-rose-500 ring-1 ring-white"
                                        style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} />
                                ))}
                            </button>
                        ) : <p role="status" className="max-w-56 px-4 text-center text-sm text-slate-200">
                            {draft.file ? loading ? 'Preparando vista previa…' : 'Sin vista previa. Aún puedes guardar el archivo.'
                                : 'Toma una foto o elígela de la galería.'}
                        </p>}
                        {draft.file && <button type="button" aria-label="Quitar foto del borrador"
                            className="absolute right-2 top-2 grid size-11 place-items-center rounded-full bg-slate-950/80 text-xl text-white hover:bg-slate-900"
                            onClick={() => {
                                if (!window.confirm('¿Quitar la foto del borrador? La descripción se conserva.')) return;
                                setMarking(false);
                                onChange(value => ({ ...value, file: null, marks: [], turns: 0, isMain: false }));
                            }}>×</button>}
                    </div>
                    <div className="space-y-1.5" aria-label="Herramientas de foto">
                        <PhotoTool name="Cámara" icon={Camera} onClick={() => setCameraOpen(true)} disabled={cameraOpen || Boolean(draft.informativePhoto)} />
                        <PhotoTool name="Galería" icon={Images} onClick={() => gallery.current?.click()} disabled={cameraOpen || Boolean(draft.informativePhoto)} />
                        <PhotoTool name="Marcar" icon={PencilLine} onClick={() => setMarking(value => !value)} disabled={!draft.file || !thumbnail} active={marking} />
                        <PhotoTool name="Girar" icon={RotateCw} onClick={() => onChange(value => ({ ...value, turns: ((value.turns ?? 0) + 1) % 4 }))} disabled={!draft.file} />
                        <PhotoTool name="Principal" icon={Star} onClick={() => onChange(value => ({ ...value, isMain: !value.isMain }))} disabled={!draft.file && !draft.informativePhoto} active={Boolean(draft.isMain)} />
                    </div>
                </div>
                {(marking || marks.length > 0 || turns > 0 || draft.file && !thumbnail && !loading) && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    {marking && <p>{marks.length === 8 ? 'Máximo de ocho marcas.' : 'Toca la foto para señalar un punto.'}</p>}
                    {marks.length > 0 && <button type="button" className="btn btn-secondary min-h-10"
                        onClick={() => onChange(value => ({ ...value, marks: marks.slice(0, -1) }))}>Deshacer marca</button>}
                    {draft.file && <button type="button" className="btn btn-secondary min-h-10"
                        onClick={() => draft.file && downloadPhotoCopy(draft.file, draft.file.name)}>Guardar original</button>}
                </div>}
                <fieldset className="min-w-0">
                    <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">Prioridad</legend>
                    <div className="grid grid-cols-2 gap-1.5 min-[375px]:grid-cols-4">
                        {priorities.map(option => (
                            <label key={option.value} className="cursor-pointer">
                                <input type="radio" name="capture-priority" className="peer sr-only"
                                    disabled={Boolean(draft.informativePhoto) || option.value === 'informativa' && Boolean(draft.observation)}
                                    checked={priority === option.value || option.value === 'alta' && priority === 'critica'}
                                    onChange={() => onChange(value => ({ ...value, priority: option.value }))} />
                                <span className="flex min-h-12 items-start gap-1 rounded-lg border border-transparent p-1.5 text-xs peer-checked:border-blue-300 peer-checked:bg-white peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-disabled:opacity-45 dark:peer-checked:bg-slate-900">
                                    <span aria-hidden="true" className={`mt-1 size-2 shrink-0 rounded-full ${option.dot}`} />
                                    <span><strong className="block text-slate-900 dark:text-white">{option.title}</strong>
                                        <span className="text-slate-600 dark:text-slate-300">{option.hint}</span></span>
                                </span>
                            </label>
                        ))}
                    </div>
                    {priority === 'critica' && <p className="mt-1 text-xs font-medium text-rose-700 dark:text-rose-300">Se conserva la clasificación crítica del hallazgo.</p>}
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
                            onChange(value => ({ ...value, description: value.description.trim() ? `${value.description.trimEnd()}\n${suggestion}` : suggestion }));
                        }} />}
                    <textarea id="observation-capture-description" rows={4} value={draft.description}
                        onChange={event => { const description = event.target.value; onChange(value => ({ ...value, description })); }}
                        placeholder="¿Qué encontraste y dónde?" className="block w-full resize-y bg-transparent px-3 py-2 text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600" />
                </div>
            </fieldset>
            <footer className="sticky bottom-0 z-10 rounded-b-2xl border-t border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900 sm:px-4">
                {!canSave && <p className="mb-1.5 text-center text-xs text-slate-600 dark:text-slate-300">
                    {priority === 'informativa' ? 'Adjunta una foto para grabar la evidencia informativa.' : 'Escribe una descripción para grabar el hallazgo.'}
                </p>}
                <button type="submit" disabled={cameraOpen || saving || !canSave}
                    className="min-h-12 w-full rounded-xl bg-[#0960da] px-3 py-2 text-base font-bold text-white hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-55">
                    {saving ? 'Guardando en este equipo…' : 'Grabar'}
                </button>
            </footer>
        </form>
    );
}

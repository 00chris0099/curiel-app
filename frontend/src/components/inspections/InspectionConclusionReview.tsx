import { useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../api/axios';
import inspectionService from '../../services/inspection.service';
import type { InspectionConclusionDraft } from '../../types';
import { reportTextState } from '../../utils/reportTextLimits';
import { AutoResizeTextarea } from '../AutoResizeTextarea';
import { ReportTextFeedback } from '../ReportTextFeedback';

interface Props {
    inspectionId: string;
    online: boolean;
    canReview: boolean;
    onSaved: () => void;
}

export function InspectionConclusionReview({ inspectionId, online, canReview, onSaved }: Props) {
    const [draft, setDraft] = useState<InspectionConclusionDraft>();
    const [edited, setEdited] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const inFlight = useRef<AbortController | undefined>(undefined);
    const editing = edited !== null;

    useEffect(() => () => inFlight.current?.abort(), [inspectionId]);

    useEffect(() => {
        if (!online || busy) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            try {
                const result = await inspectionService.getConclusionDraft(inspectionId, controller.signal);
                if (controller.signal.aborted) return;
                setDraft(result);
                if (result.status !== 'ready' && !editing) timer = setTimeout(() => { void poll(); }, 5000);
            } catch (err) {
                if (!controller.signal.aborted) setError(getApiErrorMessage(err, 'No se pudo consultar la conclusión.'));
            }
        };
        if (!editing || refresh) void poll();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [inspectionId, online, busy, refresh, editing]);

    const run = async (save: boolean) => {
        if (!online || !draft || inFlight.current) return;
        const request = new AbortController();
        inFlight.current = request;
        setBusy(true);
        setError('');
        try {
            const result = save
                ? await inspectionService.saveReviewedConclusion(inspectionId, draft.revision,
                    edited ?? (draft.currentConclusion || draft.suggestedConclusion), request.signal)
                : await inspectionService.prepareConclusionDraft(inspectionId, request.signal);
            if (request.signal.aborted) return;
            setDraft(result);
            if (save) { setEdited(null); onSaved(); }
        } catch (err) {
            if (!request.signal.aborted) setError(getApiErrorMessage(err, 'No se pudo confirmar la operación. Consulta el estado antes de reintentar.'));
        } finally {
            inFlight.current = undefined;
            if (!request.signal.aborted) setBusy(false);
        }
    };

    const text = edited ?? (draft?.currentConclusion || draft?.suggestedConclusion || '');
    const invalid = reportTextState('conclusion', text, draft?.currentConclusion).invalid;

    return (
        <section aria-label="Conclusiones del informe" className="card space-y-3 text-sm">
            <h2 className="font-semibold">Conclusiones del informe</h2>
            <p role="status" className="text-gray-600 dark:text-gray-300">
                {!online ? 'Conéctate para revisar o guardar las conclusiones.' : !draft ? (error ? 'Propuesta no disponible.' : 'Consultando la propuesta…')
                    : draft.reviewed ? 'Conclusión revisada guardada en el informe.'
                    : draft.status !== 'ready' ? 'Preparando la propuesta. Ya puedes usar el resumen local o abrir el PDF.'
                    : draft.source === 'ai' ? 'Conclusión redactada con IA a partir de las observaciones. Revísala antes de aprobar.'
                    : 'Resumen automático de las observaciones. Puedes editarlo antes de aprobar.'}
            </p>
            {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-red-700 dark:text-red-300">
                <p>{error}</p>
                <button type="button" disabled={!online || busy} className="btn btn-secondary min-h-11"
                    onClick={() => { setError(''); setRefresh(value => value + 1); }}>Consultar estado</button>
            </div>}
            {draft && <>
                {canReview ? <>
                    <label className="block font-medium" htmlFor="reviewed-inspection-conclusion">Conclusión general</label>
                    <AutoResizeTextarea id="reviewed-inspection-conclusion" className="input" minHeightClass="!min-h-[96px]" value={text}
                        reportTextKind="conclusion" disabled={!online || busy}
                        aria-describedby="reviewed-inspection-conclusion-count" aria-invalid={invalid} onChange={setEdited} />
                    <ReportTextFeedback id="reviewed-inspection-conclusion-count" kind="conclusion" value={text} saved={draft.currentConclusion} />
                    <p className="text-gray-600 dark:text-gray-300">Al guardar, la conclusión pasa a la siguiente versión del PDF.</p>
                    <div className="flex flex-wrap gap-2">
                        {draft.canPrepare && <button type="button" className="btn btn-secondary min-h-11" disabled={!online || busy || !!error}
                            onClick={() => { void run(false); }}>Redactar con IA</button>}
                        <button type="button" className="btn btn-secondary min-h-11" disabled={!online || busy || text === draft.suggestedConclusion}
                            onClick={() => setEdited(draft.suggestedConclusion)}>Usar resumen propuesto</button>
                        <button type="button" className="btn btn-primary min-h-11" disabled={!online || busy || !!error || invalid || !text.trim()}
                            onClick={() => { void run(true); }}>{busy ? 'Procesando…' : 'Guardar revisión'}</button>
                    </div>
                </> : <p className="whitespace-pre-wrap">{text}</p>}
            </>}
        </section>
    );
}

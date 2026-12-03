import { memo } from 'react';
import { AutoResizeTextarea } from '../../components/AutoResizeTextarea';
import { ReportTextFeedback } from '../../components/ReportTextFeedback';
import { reportTextState } from '../../utils/reportTextLimits';
import type { SummaryFormState } from './executionTypes';

type ModuleConsideracionesProps = {
    summaryForm: SummaryFormState;
    savedConclusion?: string | null;
    savedRecommendations?: string | null;
    busyAction: string | null;
    canEdit: boolean;
    onSummaryChange: (updater: (current: SummaryFormState) => SummaryFormState) => void;
    onSaveSummary: () => void;
};

export const ModuleConsideraciones = memo(({
    summaryForm,
    savedConclusion,
    savedRecommendations,
    busyAction,
    canEdit,
    onSummaryChange,
    onSaveSummary,
}: ModuleConsideracionesProps) => {
    const conclusionInvalid = reportTextState('conclusion', summaryForm.generalConclusion, savedConclusion).invalid;
    const recommendationsInvalid = reportTextState('finalRecommendations', summaryForm.finalRecommendations, savedRecommendations).invalid;
    return (
    <div className="space-y-3">
        <label htmlFor="inspection-conclusion" className="text-sm font-semibold">Conclusión general (opcional)</label>
        <AutoResizeTextarea id="inspection-conclusion" reportTextKind="conclusion"
            value={summaryForm.generalConclusion}
            onChange={(value) => onSummaryChange((current) => ({ ...current, generalConclusion: value }))}
            placeholder="Si la dejas vacía, se preparará un resumen con las observaciones sincronizadas."
            disabled={!canEdit}
            aria-describedby="inspection-conclusion-count" aria-invalid={conclusionInvalid}
        />
        <ReportTextFeedback id="inspection-conclusion-count" kind="conclusion" value={summaryForm.generalConclusion} saved={savedConclusion} />

        <details className="rounded-xl border border-slate-200 p-3 dark:border-slate-700" open={recommendationsInvalid || undefined}>
            <summary className="cursor-pointer text-sm font-semibold">Recomendaciones finales (opcional)</summary>
            <label htmlFor="inspection-recommendations" className="sr-only">Recomendaciones finales</label>
            <AutoResizeTextarea id="inspection-recommendations" value={summaryForm.finalRecommendations} reportTextKind="finalRecommendations"
                onChange={(value) => onSummaryChange(current => ({ ...current, finalRecommendations: value }))}
                disabled={!canEdit} minHeightClass="!min-h-[120px]" className="mt-2"
                aria-describedby="inspection-recommendations-count" aria-invalid={recommendationsInvalid} />
            <ReportTextFeedback id="inspection-recommendations-count" kind="finalRecommendations" value={summaryForm.finalRecommendations} saved={savedRecommendations} />
        </details>

        {canEdit && (
            <button
                type="button"
                onClick={onSaveSummary}
                className="btn btn-primary flex items-center gap-2"
                disabled={busyAction === 'save-summary' || conclusionInvalid || recommendationsInvalid}
            >
                {busyAction === 'save-summary' ? (
                    <><span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Guardando...</>
                ) : (
                    <>Guardar</>
                )}
            </button>
        )}
    </div>
    );
});
ModuleConsideraciones.displayName = 'ModuleConsideraciones';

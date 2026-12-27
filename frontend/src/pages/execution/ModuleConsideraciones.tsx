import { memo } from 'react';
import { AutoResizeTextarea } from '../../components/AutoResizeTextarea';
import { ReportTextFeedback } from '../../components/ReportTextFeedback';
import { reportTextState } from '../../utils/reportTextLimits';
import type { SummaryFormState } from './executionTypes';

type ModuleConsideracionesProps = {
    summaryForm: SummaryFormState;
    savedConclusion?: string | null;
    busyAction: string | null;
    canEdit: boolean;
    onSummaryChange: (updater: (current: SummaryFormState) => SummaryFormState) => void;
    onSaveSummary: () => void;
};

export const ModuleConsideraciones = memo(({
    summaryForm,
    savedConclusion,
    busyAction,
    canEdit,
    onSummaryChange,
    onSaveSummary,
}: ModuleConsideracionesProps) => {
    const conclusionInvalid = reportTextState('conclusion', summaryForm.generalConclusion, savedConclusion).invalid;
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

        {canEdit && (
            <button
                type="button"
                onClick={onSaveSummary}
                className="btn btn-primary flex items-center gap-2"
                disabled={busyAction === 'save-summary' || conclusionInvalid}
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

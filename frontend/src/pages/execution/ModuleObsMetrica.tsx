import { memo } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import { AutoResizeTextarea } from '../../components/AutoResizeTextarea';
import { ReportTextFeedback } from '../../components/ReportTextFeedback';
import type { InspectionArea } from '../../types';
import { calculateWallMeasurement, isWallArea, wallLimitPercent, wallMeasurementMessage, wallPercentage } from '../../utils/wallMeasurements';
import { reportTextState } from '../../utils/reportTextLimits';

type ModuleObsMetricaProps = {
    areas: InspectionArea[];
    totalSquareMeters?: number | string | null;
    historical?: boolean;
    registeredTotal?: number | null;
    automaticNote: string;
    metricNotes: string;
    savedMetricNotes?: string | null;
    hasUnsavedChanges: boolean;
    canEdit: boolean;
    onChange: (text: string) => void;
    onSaveMetric: () => void;
};

export const ModuleObsMetrica = memo(({
    areas,
    totalSquareMeters,
    historical,
    registeredTotal,
    automaticNote,
    metricNotes,
    savedMetricNotes,
    hasUnsavedChanges,
    canEdit,
    onChange,
    onSaveMetric,
}: ModuleObsMetricaProps) => {

    const measurement = calculateWallMeasurement(totalSquareMeters, areas);
    const metricNotesInvalid = reportTextState('metricNotes', metricNotes, savedMetricNotes).invalid;
    const storedWall = areas.find(area => isWallArea(area.name))?.calculatedAreaM2;
    const historicalTotal = registeredTotal ?? areas.reduce((sum, area) => sum + Number(area.calculatedAreaM2 ?? 0), 0);
    const murosYVanosPercentage = historical
        ? storedWall != null && historicalTotal > 0 ? storedWall / historicalTotal * 100 : null
        : wallPercentage(measurement);
    const exceeded = murosYVanosPercentage !== null && murosYVanosPercentage > wallLimitPercent;

    // An empty note means "automatic": the text follows the measurements until someone edits it.
    const automatic = Boolean(automaticNote) && !hasUnsavedChanges && !metricNotes.trim();
    const shown = automatic ? automaticNote : metricNotes;
    const stated = shown.match(/representan el (\d+(?:[.,]\d+)?)\s*%/)?.[1].replace(',', '.');
    const outdated = !historical && murosYVanosPercentage !== null && stated !== undefined
        && Number(stated).toFixed(2) !== murosYVanosPercentage.toFixed(2);

    return (
        <div className="space-y-3">
            {!historical && measurement.state !== 'ready' && <p role="status" className="text-sm">{wallMeasurementMessage(measurement)}</p>}
            {murosYVanosPercentage !== null && (
                <div className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${
                    exceeded
                        ? 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400'
                        : 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400'
                }`}>
                    <CustomIcon name="ruler" size="xs" tone={exceeded ? 'rose' : 'sage'} />
                    <span className="font-medium">Muros y vanos: {murosYVanosPercentage.toFixed(2)}% del total</span>
                    <span className="text-xs">({exceeded ? `Supera el ${wallLimitPercent}%` : `Dentro del ${wallLimitPercent}%`})</span>
                </div>
            )}
            <div className="flex items-center justify-between">
                <label htmlFor="inspection-metric-notes" className="text-sm text-gray-600 dark:text-gray-400">
                    Observaciones métricas para el informe.
                </label>
            </div>
            <AutoResizeTextarea
                id="inspection-metric-notes"
                reportTextKind="metricNotes"
                value={shown}
                onChange={onChange}
                placeholder="Escribe las observaciones métricas aquí..."
                disabled={!canEdit}
                aria-describedby="inspection-metric-notes-count"
                aria-invalid={metricNotesInvalid}
            />
            <ReportTextFeedback id="inspection-metric-notes-count" kind="metricNotes" value={shown} saved={savedMetricNotes} />
            {automatic && <p className="text-xs text-gray-600 dark:text-gray-300">Texto automático: cambia solo cuando cambian las medidas. Puedes editarlo.</p>}
            {outdated && <p role="alert" className="text-sm text-amber-800 dark:text-amber-200">Las medidas cambiaron: ahora es {murosYVanosPercentage.toFixed(2)}%. Corrige el texto o vuelve al automático.</p>}
            {canEdit && (
                <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-secondary" disabled={!hasUnsavedChanges || metricNotesInvalid} onClick={onSaveMetric}>
                    Guardar nota
                </button>
                {automaticNote && !automatic && metricNotes !== automaticNote &&
                    <button type="button" className="btn btn-secondary" onClick={() => onChange(automaticNote)}>Usar texto automático</button>}
                </div>
            )}
        </div>
    );
});
ModuleObsMetrica.displayName = 'ModuleObsMetrica';

import { memo, useMemo } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import { AutoResizeTextarea } from '../../components/AutoResizeTextarea';
import { ReportTextFeedback } from '../../components/ReportTextFeedback';
import type { InspectionArea } from '../../types';
import { calculateWallMeasurement, isWallArea, wallMeasurementMessage } from '../../utils/wallMeasurements';
import { reportTextState } from '../../utils/reportTextLimits';

type ModuleObsMetricaProps = {
    areas: InspectionArea[];
    totalSquareMeters?: number | string | null;
    historical?: boolean;
    registeredTotal?: number | null;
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
        : measurement.state === 'ready' ? measurement.difference! / measurement.total! * 100 : null;

    const formalText = useMemo(() => {
        if (murosYVanosPercentage === null) {
            return '';
        }
        const pct = murosYVanosPercentage.toFixed(1);
        if (murosYVanosPercentage <= 12) {
            return `Cumple el área total del departamento con ${pct}% de muros y vanos, es aceptable.`;
        } else {
            return `El área total del departamento presenta ${pct}% de muros y vanos, supera el límite aceptable del 12%. Se recomienda revisar la distribución espacial.`;
        }
    }, [murosYVanosPercentage]);

    return (
        <div className="space-y-3">
            {!historical && measurement.state !== 'ready' && <p role="status" className="text-sm">{wallMeasurementMessage(measurement)}</p>}
            {murosYVanosPercentage !== null && (
                <div className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${
                    murosYVanosPercentage > 12
                        ? 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400'
                        : 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400'
                }`}>
                    <CustomIcon name="ruler" size="xs" tone={murosYVanosPercentage > 12 ? 'rose' : 'sage'} />
                    <span className="font-medium">Muros y vanos: {murosYVanosPercentage.toFixed(1)}% del total</span>
                    <span className="text-xs opacity-75">({murosYVanosPercentage > 12 ? 'Fuera de rango' : 'Dentro de parámetros'})</span>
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
                value={metricNotes}
                onChange={onChange}
                placeholder={formalText || 'Escribe las observaciones métricas aquí...'}
                disabled={!canEdit}
                aria-describedby="inspection-metric-notes-count"
                aria-invalid={metricNotesInvalid}
            />
            <ReportTextFeedback id="inspection-metric-notes-count" kind="metricNotes" value={metricNotes} saved={savedMetricNotes} />
            {canEdit && (
                <button type="button" className="btn btn-secondary" disabled={!hasUnsavedChanges || metricNotesInvalid} onClick={onSaveMetric}>
                    Guardar nota
                </button>
            )}
        </div>
    );
});
ModuleObsMetrica.displayName = 'ModuleObsMetrica';

type MetricArea = { name: string; category?: string | null; calculatedAreaM2?: number | null };
export type WallMeasurement = {
    state: 'missing-total' | 'excess' | 'provisional' | 'ready';
    difference: number | null;
    measured: number;
    missing: number;
    total: number | null;
};

// Keep the calculation aligned with backend_legacy/src/utils/wallMeasurements.js.
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
export const isWallArea = (name: string) => normalize(name) === 'MUROS Y VANOS';

export function countsTowardArea(area: MetricArea) {
    if (isWallArea(area.name)) return false;
    const category = normalize(area.category ?? '');
    if (category === 'METRAJE DEL INMUEBLE') return true;
    if (category === 'ANEXO' || category === 'FUERA DE METRAJE') return false;
    return !/^(?:COCHERAS?|ESTACIONAMIENTOS?|GARAJES?|DEPOSITOS?)\b/.test(normalize(area.name));
}

export const metricCents = (value: number) => Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value))) * 100);

export function calculateWallMeasurement(total: number | string | null | undefined, areas: readonly MetricArea[]): WallMeasurement {
    const declared = total == null || (typeof total === 'string' && !total.trim()) ? NaN : Number(total);
    const totalCents = Number.isFinite(declared) && declared > 0 && declared <= 99_999_999.99 ? metricCents(declared) : 0;
    const included = areas.filter(countsTowardArea);
    let missing = 0;
    let measured = 0;
    for (const area of included) {
        const value = Number(area.calculatedAreaM2);
        if (area.calculatedAreaM2 == null || !Number.isFinite(value) || value <= 0) missing++;
        else measured += metricCents(value);
    }
    const difference = totalCents > 0 ? (totalCents - measured) / 100 : null;
    const state = difference === null ? 'missing-total' : difference <= 0 ? 'excess'
        : !included.length || missing > 0 ? 'provisional' : 'ready';
    return { state, difference, measured: measured / 100, missing, total: totalCents > 0 ? totalCents / 100 : null };
}

export function wallMeasurementMessage({ state, difference, measured, missing }: WallMeasurement) {
    const m2 = (value: number) => new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    if (state === 'missing-total') return 'Falta registrar el área total declarada del inmueble.';
    if (state === 'excess' && difference === 0) return 'Los ambientes ocupan toda el área declarada: no queda espacio para Muros y vanos. Revisa las medidas.';
    if (state === 'excess') return `Los ambientes superan el área declarada por ${m2(-difference!)} m². Revisa las medidas o el área declarada.`;
    if (state === 'provisional') return measured === 0 ? 'Pendiente: registra las medidas de los ambientes incluidos.'
        : `Provisional: ${m2(difference!)} m². Falta medir ${missing === 1 ? '1 ambiente' : `${missing} ambientes`}.`;
    return `Cálculo automático: ${m2(difference!)} m².`;
}

export const wallLimitPercent = 12;
export const wallPercentage = ({ state, difference, total }: WallMeasurement) =>
    state === 'ready' && difference !== null && total ? difference / total * 100 : null;

// Report wording. Keep aligned with backend_legacy/src/utils/wallMeasurements.js.
export function automaticMetricNote(measurement: WallMeasurement) {
    const percent = wallPercentage(measurement);
    return percent === null ? '' : 'Se midieron los ambientes del departamento y sus áreas se detallan en el cuadro. '
        + `Los muros y vanos representan el ${percent.toFixed(2)}% del área total, por lo que el área se encuentra ${percent > wallLimitPercent ? 'no conforme' : 'conforme'}.`;
}

export function areaMeasurement(length: number | null, width: number | null) {
    return length == null || width == null || !Number.isFinite(length) || !Number.isFinite(width)
        ? null : metricCents((metricCents(length) / 100) * (metricCents(width) / 100)) / 100;
}

// Keep the calculation aligned with frontend/src/utils/wallMeasurements.ts.
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
const isWallArea = (name) => normalize(name) === 'MUROS Y VANOS';

function countsTowardArea(area) {
    if (isWallArea(area.name)) return false;
    const category = normalize(area.category ?? '');
    if (category === 'METRAJE DEL INMUEBLE') return true;
    if (category === 'ANEXO' || category === 'FUERA DE METRAJE') return false;
    return !/^(?:COCHERAS?|ESTACIONAMIENTOS?|GARAJES?|DEPOSITOS?)\b/.test(normalize(area.name));
}

const metricCents = (value) => Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value))) * 100);

function calculateWallMeasurement(total, areas) {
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
    const state = difference === null ? 'missing-total' : difference < 0 ? 'excess'
        : !included.length || missing > 0 ? 'provisional' : 'ready';
    return { state, difference, measured: measured / 100, missing, total: totalCents > 0 ? totalCents / 100 : null };
}

function declaredSquareMeters(notes) {
    const match = notes?.match(/\[department-inspection-meta\]([\s\S]*?)\[\/department-inspection-meta\]/);
    if (!match) return null;
    try {
        const raw = JSON.parse(match[1])?.squareMeters;
        return typeof raw === 'number' || typeof raw === 'string' ? raw : null;
    } catch {
        return null;
    }
}

module.exports = { isWallArea, countsTowardArea, metricCents, calculateWallMeasurement, declaredSquareMeters };

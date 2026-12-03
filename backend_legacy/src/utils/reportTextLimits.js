const { AppError } = require('../middlewares/errorHandler');

// Keep aligned with frontend/src/utils/reportTextLimits.ts.
const reportTextLimits = {
    observationDescription: 500,
    observationRecommendation: 350,
    photoCaption: 250,
    conclusion: 1000,
    finalRecommendations: 1000,
    metricNotes: 1000,
};

const observationFields = { description: 'observationDescription', recommendation: 'observationRecommendation' };
const photoFields = { caption: 'photoCaption' };
const summaryFields = { generalConclusion: 'conclusion', finalRecommendations: 'finalRecommendations', metricNotes: 'metricNotes' };
const labels = {
    description: 'Descripción del hallazgo', recommendation: 'Recomendación del hallazgo', caption: 'Pie de foto',
    generalConclusion: 'Conclusión general', finalRecommendations: 'Recomendaciones finales', metricNotes: 'Nota métrica'
};
const normalizeReportText = value => (value ?? '').trim().replace(/\r\n?/g, '\n');

function reportTextIssues(fields, changes, current) {
    return Object.entries(fields).flatMap(([field, kind]) => {
        const value = changes[field];
        if (value == null) return [];
        if (typeof value !== 'string') throw new AppError(`${labels[field]} debe ser texto.`, 422, 'VALIDATION_ERROR');
        const text = normalizeReportText(value);
        if (current?.[field] != null && text === normalizeReportText(current[field])) return [];
        let count = text.length;
        for (const character of text) count -= character.length - 1;
        const limit = reportTextLimits[kind];
        return count > limit ? [{ field, limit, count, excess: count - limit }] : [];
    });
}

function assertReportTextLimits(fields, changes, current) {
    const issues = reportTextIssues(fields, changes, current);
    if (issues.length) {
        const { field, excess, limit } = issues[0];
        throw new AppError(`${labels[field]}: sobran ${excess} caracteres (máximo ${limit}). Corrige el texto para guardar.`, 422, 'REPORT_TEXT_TOO_LONG', issues);
    }
    // Some older clients send the entire form. Keep unchanged historical text byte-for-byte.
    for (const field of Object.keys(fields)) {
        if (typeof changes[field] === 'string' && typeof current?.[field] === 'string'
            && normalizeReportText(changes[field]) === normalizeReportText(current[field])) {
            changes[field] = current[field];
        }
    }
}

module.exports = { observationFields, photoFields, summaryFields, reportTextIssues, assertReportTextLimits, normalizeReportText };

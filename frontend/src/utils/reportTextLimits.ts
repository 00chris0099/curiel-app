// Keep aligned with backend_legacy/src/utils/reportTextLimits.js.
export const reportTextLimits = {
    observationDescription: 500,
    observationRecommendation: 350,
    photoCaption: 250,
    conclusion: 1000,
    finalRecommendations: 1000,
    metricNotes: 1000,
} as const;

export type ReportTextKind = keyof typeof reportTextLimits;
export const reportTextFields = {
    description: { kind: 'observationDescription', label: 'Descripción del hallazgo' },
    recommendation: { kind: 'observationRecommendation', label: 'Recomendación del hallazgo' },
    caption: { kind: 'photoCaption', label: 'Pie de foto' },
    generalConclusion: { kind: 'conclusion', label: 'Conclusión general' },
    finalRecommendations: { kind: 'finalRecommendations', label: 'Recomendaciones finales' },
    metricNotes: { kind: 'metricNotes', label: 'Nota métrica' },
} as const;
export type ReportTextField = keyof typeof reportTextFields;
export const summaryTextFields = ['generalConclusion', 'finalRecommendations', 'metricNotes'] as const;
export const reportTextErrorCode = 'REPORT_TEXT_TOO_LONG';

export const normalizeReportText = (value: string | null | undefined) => (value ?? '').trim().replace(/\r\n?/g, '\n');

export function reportTextState(kind: ReportTextKind, value: string | null | undefined, saved?: string | null) {
    const limit = reportTextLimits[kind];
    const text = normalizeReportText(value);
    let count = text.length;
    for (const character of text) count -= character.length - 1;
    const excess = Math.max(0, count - limit);
    const legacy = excess > 0 && saved != null && text === normalizeReportText(saved);
    return { count, limit, excess, legacy, invalid: excess > 0 && !legacy };
}

export function assertReportText(kind: ReportTextKind, value: string | null | undefined, field: string, saved?: string | null) {
    const { excess, limit, invalid } = reportTextState(kind, value, saved);
    if (invalid) throw new Error(`${field}: sobran ${excess} caracteres (máximo ${limit}).`);
}

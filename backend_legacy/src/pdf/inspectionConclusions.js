const { categories, isComputedMetricObservation } = require('./inspectionConclusionDraft');
const levels = {
    critica: ['Atención inmediata', 'grave', 'Grave'],
    alta: ['Atención inmediata', 'grave', 'Grave'],
    media: ['Requiere correcciones', 'media', 'Media'],
    leve: ['Detalles menores', 'baja', 'Baja'],
    informativa: ['Informativa', 'info_', 'Informativa'],
};
const severityOrder = ['critica', 'alta', 'media', 'leve', 'informativa'];
const severity = (value) => Object.hasOwn(levels, value) ? value : 'informativa';

function buildInspectionConclusions(sections, summary, evidence, highlights = [], observedOnly = false) {
    const counts = { grave: 0, media: 0, baja: 0, info_: 0 };
    const groups = new Map();
    let highest = 4;
    sections.forEach((section, index) => {
        const presentation = evidence.sections[index];
        let n = 0;
        const ordered = [...section.observations].sort((a, b) => severityOrder.indexOf(severity(a.severity)) - severityOrder.indexOf(severity(b.severity)));
        for (const obs of ordered) {
            const entry = presentation.detail[n++];
            if (observedOnly && isComputedMetricObservation(obs)) continue;
            const key = severity(obs.severity);
            const rank = severityOrder.indexOf(key);
            highest = Math.min(highest, rank);
            counts[levels[key][1]]++;
            if (key === 'informativa') continue;
            const group = Object.hasOwn(categories, obs.type) ? categories[obs.type] : categories.otro;
            if (!groups.has(group)) groups.set(group, { name: group, rank, references: [], items: [] });
            const item = groups.get(group);
            item.rank = Math.min(item.rank, rank);
            item.items.push({ rank, area: section.title, text: String(obs.description ?? '').trim() || String(obs.title ?? '').trim() });
            item.references.push({ target: entry.id, label: entry.label });
        }
        counts.info_ += section.areaPhotos.length + (section.mainPhoto ? 1 : 0);
    });
    return {
        status: highest < 4 ? levels[severityOrder[highest]] : ['Sin hallazgos que requieran acción registrados', 'info_'],
        counts,
        groups: [...groups.values()].sort((a, b) => a.rank - b.rank)
            .map(group => ({ ...group, status: levels[severityOrder[group.rank]],
                highlights: highlights.filter(item => item.category === group.name) })),
        limitation: 'Las conclusiones corresponden a los puntos revisados y a las condiciones observadas el día de la inspección.',
        conclusion: String(summary?.generalConclusion ?? '').trim() || 'No se registró una conclusión general.',
        complementary: evidence.closingRecommendations(String(summary?.finalRecommendations ?? '').split(/\n+/).map(line => line.trim()).filter(Boolean)),
    };
}

const highlightText = item => `${item.priority}: ${item.fact}${item.action ? ` · Recomendación registrada: ${item.action}` : ''}`;

module.exports = { buildInspectionConclusions, highlightText };

const { createHash } = require('node:crypto');

const categories = Object.freeze({
    electrico: 'Instalaciones eléctricas', sanitario: 'Instalaciones sanitarias',
    humedad: 'Humedad y filtraciones', acabados: 'Acabados de arquitectura',
    carpinteria: 'Carpintería', estructura: 'Estructura y muros', seguridad: 'Seguridad', otro: 'Otros hallazgos',
});
const priorityLabels = ['Prioritario', 'A corregir', 'Detalles menores'];
const priorities = { critica: 0, alta: 0, media: 1, leve: 2 };
const fieldSelection = { id: true, areaId: true, type: true, severity: true, status: true, title: true, description: true, recommendation: true };
const text = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const categoryOf = item => Object.hasOwn(categories, item.type) ? item.type : 'otro';
const priorityOf = item => Object.hasOwn(priorities, item.severity) ? priorities[item.severity] : null;
const evidenceOf = item => text(item.description) || text(item.title);
const isComputedMetricObservation = item => item.type === 'estructura'
    && ['Superficie de muros y vanos fuera de rango', 'Superficie de muros y vanos dentro de parámetros'].includes(item.title)
    && text(item.description).startsWith('El área de muros y vanos representa el ');
const asSentences = (value, limit) => {
    if (value.length <= limit) return value;
    const complete = value.slice(0, limit).match(/^.*[.!?](?=\s)/u)?.[0];
    return complete && complete.length >= 35 ? complete : '';
};

function buildConclusionEvidence(observations) {
    const ordered = observations.filter(item => !isComputedMetricObservation(item)).sort((a, b) => a.id.localeCompare(b.id));
    const sourceVersion = createHash('sha256').update(JSON.stringify(['conclusion-1', ordered.map(item =>
        Object.keys(fieldSelection).map(field => item[field] ?? null))])).digest('hex');
    const groups = new Map();
    for (const item of ordered) {
        const priority = priorityOf(item);
        if (priority === null) continue;
        const category = categoryOf(item);
        const key = `${category}:${priority}`;
        const group = groups.get(key) ?? { category, priority, candidates: [] };
        const fact = asSentences(evidenceOf(item), 500);
        if (fact && !group.candidates.some(candidate => candidate.fact === fact)) {
            const action = asSentences(text(item.recommendation), 350);
            group.candidates.push({ id: item.id, fact, action: action !== fact ? action : '', severity: item.severity });
        }
        groups.set(key, group);
    }
    const buckets = [...groups.values()].sort((a, b) => a.priority - b.priority || a.category.localeCompare(b.category));
    let alias = 0;
    for (const bucket of buckets) {
        bucket.candidates.sort((a, b) => Number(b.severity === 'critica') - Number(a.severity === 'critica'));
        bucket.candidates = bucket.candidates.slice(0, 3).map(candidate => ({ ...candidate, alias: `H${++alias}` }));
    }
    return { sourceVersion, buckets, general: generalConclusion(buckets) };
}

function generalConclusion(buckets) {
    if (!buckets.length) return 'No se registraron hallazgos que requieran acción en los puntos revisados. Esto no acredita la conformidad de elementos no evaluados.';
    const label = ['Atención inmediata en', 'Correcciones en', 'Detalles menores en'];
    const highestByCategory = new Map();
    for (const { category, priority } of buckets) {
        if (!highestByCategory.has(category)) highestByCategory.set(category, priority);
    }
    const lines = label.flatMap((lead, priority) => {
        const affected = [...highestByCategory].filter(([, rank]) => rank === priority)
            .map(([key]) => categories[key].toLocaleLowerCase('es'));
        return affected.length ? [`${lead} ${new Intl.ListFormat('es').format(affected)}.`] : [];
    });
    return `Según lo observado durante la inspección: ${lines.join(' ')}`;
}

// The provider receives only the technical findings. Names, addresses, emails and phones recorded in the inspection are masked.
function safeProviderInput(evidence, privateValues = []) {
    const words = [...new Set(privateValues.flatMap(value => text(value).split(/[^\p{L}\p{N}]+/u)).filter(word => word.length > 2))];
    const pattern = words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
    const mask = value => {
        const clean = value.replace(/\S+@\S+/gu, '[dato]').replace(/\+?\d(?:[\s().-]*\d){6,}/gu, '[dato]');
        return pattern ? clean.replace(pattern, '[dato]') : clean;
    };
    return evidence.buckets.map(bucket => ({
        sistema: categories[bucket.category], prioridad: priorityLabels[bucket.priority],
        observaciones: bucket.candidates.map(candidate => mask(candidate.fact)),
    }));
}

// A written conclusion is only accepted when it stays short and adds no figures or recommendations.
function parseProviderConclusion(content, projection) {
    if (typeof content !== 'string' || content.length > 2500) return null;
    let written;
    try { written = JSON.parse(content.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/iu, '$1'))?.conclusion; } catch { return null; }
    if (typeof written !== 'string') return null;
    const conclusion = text(written);
    if (conclusion.length < 40 || conclusion.length > 700 || !/[.!]$/u.test(conclusion)) return null;
    if (/https?:|www\.|[<>[\]{}]|recom(?:ie|e)nd/iu.test(conclusion)) return null;
    const known = new Set(JSON.stringify(projection).match(/\d+/gu) ?? []);
    return (conclusion.match(/\d+/gu) ?? []).every(number => known.has(number)) ? conclusion : null;
}

function conclusionHighlights(evidence, selection) {
    const selected = new Set(Array.isArray(selection) ? selection : []);
    return evidence.buckets.flatMap(({ category, priority, candidates }) => {
        const candidate = candidates.find(item => selected.has(item.id)) ?? candidates[0];
        return candidate ? [{ category: categories[category], priority: priorityLabels[priority], fact: candidate.fact, action: candidate.action }] : [];
    });
}

module.exports = { categories, fieldSelection, buildConclusionEvidence, safeProviderInput, parseProviderConclusion, conclusionHighlights,
    isComputedMetricObservation };

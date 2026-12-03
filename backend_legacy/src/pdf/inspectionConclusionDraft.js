const { createHash } = require('node:crypto');

const categories = Object.freeze({
    electrico: 'Instalaciones eléctricas', sanitario: 'Instalaciones sanitarias',
    humedad: 'Humedad y filtraciones', acabados: 'Acabados de arquitectura',
    carpinteria: 'Carpintería', estructura: 'Estructura y muros', seguridad: 'Seguridad', otro: 'Otros hallazgos',
});
const priorityLabels = ['Prioritario', 'A corregir', 'Detalles menores'];
const priorities = { critica: 0, alta: 0, media: 1, leve: 2 };
const tags = {
    humedad: /humedad|filtraci|goter|moho/i, fisura: /fisura|grieta|rajadur/i,
    acabado: /pintura|sellad|fragua|mancha|acabado/i, drenaje: /drenaj|sumider|desag|rebos/i,
    electricidad: /tomacorr|voltaje|circuit|interrupt|eléctri/i, operacion: /funciona|operación|enciende|abre|cierra/i,
    seguridad: /riesgo|seguridad|protección/i, ajuste: /ajuste|nivel|alineaci|desnivel/i,
};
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

function safeProviderInput(evidence) {
    return evidence.buckets.filter(bucket => bucket.candidates.length > 1).map(bucket => ({
        especialidad: categories[bucket.category], prioridad: priorityLabels[bucket.priority],
        opciones: bucket.candidates.map(candidate => ({
            ref: candidate.alias,
            etiquetas: Object.entries(tags).filter(([, pattern]) => pattern.test(candidate.fact)).map(([label]) => label),
            tiene_recomendacion_registrada: Boolean(candidate.action),
        })),
    }));
}

function parseProviderSelection(content, evidence) {
    if (typeof content !== 'string' || content.length > 2500) return null;
    const raw = content.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/iu, '$1');
    let aliases;
    try { aliases = JSON.parse(raw); } catch { aliases = /^H\d{1,3}$/u.test(raw) ? [raw] : null; }
    if (!Array.isArray(aliases) || !aliases.length || new Set(aliases).size !== aliases.length) return null;
    const selected = new Map();
    for (const alias of aliases) {
        const bucket = evidence.buckets.find(group => group.candidates.length > 1 && group.candidates.some(item => item.alias === alias));
        if (!bucket || selected.has(bucket)) return null;
        selected.set(bucket, bucket.candidates.find(item => item.alias === alias).id);
    }
    return [...selected.values()];
}

function conclusionHighlights(evidence, selection) {
    const selected = new Set(Array.isArray(selection) ? selection : []);
    return evidence.buckets.flatMap(({ category, priority, candidates }) => {
        const candidate = candidates.find(item => selected.has(item.id)) ?? candidates[0];
        return candidate ? [{ category: categories[category], priority: priorityLabels[priority], fact: candidate.fact, action: candidate.action }] : [];
    });
}

module.exports = { categories, fieldSelection, buildConclusionEvidence, safeProviderInput, parseProviderSelection, conclusionHighlights,
    isComputedMetricObservation };

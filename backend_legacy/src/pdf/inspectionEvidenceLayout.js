const SEVERITY = {
    critica: ['Crítica', 'grave', 'A92834'], alta: ['Grave', 'grave', 'AD3737'],
    media: ['Media', 'media', '805006'], leve: ['Baja', 'baja', '21753F'],
    informativa: ['Informativa', 'info_', '525D73'],
};
const RANK = { critica: 0, alta: 1, media: 2, leve: 3, informativa: 4 };
const textOf = (value) => String(value ?? '').replace(/\r\n?/g, '\n').trim();
const inline = (value) => textOf(value).replace(/\s+/gu, ' ');
const comparable = (value) => inline(value).normalize('NFC').toLocaleLowerCase('es').replace(/[.?!…:;]+$/u, '');
const numberLabel = (number) => String(number).padStart(2, '0');
const batch = (items) => Array.from({ length: Math.ceil(items.length / 6) },
    (_, index) => items.slice(index * 6, index * 6 + 6));

// An upper estimate for the Arial/Liberation Sans used by the printed detail.
// The text itself is still typeset by the browser or by Word.
function width(character) {
    if (/^[ a-zA-ZÁÉÍÓÚÑÜáéíóúñü0-9.,:;!¡?'’|-]$/u.test(character)) {
        const base = character.normalize('NFD')[0];
        if (/^[ ijlI.,:;!¡'’|]$/.test(base)) return 0.29;
        if (/^[frt-]$/.test(base)) return 0.36;
        if (/^[cksvxyz]$/.test(base)) return 0.52;
        if (base === 'm' || base === 'M') return 0.85;
        if (base === 'w') return 0.74;
        if (base === 'W') return 0.97;
        if (/^[A-Z]$/.test(base)) return 0.80;
        return 0.57;
    }
    return 1.10;
}

function wrappedParts(value, budget) {
    const source = value.replace(/\t/g, '    ').split('\n');
    const parts = [];
    for (const [index, row] of source.entries()) {
        let start = 0;
        let lastSpace = 0;
        let position = 0;
        let used = 0;
        let sinceSpace = 0;
        for (const character of row) {
            const weight = width(character);
            if (used + weight > budget) {
                const cut = lastSpace > start ? lastSpace : position;
                parts.push(row.slice(start, cut));
                used = lastSpace > start ? sinceSpace : 0;
                start = cut;
                lastSpace = 0;
                sinceSpace = 0;
            }
            used += weight;
            position += character.length;
            if (character === ' ') {
                lastSpace = position;
                sinceSpace = 0;
            } else {
                sinceSpace += weight;
            }
        }
        parts.push(row.slice(start) + (index < source.length - 1 ? '\n' : ''));
    }
    return parts;
}

function fitCaption(value, lineWidth = 15.6, lines = 3) {
    const original = inline(value);
    const measured = wrappedParts(original, lineWidth);
    if (measured.length <= lines) return { text: original, continued: false };
    const last = Array.from(measured[lines - 1]);
    // Leave space for the ellipsis even when the final line has no natural break.
    return { text: measured.slice(0, lines - 1).join('') + last.slice(0, -3).join('').trimEnd() + '…', continued: true };
}

function displayTitle(value) {
    return fitCaption(value, 23, 2).text;
}

function observationText(observation) {
    const description = textOf(observation.description);
    const title = textOf(observation.title);
    const autoTitle = Array.from(inline(description)).slice(0, 76).join('');
    const heading = comparable(title) === comparable(description) || comparable(title) === comparable(autoTitle) ? '' : title;
    const recommendation = textOf(observation.recommendation);
    return { heading, description, recommendation };
}

function buildInspectionEvidence(sections, formatMetric) {
    let nextFinding = 0;
    let nextPhoto = 0;
    const repeatedRecommendations = new Set();
    const layouts = sections.map(section => {
        const observations = [...section.observations].sort((a, b) => (RANK[a.severity] ?? 4) - (RANK[b.severity] ?? 4));
        const main = section.mainPhoto || observations.flatMap(obs => obs.photos).find(item => item.isMain);
        const cards = [];
        const detail = [];
        let hero = null;
        for (const obs of observations) {
            const number = numberLabel(++nextFinding);
            const id = `hallazgo-${number}`;
            const label = `Hallazgo ${number}`;
            const badge = Object.hasOwn(SEVERITY, obs.severity) ? SEVERITY[obs.severity] : SEVERITY.informativa;
            const { heading, description, recommendation } = observationText(obs);
            const seen = new Set([heading, description, recommendation].map(comparable).filter(Boolean));
            const captions = [];
            const observationCards = [];
            obs.photos.forEach((item, photoIndex) => {
                const caption = textOf(item.caption);
                const key = comparable(caption);
                const duplicatesFinding = [heading, description, recommendation, obs.title].some(value => key === comparable(value));
                if (caption && !duplicatesFinding && !seen.has(key)) {
                    seen.add(key);
                    captions.push(`${obs.photos.length > 1 ? `Nota de foto ${photoIndex + 1}` : 'Nota de foto'}: ${caption}`);
                }
                const summary = (caption && !duplicatesFinding ? caption : (heading || description)) || 'Evidencia del hallazgo.';
                const card = { item, number, badge, reference: label, target: id,
                    ...fitCaption(summary, item === main ? 42 : 15.6, item === main ? 2 : 3) };
                observationCards.push(card);
                if (item === main) hero = card;
                else cards.push(card);
            });
            if (recommendation) repeatedRecommendations.add(comparable(recommendation));
            const paragraphs = [
                heading,
                description,
                obs.metricValue != null ? `Medición: ${formatMetric(obs.metricValue, obs.metricUnit ? ` ${obs.metricUnit}` : '')}` : '',
                recommendation && comparable(recommendation) !== comparable(description) && comparable(recommendation) !== comparable(heading)
                    ? `Recomendación: ${recommendation}` : '',
                ...captions,
                obs.photos.length ? '' : 'Sin evidencia fotográfica.',
            ].filter(Boolean);
            const inlineCard = paragraphs.length === 1 && observationCards.find(card =>
                !card.continued && comparable(card.text) === comparable(paragraphs[0]));
            if (inlineCard) {
                inlineCard.anchor = id;
                observationCards.forEach(card => { card.target = null; });
            }
            detail.push({ id, label, badge, paragraphs: paragraphs.length ? paragraphs : ['Sin descripción registrada.'],
                finding: true, inline: Boolean(inlineCard) });
        }
        const informative = (item, isMain = false) => {
            const number = numberLabel(++nextPhoto);
            const caption = textOf(item.caption) || (isMain ? 'Vista general del ambiente.' : 'Evidencia del ambiente.');
            const short = fitCaption(caption, isMain ? 42 : 15.6, isMain ? 2 : 3);
            const target = short.continued ? `nota-foto-${number}` : null;
            if (target) detail.push({ id: target, label: `Nota de foto ${number}`, badge: SEVERITY.informativa, paragraphs: [caption] });
            return { item, number, badge: SEVERITY.informativa, reference: short.continued ? `Nota de foto ${number}` : null, target, ...short };
        };
        if (main && !hero) hero = informative(main, true);
        section.areaPhotos.forEach(item => cards.push(informative(item)));
        return { title: displayTitle(section.title), hero, galleries: batch(cards), detail,
            observationNotes: detail.filter(entry => !entry.inline) };
    });
    return {
        sections: layouts,
        closingRecommendations: (recommendations) => recommendations.filter(item => !repeatedRecommendations.has(comparable(item))),
    };
}

// Paginate only for the fixed A4 sheets. In Word, the same paragraphs flow natively.
function paginateFindingDetails(entries) {
    const capacity = 40;
    const headingCost = 3;
    const pages = [];
    let page = [];
    let remaining = capacity;
    const next = () => {
        if (page.length) pages.push(page);
        page = [];
        remaining = capacity;
    };
    for (const entry of entries) {
        const lines = wrappedParts(entry.paragraphs.join('\n\n'), 48.5);
        let index = 0;
        while (index < lines.length) {
            if (remaining < headingCost + Math.min(3, lines.length - index)) next();
            let count = Math.min(remaining - headingCost, lines.length - index);
            if (index + count < lines.length) {
                // Prefer a real line break near the page boundary to avoid starting
                // the next page with an isolated piece of an otherwise complete line.
                for (let shift = 0; shift < Math.min(count - 2, 3); shift++) {
                    if (lines[index + count - shift - 1].endsWith('\n')) { count -= shift; break; }
                }
            }
            page.push({ ...entry, text: lines.slice(index, index + count).join(''), continued: index > 0 });
            index += count;
            remaining -= headingCost + count;
            if (index < lines.length) next();
        }
    }
    next();
    return pages;
}

function conclusionPages(paragraphs, groupCount) {
    const lines = wrappedParts(paragraphs.filter(Boolean).join('\n\n'), 48.5);
    const first = Math.max(10, 30 - groupCount * 2);
    const pages = [lines.slice(0, first).join('')];
    for (let index = first; index < lines.length; index += 40) pages.push(lines.slice(index, index + 40).join(''));
    return pages;
}

function buildMetricLayout(areas, metricNotes, planCaption) {
    const extra = [];
    const pages = [[]];
    let occupied = 0;
    const rows = areas.map((area, index) => {
        const name = inline(area.name);
        if (wrappedParts(name, 14).length <= 2) return { ...area, name };
        const label = `Ambiente ${index + 1}`;
        extra.push(`${label}: ${name}`);
        return { ...area, name: `${label} (ver nota)` };
    });
    const caption = textOf(planCaption);
    const shortCaption = wrappedParts(caption, 24).length <= 3 ? caption : '';
    if (caption && !shortCaption) extra.push(`Plano: ${caption}`);

    const note = textOf(metricNotes);
    const noteLines = note ? wrappedParts(note, 41) : [];
    const parts = [];
    for (let start = 0; start < noteLines.length;) {
        let end = Math.min(start + (start ? 42 : 10), noteLines.length);
        // Keep a whole recorded line together when there is a nearby break.
        if (end < noteLines.length && !noteLines[end - 1].endsWith('\n') && noteLines[end - 2].endsWith('\n')) end--;
        parts.push(noteLines.slice(start, end).join(''));
        start = end;
    }
    for (const row of rows) {
        // Budget wrapped lines plus cell padding; short labels allow more rows.
        const cost = 1 + wrappedParts(row.name, 14).length;
        if (occupied + cost > 30) { pages.push([]); occupied = 0; }
        pages.at(-1).push(row);
        occupied += cost;
    }
    const [initial = '', ...continued] = parts;
    return { pages, caption: shortCaption, initial, continued, extra };
}

module.exports = { wrappedParts, buildInspectionEvidence, paginateFindingDetails, conclusionPages, buildMetricLayout };

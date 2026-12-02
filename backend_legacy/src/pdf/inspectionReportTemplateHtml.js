const fs = require('fs');
const path = require('path');
const { copyLabel, copySourceNote } = require('./reportReissueLabel');

const HTML_LAYOUT_ID = 'plantilla-informe-3x2';
const DEPAINSPECT_LAYOUT_V1 = 'plantilla-informe-3x2-depainspect-v1';
const DEPAINSPECT_LAYOUT_ID = 'plantilla-informe-3x2-depainspect-v2';
const isDepaInspectLayout = (layout) => [DEPAINSPECT_LAYOUT_V1, DEPAINSPECT_LAYOUT_ID].includes(layout);
const DEPAINSPECT_NAME = 'DEPAINSPECT';
const html = fs.readFileSync(path.join(__dirname, 'plantilla_informe.html'), 'utf8');
const CONTACT = '983 893 067 · info@tudepacheck.com';
const SEVERITY = {
    critica: ['Grave', 'grave'], alta: ['Grave', 'grave'],
    media: ['Media', 'media'], leve: ['Baja', 'baja'], informativa: ['Informativa', 'info_'],
};

const chunk = (items, size) => Array.from({ length: Math.ceil(items.length / size) },
    (_, index) => items.slice(index * size, (index + 1) * size));
const severity = (value) => Object.hasOwn(SEVERITY, value) ? SEVERITY[value] : SEVERITY.informativa;
const priority = { critica: 0, alta: 1, media: 2, leve: 3, informativa: 4 };
const priorityLabel = (value, prioritize) => prioritize && value === 'critica' ? ['Crítica', 'grave'] : severity(value);
const inline = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();

// The 61 mm captions get a conservative text budget. The original follows on
// a continuation sheet whenever there is insufficient space in the gallery.
function galleryCaption(value) {
    const text = inline(value);
    let weight = 0;
    let index = 0;
    for (const character of text) {
        weight += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}MW@%]/u.test(character) ? 1.7 : 1;
        if (weight > 194) break;
        index += character.length;
    }
    if (index === text.length) return { short: text, continued: false };
    const limit = text.lastIndexOf(' ', index - 12);
    const end = limit > index / 2 ? limit : index - 12;
    return { short: text.slice(0, end).trimEnd() + '…', continued: true };
}

function proseChunks(value) {
    const original = String(value ?? '').replace(/\t/g, '    ').replace(/\r\n/g, '\n');
    const lines = original.split('\n').flatMap((line, index, all) => {
        const parts = [];
        let rest = line;
        while (Array.from(rest).length > 48) {
            const prefix = Array.from(rest).slice(0, 48).join('');
            const space = prefix.lastIndexOf(' ');
            const at = space > 20 ? space + 1 : prefix.length;
            parts.push(rest.slice(0, at));
            rest = rest.slice(at);
        }
        return [...parts, rest + (index < all.length - 1 ? '\n' : '')];
    });
    return chunk(lines, 31).map((part) => part.join(''));
}

function buildAttachedInspectionHtml(report, model, { preview, image, escapeHtml: e, formatDate, formatDateTime, formatMetric, tagline, brandImage }) {
    const { inspection, areas, summary, inspectorSignature, adminSignature, reissue } = report;
    const { buildingPhoto, planPhoto, sections, totalArea, inspectorName, inspectorRole, capValue,
        district, province, address, buildingName, apartmentNumber, serviceType, complianceText,
        allRecommendations, brandName, isDepaInspect } = model;
    const pages = [];
    const photo = (item, label, width) => `<div class="ph">${item?.url
        ? image(item.url, label, null, width)
        : `<span class="missing">${e(label)}</span>`}</div>`;
    const note = (text) => text ? `<figcaption class="image-note">${e(text)}</figcaption>` : '';
    const page = (kind, heading, content) => {
        pages.push(`<section class="page ${kind}" aria-label="${e(heading)}">
    <header class="hd">
        <div>${brandImage ? `<span class="brand" role="img" aria-label="${e(brandName)}"></span>`
            : `<strong class="${isDepaInspect ? 'brand-text' : ''}">${e(brandName)}</strong>`}</div>
        <span class="sl">${e(heading)}</span><span class="pg">Página ${pages.length + 1}${reissue ? `<small class="copy-mark">${e(copyLabel)}</small>` : ''}</span>
    </header>
    <div class="bd">${content}</div>
    <footer class="ft">
        <svg viewBox="0 0 670 96" preserveAspectRatio="none" aria-hidden="true">
            <path class="footer-dark" d="M0 96H126L352 43Q391 34 425 44L565 96Z"/>
            <path class="footer-gold" d="M0 96H175L476 29Q514 19 553 32L670 73V96Z"/>
        </svg>${isDepaInspect ? '' : `<p>${CONTACT}</p>`}
    </footer>
</section>`);
    };
    const prose = (kind, heading, label, value) => {
        if (!String(value ?? '').trim()) return;
        proseChunks(value).forEach((part, index) => {
            page(kind, heading, `<h2>${e(label)}${index ? ' (continuación)' : ''}</h2><p class="prose">${e(part)}</p>`);
        });
    };
    const details = (rows) => `<table class="kv"><tbody>${rows.map(([label, value]) =>
        `<tr><th scope="row">${e(label)}</th><td>${e(value || 'No registrado')}</td></tr>`).join('')}</tbody></table>`;
    const info = [
        ['Cliente', inspection.clientName], ['Dirección', address], ['Distrito', district],
        ['Provincia', province], ['Edificio', buildingName], ['Fecha de inspección', formatDate(inspection.scheduledDate)],
        ['Inmueble', apartmentNumber], ['Servicio', serviceType],
    ];
    const longInfo = info.filter(([, value]) => inline(value).length > 110);
    const briefInfo = info.map(([label, value]) => [label, inline(value).length > 110 ? 'Ver información general (continuación).' : value]);
    const project = inline(inspection.projectName);
    page('cover', tagline, `<h1 class="ttl">INFORME DE INSPECCIÓN</h1><p>${e(project.length > 125 ? 'Ver información general (continuación).' : project)}</p>
        ${reissue ? `<p class="copy-notice">${e(copySourceNote(reissue))}</p>` : ''}
        <h2>Información general</h2>${details(briefInfo)}
        <figure class="cover-image"><h2>Ubicación del inmueble</h2>${photo(buildingPhoto, 'Foto del edificio', 1000)}
            ${inline(buildingPhoto?.caption).length <= 160 ? note(buildingPhoto?.caption) : ''}</figure>
        <p class="image-note">Inspección registrada: ${e(formatDateTime(report.generatedAt))}</p>`);
    if (project.length > 125) longInfo.unshift(['Proyecto', inspection.projectName]);
    prose('continuation', tagline, 'Información general (continuación)', [
        ...longInfo.map(([label, value]) => `${label}: ${value}`),
        ...(inline(buildingPhoto?.caption).length > 160 ? [`Foto del edificio: ${buildingPhoto.caption}`] : []),
    ].join('\n\n'));

    const measured = chunk(areas, 18);
    if (!measured.length) measured.push([]);
    const metricNotes = summary?.metricNotes;
    const metricNotesInline = inline(metricNotes).length <= 280 && (metricNotes?.split('\n').length || 0) <= 4;
    measured.forEach((entries, index) => {
        page('metric', tagline, `<h2>Inspección métrica${index ? ' (continuación)' : ''}</h2>
            <div class="mw"><table class="m"><thead><tr><th scope="col">Áreas</th><th scope="col">m²</th></tr></thead><tbody>
            ${entries.map((area) => `<tr><td>${e(inline(area.name).length > 60 ? `Ambiente ${areas.indexOf(area) + 1} (ver nota)` : area.name)}</td><td>${e(formatMetric(area.calculatedAreaM2))}</td></tr>`).join('')}
            ${index === measured.length - 1 ? `<tr class="tot"><td>TOTAL</td><td>${e(formatMetric(totalArea))}</td></tr>` : ''}</tbody></table>
            ${index ? '' : `<figure class="plan"><h3>Plano del inmueble</h3>${photo(planPhoto, 'Plano del inmueble', 1000)}
                ${inline(planPhoto?.caption).length <= 160 ? note(planPhoto?.caption) : ''}</figure>`}</div>
            ${index ? '' : `<p class="note">${e(complianceText)}</p>${metricNotesInline && metricNotes ? `<p class="prose">${e(metricNotes)}</p>` : ''}`}`);
    });
    const notes = [
        ...areas.flatMap((area, index) => inline(area.name).length > 60 ? [`Ambiente ${index + 1}: ${area.name}`] : []),
        ...(inline(planPhoto?.caption).length > 160 ? [`Plano: ${planPhoto.caption}`] : []),
        metricNotesInline ? '' : metricNotes,
    ].filter(Boolean).join('\n\n');
    prose('continuation', tagline, 'Notas de la inspección métrica', notes);

    const counts = { grave: 0, media: 0, baja: 0, info_: 0 };
    for (const section of sections) {
        const prioritize = report.layoutVersion === DEPAINSPECT_LAYOUT_ID;
        const observations = prioritize
            ? [...section.observations].sort((a, b) => (priority[a.severity] ?? 4) - (priority[b.severity] ?? 4))
            : section.observations;
        const title = inline(section.title).length > 90 ? inline(section.title).slice(0, 87) + '…' : section.title;
        const main = section.mainPhoto || observations.flatMap(obs => obs.photos).find(item => item.isMain);
        const mainObservation = prioritize && main ? observations.find(obs => obs.photos.some(item => item.id === main.id)) : null;
        const cards = [];
        const extra = [];
        let number = mainObservation ? 1 : 0;
        let mainDescriptionContinued = false;
        if (main) {
            const detail = [...new Set([mainObservation?.title, mainObservation?.description, main.caption].filter(Boolean))].join(' · ');
            const caption = galleryCaption(detail);
            mainDescriptionContinued = caption.continued;
            const label = mainObservation && priorityLabel(mainObservation.severity, prioritize);
            const mainNote = label
                ? `<figcaption class="image-note"><span class="bg ${label[1]}">${label[0]}</span> 1. ${e(caption.short)}</figcaption>`
                : note(caption.short);
            page('hero', title, `<h2>${e(title)}</h2><figure${prioritize ? ' class="principal-large"' : ''}>${photo(main, 'Foto principal del área', 1200)}${mainNote}</figure>`);
            if (caption.continued) {
                const overflow = mainObservation
                    ? (![mainObservation.title, mainObservation.description].includes(main.caption) && main.caption)
                    : detail;
                if (overflow) extra.push(`Foto principal: ${overflow}`);
            }
        }
        const appendCard = (item, label, n, caption) => {
            const short = galleryCaption(caption);
            cards.push({ item, label, number: n, text: short.short });
            if (short.continued) extra.push(`${n}. ${caption}`);
        };
        const addAreaPhotos = () => section.areaPhotos.forEach(item =>
            appendCard(item, SEVERITY.informativa, ++number, item.caption
                || (prioritize ? 'Evidencia del ambiente.' : 'Nota obligatoria pendiente')));
        if (!prioritize) addAreaPhotos();
        for (const obs of observations) {
            const n = obs === mainObservation ? 1 : ++number;
            const label = priorityLabel(obs.severity, prioritize);
            counts[label[1]]++;
            const metric = obs.metricValue != null ? formatMetric(obs.metricValue, obs.metricUnit ? ' ' + obs.metricUnit : '') : '';
            const detail = [obs.title, obs.description, metric && `Métrica: ${metric}`,
                obs.recommendation && `Recomendación: ${obs.recommendation}`, obs.title && obs.type && `Tipo: ${obs.type}`].filter(Boolean).join(' · ');
            const photos = obs.photos.filter(item => item.id !== main?.id);
            if ((obs === mainObservation && (mainDescriptionContinued || metric || obs.recommendation))
                || (!photos.length && obs !== mainObservation)) {
                extra.push(`${n}. ${label[0]} · ${detail}${obs.photos.length ? ' (ver foto principal del ambiente).' : ' · Sin evidencia fotográfica.'}`);
            }
            photos.forEach((item, index) => appendCard(item, label, n, index
                ? item.caption || 'Evidencia adicional del hallazgo.'
                : [detail, item.caption].filter(Boolean).join(' · ')));
        }
        if (prioritize) addAreaPhotos();
        for (const batch of chunk(cards, 6)) {
            page('gallery', title, `<div class="grid">${batch.map(({ item, label, number, text }) => `
                <figure class="ob">
                    ${photo(item, `Evidencia ${number} del ambiente`, 800)}
                    <figcaption><span class="bg ${label[1]}">${label[0]}</span> ${number}. ${e(text)}</figcaption>
                </figure>`).join('')}</div>`);
        }
        prose('continuation', title, 'Detalle de los hallazgos', extra.join('\n\n'));
    }

    const totals = [['Grave', 'grave'], ['Media', 'media'], ['Baja', 'baja'], ['Informativa', 'info_']]
        .map(([label, key]) => `<span><span class="bg ${key}">${label}</span> ${counts[key]}</span>`).join('');
    const conclusion = summary?.generalConclusion || 'Sin conclusión general registrada.';
    const conclusionParts = proseChunks(conclusion);
    const recommendations = allRecommendations.length
        ? allRecommendations.map((item, index) => `${index + 1}. ${item}`).join('\n\n')
        : 'No se generaron recomendaciones automáticas.';
    const inlineRecommendations = conclusionParts.length === 1 && proseChunks(conclusion + '\n\n' + recommendations).length === 1;
    page('closing', tagline, `<h2>Conclusiones</h2><div class="sum">${totals}</div><p class="prose">${e(conclusionParts[0])}</p>
        ${inlineRecommendations ? `<h3>Recomendaciones</h3><p class="prose">${e(recommendations)}</p>` : ''}`);
    for (const part of conclusionParts.slice(1)) {
        page('continuation', tagline, `<h2>Conclusiones (continuación)</h2><p class="prose">${e(part)}</p>`);
    }
    if (!inlineRecommendations) prose('continuation', tagline, 'Recomendaciones', recommendations);
    const signature = (url, label, name, role, cap) => `<div>${photo({ url }, url ? label : 'Firma pendiente', 400)}
        <p class="line"><strong>${e(name)}</strong><br>${e(role)}${cap ? `<br>CAP: ${e(cap)}` : ''}</p></div>`;
    page('signatures', tagline, `<h2>Cierre técnico</h2>
        ${details(briefInfo.filter(([label]) => ['Cliente', 'Dirección', 'Distrito', 'Fecha de inspección', 'Inmueble'].includes(label)))}
        ${reissue ? `<h3>Inspector registrado</h3><p>${e(inspectorName)} · ${e(inspectorRole)}</p><p class="copy-notice">${e(copySourceNote(reissue))}</p>` : `<h3>Informe realizado e inspeccionado por</h3><div class="sig">
        ${signature(inspectorSignature?.signatureUrl, 'Firma del inspector', inspectorName, inspectorRole, inspectorRole === 'arquitecto' ? capValue || 'No registrado' : null)}
        ${signature(adminSignature?.url, 'Firma del administrador', 'Administrador', brandName)}</div>`}`);
    // Declare the logo once instead of repeating the same data URL on every page.
    const cssUrl = brandImage?.replace(/["\\<>\r\n\f]/g, character => '\\' + character.charCodeAt(0).toString(16) + ' ');
    const tokens = {
        TITLE: e(inspection.projectName), IMAGE_ORIGINS: preview ? 'https: ' : '', PAGES: pages.join('\n'),
        BRAND_ATTRIBUTE: isDepaInspect ? ' data-report-brand="depainspect"' : '',
        BRAND_STYLE: cssUrl ? `.brand { background-image:url("${cssUrl}"); }` : '',
    };
    return html.replace(/@@(TITLE|IMAGE_ORIGINS|PAGES|BRAND_STYLE|BRAND_ATTRIBUTE)@@/g, (_, key) => tokens[key]);
}

module.exports = { buildAttachedInspectionHtml, HTML_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, DEPAINSPECT_LAYOUT_V1, isDepaInspectLayout, DEPAINSPECT_NAME };

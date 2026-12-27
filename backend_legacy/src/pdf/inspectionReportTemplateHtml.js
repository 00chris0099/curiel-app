const fs = require('fs');
const path = require('path');
const { copyLabel, copySourceNote } = require('./reportReissueLabel');
const { paginateFindingDetails, conclusionPages, wrappedParts } = require('./inspectionEvidenceLayout');
const { highlightText } = require('./inspectionConclusions');
const tudepacheck = require('./tudepacheckLayout');

const HTML_LAYOUT_ID = 'plantilla-informe-3x2';
const DEPAINSPECT_LAYOUT_V1 = 'plantilla-informe-3x2-depainspect-v1';
const DEPAINSPECT_LAYOUT_V2 = 'plantilla-informe-3x2-depainspect-v2';
const DEPAINSPECT_LAYOUT_V3 = 'plantilla-informe-3x2-depainspect-v3';
const DEPAINSPECT_LAYOUT_ID = 'plantilla-informe-3x2-depainspect-v4';
const isDepaInspectLayout = (layout) => [DEPAINSPECT_LAYOUT_V1, DEPAINSPECT_LAYOUT_V2, DEPAINSPECT_LAYOUT_V3, DEPAINSPECT_LAYOUT_ID].includes(layout);
const DEPAINSPECT_NAME = 'DEPAINSPECT';
const TUDEPACHECK_LAYOUT_ID = 'plantilla-tudepacheck-v1';
const TUDEPACHECK_NAME = 'TuDepaCheck';
const reportBrandName = (layout) => layout === TUDEPACHECK_LAYOUT_ID ? TUDEPACHECK_NAME
    : isDepaInspectLayout(layout) ? DEPAINSPECT_NAME : 'CURIEL';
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
        allRecommendations, brandName, isDepaInspect, isTuDepaCheck, metricLayout, metricRows } = model;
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
    <footer class="ft">${isTuDepaCheck ? tudepacheck.footer(report.contact, e) : `
        <svg viewBox="0 0 670 96" preserveAspectRatio="none" aria-hidden="true">
            <path class="footer-dark" d="M0 96H126L352 43Q391 34 425 44L565 96Z"/>
            <path class="footer-gold" d="M0 96H175L476 29Q514 19 553 32L670 73V96Z"/>
        </svg>${isDepaInspect ? '' : `<p>${CONTACT}</p>`}`}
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
        <figure class="cover-image"><h2${metricLayout || isTuDepaCheck ? ' class="facade-title"' : ''}>${metricLayout || isTuDepaCheck ? 'FACHADA DE EDIFICIO' : 'Ubicación del inmueble'}</h2>${photo(buildingPhoto, 'Foto del edificio', 1000)}
            ${inline(buildingPhoto?.caption).length <= 160 ? note(buildingPhoto?.caption) : ''}</figure>
        ${isTuDepaCheck ? '' : `<p class="image-note">Inspección registrada: ${e(formatDateTime(report.generatedAt))}</p>`}`);
    if (project.length > 125) longInfo.unshift(['Proyecto', inspection.projectName]);
    prose('continuation', tagline, 'Información general (continuación)', [
        ...longInfo.map(([label, value]) => `${label}: ${value}`),
        ...(inline(buildingPhoto?.caption).length > 160 ? [`Foto del edificio: ${buildingPhoto.caption}`] : []),
    ].join('\n\n'));

    if (isTuDepaCheck) {
        tudepacheck.buildMetricSheets(metricRows, { note: summary?.metricNotes || complianceText, planPhoto, totalArea }, { e, photo, formatMetric })
            .forEach(content => page('metric', tagline, content));
    } else {
    const measured = metricLayout?.pages || chunk(areas, 18);
    if (!measured.length) measured.push([]);
    const metricNotes = summary?.metricNotes;
    const metricNotesInline = inline(metricNotes).length <= 280 && (metricNotes?.split('\n').length || 0) <= 4;
    measured.forEach((entries, index) => {
        page('metric', tagline, `<h2>Inspección métrica${index ? ' (continuación)' : ''}</h2>
            <div class="mw"><table class="m"><thead><tr><th scope="col">Áreas</th><th scope="col">m²</th></tr></thead><tbody>
            ${entries.map((area) => `<tr><td>${e(inline(area.name).length > 60 ? `Ambiente ${areas.indexOf(area) + 1} (ver nota)` : area.name)}</td><td>${e(formatMetric(area.calculatedAreaM2))}</td></tr>`).join('')}
            ${index === measured.length - 1 ? `<tr class="tot"><td>TOTAL</td><td>${e(formatMetric(totalArea))}</td></tr>` : ''}</tbody></table>
            ${index ? '' : `<figure class="plan"><h3>Plano del inmueble</h3>${photo(planPhoto, 'Plano del inmueble', 1000)}
                ${metricLayout ? note(metricLayout.caption) : inline(planPhoto?.caption).length <= 160 ? note(planPhoto?.caption) : ''}</figure>`}</div>
            ${index ? '' : `${complianceText ? `<p class="note">${e(complianceText)}</p>` : ''}${metricLayout
                ? metricLayout.initial ? `<div class="wall-notes"><h3>Observaciones de muros y vanos</h3><p class="prose">${e(metricLayout.initial)}</p></div>` : ''
                : metricNotesInline && metricNotes ? `<p class="prose">${e(metricNotes)}</p>` : ''}`}`);
    });
    for (const part of metricLayout?.continued || []) {
        page('metric', tagline, `<h2>Inspección métrica (continuación)</h2><h3>Observaciones de muros y vanos (continuación)</h3><p class="prose">${e(part)}</p>`);
    }
    const notes = (metricLayout?.extra || [
        ...areas.flatMap((area, index) => inline(area.name).length > 60 ? [`Ambiente ${index + 1}: ${area.name}`] : []),
        ...(inline(planPhoto?.caption).length > 160 ? [`Plano: ${planPhoto.caption}`] : []),
        metricNotesInline ? '' : metricNotes,
    ]).filter(Boolean).join('\n\n');
    prose('continuation', tagline, 'Notas de la inspección métrica', notes);
    }

    const counts = { grave: 0, media: 0, baja: 0, info_: 0 };
    if (model.evidence) {
        const badge = ([label, css]) => `<span class="bg ${css}">${e(label)}</span>`;
        const caption = (card) => `${badge(card.badge)} <strong>${e(card.number)}.</strong> ${e(card.text)}
            ${card.target ? `<a class="evidence-ref" href="#${e(card.target)}">${card.reference.startsWith('Hallazgo ') ? 'Ver observación ' + e(card.number) : 'Ver ' + e(card.reference.toLowerCase())}</a>` : ''}`;
        for (const section of model.evidence.sections) {
            const { title, hero, galleries, detail, observationNotes } = section;
            if (hero) page('hero', title, `<h2>${e(title)}</h2><figure class="principal-v3"${hero.anchor ? ` id="${e(hero.anchor)}"` : ''}>
                ${photo(hero.item, 'Foto principal del área', 1200)}
                <figcaption class="image-note">${caption(hero)}</figcaption>
            </figure>`);
            paginateFindingDetails(observationNotes).forEach((entries, index) => {
                page('observation-sheet', title, `<h2>Observaciones${index ? ' (continuación)' : ''}</h2>
                    ${entries.map(entry => `<article class="finding-block"${entry.continued ? '' : ` id="${e(entry.id)}"`}>
                    <h3>${e(entry.label)}${entry.continued ? ' (continuación)' : ''} ${badge(entry.badge)}</h3>
                    <p class="prose">${e(entry.text)}</p></article>`).join('')}`);
            });
            for (const gallery of galleries) {
                page('gallery', title, `<div class="grid">${gallery.map(card => `
                    <figure class="ob"${card.anchor ? ` id="${e(card.anchor)}"` : ''}>
                        ${photo(card.item, card.reference || `Foto ${card.number} del ambiente`, 800)}
                        <figcaption>${caption(card)}</figcaption>
                    </figure>`).join('')}</div>`);
            }
            for (const entry of detail) {
                if (entry.finding) counts[entry.badge[1]]++;
            }
        }
    } else for (const section of sections) {
        // Selección explícita de maquetas históricas. Las versiones vigentes
        // renderizan toda la evidencia en Observaciones, dentro de cada área.
        const prioritize = report.layoutVersion === DEPAINSPECT_LAYOUT_V2;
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

    if (model.conclusions) {
        const { status, counts: totals, groups, limitation, conclusion, complementary } = model.conclusions;
        const badge = ([label, css]) => `<span class="bg ${css}">${e(label)}</span>`;
        const distribution = [['Grave', 'grave'], ['Media', 'media'], ['Baja', 'baja'], ['Informativa', 'info_']]
            .map(([label, key]) => `<span>${badge([label, key])} ${totals[key]}</span>`).join('');
        const overview = `<div class="conclusions-overview"><h3>Estado del inmueble ${badge(status)}</h3>
            <div class="sum"><strong>Observaciones:</strong>${distribution}</div>
            ${isTuDepaCheck ? '' : groups.map(group => `<div class="conclusions-group"><strong>${e(group.name)}</strong>${badge(group.status)}
                <small>${group.references.slice(0, 3).map(ref => `<a href="#${e(ref.target)}">${e(ref.label)}</a>`).join(', ')}
                    ${group.references.length > 3 ? ` · ${group.references.length - 3} más en Observaciones` : ''}</small></div>`).join('')}</div>`;
        const synthesis = isTuDepaCheck ? [] : groups.flatMap(group => group.highlights.length
            ? [`${group.name}\n${group.highlights.map(highlightText).join('\n')}`] : []);
        const parts = conclusionPages([limitation, ...synthesis, `Conclusión general: ${conclusion}`, ...complementary], isTuDepaCheck ? 0 : groups.length);
        // One signature closes the report, below the conclusions whenever it fits.
        const signature = isTuDepaCheck && !reissue && adminSignature?.url ? `<div class="signature-single"><h3>Informe realizado e inspeccionado por</h3>
            ${photo(adminSignature, 'Firma', 480)}</div>` : '';
        const signatureFits = wrappedParts(parts.at(-1), 48.5).length <= (parts.length > 1 ? 28 : 20);
        parts.forEach((part, index) => page('closing-v3', tagline, `<h2>Conclusiones${index ? ' (continuación)' : ''}</h2>
            ${index ? '' : overview}<p class="prose">${e(part)}</p>${signatureFits && index === parts.length - 1 ? signature : ''}`));
        if (isTuDepaCheck) {
            if (signature && !signatureFits) page('signatures-v3', tagline, signature);
        } else {
        const signatureImages = [[inspectorSignature?.signatureUrl, 'Firma del inspector'], [adminSignature?.url, 'Firma del administrador']]
            .filter(([url]) => url);
        page('signatures-v3', tagline, `<h2>Informe de inspección</h2><h3>Información general</h3>
            ${details(briefInfo.filter(([label]) => ['Cliente', 'Dirección', 'Distrito', 'Provincia', 'Edificio', 'Fecha de inspección', 'Inmueble'].includes(label)))}
            ${reissue ? `<p class="copy-notice">${e(copySourceNote(reissue))}</p>`
                : signatureImages.length ? `<h3>Informe realizado e inspeccionado por</h3><div class="signatures-images">
                ${signatureImages.map(([url, label]) => photo({ url }, label, 480)).join('')}</div>` : ''}`);
        }
    } else {
    const totals = [['Grave', 'grave'], ['Media', 'media'], ['Baja', 'baja'], ['Informativa', 'info_']]
        .map(([label, key]) => `<span><span class="bg ${key}">${label}</span> ${counts[key]}</span>`).join('');
    const conclusion = summary?.generalConclusion || 'Sin conclusión general registrada.';
    const conclusionParts = proseChunks(conclusion);
    const finalRecommendations = model.evidence ? model.evidence.closingRecommendations(allRecommendations) : allRecommendations;
    const recommendations = finalRecommendations.length
        ? finalRecommendations.map((item, index) => `${index + 1}. ${item}`).join('\n\n')
        : allRecommendations.length && model.evidence ? 'Consulta las recomendaciones en el detalle de cada hallazgo.' : 'No se generaron recomendaciones automáticas.';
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
    }
    // Declare the logo once instead of repeating the same data URL on every page.
    const cssUrl = brandImage?.replace(/["\\<>\r\n\f]/g, character => '\\' + character.charCodeAt(0).toString(16) + ' ');
    const tokens = {
        TITLE: e(inspection.projectName), IMAGE_ORIGINS: preview ? 'https: ' : '', PAGES: pages.join('\n'),
        BRAND_ATTRIBUTE: isDepaInspect ? ' data-report-brand="depainspect"' : isTuDepaCheck ? ' data-report-brand="tudepacheck"' : '',
        BRAND_STYLE: cssUrl ? `.brand { background-image:url("${cssUrl}"); }` : '',
        BRAND_OVERRIDES: isTuDepaCheck ? `<style>${tudepacheck.styles}</style>\n` : '',
        FONT_ORIGINS: isTuDepaCheck ? ' font-src data:;' : '',
    };
    return html.replace(/@@(TITLE|IMAGE_ORIGINS|PAGES|BRAND_STYLE|BRAND_ATTRIBUTE|BRAND_OVERRIDES|FONT_ORIGINS)@@/g, (_, key) => tokens[key]);
}

module.exports = { buildAttachedInspectionHtml, HTML_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, DEPAINSPECT_LAYOUT_V1, DEPAINSPECT_LAYOUT_V2, DEPAINSPECT_LAYOUT_V3, isDepaInspectLayout, DEPAINSPECT_NAME,
    TUDEPACHECK_LAYOUT_ID, TUDEPACHECK_NAME, reportBrandName };

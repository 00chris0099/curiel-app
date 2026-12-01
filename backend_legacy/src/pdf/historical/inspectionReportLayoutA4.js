// Kept only to recover PDF files finalized under this historical layout.
const CORPORATE_LAYOUT_ID = 'curiel-a4-v1';
const INK = '#18324a';
const MUTED = '#526373';
const GOLD = '#bf8b34';
const FONT = '"Trebuchet MS", "Liberation Sans", sans-serif';
const PAGE = { top: '22mm', bottom: '19mm', left: '0', right: '0' };
const GUTTER = '15mm';
const CONTACT = '983 893 067 · info@tudepacheck.com';

function corporatePrintOptions(logoHtml, taglineHtml) {
    return {
        margin: PAGE,
        headerTemplate: `
            <div style="width:100%; margin:0 ${GUTTER}; padding:0 0 2mm; display:flex; align-items:center; gap:5mm; justify-content:space-between;
                border-bottom:0.25mm solid #d0d8df; color:${MUTED}; font:8pt ${FONT.replaceAll('"', '&quot;')};">
                <div style="display:flex; align-items:center; color:${INK};">${logoHtml || '<strong>CURIEL</strong>'}</div>
                <span style="max-width:68%; text-align:right; overflow-wrap:anywhere;">${taglineHtml}</span>
            </div>`,
        footerTemplate: `
            <div style="width:100%; padding:2.5mm ${GUTTER}; border-top:0.55mm solid ${GOLD}; display:flex; justify-content:space-between; align-items:center;
                background:${INK}; color:#fff; font:8pt ${FONT.replaceAll('"', '&quot;')}; -webkit-print-color-adjust:exact;">
                <span>${CONTACT}</span>
                <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
            </div>`,
    };
}

const STYLES = `
    @page { size: A4; margin: ${PAGE.top} ${PAGE.right} ${PAGE.bottom} ${PAGE.left}; }
    :root { --ink:${INK}; --muted:${MUTED}; --gold:${GOLD}; --rule:#dbe2e8; --wash:#eef2f5; }
    *, *::before, *::after { box-sizing:border-box; }
    body { margin:0; padding:0 ${GUTTER}; background:#fff; color:var(--ink); font:10pt/1.45 ${FONT};
           overflow-wrap:anywhere; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    h1,h2,h3,h4,p,figure,dl,dd { margin:0; }
    h1,h2,h3,h4 { line-height:1.2; break-after:avoid; }
    h1 { font-size:24pt; font-weight:700; letter-spacing:.025em; }
    h2 { font-size:16pt; margin-bottom:4mm; }
    h3 { font-size:11pt; margin-bottom:2.5mm; }
    h4 { font-size:10pt; margin-bottom:1mm; }
    p,li { orphans:2; widows:2; }
    .report-section { padding-top:3mm; }
    .page-start { break-before:page; }
    .report-identity { display:flex; align-items:center; justify-content:space-between; gap:5mm; padding:3mm 0;
                       border-bottom:.25mm solid var(--rule); color:var(--muted); font-size:9pt; }
    .report-identity img { display:block; width:auto; height:12mm; max-width:40mm; object-fit:contain; }
    .report-identity p { text-align:right; }
    .report-title { text-align:center; margin:5mm 0 6mm; }
    .report-title h1::after { content:""; display:block; width:25mm; height:.6mm; margin:3mm auto; background:var(--gold); }
    .project-name { font-weight:700; font-size:12pt; }
    .intro { color:var(--muted); max-width:75ch; margin:1.5mm auto 0; }
    .data-list { display:grid; grid-template-columns:minmax(0,42mm) minmax(0,1fr); gap:1.35mm 5mm; margin-top:2mm; }
    .data-list dt { color:var(--muted); }
    .data-list dd { font-weight:600; }
    .report-figure img { display:block; width:auto; height:auto; max-width:100%; object-fit:contain; }
    .report-figure figcaption { margin-top:1.5mm; color:var(--muted); font-size:9pt; white-space:pre-line; }
    .building { margin-top:7mm; text-align:center; }
    .building img { margin-inline:auto; max-height:100mm; max-width:min(100%,138mm); }
    .cover-date { display:flex; flex-wrap:wrap; justify-content:space-between; gap:1mm 5mm; margin-top:5mm; color:var(--muted); font-size:8.5pt; }
    .metric-layout { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); align-items:start; gap:7mm; }
    .metric-table { border-collapse:collapse; width:100%; font-variant-numeric:tabular-nums; }
    .metric-table th, .metric-table td { padding:1.65mm 2mm; text-align:left; border-bottom:.22mm solid var(--rule); }
    .metric-table th:last-child, .metric-table td:last-child { text-align:right; }
    .metric-table th:last-child { white-space:nowrap; }
    .metric-table thead { display:table-header-group; background:var(--wash); }
    .metric-table tr { break-inside:avoid; }
    .metric-table tfoot { display:table-row-group; font-weight:700; }
    .metric-table tfoot th, .metric-table tfoot td { border-top:.4mm solid var(--gold); border-bottom:0; }
    .plan img { max-height:100mm; }
    .metric-note { margin-top:4mm; }
    .metric-note p + p { margin-top:1.5mm; }
    .report-muted { color:var(--muted); font-size:9pt; }
    .report-prose { white-space:pre-line; }
    .ambient-cover { text-align:center; padding-top:7mm; }
    .ambient-cover .report-figure img { margin-inline:auto; max-height:163mm; }
    .ambient-cover figcaption { max-width:75ch; margin-inline:auto; }
    .ambient-gallery { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4mm; margin:0 0 5mm; }
    .ambient-gallery img { max-height:58mm; }
    .evidence-figure { break-inside:avoid; }
    .observation { margin-bottom:5mm; break-inside:avoid; }
    .observation .report-figure { margin-bottom:2mm; }
    .observation .report-figure img { max-height:53mm; }
    .observation .report-muted { margin-top:1mm; }
    .closing-text { max-width:85ch; }
    .closing-text > * + * { margin-top:3mm; }
    .recommendations { padding-inline-start:5mm; margin:0; }
    .recommendations li + li { margin-top:1.5mm; }
    .signature-heading { margin-top:10mm; }
    .signature-layout { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9mm; align-items:start; }
    .signature { break-inside:avoid; }
    .signature .signature-role { margin-bottom:2mm; }
    .signature .signature-ink { min-height:24mm; display:flex; align-items:flex-end; margin-bottom:2mm; }
    .signature img { max-height:24mm; max-width:100%; object-fit:contain; }
    .signature .signature-name { border-top:.22mm solid var(--rule); padding-top:2mm; font-weight:700; }
    .report-footer { margin-top:7mm; padding:3mm 4mm; background:var(--ink); color:#fff; border-top:.6mm solid var(--gold); font-size:8.5pt; }
    @media screen {
        .report-preview { max-width:210mm; margin:0 auto; padding:0 clamp(14px,5vw,${GUTTER}) 20px; }
        .report-preview .report-section { padding-top:7mm; }
        .report-preview .page-start { margin-top:7mm; }
        .report-preview .ambient-cover .report-figure img { max-height:min(163mm,85vh); }
    }
    @media screen and (max-width:590px) {
        h1 { font-size:19pt; }
        h2 { font-size:14pt; }
        .data-list { grid-template-columns:minmax(0,35%) minmax(0,1fr); gap:1.5mm 3mm; }
        .metric-layout,.signature-layout { grid-template-columns:minmax(0,1fr); gap:5mm; }
    }
    @media screen and (max-width:400px) {
        .ambient-gallery { grid-template-columns:minmax(0,1fr); }
    }
    @media print {
        .report-identity, .report-footer { display:none; }
    }
`;

function buildCorporateInspectionReportHtml(report, model, { preview, image, escapeHtml: e, formatDate, formatDateTime, formatMetric, tagline }) {
    const { inspection, generatedAt, summary, inspectorSignature, adminSignature } = report;
    const {
        buildingPhoto, planPhoto, sections, totalArea, inspectorName, inspectorRole, capValue,
        district, province, address, buildingName, apartmentNumber, serviceType, complianceText, allRecommendations, logoSrc,
    } = model;
    const date = formatDate(inspection.scheduledDate);
    const info = [
        ['Cliente', inspection.clientName], ['Dirección', address], ['Distrito', district],
        ['Provincia', province], ['Edificio', buildingName], ['Fecha de inspección', date],
        ['Inmueble', apartmentNumber], ['Servicio', serviceType],
    ];
    const details = (rows) => `<dl class="data-list">${rows.map(([label, value]) =>
        `<dt>${label}</dt><dd>${e(value || 'No registrado')}</dd>`).join('')}</dl>`;
    const figure = (photo, label, width, cssClass = '', emptyCaption = '') => `
        <figure class="report-figure ${cssClass}">
            ${image(photo.url, photo.caption || label, null, width, false, label)}
            ${photo.caption || emptyCaption ? `<figcaption>${e(photo.caption || emptyCaption)}</figcaption>` : ''}
        </figure>`;
    const signature = ({ label, url, name, role, registration }) => `
        <div class="signature">
            <p class="signature-role report-muted">${label}</p>
            <div class="signature-ink">${url ? image(url, label, null, 400) : '<p class="report-muted">Firma pendiente</p>'}</div>
            <p class="signature-name">${e(name)}</p>
            <p class="report-muted">${e(role)}</p>
            ${registration ? `<p class="report-muted">CAP: ${e(registration)}</p>` : ''}
        </div>`;
    const areaSections = sections.map((section) => {
        const { title, mainPhoto, areaPhotos, observations } = section;
        if (!mainPhoto && !areaPhotos.length && !observations.length) return '';
        return `
            ${mainPhoto ? `<section class="report-section page-start ambient-cover">
                <h2>${e(title)}</h2>
                ${figure(mainPhoto, 'Foto principal del área', 1200)}
            </section>` : ''}
            <section class="report-section page-start ambient-details">
                <h2>${e(title)}</h2>
                ${areaPhotos.length ? `<h3>Evidencia del área</h3><div class="ambient-gallery">
                    ${areaPhotos.map(photo => figure(photo, 'Foto del área', 800, 'evidence-figure', 'Nota obligatoria pendiente')).join('')}
                </div>` : ''}
                ${observations.length ? observations.map(obs => `
                    <article class="observation">
                        <h4>Observación ${obs.sequence}${obs.title ? ` · ${e(obs.title)}` : ''}</h4>
                        ${obs.photos.length ? obs.photos.map(photo => figure(photo, 'Evidencia fotográfica', 800, 'evidence-figure')).join('')
                            : '<p class="report-muted">Sin evidencia fotográfica.</p>'}
                        <p class="report-prose">${e(obs.description)}</p>
                        <p class="report-muted"><strong>Tipo:</strong> ${e(obs.type)}
                            ${obs.severity ? ` · <strong>Severidad:</strong> ${e(obs.severity)}` : ''}
                            ${obs.metricValue != null ? ` · <strong>Métrica:</strong> ${e(formatMetric(obs.metricValue, obs.metricUnit ? ` ${obs.metricUnit}` : ''))}` : ''}
                        </p>
                        ${obs.recommendation ? `<p class="report-prose"><strong>Recomendación:</strong> ${e(obs.recommendation)}</p>` : ''}
                    </article>`).join('')
                    : '<p class="report-muted">No se registraron observaciones técnicas en esta sección.</p>'}
            </section>`;
    }).join('');

    return `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${preview ? 'https: ' : ''}data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Informe de inspección - ${e(inspection.projectName)}</title>
    <style>${STYLES}</style>
</head>
<body${preview ? ' class="report-preview"' : ''} data-report-layout="${CORPORATE_LAYOUT_ID}">
    ${preview ? `<header class="report-identity">
        ${logoSrc ? image(logoSrc, 'CURIEL', null, 300, true) : '<strong>CURIEL</strong>'}<p>${e(tagline)}</p>
    </header>` : ''}
    <main>
        <section class="report-section report-cover">
            <div class="report-title">
                <h1>Informe de inspección</h1>
                <p class="project-name">${e(inspection.projectName)}</p>
                <p class="intro">Evaluación técnica, métrica y fotográfica del inmueble.</p>
            </div>
            <h2>Información general</h2>
            ${details(info)}
            ${buildingPhoto ? figure(buildingPhoto, 'Foto del edificio', 1000, 'building')
                : '<p class="building report-muted">Foto del edificio no disponible.</p>'}
            <p class="cover-date">Inspección registrada: ${e(formatDateTime(generatedAt))}</p>
        </section>
        <section class="report-section page-start report-metric">
            <h2>Inspección métrica</h2>
            <div class="metric-layout">
                <table class="metric-table" aria-label="Superficie por ambiente">
                    <thead><tr><th scope="col">Ambiente</th><th scope="col">Área (m²)</th></tr></thead>
                    <tbody>${report.areas.map(area => `<tr><td>${e(area.name)}</td><td>${e(formatMetric(area.calculatedAreaM2))}</td></tr>`).join('')}</tbody>
                    <tfoot><tr><th scope="row">Total</th><td>${e(formatMetric(totalArea))}</td></tr></tfoot>
                </table>
                <div>
                    <h3>Plano del inmueble</h3>
                    ${planPhoto ? figure(planPhoto, 'Plano del inmueble', 1000, 'plan') : '<p class="report-muted">Plano no disponible.</p>'}
                </div>
            </div>
            <div class="metric-note">
                <p class="report-muted">El área total corresponde a la suma de las mediciones de los ambientes inspeccionados.</p>
                <p><strong>${e(complianceText)}</strong></p>
                ${summary?.metricNotes ? `<p class="report-prose">${e(summary.metricNotes)}</p>` : ''}
            </div>
        </section>
        ${areaSections}
        <section class="report-section page-start report-conclusions">
            <h2>Conclusiones</h2>
            <div class="closing-text">
                <p class="report-prose">${e(summary?.generalConclusion || 'Sin conclusión general registrada.')}</p>
                <p class="report-muted">Este informe consolida los hallazgos observados en la fecha de inspección y debe complementarse con las acciones correctivas correspondientes para el inmueble evaluado.</p>
                <h3>Recomendaciones</h3>
                ${allRecommendations.length ? `<ul class="recommendations">${allRecommendations.map(rec => `<li>${e(rec)}</li>`).join('')}</ul>`
                    : '<p class="report-muted">No se generaron recomendaciones automáticas.</p>'}
            </div>
        </section>
        <section class="report-section page-start report-signatures">
            <h2>Cierre técnico</h2>
            ${details(info.filter(([label]) => ['Cliente', 'Dirección', 'Distrito', 'Fecha de inspección', 'Inmueble'].includes(label)))}
            <h3 class="signature-heading">Informe realizado e inspeccionado por</h3>
            <div class="signature-layout">
                ${signature({ label: 'Firma del inspector', url: inspectorSignature?.signatureUrl, name: inspectorName, role: inspectorRole,
                    registration: inspectorRole === 'arquitecto' ? capValue || 'No registrado' : null })}
                ${signature({ label: 'Firma del administrador', url: adminSignature?.url, name: 'Administrador', role: 'CURIEL' })}
            </div>
        </section>
    </main>
    ${preview ? `<footer class="report-footer">${CONTACT}</footer>` : ''}
</body>
</html>`;
}

module.exports = { CORPORATE_LAYOUT_ID, corporatePrintOptions, buildCorporateInspectionReportHtml };

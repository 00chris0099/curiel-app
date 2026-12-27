const path = require('path');
const fs = require('fs');
const config = require('../config');
const {
    HTML_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, DEPAINSPECT_LAYOUT_V3, isDepaInspectLayout,
    TUDEPACHECK_LAYOUT_ID, reportBrandName, buildAttachedInspectionHtml,
} = require('./inspectionReportTemplateHtml');
const { CORPORATE_LAYOUT_ID, buildCorporateInspectionReportHtml } = require('./historical/inspectionReportLayoutA4');
const { buildInspectionEvidence, buildMetricLayout } = require('./inspectionEvidenceLayout');
const { buildInspectionConclusions } = require('./inspectionConclusions');
const { TAGLINE, TUDEPACHECK_LOGO } = require('./tudepacheckLayout');
const { isWallArea } = require('../utils/wallMeasurements');

const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/, '&#39;');

const { previewImageUrl } = require('./reportMedia');

const formatDate = (value) => value ? new Date(value).toLocaleDateString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
}) : '---';

const formatDateTime = (value) => value ? new Date(value).toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
}) : '---';

const formatMetric = (value, suffix = '') => {
    if (value === null || value === undefined || value === '') return '---';
    const numeric = Number(value);
    return Number.isFinite(numeric) ? `${numeric.toFixed(2)}${suffix}` : '---';
};

const BOX = 'border:1px solid #d1d5db; border-radius:4px; padding:12px 16px; margin-bottom:16px;';
const SECTION_TITLE = 'font-size:16pt; font-weight:700; color:#111827; margin-bottom:10px; padding-bottom:6px; border-bottom:2px solid #2563eb;';
const INFO_LABEL = 'font-weight:700; color:#374151; padding:4px 8px; background:#f9fafb; width:160px; vertical-align:top;';
const INFO_VALUE = 'padding:4px 8px; color:#1a1a1a;';

const bundledLogo = (filename) => {
    try {
        return 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, filename)).toString('base64');
    } catch {
        return '';
    }
};
const LOGO_BASE64 = bundledLogo('logo-curiel.png');
const DEPAINSPECT_LOGO = bundledLogo('logo-depainspect-v1.png');


const buildSectionModels = (areas, observations, photos) => {
    let observationCounter = 1;
    const areaIds = new Set(areas.map(({ id }) => id));
    const observationIds = new Set(observations.map(({ id }) => id));
    const areaKey = (id) => areaIds.has(id) ? id : null;
    const addTo = (map, key, value) => {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(value);
    };
    const uniquePhotos = new Map();
    for (const photo of photos) {
        if (!photo?.url) continue;
        const context = observationIds.has(photo.observationId)
            ? ['observation', photo.observationId]
            : ['area', areaKey(photo.areaId)];
        const key = JSON.stringify([...context, photo.url]);
        const earlier = uniquePhotos.get(key);
        if (!earlier || (!earlier.isMain && photo.isMain)) uniquePhotos.set(key, photo);
    }
    const photosByArea = new Map();
    const photosByObservation = new Map();
    const observationsByArea = new Map();
    for (const photo of uniquePhotos.values()) {
        if (observationIds.has(photo.observationId)) addTo(photosByObservation, photo.observationId, photo);
        else addTo(photosByArea, areaKey(photo.areaId), photo);
    }
    for (const obs of observations) addTo(observationsByArea, areaKey(obs.areaId), obs);
    const unassigned = observationsByArea.has(null) || photosByArea.has(null)
        ? [{ id: null, name: 'Evidencia sin área asignada' }] : [];
    return [...areas, ...unassigned].map((area) => {
        const areaPhotos = photosByArea.get(area.id) || [];
        const areaObservations = (observationsByArea.get(area.id) || []).map((obs) => ({
            ...obs,
            sequence: observationCounter++,
            photos: photosByObservation.get(obs.id) || []
        }));

        // Solo la foto marcada explícitamente como principal genera la hoja completa.
        // Se excluye de la grilla de evidencias de la sección para que NO se duplique
        // la misma imagen en el informe (aparece una sola vez, en la hoja completa).
        const mainPhoto = areaPhotos.find((p) => p.isMain) || null;
        const sectionPhotos = mainPhoto
            ? areaPhotos.filter((p) => p.id !== mainPhoto.id)
            : areaPhotos;

        return {
            title: area.name.toUpperCase(),
            areas: [area],
            areaPhotos: sectionPhotos,
            mainPhoto,
            observations: areaObservations
        };
    });
};

const buildObservationPhotos = (photos, image) => {
    if (!photos || !photos.length) {
        return `<p style="color:#9ca3af; font-style:italic; font-size:10pt;">Sin evidencia fotografica.</p>`;
    }
    return photos.map((photo) => `
        <div style="margin-bottom:12px; break-inside:avoid;">
            ${image(photo.url, photo.caption || 'Evidencia fotográfica', 'max-width:100%; max-height:200px; object-fit:contain; display:block; border:1px solid #e5e7eb; background:#f9fafb;', 800)}
            ${photo.caption ? `<p style="font-size:9pt; color:#6b7280; margin-top:3px;">${escapeHtml(photo.caption)}</p>` : ''}
        </div>
    `).join('');
};

const buildAreaPhotos = (photos, image) => {
    if (!photos || !photos.length) return '';
    return `
        <div style="margin-bottom:16px;">
            <p style="font-size:10pt; font-weight:700; color:#374151; margin-bottom:8px; padding-bottom:4px; border-bottom:1px solid #e5e7eb;">Evidencia del area</p>
            <div style="display:flex; flex-wrap:wrap; gap:12px;">
                ${photos.map((photo) => `
                    <div style="flex:1; min-width:200px; max-width:48%; break-inside:avoid;">
                        ${image(photo.url, photo.caption || 'Foto del área', 'width:100%; max-height:220px; object-fit:contain; display:block; border:1px solid #e5e7eb; background:#f9fafb;', 800)}
                        ${photo.caption ? `<p style="font-size:9pt; color:#6b7280; margin-top:4px; font-style:italic;">${escapeHtml(photo.caption)}</p>` : '<p style="font-size:9pt; color:#dc2626; margin-top:4px; font-style:italic;">Nota obligatoria pendiente</p>'}
                    </div>
                `).join('')}
            </div>
        </div>
    `;
};

const buildReportModel = (reportData) => {
    const { inspection, metadata, areas, photos, logoUrl, layoutVersion, conclusionHighlights, conclusionPolicy, metricPolicy } = reportData;
    const isTuDepaCheck = layoutVersion === TUDEPACHECK_LAYOUT_ID;
    // The TuDepaCheck template has no recommendations. Its priority scale ends at Grave.
    const observations = isTuDepaCheck ? reportData.observations.map(item => ({
        ...item, recommendation: null, severity: item.severity === 'critica' ? 'alta' : item.severity,
    })) : reportData.observations;
    const summary = isTuDepaCheck && reportData.summary ? { ...reportData.summary, finalRecommendations: null } : reportData.summary;
    const recommendations = isTuDepaCheck ? null : reportData.recommendations;
    const buildingPhoto = photos.find((p) => p.type === 'edificio') || null;
    const planPhoto = photos.find((p) => p.type === 'plano') || null;
    const currentLayout = layoutVersion === DEPAINSPECT_LAYOUT_ID;
    const detailed = isTuDepaCheck || currentLayout || layoutVersion === DEPAINSPECT_LAYOUT_V3;
    const storedTotal = summary?.totalAreaM2;
    const totalArea = detailed && storedTotal != null && Number.isFinite(Number(storedTotal))
        ? Number(storedTotal) : areas.reduce((sum, area) => sum + Number(area.calculatedAreaM2 || 0), 0);
    const sections = buildSectionModels(areas, observations, photos.filter((p) =>
        p.type !== 'edificio' && p.type !== 'plano'));
    const inspectorName = inspection.inspector?.fullName
        || `${inspection.inspector?.firstName || ''} ${inspection.inspector?.lastName || ''}`.trim()
        || 'Sin asignar';
    const inspectorRole = inspection.inspector?.roles?.[0]?.name || inspection.inspector?.role || 'inspector';
    const capValue = inspection.inspector?.capNumber || inspection.inspector?.cap || inspection.inspector?.registrationNumber || null;
    const district = metadata.district || inspection.state || 'Lima';
    const province = inspection.city || 'Lima';
    const address = metadata.exactAddress || inspection.address;
    const buildingName = metadata.buildingName || 'No registrado';
    const apartmentNumber = metadata.apartmentNumber || 'No registrado';
    const serviceType = metadata.serviceType || inspection.inspectionType;

    const muros = areas.find((area) => detailed ? isWallArea(area.name) : area.name.trim().toLowerCase() === 'muros y vanos');
    const measured = muros?.calculatedAreaM2;
    const calculatedPercent = measured != null && measured !== '' && Number.isFinite(Number(measured)) && totalArea > 0
        ? (Number(measured) * 100 / totalArea).toFixed(1) : null;
    const wallWindowPercent = calculatedPercent ?? metadata.wallWindowPercent ?? metadata.pctMurosVanos ?? null;
    // The note already states the percentage; archived reports keep both lines.
    const complianceText = metricPolicy === 'automatic-v1' && summary?.metricNotes?.trim() ? '' : wallWindowPercent !== null
        ? `Porcentaje de muros y vanos registrado: ${wallWindowPercent}%.`
        : 'No se registró el porcentaje de muros y vanos.';

    const allRecommendations = [];
    const groups = ['pintura', 'estructura', 'instalaciones', 'acabados'];
    groups.forEach((group) => {
        const items = recommendations?.[group] || [];
        items.forEach((item) => allRecommendations.push(item));
    });
    const manualRecs = (summary?.finalRecommendations || '')
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean);
    manualRecs.forEach((item) => allRecommendations.push(item));

    // The table must add up to the declared total, with walls as its last row.
    const metricRows = metricPolicy === 'automatic-v1' ? [
        ...areas.filter(area => !area.outsideDeclared && !isWallArea(area.name)), ...(muros ? [muros] : []),
    ] : areas;

    const isDepaInspect = isDepaInspectLayout(layoutVersion);
    const evidence = detailed ? buildInspectionEvidence(sections, formatMetric) : null;
    return {
        buildingPhoto, planPhoto, sections, totalArea, inspectorName, inspectorRole, capValue,
        district, province, address, buildingName, apartmentNumber, serviceType, complianceText,
        allRecommendations: [...new Set(allRecommendations)],
        metricLayout: currentLayout ? buildMetricLayout(metricRows, summary?.metricNotes, planPhoto?.caption) : null,
        metricRows,
        evidence,
        conclusions: evidence ? buildInspectionConclusions(sections, summary, evidence, conclusionHighlights, conclusionPolicy === 'observed-v1') : null,
        brandName: reportBrandName(layoutVersion),
        logoSrc: isTuDepaCheck ? TUDEPACHECK_LOGO : isDepaInspect ? DEPAINSPECT_LOGO : logoUrl || LOGO_BASE64,
        isDepaInspect,
        isTuDepaCheck,
    };
};

// Snapshots predating the corporate layout must render as originally approved.
const usesLegacyLayout = (reportData, archived) => Boolean(archived && !reportData.layoutVersion);
const usesCorporateArchive = (reportData, archived) => Boolean(archived && reportData.layoutVersion === CORPORATE_LAYOUT_ID);

const buildInspectionReportHtml = (reportData, { preview = false, media, archived = false } = {}) => {
    const model = buildReportModel(reportData);
    const source = (url, width) => {
        const asset = media?.get(url);
        return media
            ? (asset ? `data:image/${asset.type === 'jpg' ? 'jpeg' : 'png'};base64,${asset.data.toString('base64')}` : '')
            : previewImageUrl(url, width);
    };
    const image = (url, alt, style, width = 800, eager = false, unavailableLabel = alt) => {
        const src = source(url, width);
        return src
            ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" ${preview && !eager ? 'loading="lazy"' : ''} referrerpolicy="no-referrer"${style ? ` style="${style}"` : ''} />`
            : `<p>Imagen no disponible: ${escapeHtml(unavailableLabel)}</p>`;
    };
    if (usesLegacyLayout(reportData, archived)) return buildLegacyInspectionReportHtml(reportData, model, image, preview);
    const render = usesCorporateArchive(reportData, archived) ? buildCorporateInspectionReportHtml : buildAttachedInspectionHtml;
    return render(reportData, model, {
        preview, image, escapeHtml, formatDate, formatDateTime, formatMetric,
        brandImage: source(model.logoSrc, 300),
        tagline: model.isTuDepaCheck ? TAGLINE : reportData.companyTagline || config.pdf.companyTagline,
    });
};

const buildLegacyInspectionReportHtml = (reportData, model, image, preview) => {
    const { inspection, areas, summary, inspectorSignature, adminSignature, generatedAt, companyTagline } = reportData;
    const {
        buildingPhoto, planPhoto, sections, totalArea, inspectorName, inspectorRole, capValue,
        district, province, address, buildingName, apartmentNumber, serviceType, complianceText, allRecommendations, logoSrc
    } = model;

    const buildHeader = () => `
        <div class="report-header" style="position:fixed; top:0; left:0; right:0; height:56px; display:flex; align-items:center; justify-content:space-between; padding:0 18mm; border-bottom:2px solid #24385A; background:#fff; z-index:100;">
            <div style="display:flex; align-items:center;">
                ${logoSrc ? image(logoSrc, 'CURIEL', 'height:48px; width:auto;', 300, true) : ''}
            </div>
            <div style="font-size:9pt; color:#6b7280; font-style:italic; text-align:center; flex:1; padding:0 16px;">
                Protegemos la inversion de tu departamento
            </div>
            <div style="width:80px;"></div>
        </div>
    `;

    return `
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${preview ? 'https: ' : ''}data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
    <title>Informe de Inspeccion - ${escapeHtml(inspection.projectName)}</title>
    <style>
        @page {
            size: A4;
            margin: 76px 0 58px 0;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: Arial, Helvetica, sans-serif;
            color: #1a1a1a;
            font-size: 10.5pt;
            line-height: 1.4;
            background: #fff;
            padding: 0 18mm;
        }
        .page-break { page-break-before: always; }
        p, td, h1 { overflow-wrap: anywhere; }
        ${preview ? `
        body { max-width: 900px; margin: auto; padding: 0 clamp(14px, 4vw, 68px) 28px; }
        .report-header { position: static !important; padding: 0 !important; }
        .report-section { padding-top: 24px; }
        @media (max-width: 570px) {
            .report-columns { flex-direction: column; }
            .report-columns > div { width: 100% !important; min-width: 0 !important; }
            .report-header > div:last-child { display: none; }
            td { width: auto !important; }
        }` : ''}
    </style>
</head>
<body>

    ${preview ? buildHeader() : ''}

    <!-- PORTADA -->
    <div class="report-section" style="page-break-after:always;">

        <h1 style="font-size:26pt; font-weight:700; color:#111827; margin-bottom:6mm;">INFORME DE INSPECCION</h1>
        <p style="font-weight:700; margin-bottom:10px;">${escapeHtml(inspection.projectName)}</p>
        <p style="font-size:10.5pt; color:#6b7280; max-width:400px; margin-bottom:8mm; line-height:1.5;">
            Informe tecnico profesional elaborado con criterios inmobiliarios, metricos y fotograficos para revision tecnica integral del inmueble.
        </p>

        <!-- INFORMACION GENERAL - CUADRO -->
        <table style="width:100%; border-collapse:collapse; ${BOX}" cellpadding="0" cellspacing="0">
            <tr>
                <td colspan="2" style="${SECTION_TITLE} border-bottom:2px solid #2563eb;">INFORMACION GENERAL</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Cliente</td>
                <td style="${INFO_VALUE}">${escapeHtml(inspection.clientName)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Direccion</td>
                <td style="${INFO_VALUE}">${escapeHtml(address)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Distrito</td>
                <td style="${INFO_VALUE}">${escapeHtml(district)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Provincia</td>
                <td style="${INFO_VALUE}">${escapeHtml(province)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Edificio</td>
                <td style="${INFO_VALUE}">${escapeHtml(buildingName)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Fecha de inspeccion</td>
                <td style="${INFO_VALUE}">${escapeHtml(formatDate(inspection.scheduledDate))}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Inmueble</td>
                <td style="${INFO_VALUE}">${escapeHtml(apartmentNumber)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Servicio</td>
                <td style="${INFO_VALUE}">${escapeHtml(serviceType)}</td>
            </tr>
        </table>

        ${buildingPhoto ? `
        <div style="border:1px solid #d1d5db; overflow:hidden; margin-top:6mm; display:flex; align-items:center; flex-direction:column; background:#f9fafb;">
            ${image(buildingPhoto.url, 'Foto del edificio', 'max-width:100%; max-height:280px; object-fit:contain; display:block;', 1000)}
            ${buildingPhoto.caption ? `<p>${escapeHtml(buildingPhoto.caption)}</p>` : ''}
        </div>
        ` : `
        <div style="width:100%; height:180px; display:flex; align-items:center; justify-content:center; color:#9ca3af; font-style:italic; background:#f9fafb; border:1px solid #e5e7eb;">
            Foto del edificio no disponible
        </div>
        `}

        <div style="margin-top:auto; padding-top:10mm; border-top:1px solid #d1d5db; display:flex; justify-content:space-between; font-size:9pt; color:#9ca3af;">
            <span>Inspección registrada: ${escapeHtml(formatDateTime(generatedAt))}</span>
            <span>${escapeHtml(companyTagline || config.pdf.companyTagline)}</span>
        </div>
    </div>

    <!-- INSPECCION METRICA - SPLIT: tabla izquierda + plano derecha -->
    <div class="page-break report-section">
        <div class="report-columns" style="display:flex; gap:16px; align-items:flex-start;">
            <!-- Left: Metric Table (50%) -->
            <div style="width:50%;">
                <table style="width:100%; border-collapse:collapse; ${BOX}" cellpadding="0" cellspacing="0">
                    <tr>
                        <td colspan="2" style="${SECTION_TITLE}">INSPECCION METRICA</td>
                    </tr>
                    <tr style="background:#f9fafb;">
                        <td style="font-weight:700; text-transform:uppercase; font-size:9pt; color:#6b7280; padding:6px 8px; border-bottom:2px solid #d1d5db;">Ambiente</td>
                        <td style="font-weight:700; text-transform:uppercase; font-size:9pt; color:#6b7280; padding:6px 8px; border-bottom:2px solid #d1d5db; text-align:right;">Area (m2)</td>
                    </tr>
                    ${areas.map((area) => `
                    <tr>
                        <td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">${escapeHtml(area.name)}</td>
                        <td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right;">${escapeHtml(formatMetric(area.calculatedAreaM2))}</td>
                    </tr>
                    `).join('')}
                    <tr style="font-weight:700;">
                        <td style="padding:8px; border-top:2px solid #d1d5db; border-bottom:2px solid #d1d5db;">TOTAL</td>
                        <td style="padding:8px; border-top:2px solid #d1d5db; border-bottom:2px solid #d1d5db; text-align:right;">${escapeHtml(formatMetric(totalArea))}</td>
                    </tr>
                </table>
                <p style="font-size:9.5pt; color:#6b7280; font-style:italic;">
                    El area total corresponde a la suma de las mediciones individuales de cada ambiente inspeccionado.
                </p>
            </div>

            <!-- Right: Plan Photo (50%) -->
            <div style="width:50%; ${BOX} display:flex; flex-direction:column; align-items:center; justify-content:flex-start;">
                <p style="font-size:12pt; font-weight:700; color:#111827; margin-bottom:10px; text-align:center;">PLANO DEL INMUEBLE</p>
                ${planPhoto ? `
                    ${image(planPhoto.url, 'Plano del inmueble', 'width:100%; max-height:320px; object-fit:contain; display:block; border:1px solid #e5e7eb;', 1000)}
                    ${planPhoto.caption ? `<p style="font-size:9pt; color:#6b7280; margin-top:6px; text-align:center;">${escapeHtml(planPhoto.caption)}</p>` : ''}
                ` : `
                    <div style="width:100%; height:240px; display:flex; align-items:center; justify-content:center; color:#9ca3af; font-style:italic; background:#f9fafb; border:1px solid #e5e7eb;">
                        Plano no disponible
                    </div>
                `}
            </div>
        </div>

        <!-- Compliance text -->
        <div style="margin-top:16px; padding:12px 16px; background:#f0fdf4; border:1px solid #86efac; border-radius:4px;">
            <p style="font-size:10.5pt; color:#166534; font-weight:600;">
                ${escapeHtml(complianceText)}
            </p>
            ${summary?.metricNotes ? `<p style="margin-top:8px; white-space:pre-wrap;">${escapeHtml(summary.metricNotes)}</p>` : ''}
        </div>
    </div>

    <!-- SECCIONES POR AMBIENTE -->
    ${sections.map((section) => {
        if (!section.mainPhoto && !section.areaPhotos.length && !section.observations.length) return '';
        const areaPhotosBlock = buildAreaPhotos(section.areaPhotos, image);
        const observationBlocks = section.observations.length
            ? section.observations.map((obs) => `
                <div style="margin-bottom:16px; page-break-inside:avoid;">
                    <p style="font-size:10pt; font-weight:700; color:#374151; margin-bottom:4px;">Observación ${obs.sequence}${obs.title ? ` - ${escapeHtml(obs.title)}` : ''}</p>
                    ${buildObservationPhotos(obs.photos, image)}
                    <p style="font-size:10.5pt; color:#1a1a1a; line-height:1.4; margin-bottom:4px;">${escapeHtml(obs.description)}</p>
                    <p style="font-size:9.5pt; color:#6b7280;">
                        <strong>Tipo:</strong> ${escapeHtml(obs.type)}
                        ${obs.severity ? ` &middot; <strong>Severidad:</strong> ${escapeHtml(obs.severity)}` : ''}
                        ${obs.metricValue != null ? ` &middot; <strong>Metrica:</strong> ${escapeHtml(formatMetric(obs.metricValue, obs.metricUnit ? ` ${obs.metricUnit}` : ''))}` : ''}
                        ${obs.recommendation ? ` &middot; <strong>Recomendacion:</strong> ${escapeHtml(obs.recommendation)}` : ''}
                    </p>
                </div>
            `).join('')
            : '<p style="color:#9ca3af; font-style:italic; font-size:10pt; padding:12px 0;">No se registraron observaciones tecnicas en esta seccion.</p>';

        const mainPhotoBlock = section.mainPhoto ? `
            <div class="page-break report-section">
                <h2 style="font-size:16pt; font-weight:700; text-transform:uppercase; color:#111827; letter-spacing:0.02em; margin-bottom:12px; padding-bottom:6px; border-bottom:2px solid #2563eb;">
                    ${escapeHtml(section.title)}
                </h2>
                <div style="border:1px solid #d1d5db; border-radius:4px; overflow:hidden; background:#f9fafb; display:flex; flex-direction:column; align-items:center; padding:12px;">
                    ${image(section.mainPhoto.url, section.mainPhoto.caption || 'Foto principal del área', 'width:100%; max-height:620px; object-fit:contain; display:block;', 1200)}
                    ${section.mainPhoto.caption ? `<p style="font-size:11pt; color:#374151; margin-top:12px; text-align:center; font-weight:600;">${escapeHtml(section.mainPhoto.caption)}</p>` : ''}
                </div>
                <p style="font-size:9.5pt; color:#6b7280; font-style:italic; margin-top:8px;">
                    Imagen principal del ambiente.
                </p>
            </div>
        ` : '';

        return `
            ${mainPhotoBlock}
            <div class="page-break report-section">
                <h2 style="font-size:16pt; font-weight:700; text-transform:uppercase; color:#111827; letter-spacing:0.02em; margin-bottom:12px; padding-bottom:6px; border-bottom:2px solid #2563eb;">
                    ${escapeHtml(section.title)}
                </h2>
                ${areaPhotosBlock}
                ${observationBlocks}
            </div>
        `;
    }).join('')}

    <!-- RECOMENDACIONES -->
    <div class="report-section" style="margin-top:18px;">
        <table style="width:100%; border-collapse:collapse; ${BOX}" cellpadding="0" cellspacing="0">
            <tr>
                <td style="${SECTION_TITLE}">RECOMENDACIONES</td>
            </tr>
            <tr>
                <td style="padding:8px;">
                    ${allRecommendations.length
                        ? `<ul style="padding-left:20px;">
                            ${allRecommendations.map((rec) => `<li style="margin-bottom:8px; font-size:10.5pt; line-height:1.45;">${escapeHtml(rec)}</li>`).join('')}
                        </ul>`
                        : '<p style="color:#9ca3af; font-style:italic; font-size:10pt;">No se generaron recomendaciones automaticas.</p>'
                    }
                </td>
            </tr>
        </table>
    </div>

    <!-- CIERRE TECNICO - CUADRO -->
    <div class="report-section" style="margin-top:18px; break-inside:avoid;">
        <table style="width:100%; border-collapse:collapse; ${BOX}" cellpadding="0" cellspacing="0">
            <tr>
                <td colspan="2" style="${SECTION_TITLE}">CIERRE TECNICO</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Cliente</td>
                <td style="${INFO_VALUE}">${escapeHtml(inspection.clientName)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Direccion</td>
                <td style="${INFO_VALUE}">${escapeHtml(address)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Distrito</td>
                <td style="${INFO_VALUE}">${escapeHtml(district)}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Fecha</td>
                <td style="${INFO_VALUE}">${escapeHtml(formatDate(inspection.scheduledDate))}</td>
            </tr>
            <tr>
                <td style="${INFO_LABEL}">Inmueble</td>
                <td style="${INFO_VALUE}">${escapeHtml(apartmentNumber)}</td>
            </tr>
        </table>

        <div style="${BOX}">
            <p style="font-size:10.5pt; line-height:1.5; margin-bottom:8mm; text-align:justify;">
                ${escapeHtml(summary?.generalConclusion || 'Sin conclusion general registrada.')}
            </p>
            <p style="font-size:9pt; color:#9ca3af; font-style:italic; margin-bottom:12mm;">
                Este informe consolida los hallazgos observados en la fecha de inspeccion y debe complementarse con las acciones correctivas correspondientes para el inmueble evaluado.
            </p>

            <div class="report-columns" style="display:flex; gap:40px; margin-bottom:12px; break-inside:avoid;">
                <!-- Firma del Inspector -->
                <div style="flex:1;">
                    <p style="font-size:9.5pt; color:#6b7280; margin-bottom:12px;">
                        El presente informe fue realizado e inspeccionado por:
                    </p>
                    ${inspectorSignature?.signatureUrl
                        ? image(inspectorSignature.signatureUrl, 'Firma del inspector', 'max-height:80px; max-width:200px; object-fit:contain; margin-bottom:8px;', 400)
                        : `<p style="color:#9ca3af; font-style:italic; font-size:9.5pt; margin-bottom:8px;">Firma pendiente</p>`
                    }
                    <hr style="border:none; border-top:2px solid #1a1a1a; width:220px; margin-bottom:8px;" />
                    <p style="font-size:10.5pt; font-weight:700; color:#1a1a1a;">${escapeHtml(inspectorName)}</p>
                    <p style="font-size:9.5pt; color:#6b7280;">${escapeHtml(inspectorRole)}</p>
                    ${inspectorRole === 'arquitecto' ? `<p style="font-size:9.5pt; color:#6b7280;">CAP: ${escapeHtml(capValue || 'No registrado')}</p>` : ''}
                </div>

                <!-- Firma del Administrador -->
                <div style="flex:1;">
                    <p style="font-size:9.5pt; color:#6b7280; margin-bottom:12px;">
                        Vo.Bo. del administrador:
                    </p>
                    ${adminSignature?.url
                        ? image(adminSignature.url, 'Firma del administrador', 'max-height:80px; max-width:200px; object-fit:contain; margin-bottom:8px;', 400)
                        : `<p style="color:#9ca3af; font-style:italic; font-size:9.5pt; margin-bottom:8px;">Firma pendiente</p>`
                    }
                    <hr style="border:none; border-top:2px solid #1a1a1a; width:220px; margin-bottom:8px;" />
                    <p style="font-size:10.5pt; font-weight:700; color:#1a1a1a;">Administrador</p>
                    <p style="font-size:9.5pt; color:#6b7280;">CURIEL</p>
                </div>
            </div>
        </div>
    </div>

</body>
</html>
    `;
};

module.exports = {
    buildInspectionReportHtml, buildReportModel, usesLegacyLayout, usesCorporateArchive,
    HTML_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, TUDEPACHECK_LAYOUT_ID, isDepaInspectLayout, escapeHtml, formatDate, formatDateTime, formatMetric
};

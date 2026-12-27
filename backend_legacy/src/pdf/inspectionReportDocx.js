const {
    AlignmentType, Bookmark, BorderStyle, Document, Footer, HeadingLevel, HeightRule, ImageRun, InternalHyperlink,
    LevelFormat, PageNumber, Packer, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlignTable, WidthType,
} = require('docx');
const { buildReportModel, formatDate, formatDateTime, formatMetric } = require('./inspectionReportTemplate');
const { copyLabel, copySourceNote } = require('./reportReissueLabel');
const { highlightText } = require('./inspectionConclusions');

const PAGE_WIDTH = 11906; // A4, igual que el informe impreso.
const MARGIN = 1021;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
// Los controles de texto sin representación en XML no se escriben al documento.
// eslint-disable-next-line no-control-regex
const clean = (value) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const lines = (value) => clean(value).split(/\r\n?|\n/);
const runs = (value, options = {}) => lines(value).map((text, i) => new TextRun({ ...options, text, break: i ? 1 : undefined }));
const paragraph = (value, options = {}) => new Paragraph({ children: runs(value), ...options });
const heading = (value, level = HeadingLevel.HEADING_1) => paragraph(value, { heading: level, keepNext: true });
const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9D9D9' };

const table = (headings, records, widths, headerColor = 'EEF2F7') => {
    const row = (values, tableHeader = false) => new TableRow({
        tableHeader,
        children: values.map((value, index) => new TableCell({
            width: { size: widths[index], type: WidthType.DXA },
            shading: tableHeader ? { fill: headerColor } : undefined,
            children: [new Paragraph({ spacing: { after: 0 }, children: runs(value || '—', { bold: tableHeader }) })]
        }))
    });
    return new Table({
        width: { size: widths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: widths,
        margins: { top: 85, bottom: 85, left: 150, right: 150 },
        borders: { top: border, left: border, bottom: border, right: border, insideHorizontal: border, insideVertical: border },
        rows: [row(headings, true), ...records.map((values) => row(values))]
    });
};

function figure(media, url, label, caption, maxWidth, maxHeight, alignment = AlignmentType.CENTER, keepNext = false) {
    if (!url) return [];
    const asset = media.get(url);
    if (!asset) throw new Error('Falta la imagen en la versión del informe');
    const ratio = Math.min(maxWidth / asset.width, maxHeight / asset.height, 1);
    const picture = new ImageRun({
        type: asset.type,
        data: asset.data,
        transformation: { width: Math.max(1, Math.round(asset.width * ratio)), height: Math.max(1, Math.round(asset.height * ratio)) },
        altText: { name: clean(label), title: clean(label), description: clean(caption || label) }
    });
    return [
        new Paragraph({ children: [picture], keepNext: Boolean(caption || keepNext), alignment, spacing: { before: 100, after: 60 } }),
        ...(caption ? [paragraph(caption, { style: 'Caption', alignment })] : [])
    ];
}

const bookmarkId = (target) => target.replace(/-/g, '_');
const plainBorder = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const detailParagraph = (value) => paragraph(value, { wordWrap: true, widowControl: true });
const evidenceHeading = (value) => paragraph(value, { heading: HeadingLevel.HEADING_1, keepNext: true, pageBreakBefore: true });

function evidenceCaption(card) {
    return new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 45, after: 125, line: 225 },
        wordWrap: true,
        children: [
            new TextRun({ text: `${card.badge[0]}  `, bold: true, color: card.badge[2], size: 18 }),
            ...(card.anchor ? [new Bookmark({ id: bookmarkId(card.anchor), children: [new TextRun({ text: `${card.number}. `, bold: true, size: 18 })] })]
                : [new TextRun({ text: `${card.number}. `, bold: true, size: 18 })]),
            ...runs(card.text, { size: 18 }),
            ...(card.target ? [new InternalHyperlink({
                anchor: bookmarkId(card.target),
                children: [new TextRun({ text: card.reference.startsWith('Hallazgo ') ? `Ver observación ${card.number}`
                    : `Ver ${card.reference.toLowerCase()}`, break: 1, size: 16, color: '0A3062', underline: {} })],
            })] : []),
        ],
    });
}

function evidenceGallery(media, cards) {
    const firstWidth = Math.floor(CONTENT_WIDTH / 3);
    const widths = [firstWidth, firstWidth, CONTENT_WIDTH - firstWidth * 2];
    const row = (items, captions) => new TableRow({
        cantSplit: true,
        ...(captions ? {} : { height: { value: 3950, rule: HeightRule.ATLEAST } }),
        children: widths.map((width, index) => {
            const card = items[index];
            return new TableCell({
                width: { size: width, type: WidthType.DXA },
                verticalAlign: captions ? VerticalAlignTable.TOP : VerticalAlignTable.CENTER,
                children: !card ? [paragraph('', { spacing: { before: 0, after: 0 } })]
                    : captions ? [evidenceCaption(card)]
                        : figure(media, card.item.url, card.reference || `Foto ${card.number} del ambiente`, '', 204, 250),
            });
        })
    });
    const rows = [];
    for (let index = 0; index < cards.length; index += 3) {
        const items = cards.slice(index, index + 3);
        rows.push(row(items, false), row(items, true));
    }
    return new Table({
        width: { size: CONTENT_WIDTH, type: WidthType.DXA },
        columnWidths: widths, layout: TableLayoutType.FIXED,
        margins: { top: 50, bottom: 50, left: 110, right: 110 },
        borders: { top: plainBorder, left: plainBorder, bottom: plainBorder, right: plainBorder, insideHorizontal: plainBorder, insideVertical: plainBorder },
        rows,
    });
}

function appendEvidence(children, sections, media) {
    for (const section of sections) {
        const { title, hero, galleries, observationNotes } = section;
        if (hero) {
            children.push(evidenceHeading(title),
                ...figure(media, hero.item.url, 'Foto principal del área', '', 640, 710, AlignmentType.CENTER, true),
                evidenceCaption(hero));
        }
        if (observationNotes.length) {
            children.push(evidenceHeading(title), heading('Observaciones', HeadingLevel.HEADING_2));
            for (const entry of observationNotes) {
                children.push(new Paragraph({
                    heading: HeadingLevel.HEADING_2,
                    keepNext: true,
                    children: [
                        new Bookmark({ id: bookmarkId(entry.id), children: [new TextRun(entry.label)] }),
                        new TextRun({ text: `  ${entry.badge[0]}`, color: entry.badge[2], size: 19 }),
                    ],
                }));
                children.push(...entry.paragraphs.map(detailParagraph));
            }
        }
        for (const cards of galleries) {
            children.push(evidenceHeading(title), evidenceGallery(media, cards));
        }
    }
}

function appendMetrics(children, model, media, headerColor) {
    const { pages, caption, initial, continued, extra } = model.metricLayout;
    const leftWidth = Math.floor(CONTENT_WIDTH * 0.4);
    const gutter = 230;
    const rightWidth = CONTENT_WIDTH - leftWidth - gutter;
    const noBorders = { top: plainBorder, left: plainBorder, bottom: plainBorder, right: plainBorder,
        insideHorizontal: plainBorder, insideVertical: plainBorder };
    const cell = (width, cellChildren) => new TableCell({ width: { size: width, type: WidthType.DXA },
        verticalAlign: VerticalAlignTable.TOP, children: cellChildren });
    pages.forEach((areas, index) => {
        children.push(evidenceHeading(index ? 'Inspección métrica (continuación)' : 'Inspección métrica'));
        const records = areas.map(area => [area.name, formatMetric(area.calculatedAreaM2)]);
        if (index === pages.length - 1) records.push(['Área total', formatMetric(model.totalArea)]);
        if (index) {
            children.push(table(['Ambiente', 'm²'], records, [CONTENT_WIDTH - 2050, 2050], headerColor));
            return;
        }
        const measurements = table(['Ambiente', 'm²'], records, [leftWidth - 1050, 1050], headerColor);
        const plan = model.planPhoto
            ? figure(media, model.planPhoto.url, 'Plano del inmueble', caption, 365, 420)
            : [paragraph('No se registró un plano.')];
        children.push(new Table({
            width: { size: CONTENT_WIDTH, type: WidthType.DXA }, columnWidths: [leftWidth, gutter, rightWidth],
            layout: TableLayoutType.FIXED, borders: noBorders,
            margins: { left: 0, right: 110 },
            rows: [new TableRow({ cantSplit: true, children: [
                cell(leftWidth, [measurements, paragraph('', { spacing: { after: 0, line: 20 } })]),
                cell(gutter, [paragraph('', { spacing: { after: 0, line: 20 } })]),
                cell(rightWidth, [heading('Plano del inmueble', HeadingLevel.HEADING_2), ...plan]),
            ] })],
        }));
        if (model.complianceText) children.push(paragraph(model.complianceText, { spacing: { before: 180, after: 100 } }));
        if (initial) children.push(heading('Observaciones de muros y vanos', HeadingLevel.HEADING_2), detailParagraph(initial));
    });
    for (const part of continued) {
        children.push(evidenceHeading('Inspección métrica (continuación)'),
            heading('Observaciones de muros y vanos (continuación)', HeadingLevel.HEADING_2), detailParagraph(part));
    }
    if (extra.length) children.push(evidenceHeading('Notas de la inspección métrica'), ...extra.map(detailParagraph));
}

function appendClosing(children, model, general, media, inspectorSignature, adminSignature, reissue) {
    const { status, counts, groups, limitation, conclusion, complementary } = model.conclusions;
    children.push(
        evidenceHeading('Conclusiones'),
        paragraph(`Estado del inmueble: ${status[0]}`, { keepNext: true }),
        paragraph(`Observaciones: Grave ${counts.grave} · Media ${counts.media} · Baja ${counts.baja} · Informativa ${counts.info_}`),
        ...groups.map(group => paragraph(`${group.name}: ${group.status[0]} · ${group.references.slice(0, 3).map(ref => ref.label).join(', ')}${group.references.length > 3 ? ` · ${group.references.length - 3} más en Observaciones` : ''}`, { wordWrap: true })),
        detailParagraph(limitation),
        ...groups.flatMap(group => group.highlights.length
            ? [heading(group.name, HeadingLevel.HEADING_2), ...group.highlights.map(item => detailParagraph(highlightText(item)))] : []),
        detailParagraph(`Conclusión general: ${conclusion}`),
        ...complementary.map(detailParagraph),
        evidenceHeading('Informe de inspección'),
        heading('Información general', HeadingLevel.HEADING_2),
        table(['Campo', 'Detalle'], general.filter(([label]) => label !== 'Servicio'), [2850, CONTENT_WIDTH - 2850], 'F2BF51')
    );
    if (reissue) {
        children.push(paragraph(copySourceNote(reissue)));
        return;
    }
    const images = [[inspectorSignature?.signatureUrl, 'Firma del inspector'], [adminSignature?.url, 'Firma del administrador']].filter(([url]) => url);
    if (!images.length) return;
    children.push(heading('Informe realizado e inspeccionado por', HeadingLevel.HEADING_2), new Table({
        width: { size: CONTENT_WIDTH, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: images.map(() => CONTENT_WIDTH / images.length),
        borders: { top: plainBorder, left: plainBorder, bottom: plainBorder, right: plainBorder, insideHorizontal: plainBorder, insideVertical: plainBorder },
        rows: [new TableRow({ cantSplit: true, children: images.map(([url, label]) => new TableCell({
            verticalAlign: VerticalAlignTable.CENTER,
            children: figure(media, url, label, '', 300, 185),
        })) })],
    }));
}

async function buildInspectionReportDocx(report, media) {
    const { inspection, areas, summary, inspectorSignature, adminSignature, generatedAt, reissue } = report;
    const model = buildReportModel(report);
    const currentLayout = Boolean(model.metricLayout);
    const brand = model.brandName;
    const headerColor = model.isDepaInspect ? 'F2BF51' : undefined;
    const photo = (item, label, width = 530, height = 310, caption = item?.caption) =>
        figure(media, item?.url, label, caption, width, height);
    const general = [
        ['Cliente', inspection.clientName],
        ['Dirección', model.address],
        ['Distrito', model.district],
        ['Provincia', model.province],
        ['Edificio', model.buildingName],
        ['Fecha de inspección', formatDate(inspection.scheduledDate)],
        ['Inmueble', model.apartmentNumber],
        ['Servicio', model.serviceType],
    ];
    const compact = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();
    const overflow = [];
    const coverRows = currentLayout ? general.map(([label, value]) => {
        if (compact(value).length <= 110) return [label, value];
        overflow.push(`${label}: ${value}`);
        return [label, 'Ver información general (continuación).'];
    }) : general;
    const coverTitle = currentLayout && compact(inspection.projectName).length > 125
        ? 'Ver información general (continuación).' : inspection.projectName || '';
    if (coverTitle !== (inspection.projectName || '')) overflow.unshift(`Proyecto: ${inspection.projectName}`);
    const buildingCaption = model.buildingPhoto?.caption;
    const briefCaption = currentLayout && compact(buildingCaption).length > 160 ? '' : buildingCaption;
    if (briefCaption !== buildingCaption) overflow.push(`Foto del edificio: ${buildingCaption}`);
    const children = [
        ...(model.isDepaInspect && !media.has(model.logoSrc)
            ? [paragraph(brand, { alignment: AlignmentType.CENTER, keepNext: true })]
            : figure(media, model.logoSrc, brand, '', 160, 54)),
        paragraph('Informe de inspección', { heading: HeadingLevel.TITLE }),
        paragraph(coverTitle, { style: 'Subtitle' }),
        ...(reissue ? [paragraph(`${copyLabel}. ${copySourceNote(reissue)}`, { keepNext: true })] : []),
        paragraph('Informe técnico del inmueble con las mediciones, evidencias fotográficas y recomendaciones de la inspección.'),
        heading('Información general'),
        table(['Campo', 'Detalle'], coverRows, [2850, CONTENT_WIDTH - 2850], headerColor),
        ...(currentLayout ? [paragraph('FACHADA DE EDIFICIO', {
            heading: HeadingLevel.HEADING_2, alignment: AlignmentType.CENTER, keepNext: true,
        })] : []),
        ...photo(model.buildingPhoto, 'Foto del edificio', 460, 260, briefCaption),
        paragraph(`Inspección registrada: ${formatDateTime(generatedAt)}`, { style: 'Caption' }),
    ];
    if (overflow.length) children.push(evidenceHeading('Información general (continuación)'), ...overflow.map(detailParagraph));
    if (currentLayout) appendMetrics(children, model, media, headerColor);
    else children.push(
        paragraph('Inspección métrica', { heading: HeadingLevel.HEADING_1, keepNext: true, pageBreakBefore: true }),
        table(['Ambiente', 'Área (m²)'], [
            ...areas.map((area) => [area.name, formatMetric(area.calculatedAreaM2)]),
            ['Área total', formatMetric(model.totalArea)],
        ], [CONTENT_WIDTH - 2050, 2050], headerColor),
        paragraph(model.complianceText, { spacing: { before: 180, after: 100 } }),
        ...(summary?.metricNotes ? [paragraph(summary.metricNotes)] : []),
        heading('Plano del inmueble'),
        ...(model.planPhoto ? photo(model.planPhoto, 'Plano del inmueble', 550, 330) : [paragraph('No se registró un plano.')]),
    );

    if (model.evidence) appendEvidence(children, model.evidence.sections, media);
    else for (const section of model.sections) {
        if (!section.mainPhoto && !section.areaPhotos.length && !section.observations.length) continue;
        children.push(heading(section.title));
        if (section.mainPhoto) children.push(...photo(section.mainPhoto, 'Foto principal del área'));
        if (section.areaPhotos.length) {
            children.push(heading('Evidencia del área', HeadingLevel.HEADING_2));
            section.areaPhotos.forEach((item) => children.push(...photo(item, 'Foto del área', 440, 260, item.caption || 'Nota obligatoria pendiente')));
        }
        for (const obs of section.observations) {
            children.push(heading(`Observación ${obs.sequence}${obs.title ? ` - ${obs.title}` : ''}`, HeadingLevel.HEADING_2));
            children.push(paragraph(obs.description));
            const details = [
                ['Tipo', obs.type], ['Severidad', obs.severity],
                ['Métrica', obs.metricValue != null ? formatMetric(obs.metricValue, obs.metricUnit ? ` ${obs.metricUnit}` : '') : null],
                ['Recomendación', obs.recommendation],
            ].filter(([, value]) => value);
            children.push(new Paragraph({
                children: details.flatMap(([label, value], index) => [
                    ...(index ? [new TextRun('  ·  ')] : []),
                    new TextRun({ text: `${label}: `, bold: true }),
                    ...runs(value),
                ]),
            }));
            if (!obs.photos.length) children.push(paragraph('Sin evidencia fotográfica.', { style: 'Caption' }));
            obs.photos.forEach((item) => children.push(...photo(item, `Evidencia de la observación ${obs.sequence}`, 440, 250)));
        }
    }

    if (model.conclusions) appendClosing(children, model, coverRows, media, inspectorSignature, adminSignature, reissue);
    else {
    const finalRecommendations = model.allRecommendations;
    children.push(
        heading('Recomendaciones'),
        ...(finalRecommendations.length
            ? finalRecommendations.map((item) => paragraph(item, { numbering: { reference: 'recommendations', level: 0 }, ...(model.evidence ? { wordWrap: true } : {}) }))
            : [paragraph(model.evidence && model.allRecommendations.length ? 'Consulta las recomendaciones en el detalle de cada hallazgo.' : 'Sin recomendaciones registradas.')]),
        heading('Cierre técnico'),
        paragraph(summary?.generalConclusion || 'Sin conclusión general registrada.', model.evidence ? { wordWrap: true, widowControl: true } : { keepNext: true }),
        paragraph('Este informe consolida los hallazgos observados en la fecha de inspección y debe complementarse con las acciones correctivas correspondientes.', { keepNext: true })
    );
    if (reissue) {
        children.push(heading('Inspector registrado', HeadingLevel.HEADING_2), paragraph(`${model.inspectorName} · ${model.inspectorRole}`));
    } else children.push(
        heading('Firma del inspector', HeadingLevel.HEADING_2),
        paragraph(model.inspectorName, { keepNext: true }),
        paragraph(model.inspectorRole, { keepNext: true }),
        ...(model.inspectorRole === 'arquitecto'
            ? [paragraph(`CAP: ${model.capValue || 'No registrado'}`, { keepNext: true })] : []),
        ...(inspectorSignature?.signatureUrl
            ? figure(media, inspectorSignature.signatureUrl, 'Firma del inspector', '', 190, 75, AlignmentType.LEFT, true)
            : [paragraph('Firma pendiente', { keepNext: true })]),
        heading('Visto bueno del administrador', HeadingLevel.HEADING_2),
        paragraph(`Administrador · ${brand}`, { keepNext: true }),
        ...(adminSignature?.url
            ? figure(media, adminSignature.url, 'Firma del administrador', '', 190, 75, AlignmentType.LEFT)
            : [paragraph('Firma pendiente')])
    );
    }

    const doc = new Document({
        title: clean(`Informe de inspección ${inspection.projectName || ''}`).trim(),
        creator: brand,
        numbering: {
            config: [{
                reference: 'recommendations',
                levels: [{
                    level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
                    style: { run: { font: 'Calibri' }, paragraph: { indent: { left: 340, hanging: 220 } } },
                }],
            }],
        },
        styles: {
            default: {
                document: { run: { font: 'Calibri', size: 22, color: '242A34' }, paragraph: { spacing: { after: 120, line: 275 } } },
                title: { run: { font: 'Calibri', size: 49, bold: true, color: '000000' }, paragraph: { spacing: { before: 160, after: 140 }, keepNext: true } },
                heading1: { run: { size: 29, color: '000000', bold: true }, paragraph: { spacing: { before: 280, after: 125 }, keepNext: true } },
                heading2: { run: { size: 24, color: '000000', bold: true }, paragraph: { spacing: { before: 180, after: 100 }, keepNext: true } },
            },
            paragraphStyles: [{ id: 'Caption', name: 'Caption', basedOn: 'Normal', run: { size: 20, color: '4B5563' } }],
        },
        sections: [{
            properties: {
                page: { size: { width: PAGE_WIDTH, height: 16838 }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } }
            },
            footers: { default: new Footer({ children: [new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [new TextRun({ text: `${brand}  ·  ${reissue ? copyLabel + '  ·  ' : ''}Página `, color: model.isDepaInspect ? '0A3062' : '4B5563', size: 18 }),
                    new TextRun({ children: [PageNumber.CURRENT], color: '4B5563', size: 18 })]
            })] }) },
            children,
        }]
    });
    return Packer.toBuffer(doc);
}

module.exports = { buildInspectionReportDocx };

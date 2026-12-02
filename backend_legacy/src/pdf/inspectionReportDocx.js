const {
    AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, LevelFormat, PageNumber,
    Packer, Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
} = require('docx');
const { buildReportModel, formatDate, formatDateTime, formatMetric } = require('./inspectionReportTemplate');
const { copyLabel, copySourceNote } = require('./reportReissueLabel');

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
        width: { size: CONTENT_WIDTH, type: WidthType.DXA },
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

async function buildInspectionReportDocx(report, media) {
    const { inspection, areas, summary, inspectorSignature, adminSignature, generatedAt, reissue } = report;
    const model = buildReportModel(report);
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
    const children = [
        ...(model.isDepaInspect && !media.has(model.logoSrc)
            ? [paragraph(brand, { alignment: AlignmentType.CENTER, keepNext: true })]
            : figure(media, model.logoSrc, brand, '', 160, 54)),
        paragraph('Informe de inspección', { heading: HeadingLevel.TITLE }),
        paragraph(inspection.projectName || '', { style: 'Subtitle' }),
        ...(reissue ? [paragraph(`${copyLabel}. ${copySourceNote(reissue)}`, { keepNext: true })] : []),
        paragraph('Informe técnico del inmueble con las mediciones, evidencias fotográficas y recomendaciones de la inspección.'),
        heading('Información general'),
        table(['Campo', 'Detalle'], general, [2850, CONTENT_WIDTH - 2850], headerColor),
        ...photo(model.buildingPhoto, 'Foto del edificio', 460, 260),
        paragraph(`Inspección registrada: ${formatDateTime(generatedAt)}`, { style: 'Caption' }),
        paragraph('Inspección métrica', { heading: HeadingLevel.HEADING_1, keepNext: true, pageBreakBefore: true }),
        table(['Ambiente', 'Área (m²)'], [
            ...areas.map((area) => [area.name, formatMetric(area.calculatedAreaM2)]),
            ['Área total', formatMetric(model.totalArea)],
        ], [CONTENT_WIDTH - 2050, 2050], headerColor),
        paragraph(model.complianceText, { spacing: { before: 180, after: 100 } }),
        ...(summary?.metricNotes ? [paragraph(summary.metricNotes)] : []),
        heading('Plano del inmueble'),
        ...(model.planPhoto ? photo(model.planPhoto, 'Plano del inmueble', 550, 330) : [paragraph('No se registró un plano.')]),
    ];

    for (const section of model.sections) {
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

    children.push(
        heading('Recomendaciones'),
        ...(model.allRecommendations.length
            ? model.allRecommendations.map((item) => paragraph(item, { numbering: { reference: 'recommendations', level: 0 } }))
            : [paragraph('Sin recomendaciones registradas.')]),
        heading('Cierre técnico'),
        paragraph(summary?.generalConclusion || 'Sin conclusión general registrada.', { keepNext: true }),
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

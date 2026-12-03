const { inflateRawSync } = require('zlib');
const fs = require('fs/promises');
const { tmpdir } = require('os');
const path = require('path');
const reportService = require('../services/inspectionReportService');
const reportQueue = require('../services/reportJobQueue');
const reportFileCache = require('../services/reportFileCache');
const config = require('../config');
const { buildInspectionReportHtml, buildReportModel } = require('../pdf/inspectionReportTemplate');
const { CORPORATE_LAYOUT_ID } = require('../pdf/historical/inspectionReportLayoutA4');
const { HTML_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, DEPAINSPECT_LAYOUT_V1, DEPAINSPECT_LAYOUT_V2, DEPAINSPECT_LAYOUT_V3 } = require('../pdf/inspectionReportTemplateHtml');
const { paginateFindingDetails } = require('../pdf/inspectionEvidenceLayout');
const { loadReportMedia, previewImageUrl } = require('../pdf/reportMedia');
const { buildInspectionReportDocx } = require('../pdf/inspectionReportDocx');
const { sampleReport, detailedReportFixture } = require('./fixtures/inspectionReport');
const { versionReport } = reportService;
const { ReportJobQueue } = reportQueue;

// Lee el directorio del ZIP generado para validar el OOXML, no solo su firma PK.
function docxParts(zip) {
    const result = new Map();
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = zip.readUInt16LE(end + 10);
    let offset = zip.readUInt32LE(end + 16);
    for (let index = 0; index < count; index++) {
        const compression = zip.readUInt16LE(offset + 10);
        const size = zip.readUInt32LE(offset + 20);
        const filenameLength = zip.readUInt16LE(offset + 28);
        const entry = zip.readUInt32LE(offset + 42);
        const name = zip.toString('utf8', offset + 46, offset + 46 + filenameLength);
        const body = entry + 30 + zip.readUInt16LE(entry + 26) + zip.readUInt16LE(entry + 28);
        const data = zip.subarray(body, body + size);
        result.set(name, compression === 8 ? inflateRawSync(data) : data);
        offset += 46 + filenameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
    }
    return result;
}

test('una nota de foto, un dato o cualquiera de las firmas invalida la versión', async () => {
    const report = await sampleReport();
    const version = versionReport(report);
    expect(versionReport({ ...report })).toBe(version);
    const changes = [
        { photos: [{ ...report.photos[0], caption: 'Otra nota' }, ...report.photos.slice(1)] },
        { inspection: { ...report.inspection, address: 'Nueva dirección' } },
        { summary: { ...report.summary, metricNotes: 'Otra medición' } },
        { adminSignature: { url: null } },
        { inspectorSignature: { signatureUrl: null } },
    ];
    for (const fields of changes) expect(versionReport({ ...report, ...fields })).not.toBe(version);
});

test('la copia usa DEPAINSPECT sin volver a aplicar las firmas del archivo histórico', async () => {
    const report = { ...await sampleReport(), layoutVersion: CORPORATE_LAYOUT_ID };
    const version = versionReport(report);
    const source = { report, version, archived: true };
    const copy = reportService.buildReissueSnapshot(source);
    expect(copy.version).not.toBe(version);
    expect(reportService.buildReissueSnapshot(source).version).toBe(copy.version);
    expect(copy.report).toMatchObject({
        layoutVersion: DEPAINSPECT_LAYOUT_ID, reissue: { sourceVersion: version }, inspectorSignature: null, adminSignature: null,
        observations: report.observations, photos: report.photos, summary: report.summary,
    });
    expect(report).toMatchObject({ layoutVersion: CORPORATE_LAYOUT_ID, inspectorSignature: { signatureUrl: expect.any(String) } });
    const html = buildInspectionReportHtml(copy.report, { preview: true });
    expect(html).toContain('data-report-brand="depainspect"');
    expect(html).toContain('Copia de consulta');
    expect(html).not.toContain(report.inspectorSignature.signatureUrl);
    const media = await loadReportMedia(copy.report, buildReportModel(copy.report));
    const parts = docxParts(await buildInspectionReportDocx(copy.report, media));
    const document = parts.get('word/document.xml').toString('utf8');
    expect(document).toContain('No incluye firmas ni sustituye el informe original.');
    expect(document).toContain('Revisión de acabados 1');
    expect(document).not.toContain('Firma del inspector');
});

test('la cola difiere el trabajo, deduplica formato y versión y limita la concurrencia', async () => {
    const queue = new ReportJobQueue({ concurrency: 1 });
    const fake = jest.fn(async () => 'archivo existente');
    let finish;
    const long = jest.fn(() => new Promise((resolve) => { finish = resolve; }));
    const first = queue.enqueue('test', 'v1', 'pdf', long);
    expect(first.status).toBe('pending');
    expect(long).not.toHaveBeenCalled();
    expect(queue.enqueue('test', 'v1', 'pdf', long)).toBe(first);
    const newVersion = queue.enqueue('test', 'v2', 'pdf', fake);
    const word = queue.enqueue('test', 'v1', 'docx', fake);
    await new Promise((resolve) => setImmediate(resolve));
    expect(first.status).toBe('processing');
    expect(newVersion.status).toBe('pending');
    expect(word.status).toBe('pending');
    expect(fake).not.toHaveBeenCalled();
    finish('archivo previo');
    await Promise.all([first.done, newVersion.done, word.done]);
    expect(queue.enqueue('test', 'v1', 'pdf', long)).toBe(first);
    expect(long).toHaveBeenCalledTimes(1);
    expect(fake).toHaveBeenCalledTimes(2);
});

test('un trabajo fallido no se relanza por cada consulta y se puede reintentar', async () => {
    const queue = new ReportJobQueue();
    const fail = jest.fn(async () => { throw new Error('detalle interno'); });
    const job = queue.enqueue('test', 'v1', 'pdf', fail);
    await job.done;
    expect(job.status).toBe('failed');
    expect(job.error).not.toContain('detalle interno');
    expect(queue.enqueue('test', 'v1', 'pdf', fail)).toBe(job);
    job.completedAt = new Date(Date.now() - 4000).toISOString();
    const retry = queue.enqueue('test', 'v1', 'pdf', async () => 'archivo', { retry: true });
    await retry.done;
    expect(retry).toMatchObject({ status: 'completed', retries: 1 });
    expect(fail).toHaveBeenCalledTimes(1);
});

test('separa un borrador en curso de su archivo definitivo con la misma versión', async () => {
    const queue = new ReportJobQueue({ concurrency: 2 });
    let finish;
    const draft = queue.enqueue('test', 'v1', 'pdf', () => new Promise(resolve => { finish = resolve; }));
    await new Promise(resolve => setImmediate(resolve));
    const archive = queue.enqueue('test', 'v1', 'pdf', async () => 'archivo definitivo', { archived: true });
    try {
        expect(queue.getStatus('test', 'v1', 'pdf')).toBe(draft);
        expect(queue.getStatus('test', 'v1', 'pdf', true)).toBe(archive);
        expect(queue.enqueue('test', 'v1', 'pdf', jest.fn(), { archived: true })).toBe(archive);
        await archive.done;
        expect(archive.result).toBe('archivo definitivo');
        expect(draft.status).toBe('processing');
    } finally {
        finish('borrador');
        await draft.done;
    }
});

test('reutiliza un borrador de la misma versión sin modificar el PDF ya archivado', async () => {
    const report = { ...await sampleReport(), layoutVersion: HTML_LAYOUT_ID };
    const version = versionReport(report);
    const { id } = report.inspection;
    const previous = config.pdf.storagePath;
    const dir = await fs.mkdtemp(path.join(tmpdir(), 'curiel-final-publication-'));
    config.pdf.storagePath = dir;
    const render = jest.spyOn(reportService, '_renderPdf');
    let draft;
    let final;
    try {
        const content = Buffer.from('%PDF-1.7\nVista generada');
        draft = await reportFileCache.save(id, version, 'pdf', content);
        const job = await reportService.queueExport({ version, report, archived: true }, 'pdf').done;
        expect(job.status).toBe('completed');
        expect(render).not.toHaveBeenCalled();
        final = job.result.path;
        expect(path.dirname(final)).toBe(path.join(dir, 'final'));
        expect(await fs.readFile(final)).toEqual(content);
        const second = await reportFileCache.save(id, version, 'pdf', Buffer.from('Otra copia'), true);
        expect(second).toBe(final);
        expect(await fs.readFile(final)).toEqual(content);
    } finally {
        render.mockRestore();
        reportQueue.forgetCompleted(id, version, 'pdf', true);
        config.pdf.storagePath = previous;
        if (draft) await fs.unlink(draft);
        if (final) await fs.unlink(final);
        await fs.rmdir(path.join(dir, 'final')).catch(() => undefined);
        await fs.rmdir(dir);
    }
});

test('una reemisión no puede reemplazar un archivo aprobado aun con la misma clave física de prueba', async () => {
    const { inspection: { id } } = await sampleReport();
    const version = 'e'.repeat(64);
    const previous = config.pdf.storagePath;
    const dir = await fs.mkdtemp(path.join(tmpdir(), 'curiel-reissue-storage-'));
    config.pdf.storagePath = dir;
    let final;
    let copy;
    try {
        final = await reportFileCache.save(id, version, 'pdf', Buffer.from('aprobado'), true);
        copy = await reportFileCache.save(id, version, 'pdf', Buffer.from('copia'), 'reissues');
        expect(path.dirname(copy)).toBe(path.join(dir, 'reissues'));
        await reportFileCache.save(id, version, 'pdf', Buffer.from('cambio'), 'reissues');
        expect(await fs.readFile(copy, 'utf8')).toBe('copia');
        expect(await fs.readFile(final, 'utf8')).toBe('aprobado');
    } finally {
        config.pdf.storagePath = previous;
        if (final) await fs.unlink(final);
        if (copy) await fs.unlink(copy);
        await Promise.all(['final', 'reissues'].map(name => fs.rmdir(path.join(dir, name)).catch(() => undefined)));
        await fs.rmdir(dir);
    }
});

test('HTML, PDF y Word seleccionan evidencia sin duplicados y Word incrusta texto, tablas y firmas', async () => {
    const report = await sampleReport();
    const model = buildReportModel(report);
    const preview = buildInspectionReportHtml(report, { preview: true });
    expect(model.sections[0].observations[0].photos).toHaveLength(1);
    expect(model.allRecommendations).toHaveLength(1);
    expect(preview).toContain('loading="lazy"');
    expect(preview).toContain('Revisión de acabados 1');
    expect(preview).toContain('0.00 mm');
    const logo = previewImageUrl(model.logoSrc, 300);
    expect(logo).toBeTruthy();
    expect(preview.split(logo)).toHaveLength(2);
    const media = await loadReportMedia(report, model);
    expect(media.size).toBe(8);
    expect(media.get(report.photos[4].url).type).toBe('jpg'); // WebP se convierte antes de incrustar.
    const pdfHtml = buildInspectionReportHtml(report, { media });
    expect(pdfHtml).not.toContain('loading="lazy"');
    expect(pdfHtml).not.toContain('data:image/webp');
    const parts = docxParts(await buildInspectionReportDocx(report, media));
    const xml = parts.get('word/document.xml').toString('utf8');
    expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
    expect(xml.match(/<w:drawing>/g)).toHaveLength(8);
    expect(xml).toContain('Medida entre caras terminadas.');
    expect(xml).toContain('Evidencia 5 del inmueble');
    expect(xml).not.toContain('Evidencia 6 del inmueble');
    expect(xml).toContain('Firma del inspector');
    expect(xml).toContain('Firma del administrador');
    expect(xml).toContain('0.00 mm');
    expect(xml).not.toContain('altChunk');
});

test('deduplica dentro de una asociación sin perder fotos de otras observaciones y calcula el porcentaje medido', async () => {
    const report = await sampleReport();
    report.metadata = {};
    const otherArea = { id: 'muros', name: 'Muros y vanos', calculatedAreaM2: 9.3 };
    report.areas.push(otherArea);
    report.photos.push({ ...report.photos[4], id: 'otra-asociacion', observationId: 'obs-1' });
    const model = buildReportModel(report);
    const observations = model.sections.flatMap(section => section.observations);
    expect(observations.find(observation => observation.id === 'obs-0').photos).toHaveLength(1);
    expect(observations.find(observation => observation.id === 'obs-1').photos).toHaveLength(1);
    expect(model.complianceText).toContain('18.6%');
});

test('el HTML adjunto adaptado conserva el orden A4, las leyendas y ambos firmantes', async () => {
    const report = await sampleReport();
    report.inspection.projectName = 'Los Cedros <Etapa II>';
    const media = await loadReportMedia(report, buildReportModel(report));
    const sections = ['cover', 'metric', 'hero', 'gallery', 'closing', 'signatures'];
    for (const html of [buildInspectionReportHtml(report, { preview: true }), buildInspectionReportHtml(report, { media })]) {
        expect(html).toContain(`data-report-layout="${HTML_LAYOUT_ID}"`);
        expect(html).toMatch(/@page\s*\{\s*size\s*:\s*A4\s*;/);
        const positions = sections.map(section => html.indexOf(`class="page ${section}"`));
        expect(positions.every(position => position >= 0)).toBe(true);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(html).toContain('Los Cedros &lt;Etapa II&gt;');
        expect(html.match(/<figcaption class="image-note">Evidencia 3 del inmueble<\/figcaption>/g)).toHaveLength(1);
        expect(html).toContain('Firma del inspector');
        expect(html).toContain('Firma del administrador');
        expect(html).not.toContain('object-fit:cover');
        expect(html).not.toContain('overflow:hidden');
    }
});

test('los informes aprobados antes del cambio conservan su maqueta anterior', async () => {
    const preexisting = await sampleReport();
    expect(buildInspectionReportHtml(preexisting, { preview: true, archived: true })).not.toContain('data-report-layout');
    const current = { ...preexisting, layoutVersion: CORPORATE_LAYOUT_ID };
    expect(buildInspectionReportHtml(current, { preview: true, archived: true })).toContain(`data-report-layout="${CORPORATE_LAYOUT_ID}"`);
    expect(buildInspectionReportHtml(current, { preview: true })).toContain(`data-report-layout="${HTML_LAYOUT_ID}"`);
    expect(buildInspectionReportHtml({ ...current, layoutVersion: HTML_LAYOUT_ID }, { preview: true, archived: true }))
        .toContain(`data-report-layout="${HTML_LAYOUT_ID}"`);
});

test('los informes DEPAINSPECT llevan su logo y colores sin sustituir las versiones anteriores', async () => {
    const existing = await sampleReport();
    const historicalLogo = buildReportModel(existing).logoSrc;
    const report = { ...existing, logoUrl: historicalLogo, layoutVersion: DEPAINSPECT_LAYOUT_ID };
    const model = buildReportModel(report);
    const asset = await fs.readFile(path.join(__dirname, '../pdf/logo-depainspect-v1.png'));
    expect(model.logoSrc).toBe('data:image/png;base64,' + asset.toString('base64'));
    expect(model.logoSrc).not.toBe(historicalLogo);
    const preview = buildInspectionReportHtml(report, { preview: true });
    expect(preview).toContain('data-report-layout="plantilla-informe-3x2" data-report-brand="depainspect"');
    expect(preview).toContain('role="img" aria-label="DEPAINSPECT"');
    expect(preview).toContain('--dark:#0a3062; --gold:#f2bf51');
    expect(preview).not.toContain('info@tudepacheck.com');
    expect(buildInspectionReportHtml({ ...existing, layoutVersion: HTML_LAYOUT_ID }, { archived: true }))
        .toContain('info@tudepacheck.com');

    const media = await loadReportMedia(report, model);
    expect(media.has(model.logoSrc)).toBe(true);
    const parts = docxParts(await buildInspectionReportDocx(report, media));
    expect(parts.get('word/document.xml').toString('utf8')).toContain('DEPAINSPECT');
    expect(parts.get('word/document.xml').toString('utf8')).toContain('F2BF51');
    expect(parts.get('word/footer1.xml').toString('utf8')).toContain('DEPAINSPECT');
    media.delete(model.logoSrc);
    expect(buildInspectionReportHtml(report, { media })).toContain('<strong class="brand-text">DEPAINSPECT</strong>');
});

test('usa seis fotos por hoja, conserva el texto largo y promueve la foto principal de un hallazgo', async () => {
    const report = await sampleReport(8);
    const photos = report.observations.map((obs, index) => ({
        id: 'foto-prueba-' + index, observationId: obs.id, url: report.photos[4].url, isMain: index === 0,
    }));
    report.photos = [...report.photos.slice(0, 2), ...photos];
    report.observations[1].description = 'Texto muy largo. '.repeat(28) + 'FINAL DEL HALLAZGO';
    const html = buildInspectionReportHtml(report, { preview: true });
    const parts = html.split('<section').filter(part => part.includes('class="page gallery"'));
    expect(parts.map(part => (part.match(/class="ob"/g) || []).length)).toEqual([6, 1]);
    expect(html.match(/alt="Foto principal del área"/g)).toHaveLength(1);
    expect(html).toContain('ver foto principal del ambiente');
    expect(html).toContain('FINAL DEL HALLAZGO');
    expect(parts[0]).not.toContain('FINAL DEL HALLAZGO');
    expect(html).not.toContain('<script');
});

test('DEPAINSPECT v2 pone primero los hallazgos prioritarios y conserva la principal con su descripción', async () => {
    const report = await sampleReport(6);
    const severities = ['leve', 'alta', 'media', 'critica', 'leve', 'media'];
    const titles = ['BAJA UNO', 'GRAVE PRINCIPAL', 'MEDIA UNO', 'CRITICA UNO', 'BAJA DOS', 'MEDIA DOS'];
    report.observations.forEach((obs, index) => {
        obs.title = titles[index];
        obs.severity = severities[index];
        obs.description = index === 1 ? 'Descripción principal del hallazgo.' : '';
        obs.recommendation = '';
    });
    const evidence = report.photos[4].url;
    report.photos = [...report.photos.slice(0, 2), report.photos[3], ...report.observations.map((obs, index) => ({
        id: 'prioridad-' + index, observationId: obs.id, url: evidence, isMain: index === 1,
    }))];
    report.photos[2].caption = 'INFORMATIVA GENERAL';
    const gallery = html => html.split('<section').find(part => part.includes('class="page gallery"'));
    const hero = html => html.split('<section').find(part => part.includes('class="page hero"'));
    const current = buildInspectionReportHtml({ ...report, layoutVersion: DEPAINSPECT_LAYOUT_V2 }, { preview: true });
    const previous = buildInspectionReportHtml({ ...report, layoutVersion: DEPAINSPECT_LAYOUT_V1 }, { preview: true, archived: true });
    const cards = gallery(current);
    expect(cards.match(/class="ob"/g)).toHaveLength(6);
    expect(hero(current)).toContain('GRAVE PRINCIPAL · Descripción principal del hallazgo.');
    expect(hero(current)).toContain('class="bg grave">Grave');
    expect(cards).not.toContain('GRAVE PRINCIPAL');
    const ordered = ['CRITICA UNO', 'MEDIA UNO', 'MEDIA DOS', 'BAJA UNO', 'BAJA DOS', 'INFORMATIVA GENERAL'];
    expect(ordered.every((item, index) => cards.includes(item) && (!index || cards.indexOf(ordered[index - 1]) < cards.indexOf(item)))).toBe(true);
    expect(gallery(previous).indexOf('INFORMATIVA GENERAL')).toBeLessThan(gallery(previous).indexOf('CRITICA UNO'));
    expect(previous).toContain('aria-label="DEPAINSPECT"');
});

test('PDF y Word vigentes comparten 3×2, referencias y prioridad, y cierran con conclusiones y firmas', async () => {
    const report = await detailedReportFixture();
    const model = buildReportModel(report);
    const [area] = model.evidence.sections;
    expect(area.hero).toMatchObject({ reference: 'Hallazgo 02', number: '02', badge: ['Grave', 'grave', expect.any(String)] });
    expect(area.galleries.map(cards => cards.length)).toEqual([6, 1]);
    expect(area.galleries[0].map(card => card.number)).toEqual(['01', '03', '04', '05', '06', '07']);
    const [first, second] = area.detail;
    expect(second.paragraphs).toEqual([report.observations[0].description, 'Recomendación: Revisar el sellado antes de pintar.']);
    expect(first.paragraphs).toContain('Nota de foto: Vista del desnivel junto a la conexión. Nota única de la foto.');
    const slices = paginateFindingDetails(area.detail).flat().filter(entry => entry.id === first.id);
    expect(slices.length).toBeGreaterThan(1);
    expect(slices.map(entry => entry.text).join('')).toBe(first.paragraphs.join('\n\n'));
    expect(slices.filter(entry => !entry.continued)).toHaveLength(1);
    const media = await loadReportMedia(report, model);
    const html = buildInspectionReportHtml(report, { media });
    expect(html.match(/class="page gallery"/g)).toHaveLength(2);
    expect(html.match(/id="hallazgo-01"/g)).toHaveLength(1);
    expect(html).toContain('href="#hallazgo-01">Ver observación 01');
    expect(html).not.toContain('Detalle de los hallazgos');
    expect(html.lastIndexOf('class="page gallery"')).toBeLessThan(html.indexOf('class="page closing-v3"'));
    expect(html).toContain('Hallazgo 01 (continuación)');
    expect(html).toContain('FIN DEL HALLAZGO HISTÓRICO');
    expect(html.match(/Revisar el sellado antes de pintar\./g)).toHaveLength(1);
    expect(html).not.toContain('Tipo: acabados');
    const parts = docxParts(await buildInspectionReportDocx(report, media));
    const xml = parts.get('word/document.xml').toString('utf8');
    expect(xml.match(/<w:tbl>/g)).toHaveLength(7);
    expect(xml).toContain('w:anchor="hallazgo_01"');
    expect(xml).toContain('w:name="hallazgo_01"');
    expect(xml).toContain('FIN DEL HALLAZGO HISTÓRICO');
    expect(xml.match(/Revisar el sellado antes de pintar\./g)).toHaveLength(1);
    expect(xml).not.toContain('altChunk');
    expect(xml).not.toContain('Detalle de los hallazgos');
    expect(xml).toContain('Estado del inmueble: Atención inmediata');
    expect(xml).not.toContain('Visto bueno del administrador');
    expect(xml).not.toContain('CAP:');
    expect(html).toContain('class="page closing-v3"');
    expect(html).toContain('class="page signatures-v3"');
    expect(html).not.toContain('<h3>Recomendaciones</h3>');
    const signatures = html.split('<section').find(part => part.includes('class="page signatures-v3"'));
    expect(signatures.match(/alt="Firma del (inspector|administrador)"/g)).toHaveLength(2);
    expect(signatures).not.toContain('class="line"');
    const old = { ...report, layoutVersion: DEPAINSPECT_LAYOUT_V2 };
    expect(buildInspectionReportHtml(old, { preview: true, archived: true })).not.toContain('href="#hallazgo-01"');
    expect(versionReport(old)).not.toBe(versionReport(report));
}, 30000);

test('centra fachada y coloca la nota de muros y vanos después del plano en ambos formatos', async () => {
    const report = await detailedReportFixture();
    const model = buildReportModel(report);
    const heading = 'Observaciones de muros y vanos';
    const media = await loadReportMedia(report, model);
    const matches = (html, part) => html.split('<section').find(section => section.includes(`class="page ${part}"`));
    for (const html of [buildInspectionReportHtml(report, { preview: true }), buildInspectionReportHtml(report, { media })]) {
        expect(matches(html, 'cover')).toContain('<h2 class="facade-title">FACHADA DE EDIFICIO</h2>');
        expect(matches(html, 'cover')).not.toContain('Ubicación del inmueble');
        const metrics = matches(html, 'metric');
        expect(metrics.indexOf('alt="Plano del inmueble"')).toBeLessThan(metrics.indexOf(heading));
        expect(metrics).toContain(report.summary.metricNotes);
    }
    const xml = docxParts(await buildInspectionReportDocx(report, media)).get('word/document.xml').toString('utf8');
    const facadeXml = xml.match(/<w:p>(?:(?!<\/w:p>).)*FACHADA DE EDIFICIO(?:(?!<\/w:p>).)*<\/w:p>/)?.[0];
    expect(facadeXml).toContain('w:val="center"');
    expect(xml.indexOf('name="Plano del inmueble"')).toBeGreaterThan(-1);
    expect(xml.indexOf('name="Plano del inmueble"')).toBeLessThan(xml.indexOf(heading));

    const archived = { ...report, layoutVersion: DEPAINSPECT_LAYOUT_V3 };
    const oldHtml = buildInspectionReportHtml(archived, { preview: true, archived: true });
    expect(oldHtml).toContain('<h2>Ubicación del inmueble</h2>');
    expect(oldHtml).not.toContain(heading);
    expect(versionReport(archived)).not.toBe(versionReport(report));
});

test('conserva íntegra una nota métrica larga en su sección y no dibuja un bloque si no hay nota', async () => {
    const report = await sampleReport();
    report.layoutVersion = DEPAINSPECT_LAYOUT_ID;
    const heading = 'Observaciones de muros y vanos';
    report.summary.metricNotes = '   ';
    expect(buildInspectionReportHtml(report, { preview: true })).not.toContain(heading);
    report.summary.metricNotes = Array.from({ length: 55 }, (_, i) => `Línea métrica ${i + 1} con contenido registrado por el inspector.`).join('\n');
    const model = buildReportModel(report);
    expect(model.metricLayout.continued.length).toBeGreaterThan(1);
    expect([model.metricLayout.initial, ...model.metricLayout.continued].join('')).toBe(report.summary.metricNotes);
    const html = buildInspectionReportHtml(report, { preview: true });
    expect(html).toContain(`<h3>${heading} (continuación)</h3>`);
    expect(html.indexOf('Línea métrica 55')).toBeLessThan(html.indexOf('class="page hero"'));
    expect(html.match(/Línea métrica 55/g)).toHaveLength(1);
    const media = await loadReportMedia(report, model);
    const xml = docxParts(await buildInspectionReportDocx(report, media)).get('word/document.xml').toString('utf8');
    expect(xml).toContain(`${heading} (continuación)`);
    expect(xml.match(/Línea métrica 55/g)).toHaveLength(1);
});

test('la vista previa sigue disponible aunque un origen de imagen no sea válido', async () => {
    const report = await sampleReport();
    report.photos[0].url = 'http://localhost/imagen.png';
    expect(previewImageUrl(report.photos[0].url, 800)).toBe('');
    expect(buildInspectionReportHtml(report, { preview: true })).toContain('Imagen no disponible: Foto del edificio');
    await expect(loadReportMedia(report, buildReportModel(report))).rejects.toMatchObject({ code: 'REPORT_MEDIA_UNAVAILABLE' });
});

test('la exportación se guarda por versión y vuelve a usar el archivo si se pierde la cola', async () => {
    const report = await sampleReport();
    const snapshot = { report, version: versionReport(report) };
    const { id } = report.inspection;
    const previous = config.pdf.storagePath;
    const directory = await fs.mkdtemp(path.join(tmpdir(), 'curiel-report-test-'));
    config.pdf.storagePath = directory;
    try {
        const job = reportService.queueExport(snapshot, 'docx');
        expect(reportService.queueExport(snapshot, 'docx')).toBe(job);
        const ready = await job.done;
        expect(ready.status).toBe('completed');
        const { path: file } = ready.result;
        const before = await fs.stat(file);
        expect(docxParts(await fs.readFile(file)).has('word/document.xml')).toBe(true);
        reportQueue.forgetCompleted(id, snapshot.version, 'docx');
        const cached = await reportService.queueExport(snapshot, 'docx').done;
        expect(cached.result.path).toBe(file);
        expect((await fs.stat(file)).mtimeMs).toBe(before.mtimeMs);
    } finally {
        reportQueue.forgetCompleted(id, snapshot.version, 'docx');
        config.pdf.storagePath = previous;
        for (const file of await fs.readdir(directory)) await fs.unlink(path.join(directory, file));
        await fs.rmdir(directory);
    }
});

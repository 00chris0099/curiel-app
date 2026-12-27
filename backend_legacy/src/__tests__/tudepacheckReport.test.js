const sharp = require('sharp');
const express = require('express');
const request = require('supertest');
const { detailedReportFixture } = require('./fixtures/inspectionReport');
const { buildInspectionReportHtml, buildReportModel } = require('../pdf/inspectionReportTemplate');
const { TUDEPACHECK_LAYOUT_ID, DEPAINSPECT_LAYOUT_ID, reportBrandName } = require('../pdf/inspectionReportTemplateHtml');
const { fitSignature } = require('../services/adminSignatureService');

async function report(changes) {
    return { ...await detailedReportFixture(), layoutVersion: TUDEPACHECK_LAYOUT_ID, metricPolicy: 'automatic-v1',
        contact: { phone: '900 000 000', email: 'contacto@ejemplo.com' }, ...changes };
}
const count = (html, text) => html.split(text).length - 1;

test('usa la marca de la plantilla, una sola firma y el contacto en cada hoja', async () => {
    const current = await report();
    const html = buildInspectionReportHtml(current, { preview: true });
    expect(html).toContain('Revisamos antes de que recibas.');
    expect(html).toContain('aria-label="TuDepaCheck"');
    expect(html).not.toMatch(/DEPAINSPECT|CURIEL|Crítica|Inspección registrada/);
    expect(count(html, '900 000 000')).toBe(count(html, '<section class="page'));
    expect(count(html, 'class="signature-single"')).toBe(1);
    expect(count(html, '<h2>Información general</h2>')).toBe(1);
    expect(html).not.toMatch(/recomendaci|class="conclusions-group"/i);
    const drafted = { ...current, conclusionHighlights: [{ category: 'Acabados de arquitectura', priority: 'A corregir', fact: 'Dato', action: 'Pintar' }] };
    expect(buildInspectionReportHtml(drafted, { preview: true })).not.toContain('A corregir: Dato');
    expect(html).toContain(current.adminSignature.url);
    expect(html).not.toContain(current.inspectorSignature.signatureUrl);
    expect(buildInspectionReportHtml({ ...current, contact: { phone: null, email: null } }, { preview: true })).not.toContain('class="ft-contact');
});

test('las conclusiones siguen la plantilla y la firma cierra el informe en su propia hoja', async () => {
    const current = await report();
    current.observations[0].description = 'Texto largo de la observación. '.repeat(60);
    const sheets = html => html.split('<section class="page').slice(1);
    const pages = sheets(buildInspectionReportHtml(current, { preview: true }));
    const closing = pages.filter(sheet => sheet.startsWith(' closing-v3'));
    expect(closing[0]).toContain('ESTADO DEL INMUEBLE');
    expect(count(closing.join(''), '<td class="ty">')).toBeGreaterThanOrEqual(current.observations.filter(item => item.severity !== 'informativa').length);
    expect(count(closing.join(''), 'Conclusión general:')).toBe(1);
    expect(pages.at(-1)).toContain('Informe realizado e inspeccionado por');
    expect(pages.at(-1)).toContain(current.adminSignature.url);
    const unsigned = sheets(buildInspectionReportHtml({ ...current, adminSignature: null }, { preview: true }));
    expect(unsigned).toHaveLength(pages.length);
    expect(unsigned.at(-1)).toContain('signature-line');
});

test('los informes aprobados con la marca anterior no cambian', async () => {
    const old = await report({ layoutVersion: DEPAINSPECT_LAYOUT_ID });
    const html = buildInspectionReportHtml(old, { preview: true, archived: true });
    expect(html).toContain('data-report-brand="depainspect"');
    expect(html).not.toMatch(/tudepacheck|font-src|@@|900 000 000/i);
    expect(reportBrandName(DEPAINSPECT_LAYOUT_ID)).toBe('DEPAINSPECT');
    expect(reportBrandName(TUDEPACHECK_LAYOUT_ID)).toBe('TuDepaCheck');
});

test('la hoja métrica reduce filas para caber y conserva todas las áreas y la nota', async () => {
    const current = await report();
    current.areas = [{ id: 'm', name: 'Muros y vanos', calculatedAreaM2: 6 },
        ...Array.from({ length: 60 }, (_, i) => ({ id: `a${i}`, name: `Ambiente ${i}.`, calculatedAreaM2: 1 }))];
    current.summary.metricNotes = 'Nota métrica al límite. '.repeat(41).trim();
    const html = buildInspectionReportHtml(current, { preview: true });
    const sheets = html.split('<section').filter(sheet => sheet.includes('class="metric-sheet"'));
    expect(sheets.length).toBeGreaterThan(1);
    for (const sheet of sheets) {
        const rows = [...sheet.matchAll(/class="metric-row[^>]*height:(\d+)px/g)].map(match => Number(match[1]));
        expect(Math.min(...rows)).toBeGreaterThanOrEqual(18);
        expect(rows.reduce((sum, height) => sum + height, 0)).toBeLessThanOrEqual(800);
    }
    for (let i = 0; i < 60; i++) expect(count(html, `AMBIENTE ${i}.<`)).toBe(1);
    expect(html.indexOf('MUROS Y VANOS')).toBeGreaterThan(html.indexOf('AMBIENTE 59.'));
    expect(count(html, 'Nota métrica al límite.')).toBe(41);
    expect(buildReportModel(current).evidence.sections.length).toBeGreaterThan(0);
});

test('recorta el borde vacío de la firma y rechaza un archivo que no es imagen', async () => {
    const ink = await sharp({ create: { width: 200, height: 60, channels: 3, background: '#102040' } }).png().toBuffer();
    const scan = await sharp({ create: { width: 1000, height: 900, channels: 3, background: '#ffffff' } })
        .composite([{ input: ink, left: 400, top: 500 }]).jpeg().toBuffer();
    const { width, height, format } = await sharp(await fitSignature(scan)).metadata();
    expect(format).toBe('png');
    expect(width).toBeLessThan(230);
    expect(height).toBeLessThan(90);
    await expect(fitSignature(Buffer.from('no es una imagen'))).rejects.toMatchObject({ code: 'INVALID_SIGNATURE_IMAGE' });
});

test('solo el superadministrador lee y cambia el contacto, dentro de los límites', async () => {
    let master = false;
    const setReportContact = jest.fn(async value => value);
    jest.resetModules();
    jest.doMock('../middlewares/auth', () => ({
        authenticate: (req, _res, next) => { req.isMasterAdmin = master; next(); }, authorize: () => (_req, _res, next) => next(),
    }));
    jest.doMock('../services/adminSettingsService', () => ({ setReportContact, getReportContact: async () => ({ phone: null, email: null }) }));
    const app = express().use(express.json()).use(require('../routes/adminSettingsRoutes'));
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ code: error.code }));
    const good = { phone: '+51 900 000 000', email: 'contacto@ejemplo.com' };
    await request(app).get('/report-contact').expect(403);
    await request(app).put('/report-contact').send(good).expect(403);
    master = true;
    await request(app).get('/report-contact').expect(200);
    await request(app).put('/report-contact').send({ ...good, email: 'sin-arroba' }).expect(422);
    await request(app).put('/report-contact').send({ ...good, phone: '9'.repeat(21) }).expect(422);
    expect(setReportContact).not.toHaveBeenCalled();
    await request(app).put('/report-contact').send(good).expect(200);
    await request(app).put('/report-contact').send({ phone: '', email: '' }).expect(200);
    expect(setReportContact).toHaveBeenNthCalledWith(1, good);
});

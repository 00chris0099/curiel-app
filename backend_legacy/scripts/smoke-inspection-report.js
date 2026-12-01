const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const { sampleReport } = require('../src/__tests__/fixtures/inspectionReport');
const { buildInspectionReportHtml, buildReportModel, DEPAINSPECT_LAYOUT_ID } = require('../src/pdf/inspectionReportTemplate');
const { buildInspectionReportDocx } = require('../src/pdf/inspectionReportDocx');
const { loadReportMedia } = require('../src/pdf/reportMedia');
const reportService = require('../src/services/inspectionReportService');

async function withFieldVolume(report) {
    report.photos = report.photos.slice(0, 2);
    report.observations = [];
    let imageNumber = 0;
    const nextImage = async () => {
        const n = ++imageNumber;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480">
            <rect width="360" height="480" fill="#eae3dc"/><path d="M0 360L360 280v200H0z" fill="#b3a797"/>
            <rect x="40" y="95" width="280" height="200" fill="#889da8"/>
            <text x="62" y="395" font-size="25">Foto de prueba ${n}</text></svg>`;
        const bytes = await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
        return { id: 'foto-volumen-' + n, url: 'data:image/jpeg;base64,' + bytes.toString('base64') };
    };
    for (const [index, area] of report.areas.entries()) {
        report.photos.push({ ...await nextImage(), areaId: area.id, isMain: true });
        const count = index < 2 ? 18 : index < 8 ? 12 : 6;
        for (let item = 0; item < count; item++) {
            const id = `hallazgo-${index + 1}-${item + 1}`;
            report.observations.push({
                id, areaId: area.id, severity: item % 3 === 0 ? 'media' : 'leve', type: 'acabados',
                title: id.toUpperCase(), description: 'Evidencia ficticia: revisar el acabado de la superficie.',
            });
            report.photos.push({ ...await nextImage(), observationId: id });
        }
    }
}

async function useReferenceGallery(report, directory) {
    const embedded = async (file) => 'data:image/png;base64,' + (await fs.readFile(path.join(directory, file))).toString('base64');
    const text = [
        ['informativa', 'Humedad relativa es de 70 %. propia del clima de Lima. Se recomienda ventilar ambientes, usar deshumidificadores y darle el acabado a las paredes y techos con pintura antihomo.'],
        ['media', 'Sumidero presenta residuos. Se debe realizar la limpieza. También renovar sello de agua.'],
        ['informativa', 'No se evidencian indicios de fugas en los puntos inspeccionados con Detect 200.'],
        ['leve', 'Superficie presenta fisuras. Se debe resanar y pintar la zona afectada.'],
        ['leve', 'Superficie presenta manchas de suciedad. Se debe limpiar, lijar y pintar la zona afectada.'],
        ['leve', 'Superficie presenta manchas de suciedad. Se debe limpiar, lijar y pintar la zona afectada.'],
    ];
    report.areas[0].name = 'Centro de lavado';
    report.photos = report.photos.slice(0, 3);
    report.observations = text.map(([severity, description], index) => ({
        id: `referencia-${index + 1}`, areaId: report.areas[0].id, type: 'acabados', severity, description,
    }));
    await Promise.all(report.observations.map(async (observation, index) => {
        const url = await embedded(`foto-${index + 1}.png`);
        return { id: 'foto-' + observation.id, observationId: observation.id, url };
    })).then(photos => report.photos.push(...photos));
    report.logoUrl = await embedded('logo.png');
}

async function run() {
    const destination = process.argv[2];
    if (!destination) throw new Error('Indica un directorio de salida para los archivos de prueba.');
    const out = path.resolve(destination);
    await fs.mkdir(out, { recursive: true });
    const report = await sampleReport(9);
    const reference = process.argv.find(value => value.startsWith('--galeria-referencia='));
    const volume = process.argv.includes('--volumen');
    const brandSample = process.argv.includes('--depainspect');
    if (reference && volume) throw new Error('Elige la galería de referencia o la prueba de volumen.');
    if (reference) await useReferenceGallery(report, path.resolve(reference.slice('--galeria-referencia='.length)));
    if (brandSample) report.layoutVersion = DEPAINSPECT_LAYOUT_ID;
    const measuredRooms = [
        ['Vestíbulo', 2.65], ['Lavandería', 3.4], ['Pasadizo', 4.72], ['Dormitorio principal', 12.51],
        ['Baño principal', 3.62], ['Dormitorio secundario', 9.83], ['Baño secundario', 3.24],
        ['Balcón', 4.2], ['Depósito', 2.18], ['Muros y vanos', 11.05],
    ];
    report.areas.push(...measuredRooms.map(([name, calculatedAreaM2], index) => ({
        id: `muestra-area-${index + 1}`, name, calculatedAreaM2,
    })));
    if (volume) await withFieldVolume(report);
    const model = buildReportModel(report);
    const media = await loadReportMedia(report, model);
    try {
        await fs.writeFile(path.join(out, 'vista-previa.html'), buildInspectionReportHtml(report, { preview: true }));
        if (!reference) await fs.writeFile(path.join(out, 'informe-prueba.docx'), await buildInspectionReportDocx(report, media));
        if (!process.argv.includes('--docx-only')) {
            await fs.writeFile(path.join(out, 'informe-prueba.pdf'), await reportService._renderPdf(report, media));
        }
    } finally {
        await reportService.closeSharedBrowser();
    }
    console.log(out);
}

run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

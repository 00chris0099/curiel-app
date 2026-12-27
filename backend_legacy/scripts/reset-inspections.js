// Sin argumentos solo muestra lo que hay. Uso:
//   node scripts/reset-inspections.js                       lista las inspecciones
//   node scripts/reset-inspections.js --borrar=12           guarda un respaldo y borra, solo si hay exactamente 12
//   node scripts/reset-inspections.js --prueba              crea una inspección de prueba con datos inventados
if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const { prisma, disconnectAll } = require('../src/lib/databases');

const SAMPLE_CLIENT = 'Cliente de prueba';
const db = prisma.inspecciones;

const listInspections = () => db.inspection.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, projectName: true, clientName: true, status: true, scheduledDate: true },
});

// Deletes only the ids it receives. Photos stay in Cloudinary, so the backup still points at real files.
async function deleteInspections(ids, backupDirectory) {
    const inspectionId = { in: ids };
    const where = { inspectionId };
    return db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM inspections WHERE id = ANY(${ids}::uuid[]) FOR UPDATE`;
        const backup = {
            inspections: await tx.inspection.findMany({ where: { id: inspectionId }, include: {
                statusHistory: true, areas: true, observations: true, summary: true, finalReport: true,
                reportPreparation: true, conclusionDrafts: true, reportReissues: true, responses: true,
            } }),
            photos: await tx.photo.findMany({ where }), signatures: await tx.signature.findMany({ where }),
            notifications: await tx.notification.findMany({ where }), alerts: await tx.alert.findMany({ where }),
            pdfDrafts: await tx.pdfDraft.findMany({ where }), pdfVersions: await tx.pdfVersion.findMany({ where }),
            pdfEditHistory: await tx.pdfEditHistory.findMany({ where }),
        };
        const eventIds = backup.inspections.flatMap(item => item.statusHistory.map(({ id }) => id));
        backup.clientStatusEmails = await tx.clientStatusEmail.findMany({ where: { id: { in: eventIds } } });
        await fs.mkdir(backupDirectory, { recursive: true });
        const file = path.join(backupDirectory, `respaldo-inspecciones-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
        await fs.writeFile(file, JSON.stringify(backup), { flag: 'wx', mode: 0o600 });

        for (const model of ['finalInspectionReport', 'inspectionReportReissue', 'photo', 'signature',
            'notification', 'pdfDraft', 'pdfVersion', 'pdfEditHistory']) await tx[model].deleteMany({ where });
        await tx.clientStatusEmail.deleteMany({ where: { id: { in: eventIds } } });
        // Alerts are the supervisor's own records: they stay, without the link to the inspection.
        await tx.alert.updateMany({ where, data: { inspectionId: null } });
        const { count } = await tx.inspection.deleteMany({ where: { id: inspectionId } });
        return { count, file };
    }, { timeout: 120_000, maxWait: 10_000 });
}

async function createSampleInspection() {
    const sharp = require('sharp');
    const execution = require('../src/services/inspectionExecutionService');
    const { bath, cab, crack, door, facade, outlet, plan, ring, room, win } = require('./sampleImages');
    const hasRole = name => ({ isActive: true, roles: { some: { role: { name } } } });
    const admin = await db.user.findFirst({ where: { isActive: true, isMasterAdmin: true }, orderBy: { createdAt: 'asc' } });
    if (!admin) throw new Error('No hay un superadministrador activo');
    const inspector = await db.user.findFirst({ where: hasRole('inspector'), orderBy: { createdAt: 'asc' } })
        || await db.user.findFirst({ where: hasRole('arquitecto'), orderBy: { createdAt: 'asc' } }) || admin;
    const actor = [admin.id, 'admin', true];
    const metadata = {
        schema: 'department-inspection-v1', serviceType: 'Entrega de departamento', scheduledTime: '10:00',
        contactChannel: 'WhatsApp', district: 'San Isidro', exactAddress: 'Av. Ejemplo 123', buildingName: 'Alba',
        propertyType: 'Departamento', apartmentNumber: '503', propertyCondition: 'Nuevo', reviewPoints: [],
        priority: 'Media', technicalReport: 'Sí', squareMeters: 70,
    };
    // Written directly: this one must not email or notify anybody.
    const inspection = await db.inspection.create({ data: {
        projectName: 'PRUEBA - Departamento 503 - San Isidro - Alba', clientName: SAMPLE_CLIENT,
        address: 'Av. Ejemplo 123, Alba', city: 'Lima', state: 'San Isidro', inspectionType: 'general',
        status: 'en_proceso', scheduledDate: new Date(), inspectorId: inspector.id, createdById: admin.id,
        notes: `[department-inspection-meta]\n${JSON.stringify(metadata)}\n[/department-inspection-meta]`,
    } });
    const { id } = inspection;
    try {
        const photo = async (svg, data) => execution.createPhoto(id, data,
            { buffer: await sharp(Buffer.from(svg)).jpeg({ quality: 86 }).toBuffer() }, ...actor);
        const areas = {};
        for (const [name, lengthM, widthM] of [['Entrada', 2, 1.6], ['Sala y comedor', 4.6, 4], ['Kitchenette', 2.9, 2.6],
            ['Lavandería', 2, 1.55], ['Pasadizo', 2.7, 1.5], ['Dormitorio principal', 4, 3.15], ['Dormitorio 2', 3.5, 2.8],
            ['Baño principal', 2.1, 2], ['Muros y vanos']]) {
            areas[name] = (await execution.createArea(id, { name, category: 'interior', lengthM, widthM }, ...actor)).area.id;
        }
        await photo(facade(), { type: 'edificio' });
        await photo(plan(), { type: 'plano' });
        const view = (area, svg, caption, isMain = true) => photo(svg, { type: 'area', areaId: areas[area], caption, isMain });
        const finding = async (area, severity, type, description, svg) => {
            const { observation } = await execution.createObservation(id,
                { areaId: areas[area], severity, type, title: description, description }, ...actor);
            await photo(svg, { type: 'observacion', areaId: areas[area], observationId: observation.id });
        };
        const kitchen = ['#e8e8e2', '#a8a39b'];
        const bathroom = ['#dfe7ea', '#9fa9ad'];
        await view('Entrada', room(door), 'Vista general de la entrada.');
        await finding('Entrada', 'leve', 'acabados', 'Superficie con fisuras. Se debe resanar y pintar.', room(crack(560, 230)));
        await finding('Entrada', 'media', 'carpinteria', 'Presencia de óxido en la cerradura de la puerta.', room(door + ring(690, 400)));
        await finding('Entrada', 'media', 'carpinteria', 'La puerta choca con el marco al cerrar.', room(door + ring(470, 250)));
        await view('Sala y comedor', room(win), 'Vista general de sala y comedor.');
        await view('Sala y comedor', room(outlet), 'Tomacorriente con voltaje dentro del rango permitido.', false);
        await finding('Sala y comedor', 'alta', 'seguridad', 'La mampara no es de cristal templado como indica el cuadro de acabados.', room(win + ring(600, 330, 150)));
        await finding('Sala y comedor', 'leve', 'acabados', 'Mancha de pintura en el zócalo, junto a la ventana.', room(win + ring(330, 630, 75)));
        await view('Kitchenette', room(cab, ...kitchen), 'Vista general de la kitchenette.');
        await finding('Kitchenette', 'media', 'carpinteria', 'La puerta del mueble alto está desnivelada.', room(cab + ring(860, 195, 90), ...kitchen));
        await view('Baño principal', room(bath, ...bathroom), 'Vista general del baño principal.');
        await finding('Baño principal', 'media', 'sanitario', 'Falta sellado entre el lavatorio y la pared.', room(bath + ring(410, 435, 95), ...bathroom));
        await finding('Baño principal', 'leve', 'acabados', 'Junta de cerámico sin fragua detrás del inodoro.', room(bath + ring(930, 560, 80), ...bathroom));
        await execution.updateSummary(id, { generalConclusion: 'El inmueble requiere atención inmediata en la mampara de la sala. Las demás observaciones son correcciones de acabado que deben resolverse antes de la entrega.' }, ...actor);
        return db.inspection.findUnique({ where: { id } });
    } catch (error) {
        await db.photo.deleteMany({ where: { inspectionId: id } });
        await db.inspection.delete({ where: { id } });
        throw error;
    }
}

async function main(args) {
    const unknown = args.filter(arg => arg !== '--prueba' && !/^--borrar=\d+$/.test(arg));
    if (unknown.length) throw new Error(`Opción no reconocida: ${unknown.join(' ')}`);
    const requested = args.find(arg => arg.startsWith('--borrar='));
    const inspections = await listInspections();
    if (requested || !args.length) {
        for (const item of inspections) {
            console.log(`${item.id.slice(0, 8)} | ${item.scheduledDate.toISOString().slice(0, 10)} | ${item.status} | ${item.projectName} | ${item.clientName}`);
        }
        console.log(`Total: ${inspections.length} inspecciones`);
    }
    if (requested) {
        const expected = Number(requested.split('=')[1]);
        if (expected !== inspections.length) throw new Error(`Hay ${inspections.length} inspecciones, no ${expected}. No se borró nada.`);
        if (expected) {
            const { count, file } = await deleteInspections(inspections.map(({ id }) => id), path.resolve('storage'));
            console.log(`Borradas: ${count}. Respaldo: ${file}`);
        }
    }
    if (args.includes('--prueba')) {
        const existing = await db.inspection.findFirst({ where: { clientName: SAMPLE_CLIENT, projectName: { startsWith: 'PRUEBA - ' } } });
        const sample = existing || await createSampleInspection();
        console.log(`${existing ? 'Ya existía' : 'Creada'}: ${sample.projectName} (${sample.id.slice(0, 8)})`);
    }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
    console.error('No se completó:', error.code || '', error.message);
    process.exitCode = 1;
}).finally(disconnectAll);

module.exports = { createSampleInspection, deleteInspections, main };

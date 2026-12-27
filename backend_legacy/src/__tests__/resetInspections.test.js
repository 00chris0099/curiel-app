const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

jest.mock('../utils/cloudinary', () => ({
    ...jest.requireActual('../utils/cloudinary'),
    uploadToCloudinary: jest.fn(async (_file, { public_id: publicId }) => ({
        public_id: publicId, secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${publicId}.webp`,
    })),
}));

const { prisma, disconnectAll } = require('../lib/databases');
const { createSampleInspection, deleteInspections, main } = require('../../scripts/reset-inspections');
const reportService = require('../services/inspectionReportService');

const db = prisma.inspecciones;
let admin;
let directory;
const created = [];

beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'curiel-reset-'));
    admin = await db.user.create({ data: {
        fullName: 'Superadmin de prueba', email: `${randomUUID()}@example.com`, passwordHash: 'x', isMasterAdmin: true,
    } });
});

afterAll(async () => {
    await db.photo.deleteMany({ where: { inspectionId: { in: created } } });
    await db.inspection.deleteMany({ where: { id: { in: created } } });
    await db.user.delete({ where: { id: admin.id } });
    await fs.rm(directory, { recursive: true, force: true });
    await disconnectAll();
});

test('la inspección de prueba queda lista para ver su informe y no avisa a nadie', async () => {
    const pending = await db.notification.count();
    const inspection = await createSampleInspection();
    created.push(inspection.id);
    const { report } = await reportService.loadSnapshot(inspection);
    expect(report.areas.find(({ name }) => name === 'MUROS Y VANOS').calculatedAreaM2.toString()).toBe('7.11');
    expect(report.summary.totalAreaM2).toBe(70);
    expect(report.observations).toHaveLength(8);
    expect(report.summary.generalConclusion).toMatch(/^Según lo observado.*seguridad/);
    expect(report.photos.filter(({ type }) => ['edificio', 'plano'].includes(type))).toHaveLength(2);
    expect(await db.notification.count()).toBe(pending);
});

test('borra solo lo indicado, también lo aprobado, y antes guarda un respaldo', async () => {
    const make = async () => {
        const inspection = await db.inspection.create({ data: {
            projectName: 'Prueba de borrado', clientName: 'Cliente ficticio', address: 'Calle 1', inspectionType: 'general',
            status: 'finalizada', scheduledDate: new Date(), inspectorId: admin.id, createdById: admin.id,
            finalReport: { create: { version: 'v1', snapshot: { ok: true } } },
            reportReissues: { create: { version: 'v2', snapshot: {}, createdById: admin.id } },
        } });
        created.push(inspection.id);
        return inspection.id;
    };
    const [gone, kept] = [await make(), await make()];
    await db.photo.create({ data: { inspectionId: gone, url: 'https://example.test/a.webp', uploadedById: admin.id } });
    const { count, file } = await deleteInspections([gone], directory);
    expect(count).toBe(1);
    const backup = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(backup.inspections[0]).toMatchObject({ id: gone, finalReport: { snapshot: { ok: true } } });
    expect(backup.photos).toHaveLength(1);
    expect(await db.inspection.findUnique({ where: { id: gone } })).toBeNull();
    expect(await db.photo.count({ where: { inspectionId: gone } })).toBe(0);
    expect(await db.finalInspectionReport.count({ where: { inspectionId: kept } })).toBe(1);
    await db.finalInspectionReport.delete({ where: { inspectionId: kept } });
    await db.inspectionReportReissue.deleteMany({ where: { inspectionId: kept } });
});

test('no borra nada si la cantidad no coincide', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const before = await db.inspection.count();
    await expect(main([`--borrar=${before + 1}`])).rejects.toThrow('No se borró nada');
    await expect(main(['--borrar'])).rejects.toThrow('Opción no reconocida');
    expect(await db.inspection.count()).toBe(before);
});

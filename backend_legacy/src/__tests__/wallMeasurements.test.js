jest.mock('../lib/databases', () => ({ prisma: {} }));
jest.mock('../services/inspectionPhotoStorage', () => ({}));
jest.mock('../services/inspectionPhotoOriginal', () => ({}));
jest.mock('../services/notificationService', () => ({}));
jest.mock('../services/reportPreparation', () => ({}));
jest.mock('../utils/logger', () => ({}));
jest.mock('../services/adminSignatureService', () => ({ getSignature: async () => null }));

const execution = require('../services/inspectionExecutionService');
const { automaticMetricNote, calculateWallMeasurement } = require('../utils/wallMeasurements');

const note = (total) => `[department-inspection-meta]\n${JSON.stringify({ squareMeters: total })}\n[/department-inspection-meta]`;
const room = (name, calculatedAreaM2, category = 'interior') => ({ name, calculatedAreaM2, category });
const legacyWall = { ...room('MUROS  Y VANOS', 46.01), id: 'wall', lengthM: 46.01, widthM: 1, measurementMode: 'manual' };

const database = (total, areas) => ({
    inspection: { findUnique: jest.fn().mockResolvedValue({ notes: note(total) }) },
    inspectionArea: {
        findMany: jest.fn().mockResolvedValue(areas),
        create: jest.fn(async ({ data }) => ({ ...data, id: 'new-wall' })),
        update: jest.fn(async ({ where, data }) => ({ ...data, id: where.id }))
    },
    inspectionObservation: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn()
    }
});

it('calcula con el total declarado y respeta la inclusión explícita de un anexo', () => {
    const sala = room('Sala', 43.25);
    const cochera = room('Cochera 1', 9);
    expect(calculateWallMeasurement(50, [sala, cochera, legacyWall])).toMatchObject({ state: 'ready', difference: 6.75 });
    expect(calculateWallMeasurement(50, [sala, { ...cochera, category: 'metraje del inmueble' }])).toMatchObject({
        state: 'excess', difference: -2.25
    });
});

it('calcula el porcentaje sobre el área declarada al cerrar', async () => {
    const db = database(50, [room('Sala', 43.25), legacyWall]);
    await expect(execution.confirmWallMeasurement('inspection', 'inspector', db)).resolves.toMatchObject({
        state: 'ready', difference: 6.75
    });
    expect(db.inspectionArea.update).toHaveBeenCalledWith({
        where: { id: 'wall' }, data: { calculatedAreaM2: 6.75, lengthM: 6.75, widthM: 1, measurementMode: 'automatico' }
    });
    expect(db.inspectionObservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ areaId: 'wall', description: expect.stringContaining('13.5%') })
    });
});

it.each([[50, 44, '12.00%', 'conforme'], [50, 43.99, '12.02%', 'no conforme']])(
    'con %s m² declarados y %s medidos la nota indica %s y %s', (total, measured, percent, verdict) => {
        const text = automaticMetricNote(calculateWallMeasurement(total, [room('Sala', measured)]));
        expect(text).toContain(`representan el ${percent} del área total, por lo que el área se encuentra ${verdict}.`);
    });

it('el informe lleva la nota automática o la editada, sin anexos ni hallazgo duplicado', async () => {
    const reports = require('../services/inspectionReportService');
    const { buildReportModel, buildInspectionReportHtml } = require('../pdf/inspectionReportTemplate');
    const areas = [{ ...room('Sala', 43.25), id: 'sala' }, { ...room('Depósito', 5), id: 'dep' }, { ...room('MUROS Y VANOS', 6.75), id: 'wall' }];
    const load = (status, metricNotes) => reports.loadSnapshot({ id: 'i', status, notes: note(50), projectName: 'P' }, {
        inspectionArea: { findMany: async () => areas },
        inspectionObservation: { findMany: async () => [{ id: 'auto', areaId: 'wall', type: 'estructura', severity: 'critica',
            title: 'Superficie de muros y vanos fuera de rango', description: 'El área de muros y vanos representa el 13.5% del total.' }] },
        photo: { findMany: async () => [] }, signature: { findMany: async () => [] },
        inspectionSummary: { findUnique: async () => ({ metricNotes, totalAreaM2: 50 }) },
        inspectionConclusionDraft: { findUnique: async () => null },
        $queryRawUnsafe: async () => [{ key: 'report_contact_phone', value: '900 000 000' }],
    }).then(({ report }) => report);
    const report = await load('en_proceso', null);
    expect(report.summary.metricNotes).toContain('13.50% del área total');
    expect(report.observations).toEqual([]);
    const model = buildReportModel(report);
    const rows = model.metricRows;
    expect(report).toMatchObject({ layoutVersion: 'plantilla-tudepacheck-v1', contact: { phone: '900 000 000', email: null } });
    expect(rows.map(area => area.name)).toEqual(['Sala', 'MUROS Y VANOS']);
    expect(rows.reduce((sum, area) => sum + area.calculatedAreaM2, 0)).toBe(model.totalArea);
    const html = buildInspectionReportHtml(report, { preview: true });
    expect(html).toContain('se encuentra no conforme.');
    expect(html).not.toContain('Porcentaje de muros y vanos registrado');
    expect((await load('en_proceso', 'Texto del inspector')).summary.metricNotes).toBe('Texto del inspector');
});

it.each([
    [null, [room('Sala', 43.25), legacyWall], 'DECLARED_AREA_REQUIRED'],
    [50, [room('Sala', 53.99), legacyWall], 'WALL_AREA_INCONSISTENT'],
    [50, [room('Sala', 50), legacyWall], 'WALL_AREA_INCONSISTENT'],
    [50, [room('Sala', 43.25), room('Dormitorio', null), legacyWall], 'MURS_Y_VANOS_REQUIRED']
])('rechaza el cierre si el total es %s y la medición no está lista', async (total, areas, code) => {
    const db = database(total, areas);
    await expect(execution.confirmWallMeasurement('inspection', 'inspector', db)).rejects.toMatchObject({ statusCode: 422, code });
    expect(db.inspectionArea.update).toHaveBeenCalledWith({
        where: { id: 'wall' }, data: { calculatedAreaM2: null, lengthM: null, widthM: null, measurementMode: 'automatico' }
    });
    expect(db.inspectionObservation.create).not.toHaveBeenCalled();
});

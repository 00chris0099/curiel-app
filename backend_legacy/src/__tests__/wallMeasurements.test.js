jest.mock('../lib/databases', () => ({ prisma: {} }));
jest.mock('../services/inspectionPhotoStorage', () => ({}));
jest.mock('../services/inspectionPhotoOriginal', () => ({}));
jest.mock('../services/notificationService', () => ({}));
jest.mock('../services/reportPreparation', () => ({}));
jest.mock('../utils/logger', () => ({}));

const execution = require('../services/inspectionExecutionService');
const { calculateWallMeasurement } = require('../utils/wallMeasurements');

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

it('confirma un cero real y calcula el porcentaje sobre el área declarada', async () => {
    const db = database(43.25, [room('Sala', 43.25), legacyWall]);
    await expect(execution.confirmWallMeasurement('inspection', 'inspector', db)).resolves.toMatchObject({
        state: 'ready', difference: 0
    });
    expect(db.inspectionArea.update).toHaveBeenCalledWith({
        where: { id: 'wall' }, data: { calculatedAreaM2: 0, lengthM: 0, widthM: 1, measurementMode: 'automatico' }
    });
    expect(db.inspectionObservation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ areaId: 'wall', description: expect.stringContaining('0.0%') })
    });
});

it.each([
    [null, [room('Sala', 43.25), legacyWall], 'DECLARED_AREA_REQUIRED'],
    [50, [room('Sala', 53.99), legacyWall], 'WALL_AREA_INCONSISTENT'],
    [50, [room('Sala', 43.25), room('Dormitorio', null), legacyWall], 'MURS_Y_VANOS_REQUIRED']
])('rechaza el cierre si el total es %s y la medición no está lista', async (total, areas, code) => {
    const db = database(total, areas);
    await expect(execution.confirmWallMeasurement('inspection', 'inspector', db)).rejects.toMatchObject({ statusCode: 422, code });
    expect(db.inspectionArea.update).toHaveBeenCalledWith({
        where: { id: 'wall' }, data: { calculatedAreaM2: null, lengthM: null, widthM: null, measurementMode: 'automatico' }
    });
    expect(db.inspectionObservation.create).not.toHaveBeenCalled();
});

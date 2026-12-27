// @vitest-environment node
import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import type { Inspection, InspectionArea, InspectionExecutionData } from '../types';
import { addSyncQueueItem, cacheDeclaredAreaUpdate, getExecutionWorkspace, mergeExecutionWithQueue, saveExecutionSnapshot } from '../utils/offlineDb';
import { areaMeasurement, calculateWallMeasurement } from '../utils/wallMeasurements';

const notes = (squareMeters: number) => `[department-inspection-meta]\n${JSON.stringify({ squareMeters })}\n[/department-inspection-meta]`;
const area = (id: string, name: string, calculatedAreaM2: number | null, category = 'interior') =>
    ({ id, name, category, calculatedAreaM2, lengthM: calculatedAreaM2, widthM: calculatedAreaM2 == null ? null : 1 }) as InspectionArea;
const base = (areas: InspectionArea[], status: Inspection['status'] = 'en_proceso'): InspectionExecutionData => ({
    inspection: { id: 'visita', status, notes: notes(50), updatedAt: '2026-12-01T10:00:00Z' } as Inspection,
    areas, photos: [], observations: [], summary: null,
    stats: { totalAreaM2: 0, areasRegistered: 0, totalObservations: 0, criticalObservations: 0,
        highObservations: 0, mediumObservations: 0, lightObservations: 0, photosCount: 0, reportStatus: 'borrador' },
});

it('distingue total ausente, parcial y excedido; no cuenta anexos salvo inclusión explícita', () => {
    const sala = area('1', 'Sala', 43.25);
    const cochera = area('2', 'Cochera 1', 20);
    const deposito = area('3', 'DEPÓSITO Y ALMACÉN', null);
    expect(calculateWallMeasurement(null, [sala])).toMatchObject({ state: 'missing-total', difference: null });
    expect(calculateWallMeasurement(50, [cochera, deposito])).toMatchObject({ state: 'provisional', measured: 0 });
    expect(calculateWallMeasurement(50, [sala, cochera, deposito, area('4', 'Balcón', null)])).toMatchObject({
        state: 'provisional', difference: 6.75, missing: 1,
    });
    expect(calculateWallMeasurement(50, [sala, cochera, deposito])).toMatchObject({ state: 'ready', difference: 6.75 });
    expect(calculateWallMeasurement(50, [sala, { ...cochera, category: 'metraje del inmueble' }])).toMatchObject({
        state: 'excess', difference: -13.25,
    });
    expect(calculateWallMeasurement(50, [sala, area('5', 'Balcón', 6.75, 'anexo')])).toMatchObject({ state: 'ready', difference: 6.75 });
    expect(areaMeasurement(2.15, 1.5)).toBe(3.23);
});

it('recalcula sin conexión tras editar, recargar la cola y cambiar el área declarada; no revive el valor manual', async () => {
    const account = 'wall-measurements';
    const visit = base([area('sala', 'Sala', 43.25), { ...area('wall', 'Muros y vanos', 46.01), measurementMode: 'manual' }]);
    const front = () => getExecutionWorkspace(account, visit.inspection.id).then(({ snapshot, queue }) => mergeExecutionWithQueue(snapshot!.data, queue));
    await saveExecutionSnapshot(account, visit.inspection.id, visit);
    expect((await front()).areas[1]).toMatchObject({ calculatedAreaM2: 6.75, measurementMode: 'automatico' });

    await addSyncQueueItem(account, { inspectionId: 'visita', entityType: 'area', action: 'update', targetId: 'wall',
        data: { lengthM: 90, widthM: 1, measurementMode: 'manual', notes: 'Nota conservada' } });
    await addSyncQueueItem(account, { inspectionId: 'visita', entityType: 'area', action: 'update', targetId: 'sala',
        data: { lengthM: 52 } });
    expect((await front()).areas[1]).toMatchObject({ calculatedAreaM2: null, lengthM: null, notes: 'Nota conservada' });
    await cacheDeclaredAreaUpdate(account, { ...visit.inspection, notes: notes(52), updatedAt: '2026-12-01T11:00:00Z' });
    expect((await front()).areas[1]).toMatchObject({ calculatedAreaM2: null });
    await cacheDeclaredAreaUpdate(account, { ...visit.inspection, notes: notes(55), updatedAt: '2026-12-02T10:00:00Z' });
    expect((await front()).areas[1]).toMatchObject({ calculatedAreaM2: 3, measurementMode: 'automatico' });
    expect((await front()).stats.totalAreaM2).toBe(55);
    await addSyncQueueItem(account, { inspectionId: 'visita', entityType: 'area', action: 'delete', targetId: 'sala' });
    expect((await front()).areas[0]).toMatchObject({ calculatedAreaM2: null });
});

it('deja sin cambios la medida de un informe histórico', () => {
    const walls = { ...area('wall', 'Muros y vanos', 46.01), measurementMode: 'manual' as const };
    const historic = base([area('sala', 'Sala', 15), walls], 'finalizada');
    expect(mergeExecutionWithQueue(historic, []).areas[1]).toEqual(walls);
});

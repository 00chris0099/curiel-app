import { afterEach, expect, it, vi } from 'vitest';
import { loadFieldExecution } from '../services/fieldExecution.service';
import type { InspectionExecutionData } from '../types';

const mocks = vi.hoisted(() => ({ workspace: vi.fn(), save: vi.fn(), get: vi.fn() }));
vi.mock('../utils/offlineDb', () => ({ getExecutionWorkspace: mocks.workspace, saveExecutionSnapshot: mocks.save, forgetExecutionSnapshot: vi.fn() }));
vi.mock('../services/inspection.service', () => ({ default: { getExecution: mocks.get } }));
vi.mock('../api/axios', () => ({ canUseOfflineSnapshot: () => false }));

afterEach(() => vi.useRealTimers());

it('no deja la pantalla bloqueada cuando el navegador no responde al abrir el almacenamiento local', async () => {
    vi.useFakeTimers();
    const data = { areas: [], observations: [], photos: [] } as unknown as InspectionExecutionData;
    mocks.workspace.mockImplementation(() => new Promise(() => {}));
    mocks.save.mockImplementation(() => new Promise(() => {}));
    mocks.get.mockResolvedValue(data);
    const present = vi.fn();
    const task = loadFieldExecution({ accountId: 'qa', inspectionId: 'visita', online: true, localOnly: false,
        signal: new AbortController().signal, present });
    await vi.advanceTimersByTimeAsync(7500);
    await task;
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(present).toHaveBeenCalledWith(data, [], undefined);
});

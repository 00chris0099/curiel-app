import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../api/axios';
import { downloadInspectionExport, ReportVersionChangedError } from '../services/reportExport';

vi.mock('../api/axios', () => ({ default: { get: vi.fn() } }));
const get = vi.mocked(apiClient.get);
const version = 'a'.repeat(64);
const receipt = () => ({
    status: 202, headers: { 'retry-after': '3' },
    data: new Blob([JSON.stringify({ success: true, data: { version, status: 'pending', retries: 0 } })]),
});
const status = (state: string) => ({ data: { success: true, data: { status: state, version } } });
const pdf = (fileVersion = version) => ({
    status: 200, headers: { 'content-type': 'application/pdf', 'x-report-version': fileVersion }, data: new Blob(['%PDF-1.7']),
});

describe('descarga de informes en segundo plano', () => {
    beforeEach(() => { vi.useFakeTimers(); get.mockReset(); });
    afterEach(() => vi.useRealTimers());

    it('recibe una versión, consulta la cola y descarga solo cuando está lista', async () => {
        const file = pdf();
        const pending = vi.fn();
        get.mockResolvedValueOnce(receipt())
            .mockResolvedValueOnce(status('processing'))
            .mockResolvedValueOnce(status('completed'))
            .mockResolvedValueOnce(file);
        const result = downloadInspectionExport('id', { onPending: pending });
        await vi.advanceTimersByTimeAsync(7000);
        await expect(result).resolves.toBe(file.data);
        expect(pending).toHaveBeenCalledTimes(1);
        expect(get).toHaveBeenNthCalledWith(2, '/inspections/id/report/status', expect.objectContaining({ params: { version, format: 'pdf' } }));
        expect(get).toHaveBeenNthCalledWith(4, '/inspections/id/report', expect.objectContaining({ params: { version, retry: undefined } }));
    });

    it('sale sin consultar de nuevo cuando se cierra la vista previa', async () => {
        get.mockResolvedValueOnce(receipt());
        const controller = new AbortController();
        const result = downloadInspectionExport('id', { signal: controller.signal, version });
        const rejection = expect(result).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(500);
        controller.abort();
        await rejection;
        await vi.advanceTimersByTimeAsync(7000);
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('retoma la misma versión si el servicio se reinicia durante la espera', async () => {
        get.mockResolvedValueOnce(receipt()).mockResolvedValueOnce(status('idle'))
            .mockResolvedValueOnce(pdf());
        const result = downloadInspectionExport('id', { retry: true, version });
        await vi.advanceTimersByTimeAsync(3000);
        await expect(result).resolves.toBeInstanceOf(Blob);
        expect(get).toHaveBeenNthCalledWith(1, '/inspections/id/report', expect.objectContaining({ params: { version, retry: '1' } }));
        expect(get).toHaveBeenNthCalledWith(3, '/inspections/id/report', expect.objectContaining({ params: { version, retry: undefined } }));
    });

    it('rechaza un PDF que no coincide con la vista previa', async () => {
        get.mockResolvedValueOnce(pdf('b'.repeat(64)));
        await expect(downloadInspectionExport('id', { version })).rejects.toBeInstanceOf(ReportVersionChangedError);
    });

    it('no descarga contenido incorrecto aunque su cabecera diga PDF', async () => {
        const headers = { 'x-report-version': version, 'content-type': 'application/pdf' };
        get.mockResolvedValueOnce({ status: 200, headers, data: new Blob(['<html>Respuesta del proxy</html>']) });
        await expect(downloadInspectionExport('id', { version })).rejects.toThrow('archivo de informe válido');
    });

    it('traduce un conflicto del servidor sin volver a exportar otra versión', async () => {
        get.mockRejectedValueOnce({
            isAxiosError: true,
            response: { status: 409, data: new Blob([JSON.stringify({ error: { code: 'REPORT_VERSION_CHANGED' } })]) },
        });
        await expect(downloadInspectionExport('id', { version })).rejects.toBeInstanceOf(ReportVersionChangedError);
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('reintenta una consulta interrumpida conservando el formato y la versión', async () => {
        get.mockResolvedValueOnce(receipt())
            .mockRejectedValueOnce({ isAxiosError: true, code: 'ERR_NETWORK' })
            .mockResolvedValueOnce(status('completed')).mockResolvedValueOnce(pdf());
        const result = downloadInspectionExport('id', { version });
        await vi.advanceTimersByTimeAsync(4500);
        await expect(result).resolves.toBeInstanceOf(Blob);
        expect(get.mock.calls[2]).toEqual(get.mock.calls[1]);
    });

    it('consulta y descarga solo en las rutas privadas de la copia seleccionada', async () => {
        get.mockResolvedValueOnce(receipt()).mockResolvedValueOnce(status('completed')).mockResolvedValueOnce(pdf());
        const result = downloadInspectionExport('id', { reissueVersion: version });
        await vi.advanceTimersByTimeAsync(3000);
        await expect(result).resolves.toBeInstanceOf(Blob);
        const route = `/inspections/id/report/reissues/${version}`;
        expect(get.mock.calls.map(([path]) => path)).toEqual([route, `${route}/status`, route]);
    });
});

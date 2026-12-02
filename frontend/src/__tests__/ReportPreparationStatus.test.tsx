import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportPreparationStatus } from '../components/inspections/ReportPreparationStatus';
import inspectionService from '../services/inspection.service';

vi.mock('../services/inspection.service', () => ({
    default: { getReportPreparation: vi.fn(), retryReportPreparation: vi.fn() },
}));
vi.mock('../api/axios', () => ({ getApiErrorMessage: (error: Error) => error.message }));

describe('borrador PDF de la inspección', () => {
    beforeEach(() => vi.resetAllMocks());
    afterEach(() => vi.useRealTimers());

    it('sigue la preparación en segundo plano y deja de consultar cuando el PDF está listo', async () => {
        vi.useFakeTimers();
        const get = vi.mocked(inspectionService.getReportPreparation);
        get.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce({ status: 'processing' })
            .mockResolvedValueOnce({ status: 'ready', version: 'a'.repeat(64) });
        render(<ReportPreparationStatus inspectionId="test" online />);
        await act(async () => {});
        expect(screen.getByRole('status')).toHaveTextContent('Preparando el PDF');
        await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
        expect(screen.getByRole('status')).toHaveTextContent('PDF listo para revisar');
        await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
        expect(get).toHaveBeenCalledTimes(3);
    });

    it('reintenta un fallo real sin solicitar la descarga del archivo', async () => {
        const get = vi.mocked(inspectionService.getReportPreparation);
        get.mockResolvedValueOnce({ status: 'failed' }).mockResolvedValueOnce({ status: 'ready', version: 'a'.repeat(64) });
        const retry = vi.mocked(inspectionService.retryReportPreparation);
        retry.mockResolvedValue({ status: 'pending' });
        render(<ReportPreparationStatus inspectionId="test" online />);
        fireEvent.click(await screen.findByRole('button', { name: 'Reintentar PDF' }));
        expect(retry).toHaveBeenCalledExactlyOnceWith('test');
        expect(await screen.findByText(/PDF listo para revisar/)).toBeInTheDocument();
    });

    it('no consulta sin señal y diferencia un error de conexión de un fallo del PDF', async () => {
        const get = vi.mocked(inspectionService.getReportPreparation);
        get.mockRejectedValueOnce(new Error('Conexión interrumpida')).mockResolvedValueOnce({ status: 'pending' });
        const { rerender } = render(<ReportPreparationStatus inspectionId="test" online={false} />);
        expect(screen.getByRole('status')).toHaveTextContent('Conéctate');
        expect(get).not.toHaveBeenCalled();
        rerender(<ReportPreparationStatus inspectionId="test" online />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Conexión interrumpida');
        expect(screen.queryByRole('button', { name: 'Reintentar PDF' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Consultar estado' }));
        expect(await screen.findByText(/Preparando el PDF/)).toBeInTheDocument();
    });
});

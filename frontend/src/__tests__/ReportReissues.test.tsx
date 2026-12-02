import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportReissues } from '../components/inspections/ReportReissues';
import inspectionService from '../services/inspection.service';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('../components/common/useConfirmDialog', () => ({ useConfirmDialog: () => ({ confirm, ConfirmDialog: () => null }) }));
vi.mock('../api/axios', () => ({ getApiErrorMessage: (error: Error) => error.message }));
vi.mock('../services/inspection.service', () => ({ default: { listReportReissues: vi.fn(), createReportReissue: vi.fn() } }));

const list = vi.mocked(inspectionService.listReportReissues);
const create = vi.mocked(inspectionService.createReportReissue);
const copy = { version: 'a'.repeat(64), sourceVersion: null, createdAt: '2026-11-30T18:01:00.000Z' };

describe('copias DEPAINSPECT', () => {
    beforeEach(() => vi.resetAllMocks());

    it('advierte si no hay versión aprobada y abre la copia exacta tras confirmar', async () => {
        list.mockResolvedValue({ origin: 'reconstructed', copies: [] });
        create.mockResolvedValue(copy);
        confirm.mockResolvedValue(true);
        const open = vi.fn();
        render(<ReportReissues inspectionId="test" online onOpen={open} />);
        expect(await screen.findByText(/No hay una versión aprobada guardada/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Generar con plantilla actual' }));
        await waitFor(() => expect(open).toHaveBeenCalledWith(copy.version));
        expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('No reemplaza ningún informe ni envía correo') }));
        expect(create).toHaveBeenCalledExactlyOnceWith('test', expect.any(AbortSignal));
        expect(screen.getByText('Reconstruida con los datos registrados')).toBeInTheDocument();
    });

    it('no crea una copia al cancelar y permite abrir una anterior sin regenerarla', async () => {
        list.mockResolvedValue({ origin: 'archived', copies: [{ ...copy, sourceVersion: 'b'.repeat(64) }] });
        confirm.mockResolvedValue(false);
        const open = vi.fn();
        render(<ReportReissues inspectionId="test" online onOpen={open} />);
        fireEvent.click(await screen.findByRole('button', { name: 'Generar con plantilla actual' }));
        await waitFor(() => expect(confirm).toHaveBeenCalled());
        expect(create).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Abrir copia aaaaaaaa' }));
        expect(open).toHaveBeenCalledExactlyOnceWith(copy.version);
        expect(create).not.toHaveBeenCalled();
    });

    it('no carga ni permite generar copias sin Internet', () => {
        render(<ReportReissues inspectionId="test" online={false} onOpen={vi.fn()} />);
        expect(screen.getByRole('status')).toHaveTextContent('Conéctate');
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(list).not.toHaveBeenCalled();
    });
});

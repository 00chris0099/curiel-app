import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportPreview } from '../components/inspections/ReportPreview';
import inspectionService from '../services/inspection.service';

const network = vi.hoisted(() => ({ online: true }));
vi.mock('../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => ({ effectiveOnline: network.online }) }));
vi.mock('../services/inspection.service', () => ({ default: { downloadReport: vi.fn() } }));
vi.mock('../api/axios', () => ({ default: { get: vi.fn() }, getApiErrorMessage: (error: Error) => error.message }));
vi.mock('../components/inspections/PdfPages', () => ({ PdfPages: ({ file }: { file: Blob }) => <div>Hojas del PDF: {file.size}</div> }));

const download = vi.mocked(inspectionService.downloadReport);
const props = { isOpen: true, inspectionId: 'test', projectName: 'Edificio Los Cedros', onClose: vi.fn() };

beforeAll(() => {
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value() { this.setAttribute('open', ''); } },
        close: { configurable: true, value() { this.removeAttribute('open'); } },
    });
});
beforeEach(() => { download.mockReset(); network.online = true; });

describe('vista previa de informes', () => {
    it('muestra el PDF real y descarga ese mismo archivo, sin ofrecer Word', async () => {
        const file = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
        download.mockResolvedValue(file);
        const createUrl = vi.fn(() => 'blob:informe');
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
        render(<ReportPreview {...props} />);
        expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeDisabled();
        expect(await screen.findByText('Hojas del PDF: 8')).toBeInTheDocument();
        expect(screen.queryByText(/Word/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }));
        expect(createUrl).toHaveBeenCalledExactlyOnceWith(file);
        expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('informe-inspeccion-Edificio-Los-Cedros.pdf');
        expect(download).toHaveBeenCalledOnce();
        click.mockRestore();
    });

    it('espera la conexión, cancela al perderla y conserva el PDF ya abierto', async () => {
        network.online = false;
        download.mockImplementationOnce((_id, options) => new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
        }));
        const { rerender } = render(<ReportPreview {...props} />);
        expect(screen.getByText('Esperando conexión para abrir el informe…')).toBeInTheDocument();
        expect(download).not.toHaveBeenCalled();
        network.online = true;
        rerender(<ReportPreview {...props} />);
        expect(await screen.findByText('Preparando el PDF…')).toBeInTheDocument();
        const signal = download.mock.calls[0][1]?.signal;
        network.online = false;
        rerender(<ReportPreview {...props} />);
        expect(signal?.aborted).toBe(true);
        download.mockResolvedValue(new Blob(['%PDF']));
        network.online = true;
        rerender(<ReportPreview {...props} />);
        expect(await screen.findByText('Hojas del PDF: 4')).toBeInTheDocument();
        network.online = false;
        rerender(<ReportPreview {...props} />);
        expect(screen.getByText('Hojas del PDF: 4')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled();
    });

    it('explica el fallo y pide otra generación solo al reintentar', async () => {
        download.mockRejectedValueOnce(new Error('No se pudo cargar toda la evidencia del informe.'));
        render(<ReportPreview {...props} />);
        expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar toda la evidencia');
        expect(download.mock.calls[0][1]).toMatchObject({ retry: false });
        download.mockResolvedValue(new Blob(['%PDF']));
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        await waitFor(() => expect(screen.getByText('Hojas del PDF: 4')).toBeInTheDocument());
        expect(download.mock.calls[1][1]).toMatchObject({ retry: true });
    });
});

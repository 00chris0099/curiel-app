import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReportPreview } from '../components/inspections/ReportPreview';
import inspectionService from '../services/inspection.service';
import { ReportVersionChangedError } from '../services/reportExport';

vi.mock('../services/inspection.service', () => ({
    default: { previewReport: vi.fn(), downloadReport: vi.fn(), downloadReportDocx: vi.fn() },
}));
vi.mock('../api/axios', () => ({
    default: { get: vi.fn() },
    getApiErrorMessage: (error: Error) => error.message,
}));

describe('vista previa de informes', () => {
    it('muestra HTML sin solicitar la descarga y pasa la misma versión a Word', async () => {
        Object.defineProperties(HTMLDialogElement.prototype, {
            showModal: { configurable: true, value() { this.setAttribute('open', ''); } },
            close: { configurable: true, value() { this.removeAttribute('open'); } },
        });
        const version = 'a'.repeat(64);
        vi.mocked(inspectionService.previewReport).mockResolvedValue({ html: '<p>Informe ficticio</p>', version });
        vi.mocked(inspectionService.downloadReportDocx).mockRejectedValue(new ReportVersionChangedError());
        render(<ReportPreview isOpen inspectionId="test" projectName="Edificio Los Cedros" onClose={vi.fn()} />);
        const iframe = await screen.findByTitle('Vista previa del informe de inspección');
        expect(iframe).toHaveAttribute('sandbox', '');
        expect(iframe).toHaveAttribute('srcdoc', '<p>Informe ficticio</p>');
        expect(inspectionService.downloadReport).not.toHaveBeenCalled();
        expect(inspectionService.downloadReportDocx).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Descargar Word' }));
        await waitFor(() => expect(inspectionService.downloadReportDocx).toHaveBeenCalledWith('test', expect.objectContaining({ version })));
        expect(await screen.findByText('El informe cambió. Carga la versión actual y revísala antes de descargar.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Descargar Word' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeDisabled();
        vi.mocked(inspectionService.previewReport).mockResolvedValue({ html: '<p>Versión actualizada</p>', version: 'b'.repeat(64) });
        fireEvent.click(screen.getByRole('button', { name: 'Cargar versión actual' }));
        expect(await screen.findByTitle('Vista previa del informe de inspección')).toHaveAttribute('srcdoc', '<p>Versión actualizada</p>');
        expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled();
    });
});

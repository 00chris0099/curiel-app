import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { InspectionConclusionReview } from '../components/inspections/InspectionConclusionReview';
import inspectionService from '../services/inspection.service';
import type { InspectionConclusionDraft } from '../types';

vi.mock('../services/inspection.service', () => ({ default: {
    getConclusionDraft: vi.fn(), prepareConclusionDraft: vi.fn(), saveReviewedConclusion: vi.fn(),
} }));
vi.mock('../api/axios', () => ({ getApiErrorMessage: (error: Error) => error.message }));

const fixture: InspectionConclusionDraft = {
    revision: 'a'.repeat(64), status: 'ready', source: 'local', reviewed: false, canPrepare: false,
    currentConclusion: 'Texto ya guardado', suggestedConclusion: 'El desagüe requiere revisión.',
    highlights: [{ category: 'Instalaciones sanitarias', priority: 'A corregir', fact: 'El drenaje no opera.', action: '' }],
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(inspectionService.getConclusionDraft).mockResolvedValue(fixture);
});

it('solo incorpora la propuesta cuando el revisor confirma, y actualiza el informe', async () => {
    const onSaved = vi.fn();
    vi.mocked(inspectionService.saveReviewedConclusion).mockResolvedValue({ ...fixture,
        reviewed: true, currentConclusion: fixture.suggestedConclusion });
    render(<InspectionConclusionReview inspectionId="qa" online canReview onSaved={onSaved} />);
    const input = await screen.findByRole('textbox', { name: 'Conclusión general' });
    expect(input).toHaveValue(fixture.currentConclusion);
    fireEvent.click(screen.getByRole('button', { name: 'Usar resumen propuesto' }));
    expect(input).toHaveValue(fixture.suggestedConclusion);
    expect(inspectionService.saveReviewedConclusion).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar revisión' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(inspectionService.saveReviewedConclusion).toHaveBeenCalledWith('qa', fixture.revision, fixture.suggestedConclusion, expect.any(AbortSignal));
});

it('un usuario que no revisa puede leer sin aplicar ni solicitar trabajo', async () => {
    render(<InspectionConclusionReview inspectionId="qa" online canReview={false} onSaved={vi.fn()} />);
    expect(await screen.findByText(fixture.currentConclusion)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar revisión' })).not.toBeInTheDocument();
    expect(inspectionService.prepareConclusionDraft).not.toHaveBeenCalled();
});

it('sin conexión no consulta al proveedor ni al backend y deja la revisión para cuando vuelva la señal', () => {
    render(<InspectionConclusionReview inspectionId="qa" online={false} canReview onSaved={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Conéctate');
    expect(inspectionService.getConclusionDraft).not.toHaveBeenCalled();
});

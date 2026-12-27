import { useState } from 'react';
import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ModuleObservaciones } from '../pages/execution/ModuleObservaciones';
import { ModuleSheet } from '../pages/execution/ModuleSheet';
import { saveObservationCapture, type ObservationCaptureDraft } from '../services/observationCapture.service';
import type { InspectionArea } from '../types';

vi.mock('../hooks/useFieldDraft', () => ({
    useFieldDraft: () => {
        type Draft = ObservationCaptureDraft;
        const [value, setValue] = useState<Draft | null>(null);
        return {
            value, ready: true, status: 'saved',
            setValue: (next: React.SetStateAction<Draft | null>) => { setValue(next); return Promise.resolve(true); },
            replaceIfCurrent: (current: Draft | null, next: Draft | null) => {
                setValue(previous => previous === current ? next : previous);
                return Promise.resolve(true);
            },
            adoptCommitted: (current: Draft, next: Draft) => setValue(previous => previous === current ? next : previous),
            flush: () => Promise.resolve(true),
            retry: () => Promise.resolve(true),
            clearIfCurrent: () => Promise.resolve(true),
        };
    },
}));

vi.mock('../hooks/useCapturePreview', () => ({
    useCapturePreview: () => ({ url: undefined, loading: false }),
}));

vi.mock('../services/observationCapture.service', async importOriginal => ({
    ...await importOriginal<typeof import('../services/observationCapture.service')>(),
    saveObservationCapture: vi.fn(),
}));

function renderCapture() {
    return render(
        <ModuleSheet isOpen title="Observaciones" icon="rooms" onClose={vi.fn()}>
            <ModuleObservaciones accountId="inspector" inspectionId="visita"
                areas={[{ id: 'cocina', name: 'Cocina' }, { id: 'sala', name: 'Sala' }] as InspectionArea[]}
                observations={[]} photos={[]} canEdit online={false}
                onSaved={vi.fn()} onDeleteObservation={vi.fn()} onDeletePhoto={vi.fn()} onSetMainPhoto={vi.fn()} />
        </ModuleSheet>,
    );
}

it('abre la cámara nativa y conserva el área y la observación al confirmar', async () => {
    vi.mocked(saveObservationCapture).mockResolvedValueOnce({ areaId: 'cocina', description: '', file: null });
    const { container } = renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    expect(container.querySelectorAll('input[type=file]')).toHaveLength(2);
    const capture = screen.getByLabelText('Cámara del teléfono');
    expect(capture).toHaveAttribute('capture', 'environment');
    const file = new File(['foto'], 'evidencia.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Descripción' }), { target: { value: 'Junta por sellar' } });
    fireEvent.click(screen.getByRole('radio', { name: /Media/ }));
    fireEvent.click(capture);
    expect(container.querySelector('video')).toBeNull();
    fireEvent.change(capture, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Girar' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: /Ver foto|Guardar original/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Principal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Girar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grabar' }));
    expect(await screen.findByText('Foto guardada en esta área.')).toBeInTheDocument();
    expect(saveObservationCapture).toHaveBeenCalledWith('inspector', 'visita', 'cocina', expect.objectContaining({
        description: 'Junta por sellar', file, priority: 'media', isMain: true, turns: 1,
    }));
    expect(screen.getByRole('heading', { name: 'Cocina' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sala/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nueva observación' })).toBeEnabled();
});

it('usa un solo encabezado, vuelve paso a paso y ofrece prioridades hasta Grave', () => {
    renderCapture();
    const heading = () => screen.getAllByRole('heading', { level: 2 }).map(item => item.textContent);
    expect(heading()).toEqual(['Observaciones']);
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    expect(heading()).toEqual(['Cocina']);
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    expect(heading()).toEqual(['Nueva observación']);
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.getAllByRole('radio').map(item => item.closest('label')?.textContent)).toEqual(['Informativa', 'Baja', 'Media', 'Grave']);
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(heading()).toEqual(['Cocina']);
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(heading()).toEqual(['Observaciones']);
    expect(screen.getByRole('button', { name: 'Cerrar sección' })).toBeInTheDocument();
});

it('conserva la descripción y la foto cuando falla el guardado', async () => {
    vi.mocked(saveObservationCapture).mockRejectedValueOnce(new Error('No se pudo grabar'));
    const { container } = renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    fireEvent.change(container.querySelector('input[capture]')!, { target: { files: [new File(['foto'], 'evidencia.jpg')] } });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Descripción' })).toBeEnabled());
    const caption = screen.getByRole('textbox', { name: 'Descripción' });
    fireEvent.change(caption, { target: { value: 'Junta por sellar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grabar' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Grabar' })).toBeEnabled());
    expect(caption).toHaveValue('Junta por sellar');
    expect(screen.queryByText('Foto guardada en esta área.')).not.toBeInTheDocument();
});

it('añade una descripción frecuente sin pisar el texto del inspector', async () => {
    renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    const caption = screen.getByRole('textbox', { name: 'Descripción' });
    fireEvent.change(caption, { target: { value: 'Cerca de la ventana.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Elegir de una lista' }));
    fireEvent.click(await screen.findByRole('button', { name: /juntas abiertas/ }));
    expect(caption).toHaveValue('Cerca de la ventana.\nSe observan juntas abiertas. Revisar el sellado.');
});

it('impide escribir o pegar más del límite sin recortar lo que ya está escrito', async () => {
    renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    const description = screen.getByRole('textbox', { name: 'Descripción' });
    const save = screen.getByRole('button', { name: 'Grabar' });
    const valid = 'á'.repeat(499) + '📷';
    const oversized = valid + 'Z';
    fireEvent.change(description, { target: { value: valid } });
    fireEvent.change(description, { target: { value: oversized } });
    expect(description).toHaveValue(valid);
    expect(screen.getByText('500/500 caracteres')).toBeInTheDocument();
    expect(save).toBeEnabled();
    const recommendation = screen.getByLabelText('Recomendación del hallazgo');
    fireEvent.change(recommendation, { target: { value: 'x'.repeat(350) } });
    fireEvent.change(recommendation, { target: { value: 'x'.repeat(352) } });
    expect(recommendation).toHaveValue('x'.repeat(350));
    expect(save).toBeEnabled();
});

it('edita el catálogo sin señal y recupera el texto al volver a abrirlo', async () => {
    renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    const catalogButton = screen.getByRole('button', { name: 'Elegir de una lista' });
    fireEvent.click(catalogButton);
    fireEvent.click(await screen.findByRole('button', { name: 'Editar catálogo' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Texto frecuente 1' }), { target: { value: 'Texto guardado en este equipo.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar catálogo' }));
    await screen.findByRole('button', { name: 'Texto guardado en este equipo.' });
    fireEvent.click(catalogButton);
    fireEvent.click(catalogButton);
    fireEvent.click(await screen.findByRole('button', { name: 'Texto guardado en este equipo.' }));
    expect(screen.getByRole('textbox', { name: 'Descripción' })).toHaveValue('Texto guardado en este equipo.');
});

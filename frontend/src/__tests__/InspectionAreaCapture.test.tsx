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
                observations={[]} photos={[]} canEdit online={false} pendingCount={0} syncing={false}
                onSync={vi.fn()} onSaved={vi.fn()} onDeleteObservation={vi.fn()} onDeletePhoto={vi.fn()} onSetMainPhoto={vi.fn()} />
        </ModuleSheet>,
    );
}

it('monta una sola cámara y conserva el área al adjuntar una foto', async () => {
    vi.mocked(saveObservationCapture).mockResolvedValueOnce({ areaId: 'cocina', description: '', file: null });
    const { container } = renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    expect(container.querySelectorAll('input[type=file]')).toHaveLength(2);
    const capture = container.querySelector('input[capture]')!;
    const file = new File(['foto'], 'evidencia.jpg', { type: 'image/jpeg' });
    fireEvent.change(capture, { target: { files: [file] } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Descripción' }), { target: { value: 'Junta por sellar' } });
    fireEvent.click(screen.getByRole('radio', { name: /Media/ }));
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

it('conserva la descripción y la foto cuando falla el guardado', async () => {
    vi.mocked(saveObservationCapture).mockRejectedValueOnce(new Error('No se pudo grabar'));
    const { container } = renderCapture();
    fireEvent.click(screen.getByRole('button', { name: /Cocina/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva observación' }));
    fireEvent.change(container.querySelector('input[capture]')!, { target: { files: [new File(['foto'], 'evidencia.jpg')] } });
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

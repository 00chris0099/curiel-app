import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ModuleEdificio } from '../pages/execution/ModuleEdificio';
import { ModuleFotoPlano } from '../pages/execution/ModuleFotoPlano';
import { getFieldDraft, saveFieldDraft } from '../utils/offlineDb';

afterEach(() => {
    cleanup();
    sessionStorage.clear();
});

it('guarda la foto nativa del edificio sin prepararla hasta que el inspector pulse Guardar foto', async () => {
    const type = 'edificio';
    const Module = ModuleEdificio;
    const account = `reference-camera-${type}`;
    const onUploadPhoto = vi.fn(async () => {
        const saved = await getFieldDraft<{ caption: string }>(account, 'visita', 'inspection', `caption-${type}`);
        expect(saved?.caption).toBe('Detalle para la inspección');
        return false; // A photo that didn't attach must remain recoverable.
    });
    render(<Module accountId={account} inspectionId="visita" photos={[]} busyAction={null} canEdit
        getEntitySyncState={() => 'synced'} onUploadPhoto={onUploadPhoto} onDeletePhoto={vi.fn()} />);
    const description = screen.getByRole('textbox');
    await waitFor(() => expect(description).toBeEnabled());
    fireEvent.change(description, { target: { value: 'Detalle para la inspección' } });
    const camera = screen.getByLabelText('Cámara del teléfono');
    await waitFor(() => expect(camera).toBeEnabled());
    expect(camera).toHaveAttribute('capture', 'environment');
    fireEvent.click(camera);
    const file = new File(['origen'], 'captura.jpg', { type: 'image/jpeg' });
    fireEvent.change(camera, { target: { files: [file] } });
    expect(await screen.findByText('Foto sin adjuntar: captura.jpg')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Guardar foto' });
    await waitFor(() => expect(save).toBeEnabled());
    expect(onUploadPhoto).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(onUploadPhoto).toHaveBeenCalledOnce());
    expect(onUploadPhoto).toHaveBeenCalledExactlyOnceWith(type, 'Detalle para la inspección', file);
    await expect(onUploadPhoto.mock.results[0].value).resolves.toBe(false);
});

it('conserva la captura al corregir un pie de foto que supera 250 caracteres', async () => {
    const onUploadPhoto = vi.fn(async () => true);
    const pasted = 'a'.repeat(253);
    await saveFieldDraft('caption-limit-test', 'visita', 'inspection', 'caption-edificio', { caption: pasted });
    render(<ModuleEdificio accountId="caption-limit-test" inspectionId="visita" photos={[]} busyAction={null} canEdit
        getEntitySyncState={() => 'synced'} onUploadPhoto={onUploadPhoto} onDeletePhoto={vi.fn()} />);
    const caption = await screen.findByRole('textbox', { name: 'Pie de foto del edificio' });
    await waitFor(() => expect(caption).toBeEnabled());
    const take = screen.getByLabelText('Cámara del teléfono');
    await waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    const file = new File(['evidencia'], 'captura.jpg', { type: 'image/jpeg' });
    fireEvent.change(take, { target: { files: [file] } });
    const save = await screen.findByRole('button', { name: 'Guardar foto' });
    expect(caption).toHaveValue(pasted);
    expect(save).toBeDisabled();
    expect(onUploadPhoto).not.toHaveBeenCalled();
    fireEvent.change(caption, { target: { value: 'Fachada' } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(onUploadPhoto).toHaveBeenCalledExactlyOnceWith('edificio', 'Fachada', file));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Guardar foto' })).not.toBeInTheDocument());
});

it.each([
    ['edificio', ModuleEdificio, 'Cámara del teléfono'], ['plano', ModuleFotoPlano, 'Subir imagen'],
] as const)('admite una sola foto de %s y pide quitarla para cambiarla', async (type, Module, upload) => {
    const photo = { id: 'actual', type, url: 'https://example.com/foto.jpg' } as Parameters<typeof ModuleEdificio>[0]['photos'][number];
    const props = { accountId: `una-${type}`, inspectionId: 'visita', busyAction: null, canEdit: true,
        getEntitySyncState: () => 'synced' as const, onUploadPhoto: vi.fn(), onDeletePhoto: vi.fn() };
    const { rerender } = render(<Module {...props} photos={[photo]} />);
    expect(await screen.findByText(/una sola (foto|imagen)/)).toBeInTheDocument();
    expect(screen.queryByText(upload)).not.toBeInTheDocument();
    rerender(<Module {...props} photos={[]} />);
    expect(await screen.findByText(upload)).toBeInTheDocument();
});

it('en el plano solo se sube la imagen, sin cámara ni descripción, y se conserva si falla', async () => {
    const onUploadPhoto = vi.fn(async () => false);
    const { container } = render(<ModuleFotoPlano accountId="solo-imagen" inspectionId="visita" photos={[]} busyAction={null} canEdit
        getEntitySyncState={() => 'synced'} onUploadPhoto={onUploadPhoto} onDeletePhoto={vi.fn()} />);
    const upload = screen.getByRole('button', { name: 'Subir imagen' });
    await waitFor(() => expect(upload).toBeEnabled());
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Cámara del teléfono')).not.toBeInTheDocument();
    fireEvent.click(upload);
    const file = new File(['plano'], 'plano.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
    await waitFor(() => expect(onUploadPhoto).toHaveBeenCalledExactlyOnceWith('plano', '', file));
    expect(await screen.findByText('Imagen sin adjuntar: plano.png')).toBeInTheDocument();
});

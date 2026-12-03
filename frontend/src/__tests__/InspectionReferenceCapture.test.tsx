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

it.each([
    ['edificio', ModuleEdificio], ['plano', ModuleFotoPlano],
] as const)('guarda la foto nativa de %s sin prepararla hasta que el inspector pulse Guardar foto', async (type, Module) => {
    const account = `reference-camera-${type}`;
    const onUploadPhoto = vi.fn(async () => {
        const saved = await getFieldDraft<{ caption: string }>(account, 'visita', 'inspection', `caption-${type}`);
        expect(saved?.caption).toBe('Detalle para la inspección');
        return false; // A photo that didn't attach must remain recoverable.
    });
    const { container } = render(<Module accountId={account} inspectionId="visita" photos={[]} busyAction={null} canEdit
        getEntitySyncState={() => 'synced'} onUploadPhoto={onUploadPhoto} onDeletePhoto={vi.fn()} />);
    const description = screen.getByRole('textbox');
    await waitFor(() => expect(description).toBeEnabled());
    fireEvent.change(description, { target: { value: 'Detalle para la inspección' } });
    const camera = screen.getByRole('button', { name: 'Tomar foto' });
    await waitFor(() => expect(camera).toBeEnabled());
    const nativeInput = container.querySelector<HTMLInputElement>('input[capture="environment"]')!;
    const click = vi.spyOn(nativeInput, 'click');
    fireEvent.click(camera);
    expect(click).toHaveBeenCalledOnce();
    const file = new File(['origen'], 'captura.jpg', { type: 'image/jpeg' });
    fireEvent.change(nativeInput, { target: { files: [file] } });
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
    const { container } = render(<ModuleEdificio accountId="caption-limit-test" inspectionId="visita" photos={[]} busyAction={null} canEdit
        getEntitySyncState={() => 'synced'} onUploadPhoto={onUploadPhoto} onDeletePhoto={vi.fn()} />);
    const caption = await screen.findByRole('textbox', { name: 'Pie de foto del edificio' });
    await waitFor(() => expect(caption).toBeEnabled());
    const take = screen.getByRole('button', { name: 'Tomar foto' });
    await waitFor(() => expect(take).toBeEnabled());
    fireEvent.click(take);
    const file = new File(['evidencia'], 'captura.jpg', { type: 'image/jpeg' });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[capture]')!, { target: { files: [file] } });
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

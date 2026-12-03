import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCapturePreview } from '../hooks/useCapturePreview';
import { createCaptureThumbnail } from '../utils/inspectionPhotoInput';

vi.mock('../utils/inspectionPhotoInput', () => ({ createCaptureThumbnail: vi.fn() }));

const makeUrl = vi.fn(() => 'blob:miniatura');
const releaseUrl = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: makeUrl, revokeObjectURL: releaseUrl }));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('muestra la miniatura automáticamente solo después del guardado local y limpia el recurso al cerrar', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const file = new File(['evidencia'], 'evidencia.jpg', { type: 'image/jpeg' });
    const blob = new Blob(['miniatura'], { type: 'image/jpeg' });
    vi.mocked(createCaptureThumbnail).mockResolvedValue(blob);
    const { result, rerender, unmount } = renderHook(({ saved }) => useCapturePreview(file, saved), { initialProps: { saved: false } });
    expect(result.current.loading).toBe(true);
    expect(createCaptureThumbnail).not.toHaveBeenCalled();

    rerender({ saved: true });
    await waitFor(() => expect(result.current.url).toBe('blob:miniatura'));
    expect(makeUrl).toHaveBeenCalledExactlyOnceWith(blob);
    expect(createCaptureThumbnail).toHaveBeenCalledExactlyOnceWith(file);
    // Editing another field on the same photo keeps the preview while its draft is updated.
    rerender({ saved: false });
    expect(result.current.url).toBe('blob:miniatura');
    expect(createCaptureThumbnail).toHaveBeenCalledTimes(1);
    unmount();
    expect(releaseUrl).toHaveBeenCalledExactlyOnceWith('blob:miniatura');
});

it('no decodifica mientras la cámara mantiene oculta la página', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const file = new File(['evidencia'], 'evidencia.jpg');
    vi.mocked(createCaptureThumbnail).mockResolvedValue(undefined);
    const { result } = renderHook(() => useCapturePreview(file));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(createCaptureThumbnail).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(true);

    visibility.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(createCaptureThumbnail).toHaveBeenCalledExactlyOnceWith(file);
    expect(result.current.url).toBeUndefined();
    expect(makeUrl).not.toHaveBeenCalled();
});

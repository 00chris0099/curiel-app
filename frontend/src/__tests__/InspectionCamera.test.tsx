import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectionCamera } from '../components/InspectionCamera';
import { useCapturePreview } from '../hooks/useCapturePreview';
import { captureVideoPhoto, createCaptureThumbnail } from '../utils/inspectionPhotoInput';

vi.mock('../utils/inspectionPhotoInput', () => ({ captureVideoPhoto: vi.fn(), createCaptureThumbnail: vi.fn() }));

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const simulateCamera = (getUserMedia: () => Promise<MediaStream>) => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
};

afterEach(() => {
    cleanup();
    if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('cámara de inspección', () => {
    it('guarda el archivo local antes de cerrar y evita dos capturas al confirmar', async () => {
        const track = { stop: vi.fn(), addEventListener: vi.fn() };
        const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
        const open = vi.fn(async () => stream);
        simulateCamera(open);
        const file = new File(['foto'], 'captura.jpg', { type: 'image/jpeg' });
        vi.mocked(captureVideoPhoto).mockResolvedValue(file);
        let finish!: (saved: boolean) => void;
        const onPhoto = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
        const onClose = vi.fn();
        const view = render(<StrictMode><InspectionCamera onPhoto={onPhoto} onClose={onClose} onFallback={vi.fn()} /></StrictMode>);
        await waitFor(() => expect(view.container.querySelector('video')?.srcObject).toBe(stream));
        expect(open).toHaveBeenCalledOnce();
        expect(open).toHaveBeenCalledWith(expect.objectContaining({ audio: false, video: expect.objectContaining({ width: expect.objectContaining({ max: 1920 }) }) }));
        fireEvent.playing(view.container.querySelector('video')!);
        const confirm = screen.getByRole('button', { name: 'Confirmar foto' });
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        await waitFor(() => expect(onPhoto).toHaveBeenCalledWith(file));
        expect(onPhoto).toHaveBeenCalledOnce();
        expect(track.stop).toHaveBeenCalledOnce();
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => finish(true));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('deja disponible la cámara del teléfono si no hay permiso', async () => {
        simulateCamera(async () => { throw new DOMException('Denegado', 'NotAllowedError'); });
        const onFallback = vi.fn();
        render(<InspectionCamera onPhoto={vi.fn()} onClose={vi.fn()} onFallback={onFallback} />);
        expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo abrir la cámara');
        expect(screen.getByRole('button', { name: 'Confirmar foto' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Usar cámara del teléfono' }));
        expect(onFallback).toHaveBeenCalledOnce();
    });

    it('espera al guardado local antes de decodificar una miniatura', async () => {
        const file = new File(['foto'], 'original.jpg');
        vi.mocked(createCaptureThumbnail).mockResolvedValue(undefined);
        const { rerender, result } = renderHook(({ saved }) => useCapturePreview(file, saved), { initialProps: { saved: false } });
        expect(result.current.loading).toBe(true);
        expect(createCaptureThumbnail).not.toHaveBeenCalled();
        rerender({ saved: true });
        await waitFor(() => expect(result.current.loading).toBe(false));
        rerender({ saved: false });
        expect(createCaptureThumbnail).toHaveBeenCalledOnce();
    });
});

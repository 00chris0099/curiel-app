// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureVideoPhoto, createCaptureThumbnail, getPhotoRotation, prepareInspectionPhoto } from '../utils/inspectionPhotoInput';

afterEach(() => vi.unstubAllGlobals());

describe('giro de la evidencia fotográfica', () => {
    it('invierte las dimensiones en un giro impar sin recortar la foto', () => {
        expect(getPhotoRotation(600, 800, 1)).toEqual({ width: 800, height: 600, angle: Math.PI / 2 });
        expect(getPhotoRotation(600, 800, 2)).toEqual({ width: 600, height: 800, angle: Math.PI });
    });

    it('normaliza vueltas completas y giros en sentido contrario', () => {
        expect(getPhotoRotation(600, 800, 4)).toEqual({ width: 600, height: 800, angle: 0 });
        expect(getPhotoRotation(600, 800, -1)).toEqual(getPhotoRotation(600, 800, 3));
    });
});

describe('vista previa liviana de la captura', () => {
    it('pide una decodificación reducida y libera el bitmap después de copiarlo', async () => {
        const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'evidencia.jpg', { type: 'image/jpeg' });
        const bitmap = { width: 480, height: 960, close: vi.fn() };
        const decode = vi.fn(async () => bitmap);
        const blob = new Blob(['miniatura'], { type: 'image/jpeg' });
        const drawImage = vi.fn();
        const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (done: (value: Blob) => void) => done(blob) };
        vi.stubGlobal('createImageBitmap', decode);
        vi.stubGlobal('document', { createElement: () => canvas });
        expect(await createCaptureThumbnail(file)).toBe(blob);
        expect(decode).toHaveBeenCalledWith(file, { resizeWidth: 480, resizeQuality: 'low' });
        expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 320, 640);
        expect(bitmap.close).toHaveBeenCalledOnce();
    });

    it('no intenta decodificar un archivo no admitido como imagen', async () => {
        const decode = vi.fn();
        vi.stubGlobal('createImageBitmap', decode);
        await expect(createCaptureThumbnail(new File(['contenido falso'], 'evidencia.jpg'))).resolves.toBeUndefined();
        expect(decode).not.toHaveBeenCalled();
    });

    it('no decodifica automáticamente una foto de 48 megapíxeles', async () => {
        const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array<number>(16).fill(0)]);
        const header = new DataView(bytes.buffer);
        header.setUint32(16, 8000);
        header.setUint32(20, 6000);
        const decode = vi.fn();
        vi.stubGlobal('createImageBitmap', decode);
        const file = new File([bytes], 'original.png');
        await expect(createCaptureThumbnail(file)).resolves.toBeUndefined();
        await expect(prepareInspectionPhoto(file)).rejects.toThrow('demasiada resolución');
        expect(decode).not.toHaveBeenCalled();
    });
});

describe('captura directa de la cámara de inspección', () => {
    it('limita el cuadro antes de codificar y libera el canvas', async () => {
        const video = { videoWidth: 2160, videoHeight: 3840, readyState: 2 } as HTMLVideoElement;
        const drawImage = vi.fn();
        const blob = new Blob(['captura'], { type: 'image/jpeg' });
        const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (done: (value: Blob) => void) => done(blob) };
        vi.stubGlobal('document', { createElement: () => canvas });
        const result = await captureVideoPhoto(video);
        expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 900, 1600);
        expect(result.type).toBe('image/jpeg');
        expect(canvas.width).toBe(0);
        expect(canvas.height).toBe(0);
    });
});

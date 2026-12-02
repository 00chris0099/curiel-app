// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCaptureThumbnail, getPhotoRotation } from '../utils/inspectionPhotoInput';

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
});

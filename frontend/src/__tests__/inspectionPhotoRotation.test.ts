// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { coverVerticalFrame, createCaptureThumbnail, getPhotoRotation, paintPhotoMarks, prepareInspectionPhoto } from '../utils/inspectionPhotoInput';

afterEach(() => vi.unstubAllGlobals());

function png(width: number, height: number) {
    const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array<number>(16).fill(0)]);
    const header = new DataView(bytes.buffer);
    header.setUint32(16, width);
    header.setUint32(20, height);
    return new File([bytes], 'original.png', { type: 'image/png' });
}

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

describe('pincel sobre la foto', () => {
    it('dibuja cada trazo con su color, en proporción a la foto, y un toque deja un punto', () => {
        const drawn: unknown[] = [];
        const context = {
            beginPath: vi.fn(), arc: vi.fn(), stroke() { drawn.push([this.strokeStyle, this.lineWidth]); }, strokeStyle: '', lineWidth: 0,
            moveTo: (x: number, y: number) => drawn.push(['desde', x, y]), lineTo: (x: number, y: number) => drawn.push(['hasta', x, y]),
        };
        paintPhotoMarks(context as unknown as CanvasRenderingContext2D, 2000, 1000, [], [
            { color: '#e11d2e', points: [{ x: 0, y: 0.5 }, { x: 1, y: 1 }] },
            { color: '#facc15', points: [{ x: 0.5, y: 0.5 }] },
        ]);
        expect(drawn).toEqual([
            ['desde', -1000, 0], ['hasta', 1000, 500], ['#e11d2e', 14],
            ['desde', 0, 0], ['hasta', 0, 0], ['#facc15', 14],
        ]);
    });
});

describe('vista previa liviana de la captura', () => {
    it('pide una decodificación reducida y libera el bitmap después de copiarlo', async () => {
        const file = png(1500, 3000);
        const bitmap = { width: 480, height: 960, close: vi.fn() };
        const decode = vi.fn(async () => bitmap);
        const blob = new Blob(['miniatura'], { type: 'image/jpeg' });
        const drawImage = vi.fn();
        const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (done: (value: Blob) => void) => done(blob) };
        vi.stubGlobal('createImageBitmap', decode);
        vi.stubGlobal('document', { createElement: () => canvas });
        expect(await createCaptureThumbnail(file)).toBe(blob);
        expect(decode).toHaveBeenCalledWith(file, { resizeHeight: 640, resizeQuality: 'low' });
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
        const decode = vi.fn();
        vi.stubGlobal('createImageBitmap', decode);
        const file = png(8000, 6000);
        await expect(createCaptureThumbnail(file)).resolves.toBeUndefined();
        await expect(prepareInspectionPhoto(png(12000, 9000))).rejects.toThrow('demasiada resolución');
        expect(decode).not.toHaveBeenCalled();
    });

    it('al guardar reduce una foto de 50 megapíxeles sin rechazarla', async () => {
        const bitmap = { width: 2400, height: 1807, close: vi.fn() };
        const decode = vi.fn(async () => bitmap);
        const context = { fillRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), drawImage: vi.fn() };
        const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (done: (value: Blob) => void) => done(new Blob(['reducida'], { type: 'image/jpeg' })) };
        vi.stubGlobal('createImageBitmap', decode);
        vi.stubGlobal('document', { createElement: () => canvas });
        const file = png(8160, 6144);
        await expect(prepareInspectionPhoto(file)).resolves.toMatchObject({ type: 'image/jpeg' });
        expect(decode).toHaveBeenCalledExactlyOnceWith(file, { resizeWidth: 2400, resizeQuality: 'medium' });
    });

    it('crea automáticamente una miniatura de una captura de 12 MP', async () => {
        const bitmap = { width: 480, height: 640, close: vi.fn() };
        const decode = vi.fn(async () => bitmap);
        const blob = new Blob(['miniatura'], { type: 'image/jpeg' });
        const drawImage = vi.fn();
        const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (done: (value: Blob) => void) => done(blob) };
        vi.stubGlobal('createImageBitmap', decode);
        vi.stubGlobal('document', { createElement: () => canvas });
        const file = png(3000, 4000);
        await expect(createCaptureThumbnail(file)).resolves.toBe(blob);
        expect(decode).toHaveBeenCalledExactlyOnceWith(file, { resizeHeight: 640, resizeQuality: 'low' });
        expect(bitmap.close).toHaveBeenCalledOnce();
    });

    it('no intenta una vista previa cuando no puede saber cuánto ocupa la imagen al abrirse', async () => {
        const decode = vi.fn();
        vi.stubGlobal('createImageBitmap', decode);
        const heif = new File([new Uint8Array([0, 0, 0, 16]), 'ftypheic'], 'original.heic');
        await expect(createCaptureThumbnail(heif)).resolves.toBeUndefined();
        expect(decode).not.toHaveBeenCalled();
    });
});

it('la foto llena siempre el marco vertical, también al girarla', () => {
    expect(coverVerticalFrame(3 / 4, 0)).toEqual({ width: '100%', height: '100%' });
    for (const ratio of [3 / 4, 4 / 3, 9 / 16]) for (const turns of [0, 1, 2, 3]) {
        const size = coverVerticalFrame(ratio, turns);
        const width = parseFloat(size.width) * 3; const height = parseFloat(size.height) * 4;
        expect(width / height).toBeCloseTo(ratio);
        const [across, down] = turns % 2 ? [height, width] : [width, height];
        expect(across).toBeGreaterThanOrEqual(299.99);
        expect(down).toBeGreaterThanOrEqual(399.99);
    }
});

import { describe, expect, it } from 'vitest';
import { getPhotoRotation } from '../utils/inspectionPhotoInput';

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

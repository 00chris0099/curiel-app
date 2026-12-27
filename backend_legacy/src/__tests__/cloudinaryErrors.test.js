const cloudinary = require('cloudinary').v2;

describe('errores del almacenamiento de fotos', () => {
    const load = () => {
        jest.resetModules();
        Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'demo', CLOUDINARY_API_SECRET: 'demo' });
        jest.doMock('cloudinary', () => ({ v2: cloudinary }));
        return require('../utils/cloudinary').uploadToCloudinary;
    };
    afterEach(() => jest.restoreAllMocks());

    it.each([[401, 503], [420, 503], [500, 503], [undefined, 503], [400, 400]])(
        'un %s de la nube llega como %s y nunca cierra la sesión', async (httpCode, statusCode) => {
            jest.spyOn(cloudinary.uploader, 'upload').mockRejectedValue({ message: 'fallo', http_code: httpCode });
            await expect(load()('foto.jpg')).rejects.toMatchObject({ statusCode, code: 'CLOUDINARY_UPLOAD_ERROR' });
        });
});

const { persistInspectionPhoto } = require('../services/inspectionPhotoStorage');
const { prisma } = require('../lib/databases');
const { uploadToCloudinary, cloudinary } = require('../utils/cloudinary');

jest.mock('../lib/databases', () => ({
    prisma: { media: { photo: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() } } }
}));
jest.mock('../utils/cloudinary', () => ({ uploadToCloudinary: jest.fn(), cloudinary: { url: jest.fn() } }));

const photoData = { inspectionId: 'inspection-1', clientId: 'capture-one', type: 'area', areaId: 'area-1' };
const file = { buffer: Buffer.from('fake photograph for unit test') };

beforeEach(() => {
    prisma.media.photo.findUnique.mockReset().mockResolvedValue(null);
    prisma.media.photo.findFirst.mockReset().mockResolvedValue(null);
    prisma.media.photo.create.mockReset().mockImplementation(async ({ data }) => ({ id: 'the-photo', ...data }));
    uploadToCloudinary.mockReset();
    cloudinary.url.mockReset();
});

test('reutiliza el objeto confirmado por Cloudinary tras perder la escritura en PostgreSQL', async () => {
    const secureUrl = 'https://example.test/already-stored.webp';
    uploadToCloudinary.mockResolvedValueOnce({ secure_url: secureUrl }).mockResolvedValueOnce({ existing: true });
    cloudinary.url.mockReturnValue(secureUrl);
    prisma.media.photo.create.mockRejectedValueOnce(new Error('database unavailable'));

    await expect(persistInspectionPhoto(photoData, file)).rejects.toThrow('database unavailable');
    const photo = await persistInspectionPhoto(photoData, file);
    expect(photo.url).toBe(secureUrl);
    expect(uploadToCloudinary.mock.calls[0][1]).toEqual(uploadToCloudinary.mock.calls[1][1]);
    expect(uploadToCloudinary.mock.calls[0][1]).toEqual(expect.objectContaining({ overwrite: false, public_id: photo.publicId }));
    expect(cloudinary.url).toHaveBeenCalledWith(photo.publicId, expect.objectContaining({ format: 'webp' }));
});

test('reconoce una foto histórica en la base antes de subirla', async () => {
    const stored = { ...photoData, observationId: null, checklistItemId: null, uploadKey: 'capture-one', id: 'previous' };
    prisma.media.photo.findUnique.mockResolvedValue(stored);
    await expect(persistInspectionPhoto(photoData, file)).resolves.toBe(stored);
    expect(uploadToCloudinary).not.toHaveBeenCalled();
    await expect(persistInspectionPhoto({ ...photoData, areaId: 'wrong-area' }, file))
        .rejects.toMatchObject({ statusCode: 409 });
    expect(uploadToCloudinary).not.toHaveBeenCalled();
});

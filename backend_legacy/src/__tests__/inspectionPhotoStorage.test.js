const { persistInspectionPhoto } = require('../services/inspectionPhotoStorage');
const { prisma } = require('../lib/databases');
const { uploadToCloudinary, cloudinary } = require('../utils/cloudinary');
const { originalPath } = require('../services/inspectionPhotoOriginal');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const config = require('../config');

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

test('conserva los bytes originales y confirma un reintento sin crear una segunda foto', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'curiel-test-original-'));
    const previous = config.pdf.storagePath;
    config.pdf.storagePath = directory;
    const inspectionId = '8b0ad797-c37a-456d-a375-e709c5e4b4a8';
    const data = { ...photoData, inspectionId, observationId: null, checklistItemId: null };
    const original = { buffer: Buffer.from('ffd8ffe000104a464946000001', 'hex') };
    let stored;
    try {
        uploadToCloudinary.mockResolvedValue({ secure_url: 'https://example.test/marcada.webp' });
        stored = await persistInspectionPhoto(data, file, undefined, original);
        expect(await fs.readFile(originalPath(inspectionId, stored.originalDigest, stored.originalFormat))).toEqual(original.buffer);
        expect(stored.url).toBe('https://example.test/marcada.webp');
        prisma.media.photo.findUnique.mockResolvedValue(stored);
        const archived = originalPath(inspectionId, stored.originalDigest, stored.originalFormat);
        await fs.unlink(archived);
        expect(await persistInspectionPhoto(data, file, undefined, original)).toEqual(stored);
        expect(await fs.readFile(archived)).toEqual(original.buffer);
        await fs.writeFile(archived, Buffer.from([0]));
        await expect(persistInspectionPhoto(data, file, undefined, original)).rejects.toMatchObject({ code: 'PHOTO_ORIGINAL_STORAGE_CONFLICT' });
        const other = { buffer: Buffer.concat([original.buffer, Buffer.from([0x90])]) };
        await expect(persistInspectionPhoto(data, file, undefined, other))
            .rejects.toMatchObject({ code: 'PHOTO_UPLOAD_CONFLICT' });
        expect(uploadToCloudinary).toHaveBeenCalledTimes(1);
        expect(prisma.media.photo.create).toHaveBeenCalledTimes(1);
    } finally {
        if (stored?.originalDigest) await fs.unlink(originalPath(inspectionId, stored.originalDigest, stored.originalFormat)).catch(() => {});
        await fs.rmdir(path.join(directory, 'photo-originals', inspectionId)).catch(() => {});
        await fs.rmdir(path.join(directory, 'photo-originals')).catch(() => {});
        await fs.rmdir(directory);
        config.pdf.storagePath = previous;
    }
});

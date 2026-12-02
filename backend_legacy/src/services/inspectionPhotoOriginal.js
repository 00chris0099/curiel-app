const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const config = require('../config');
const { AppError } = require('../middlewares/errorHandler');

const formats = new Set(['jpg', 'png', 'webp', 'heif']);

function readOriginal(file) {
    const buffer = file?.buffer;
    if (!buffer) return null;
    const bytes = (start, end) => buffer.toString('ascii', start, end);
    let format;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) format = 'jpg';
    else if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) format = 'png';
    else if (bytes(0, 4) === 'RIFF' && bytes(8, 12) === 'WEBP') format = 'webp';
    else if (bytes(4, 8) === 'ftyp' && /^(hei[cfmx]|mif1|msf1)$/.test(bytes(8, 12))) format = 'heif';
    if (!format) throw new AppError('El original no es una imagen admitida', 400, 'PHOTO_ORIGINAL_FORMAT');
    return { digest: createHash('sha256').update(buffer).digest('hex'), format, buffer };
}

function originalPath(inspectionId, digest, format) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(inspectionId)
        || !/^[0-9a-f]{64}$/.test(digest) || !formats.has(format)) {
        throw new AppError('No se encontró el original de esta foto', 404, 'PHOTO_ORIGINAL_NOT_FOUND');
    }
    return path.resolve(config.pdf.storagePath, 'photo-originals', inspectionId, `${digest}.${format}`);
}

async function storeOriginal(inspectionId, original) {
    const target = originalPath(inspectionId, original.digest, original.format);
    const existing = await fs.stat(target).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
    });
    if (existing) {
        if (!existing.isFile() || existing.size !== original.buffer.length) {
            throw new AppError('El original archivado no se pudo comprobar. Conserva tu copia y contacta al administrador.', 409, 'PHOTO_ORIGINAL_STORAGE_CONFLICT');
        }
        return;
    }
    const temp = `${target}.${randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    try {
        await fs.writeFile(temp, original.buffer, { flag: 'wx', mode: 0o600 });
        try { await fs.link(temp, target); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
    } finally {
        await fs.unlink(temp).catch(() => {});
    }
}

module.exports = { readOriginal, originalPath, storeOriginal };

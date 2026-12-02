const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const config = require('../config');
const logger = require('../utils/logger');

const FILE_NAME = /^[\da-f-]{36}-[\da-f]{64}\.(?:pdf|docx)$/i;
const TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_BYTES = 768 * 1024 * 1024;
let cleanup;

function location(id, version, format, archived) {
    const filename = `${id}-${version}.${format}`;
    if (!FILE_NAME.test(filename)) throw new Error('Identificador de informe inválido');
    const folder = archived === 'reissues' ? ['reissues'] : archived ? ['final'] : [];
    return path.resolve(config.pdf.storagePath, ...folder, filename);
}

async function find(id, version, format, archived = false) {
    const file = location(id, version, format, archived);
    try {
        const stat = await fs.stat(file);
        if (stat.isFile() && stat.size > 0 && (archived || Date.now() - stat.mtimeMs < TTL)) return file;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    return null;
}

async function prune(directory) {
    const names = await fs.readdir(directory);
    const files = (await Promise.all(names.filter((name) => FILE_NAME.test(name)).map(async (name) => {
        const file = path.join(directory, name);
        const stat = await fs.stat(file).catch(() => null);
        return stat?.isFile() ? { file, age: stat.mtimeMs, bytes: stat.size } : null;
    }))).filter(Boolean).sort((a, b) => b.age - a.age);
    let bytes = 0;
    for (const item of files) {
        bytes += item.bytes;
        if (Date.now() - item.age >= TTL || bytes > MAX_CACHE_BYTES) {
            await fs.unlink(item.file).catch((error) => {
                if (error.code !== 'ENOENT') logger.warn('No se pudo limpiar un informe en caché', { error: error.code });
            });
        }
    }
}

async function publish(file, archived, prepare) {
    const directory = path.dirname(file);
    const temp = `${file}.${randomUUID()}.tmp`;
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    try {
        await prepare(temp);
        if (archived) {
            // Atomic publication without replacing an approved file or a separate reissue, even
            // when more than one API instance is using the same private volume.
            try { await fs.link(temp, file); }
            catch (error) { if (error.code !== 'EEXIST') throw error; }
        } else {
            await fs.rename(temp, file);
        }
    } finally {
        await fs.unlink(temp).catch(() => {});
    }
    if (!archived && !cleanup) {
        cleanup = prune(directory).catch((error) => {
            logger.warn('No se pudo limpiar la caché de informes', { error: error.code });
        }).finally(() => { cleanup = null; });
    }
    return file;
}

function save(id, version, format, buffer, archived = false) {
    return publish(location(id, version, format, archived), archived, temp => fs.writeFile(temp, buffer, { mode: 0o600 }));
}

async function archiveFromCache(id, version, format) {
    const source = await find(id, version, format);
    if (!source) return null;
    try {
        return await publish(location(id, version, format, true), true, async temp => {
            await fs.copyFile(source, temp);
            await fs.chmod(temp, 0o600);
        });
    } catch (error) {
        // The draft may have been pruned during the copy; render the final snapshot.
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

module.exports = { find, save, archiveFromCache };

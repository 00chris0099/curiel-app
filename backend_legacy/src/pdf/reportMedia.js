const { isIP } = require('net');
const config = require('../config');
const { AppError } = require('../middlewares/errorHandler');

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_EXPORT_MEDIA_BYTES = 80 * 1024 * 1024;
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|webp|gif);base64,([\w+/=]+)$/i;
const RASTER_MIME = /^image\/(?:png|jpe?g|webp|gif|avif)(?:;|$)/i;

function trustedImageUrl(value) {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.port || url.username || url.password
            || !url.hostname.includes('.') || isIP(url.hostname) || url.hostname.endsWith('.localhost')) return null;
        if (value === config.pdf.companyLogo) return url;
        if (url.hostname === 'res.cloudinary.com') {
            const [, account, resource, delivery] = url.pathname.split('/');
            return account && resource === 'image' && delivery === 'upload'
                && (!config.cloudinary.cloudName || account === config.cloudinary.cloudName) ? url : null;
        }
        const hosts = (process.env.REPORT_IMAGE_HOSTS || '').split(',').map((host) => host.trim().toLowerCase());
        return hosts.includes(url.hostname) ? url : null;
    } catch {
        return null;
    }
}

function previewImageUrl(value, width) {
    if (typeof value === 'string' && value.length < MAX_IMAGE_BYTES * 1.4 && DATA_IMAGE.test(value)) return value;
    const url = trustedImageUrl(value);
    if (!url) return '';
    if (url.hostname === 'res.cloudinary.com' && !url.search
        && /^\/[^/]+\/image\/upload\/v\d+\//.test(url.pathname)) {
        url.pathname = url.pathname.replace('/upload/', `/upload/c_limit,w_${width},f_auto,q_auto/`);
    }
    return url.href;
}

async function readBounded(response, maxBytes) {
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel().catch(() => {});
        throw new Error('Recurso no disponible o demasiado grande');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) throw new Error('El archivo supera el límite de tamaño');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}

async function loadImage(source, signal) {
    const sharp = require('sharp');
    let data;
    const inline = typeof source === 'string' && source.length < MAX_IMAGE_BYTES * 1.4 && source.match(DATA_IMAGE);
    if (inline) {
        data = Buffer.from(inline[1], 'base64');
    } else {
        const url = previewImageUrl(source, 1600);
        if (!url) throw new Error('Origen de imagen no autorizado');
        const response = await fetch(url, {
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
        });
        if (!RASTER_MIME.test(response.headers.get('content-type') || '')) {
            await response.body?.cancel().catch(() => {});
            throw new Error('Formato de imagen no admitido');
        }
        data = await readBounded(response, MAX_IMAGE_BYTES);
    }
    const image = sharp(data, { limitInputPixels: 30_000_000 });
    const meta = await image.metadata();
    if (!['jpeg', 'png', 'webp', 'gif', 'heif'].includes(meta.format)) throw new Error('Imagen no admitida');
    image.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    const type = meta.hasAlpha ? 'png' : 'jpg';
    const { data: resized, info } = await (type === 'png' ? image.png() : image.jpeg({ quality: 84 }))
        .timeout({ seconds: 10 }).toBuffer({ resolveWithObject: true });
    return { data: resized, type, width: info.width, height: info.height };
}

async function loadReportMedia(report, model) {
    const labels = new Map();
    const add = (url, label) => { if (url && !labels.has(url)) labels.set(url, label); };
    add(model.buildingPhoto?.url, 'foto del edificio');
    add(model.planPhoto?.url, 'plano del inmueble');
    for (const section of model.sections) {
        add(section.mainPhoto?.url, `foto principal de ${section.title}`);
        section.areaPhotos.forEach((photo) => add(photo.url, `foto de ${section.title}`));
        section.observations.forEach((obs) => obs.photos.forEach((photo) => add(photo.url, `foto de la observación ${obs.sequence}`)));
    }
    add(report.inspectorSignature?.signatureUrl, 'firma del inspector');
    add(report.adminSignature?.url, 'firma del administrador');
    const optionalLogo = model.isDepaInspect && !labels.has(model.logoSrc) ? model.logoSrc : '';
    if (!optionalLogo) add(model.logoSrc, 'logo');
    const entries = [...labels];
    const result = new Map();
    const failures = [];
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]);
    let bytes = 0;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(entries.length, 6) }, async () => {
        while (next < entries.length && !signal.aborted) {
            const [url, label] = entries[next++];
            try {
                const asset = await loadImage(url, signal);
                bytes += asset.data.length;
                if (bytes > MAX_EXPORT_MEDIA_BYTES) {
                    controller.abort();
                    return;
                }
                result.set(url, asset);
            } catch {
                failures.push(label);
            }
        }
    }));
    if (bytes > MAX_EXPORT_MEDIA_BYTES) {
        throw new AppError('Las imágenes del informe superan el tamaño permitido. Reduce el peso de la evidencia.', 422, 'REPORT_MEDIA_TOO_LARGE');
    }
    if (failures.length || signal.aborted) {
        const detail = failures.length ? ` (${[...new Set(failures)].slice(0, 3).join(', ')})` : '';
        throw new AppError(`No se pudo cargar toda la evidencia del informe${detail}. Comprueba las imágenes y vuelve a intentar.`, 502, 'REPORT_MEDIA_UNAVAILABLE');
    }
    if (optionalLogo) {
        const asset = await loadImage(optionalLogo, signal).catch(() => null);
        if (asset && bytes + asset.data.length <= MAX_EXPORT_MEDIA_BYTES) result.set(optionalLogo, asset);
    }
    return result;
}

module.exports = { previewImageUrl, loadReportMedia };

const { createHash } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { setTimeout: pause } = require('node:timers/promises');

const apiPath = '/api/v1';
const publicPath = apiPath + '/public/final-report';
const hashPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const jwtPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const mimeTypes = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const usage = [
    'npm run verify:report-deployed -- antes API_HTTPS WEB_HTTPS ID_INSPECCION',
    'npm run verify:report-deployed -- aprobado API_HTTPS WEB_HTTPS ID_INSPECCION VERSION_ANTES [HUELLA_PDF]',
    'Solo para preproducción y visitas ficticias. La sesión y el enlace se leen en privado.',
].join('\n');

class CheckError extends Error {}

function check(condition, message) {
    if (!condition) throw new CheckError(message);
}

function parseHttps(value, message) {
    let url;
    try { url = new URL(value); } catch { throw new CheckError(message); }
    check(url.protocol === 'https:' && !url.username && !url.password && !url.hash, message);
    return url;
}

function parseArgs([phase, api, web, id, previousVersion, expectedPdf, ...extra]) {
    check(!extra.length && (phase === 'antes' && previousVersion === undefined || phase === 'aprobado' && hashPattern.test(previousVersion || '')),
        'Indica la fase y, después de la aprobación, la versión de la primera prueba.');
    check(idPattern.test(id || ''), 'Indica el ID de la inspección ficticia.');
    check(expectedPdf === undefined || hashPattern.test(expectedPdf), 'La huella PDF debe ser SHA-256 en hexadecimal.');
    const apiUrl = parseHttps(api, 'Indica la URL HTTPS de la API de preproducción.');
    const webUrl = parseHttps(web, 'Indica la URL HTTPS del frontend de preproducción.');
    check(['/', apiPath, apiPath + '/'].includes(apiUrl.pathname) && !apiUrl.search && webUrl.pathname === '/' && !webUrl.search,
        'Usa los dominios sin rutas ni parámetros (la API también admite /api/v1).');
    return { phase, api: apiUrl.origin, web: webUrl.origin, id, previousVersion, expectedPdf };
}

function validateLink(value, api) {
    const message = 'El enlace del correo no apunta a la descarga HTTPS de la API indicada.';
    const url = parseHttps(value, message);
    const params = [...url.searchParams];
    check(url.origin === api && url.pathname === publicPath && params.length === 1 && params[0][0] === 'token'
        && params[0][1].length <= 600 && jwtPattern.test(params[0][1]), message);
    return url;
}

const hasHeaderToken = (response, name, token) => (response.headers.get(name) || '')
    .split(',').some(value => value.trim().toLowerCase() === token.toLowerCase());
const browserCanReadVersion = (response, web) => response.headers.get('access-control-allow-origin') === web
    && hasHeaderToken(response, 'access-control-expose-headers', 'X-Report-Version');
const contentType = response => (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
const release = response => response.body?.cancel().catch(() => {});

async function expectStatus(response, status, label) {
    if (response.status === status) return;
    await release(response);
    throw new CheckError(`${label}: se esperaba HTTP ${status}, llegó ${response.status}.`);
}

async function readResponse(response, label, limit, consume) {
    const reader = response.body?.getReader();
    check(reader, `${label}: respuesta vacía.`);
    let bytes = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.length;
            check(bytes <= limit, `${label}: supera el tamaño de seguridad de la prueba.`);
            consume(value);
        }
    } catch (error) {
        await reader.cancel().catch(() => {});
        if (error instanceof CheckError) throw error;
        throw new CheckError(`${label}: no se pudo leer la respuesta completa.`);
    } finally {
        reader.releaseLock();
    }
    return bytes;
}

async function readText(response, label, limit) {
    const parts = [];
    await readResponse(response, label, limit, value => parts.push(Buffer.from(value)));
    return Buffer.concat(parts).toString('utf8');
}

async function readJson(response, label) {
    const text = await readText(response, label, 4 * 1024 * 1024);
    try { return JSON.parse(text); }
    catch { throw new CheckError(`${label}: la API no devolvió JSON válido.`); }
}

async function fingerprint(response, format, label) {
    if (contentType(response) !== mimeTypes[format] || !hasHeaderToken(response, 'cache-control', 'no-store')) {
        await release(response);
        throw new CheckError(`${label}: tipo de archivo o política no-store incorrectos.`);
    }
    const magic = format === 'pdf' ? Buffer.from('%PDF-') : Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    const prefix = Buffer.alloc(magic.length);
    const hash = createHash('sha256');
    let seen = 0;
    const bytes = await readResponse(response, label, 256 * 1024 * 1024, value => {
        if (seen < prefix.length) prefix.set(value.subarray(0, prefix.length - seen), seen);
        seen += value.length;
        hash.update(value);
    });
    check(prefix.equals(magic), `${label}: la respuesta no es un archivo ${format.toUpperCase()} válido.`);
    return { sha256: hash.digest('hex'), bytes };
}

async function verifyDeployment(options, { bearer, emailLink, fetcher = fetch, wait = pause, now = Date.now }) {
    const { phase, api, web, id, previousVersion, expectedPdf } = options;
    check(bearer?.length <= 8192 && jwtPattern.test(bearer), 'La sesión del revisor no tiene el formato esperado.');
    const link = phase === 'aprobado' ? validateLink(emailLink, api) : null;
    const request = async (pathOrUrl, label, { auth = false, method = 'GET', headers = {}, timeout = 30000 } = {}) => {
        try {
            return await fetcher(new URL(pathOrUrl, api), {
                method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(timeout),
                headers: auth ? { ...headers, Origin: web, Authorization: `Bearer ${bearer}` } : headers,
            });
        } catch {
            throw new CheckError(`${label}: no se pudo conectar por HTTPS dentro del tiempo previsto.`);
        }
    };

    const health = await request(apiPath + '/health', 'Salud de la API');
    await expectStatus(health, 200, 'Salud de la API');
    check((await readJson(health, 'Salud de la API'))?.status === 'operational', 'La API no confirmó una base operativa.');
    const base = apiPath + '/inspections/' + id;
    const inspection = await request(base, 'Inspección ficticia', { auth: true });
    await expectStatus(inspection, 200, 'Inspección ficticia');
    const requiredStatus = phase === 'antes' ? 'lista_revision' : 'finalizada';
    check((await readJson(inspection, 'Inspección ficticia'))?.data?.status === requiredStatus,
        `La inspección de prueba debe estar en estado ${requiredStatus}.`);

    let preparedVersion;
    if (phase === 'antes') {
        // Visiting the preview queues an export. Check automatic preparation first so it cannot hide a broken worker.
        const deadline = now() + 120_000;
        for (let attempt = 0; attempt < 25 && now() < deadline; attempt++) {
            const preparation = await request(base + '/report/preparation', 'Preparación automática', { auth: true });
            await expectStatus(preparation, 200, 'Preparación automática');
            const state = (await readJson(preparation, 'Preparación automática'))?.data;
            if (state?.status === 'ready') {
                check(hashPattern.test(state.version || ''), 'El borrador automático no indicó una versión válida.');
                preparedVersion = state.version;
                break;
            }
            check(['pending', 'processing'].includes(state?.status),
                'El borrador automático no fue programado, perdió su archivo o falló. Revisa la cola sin abrir el visor.');
            if (now() + 5000 >= deadline) break;
            await wait(5000);
        }
        check(preparedVersion, 'El borrador automático no quedó listo en dos minutos. Revisa la cola de la API.');
    }

    let publicPdf;
    if (link) {
        const delivery = await request(base + '/report/delivery', 'Entrega del informe', { auth: true });
        await expectStatus(delivery, 200, 'Entrega del informe');
        check((await readJson(delivery, 'Entrega del informe'))?.data?.status === 'sent',
            'El servidor todavía no confirma la entrega al proveedor. Revisa el buzón y el estado del envío.');

        // Probar el archivo publicado antes de que el visor o una descarga autenticada puedan regenerarlo.
        const pdf = await request(link, 'Enlace del correo');
        await expectStatus(pdf, 200, 'Enlace del correo');
        if (pdf.headers.get('referrer-policy') !== 'no-referrer' || !hasHeaderToken(pdf, 'x-robots-tag', 'noindex')) {
            await release(pdf);
            throw new CheckError('El enlace del correo no conserva las cabeceras de privacidad.');
        }
        publicPdf = await fingerprint(pdf, 'pdf', 'Enlace del correo');
        check(!expectedPdf || publicPdf.sha256 === expectedPdf, 'El PDF publicado ya no coincide con la huella anterior.');
        const invalid = await request(publicPath + '?token=invalido', 'Enlace inválido');
        await expectStatus(invalid, 404, 'Enlace inválido');
        await release(invalid);
    }

    const previewPath = base + '/report/preview';
    const preflight = await request(previewPath, 'Permisos del navegador', {
        method: 'OPTIONS',
        headers: { Origin: web, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    const browserAllowed = preflight.ok && preflight.headers.get('access-control-allow-origin') === web
        && hasHeaderToken(preflight, 'access-control-allow-methods', 'GET')
        && hasHeaderToken(preflight, 'access-control-allow-headers', 'authorization');
    await release(preflight);
    check(browserAllowed, 'El navegador no puede abrir el informe desde el dominio indicado (CORS).');

    const preview = await request(previewPath, 'Vista previa', { auth: true });
    await expectStatus(preview, 200, 'Vista previa');
    const version = preview.headers.get('x-report-version');
    if (!hashPattern.test(version || '') || (previousVersion && version !== previousVersion) || (preparedVersion && version !== preparedVersion)
        || !browserCanReadVersion(preview, web)
        || !hasHeaderToken(preview, 'cache-control', 'no-store') || contentType(preview) !== 'text/html') {
        await release(preview);
        throw new CheckError('La vista previa cambió de versión o no conserva las cabeceras de versión, privacidad y CORS.');
    }
    const html = await readText(preview, 'Vista previa', 32 * 1024 * 1024);
    check(/<body\b[^>]*\bdata-report-brand="depainspect"/i.test(html) && html.includes('aria-label="DEPAINSPECT"'),
        'La vista previa no incluye la marca DEPAINSPECT.');
    const galleries = [...html.matchAll(/<section class="page gallery"[^>]*>([\s\S]*?)<\/section>/g)]
        .map(([, page]) => (page.match(/<figure\s+class="ob"(?:\s[^>]*)?>/g) || []).length);
    check(galleries.includes(6) && galleries.every(count => count >= 1 && count <= 6),
        'La inspección debe tener una hoja de galería con seis fotos y ninguna con más de seis.');

    async function download(format) {
        const label = format === 'pdf' ? 'Descarga PDF' : 'Descarga Word';
        const url = base + '/report' + (format === 'pdf' ? '' : '/docx') + '?version=' + version;
        const deadline = now() + 120_000;
        for (let attempt = 0; attempt < 40 && now() < deadline; attempt++) {
            const response = await request(url, label, { auth: true, timeout: Math.min(30000, Math.max(1, deadline - now())) });
            if (response.status === 409) {
                await release(response);
                throw new CheckError(`${label}: la inspección cambió durante la prueba; vuelve a revisar la versión.`);
            }
            if ((response.status === 200 || response.status === 202)
                && (response.headers.get('x-report-version') !== version || !browserCanReadVersion(response, web))) {
                await release(response);
                throw new CheckError(`${label}: la versión revisada no coincide o no es visible desde el navegador.`);
            }
            if (response.status !== 202) {
                await expectStatus(response, 200, label);
                return fingerprint(response, format, label);
            }
            const retry = Number(response.headers.get('retry-after')) || 3;
            await release(response);
            await wait(Math.min(Math.max(retry, 1) * 1000, 10000, Math.max(0, deadline - now())));
        }
        throw new CheckError(`${label}: no estuvo disponible en dos minutos.`);
    }

    const pdf = await download('pdf');
    if (publicPdf) check(publicPdf.sha256 === pdf.sha256, 'El enlace del correo no devuelve el mismo PDF que la descarga del revisor.');
    const word = await download('docx');
    return { fase: phase, version, fotosPorHoja: galleries, pdfBytes: pdf.bytes, wordBytes: word.bytes,
        huellaPdf: pdf.sha256, enlaceVerificado: Boolean(publicPdf) };
}

async function readSecrets(options) {
    check(process.stdin.isTTY, 'Ejecuta la prueba en una terminal interactiva para introducir los datos privados sin mostrarlos.');
    const silent = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
    const input = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
    input.on('SIGINT', () => input.close());
    const prompt = async (label) => {
        process.stderr.write(label);
        try { return (await input.question('')).trim(); }
        finally { process.stderr.write('\n'); }
    };
    try {
        process.stderr.write(`API de preproducción: ${options.api}\n`);
        const bearer = (await prompt('Token del revisor de pruebas (oculto): ')).replace(/^Bearer\s+/i, '');
        const emailLink = options.phase === 'aprobado' ? await prompt('Enlace del correo de prueba (oculto): ') : null;
        return { bearer, emailLink };
    } finally {
        input.close();
    }
}

async function main() {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') return console.log(usage);
    check(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'Activa la validación de certificados TLS antes de ejecutar la prueba.');
    const options = parseArgs(args);
    console.log(JSON.stringify(await verifyDeployment(options, await readSecrets(options)), null, 2));
}

if (require.main === module) {
    main().catch(error => {
        console.error(error instanceof CheckError ? error.message : 'Prueba interrumpida. No se imprimieron los datos privados.');
        process.exitCode = 1;
    });
}

module.exports = { parseArgs, verifyDeployment };

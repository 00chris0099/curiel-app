import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const requireBackend = createRequire(new URL('../../backend_legacy/package.json', import.meta.url));
const puppeteer = requireBackend('puppeteer');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const requested = [];
const id = '00000000-0000-4000-8000-000000000001';
const projectName = 'Inspección privada de la cuenta A';
const fixture = {
    id, projectName, clientName: 'Cliente ficticio', clientPhone: '999888777', address: 'Av. Ficticia 120',
    state: 'Miraflores', city: 'Lima', inspectionType: 'general', inspectorId: 'fixture-account-a',
    scheduledDate: '2032-11-30T14:30:00Z', createdAt: '2026-11-30T12:00:00Z', status: 'lista_revision',
};
const areaId = '00000000-0000-4000-8000-000000000002';
const area = { id: areaId, inspectionId: id, name: 'BAÑO DE PRUEBA', category: 'interior', lengthM: 3, widthM: 2,
    calculatedAreaM2: 6, notes: 'Nota inicial', sortOrder: 1, status: 'pendiente', createdAt: fixture.createdAt, updatedAt: fixture.createdAt };
const writes = { areas: 0, observations: 0, photoAttempts: 0 };
const photos = [];
const observations = [];
let blockFixtureApi = false;
let delayedExecution;
let reportVersion = 'a'.repeat(64);
let exportRequests = 0;
let origin;
const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, origin);
    requested.push(pathname);
    const json = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (pathname === '/runtime-env.js') {
        return res.writeHead(200, { 'Content-Type': 'text/javascript' })
            .end(`window.__APP_CONFIG__={VITE_API_URL:${JSON.stringify(`${origin}/api/v1`)}};`);
    }
    if (pathname === '/api/v1/auth/login') {
        const parts = [];
        for await (const chunk of req) parts.push(chunk);
        const { email } = JSON.parse(Buffer.concat(parts));
        const account = email.startsWith('a@') ? 'a' : 'b';
        return json({ success: true, data: {
            token: `test-access-${account}`, refreshToken: `test-refresh-${account}`,
            user: { id: `fixture-account-${account}`, role: 'inspector', email, fullName: `Cuenta ficticia ${account}` },
        } });
    }
    if (pathname.startsWith('/api/')) {
        if (blockFixtureApi) { req.socket.destroy(); return; }
        const ownsInspection = req.headers.authorization === 'Bearer test-access-a';
        const execution = `/api/v1/inspections/${id}/execution`;
        if (ownsInspection && pathname === execution) {
            if (delayedExecution) {
                await delayedExecution;
                return json({ success: false, error: { code: 'TEMPORARY_UNAVAILABLE' } }, 503);
            }
            return json({ success: true, data: { inspection: fixture, areas: [area], observations, photos, summary: null, stats: {} } });
        }
        if (ownsInspection && pathname === `${execution}/areas/${areaId}` && req.method === 'PUT') {
            const parts = [];
            for await (const chunk of req) parts.push(chunk);
            const { expected, ...changes } = JSON.parse(Buffer.concat(parts));
            assert.equal(expected.notes, 'Nota inicial');
            Object.assign(area, changes);
            writes.areas++;
            return json({ success: true, data: { area, summary: null } });
        }
        if (ownsInspection && pathname === `${execution}/observations` && req.method === 'POST') {
            const parts = [];
            for await (const chunk of req) parts.push(chunk);
            const observation = { ...JSON.parse(Buffer.concat(parts)), id: '00000000-0000-4000-8000-000000000003',
                inspectionId: id, createdAt: fixture.createdAt, updatedAt: fixture.createdAt };
            observations.push(observation);
            writes.observations++;
            return json({ success: true, data: { observation, summary: null } }, 201);
        }
        if (ownsInspection && pathname === `${execution}/photos` && req.method === 'POST') {
            for await (const chunk of req) { void chunk; }
            writes.photoAttempts++;
            // Emulates a server that saved the file but lost the first HTTP response.
            if (!photos.length) {
                photos.push({ id: '00000000-0000-4000-8000-000000000004', inspectionId: id, areaId,
                    type: 'area', url: origin + '/evidencia-ficticia.png', caption: null,
                    createdAt: fixture.createdAt, updatedAt: fixture.createdAt });
                req.socket.destroy();
                return;
            }
            return json({ success: true, data: { photo: photos[0], summary: null } }, 201);
        }
        if (pathname === '/api/v1/inspections') return json({
            success: true, data: ownsInspection ? [fixture] : [],
            pagination: { total: ownsInspection ? 1 : 0, limit: 20, page: 1, totalPages: 1 },
        });
        if (pathname === `/api/v1/inspections/${id}`) {
            return ownsInspection ? json({ success: true, data: fixture }) : json({ success: false }, 403);
        }
        if (pathname === `/api/v1/inspections/${id}/report/preview` && ownsInspection) {
            return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Report-Version': reportVersion })
                .end(`<h1>Informe sintético: versión ${reportVersion[0]}</h1>`);
        }
        if (pathname === `/api/v1/inspections/${id}/report` && ownsInspection) {
            if (searchParams.get('version') !== reportVersion) {
                return json({ success: false, error: { code: 'REPORT_VERSION_CHANGED', message: 'El informe cambió.' } }, 409);
            }
            if (++exportRequests === 1) {
                return res.writeHead(202, { 'Content-Type': 'application/json', 'Retry-After': '3', 'X-Report-Version': reportVersion })
                    .end(JSON.stringify({ success: true, data: { version: reportVersion, status: 'pending', retries: 0 } }));
            }
            return res.writeHead(200, { 'Content-Type': 'application/pdf', 'X-Report-Version': reportVersion }).end('%PDF-1.7\nfixture');
        }
        if (pathname === `/api/v1/inspections/${id}/report/status` && ownsInspection) {
            assert.equal(searchParams.get('version'), reportVersion);
            return json({ success: true, data: { version: reportVersion, status: 'completed', retries: 0 } });
        }
        if (pathname.endsWith('/unread-count')) return json({ success: true, data: { unreadCount: 0 } });
        return json({ success: true, data: [] });
    }
    try {
        const resource = pathname === '/' || !path.extname(pathname) ? 'index.html' : pathname.slice(1);
        const absolute = path.resolve(dist, resource);
        if (!absolute.startsWith(dist)) return res.writeHead(404).end();
        const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
            '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
        res.writeHead(200, { 'Content-Type': type[path.extname(absolute)] || 'application/octet-stream' })
            .end(await readFile(absolute));
    } catch {
        if (!res.headersSent) res.writeHead(404);
        res.end();
    }
});

const executablePath = [
    process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/chromium', '/usr/bin/google-chrome',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((entry) => entry && existsSync(entry));

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
    browser = await puppeteer.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    page.setDefaultTimeout(25000);
    await page.setRequestInterception(true);
    page.on('request', (request) => {
        if (request.url().startsWith(origin) || request.url().startsWith('data:')) void request.continue();
        else void request.abort();
    });
    await page.setViewport({ width: 1260, height: 800 });
    await page.emulateNetworkConditions({ download: 125000, upload: 35000, latency: 180 });
    const login = async (account) => {
        await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#email');
        await page.type('#email', `${account}@example.test`);
        await page.type('#password', 'Fixture123*');
        await page.click('form button[type=submit]');
        await page.waitForFunction(() => location.pathname === '/dashboard');
    };
    const waitForText = async (...fragments) => {
        try {
            await page.waitForFunction((values) => values.some((value) => document.body.innerText.includes(value)), {}, fragments);
        } catch (error) {
            const diagnostics = await page.evaluate(() => ({ route: location.pathname, online: navigator.onLine, text: document.body.innerText.slice(0, 640) }));
            throw new Error(`No apareció ${fragments.join(' / ')}. ${JSON.stringify(diagnostics)}`, { cause: error });
        }
    };
    await login('a');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await page.goto(`${origin}/inspections`, { waitUntil: 'domcontentloaded' });
    await waitForText(projectName);
    await page.goto(`${origin}/inspections/${id}`, { waitUntil: 'domcontentloaded' });
    await waitForText(projectName);
    console.log('Escritorio con red lenta: sesión y detalle cargados.');
    assert(!requested.some((url) => url.includes('ReportPreview-')), 'El visor se descargó antes de abrirlo');
    await page.evaluate(() => {
        const button = [...document.querySelectorAll('button')].find((item) => item.innerText.trim() === 'Ver informe');
        if (!button) throw new Error('El detalle no mostró el botón Ver informe');
        button.click();
    });
    await page.waitForSelector('iframe[title="Vista previa del informe de inspección"]');
    assert(requested.some((url) => url.includes('ReportPreview-')), 'El visor debe cargarse al abrir');
    assert(!requested.includes(`/api/v1/inspections/${id}/report`), 'La vista previa pidió descargar el PDF');

    const clickReportButton = (label) => page.evaluate((text) => {
        const button = [...document.querySelectorAll('dialog button')].find(item => item.textContent.trim() === text);
        if (!button || button.disabled) throw new Error('No está disponible: ' + text);
        button.click();
    }, label);
    reportVersion = 'b'.repeat(64);
    await clickReportButton('Descargar PDF');
    await waitForText('El informe cambió. Carga la versión actual');
    assert.equal(exportRequests, 0);
    await clickReportButton('Cargar versión actual');
    await page.waitForFunction(() => document.querySelector('iframe')?.srcdoc.includes('versión b'));
    await page.evaluate(() => {
        const original = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
            if (this.download) document.body.dataset.downloadedReport = this.download;
            else original.call(this);
        };
    });
    await clickReportButton('Descargar PDF');
    await waitForText('Descarga de PDF iniciada.');
    assert.equal(exportRequests, 2);
    assert(await page.evaluate(() => document.body.dataset.downloadedReport?.endsWith('.pdf')));
    console.log('Informe: el visor detectó la versión desactualizada y descargó solo la versión nueva tras revisarla.');

    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.setOfflineMode(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.goto(`${origin}/inspections/${id}`, { waitUntil: 'domcontentloaded' });
    await waitForText(projectName);
    console.log('Móvil sin red: enlace directo recuperado desde la cuenta A.');
    await page.setOfflineMode(false);
    await page.evaluate(() => localStorage.clear());
    await login('b');
    await page.goto(`${origin}/inspections`, { waitUntil: 'domcontentloaded' });
    await waitForText('No se encontraron inspecciones');
    await page.setOfflineMode(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.goto(`${origin}/inspections/${id}`, { waitUntil: 'domcontentloaded' });
    await waitForText('No hay datos disponibles', 'No hay inspecciones guardadas offline');
    assert(!await page.evaluate((name) => document.body.innerText.includes(name), projectName));
    console.log('PWA verificada con red lenta, escritorio, móvil, enlace directo offline, reconexión y cambio de cuenta.');

    // Field workflow: camera and edits, disappearing screen state, retry and automatic upload from another route.
    fixture.status = 'en_proceso';
    await page.setOfflineMode(false);
    await page.emulateNetworkConditions({ download: 2000000, upload: 1000000, latency: 0 });
    await page.evaluate(() => localStorage.clear());
    await login('a');
    const areaPath = `${origin}/inspections/${id}/execute/areas/${areaId}`;
    const openArea = async () => {
        await page.goto(areaPath, { waitUntil: 'domcontentloaded' });
        await waitForText('Medidas del área');
    };
    const readQueue = async () => page.evaluate(() => new Promise((resolve, reject) => {
        const request = indexedDB.open('curiel-offline-account-fixture-account-a');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const read = db.transaction('syncQueue').objectStore('syncQueue').getAll();
            read.onsuccess = () => { resolve(read.result.map(item => ({ kind: item.entityType, size: item.file?.size }))); db.close(); };
            read.onerror = () => { db.close(); reject(read.error); };
        };
    }));
    const waitQueue = async (expected, timeout = 23000) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
            const queue = await readQueue();
            if (queue.length === expected) return queue;
            await new Promise(resolve => setTimeout(resolve, 150));
        }
        throw new Error('No se alcanzó el tamaño de cola ' + expected + ': ' + JSON.stringify(await readQueue()));
    };
    await openArea();
    blockFixtureApi = true;
    await page.setOfflineMode(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.$eval('#area-form textarea', field => { field.focus(); field.select(); });
    await page.keyboard.type('Nota recuperada tras cerrar sin señal');
    await waitForText('Borrador guardado en este teléfono.');
    await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.includes('Agregar observación')).click());
    await waitForText('Nueva observación');
    await page.type('form:not(#area-form) input[type="text"][required]', 'Hallazgo recuperado');
    await waitForText('Borrador guardado en este teléfono.');
    // Unmount both forms, then reopen while API writes are impossible even if Chrome reports Wi-Fi.
    await page.goto('about:blank');
    await page.setOfflineMode(true);
    await openArea();
    await waitForText('Nueva observación');
    await page.waitForFunction(() => document.querySelector('#area-form textarea')?.value === 'Nota recuperada tras cerrar sin señal'
        && document.querySelector('form:not(#area-form) input[type="text"][required]')?.value === 'Hallazgo recuperado');
    await page.click('#area-form button[type=submit]');
    await page.click('form:not(#area-form) button[type=submit]');
    await page.$eval('input[type=file]', async input => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 12;
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const selected = new DataTransfer();
        selected.items.add(new File([blob], 'evidencia.png', { type: 'image/png' }));
        input.files = selected.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const pending = await waitQueue(3);
    assert(pending.some(item => item.kind === 'photo' && item.size > 0));
    assert.deepEqual(writes, { areas: 0, observations: 0, photoAttempts: 0 });
    console.log('Campo: borradores de nota y observación recuperados, y foto guardada sin señal.');

    await page.goto(`${origin}/inspections`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => location.pathname === '/inspections');
    blockFixtureApi = false;
    await page.setOfflineMode(false);
    await waitQueue(0);
    assert.deepEqual(writes, { areas: 1, observations: 1, photoAttempts: 2 });
    assert.equal(photos.length, 1);
    assert.equal(area.notes, 'Nota recuperada tras cerrar sin señal');
    assert.equal(observations[0].title, 'Hallazgo recuperado');
    console.log('Campo: el listado sincronizó automáticamente; el corte de la respuesta de la foto no duplicó el registro.');
    await page.setOfflineMode(true);
    blockFixtureApi = true;
    await openArea();
    await page.waitForFunction(() => [...document.images].some(img => img.src.startsWith('blob:') && img.naturalWidth > 0));
    console.log('Campo: la miniatura de la foto confirmada se muestra al volver a quedar sin señal.');

    // Cached execution must render while the online server is still waiting, not just after an error.
    blockFixtureApi = false;
    let release;
    delayedExecution = new Promise(resolve => { release = resolve; });
    try {
        await page.setOfflineMode(false);
        await page.goto(areaPath, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.body.innerText.includes('Medidas del área'), { timeout: 4500 });
        assert(await page.evaluate(() => navigator.onLine));
    } finally {
        release();
        delayedExecution = undefined;
    }
    console.log('Campo: la copia local abre mientras la respuesta de la API sigue pendiente.');

    // Fail the exact persistence step and navigate through the SPA, without reloading the tab.
    await page.setOfflineMode(true);
    await page.evaluate(() => {
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function(value, ...args) {
            if (this.name === 'syncQueue' && value.fileName === 'sin-espacio.png') {
                throw new DOMException('Cuota de prueba', 'QuotaExceededError');
            }
            return add.call(this, value, ...args);
        };
        window.restorePhotoStorage = () => { IDBObjectStore.prototype.add = add; };
    });
    await page.$eval('input[type=file]', async input => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 9;
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const selected = new DataTransfer();
        selected.items.add(new File([blob], 'sin-espacio.png', { type: 'image/png' }));
        input.files = selected.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitForText('sin-espacio.png');
    assert.equal((await readQueue()).length, 0);
    await page.evaluate(() => document.querySelector('a[href="/inspections"]').click());
    await page.waitForFunction(() => location.pathname === '/inspections');
    await waitForText('sin-espacio.png');
    assert(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))));
    await page.evaluate(() => {
        window.restorePhotoStorage();
        [...document.querySelectorAll('button')].find(button => button.innerText === 'Reintentar guardar foto').click();
    });
    const recovered = await waitQueue(1);
    assert(recovered[0].kind === 'photo' && recovered[0].size > 0);
    await page.waitForFunction(() => !document.body.innerText.includes('sin-espacio.png'));
    console.log('Campo: una foto atrapada por falta de espacio sobrevivió a la navegación y se recuperó sin duplicarse.');

    // The current browser cannot decode this synthetic HEIF header. Keep the original available.
    await openArea();
    await page.$eval('input[type=file]', input => {
        const selected = new DataTransfer();
        selected.items.add(new File(['0000ftypheic0000'], 'incompatible.heic', { type: 'image/heic' }));
        input.files = selected.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitForText('Este equipo no pudo convertir la foto HEIC/HEIF');
    await waitForText('Guardar una copia');
    assert.equal((await readQueue()).length, 1);
    console.log('Campo: un HEIC que no se pudo convertir conserva el original y no entra a la cola.');
} finally {
    await browser?.close();
    server.close();
}

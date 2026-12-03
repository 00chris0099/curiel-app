const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const http = require('node:http');
const puppeteer = require('puppeteer');
const express = require('express');
const sharp = require('sharp');
const { setTimeout: delay } = require('node:timers/promises');

const localBrowserArgs = ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP * ^NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];

function browserApp(api, origin, simulation) {
    const dist = path.resolve(__dirname, '../../frontend/dist');
    const web = express();
    web.use((req, res, next) => {
        if (simulation.healthDown && req.path === '/api/v1/health') return res.status(503).json({ success: false, status: 'degraded' });
        if (simulation.retiredJs && /^\/assets\/.*\.js$/i.test(req.path)) return res.sendStatus(404);
        next();
    });
    web.use((req, res, next) => req.path.startsWith('/api/') ? api(req, res) : next());
    web.get('/runtime-env.js', (_req, res) => res.type('js').send(`window.__APP_CONFIG__ = ${JSON.stringify({ VITE_API_URL: `${origin}/api/v1` })};`));
    web.use(express.static(dist));
    web.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    return web;
}

async function localApp(api, simulation) {
    const server = http.createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    server.on('request', browserApp(api, origin, simulation));
    return { origin, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

async function browserPage(page, origin, actor) {
    // The browser only resolves loopback. Intercepting requests here would also change the service worker's lifecycle.
    await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' });
    await page.type('#email', actor.login);
    await page.type('#password', actor.password);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.pathname !== '/login', { timeout: 25_000 });
}

async function testInspectorBrowser({ api, inspector, inspectionId, prisma, storage, executablePath }) {
    const photo = path.join(storage, 'prueba-inspector.jpg');
    await fs.writeFile(photo, await sharp({ create: { width: 3000, height: 4000, channels: 3, background: '#668194' } }).jpeg().toBuffer());
    // Loopback is a secure context for the service worker without overriding a certificate.
    const simulation = { healthDown: false };
    const localWeb = await localApp(api, simulation);
    const { origin } = localWeb;
    let browser;
    let deadline;
    try {
        browser = await puppeteer.launch({ executablePath, args: localBrowserArgs });
        deadline = setTimeout(() => { void browser.close().catch(() => {}); }, 105_000);
        const [page] = await browser.pages();
        const faults = [];
        const network = [];
        let executionState;
        page.on('pageerror', error => faults.push(error.message));
        page.on('dialog', dialog => {
            // A JS dialog must not block navigation in a headless browser.
            void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {});
        });
        page.on('response', response => {
            const url = new URL(response.url());
            if (url.origin === origin && (url.pathname.startsWith('/api/') || ['runtime-env.js', 'sw.js', 'registerSW.js'].some(file => url.pathname.endsWith(file)))) {
                network.push(`${response.status()} ${url.pathname}`);
            }
            if (response.status() === 200 && url.pathname.endsWith(`/inspections/${inspectionId}/execution`)) {
                void response.json().then(({ data }) => {
                    executionState = { status: data.inspection.status, assigned: data.inspection.inspectorId === inspector.id };
                }).catch(() => {});
            }
        });
        page.on('requestfailed', request => {
            const url = new URL(request.url());
            if (url.origin === origin) network.push(`${request.failure()?.errorText} ${url.pathname}`);
        });
        await page.setViewport({ width: 400, height: 820, isMobile: true, hasTouch: true });
        let currentStep = 'iniciar';
        const wait = async (fn, ...args) => page.waitForFunction(fn, { timeout: 25_000 }, ...args);
        const press = async (name) => {
            currentStep = name;
            const handle = await wait(value => Array.from(document.querySelectorAll('button')).find(button =>
                !button.disabled && button.getClientRects().length && (button.getAttribute('aria-label') === value
                    || button.textContent.trim() === value || Array.from(button.querySelectorAll('span')).some(span => span.textContent.trim() === value))), name);
            await handle.asElement().click();
        };
        const change = async (selector, value) => {
            await page.waitForSelector(selector, { visible: true });
            await page.focus(selector);
            await page.$eval(selector, element => element.select());
            await page.keyboard.sendCharacter(value);
        };
        try {
            currentStep = 'iniciar sesión';
            await browserPage(page, origin, inspector);
            currentStep = 'cargar la ejecución';
            await press('Ver inspecciones');
            currentStep = 'abrir la inspección desde la lista';
            const inspection = await wait(() => [...document.querySelectorAll('article')].find(row =>
                row.textContent.includes('Edificio ficticio de aceptación')));
            await inspection.asElement().click();
            await wait(visit => location.pathname === `/inspections/${visit}/execute`, inspectionId);
            await wait(() => document.body.textContent.includes('Centro de lavado') || document.body.textContent.includes('Foto Plano'));
            const writable = () => wait(() => Array.from(document.querySelectorAll('button')).some(button =>
                !button.disabled && ['Terminado', 'Enviar a revision'].includes(button.textContent.trim())));
            currentStep = 'restaurar el espacio local del inspector';
            await writable();
            currentStep = 'instalar la app sin conexión';
            await wait(async () => Boolean((await navigator.serviceWorker?.getRegistration())?.active));
            if (!await page.evaluate(() => Boolean(navigator.serviceWorker?.controller))) {
                // Do not interrupt the account database opening: wait for the workspace before reloading.
                await page.reload({ waitUntil: 'domcontentloaded' });
            }
            await wait(() => Boolean(navigator.serviceWorker?.controller));
            // Start the simulated outage only after the visit can be edited with a restored local workspace.
            currentStep = 'confirmar permisos y estado online';
            await writable();
            const switchState = (checked, disabled) => wait((value, blocked) => [...document.querySelectorAll('[role="switch"]')]
                .some(control => control.getClientRects().length && control.disabled === blocked && control.getAttribute('aria-checked') === value), String(checked), disabled);
            await switchState(true, false);
            currentStep = 'comprobar palanca con Wi-Fi sin API';
            simulation.healthDown = true;
            await page.evaluate(() => window.dispatchEvent(new Event('focus')));
            await switchState(false, true);
            assert.equal(await page.evaluate(() => navigator.onLine), true, 'La prueba no desconectó el Wi-Fi todavía');
            await page.setOfflineMode(true);
            await switchState(false, true);
            await press('Áreas');
            await wait(() => document.body.textContent.includes('Cálculo automático: 2.00 m²'));
            await press('Agregar');
            await change('input[placeholder="Nombre del área"]', 'Área descartable');
            await change('input[aria-label="Metros cuadrados"]', '60');
            await wait(() => document.body.textContent.includes('Los ambientes superan el área declarada por 58.00 m²'));
            await press('Guardar');
            await press('Eliminar area ÁREA DESCARTABLE');
            await page.waitForSelector('[role="alertdialog"]');
            await press('Eliminar');
            await wait(() => !document.querySelector('button[aria-label="Eliminar area ÁREA DESCARTABLE"]')
                && document.body.textContent.includes('Cálculo automático: 2.00 m²'));
            await press('Cerrar sección');
            await press('Observaciones');
            await press('CENTRO DE LAVADO');
            await press('Nueva observación');
            const input = await page.waitForSelector('input[aria-label="Cámara del teléfono"][capture="environment"]:enabled');
            assert(input, 'Debe existir un único selector de cámara en el editor');
            assert.equal((await page.$$('input[capture="environment"]')).length, 1);
            currentStep = 'tocar cámara y devolver foto de prueba';
            const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 10000 }), input.click()]);
            assert.equal(chooser.isMultiple(), false);
            await chooser.accept([photo]);
            currentStep = 'esperar el guardado local de la foto';
            await wait(() => [...document.querySelectorAll('button:enabled')].some(button => button.textContent.trim() === 'Girar'));
            const caption = '#observation-capture-description';
            await page.waitForSelector(`${caption}:enabled`);
            currentStep = 'mostrar la foto de 12 MP sin pedir otra acción';
            await wait(() => {
                const preview = document.querySelector('img[alt="Vista previa de la evidencia"]');
                return preview?.complete && preview.naturalWidth > 0 && Math.max(preview.naturalWidth, preview.naturalHeight) <= 640;
            });
            assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')]
                .some(button => /^(Ver foto|Guardar original)$/.test(button.textContent.trim()))), false);
            currentStep = 'editar la descripción de la foto recibida';
            await page.evaluate(() => Array.from(document.querySelectorAll('label')).find(label =>
                label.textContent.includes('Baja') && label.querySelector('input[name="capture-priority"]'))?.click());
            await change(caption, 'Hallazgo ficticio 7');
            await change(caption, 'X'.repeat(501));
            await wait(selector => document.querySelector(selector)?.value === 'Hallazgo ficticio 7', caption);
            await wait(selector => document.querySelector(selector)?.value === 'Hallazgo ficticio 7'
                && document.body.textContent.includes('Borrador guardado en este teléfono.'), caption);
            await page.evaluate(() => history.back());
            await wait(() => new URL(location.href).searchParams.get('editor') === null && document.body.textContent.includes('Continuar borrador'));
            await press('Continuar borrador');
            currentStep = 'recargar y recuperar la captura sin red';
            await page.reload({ waitUntil: 'domcontentloaded' });
            await wait(selector => document.querySelector(selector)?.value === 'Hallazgo ficticio 7', caption);
            await press('Grabar');
            await wait(() => new URL(location.href).searchParams.get('editor') === null && document.querySelector('button[aria-label="Editar: Hallazgo ficticio 7"]'));
            await press('Editar: Hallazgo ficticio 7');
            await wait(selector => document.querySelector(selector)?.value === 'Hallazgo ficticio 7', caption);
            await page.evaluate(() => history.back());
            await wait(() => new URL(location.href).searchParams.get('editor') === null);
            await wait(() => !document.body.textContent.includes('Hay un borrador guardado'));
            simulation.healthDown = false;
            await page.setOfflineMode(false);
            await switchState(true, false);
            currentStep = 'confirmar la sincronización en PostgreSQL';
            for (let attempt = 0; attempt < 65; attempt++) {
                const [observation, disposable] = await Promise.all([
                    prisma.inspecciones.inspectionObservation.findFirst({ where: { inspectionId, title: 'Hallazgo ficticio 7' } }),
                    prisma.inspecciones.inspectionArea.findFirst({ where: { inspectionId, name: 'ÁREA DESCARTABLE' } }),
                ]);
                if (observation && !disposable && await prisma.media.photo.count({ where: { inspectionId, observationId: observation.id } }) === 1) {
                    assert.equal(await prisma.inspecciones.inspectionObservation.count({ where: { inspectionId, title: 'Hallazgo ficticio 7' } }), 1);
                    assert.equal(observation.severity, 'leve');
                    assert.deepEqual(faults, [], 'El flujo de campo no debe lanzar errores de JavaScript');
                    console.log('Aceptación en navegador: Wi-Fi sin API, área sin señal, metraje en vivo, límite de texto, Atrás, recarga offline, tarjeta y una sola foto sincronizada.');
                    return;
                }
                await delay(500);
            }
            throw new Error('No se confirmó en la base el hallazgo con una sola foto y la eliminación del área temporal.');
        } catch (error) {
            const state = await page.evaluate(async account => {
                const savedUser = JSON.parse(localStorage.getItem('user') || '{}');
                const databaseName = `curiel-offline-account-${encodeURIComponent(account)}`;
                const database = (await indexedDB.databases()).find(entry => entry.name === databaseName);
                const nativeDraftRead = !database ? 'absent' : await new Promise(resolve => {
                    const timer = setTimeout(() => resolve('pending'), 800);
                    const finish = value => { clearTimeout(timer); resolve(value); };
                    const request = indexedDB.open(databaseName);
                    request.onerror = () => finish(request.error?.name);
                    request.onsuccess = () => {
                        const handle = request.result;
                        try {
                            const get = handle.transaction('executionDrafts').objectStore('executionDrafts').count();
                            get.onsuccess = () => finish('readable');
                            get.onerror = () => finish(get.error?.name);
                        } catch (error) { finish(error.name); }
                        finally { handle.close(); }
                    };
                });
                return { url: location.pathname + location.search, text: document.body.innerText.slice(-1400), readyState: document.readyState,
                    worker: (await navigator.serviceWorker?.getRegistration())?.active?.state, controlled: !!navigator.serviceWorker?.controller,
                    role: savedUser.role, expectedAccount: savedUser.id === account, databaseVersion: database?.version, nativeDraftRead,
                    caption: document.querySelector('#observation-capture-description')?.value };
            }, inspector.id).catch(() => ({}));
            throw new Error(`Navegador, paso «${currentStep}»: ${error.message}\n${JSON.stringify({ ...state, executionState })}\n${faults.join('\n')}\n${network.slice(-18).join('\n')}`);
        }
    } finally {
        clearTimeout(deadline);
        await browser?.close();
        await localWeb.close();
    }
}

async function testReportReaders({ api, admin, inspector, inspectionId, version, executablePath }) {
    const simulation = { retiredJs: false };
    const localWeb = await localApp(api, simulation);
    let browser;
    try {
        browser = await puppeteer.launch({ executablePath, args: localBrowserArgs });
        const clients = await Promise.all([admin, inspector].map(async actor => {
            const context = await browser.createBrowserContext();
            const page = await context.newPage();
            // Exercise an open tab even without a service-worker cache.
            await page.setBypassServiceWorker(true);
            await browserPage(page, localWeb.origin, actor);
            await page.goto(`${localWeb.origin}/inspections/${inspectionId}`, { waitUntil: 'domcontentloaded' });
            const button = (await page.waitForFunction(() => [...document.querySelectorAll('button')].find(
                element => element.textContent.trim() === 'Ver informe' && !element.disabled), { timeout: 20_000 })).asElement();
            assert(button);
            return { page, button, authorization: actor.auth };
        }));
        simulation.retiredJs = true;
        const start = Date.now();
        const results = await Promise.all(clients.map(async ({ page, button, authorization }) => {
            const preview = page.waitForResponse(response => response.url().endsWith(`/inspections/${inspectionId}/report/preview`), { timeout: 20_000 });
            await button.click();
            const response = await preview;
            assert.equal(response.status(), 200);
            assert.equal(response.headers()['x-report-version'], version);
            await page.waitForFunction(() => document.querySelector('iframe[title="Vista previa del informe de inspección"]')
                ?.getAttribute('srcdoc')?.includes('FACHADA DE EDIFICIO'), { timeout: 15_000 });
            const [pdf, word] = await page.evaluate(async (apiPath, currentVersion, bearer) => {
                const headers = { Authorization: bearer };
                const results = await Promise.all(['', '/docx'].map(suffix => fetch(`${apiPath}${suffix}?version=${currentVersion}`, { headers })));
                return results.map(response => ({ status: response.status, version: response.headers.get('x-report-version') }));
            }, `/api/v1/inspections/${inspectionId}/report`, version, authorization);
            for (const file of [pdf, word]) {
                assert.equal(file.status, 200);
                assert.equal(file.version, version);
            }
            return Date.now() - start;
        }));
        console.log(`Aceptación en navegador: dos cuentas abrieron la misma versión sin archivos JS antiguos; PDF y Word coincidieron (${results.join(' / ')} ms locales).`);
    } finally {
        await browser?.close();
        await localWeb.close();
    }
}

module.exports = { testInspectorBrowser, testReportReaders };

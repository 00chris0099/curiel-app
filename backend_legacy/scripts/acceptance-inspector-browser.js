const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const http = require('node:http');
const puppeteer = require('puppeteer');
const express = require('express');
const sharp = require('sharp');
const { setTimeout: delay } = require('node:timers/promises');

function browserApp(api, origin) {
    const dist = path.resolve(__dirname, '../../frontend/dist');
    const web = express();
    web.use((req, res, next) => req.path.startsWith('/api/') ? api(req, res) : next());
    web.get('/runtime-env.js', (_req, res) => res.type('js').send(`window.__APP_CONFIG__ = ${JSON.stringify({ VITE_API_URL: `${origin}/api/v1` })};`));
    web.use(express.static(dist));
    web.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    return web;
}

async function testInspectorBrowser({ api, inspector, inspectionId, prisma, storage, executablePath }) {
    const photo = path.join(storage, 'prueba-inspector.jpg');
    await fs.writeFile(photo, await sharp({ create: { width: 600, height: 800, channels: 3, background: '#668194' } }).jpeg().toBuffer());
    const localWeb = http.createServer();
    await new Promise((resolve, reject) => { localWeb.once('error', reject); localWeb.listen(0, '127.0.0.1', resolve); });
    // Loopback is a secure context for the service worker without overriding a certificate.
    const origin = `http://127.0.0.1:${localWeb.address().port}`;
    localWeb.on('request', browserApp(api, origin));
    let browser;
    let deadline;
    try {
        browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] });
        deadline = setTimeout(() => { void browser.close().catch(() => {}); }, 105_000);
        const [page] = await browser.pages();
        const faults = [];
        const network = [];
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
        });
        page.on('requestfailed', request => {
            const url = new URL(request.url());
            if (url.origin === origin) network.push(`${request.failure()?.errorText} ${url.pathname}`);
        });
        await page.setViewport({ width: 400, height: 820, isMobile: true, hasTouch: true });
        const screen = `${origin}/inspections/${inspectionId}/execute`;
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
            await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' });
            await page.type('#email', inspector.login);
            await page.type('#password', inspector.password);
            await page.click('button[type="submit"]');
            await wait(() => location.pathname !== '/login');
            currentStep = 'cargar la ejecución';
            await page.goto(screen, { waitUntil: 'domcontentloaded' });
            await wait(() => document.body.textContent.includes('Centro de lavado') || document.body.textContent.includes('Foto Plano'));
            currentStep = 'instalar la app sin conexión';
            await wait(async () => Boolean((await navigator.serviceWorker?.getRegistration())?.active));
            if (!await page.evaluate(() => Boolean(navigator.serviceWorker?.controller))) {
                await page.reload({ waitUntil: 'domcontentloaded' });
            }
            await wait(() => Boolean(navigator.serviceWorker?.controller));
            // Start the simulated outage only after the visit can be edited with a restored local workspace.
            await wait(() => Array.from(document.querySelectorAll('button')).some(button => !button.disabled && button.textContent.trim() === 'Terminado'));
            await page.setOfflineMode(true);
            await press('Áreas');
            await press('Agregar');
            await change('input[placeholder="Nombre del área"]', 'Depósito descartable');
            await press('Guardar');
            await press('Eliminar area DEPÓSITO DESCARTABLE');
            await page.waitForSelector('[role="alertdialog"]');
            await press('Eliminar');
            await wait(() => !document.querySelector('button[aria-label="Eliminar area DEPÓSITO DESCARTABLE"]'));
            await press('Cerrar sección');
            await press('Observaciones');
            await press('CENTRO DE LAVADO');
            await press('Nueva observación');
            const input = await page.waitForSelector('input[capture="environment"]');
            assert(input, 'Debe existir un único selector de cámara en el editor');
            currentStep = 'adjuntar foto de prueba';
            await input.uploadFile(photo);
            const caption = '#observation-capture-description';
            await change(caption, 'Hallazgo ficticio 7');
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
            await page.setOfflineMode(false);
            currentStep = 'confirmar la sincronización en PostgreSQL';
            for (let attempt = 0; attempt < 65; attempt++) {
                const [observation, disposable] = await Promise.all([
                    prisma.inspecciones.inspectionObservation.findFirst({ where: { inspectionId, title: 'Hallazgo ficticio 7' } }),
                    prisma.inspecciones.inspectionArea.findFirst({ where: { inspectionId, name: 'DEPÓSITO DESCARTABLE' } }),
                ]);
                if (observation && !disposable && await prisma.media.photo.count({ where: { inspectionId, observationId: observation.id } }) === 1) {
                    assert.equal(await prisma.inspecciones.inspectionObservation.count({ where: { inspectionId, title: 'Hallazgo ficticio 7' } }), 1);
                    assert.deepEqual(faults, [], 'El flujo de campo no debe lanzar errores de JavaScript');
                    console.log('Aceptación en navegador: área sin señal, papelera, Atrás, recarga offline, edición al tocar la tarjeta y sincronización sin duplicados.');
                    return;
                }
                await delay(500);
            }
            throw new Error('No se confirmó en la base el hallazgo con una sola foto y la eliminación del área temporal.');
        } catch (error) {
            const state = await page.evaluate(() => ({ url: location.pathname + location.search, text: document.body.innerText.slice(-1400),
                caption: document.querySelector('#observation-capture-description')?.value })).catch(() => ({}));
            throw new Error(`Navegador, paso «${currentStep}»: ${error.message}\n${JSON.stringify(state)}\n${faults.join('\n')}\n${network.slice(-18).join('\n')}`);
        }
    } finally {
        clearTimeout(deadline);
        await browser?.close();
        await new Promise(resolve => { localWeb.close(resolve); localWeb.closeAllConnections(); });
    }
}

module.exports = { testInspectorBrowser };

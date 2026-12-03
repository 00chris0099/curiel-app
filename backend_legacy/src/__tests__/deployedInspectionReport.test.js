const { createHash } = require('node:crypto');
const { parseArgs, verifyDeployment } = require('../../scripts/verify-deployed-inspection-report');

const api = 'https://api-prueba.example.test';
const web = 'https://app-prueba.example.test';
const id = '89d554ad-113c-4f75-b726-0e6572ef0ab0';
const version = 'b'.repeat(64);
const preparationPath = '/api/v1/inspections/' + id + '/report/preparation';
const bearer = 'sesion.de.prueba';
const emailLink = api + '/api/v1/public/final-report?token=token.del.correo';
const pdfBytes = Buffer.from('%PDF-1.7\nPDF ficticio');
const wordBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 1]);
const html = '<body data-report-brand="depainspect"><span aria-label="DEPAINSPECT"></span>'
    + '<section class="page gallery">' + Array.from({ length: 6 }, (_, i) => `<figure class="ob" id="hallazgo-${i + 1}"></figure>`).join('') + '</section>'
    + '<section class="page gallery"><figure class="ob"></figure></section></body>';
const reportHeaders = {
    'cache-control': 'private, no-store', 'x-report-version': version,
    'access-control-allow-origin': web, 'access-control-expose-headers': 'X-Report-Version, Retry-After',
};
const reply = (body, headers) => new Response(body, { headers });
const json = data => reply(JSON.stringify(data), { 'content-type': 'application/json' });

function fixture(phase = 'antes', overrides = {}) {
    let pdfRequests = 0;
    const fetcher = jest.fn(async (url, options) => {
        const p = url.pathname;
        if (p in overrides) return overrides[p](url, options);
        if (p === '/api/v1/health') return json({ success: true, status: 'operational' });
        if (p.endsWith('/' + id)) return json({ data: { status: phase === 'antes' ? 'lista_revision' : 'finalizada' } });
        if (p.endsWith('/delivery')) return json({ data: { status: 'sent' } });
        if (p === preparationPath) return json({ data: { status: 'ready', version } });
        if (p.endsWith('/final-report')) {
            if (url.searchParams.get('token') === 'invalido') return new Response(null, { status: 404 });
            return reply(pdfBytes, { 'content-type': 'application/pdf', 'cache-control': 'private, no-store',
                'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' });
        }
        if (options.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: {
                'access-control-allow-origin': web, 'access-control-allow-methods': 'GET, HEAD',
                'access-control-allow-headers': 'authorization',
            } });
        }
        if (p.endsWith('/preview')) return reply(html, { ...reportHeaders, 'content-type': 'text/html; charset=utf-8' });
        if (p.endsWith('/docx')) return reply(wordBytes, { ...reportHeaders,
            'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
        if (p.endsWith('/report')) {
            if (++pdfRequests === 1) return new Response('{}', { status: 202, headers: { ...reportHeaders, 'retry-after': '3' } });
            return reply(pdfBytes, { ...reportHeaders, 'content-type': 'application/pdf' });
        }
        throw Error('Respuesta de prueba no definida');
    });
    const wait = jest.fn(async () => {});
    const settings = parseArgs([phase, api, web, id, ...(phase === 'aprobado' ? [version] : [])]);
    return { fetcher, wait, execute: (changes = {}, secrets = {}) => verifyDeployment({ ...settings, ...changes },
        { bearer, emailLink, fetcher, wait, ...secrets }) };
}

test('comprueba galería, preflight y descargas versionadas, esperando una exportación en cola', async () => {
    const { execute, fetcher, wait } = fixture();
    const result = await execute();
    expect(result).toMatchObject({ fase: 'antes', version, fotosPorHoja: [6, 1], wordBytes: wordBytes.length, enlaceVerificado: false });
    expect(wait).toHaveBeenCalledWith(3000);
    const calls = fetcher.mock.calls;
    expect(calls.some(([url, req]) => url.pathname.endsWith('/preview') && req.method === 'OPTIONS')).toBe(true);
    expect(calls.filter(([url]) => url.pathname.endsWith('/report') || url.pathname.endsWith('/docx'))
        .every(([url]) => url.searchParams.get('version') === version)).toBe(true);
    expect(calls.every(([, req]) => req.redirect === 'manual' && ['OPTIONS', 'GET'].includes(req.method))).toBe(true);
});

test('no abre el visor cuando el borrador automático no se programó', async () => {
    const { execute, fetcher } = fixture('antes', { [preparationPath]: () => json({ data: { status: 'idle' } }) });
    await expect(execute()).rejects.toThrow('no fue programado');
    expect(fetcher.mock.calls.some(([url]) => url.pathname.endsWith('/preview'))).toBe(false);
});

test('espera el borrador automático y comprueba que su versión coincida con la vista previa', async () => {
    const stage = jest.fn().mockReturnValueOnce(json({ data: { status: 'processing' } }))
        .mockReturnValueOnce(json({ data: { status: 'ready', version: 'd'.repeat(64) } }));
    const { execute, wait } = fixture('antes', { [preparationPath]: stage });
    await expect(execute()).rejects.toThrow('cambió de versión');
    expect(wait).toHaveBeenCalledWith(5000);
});

test('comprueba por separado el PDF público antes de calentar la caché, sin enviar sesión al enlace', async () => {
    const { execute, fetcher } = fixture('aprobado');
    const hash = createHash('sha256').update(pdfBytes).digest('hex');
    const result = await execute({ expectedPdf: hash });
    expect(result).toMatchObject({ fase: 'aprobado', enlaceVerificado: true, huellaPdf: hash });
    const calls = fetcher.mock.calls;
    expect(calls.findIndex(([url]) => url.toString() === emailLink)).toBeLessThan(calls.findIndex(([url]) => url.pathname.endsWith('/preview')));
    expect(calls.filter(([url]) => url.pathname.endsWith('/final-report')).map(([, req]) => req.headers)).toEqual([{}, {}]);
    expect(JSON.stringify(result)).not.toContain(emailLink);
    expect(JSON.stringify(result)).not.toContain(bearer);
});

test('rechaza enlaces ajenos antes de contactar ningún dominio y no sigue redirecciones', async () => {
    const { execute, fetcher } = fixture('aprobado', {
        '/api/v1/public/final-report': () => Response.redirect('https://ajeno.example.test'),
    });
    await expect(execute({}, { emailLink: emailLink.replace(api, 'https://ajeno.example.test') })).rejects.toThrow('no apunta');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(execute()).rejects.toThrow('Enlace del correo: se esperaba HTTP 200, llegó 302.');
    expect(fetcher.mock.calls.every(([url]) => url.origin === api)).toBe(true);
});

test('rechaza diferencias de versión, permisos de navegador o huella tras reinicio', async () => {
    await expect(fixture('aprobado').execute({ previousVersion: 'a'.repeat(64) })).rejects.toThrow('cambió de versión');
    await expect(fixture('aprobado').execute({ expectedPdf: 'a'.repeat(64) })).rejects.toThrow('huella anterior');
    const noCors = fixture('antes', { ['/api/v1/inspections/' + id + '/report/preview']: () => new Response(null, { status: 204 }) });
    await expect(noCors.execute()).rejects.toThrow('CORS');
});

test('falla si el navegador recibe el PDF correcto pero el cliente recibe otro archivo', async () => {
    const { execute } = fixture('aprobado', {
        '/api/v1/public/final-report': url => url.searchParams.get('token') === 'invalido'
            ? new Response(null, { status: 404 }) : reply('%PDF-1.7\nArchivo diferente', {
                'content-type': 'application/pdf', 'cache-control': 'private, no-store',
                'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow',
            }),
    });
    await expect(execute()).rejects.toThrow('no devuelve el mismo PDF');
});

test('no permite HTTP ni credenciales, rutas o parámetros arbitrarios en los dominios', () => {
    for (const invalid of ['http://api.example.test', 'https://usuario:clave@api.example.test', api + '/otra-ruta', api + '?secret=uno']) {
        expect(() => parseArgs(['antes', invalid, web, id])).toThrow();
    }
    expect(parseArgs(['antes', api + '/api/v1', web, id]).api).toBe(api);
});

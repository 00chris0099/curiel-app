const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const https = require('node:https');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const request = require('supertest');
const sharp = require('sharp');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { verifyDeployment } = require('./verify-deployed-inspection-report');

const recipient = 'cliente-de-prueba@example.com';
const webOrigin = 'https://app-curiel-aceptacion.example.test';
const smtpUser = 'curiel-local-qa';
const smtpPassword = 'fixture-only-not-a-real-credential';

// Buzón desechable, sin retransmisión. Solo acepta usuarios y destinos de prueba.
async function captureMail() {
    const key = await fs.readFile(process.env.CURIEL_TEST_TLS_KEY);
    const cert = await fs.readFile(process.env.CURIEL_TEST_TLS_CERT);
    const messages = [];
    const sockets = new Set();
    const server = tls.createServer({ key, cert }, (socket) => {
        sockets.add(socket);
        socket.setEncoding('utf8');
        socket.setTimeout(10_000, () => socket.destroy());
        socket.on('error', () => socket.destroy());
        socket.on('close', () => sockets.delete(socket));
        const reply = (line) => socket.write(line + '\r\n');
        let pending = '';
        let authenticated = false;
        let recipients = [];
        let lines = null;
        reply('220 Curiel QA SMTP');
        socket.on('data', chunk => {
            pending += chunk;
            if (pending.length > 256_000) return socket.destroy();
            let end;
            while ((end = pending.indexOf('\r\n')) !== -1) {
                const line = pending.slice(0, end);
                pending = pending.slice(end + 2);
                if (lines) {
                    if (line !== '.') {
                        lines.push(line.startsWith('..') ? line.slice(1) : line);
                        if (lines.length > 1000) return socket.destroy();
                    } else {
                        messages.push({ contents: lines.join('\r\n'), recipients: [...recipients] });
                        lines = null;
                        reply('250 Aceptado por el buzón local');
                    }
                } else if (/^EHLO /i.test(line)) {
                    reply('250-curiel.qa\r\n250 AUTH PLAIN');
                } else if (/^AUTH PLAIN /i.test(line)) {
                    const [, user, pass] = Buffer.from(line.split(' ')[2], 'base64').toString('utf8').split('\0');
                    authenticated = user === smtpUser && pass === smtpPassword;
                    reply(authenticated ? '235 Autenticado' : '535 Credenciales de prueba inválidas');
                } else if (/^MAIL FROM:/i.test(line) && authenticated) {
                    recipients = [];
                    reply('250 Remitente de prueba');
                } else if (/^RCPT TO:/i.test(line) && authenticated) {
                    const address = line.match(/<([^>]+)>/)?.[1];
                    if (address?.endsWith('@example.com')) {
                        recipients.push(address);
                        reply('250 Destinatario de prueba');
                    } else reply('550 Solo se aceptan destinatarios de prueba');
                } else if (line === 'DATA' && authenticated && recipients.length) {
                    lines = [];
                    reply('354 Termina el mensaje con un punto');
                } else if (line === 'QUIT') {
                    socket.end('221 Hasta luego\r\n');
                } else {
                    reply('503 Comando no admitido por el buzón de prueba');
                }
            }
        });
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    return {
        port: server.address().port,
        messages,
        close: () => new Promise(resolve => {
            sockets.forEach(socket => socket.destroy());
            server.close(resolve);
        }),
    };
}

async function fixtureUser(prisma, config, role, runId) {
    const login = `qa-${role}-${runId}@example.com`;
    const user = await prisma.auth.user.create({
        data: { email: login, fullName: role === 'admin' ? 'Revisor de prueba' : 'Inspector de prueba',
            passwordHash: await bcrypt.hash(randomUUID(), 8), isActive: true },
    });
    const assigned = await prisma.auth.role.upsert({ where: { name: role }, update: {}, create: { name: role } });
    await prisma.auth.userRole.create({ data: { roleId: assigned.id, userId: user.id } });
    return { id: user.id, auth: 'Bearer ' + jwt.sign({ userId: user.id }, config.jwt.secret, { expiresIn: '15m' }) };
}

async function fixturePhoto(background) {
    const bytes = await sharp({ create: { width: 24, height: 32, channels: 3, background } }).png({ palette: true }).toBuffer();
    const url = 'data:image/png;base64,' + bytes.toString('base64');
    assert(url.length <= 255, 'La imagen de prueba debe caber en la columna de URL');
    return url;
}

async function download(app, url, version, auth, type) {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
        const response = await request(app).get(url).query({ version }).set('Authorization', auth).buffer(true).parse((res, done) => {
            const chunks = [];
            res.on('data', chunk => chunks.push(Buffer.from(chunk)));
            res.on('end', () => done(null, Buffer.concat(chunks)));
            res.on('error', done);
        });
        assert.equal(response.headers['x-report-version'], version);
        if (response.status === 200) {
            assert(response.headers['content-type'].startsWith(type));
            return response.body;
        }
        assert.equal(response.status, 202, 'La exportación debe quedar en cola o devolver el archivo');
        await delay(500);
    }
    throw new Error('Se agotó la espera de una exportación de prueba');
}

function extractLink(contents, publicOrigin) {
    let body = contents.slice(contents.indexOf('\r\n\r\n') + 4);
    if (/^Content-Transfer-Encoding: base64\r?$/im.test(contents)) body = Buffer.from(body, 'base64').toString('utf8');
    if (/^Content-Transfer-Encoding: quoted-printable\r?$/im.test(contents)) {
        body = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
    const match = body.match(/https:\/\/127\.0\.0\.1:\d{1,5}\/api\/v1\/public\/final-report\?token=[A-Za-z0-9_.-]+/);
    assert(match, 'El correo debe contener el enlace privado del informe');
    const link = new URL(match[0]);
    assert.equal(link.origin, publicOrigin, 'El enlace debe apuntar al servidor HTTPS de prueba');
    return link;
}

function mailSubject(contents) {
    const headerEnd = contents.indexOf('\r\n\r\n');
    const headers = contents.slice(0, headerEnd).replace(/\r\n[ \t]+/g, ' ');
    const subject = headers.match(/^Subject:[ \t]*([^\r\n]+)/mi)?.[1] || '';
    // El espacio de plegado entre dos palabras codificadas no forma parte del asunto.
    return subject.replace(/=\?UTF-8\?([bq])\?([^?]+)\?=(?:[ \t]+(?==\?UTF-8\?[bq]\?))?/gi, (_, encoding, value) => {
        if (encoding.toLowerCase() === 'b') return Buffer.from(value, 'base64').toString('utf8');
        const encoded = value.replace(/_/g, ' ').replace(/=([\dA-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        return Buffer.from(encoded, 'latin1').toString('utf8');
    }).trim();
}

async function run() {
    require('./verify-test-database')();
    assert(process.env.CURIEL_TEST_TLS_CERT && process.env.CURIEL_TEST_TLS_KEY && process.env.NODE_EXTRA_CA_CERTS,
        'Configura el certificado y la CA local del buzón SMTP antes de ejecutar la prueba.');
    const output = process.argv[2] && path.resolve(process.argv[2]);
    const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'curiel-acceptance-report-'));
    const smtp = await captureMail();
    let disconnect;
    let closeBrowser;
    let prisma;
    let inspectionId;
    let httpsServer;
    const users = [];
    try {
        const key = await fs.readFile(process.env.CURIEL_TEST_TLS_KEY);
        const cert = await fs.readFile(process.env.CURIEL_TEST_TLS_CERT);
        // Se reserva el puerto antes de cargar la configuración que publica el enlace.
        httpsServer = https.createServer({ key, cert });
        await new Promise((resolve, reject) => {
            httpsServer.once('error', reject);
            httpsServer.listen(0, '127.0.0.1', resolve);
        });
        const publicOrigin = `https://127.0.0.1:${httpsServer.address().port}`;
        Object.assign(process.env, {
            SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_SECURE: 'true',
            SMTP_USER: smtpUser, SMTP_PASSWORD: smtpPassword, FROM_EMAIL: 'reportes@example.com',
            BACKEND_URL: publicOrigin, PDF_STORAGE_PATH: storage, COMPANY_LOGO_URL: '', API_VERSION: 'v1',
            FRONTEND_URL: webOrigin, CORS_ORIGIN: webOrigin,
        });
        const db = require('../src/lib/databases');
        prisma = db.prisma;
        disconnect = db.disconnectAll;
        await db.connectAll();
        assert.equal(await prisma.inspecciones.finalInspectionReport.count(), 0, 'Usa una base de pruebas nueva y vacía de informes.');
        const config = require('../src/config');
        const app = require('../src/app');
        httpsServer.on('request', app);
        closeBrowser = require('../src/services/inspectionReportService').closeSharedBrowser;
        const delivery = require('../src/services/finalReportDelivery');
        console.log('Aceptación: API, base temporal y buzón TLS local iniciados.');
        const runId = randomUUID().slice(0, 8);
        const admin = await fixtureUser(prisma, config, 'admin', runId);
        users.push(admin.id);
        const inspector = await fixtureUser(prisma, config, 'inspector', runId);
        users.push(inspector.id);
        const base = '/api/v1/inspections';
        const created = await request(app).post(base).set('Authorization', admin.auth).send({
            projectName: 'Edificio ficticio de aceptación', clientName: 'Cliente ficticio', clientEmail: recipient,
            address: 'Av. de prueba 120', inspectionType: 'general', scheduledDate: new Date(Date.now() + 86400000).toISOString(),
            inspectorId: inspector.id,
        }).expect(201);
        inspectionId = created.body.data.id;
        const visit = `${base}/${inspectionId}`;
        await request(app).patch(visit + '/status').set('Authorization', admin.auth).send({ status: 'en_proceso' }).expect(200);
        const area = await request(app).post(visit + '/execution/areas').set('Authorization', inspector.auth)
            .send({ name: 'Centro de lavado', lengthM: 3, widthM: 2 }).expect(201);
        const areaId = area.body.data.area.id;
        await request(app).post(visit + '/execution/areas').set('Authorization', inspector.auth)
            .send({ name: 'Muros y vanos', lengthM: 2, widthM: 1 }).expect(201);
        // Insertamos imágenes diminutas en la base temporal sin usar Cloudinary.
        const addPhoto = async (type, color, fields = {}) => prisma.media.photo.create({
            data: { inspectionId, uploadedById: inspector.id, type, url: await fixturePhoto(color), ...fields },
        });
        await addPhoto('edificio', '#3c626b');
        await addPhoto('plano', '#c8af84');
        await addPhoto('area', '#9992a3', { areaId, caption: 'Vista general informativa.' });
        for (let index = 1; index <= 6; index++) {
            const severities = ['leve', 'alta', 'media', 'critica', 'leve', 'media'];
            const observation = await request(app).post(visit + '/execution/observations').set('Authorization', inspector.auth)
                .send({ areaId, title: `Hallazgo ficticio ${index}`, description: 'Verificar el acabado.', type: 'acabados', severity: severities[index - 1] }).expect(201);
            await addPhoto('observacion', '#2233' + String(20 + index), {
                areaId, observationId: observation.body.data.observation.id, isMain: index === 2,
            });
        }
        await request(app).post(visit + '/execution/complete').set('Authorization', inspector.auth)
            .send({ completionId: randomUUID(), generalConclusion: 'Conclusión de aceptación.' }).expect(200);
        const preview = await request(app).get(visit + '/report/preview').set('Authorization', admin.auth).expect(200);
        const version = preview.headers['x-report-version'];
        assert.match(version, /^[a-f0-9]{64}$/);
        assert.equal((preview.text.match(/class="ob"/g) || []).length, 6);
        const pages = preview.text.split('<section');
        const hero = pages.find(section => section.includes('class="page hero"'));
        const gallery = pages.find(section => section.includes('class="page gallery"'));
        assert(hero?.includes('Hallazgo ficticio 2 · Verificar el acabado.') && hero.includes('class="bg grave">Grave'));
        assert(gallery && !gallery.includes('Hallazgo ficticio 2'));
        const order = [4, 3, 6, 1, 5].map(index => gallery.indexOf(`Hallazgo ficticio ${index}`));
        order.push(gallery.indexOf('Vista general informativa.'));
        assert(order.every((position, index) => position >= 0 && (!index || position > order[index - 1])));
        assert(preview.text.includes('data-report-brand="depainspect"'));
        assert(preview.text.includes('aria-label="DEPAINSPECT"'));
        assert(!preview.text.includes('info@tudepacheck.com'));
        const logo = await fs.readFile(path.join(__dirname, '../src/pdf/logo-depainspect-v1.png'));
        assert(preview.text.includes(logo.toString('base64')), 'La vista previa debe incluir el logo adjunto, no solo el nombre');
        const verifierOptions = { api: publicOrigin, web: webOrigin, id: inspectionId };
        const bearer = admin.auth.slice('Bearer '.length);
        const before = await verifyDeployment({ ...verifierOptions, phase: 'antes' }, { bearer });
        assert.equal(before.version, version);
        console.log('Aceptación: inspección en revisión y vista previa con seis evidencias.');
        await request(app).patch(visit + '/status').set('Authorization', admin.auth)
            .send({ status: 'finalizada', notifyClient: true }).expect(200);
        const approved = await request(app).get(visit + '/report/preview').set('Authorization', admin.auth).expect(200);
        assert.equal(approved.headers['x-report-version'], version);
        assert(approved.text.includes('data-report-brand="depainspect"'));
        await delivery.processFinalReports();
        await delivery.processFinalReports();
        const state = await request(app).get(visit + '/report/delivery').set('Authorization', admin.auth).expect(200);
        assert.equal(state.body.data.status, 'sent');
        const sent = smtp.messages.filter(message => message.recipients.includes(recipient));
        assert.equal(sent.length, 1, 'El trabajador no debe enviar dos veces el mismo informe');
        assert.equal(mailSubject(sent[0].contents), 'Tu informe de inspección DEPAINSPECT');
        const link = extractLink(sent[0].contents, publicOrigin);
        const deployed = await verifyDeployment(
            { ...verifierOptions, phase: 'aprobado', previousVersion: version },
            { bearer, emailLink: link.toString() },
        );
        assert.equal(deployed.enlaceVerificado, true);
        const publicDownload = await request(app).get(link.pathname + link.search).expect(200).expect('Content-Type', /application\/pdf/);
        const pdf = await download(app, visit + '/report', version, admin.auth, 'application/pdf');
        const docx = await download(app, visit + '/report/docx', version, admin.auth, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        assert(pdf.subarray(0, 4).equals(Buffer.from('%PDF')) && pdf.equals(publicDownload.body));
        assert(docx.subarray(0, 2).equals(Buffer.from('PK')));
        await request(app).get(link.pathname + '?token=invalido').expect(404);
        await prisma.inspecciones.finalInspectionReport.update({ where: { inspectionId }, data: { linkExpires: new Date(0) } });
        await request(app).get(link.pathname + link.search).expect(404);
        if (output) {
            await fs.mkdir(output, { recursive: true });
            await fs.writeFile(path.join(output, 'informe-aceptacion.pdf'), pdf);
            await fs.writeFile(path.join(output, 'informe-aceptacion.docx'), docx);
        }
        console.log('Aceptación: verificador HTTPS antes y después de aprobar; PDF y Word descargados; un correo local y enlaces verificados.');
    } finally {
        try {
            await closeBrowser?.();
            if (inspectionId) {
                await prisma.media.photo.deleteMany({ where: { inspectionId } });
                await prisma.inspecciones.finalInspectionReport.deleteMany({ where: { inspectionId } });
                await prisma.inspecciones.inspection.deleteMany({ where: { id: inspectionId } });
            }
            if (users.length) await prisma.auth.user.deleteMany({ where: { id: { in: users } } });
        } finally {
            const closeHttps = httpsServer && new Promise(resolve => {
                httpsServer.close(() => resolve());
                httpsServer.closeAllConnections();
            });
            await Promise.allSettled([disconnect?.(), smtp.close(), closeHttps]);
            const checkedStorage = await fs.realpath(storage);
            assert.equal(path.dirname(checkedStorage), await fs.realpath(os.tmpdir()));
            assert(path.basename(checkedStorage).startsWith('curiel-acceptance-report-'));
            await fs.rm(checkedStorage, { recursive: true, force: true });
        }
    }
}

run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('crypto');
const path = require('path');
const config = require('../config');
const { prisma } = require('../lib/databases');
const { errorHandler } = require('../middlewares/errorHandler');
const { getTokens, removeTokens } = require('../services/googleTokenStore');

jest.mock('../lib/databases', () => ({
    prisma: {
        auth: { user: { findUnique: jest.fn() } },
        inspecciones: { inspection: { findUnique: jest.fn() } },
        media: { $transaction: jest.fn(), photo: { findUnique: jest.fn(), findMany: jest.fn(), delete: jest.fn() } },
        admin: { apiKey: {
            findMany: jest.fn(), count: jest.fn(), findUnique: jest.fn(),
            create: jest.fn(), update: jest.fn()
        } }
    }
}));
jest.mock('../middlewares/auditLog', () => ({ createAuditLog: jest.fn() }));
jest.mock('../utils/logger', () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }));
jest.mock('../services/inspectionReportService', () => ({
    loadSnapshot: jest.fn(), queueExport: jest.fn(), getExportScope: jest.fn(), findExport: jest.fn(),
}));
jest.mock('../services/googleDocsService', () => ({}));
jest.mock('../services/reportJobQueue', () => ({ getStatus: jest.fn(() => ({
    status: 'completed', retries: 0, result: { buffer: Buffer.from('PDF'), cloudUrl: 'private-url' }
})) }));
jest.mock('../controllers/pdfDraftController', () => {
    const reply = (_req, res) => res.json({ success: true });
    return {
        getDraft: reply, saveDraft: reply, getVersions: reply, createVersion: reply, restoreVersion: reply
    };
});
jest.mock('googleapis', () => {
    const generateAuthUrl = jest.fn(({ state }) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`);
    const getToken = jest.fn();
    return { google: { auth: { OAuth2: jest.fn(() => ({ generateAuthUrl, getToken })) } } };
});

const reportService = require('../services/inspectionReportService');
const { DRIVE_FILE_SCOPE, cancelAuthorizations } = require('../services/googleOAuthService');
const app = express();
app.use(express.json());
app.use('/api/v1/inspections', require('../routes/inspectionRoutes'));
app.use('/api/v1/photos', require('../routes/photoRoutes'));
app.use('/api/v1/auth', require('../routes/googleAuthRoutes'));
app.use('/api/v1/config/api-keys', require('../routes/apiKeyRoutes'));
app.use(errorHandler);

const inspectionId = randomUUID();
const photoId = randomUUID();
const actor = (role) => ({ id: randomUUID(), isActive: true, roles: [{ role: { name: role } }] });
const actors = {
    admin: actor('admin'),
    arquitecto: actor('arquitecto'),
    supervisor: actor('supervisor'),
    assigned: actor('inspector'),
    other: actor('inspector'),
};
const users = Object.values(actors);
const bearer = (user) => `Bearer ${jwt.sign({ userId: user.id }, config.jwt.secret)}`;
const inspectionPath = `/api/v1/inspections/${inspectionId}`;
const photoPath = `/api/v1/photos/${photoId}`;
const authPath = '/api/v1/auth/google';
const drivePath = `${inspectionPath}/report/download-and-drive`;
const version = 'a'.repeat(64);
const keysPath = '/api/v1/config/api-keys';
let inspection;
let photo;
let googleClient;

beforeEach(() => {
    inspection = { id: inspectionId, inspectorId: actors.assigned.id, status: 'en_proceso' };
    photo = { id: photoId, inspectionId, uploadedById: actors.other.id, publicId: null, updatedAt: new Date('2026-12-01T12:00:00Z') };
    reportService.loadSnapshot.mockImplementation(async (inspection) => ({
        version,
        report: { inspection, metadata: {}, areas: [], observations: [], photos: [] }
    }));
    reportService.getExportScope.mockImplementation(async (_inspection, requested) => ({ version: requested || version }));
    reportService.findExport.mockResolvedValue(null);
    reportService.queueExport.mockImplementation((_snapshot, format) => ({
        status: 'completed', result: { path: path.resolve(__dirname, '../pdf/logo-curiel.png'), filename: `informe.${format}` },
    }));
    prisma.auth.user.findUnique.mockImplementation(async ({ where }) => users.find(({ id }) => id === where.id));
    prisma.inspecciones.inspection.findUnique.mockImplementation(async ({ where }) => where.id === inspectionId ? inspection : null);
    prisma.media.photo.findUnique.mockImplementation(async ({ where }) => where.id === photoId ? photo : null);
    prisma.media.photo.findMany.mockResolvedValue([photo]);
    prisma.media.photo.delete.mockResolvedValue(photo);
    prisma.media.$transaction.mockImplementation(callback => callback({
        $queryRaw: async () => [{ id: inspectionId }],
        inspection: prisma.inspecciones.inspection,
        photo: prisma.media.photo,
    }));
    const { google } = require('googleapis');
    googleClient = new google.auth.OAuth2();
    googleClient.getToken.mockReset();
    googleClient.getToken.mockResolvedValue({
        tokens: { access_token: 'fake-google-token', scope: DRIVE_FILE_SCOPE, expiry_date: Date.now() + 600000 }
    });
    process.env.GOOGLE_O_CLIENT_ID = 'test-client';
    process.env.GOOGLE_O_CLIENT_SECRET = 'test-only-secret';
    process.env.GOOGLE_O_REDIRECT_URI = 'http://localhost/api/v1/auth/google/callback';
});

afterEach(() => {
    for (const user of users) {
        cancelAuthorizations(user.id);
        removeTokens(user.id);
    }
});

test.each([
    ['admin', 200, 200, 200],
    ['arquitecto', 200, 200, 200],
    ['supervisor', 200, 403, 403],
    ['assigned', 200, 403, 200],
    ['other', 403, 403, 403],
])('%s: acceso a fotos, borradores y edición de evidencia', async (role, photoRead, draftRead, photoWrite) => {
    const auth = bearer(actors[role]);
    await request(app).get(photoPath).set('Authorization', auth).expect(photoRead);
    await request(app).get(`/api/v1/photos/inspection/${inspectionId}`).set('Authorization', auth).expect(photoRead);
    await request(app).get(`${inspectionPath}/pdf-draft`).set('Authorization', auth).expect(draftRead);
    await request(app).post(`${inspectionPath}/pdf-versions/1/restore`).set('Authorization', auth).expect(draftRead);
    await request(app).delete(photoPath).query({ expectedUpdatedAt: photo.updatedAt.toISOString() }).set('Authorization', auth).expect(photoWrite);
    if (photoWrite !== 200) expect(prisma.media.photo.delete).not.toHaveBeenCalled();
});

test('un inspector no modifica evidencia bloqueada ni puede reabrir mediante complete', async () => {
    inspection.status = 'lista_revision';
    const auth = bearer(actors.assigned);
    await request(app).delete(photoPath).set('Authorization', auth).expect(400);
    await request(app).post(`${inspectionPath}/execution/complete`).set('Authorization', auth).send({}).expect(400);
    expect(prisma.media.photo.delete).not.toHaveBeenCalled();
});

test('una carga por la ruta antigua se bloquea antes de procesar fotos ajenas', async () => {
    const auth = bearer(actors.other);
    const path = `/api/v1/photos/inspection/${inspectionId}`;
    await request(app).post(path).set('Authorization', auth).expect(403);
    await request(app).post(`${path}/multiple`).set('Authorization', auth).expect(403);
});

test('el supervisor descarga informes en revisión y el estado excluye PDF y URL privada', async () => {
    const auth = bearer(actors.supervisor);
    await request(app).get(`${inspectionPath}/report/status`).set('Authorization', auth).expect(403);
    inspection.status = 'lista_revision';
    const result = await request(app).get(`${inspectionPath}/report/status`).set('Authorization', auth).expect(200);
    expect(result.body.data).toEqual({ version, status: 'completed', retries: 0 });
    await request(app).get(`${inspectionPath}/report`).set('Authorization', auth).expect('Content-Type', /pdf/).expect(200);
    await request(app).get(`${inspectionPath}/report/docx`).set('Authorization', auth).expect('Content-Type', /wordprocessingml/).expect(200);
    await request(app).post(drivePath).set('Authorization', auth).expect(403);
});

test('la vista previa responde antes del PDF y las descargas se vinculan a su versión', async () => {
    const auth = bearer(actors.admin);
    reportService.queueExport.mockReturnValueOnce({ status: 'processing', done: new Promise(() => {}) });
    await request(app).get(`${inspectionPath}/report/preview`).set('Authorization', auth)
        .expect('Content-Type', /text\/html/).expect('X-Report-Version', version).expect(200);
    reportService.queueExport.mockReturnValueOnce({ status: 'pending' });
    const cold = await request(app).get(`${inspectionPath}/report?version=${version}`).set('Authorization', auth)
        .expect('Retry-After', '3').expect(202);
    expect(cold.body.data).toMatchObject({ version, status: 'pending' });
    await request(app).get(`${inspectionPath}/report/docx?version=${'b'.repeat(64)}`).set('Authorization', auth).expect(409);
    await request(app).get(`${inspectionPath}/report?version=invalid`).set('Authorization', auth).expect(400);
    await request(app).post(`${inspectionPath}/report/open-in-docs`).set('Authorization', auth).expect(410);
});

test('una solicitud ajena no lee, prepara ni descarga el informe de otro inspector', async () => {
    inspection.status = 'lista_revision';
    const auth = bearer(actors.other);
    for (const suffix of ['/preview', '', '/docx', '/status', '/preparation', '/conclusion']) {
        await request(app).get(`${inspectionPath}/report${suffix}`).set('Authorization', auth).expect(403);
    }
    await request(app).post(`${inspectionPath}/report/preparation/retry`).set('Authorization', auth).expect(403);
    expect(reportService.loadSnapshot).not.toHaveBeenCalled();
    expect(reportService.queueExport).not.toHaveBeenCalled();
});

test('la vista previa es privada y no ocupa la cola si existe el PDF de esa versión', async () => {
    inspection.status = 'lista_revision';
    reportService.findExport.mockResolvedValue({ path: 'local.pdf', filename: 'informe.pdf' });
    await request(app).get(`${inspectionPath}/report/preview`).set('Authorization', bearer(actors.assigned))
        .expect('Cache-Control', 'private, no-store').expect('Content-Security-Policy', /sandbox/)
        .expect('Referrer-Policy', 'no-referrer').expect('X-Report-Version', version).expect(200);
    expect(reportService.findExport).toHaveBeenCalledWith(expect.objectContaining({ version }), 'pdf');
    expect(reportService.queueExport).not.toHaveBeenCalled();
});

test('las claves API se muestran completas al crear y se enmascaran en las demás respuestas', async () => {
    const stored = { id: randomUUID(), name: 'Integración', key: 'curiel_secret_for_test_only' };
    prisma.admin.apiKey.findMany.mockResolvedValue([stored]);
    prisma.admin.apiKey.count.mockResolvedValue(1);
    prisma.admin.apiKey.findUnique.mockResolvedValue(stored);
    prisma.admin.apiKey.update.mockResolvedValue(stored);
    prisma.admin.apiKey.create.mockImplementation(async ({ data }) => ({ ...stored, ...data }));
    const auth = bearer(actors.admin);
    const created = await request(app).post(keysPath).set('Authorization', auth).send({ name: stored.name }).expect(201);
    expect(created.body.data.key).toMatch(/^curiel_[0-9a-f]{64}$/);
    const list = await request(app).get(keysPath).set('Authorization', auth).expect(200);
    const detail = await request(app).get(`${keysPath}/${stored.id}`).set('Authorization', auth).expect(200);
    const updated = await request(app).put(`${keysPath}/${stored.id}`).set('Authorization', auth).send({ name: stored.name }).expect(200);
    const revoked = await request(app).post(`${keysPath}/${stored.id}/revoke`).set('Authorization', auth).expect(200);
    for (const key of [list.body.data[0], detail.body.data, updated.body.data, revoked.body.data]) {
        expect(key).not.toHaveProperty('key');
        expect(key.keyPreview).toContain('...');
    }
});

test('Google rechaza JWT en URL, estados sin cookie y replays de un estado válido', async () => {
    const auth = bearer(actors.admin);
    await request(app).get(authPath).query({ token: auth.split(' ')[1], inspectionId }).expect(401);
    const start = await request(app).post(drivePath).set('Authorization', auth).expect(200);
    const state = new URL(start.body.data.authUrl).searchParams.get('state');
    const cookie = start.headers['set-cookie'][0];
    expect(cookie).toContain('HttpOnly');
    expect(googleClient.generateAuthUrl).toHaveBeenLastCalledWith(expect.objectContaining({
        scope: [DRIVE_FILE_SCOPE], code_challenge_method: 'S256'
    }));
    const callback = () => request(app).get(`${authPath}/callback`).query({ state, code: 'fake-code' });
    await callback().expect('Location', /google_auth_invalid_state/);
    expect(googleClient.getToken).not.toHaveBeenCalled();
    await callback().set('Cookie', cookie.split(';')[0]).expect('Location', /google_auth=success/);
    await callback().set('Cookie', cookie.split(';')[0]).expect('Location', /google_auth_invalid_state/);
    expect(googleClient.getToken).toHaveBeenCalledTimes(1);
    expect(googleClient.getToken).toHaveBeenCalledWith({ code: 'fake-code', codeVerifier: expect.any(String) });
    expect(getTokens(actors.admin.id)?.accessToken).toBe('fake-google-token');
    expect(getTokens(actors.other.id)).toBeNull();
});

test('Google vuelve a comprobar el acceso si la inspección se reasigna durante el consentimiento', async () => {
    inspection.status = 'lista_revision';
    const start = await request(app).get(authPath).query({ inspectionId })
        .set('Authorization', bearer(actors.assigned)).expect(200);
    const state = new URL(start.body.data.authUrl).searchParams.get('state');
    inspection.inspectorId = actors.other.id;
    await request(app).get(`${authPath}/callback`).query({ state, code: 'fake-code' })
        .set('Cookie', start.headers['set-cookie'][0].split(';')[0])
        .expect('Location', /google_auth_exchange_failed/);
    expect(googleClient.getToken).not.toHaveBeenCalled();
    expect(getTokens(actors.assigned.id)).toBeNull();
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { resolveSsl, sanitizeDatabaseUrl } = require('../lib/dbConnection');
const { prisma, connectAll, disconnectAll } = require('../lib/databases');
const config = require('../config');
const { originalPath, readOriginal } = require('../services/inspectionPhotoOriginal');
const { uploadToCloudinary } = require('../utils/cloudinary');
const { processConclusionDrafts } = require('../services/inspectionConclusionService');
const reports = require('../services/inspectionReportService');
const { buildInspectionReportHtml } = require('../pdf/inspectionReportTemplate');

jest.mock('../utils/cloudinary', () => ({
    ...jest.requireActual('../utils/cloudinary'),
    uploadToCloudinary: jest.fn(),
}));

let app;
let adminToken;
let inspectorToken;
let testInspectionId;
let testInspectorId;
let testAreaId;
let testObservationId;
let adminUserId;

const TEST_EXEC_ADMIN_EMAIL = 'test-exec-admin-' + Date.now() + '@curiel.com';
const TEST_EXEC_INSPECTOR_EMAIL = 'test-exec-inspector-' + Date.now() + '@curiel.com';

async function createUserWithPassword(userData) {
    const hash = await bcrypt.hash(userData.password, 10);
    return prisma.auth.user.create({
        data: {
            email: userData.email,
            passwordHash: hash,
            fullName: userData.fullName,
            isActive: true
        }
    });
}

beforeAll(async () => {
    await connectAll();

    app = require('../app');

    const existingAdminUsers = await prisma.auth.$queryRaw`
        SELECT u.id, u.email, u.is_master_admin
        FROM users u
        INNER JOIN user_roles ur ON ur.user_id = u.id
        INNER JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'admin'
        LIMIT 1
    `;

    let adminEmail;
    let isMasterAdmin;

    if (existingAdminUsers.length > 0) {
        adminUserId = existingAdminUsers[0].id;
        adminEmail = existingAdminUsers[0].email;
        isMasterAdmin = existingAdminUsers[0].is_master_admin;
    } else {
        const admin = await createUserWithPassword({
            email: TEST_EXEC_ADMIN_EMAIL,
            password: 'Admin1234*',
            fullName: 'Test Admin Execution'
        });
        const adminRole = await prisma.auth.role.upsert({
            where: { name: 'admin' },
            update: {},
            create: { name: 'admin', description: 'Test admin' }
        });
        await prisma.auth.userRole.create({ data: { userId: admin.id, roleId: adminRole.id } });
        adminUserId = admin.id;
        adminEmail = admin.email;
        isMasterAdmin = false;
    }

    adminToken = jwt.sign(
        { userId: adminUserId, email: adminEmail, isMasterAdmin, roles: ['admin'] },
        config.jwt.secret,
        { expiresIn: '15m' }
    );

    const inspectorRole = await prisma.auth.role.upsert({
        where: { name: 'inspector' },
        update: {},
        create: { name: 'inspector', description: 'Test inspector' }
    });

    const inspector = await createUserWithPassword({
        email: TEST_EXEC_INSPECTOR_EMAIL,
        password: 'Inspector123*',
        fullName: 'Test Inspector Execution'
    });
    await prisma.auth.userRole.create({ data: { userId: inspector.id, roleId: inspectorRole.id } });
    testInspectorId = inspector.id;

    inspectorToken = jwt.sign(
        { userId: inspector.id, email: inspector.email, isMasterAdmin: false, roles: ['inspector'] },
        config.jwt.secret,
        { expiresIn: '15m' }
    );

    const inspection = await prisma.inspecciones.inspection.create({
        data: {
            projectName: 'Execution Test Project',
            clientName: 'Execution Test Client',
            address: 'Av. Execution 456',
            inspectionType: 'general',
            status: 'pendiente',
            scheduledDate: new Date(Date.now() + 86400000),
            inspectorId: testInspectorId,
            createdById: adminUserId
        }
    });
    testInspectionId = inspection.id;
});

afterAll(async () => {
    if (testObservationId) {
        await prisma.inspecciones.inspectionObservation.deleteMany({ where: { id: testObservationId } }).catch(() => {});
    }
    if (testAreaId) {
        await prisma.inspecciones.inspectionArea.deleteMany({ where: { id: testAreaId } }).catch(() => {});
    }
    if (testInspectionId) {
        await prisma.media.photo.deleteMany({ where: { inspectionId: testInspectionId } }).catch(() => {});
        await prisma.inspecciones.inspectionSummary.deleteMany({ where: { inspectionId: testInspectionId } }).catch(() => {});
        await prisma.inspecciones.inspection.deleteMany({ where: { id: testInspectionId } }).catch(() => {});
    }
    await prisma.auth.user.deleteMany({ where: { email: TEST_EXEC_ADMIN_EMAIL } }).catch(() => {});
    await prisma.auth.user.deleteMany({ where: { email: TEST_EXEC_INSPECTOR_EMAIL } }).catch(() => {});
    await disconnectAll();
});

describe('Inspection Execution Endpoints', () => {
    describe('GET /api/v1/inspections/:id/execution', () => {
        it('deberia retornar datos de ejecucion como admin', async () => {
            const res = await request(app)
                .get(`/api/v1/inspections/${testInspectionId}/execution`)
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data.inspection).toBeDefined();
            expect(res.body.data.areas).toBeDefined();
            expect(Array.isArray(res.body.data.areas)).toBe(true);
            expect(res.body.data.observations).toBeDefined();
            expect(Array.isArray(res.body.data.observations)).toBe(true);
            expect(res.body.data.photos).toBeDefined();
            expect(Array.isArray(res.body.data.photos)).toBe(true);
            expect(res.body.data.stats).toBeDefined();
        });

        it('deberia retornar 404 para inspeccion inexistente', async () => {
            const fakeId = '00000000-0000-0000-0000-000000000000';
            const res = await request(app)
                .get(`/api/v1/inspections/${fakeId}/execution`)
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(404);
        });

        it('deberia retornar 401 sin token', async () => {
            const res = await request(app)
                .get(`/api/v1/inspections/${testInspectionId}/execution`);

            expect(res.status).toBe(401);
        });
    });

    describe('POST /api/v1/inspections/:id/execution/areas', () => {
        it('deberia crear area como admin', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    name: 'Sala de prueba',
                    lengthM: 5.5,
                    widthM: 4.2,
                    ceilingHeightM: 2.8
                });

            expect(res.status).toBe(201);
            expect(res.body.success).toBe(true);
            expect(res.body.data.area.name).toBe('SALA DE PRUEBA');
            expect(res.body.data.area.lengthM).toBe(5.5);
            expect(res.body.data.area.widthM).toBe(4.2);
            expect(res.body.data.area.calculatedAreaM2).toBe(23.1);
            testAreaId = res.body.data.area.id;
        });

        it('deberia rechazar area sin nombre', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    lengthM: 5.5,
                    widthM: 4.2
                });

            expect(res.status).toBe(422);
            expect(res.body.success).toBe(false);
        });

        it('deberia rechazar area con nombre corto', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    name: 'A'
                });

            expect(res.status).toBe(422);
        });

        it('deberia crear area como inspector asignado', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas`)
                .set('Authorization', `Bearer ${inspectorToken}`)
                .send({
                    name: 'Area del inspector'
                });

            expect(res.status).toBe(201);
            expect(res.body.data.area.name).toBe('AREA DEL INSPECTOR');
        });
    });

    describe('POST /api/v1/inspections/:id/execution/areas/default', () => {
        it('deberia crear areas por defecto', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas/default`)
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(201);
            expect(res.body.success).toBe(true);
            expect(res.body.data.createdCount).toBeGreaterThanOrEqual(0);
        });
    });

    describe('PUT /api/v1/inspections/:id/execution/areas/:areaId', () => {
        it('deberia actualizar area', async () => {
            const res = await request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/areas/${testAreaId}`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    name: 'Sala Actualizada',
                    lengthM: 6.0,
                    widthM: 5.0
                });

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data.area.name).toBe('SALA ACTUALIZADA');
            expect(res.body.data.area.calculatedAreaM2).toBe(30.0);
        });

        it('deberia retornar 404 para area inexistente', async () => {
            const fakeAreaId = '00000000-0000-0000-0000-000000000000';
            const res = await request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/areas/${fakeAreaId}`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({ name: 'No existe' });

            expect(res.status).toBe(404);
        });
    });

    describe('POST /api/v1/inspections/:id/execution/observations', () => {
        it('deberia crear observacion como admin', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/observations`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    areaId: testAreaId,
                    title: 'Humedad en pared',
                    description: 'Se observa humedad significativa en la pared norte',
                    severity: 'alta',
                    type: 'humedad',
                    metricValue: 85.5,
                    metricUnit: '%'
                });

            expect(res.status).toBe(201);
            expect(res.body.success).toBe(true);
            expect(res.body.data.observation.title).toBe('Humedad en pared');
            expect(res.body.data.observation.severity).toBe('alta');
            expect(res.body.data.observation.createdBy).toBe(adminUserId);
            testObservationId = res.body.data.observation.id;
        });

        it('deberia rechazar observacion sin campos requeridos', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/observations`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    areaId: testAreaId
                });

            expect(res.status).toBe(422);
        });

        it('deberia rechazar observacion con area inexistente', async () => {
            const fakeAreaId = '00000000-0000-0000-0000-000000000000';
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/observations`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    areaId: fakeAreaId,
                    title: 'Test',
                    description: 'Test description',
                    severity: 'leve',
                    type: 'otro'
                });

            expect(res.status).toBe(404);
        });

        it('deberia rechazar severidad invalida', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/observations`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    areaId: testAreaId,
                    title: 'Test',
                    description: 'Test description',
                    severity: 'invalida',
                    type: 'otro'
                });

            expect(res.status).toBe(422);
        });
    });

    describe('PUT /api/v1/inspections/:id/execution/observations/:observationId', () => {
        it('deberia actualizar observacion', async () => {
            const res = await request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/observations/${testObservationId}`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    title: 'Humedad actualizada',
                    severity: 'critica'
                });

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data.observation.title).toBe('Humedad actualizada');
            expect(res.body.data.observation.severity).toBe('critica');
        });

        it('deberia retornar 404 para observacion inexistente', async () => {
            const fakeObsId = '00000000-0000-0000-0000-000000000000';
            const res = await request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/observations/${fakeObsId}`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({ title: 'No existe' });

            expect(res.status).toBe(404);
        });
    });

    describe('POST /api/v1/inspections/:id/execution/photos', () => {
        it('deberia crear foto con URL como admin', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/photos`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    type: 'area',
                    url: 'https://example.com/photo.jpg',
                    areaId: testAreaId,
                    caption: 'Foto de prueba'
                });

            expect(res.status).toBe(201);
            expect(res.body.success).toBe(true);
            expect(res.body.data.photo.type).toBe('area');
        });

        it('deberia rechazar foto sin tipo', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/photos`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    url: 'https://example.com/photo.jpg'
                });

            expect(res.status).toBe(422);
        });

        it('deberia rechazar foto tipo observacion sin observationId', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/photos`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    type: 'observacion',
                    url: 'https://example.com/photo.jpg'
                });

            expect(res.status).toBe(400);
        });

        it('deberia rechazar foto tipo area sin areaId', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/photos`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    type: 'area',
                    url: 'https://example.com/photo.jpg'
                });

            expect(res.status).toBe(400);
        });

        it('deberia rechazar foto sin fuente', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/photos`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    type: 'general'
                });

            expect(res.status).toBe(400);
        });
    });

    it('sube original y derivada una sola vez y entrega el original por una descarga privada', async () => {
        const original = readOriginal({ buffer: Buffer.from('ffd8ffe000104a464946000002', 'hex') });
        const storedPath = originalPath(testInspectionId, original.digest, original.format);
        const visible = Buffer.from('ffd8ffe000104a464946000003', 'hex');
        const execution = `/api/v1/inspections/${testInspectionId}/execution`;
        const clientId = 'phase2-original-' + randomUUID();
        const post = () => request(app).post(execution + '/photos')
            .set('Authorization', `Bearer ${inspectorToken}`).field('type', 'area').field('areaId', testAreaId)
            .field('clientId', clientId).field('isMain', 'true')
            .attach('photo', visible, { filename: 'marcada.jpg', contentType: 'image/jpeg' })
            .attach('original', original.buffer, { filename: 'captura.jpg', contentType: 'application/octet-stream' });
        let photo;
        try {
            uploadToCloudinary.mockResolvedValueOnce({ secure_url: 'https://example.test/vista.webp' });
            photo = (await post().expect(201)).body.data.photo;
            expect(photo).toMatchObject({ hasOriginal: true, isMain: true });
            expect((await post().expect(201)).body.data.photo.id).toBe(photo.id);
            expect(uploadToCloudinary).toHaveBeenCalledTimes(1);
            const route = `${execution}/photos/${photo.id}/original`;
            await request(app).get(route).expect(401);
            const response = await request(app).get(route).set('Authorization', `Bearer ${inspectorToken}`)
                .expect(200).expect('Content-Type', /application\/octet-stream/)
                .expect('Cache-Control', 'private, no-store').expect('Content-Disposition', /attachment/);
            expect(response.body).toEqual(original.buffer);
            const listing = await request(app).get(execution).set('Authorization', `Bearer ${adminToken}`).expect(200);
            const listed = listing.body.data.photos.find(item => item.id === photo.id);
            expect(listed).toMatchObject({ hasOriginal: true, originalFormat: 'jpg', url: photo.url });
            expect(listed).not.toHaveProperty('originalDigest');
        } finally {
            if (photo) await prisma.media.photo.delete({ where: { id: photo.id } });
            await fs.promises.unlink(storedPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
            uploadToCloudinary.mockClear();
        }
    });

    describe('PUT /api/v1/inspections/:id/execution/summary', () => {
        it('deberia actualizar resumen como admin', async () => {
            const res = await request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/summary`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({
                    generalConclusion: 'Conclusion de prueba',
                    finalRecommendations: 'Recomendaciones de prueba',
                    reportStatus: 'borrador'
                });

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data.summary.generalConclusion).toBe('Conclusion de prueba');
        });

        it('preserva los cambios del servidor y reconoce reintentos iguales', async () => {
            const save = (body) => request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/summary`)
                .set('Authorization', `Bearer ${adminToken}`).send(body);
            await save({ metricNotes: 'Nota de otro dispositivo' }).expect(200);
            await save({ metricNotes: 'Cambio desde caché', expected: { metricNotes: null } }).expect(409);
            await save({ metricNotes: 'Nota de otro dispositivo', expected: { metricNotes: null } }).expect(200);
        });

        it('deberia rechazar body vacio', async () => {
            const res = await request(app)
                .put(`/api/v1/inspections/${testInspectionId}/execution/summary`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({});

            expect(res.status).toBe(422);
        });
    });

    it('valida los textos nuevos y conserva valores históricos al editar otros campos', async () => {
        const base = `/api/v1/inspections/${testInspectionId}/execution`;
        const auth = `Bearer ${adminToken}`;
        const { body: created } = await request(app).post(`${base}/areas`).set('Authorization', auth).send({ name: 'Área de textos' }).expect(201);
        const areaId = created.data.area.id;
        const newObservation = { areaId, title: 'Hallazgo', severity: 'leve', type: 'otro', syncKey: 'text-limit-example' };
        const addObservation = (data) => request(app).post(`${base}/observations`).set('Authorization', auth).send({ ...newObservation, ...data });
        const valid = 'á'.repeat(499) + '📷';
        const legacy = ' ' + 'á'.repeat(501) + ' ';
        const recommendation = 'r'.repeat(351);
        await addObservation({ description: valid + 'X', recommendation }).expect(422)
            .expect(({ body }) => expect(body.error).toMatchObject({ code: 'REPORT_TEXT_TOO_LONG', details: [
                { field: 'description', limit: 500, excess: 1 }, { field: 'recommendation', limit: 350, excess: 1 }
            ] }));
        const { body: result } = await addObservation({ description: valid }).expect(201);
        const observationId = result.data.observation.id;
        await prisma.inspecciones.inspectionObservation.update({ where: { id: observationId }, data: { description: legacy, recommendation } });
        await addObservation({ description: legacy, recommendation }).expect(201)
            .expect(({ body }) => expect(body.data.observation.description).toBe(legacy));
        const patch = (data) => request(app).put(`${base}/observations/${observationId}`).set('Authorization', auth).send(data);
        await patch({ description: legacy, recommendation, severity: 'media' }).expect(200)
            .expect(({ body }) => expect(body.data.observation).toMatchObject({ description: legacy, recommendation, severity: 'media' }));
        await patch({ description: legacy.trim() + 'X' }).expect(422);
        await patch({ description: valid, expected: { description: legacy } }).expect(200);

        const photo = { type: 'area', areaId, url: 'https://example.test/text-limits.jpg' };
        await request(app).post(`${base}/photos`).set('Authorization', auth).send({ ...photo, caption: 'X'.repeat(251) }).expect(422)
            .expect(({ body }) => expect(body.error).toMatchObject({ code: 'REPORT_TEXT_TOO_LONG', details: [{ field: 'caption', limit: 250 }] }));
        await request(app).post(`${base}/photos`).set('Authorization', auth).send({ ...photo, caption: 'X'.repeat(250) }).expect(201);

        const updateSummary = (data) => request(app).put(`${base}/summary`).set('Authorization', auth).send(data);
        await updateSummary({ generalConclusion: 'C'.repeat(1001), finalRecommendations: 'R'.repeat(1001), metricNotes: 'M'.repeat(1001) })
            .expect(422).expect(({ body }) => expect(body.error.details.map(item => item.field))
                .toEqual(['generalConclusion', 'finalRecommendations', 'metricNotes']));
        const legacyConclusion = 'C'.repeat(1008);
        await prisma.inspecciones.inspectionSummary.update({ where: { inspectionId: testInspectionId }, data: { generalConclusion: legacyConclusion } });
        await updateSummary({ generalConclusion: legacyConclusion, finalRecommendations: 'R'.repeat(1000) }).expect(200)
            .expect(({ body }) => expect(body.data.summary.generalConclusion).toBe(legacyConclusion));
    });

    it('redacta con IA la conclusión que nadie escribió, respeta la revisada y conserva el PDF si la IA falla', async () => {
        const db = prisma.inspecciones;
        const old = { ...config.conclusions };
        Object.assign(config.conclusions, { openRouterEnabled: true, openRouterKey: 'sk-or-clave-ficticia' });
        const written = 'El inmueble tiene correcciones pendientes en las instalaciones sanitarias, porque el drenaje no opera.';
        const fetcher = jest.spyOn(global, 'fetch').mockImplementation(async () => ({ ok: true, json: async () => ({ usage: { cost: 0 },
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ conclusion: written }) } }] }) }));
        const inspection = await db.inspection.create({ data: {
            projectName: 'Prueba privada', clientName: 'Cliente confidencial', address: 'Domicilio confidencial',
            inspectionType: 'general', status: 'en_proceso', scheduledDate: new Date(), inspectorId: testInspectorId,
            createdById: adminUserId, notes: '[department-inspection-meta]\n{"squareMeters":50}\n[/department-inspection-meta]',
        } });
        const url = `/api/v1/inspections/${inspection.id}`;
        const auth = `Bearer ${inspectorToken}`;
        const admin = `Bearer ${adminToken}`;
        const endpoint = `${url}/report/conclusion`;
        try {
            const area = await request(app).post(`${url}/execution/areas`).set('Authorization', auth)
                .send({ name: 'Sala', lengthM: 48, widthM: 1 }).expect(201);
            const areaId = area.body.data.area.id;
            for (const type of ['edificio', 'plano']) await request(app).post(`${url}/execution/photos`).set('Authorization', auth)
                .send({ type, url: `https://example.test/${type}.jpg` }).expect(201);
            const add = (title, description) => request(app).post(`${url}/execution/observations`).set('Authorization', auth)
                .send({ areaId, title, description, type: 'sanitario', severity: 'media' }).expect(201);
            await add('Ajuste pendiente', 'Hay un ajuste pendiente en el registro.');
            const updatedFinding = await add('Drenaje', 'El drenaje no opera. Cliente confidencial.');

            // New inspections start without text; the retired default copied into older ones is not a conclusion.
            const summary = await db.inspectionSummary.findUniqueOrThrow({ where: { inspectionId: inspection.id } });
            expect(summary.generalConclusion).toBeNull();
            const retired = 'Texto por defecto retirado.';
            await prisma.admin.$executeRaw`INSERT INTO admin_settings (key, value, updated_at) VALUES ('default_consideracion', ${retired}, NOW())
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
            require('../services/inspectionExecutionService')._retiredDefaultTextCache = null;
            await db.inspectionSummary.update({ where: { inspectionId: inspection.id }, data: { generalConclusion: retired } });
            const payload = { completionId: randomUUID(), generalConclusion: retired, finalRecommendations: null };
            const close = () => request(app).post(`${url}/execution/complete`).set('Authorization', auth).send(payload).expect(200);
            const first = await close();
            expect(first.body.data.summary.generalConclusion).toContain('Correcciones en instalaciones sanitarias');
            await close();
            expect(fetcher).not.toHaveBeenCalled();
            expect((await request(app).get(endpoint).set('Authorization', auth).expect(200)).body.data.status).toBe('pending');
            const snapshot = () => db.inspection.findUniqueOrThrow({ where: { id: inspection.id } }).then(row => reports.loadSnapshot(row));
            const before = await snapshot();
            await Promise.all([processConclusionDrafts(), processConclusionDrafts()]);
            expect(fetcher).toHaveBeenCalledTimes(1);
            expect(fetcher.mock.calls[0][1].body).not.toContain('confidencial');
            const draft = (await request(app).get(endpoint).set('Authorization', auth).expect(200)).body.data;
            expect(draft).toMatchObject({ status: 'ready', source: 'ai', reviewed: false,
                suggestedConclusion: written, currentConclusion: written });
            const automatic = await snapshot();
            expect(automatic.version).not.toBe(before.version);
            expect(automatic.report.summary.generalConclusion).toBe(written);
            const reviewed = { revision: draft.revision, generalConclusion: 'El revisor confirma que el drenaje requiere corrección.' };
            await request(app).put(endpoint).set('Authorization', auth).send(reviewed).expect(403);
            await request(app).put(endpoint).set('Authorization', admin).send(reviewed).expect(200)
                .expect(({ body }) => expect(body.data.reviewed).toBe(true));
            const after = await snapshot();
            expect(after.version).not.toBe(before.version);
            expect(buildInspectionReportHtml(after.report, { preview: true })).toContain(reviewed.generalConclusion);
            expect(after.report.summary.generalConclusion).toBe(reviewed.generalConclusion);

            await request(app).put(`${url}/execution/observations/${updatedFinding.body.data.observation.id}`).set('Authorization', admin)
                .send({ description: 'Se actualizó la comprobación del drenaje.' }).expect(200);
            await request(app).put(endpoint).set('Authorization', admin).send(reviewed).expect(409);
            expect((await snapshot()).report).not.toHaveProperty('conclusionHighlights');
            await request(app).post(`${endpoint}/prepare`).set('Authorization', admin).expect(202);
            fetcher.mockRejectedValueOnce(new Error('Proveedor sin servicio'));
            await processConclusionDrafts();
            const local = (await request(app).get(endpoint).set('Authorization', admin).expect(200)).body.data;
            expect(local).toMatchObject({ source: 'local', status: 'ready', reviewed: false, canPrepare: false });
            expect(local.highlights).toHaveLength(1);
            await request(app).post(`${endpoint}/prepare`).set('Authorization', admin).expect(200);
            await processConclusionDrafts();
            expect(fetcher).toHaveBeenCalledTimes(2);
            expect((await db.inspectionReportPreparation.findUnique({ where: { inspectionId: inspection.id } })).status).toBe('pending');
        } finally {
            fetcher.mockRestore();
            Object.assign(config.conclusions, old);
            await db.photo.deleteMany({ where: { inspectionId: inspection.id } });
            await db.inspection.delete({ where: { id: inspection.id } });
        }
    });

    it('recalcula Muros y vanos con altas, bajas y cambios al total, sin aceptar una medida manual antigua', async () => {
        const meta = (squareMeters) => `[department-inspection-meta]\n${JSON.stringify({ squareMeters })}\n[/department-inspection-meta]`;
        const inspection = await prisma.inspecciones.inspection.create({ data: {
            projectName: 'Metraje automático', clientName: 'Prueba', address: 'Dirección',
            inspectionType: 'general', status: 'en_proceso', scheduledDate: new Date(),
            inspectorId: testInspectorId, createdById: adminUserId, notes: meta(50)
        } });
        const base = `/api/v1/inspections/${inspection.id}`;
        const auth = `Bearer ${adminToken}`;
        const add = (data) => request(app).post(`${base}/execution/areas`).set('Authorization', auth).send(data).expect(201);
        const current = async () => {
            const { body } = await request(app).get(`${base}/execution`).set('Authorization', auth).expect(200);
            return body.data.areas.filter(area => area.name === 'MUROS Y VANOS');
        };
        const setTotal = (squareMeters) => request(app).put(base).set('Authorization', auth).send({ notes: meta(squareMeters) }).expect(200);
        try {
            const room = await add({ name: 'Sala', lengthM: 43.25, widthM: 1 });
            await add({ name: 'Cochera 1', lengthM: 20, widthM: 1 });
            const [wall] = await current();
            expect(wall).toMatchObject({ calculatedAreaM2: 6.75, measurementMode: 'automatico' });
            const legacy = await add({ name: '  Muros   y  vanos ', lengthM: 46.01, widthM: 1, measurementMode: 'manual', syncKey: 'legacy-wall' });
            expect(legacy.body.data.area.id).toBe(wall.id);
            await request(app).put(`${base}/execution/areas/${wall.id}`).set('Authorization', auth)
                .send({ lengthM: 46.01, widthM: 1, measurementMode: 'manual', notes: 'Comparación' })
                .expect(200).expect(({ body }) => expect(body.data.area).toMatchObject({ calculatedAreaM2: 6.75, notes: 'Comparación' }));
            await request(app).delete(`${base}/execution/areas/${wall.id}`).set('Authorization', auth).expect(422);

            const bedroom = await add({ name: 'Dormitorio' });
            expect(await current()).toMatchObject([{ calculatedAreaM2: null }]);
            await request(app).delete(`${base}/execution/areas/${bedroom.body.data.area.id}`).set('Authorization', auth)
                .query({ expectedUpdatedAt: bedroom.body.data.area.updatedAt }).expect(200);
            await setTotal(43.25);
            expect(await current()).toMatchObject([{ calculatedAreaM2: null }]);
            await setTotal(42);
            expect(await current()).toMatchObject([{ calculatedAreaM2: null }]);
            const saved = await prisma.inspecciones.inspectionArea.findUnique({ where: { id: wall.id } });
            expect(saved.calculatedAreaM2).toBeNull();
            for (const type of ['edificio', 'plano']) {
                await request(app).post(`${base}/execution/photos`).set('Authorization', auth)
                    .send({ type, url: `https://example.test/${type}.jpg`, clientId: `metric-${type}` }).expect(201);
            }
            await request(app).post(`${base}/execution/complete`).set('Authorization', auth)
                .send({ generalConclusion: 'Revisión de metraje' }).expect(422)
                .expect(({ body }) => expect(body.error).toMatchObject({ code: 'WALL_AREA_INCONSISTENT' }));
            await request(app).put(`${base}/execution/areas/${room.body.data.area.id}`).set('Authorization', auth)
                .send({ lengthM: 40 }).expect(200);
            expect(await current()).toMatchObject([{ calculatedAreaM2: 2 }]);
        } finally {
            await prisma.media.photo.deleteMany({ where: { inspectionId: inspection.id } });
            await prisma.inspecciones.inspection.delete({ where: { id: inspection.id } });
        }
    });

    describe('POST /api/v1/inspections/:id/execution/complete', () => {
        it('impide cerrar sin fotos, confirma el cierre una vez y guarda la nota métrica', async () => {
            const inspection = await prisma.inspecciones.inspection.create({
                data: {
                    projectName: 'Cierre sincronizado', clientName: 'Prueba', address: 'Dirección',
                    inspectionType: 'general', status: 'en_proceso', scheduledDate: new Date(),
                    inspectorId: testInspectorId, createdById: adminUserId,
                    notes: '[department-inspection-meta]\n{"squareMeters":50}\n[/department-inspection-meta]'
                }
            });
            const base = `/api/v1/inspections/${inspection.id}`;
            const auth = `Bearer ${inspectorToken}`;
            const closure = {
                completionId: randomUUID(), generalConclusion: 'Conclusión confirmada',
                metricNotes: 'Observación métrica sin ambiente ficticio'
            };
            try {
                await request(app).patch(`${base}/status`).set('Authorization', auth)
                    .send({ status: 'lista_revision' }).expect(400)
                    .expect(({ body }) => expect(body.error.code).toBe('REPORT_PHOTOS_REQUIRED'));
                await request(app).patch(`${base}/status`).set('Authorization', `Bearer ${adminToken}`)
                    .send({ status: 'finalizada' }).expect(400);

                await request(app).post(`${base}/execution/areas`).set('Authorization', auth)
                    .send({ name: 'Sala', lengthM: 47, widthM: 1, syncKey: 'sala-local' }).expect(201);
                for (const type of ['edificio', 'plano']) {
                    await request(app).post(`${base}/execution/photos`).set('Authorization', auth)
                        .send({ type, url: `https://example.test/${type}.jpg`, clientId: `fixture-${type}` }).expect(201);
                }

                const close = () => request(app).post(`${base}/execution/complete`).set('Authorization', auth).send(closure);
                await request(app).post(`${base}/execution/complete`).set('Authorization', auth)
                    .send({ ...closure, metricNotes: 'M'.repeat(1001) }).expect(422)
                    .expect(({ body }) => expect(body.error.code).toBe('REPORT_TEXT_TOO_LONG'));
                const first = await close().expect(200);
                const replay = await close().expect(200);
                expect(first.body.data.inspection.status).toBe('lista_revision');
                expect(first.body.data.summary.metricNotes).toBe(closure.metricNotes);
                expect(replay.body.data.inspection.status).toBe('lista_revision');
                expect(await prisma.inspecciones.inspectionStatusHistory.count({
                    where: { inspectionId: inspection.id, toStatus: 'lista_revision' }
                })).toBe(1);
                expect(await prisma.inspecciones.inspectionObservation.count({
                    where: { inspectionId: inspection.id, createdBy: testInspectorId }
                })).toBe(1);

                const admin = `Bearer ${adminToken}`;
                await request(app).patch(`${base}/status`).set('Authorization', admin)
                    .send({ status: 'finalizada', notifyClient: true }).expect(400)
                    .expect(({ body }) => expect(body.error.code).toBe('CLIENT_EMAIL_REQUIRED'));
                await prisma.inspecciones.inspection.update({ where: { id: inspection.id }, data: { clientEmail: 'recipient@example.test' } });
                await request(app).patch(`${base}/status`).set('Authorization', admin)
                    .send({ status: 'finalizada', notifyClient: true }).expect(200);
                const archive = await prisma.inspecciones.finalInspectionReport.findUnique({ where: { inspectionId: inspection.id } });
                expect(archive.snapshot.summary.metricNotes).toBe(closure.metricNotes);
                expect(archive.deliveryTo).toBe('recipient@example.test');
                await request(app).get(`${base}/report/status`).query({ version: 'f'.repeat(64) })
                    .set('Authorization', admin).expect(409)
                    .expect(({ body }) => expect(body.error.code).toBe('REPORT_VERSION_CHANGED'));
                await request(app).get(`${base}/report/status`).query({ version: archive.version })
                    .set('Authorization', admin).expect(200)
                    .expect(({ body }) => expect(body.data.version).toBe(archive.version));
                const delivery = `${base}/report/delivery`;
                await request(app).get(delivery).set('Authorization', auth).expect(403);
                await request(app).get(delivery).set('Authorization', admin).expect(200)
                    .expect(({ body }) => {
                        expect(body.data).toMatchObject({ status: 'pending', canRetry: false });
                        expect(body.data).not.toHaveProperty('deliveryTo');
                    });
                await request(app).post(`${delivery}/retry`).set('Authorization', admin).expect(409);
                await prisma.inspecciones.finalInspectionReport.update({
                    where: { inspectionId: inspection.id },
                    data: { attempts: 8, lastFailure: 'SMTP_NOT_DELIVERED', nextAttempt: new Date(Date.now() - 1000) }
                });
                await request(app).get(delivery).set('Authorization', admin).expect(200)
                    .expect(({ body }) => expect(body.data).toMatchObject({ status: 'failed', canRetry: true }));
                const retries = await Promise.all([1, 2].map(() =>
                    request(app).post(`${delivery}/retry`).set('Authorization', admin)));
                expect(retries.map(res => res.status).sort()).toEqual([202, 409]);
                const requeued = await prisma.inspecciones.finalInspectionReport.findUnique({ where: { inspectionId: inspection.id } });
                expect(requeued).toMatchObject({ attempts: 0, version: archive.version, snapshot: archive.snapshot });
                await request(app).put(`${base}/execution/summary`).set('Authorization', admin)
                    .send({ metricNotes: 'No debe cambiar' }).expect(400);

                const { makeLink, processFinalReports } = require('../services/finalReportDelivery');
                const fileCache = require('../services/reportFileCache');
                const runtimeConfig = require('../config');
                const linkApp = require('../app');
                const previousUrl = runtimeConfig.urls.backend;
                const previousStorage = runtimeConfig.pdf.storagePath;
                const temporaryStorage = fs.mkdtempSync(path.join(require('os').tmpdir(), 'curiel-final-fixture-'));
                runtimeConfig.urls.backend = 'https://api.example.test';
                runtimeConfig.pdf.storagePath = temporaryStorage;
                let file;
                try {
                    const content = Buffer.from('%PDF-1.7\nDatos sintéticos');
                    file = await fileCache.save(inspection.id, archive.version, 'pdf', content, true);
                    const queueExport = jest.spyOn(require('../services/inspectionReportService'), 'queueExport');
                    try {
                        await request(linkApp).get(`${base}/report`).query({ version: archive.version }).set('Authorization', admin)
                            .expect(200).expect('X-Report-Version', archive.version)
                            .expect(({ body }) => expect(Buffer.from(body)).toEqual(content));
                        expect(queueExport).not.toHaveBeenCalled();
                    } finally { queueExport.mockRestore(); }
                    const expiration = new Date(Date.now() + 60000);
                    await prisma.inspecciones.finalInspectionReport.update({
                        where: { inspectionId: inspection.id }, data: { linkExpires: expiration }
                    });
                    const signed = new URL(makeLink(archive, expiration));
                    await request(linkApp).get(signed.pathname + signed.search).expect(200)
                        .expect('Cache-Control', 'private, no-store')
                        .expect(({ body }) => expect(Buffer.from(body)).toEqual(content));
                    await request(linkApp).get(signed.pathname + '?token=alterado').expect(404);
                    const expired = new URL(makeLink(archive, new Date(Date.now() - 60000)));
                    await request(linkApp).get(expired.pathname + expired.search).expect(404);
                    await request(linkApp).get(signed.pathname).expect(404);

                    const smtp = jest.spyOn(require('../services/emailService'), 'sendEmail')
                        .mockResolvedValue({ success: true });
                    try {
                        await Promise.all([processFinalReports(), processFinalReports()]);
                        expect(smtp).toHaveBeenCalledTimes(1);
                        expect(smtp.mock.calls[0][0].to).toBe('recipient@example.test');
                        expect(smtp.mock.calls[0][0].subject).toBe('Tu informe de inspección TuDepaCheck');
                        await request(app).get(delivery).set('Authorization', admin).expect(200)
                            .expect(({ body }) => expect(body.data).toMatchObject({ status: 'sent', canRetry: false }));
                        await request(linkApp).get(signed.pathname + signed.search).expect(404);
                        await request(app).post(`${delivery}/retry`).set('Authorization', admin).expect(409);
                    } finally { smtp.mockRestore(); }
                } finally {
                    runtimeConfig.urls.backend = previousUrl;
                    runtimeConfig.pdf.storagePath = previousStorage;
                    if (file) fs.unlinkSync(file);
                }
            } finally {
                await prisma.inspecciones.finalInspectionReport.deleteMany({ where: { inspectionId: inspection.id } });
                await prisma.media.photo.deleteMany({ where: { inspectionId: inspection.id } });
                await prisma.inspecciones.inspection.delete({ where: { id: inspection.id } });
            }
        });

        it('deberia rechazar completar sin areas', async () => {
            const inspection = await prisma.inspecciones.inspection.create({
                data: {
                    projectName: 'No Areas Test',
                    clientName: 'Test',
                    address: 'Address',
                    inspectionType: 'general',
                    status: 'en_proceso',
                    scheduledDate: new Date(Date.now() + 86400000),
                    inspectorId: testInspectorId,
                    createdById: adminUserId
                }
            });

            const res = await request(app)
                .post(`/api/v1/inspections/${inspection.id}/execution/complete`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({});

            expect(res.status).toBe(400);

            await prisma.inspecciones.inspection.deleteMany({ where: { id: inspection.id } }).catch(() => {});
        });
    });

    it('una edición offline desactualizada no sobrescribe áreas ni observaciones; un reintento igual sí se confirma', async () => {
        const base = `/api/v1/inspections/${testInspectionId}/execution`;
        const auth = `Bearer ${adminToken}`;
        const { body: created } = await request(app).post(`${base}/areas`).set('Authorization', auth)
            .send({ name: 'SALA CONFLICTO OFFLINE', lengthM: 4, widthM: 3 }).expect(201);
        const areaId = created.data.area.id;
        const updateArea = (body) => request(app).put(`${base}/areas/${areaId}`).set('Authorization', auth).send(body);
        await updateArea({ lengthM: 5, expected: { lengthM: 4 } }).expect(200);
        await updateArea({ lengthM: 6, notes: 'Texto que no debe aplicarse', expected: { lengthM: 4, notes: null } })
            .expect(409).expect(({ body }) => expect(body.error.code).toBe('EXECUTION_EDIT_CONFLICT'));
        await updateArea({ lengthM: 5, expected: { lengthM: 4 } }).expect(200);
        await updateArea({ notes: 'Cambio independiente', expected: { notes: null } }).expect(200);
        const { body: obs } = await request(app).post(`${base}/observations`).set('Authorization', auth)
            .send({ areaId, title: 'Hallazgo de prueba', description: 'Texto base', severity: 'leve', type: 'otro' }).expect(201);
        const updateObservation = (body) => request(app).put(`${base}/observations/${obs.data.observation.id}`).set('Authorization', auth).send(body);
        await updateObservation({ description: 'Servidor primero', expected: { description: 'Texto base' } }).expect(200);
        await updateObservation({ description: 'Cambio offline', expected: { description: 'Texto base' } }).expect(409);
        await updateObservation({ description: 'Servidor primero', expected: { description: 'Texto base' } }).expect(200);
        const saved = await prisma.inspecciones.inspectionArea.findUnique({ where: { id: areaId } });
        expect(Number(saved.lengthM)).toBe(5);
        expect(saved.notes).toBe('Cambio independiente');
        const latest = await prisma.inspecciones.inspectionObservation.findUnique({ where: { id: obs.data.observation.id } });
        expect(latest.description).toBe('Servidor primero');
    });

    it('los reintentos concurrentes mantienen el mismo ambiente, observación y foto', async () => {
        const base = `/api/v1/inspections/${testInspectionId}/execution`;
        const auth = `Bearer ${inspectorToken}`;
        const createArea = () => request(app).post(`${base}/areas`).set('Authorization', auth)
            .send({ name: 'Ambiente idempotente', syncKey: 'repeat-area' }).expect(201);
        const [areaA, areaB] = await Promise.all([createArea(), createArea()]);
        const areaId = areaA.body.data.area.id;
        expect(areaB.body.data.area.id).toBe(areaId);
        const createObservation = () => request(app).post(`${base}/observations`).set('Authorization', auth)
            .send({ areaId, syncKey: 'repeat-observation', title: 'Prueba de evidencia', severity: 'leve', type: 'otro' }).expect(201);
        const [obsA, obsB] = await Promise.all([createObservation(), createObservation()]);
        const observationId = obsA.body.data.observation.id;
        expect(obsB.body.data.observation.id).toBe(observationId);

        const url = 'https://example.test/reintentada.jpg';
        const upload = (clientId, associatedArea = areaId) => request(app).post(`${base}/photos`).set('Authorization', auth)
            .send({ type: 'observacion', areaId: associatedArea, observationId, url, clientId });
        const [photoA, photoB, duplicate] = await Promise.all([
            upload('repeat-photo').expect(201), upload('repeat-photo').expect(201), upload('repeat-content').expect(201)
        ]);
        expect(photoA.body.data.photo.id).toBe(photoB.body.data.photo.id);
        expect(photoA.body.data.photo.id).toBe(duplicate.body.data.photo.id);
        expect(await prisma.media.photo.count({ where: { inspectionId: testInspectionId, observationId, url } })).toBe(1);
        await upload('different-area', testAreaId).expect(400);
    });

    it('la migración conserva filas históricas duplicadas y fija una clave de reintento', async () => {
        const databaseUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_AUTH;
        const client = new Client({ connectionString: sanitizeDatabaseUrl(databaseUrl), ssl: resolveSsl(databaseUrl) });
        await client.connect();
        try {
            await client.query(`
                SET search_path TO pg_temp;
                CREATE TEMP TABLE photos (
                    id INT PRIMARY KEY, inspection_id UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL,
                    client_id VARCHAR(64)
                );
                INSERT INTO photos (id, inspection_id, created_at, client_id) VALUES
                    (1, 'a0000000-0000-0000-0000-000000000001', '2026-01-01', 'historic'),
                    (2, 'a0000000-0000-0000-0000-000000000001', '2026-01-02', 'historic');
            `);
            const sql = fs.readFileSync(path.join(__dirname, '../../scripts/sql-fixes/phase2-execution-sync.sql'), 'utf8');
            await client.query(sql);
            await client.query(sql);
            const { rows } = await client.query('SELECT id, upload_key FROM photos ORDER BY id');
            expect(rows).toEqual([{ id: 1, upload_key: 'historic' }, { id: 2, upload_key: null }]);
            await expect(client.query(`
                INSERT INTO photos (id, inspection_id, created_at, upload_key)
                VALUES (3, 'a0000000-0000-0000-0000-000000000001', NOW(), 'historic')
            `)).rejects.toMatchObject({ code: '23505' });
        } finally {
            await client.end();
        }
    });

    describe('RBAC - inspector permissions', () => {
        it('inspector asignado puede ver ejecucion', async () => {
            const res = await request(app)
                .get(`/api/v1/inspections/${testInspectionId}/execution`)
                .set('Authorization', `Bearer ${inspectorToken}`);

            expect(res.status).toBe(200);
        });

        it('inspector asignado puede crear area', async () => {
            const res = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas`)
                .set('Authorization', `Bearer ${inspectorToken}`)
                .send({ name: 'Area Inspector Test' });

            expect(res.status).toBe(201);
        });
    });

    describe('DELETE /api/v1/inspections/:id/execution/areas/:areaId', () => {
        it('deberia eliminar area sin datos asociados', async () => {
            const createRes = await request(app)
                .post(`/api/v1/inspections/${testInspectionId}/execution/areas`)
                .set('Authorization', `Bearer ${adminToken}`)
                .send({ name: 'Area Para Eliminar' });

            const { id: areaId, updatedAt } = createRes.body.data.area;

            await request(app).delete(`/api/v1/inspections/${testInspectionId}/execution/areas/${areaId}`)
                .set('Authorization', `Bearer ${adminToken}`).expect(409);
            const res = await request(app)
                .delete(`/api/v1/inspections/${testInspectionId}/execution/areas/${areaId}`)
                .query({ expectedUpdatedAt: updatedAt })
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
        });

        it('deberia rechazar eliminar area con observaciones', async () => {
            const area = await prisma.inspecciones.inspectionArea.findUnique({ where: { id: testAreaId } });
            const res = await request(app)
                .delete(`/api/v1/inspections/${testInspectionId}/execution/areas/${testAreaId}`)
                .query({ expectedUpdatedAt: area.updatedAt.toISOString() })
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(400);
        });

        it('deberia retornar 404 para area inexistente', async () => {
            const fakeAreaId = '00000000-0000-0000-0000-000000000000';
            const res = await request(app)
                .delete(`/api/v1/inspections/${testInspectionId}/execution/areas/${fakeAreaId}`)
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(404);
        });
    });

    describe('DELETE /api/v1/inspections/:id/execution/observations/:observationId', () => {
        it('protege una observación editada y permite confirmar el borrado de la versión actual', async () => {
            const before = await prisma.inspecciones.inspectionObservation.findUnique({ where: { id: testObservationId } });
            const changed = await prisma.inspecciones.inspectionObservation.update({
                where: { id: testObservationId },
                data: { description: 'Revisión desde otro dispositivo', updatedAt: new Date(before.updatedAt.getTime() + 1000) }
            });
            await request(app).delete(`/api/v1/inspections/${testInspectionId}/execution/observations/${testObservationId}`)
                .set('Authorization', `Bearer ${inspectorToken}`).query({ expectedUpdatedAt: before.updatedAt.toISOString() })
                .expect(409).expect(({ body }) => expect(body.error.code).toBe('EXECUTION_EDIT_CONFLICT'));
            expect(await prisma.inspecciones.inspectionObservation.findUnique({ where: { id: testObservationId } }))
                .toMatchObject({ description: changed.description });
            const res = await request(app)
                .delete(`/api/v1/inspections/${testInspectionId}/execution/observations/${testObservationId}`)
                .query({ expectedUpdatedAt: changed.updatedAt.toISOString() })
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(200);
            expect(res.body.success).toBe(true);
            testObservationId = null;
        });

        it('deberia retornar 404 para observacion inexistente', async () => {
            const fakeObsId = '00000000-0000-0000-0000-000000000000';
            const res = await request(app)
                .delete(`/api/v1/inspections/${testInspectionId}/execution/observations/${fakeObsId}`)
                .set('Authorization', `Bearer ${adminToken}`);

            expect(res.status).toBe(404);
        });
    });
    it('protege también el borrado de fotos desde una versión desactualizada', async () => {
        const auth = `Bearer ${adminToken}`;
        const created = await request(app).post(`/api/v1/inspections/${testInspectionId}/execution/photos`)
            .set('Authorization', auth).send({ type: 'edificio', url: 'https://example.test/delete-revision.jpg' }).expect(201);
        const photo = created.body.data.photo;
        const edited = await prisma.media.photo.update({
            where: { id: photo.id },
            data: { caption: 'Pie editado', updatedAt: new Date(Date.parse(photo.updatedAt) + 1000) },
        });
        await request(app).delete(`/api/v1/photos/${photo.id}`).set('Authorization', auth)
            .query({ expectedUpdatedAt: photo.updatedAt }).expect(409);
        await request(app).delete(`/api/v1/photos/${photo.id}`).set('Authorization', auth)
            .query({ expectedUpdatedAt: edited.updatedAt.toISOString() }).expect(200);
    });
});

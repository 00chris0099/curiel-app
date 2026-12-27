const request = require('supertest');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { prisma, connectAll, disconnectAll } = require('../lib/databases');
const { sendEmail } = require('../services/emailService');
const { processNotificationEmails } = require('../services/notificationEmailQueue');

jest.mock('../services/emailService', () => ({
    ...jest.requireActual('../services/emailService'),
    sendEmail: jest.fn().mockResolvedValue({ success: true })
}));

const api = '/api/v1';
let app;
let first;
let second;
const bearer = (user) => `Bearer ${jwt.sign({ userId: user.id }, config.jwt.secret)}`;

beforeAll(async () => {
    await connectAll();
    app = require('../app');
    const passwordHash = await bcrypt.hash('TestAccount123*', 4);
    const role = await prisma.auth.role.upsert({
        where: { name: 'inspector' }, create: { name: 'inspector' }, update: {}
    });
    [first, second] = await Promise.all(['A', 'B'].map((name) => prisma.auth.user.create({
        data: { fullName: `Usuario de prueba ${name}`, email: `${randomUUID()}@example.com`, passwordHash,
            roles: { create: { roleId: role.id } } }
    })));
});

afterAll(async () => {
    const ids = [first?.id, second?.id].filter(Boolean);
    if (ids.length) {
        await prisma.notificaciones.notification.deleteMany({ where: { userId: { in: ids } } });
        await prisma.notificaciones.notificationPreference.deleteMany({ where: { userId: { in: ids } } });
        await prisma.notificaciones.pushToken.deleteMany({ where: { userId: { in: ids } } });
        await prisma.auth.passwordResetToken.deleteMany({ where: { userId: { in: ids } } });
        await prisma.auth.refreshToken.deleteMany({ where: { userId: { in: ids } } });
        await prisma.auth.userRole.deleteMany({ where: { userId: { in: ids } } });
        await prisma.auth.user.deleteMany({ where: { id: { in: ids } } });
    }
    await disconnectAll();
});

test('solo el destinatario marca su notificación y una sesión normal no accede a rutas internas', async () => {
    const notification = await prisma.notificaciones.notification.create({
        data: { userId: first.id, type: 'test', title: 'Notificación generada en pruebas', message: 'Contenido ficticio' }
    });
    await request(app).get(`${api}/notifications?page=NaN`).set('Authorization', bearer(first)).expect(422);
    await request(app).post(`${api}/notifications/internal/bulk`).set('Authorization', bearer(first)).send({
        userIds: [second.id], type: 'test', title: 'No se envía', message: 'Datos ficticios'
    }).expect(404);
    await request(app).get(`${api}/inspections/internal/upcoming`).set('Authorization', bearer(first)).expect(404);
    await request(app).get(`${api}/inspections/internal/overdue`).set('Authorization', bearer(first)).expect(404);
    await request(app).put(`${api}/notifications/${notification.id}/read`).set('Authorization', bearer(second)).expect(404);
    const count = await request(app).get(`${api}/notifications/unread-count`).set('Authorization', bearer(first)).expect(200);
    expect(count.body.data.unreadCount).toBe(1);
    await request(app).put(`${api}/notifications/${notification.id}/read`).set('Authorization', bearer(first)).expect(200);
    const updated = await prisma.notificaciones.notification.findUnique({ where: { id: notification.id } });
    expect(updated.readAt).not.toBeNull();
});

test('solo se desactiva el push token de la propia cuenta', async () => {
    const token = `fixture-${randomUUID()}`;
    await prisma.notificaciones.pushToken.create({ data: { userId: first.id, platform: 'android', token } });
    await request(app).delete(`${api}/notifications/push-token`).set('Authorization', bearer(second)).send({ token }).expect(200);
    expect((await prisma.notificaciones.pushToken.findUnique({ where: { token } })).isActive).toBe(true);
    await request(app).delete(`${api}/notifications/push-token`).set('Authorization', bearer(first)).send({ token }).expect(200);
    expect((await prisma.notificaciones.pushToken.findUnique({ where: { token } })).isActive).toBe(false);
});

test('un rechazo de credenciales pospone una notificación sin gastar su último intento', async () => {
    await prisma.notificaciones.notificationPreference.upsert({
        where: { userId: first.id }, create: { userId: first.id, emailEnabled: true }, update: { emailEnabled: true },
    });
    // Other test files leave queued emails in this shared database; one of them would take the simulated rejection.
    await prisma.notificaciones.notification.updateMany({ where: { emailNextAttempt: { not: null } }, data: { emailNextAttempt: null } });
    const now = new Date();
    const job = await prisma.notificaciones.notification.create({ data: {
        userId: first.id, type: 'test', title: 'Correo ficticio', message: 'No se envía por Internet',
        emailAttempts: 7, emailNextAttempt: now,
    } });
    sendEmail.mockResolvedValueOnce({ success: false, code: 'SMTP_AUTH_FAILED' });
    await processNotificationEmails(now);
    const stored = await prisma.notificaciones.notification.findUnique({ where: { id: job.id } });
    expect(stored.emailAttempts).toBe(7);
    expect(stored.sentAt).toBeNull();
    expect(stored.emailNextAttempt.getTime() - now.getTime()).toBeGreaterThanOrEqual(30 * 60_000);
    await processNotificationEmails(stored.emailNextAttempt);
    expect((await prisma.notificaciones.notification.findUnique({ where: { id: job.id } })).sentAt).not.toBeNull();
});

test('el enlace de recuperación solo cambia la contraseña una vez y revoca tokens previos', async () => {
    const before = await request(app).post(`${api}/auth/login`).send({ email: second.email, password: 'TestAccount123*' }).expect(200);
    const known = await request(app).post(`${api}/auth/forgot-password`).send({ email: second.email }).expect(200);
    const unknown = await request(app).post(`${api}/auth/forgot-password`).send({ email: 'unknown@example.com' }).expect(200);
    expect(known.body).toEqual(unknown.body);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const reset = await prisma.auth.passwordResetToken.findFirst({ where: { userId: second.id, usedAt: null } });
    const change = () => request(app).post(`${api}/auth/reset-password`).send({ token: reset.token, newPassword: 'NewFixture123*' });
    const results = await Promise.all([change(), change()]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400]);
    await request(app).post(`${api}/auth/refresh`).send({ refreshToken: before.body.data.refreshToken }).expect(401);
    await request(app).post(`${api}/auth/login`).send({ email: second.email, password: 'NewFixture123*' }).expect(200);
});

if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const bcrypt = require('bcryptjs');
const { prisma, disconnectAll } = require('../src/lib/databases');

const roles = {
    admin: 'Administrador del sistema con acceso completo',
    supervisor: 'Supervisa inspecciones y genera evaluaciones',
    arquitecto: 'Arquitecto que revisa y aprueba informes',
    inspector: 'Inspector que realiza inspecciones en campo',
};

async function seed() {
    const db = prisma.auth;
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (Boolean(email) !== Boolean(password)) throw new Error('Configura ambas variables BOOTSTRAP_ADMIN_* o ninguna');
    if (password && (password.length < 16 || Buffer.byteLength(password) > 72 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
        throw new Error('Bootstrap requiere correo válido y contraseña de al menos 16 caracteres y máximo 72 bytes');
    }
    await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(721604185)::text`;
        let adminRole;
        for (const [name, description] of Object.entries(roles)) {
            const role = await tx.role.upsert({ where: { name }, create: { name, description }, update: {} });
            if (name === 'admin') adminRole = role;
        }
        if (!email) return;
        const existingAdmin = await tx.user.findFirst({ where: { isActive: true, isMasterAdmin: true } });
        if (existingAdmin) return; // Nunca modificar ni promover un usuario que ya existe.
        if (await tx.user.findUnique({ where: { email } })) throw new Error('El correo de bootstrap ya pertenece a un usuario');
        const user = await tx.user.create({ data: {
            email, fullName: 'Administrador CURIEL', passwordHash: await bcrypt.hash(password, 12),
            isMasterAdmin: true, isActive: true
        } });
        await tx.userRole.create({ data: { userId: user.id, roleId: adminRole.id } });
        console.log('[seed] Administrador inicial creado. Retira las variables de bootstrap.');
    });
    console.log('[seed] Roles verificados');
}

seed().catch(error => {
    console.error('[seed] Inicio detenido:', error.code || error.message);
    process.exitCode = 1;
}).finally(disconnectAll);

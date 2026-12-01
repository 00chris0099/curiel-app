// La contraseña no se pasa en la línea de comandos ni se escribe en el registro.
if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const bcrypt = require('bcryptjs');
const { prisma, disconnectAll } = require('../src/lib/databases');

async function changePassword() {
    const email = process.argv[2]?.trim().toLowerCase();
    const password = process.env.CURIEL_NEW_PASSWORD;
    if (!email || !password || password.length < 16 || Buffer.byteLength(password) > 72) {
        throw new Error('Indica el correo y CURIEL_NEW_PASSWORD (mínimo 16 caracteres, máximo 72 bytes)');
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.auth.$transaction(async tx => {
        const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
        if (!user) throw new Error('Usuario no encontrado');
        await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
        await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    console.log('Contraseña actualizada y sesiones de renovación revocadas');
}

changePassword().catch(error => {
    console.error('No se cambió la contraseña:', error.code || error.message);
    process.exitCode = 1;
}).finally(disconnectAll);

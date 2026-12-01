const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { createPool } = require('./dbConnection');

function resolveDatabaseUrl() {
    if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
    throw new Error('No se encontró DATABASE_URL para la base PostgreSQL unificada');
}

function createClient(databaseUrl) {
    // createPool sanea la URL (quita sslmode para pg >= 8.13) y resuelve SSL
    const pool = createPool(databaseUrl);
    const adapter = new PrismaPg(pool);
    return new PrismaClient({
        adapter,
        log: process.env.NODE_ENV === 'development'
            ? ['error', 'warn']
            : ['error'],
    });
}

/**
 * Un solo PrismaClient para la base de datos UNIFICADA, expuesto bajo los
 * nombres de los antiguos microservicios para que todo el código existente
 * (prisma.auth.user, prisma.inspecciones.inspection, prisma.media.photo,
 * prisma.admin.*, prisma.notificaciones.*, prisma.alertas.*,
 * prisma.auditoria.*) siga funcionando sin cambios.
 *
 * Los nombres de modelos NO colisionan entre módulos (el schema unificado
 * prisma/schema.prisma define cada modelo una sola vez).
 */
let prisma;

if (process.env.NODE_ENV === 'production') {
    const client = createClient(resolveDatabaseUrl());
    prisma = {
        auth: client,
        inspecciones: client,
        media: client,
        admin: client,
        notificaciones: client,
        alertas: client,
        auditoria: client,
    };
} else {
    if (!global.__prismaInstances) {
        const client = createClient(resolveDatabaseUrl());
        global.__prismaInstances = {
            auth: client,
            inspecciones: client,
            media: client,
            admin: client,
            notificaciones: client,
            alertas: client,
            auditoria: client,
        };
    }
    prisma = global.__prismaInstances;
}

async function connectAll() {
    await prisma.auth.$connect();
}

async function disconnectAll() {
    await prisma.auth.$disconnect();
}

module.exports = { prisma, connectAll, disconnectAll };

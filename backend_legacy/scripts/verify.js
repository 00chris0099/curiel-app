#!/usr/bin/env node
// Verificación sin escrituras de la base unificada que consume el servidor.
if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const { Client } = require('pg');
const { verifyColumns } = require('./migrate-all');
const { sanitizeDatabaseUrl, resolveSsl } = require('../src/lib/dbConnection');

async function verify() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('Define DATABASE_URL para la base unificada');
    const client = new Client({
        connectionString: sanitizeDatabaseUrl(url), ssl: resolveSsl(url), connectionTimeoutMillis: 10000,
    });
    await client.connect();
    try {
        await verifyColumns(client);
        console.log('[verify] Esquema unificado disponible');
    } finally {
        await client.end();
    }
}

verify().catch(error => {
    console.error('[verify] No se pudo verificar la instalación:', error.code || error.message);
    process.exitCode = 1;
});

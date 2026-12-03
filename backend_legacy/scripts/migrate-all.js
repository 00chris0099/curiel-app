// One PostgreSQL database. No statement is skipped and failed changes are rolled back.
if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const { Prisma } = require('@prisma/client');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Client } = require('pg');
const { sanitizeDatabaseUrl, resolveSsl } = require('../src/lib/dbConnection');

const root = path.resolve(__dirname, '..');
const history = 'curiel_schema_changes';
const baselineFile = path.join(root, 'scripts', 'sql-fixes', 'baseline-unified-20261130.sql');
const additive = [
    'prisma/migrations/20260622_add_api_keys/migration.sql',
    'prisma/migrations/20260724_add_admin_settings/migration.sql',
    'scripts/sql-fixes/fix-cache-columns.sql',
    'scripts/sql-fixes/fix-photo-dedup-and-main.sql',
    'scripts/sql-fixes/phase2-execution-sync.sql',
    'scripts/sql-fixes/seed-default-consideracion.sql',
    'prisma/migrations/20261130_native_reports/migration.sql',
    'prisma/migrations/20261130_native_reminders/migration.sql',
    'prisma/migrations/20261130_notification_email_queue/migration.sql',
    'prisma/migrations/20261130_client_status_email/migration.sql',
    'prisma/migrations/20261201_observation_originals/migration.sql',
    'prisma/migrations/20261201_report_preparation/migration.sql',
    'prisma/migrations/20261201_report_reissues/migration.sql',
    'prisma/migrations/20261202_wall_measurement_mode/migration.sql',
    'prisma/migrations/20261202_inspection_conclusion_drafts/migration.sql',
];

async function verifyColumns(client) {
    const expected = Prisma.dmmf.datamodel.models.flatMap(model => model.fields
        .filter(field => field.kind !== 'object')
        .map(field => (model.dbName || model.name) + '.' + (field.dbName || field.name)));
    if (!expected.length) throw new Error('No se pudo leer el esquema esperado');
    const { rows } = await client.query(
        'SELECT table_name || \'.\' || column_name AS column FROM information_schema.columns WHERE table_schema = current_schema()'
    );
    const found = new Set(rows.map(row => row.column));
    const missing = expected.filter(name => !found.has(name));
    if (missing.length) throw new Error('Esquema incompleto; faltan: ' + missing.join(', '));
}

async function migrate(databaseUrl = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL) {
    if (!databaseUrl) throw new Error('Define DATABASE_URL para la base unificada');
    const client = new Client({
        connectionString: sanitizeDatabaseUrl(databaseUrl), ssl: resolveSsl(databaseUrl), connectionTimeoutMillis: 10000
    });
    await client.connect();
    try {
        await client.query('BEGIN');
        await client.query("SET LOCAL lock_timeout = '45s'");
        await client.query("SET LOCAL statement_timeout = '120s'");
        await client.query('SELECT pg_advisory_xact_lock(721604184)');
        const { rows: [state] } = await client.query(
            "SELECT to_regclass('users') IS NOT NULL AS existing_users, to_regclass('inspections') IS NOT NULL AS existing_inspections"
        );
        if (!state.existing_users && !state.existing_inspections) {
            const { rowCount } = await client.query(
                "SELECT 1 FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' LIMIT 1");
            if (rowCount) throw new Error('La base no está vacía y no coincide con el esquema unificado');
            await client.query(fs.readFileSync(baselineFile, 'utf8'));
            console.log('[migrate] Esquema inicial generado');
        } else if (!state.existing_users || !state.existing_inspections) {
            throw new Error('Base parcial: se requieren users e inspections en el mismo esquema');
        }
        await client.query(`CREATE TABLE IF NOT EXISTS ${history} (
            name text PRIMARY KEY, checksum varchar(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
        )`);
        for (const file of additive) {
            const sql = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
            const checksum = createHash('sha256').update(sql).digest('hex');
            const { rows: [previous] } = await client.query(`SELECT checksum FROM ${history} WHERE name = $1`, [file]);
            if (previous) {
                if (previous.checksum !== checksum) throw new Error('Cambió una migración ya aplicada: ' + file);
                continue;
            }
            await client.query(sql);
            await client.query(`INSERT INTO ${history}(name, checksum) VALUES ($1, $2)`, [file, checksum]);
            console.log('[migrate] Preparada: ' + file);
        }
        await verifyColumns(client);
        await client.query('COMMIT');
        console.log('[migrate] Base unificada verificada');
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        await client.end();
    }
}

if (require.main === module) migrate().catch(error => {
    console.error('[migrate] Migración detenida:', error.code || error.message);
    process.exitCode = 1;
});

module.exports = { migrate, verifyColumns };

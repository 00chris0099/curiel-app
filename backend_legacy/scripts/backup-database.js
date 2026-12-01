if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { resolveSsl } = require('../src/lib/dbConnection');

function run(command, args, env) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
        child.once('error', error => reject(new Error(command + ' no disponible: ' + error.code)));
        child.once('exit', (code, signal) => code === 0
            ? resolve() : reject(new Error(command + ' falló (' + (signal || code) + ')')));
    });
}

async function backup() {
    const rawUrl = process.env.BACKUP_DATABASE_URL || process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
    const destination = process.env.BACKUP_PATH;
    if (!rawUrl || !destination || !path.isAbsolute(destination) || destination === path.parse(destination).root) {
        throw new Error('Define una URL de PostgreSQL y BACKUP_PATH como directorio dedicado y absoluto');
    }
    const url = new URL(rawUrl);
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (/^PG/i.test(key) || /DATABASE_URL|DATABASE_MIGRATION_URL|BACKUP_DATABASE_URL/i.test(key)) delete env[key];
    }
    env.PGHOST = url.hostname.replace(/^\[|\]$/g, '');
    env.PGPORT = url.port || '5432';
    env.PGUSER = decodeURIComponent(url.username);
    env.PGPASSWORD = decodeURIComponent(url.password);
    env.PGDATABASE = decodeURIComponent(url.pathname.slice(1));
    if (!env.PGUSER || !env.PGDATABASE) throw new Error('La URL debe incluir el usuario y la base de datos');
    env.PGCONNECT_TIMEOUT = '10';
    env.PGSSLMODE = resolveSsl(rawUrl) ? 'verify-full' : 'disable';
    if (process.env.DATABASE_BACKUP_CA_FILE) env.PGSSLROOTCERT = process.env.DATABASE_BACKUP_CA_FILE;
    else if (env.PGSSLMODE === 'verify-full') env.PGSSLROOTCERT = 'system';

    await fs.mkdir(destination, { recursive: true, mode: 0o700 });
    const filename = 'curiel-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.dump';
    const output = path.join(destination, filename);
    const temporary = output + '.partial';
    try {
        await fs.writeFile(temporary, '', { flag: 'wx', mode: 0o600 });
        await run('pg_dump', ['--no-password', '--format=custom', '--file', temporary], env);
        if (!(await fs.stat(temporary)).size) throw new Error('Copia vacía');
        await run('pg_restore', ['--list', temporary], env);
        await fs.rename(temporary, output);
        console.log('[backup] Copia verificada: ' + filename);
        return output;
    } finally {
        await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
}

if (require.main === module) backup().catch(error => {
    console.error('[backup] No se publicó ninguna copia:', error.message);
    process.exitCode = 1;
});

module.exports = { backup };

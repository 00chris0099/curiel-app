const { Pool } = require('pg');

function sanitizeDatabaseUrl(url) {
    if (!url) return url;
    const parsed = new URL(url);
    for (const param of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'ssl', 'uselibpqcompat']) {
        parsed.searchParams.delete(param);
    }
    return parsed.toString();
}

function resolveSsl(databaseUrl) {
    const parsed = new URL(databaseUrl);
    const mode = parsed.searchParams.get('sslmode');
    const flag = process.env.DATABASE_SSL?.toLowerCase();
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (['false', '0', 'no', 'off'].includes(flag) || mode === 'disable') {
        if (process.env.NODE_ENV === 'production' && !local && process.env.DATABASE_ALLOW_PRIVATE_PLAINTEXT !== 'true') {
            throw new Error('La base remota requiere TLS, salvo red privada aprobada explícitamente');
        }
        return false;
    }
    if (!local || ['true', '1', 'yes', 'on'].includes(flag) || (mode && mode !== 'disable')) {
        return {
            rejectUnauthorized: true,
            ...(process.env.DATABASE_CA_CERT ? { ca: process.env.DATABASE_CA_CERT.replace(/\\n/g, '\n') } : {})
        };
    }
    return false;
}

function createPool(databaseUrl) {
    return new Pool({
        connectionString: sanitizeDatabaseUrl(databaseUrl),
        ssl: resolveSsl(databaseUrl),
        connectionTimeoutMillis: 10000
    });
}

module.exports = { sanitizeDatabaseUrl, resolveSsl, createPool };

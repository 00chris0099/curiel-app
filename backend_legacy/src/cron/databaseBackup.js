const cron = require('node-cron');
const logger = require('../utils/logger');
const { backup } = require('../../scripts/backup-database');

function startDatabaseBackups() {
    const schedule = process.env.BACKUP_SCHEDULE;
    if (!schedule) return;
    if (!process.env.BACKUP_PATH || !cron.validate(schedule)) {
        logger.error('Copias automáticas deshabilitadas: revisa BACKUP_PATH y BACKUP_SCHEDULE');
        return;
    }
    return cron.schedule(schedule, async () => {
        try { await backup(); } catch (error) {
            logger.error('Falló la copia automática; no se publicó una copia parcial', { code: error.code });
        }
    }, { timezone: 'America/Lima', noOverlap: true });
}

module.exports = { startDatabaseBackups };

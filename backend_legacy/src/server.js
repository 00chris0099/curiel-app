if (process.env.NODE_ENV !== 'test') require('dotenv').config();
const config = require('./config');
const { initSentry } = require('./utils/sentry');
const { connectAll, disconnectAll } = require('./lib/databases');
const { initRedis, closeRedis } = require('./utils/cache');
const app = require('./app');
const logger = require('./utils/logger');
const { closeSharedBrowser } = require('./services/inspectionReportService');
const { startReportPreparation, stopReportPreparation } = require('./services/reportPreparation');
const { startConclusionDrafts, stopConclusionDrafts } = require('./services/inspectionConclusionService');

initSentry();

const PORT = config.server.port;

const startServer = async () => {
    try {
        await connectAll();
        logger.info('Todas las bases de datos conectadas exitosamente');

        initRedis();
        if (config.server.env !== 'test') startReportPreparation();
        if (config.server.env !== 'test') startConclusionDrafts();

        if (config.server.env === 'production') {
            const { startFinalReportDelivery } = require('./services/finalReportDelivery');
            startFinalReportDelivery();
            const { startNotificationEmailQueue } = require('./services/notificationEmailQueue');
            startNotificationEmailQueue();
            const { startInspectionReminders } = require('./cron/inspectionReminders');
            startInspectionReminders();

            const { startWeeklyEvaluation } = require('./cron/weeklyEvaluation');
            startWeeklyEvaluation();
            const { startDatabaseBackups } = require('./cron/databaseBackup');
            startDatabaseBackups();
        }

        app.listen(PORT, () => {
            logger.info(`CURIEL API Server iniciado`, {
                env: config.server.env,
                port: PORT,
                url: `http://localhost:${PORT}`
            });
        });
    } catch (error) {
        logger.error('Error al iniciar el servidor', { error: error.message, stack: error.stack });
        process.exit(1);
    }
};

const gracefulShutdown = async (signal) => {
    logger.info(`${signal} received, shutting down gracefully`);
    stopReportPreparation();
    stopConclusionDrafts();
    await closeSharedBrowser();
    await disconnectAll();
    await closeRedis();
    process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startServer();

const cron = require('node-cron');
const { prisma } = require('../lib/databases');
const evaluationService = require('../services/evaluationService');
const logger = require('../utils/logger');

const previousLimaWeek = (now = new Date()) => {
    const lima = new Date(now.getTime() - 5 * 3600_000);
    lima.setUTCHours(0, 0, 0, 0);
    const monday = lima.getTime() - ((lima.getUTCDay() + 6) % 7) * 86400_000 + 5 * 3600_000;
    return { weekStart: new Date(monday - 7 * 86400_000), weekEnd: new Date(monday - 1) };
};

const startWeeklyEvaluation = () => {
    return cron.schedule('0 9 * * 1', async () => {
        logger.info('[CRON] Iniciando generacion de evaluaciones semanales...');

        try {
            const { weekStart, weekEnd } = previousLimaWeek();

            const supervisor = await prisma.auth.user.findFirst({
                where: {
                    isActive: true,
                    roles: {
                        some: {
                            role: { name: 'supervisor' }
                        }
                    }
                },
                include: {
                    roles: {
                        include: { role: true }
                    }
                }
            });

            if (!supervisor) {
                logger.info('[CRON] No se encontro supervisor activo. Saltando generacion.');
                return;
            }

            const results = await evaluationService.generateBulkWeeklyEvaluations(
                weekStart,
                weekEnd,
                supervisor.id
            );

            const successful = results.filter(r => r.success).length;
            const failed = results.filter(r => !r.success).length;

            logger.info(`[CRON] Evaluaciones generadas: ${successful} exitosas, ${failed} fallidas`);

        } catch (error) {
            logger.error('[CRON] Error en generacion de evaluaciones', { error: error.message });
        }
    }, { timezone: 'America/Lima', noOverlap: true });
};

module.exports = { startWeeklyEvaluation, previousLimaWeek };

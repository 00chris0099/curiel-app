const cron = require('node-cron');
const { createHash, randomUUID } = require('node:crypto');
const { prisma } = require('../lib/databases');
const logger = require('../utils/logger');

async function runInspectionReminders(now = new Date()) {
    const soon = new Date(now.getTime() + 35 * 60_000);
    const yesterday = new Date(now.getTime() - 24 * 3600_000);
    const db = prisma.inspecciones;
    const candidates = await db.inspection.findMany({
        where: { status: { in: ['pendiente', 'reprogramada'] }, scheduledDate: { gte: yesterday, lte: soon } },
        select: { id: true, scheduledDate: true, inspectorId: true, projectName: true },
    });
    const active = new Set((await db.user.findMany({
        where: { id: { in: [...new Set(candidates.map(row => row.inspectorId))] }, isActive: true },
        select: { id: true }
    })).map(row => row.id));
    const data = candidates.filter(row => active.has(row.inspectorId)).map(row => {
        const overdue = row.scheduledDate < now;
        const type = overdue ? 'inspection_overdue' : 'inspection_reminder_30min';
        const dedupKey = createHash('sha256').update([row.id, row.scheduledDate.toISOString(), row.inspectorId, type].join(':')).digest('hex');
        return {
            id: randomUUID(), dedupKey, userId: row.inspectorId, inspectionId: row.id, type, category: 'inspection',
            priority: overdue ? 'high' : 'normal',
            title: overdue ? 'Inspección pendiente de inicio' : 'Recordatorio de inspección',
            message: overdue ? `La inspección ${row.projectName} ya pasó su hora programada.`
                : `La inspección ${row.projectName} está próxima a comenzar.`,
        };
    });
    for (let i = 0; i < data.length; i += 100) {
        await db.notification.createMany({ data: data.slice(i, i + 100), skipDuplicates: true });
    }
}

function startInspectionReminders() {
    const run = () => runInspectionReminders().catch(error => {
        logger.error('No se pudieron crear recordatorios de inspección', { code: error.code });
    });
    void run();
    return cron.schedule('*/5 * * * *', run, { timezone: 'America/Lima', noOverlap: true });
}

module.exports = { runInspectionReminders, startInspectionReminders };

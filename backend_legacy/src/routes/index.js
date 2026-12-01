const express = require('express');
const { timingSafeEqual, createHash } = require('node:crypto');
const config = require('../config');
const { prisma } = require('../lib/databases');
const { client: metricsClient } = require('../utils/metrics');
const authRoutes = require('./authRoutes');
const usersRoutes = require('./usersRoutes');
const inspectionRoutes = require('./inspectionRoutes');
const checklistRoutes = require('./checklistRoutes');
const photoRoutes = require('./photoRoutes');
const notificationRoutes = require('./notificationRoutes');
const notificationPreferenceRoutes = require('./notificationPreferenceRoutes');
const clientRoutes = require('./clientRoutes');
const alertRoutes = require('./alertRoutes');
const suspensionRoutes = require('./suspensionRoutes');
const evaluationRoutes = require('./evaluationRoutes');
const apiKeyRoutes = require('./apiKeyRoutes');
const adminSettingsRoutes = require('./adminSettingsRoutes');
const pdfTemplateRoutes = require('./pdfTemplateRoutes');
const googleAuthRoutes = require('./googleAuthRoutes');

const router = express.Router();
router.get('/public/final-report', require('../services/finalReportDelivery').downloadFinalReport);

router.get('/metrics', async (req, res) => {
    const token = process.env.METRICS_TOKEN;
    if (!token) return res.status(404).end();
    const hash = value => createHash('sha256').update(value).digest();
    if (!timingSafeEqual(hash(req.get('Authorization') || ''), hash('Bearer ' + token))) return res.status(401).end();
    try {
        res.set('Content-Type', metricsClient.register.contentType);
        res.end(await metricsClient.register.metrics());
    } catch (error) {
        res.status(500).end();
    }
});

router.get('/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        await prisma.inspecciones.$queryRaw`SELECT inspection_id FROM final_inspection_reports LIMIT 0`;
        return res.json({ success: true, status: 'operational' });
    } catch {
        return res.status(503).json({ success: false, status: 'degraded' });
    }
});

router.use('/auth', authRoutes);
router.use('/auth', googleAuthRoutes);
router.use('/users', usersRoutes);
router.use('/inspections', inspectionRoutes);
router.use('/checklists', checklistRoutes);
router.use('/photos', photoRoutes);
router.use('/notifications', notificationRoutes);
router.use('/notifications/preferences', notificationPreferenceRoutes);
router.use('/clients', clientRoutes);
router.use('/alerts', alertRoutes);
router.use('/suspensions', suspensionRoutes);
router.use('/evaluations', evaluationRoutes);
router.use('/config/api-keys', apiKeyRoutes);
router.use('/admin/settings', adminSettingsRoutes);
router.use('/pdf-templates', pdfTemplateRoutes);

module.exports = router;

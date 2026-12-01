const express = require('express');
const Joi = require('joi');
const { authenticate } = require('../middlewares/auth');
const notificationController = require('../controllers/notificationController');
const notificationService = require('../services/notificationService');
const { asyncHandler } = require('../middlewares/errorHandler');
const validateJoi = require('../middlewares/validateJoi');

const router = express.Router();

router.use(authenticate);

const pagination = Joi.object({
    page: Joi.number().integer().min(1).max(100000).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
});

router.get('/', validateJoi(pagination, 'query'), notificationController.getNotifications);
router.get('/unread-count', notificationController.getUnreadCount);
router.put('/read-all', notificationController.markAllAsRead);
router.put('/:id/read', validateJoi(Joi.object({ id: Joi.string().uuid().required() }), 'params'), notificationController.markAsRead);

router.post('/push-token', asyncHandler(async (req, res) => {
    const { token, platform } = req.body;

    if (typeof token !== 'string' || !token || token.length > 255 || !platform) {
        return res.status(400).json({
            success: false,
            error: { code: 'MISSING_FIELDS', message: 'token y platform son requeridos' }
        });
    }

    if (!['ios', 'android'].includes(platform)) {
        return res.status(400).json({
            success: false,
            error: { code: 'INVALID_PLATFORM', message: 'platform debe ser ios o android' }
        });
    }

    await notificationService.registerPushToken(req.userId, token, platform);

    res.json({
        success: true,
        message: 'Push token registrado exitosamente'
    });
}));

router.delete('/push-token', asyncHandler(async (req, res) => {
    const { token } = req.body;

    if (typeof token !== 'string' || !token || token.length > 255) {
        return res.status(400).json({
            success: false,
            error: { code: 'MISSING_FIELDS', message: 'token es requerido' }
        });
    }

    await notificationService.removePushToken(token, req.userId);

    res.json({
        success: true,
        message: 'Push token eliminado exitosamente'
    });
}));

module.exports = router;

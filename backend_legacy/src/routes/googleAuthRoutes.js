const express = require('express');
const { prisma } = require('../lib/databases');
const { authenticate } = require('../middlewares/auth');
const { asyncHandler } = require('../middlewares/errorHandler');
const { assertReportExport, loadInspection } = require('../middlewares/inspectionPermissions');
const { saveTokens, getTokens } = require('../services/googleTokenStore');
const {
    DRIVE_FILE_SCOPE,
    createOAuthClient,
    startAuthorization,
    consumeAuthorization,
    finishAuthorization,
} = require('../services/googleOAuthService');
const logger = require('../utils/logger');

const router = express.Router();

router.get('/google', authenticate, asyncHandler(async (req, res) => {
    const inspection = await loadInspection(req.query.inspectionId);
    assertReportExport(inspection, req);
    const authUrl = startAuthorization(res, req.userId, inspection.id);
    return res.json({ success: true, data: { authUrl } });
}));

router.get('/google/callback', async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
    const failureUrl = (reason) => `${frontendUrl}/inspections?error=${reason}`;
    const authorization = consumeAuthorization(req, res);
    if (!authorization) return res.redirect(failureUrl('google_auth_invalid_state'));

    const { state, userId, inspectionId, codeVerifier } = authorization;
    const { code, error } = req.query;
    try {
        if (error) return res.redirect(failureUrl('google_auth_denied'));
        if (typeof code !== 'string' || !code) {
            return res.redirect(failureUrl('google_auth_missing_code'));
        }

        const user = await prisma.auth.user.findUnique({
            where: { id: userId },
            include: { roles: { include: { role: true } } },
        });
        if (!user?.isActive) return res.redirect(failureUrl('google_auth_denied'));
        const inspection = await loadInspection(inspectionId);
        assertReportExport(inspection, {
            userId,
            userRole: user.roles?.[0]?.role.name,
            isMasterAdmin: user.isMasterAdmin,
        });

        const { tokens } = await createOAuthClient().getToken({ code, codeVerifier });
        if (!tokens.access_token || !tokens.scope?.split(/\s+/).includes(DRIVE_FILE_SCOPE)) {
            return res.redirect(failureUrl('google_auth_denied'));
        }
        if (!finishAuthorization(state)) return res.redirect(failureUrl('google_auth_invalid_state'));
        saveTokens(userId, tokens);
        return res.redirect(`${frontendUrl}/inspections/${inspectionId}?google_auth=success`);
    } catch (err) {
        logger.warn('[GoogleAuth] No se completó la autorización', { status: err.statusCode || err.response?.status });
        return res.redirect(failureUrl('google_auth_exchange_failed'));
    } finally {
        finishAuthorization(state);
    }
});

router.get('/google/status', authenticate, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: { authenticated: Boolean(getTokens(req.userId)) } });
});

module.exports = router;

const { createHash, randomBytes, timingSafeEqual } = require('crypto');
const config = require('../config');
const { AppError } = require('../middlewares/errorHandler');
const { TOKEN_EXPIRY_BUFFER } = require('./googleTokenStore');

const AUTHORIZATION_TTL = 5 * 60 * 1000;
const MAX_PENDING_AUTHORIZATIONS = 256;
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const pending = new Map();
const callbackPath = `/api/${config.server.apiVersion}/auth/google/callback`;
const cookieOptions = {
    path: callbackPath,
    httpOnly: true,
    secure: config.server.env === 'production',
    sameSite: 'lax',
};

function createOAuthClient() {
    const clientId = process.env.GOOGLE_O_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_O_CLIENT_SECRET || process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_O_REDIRECT_URI || process.env.GOOGLE_OAUTH_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirectUri) {
        throw new AppError('La conexión con Google Drive no está configurada', 503, 'GOOGLE_NOT_CONFIGURED');
    }

    // Drive is optional; do not load its SDK to start the API or render PDF/Word.
    const { google } = require('googleapis');
    return new google.auth.OAuth2({
        clientId,
        clientSecret,
        redirectUri,
        eagerRefreshThresholdMillis: TOKEN_EXPIRY_BUFFER,
    });
}

function startAuthorization(res, userId, inspectionId) {
    const client = createOAuthClient();
    if (pending.size >= MAX_PENDING_AUTHORIZATIONS) {
        throw new AppError('Hay demasiadas conexiones con Google pendientes. Intenta más tarde.', 429, 'GOOGLE_AUTH_BUSY');
    }

    const state = randomBytes(32).toString('hex');
    const browserSecret = randomBytes(32).toString('hex');
    const codeVerifier = randomBytes(32).toString('base64url');
    const authUrl = client.generateAuthUrl({
        access_type: 'online',
        scope: [DRIVE_FILE_SCOPE],
        state,
        code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        code_challenge_method: 'S256',
    });

    const timeout = setTimeout(() => pending.delete(state), AUTHORIZATION_TTL);
    timeout.unref();
    pending.set(state, {
        userId, inspectionId, browserSecret, codeVerifier, timeout,
        expiresAt: Date.now() + AUTHORIZATION_TTL,
        used: false,
    });
    res.cookie(`curiel_google_${state}`, browserSecret, { ...cookieOptions, maxAge: AUTHORIZATION_TTL });
    res.setHeader('Cache-Control', 'no-store');
    return authUrl;
}

function consumeAuthorization(req, res) {
    const { state } = req.query;
    if (typeof state !== 'string' || !/^[0-9a-f]{64}$/.test(state)) return null;

    const attempt = pending.get(state);
    if (!attempt || attempt.used || attempt.expiresAt <= Date.now()) return null;
    const cookieName = `curiel_google_${state}`;
    const cookie = req.headers.cookie?.split(/;\s*/).find((part) => part.startsWith(`${cookieName}=`));
    const secret = cookie?.slice(cookieName.length + 1);
    if (!secret || !/^[0-9a-f]{64}$/.test(secret) ||
        !timingSafeEqual(Buffer.from(secret), Buffer.from(attempt.browserSecret))) {
        return null;
    }

    attempt.used = true;
    res.clearCookie(cookieName, cookieOptions);
    const { userId, inspectionId, codeVerifier } = attempt;
    return { state, userId, inspectionId, codeVerifier };
}

function finishAuthorization(state) {
    const attempt = pending.get(state);
    if (!attempt) return false;
    clearTimeout(attempt.timeout);
    pending.delete(state);
    return attempt.expiresAt > Date.now();
}

function cancelAuthorizations(userId) {
    for (const [state, attempt] of pending) {
        if (attempt.userId === userId) finishAuthorization(state);
    }
}

module.exports = {
    DRIVE_FILE_SCOPE,
    createOAuthClient,
    startAuthorization,
    consumeAuthorization,
    finishAuthorization,
    cancelAuthorizations,
};

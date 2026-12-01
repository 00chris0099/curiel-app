const TOKEN_EXPIRY_BUFFER = 60 * 1000;
const tokensByUserId = new Map();

function saveTokens(userId, tokens) {
    removeTokens(userId);
    const expiryDate = tokens.expiry_date || Date.now() + 60 * 60 * 1000;
    const timeout = setTimeout(() => tokensByUserId.delete(userId), Math.max(0, expiryDate - Date.now()));
    timeout.unref();
    tokensByUserId.set(userId, {
        accessToken: tokens.access_token,
        expiryDate,
        timeout,
    });
}

function getTokens(userId) {
    const tokens = tokensByUserId.get(userId);
    if (!tokens) return null;

    if (Date.now() >= tokens.expiryDate - TOKEN_EXPIRY_BUFFER) {
        removeTokens(userId);
        return null;
    }

    return { accessToken: tokens.accessToken, expiryDate: tokens.expiryDate };
}

function removeTokens(userId) {
    clearTimeout(tokensByUserId.get(userId)?.timeout);
    tokensByUserId.delete(userId);
}

module.exports = { TOKEN_EXPIRY_BUFFER, saveTokens, getTokens, removeTokens };

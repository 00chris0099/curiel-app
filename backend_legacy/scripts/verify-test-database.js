module.exports = () => {
    let target;
    try { target = new URL(process.env.DATABASE_URL); } catch { /* invalid or missing URL */ }
    if (process.env.NODE_ENV !== 'test' || !target
        || !['postgres:', 'postgresql:'].includes(target.protocol)
        || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
        || !/^[\w/]+_test$/.test(target.pathname)) {
        throw new Error('Las pruebas modifican datos. Define DATABASE_URL apuntando a una base PostgreSQL local y desechable cuyo nombre termine en _test.');
    }
};

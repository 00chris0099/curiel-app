export const SESSION_KEY = 'curiel-session-id';
export const SESSION_TRANSITION = 'changing';

function storedSession() {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(SESSION_KEY);
}

let tabSession = storedSession();

export function currentSession() {
    return tabSession;
}

export function isSessionCurrent(expected = tabSession) {
    return expected !== SESSION_TRANSITION && expected === tabSession && expected === storedSession();
}

export function writeSession(writeCredentials: (next: string) => void) {
    // Suspender las peticiones de otras pestañas mientras se cambian las credenciales.
    localStorage.setItem(SESSION_KEY, SESSION_TRANSITION);
    const next = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    try {
        writeCredentials(next);
    } finally {
        tabSession = next;
        localStorage.setItem(SESSION_KEY, tabSession);
    }
}

export function assertSessionCurrent(expected = tabSession) {
    if (!isSessionCurrent(expected)) throw new Error('La sesión cambió. Vuelve a abrir la aplicación.');
}

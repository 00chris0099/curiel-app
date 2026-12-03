// Save only the way back to the editor. The original File belongs in IndexedDB, never in localStorage.
const prefix = 'curiel-phone-capture:';
const maxAge = 60 * 60 * 1000;
const eventName = 'curiel-phone-capture';

export type PhoneCaptureAttempt = {
    id: string;
    scope: string;
    path: string;
    startedAt: number;
    stage: 'opened' | 'received';
};

function capturePath(path: string) {
    if (path.length > 512 || !/^\/inspections\/[\w-]+\/execute(?:\/areas\/[\w-]+)?(?:\?[^#]*)?(?:#fotos-del-area)?$/.test(path)) return;
    const url = new URL(path, 'https://curiel.invalid');
    if (url.pathname.includes('/areas/')) return `${url.pathname}#fotos-del-area`;
    const clean = new URLSearchParams();
    const module = url.searchParams.get('modulo');
    if (module === 'edificio' || module === 'plano') clean.set('modulo', module);
    if (module === 'observaciones') {
        clean.set('modulo', module);
        const area = url.searchParams.get('ambiente');
        if (area && /^[\w-]{1,120}$/.test(area)) {
            clean.set('ambiente', area);
            if (url.searchParams.get('editor') === '1') clean.set('editor', '1');
        }
    }
    const search = clean.toString();
    return url.pathname + (search ? `?${search}` : '');
}

export function readPhoneCapture(accountId: string): PhoneCaptureAttempt | undefined {
    if (!accountId) return;
    try {
        const attempt = JSON.parse(localStorage.getItem(prefix + accountId) || 'null') as Partial<PhoneCaptureAttempt> | null;
        if (!attempt || typeof attempt.id !== 'string' || typeof attempt.scope !== 'string' || typeof attempt.path !== 'string'
            || capturePath(attempt.path) !== attempt.path || typeof attempt.startedAt !== 'number'
            || attempt.startedAt > Date.now() || Date.now() - attempt.startedAt >= maxAge
            || !['opened', 'received'].includes(attempt.stage || '')) return;
        return attempt as PhoneCaptureAttempt;
    } catch { /* Recovery is optional when the browser blocks device storage. */ }
}

function writePhoneCapture(accountId: string, attempt: PhoneCaptureAttempt) {
    try {
        localStorage.setItem(prefix + accountId, JSON.stringify(attempt));
        window.dispatchEvent(new Event(eventName));
    } catch { /* Do not block access to the camera. */ }
}

export function startPhoneCapture(accountId: string, scope: string) {
    const path = capturePath(window.location.pathname + window.location.search);
    if (!accountId || !path) return;
    const startedAt = Date.now();
    const attempt: PhoneCaptureAttempt = {
        id: globalThis.crypto?.randomUUID?.() ?? `${startedAt}-${Math.random()}`, scope, path, startedAt, stage: 'opened',
    };
    writePhoneCapture(accountId, attempt);
    return attempt;
}

export function confirmPhoneFileReceived(accountId: string, id: string) {
    const attempt = readPhoneCapture(accountId);
    if (attempt?.id === id) writePhoneCapture(accountId, { ...attempt, stage: 'received' });
}

export function clearPhoneCapture(accountId: string, id: string) {
    if (readPhoneCapture(accountId)?.id !== id) return;
    try {
        localStorage.removeItem(prefix + accountId);
        window.dispatchEvent(new Event(eventName));
    } catch { /* Do not block confirmation of the draft. */ }
}

export function subscribePhoneCapture(callback: () => void) {
    window.addEventListener(eventName, callback);
    window.addEventListener('storage', callback);
    return () => {
        window.removeEventListener(eventName, callback);
        window.removeEventListener('storage', callback);
    };
}

import { publicApiUrl } from '../api/runtimeUrl';

const STORAGE_KEY = 'curiel-manual-online-enabled';
const HEALTHY_INTERVAL = 60_000;
const UNREACHABLE_INTERVAL = 10_000;
const linkAvailable = () => typeof navigator !== 'undefined' && navigator.onLine;

export function getManualOnline() {
    try { return localStorage.getItem(STORAGE_KEY) !== 'false'; }
    catch { return true; }
}

type Connectivity = 'checking' | 'reachable' | 'unreachable' | 'no-link';
type ConnectionState = { connectivity: Connectivity; manualOnlineEnabled: boolean };
let state: ConnectionState = { connectivity: linkAvailable() ? 'checking' : 'no-link', manualOnlineEnabled: getManualOnline() };
const listeners = new Set<() => void>();
let probe: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function publish(values: Partial<ConnectionState>) {
    const next = { ...state, ...values };
    if (next.connectivity === state.connectivity && next.manualOnlineEnabled === state.manualOnlineEnabled) return;
    state = next;
    listeners.forEach(listener => listener());
}

export const getConnectionSnapshot = () => state;

export const syncTransportAvailable = () => linkAvailable() && state.manualOnlineEnabled
    && state.connectivity !== 'unreachable' && state.connectivity !== 'no-link';

function stopProbe() {
    probe?.abort();
    probe = undefined;
    clearTimeout(timer);
}

function lostLink() {
    stopProbe();
    publish({ connectivity: 'no-link' });
}

export function requestConnectionCheck() {
    if (!linkAvailable()) { lostLink(); return; }
    if (probe || !listeners.size || document.visibilityState === 'hidden') return;
    const url = publicApiUrl();
    if (!url) { publish({ connectivity: 'unreachable' }); return; }
    clearTimeout(timer);
    const controller = new AbortController();
    probe = controller;
    const timeout = setTimeout(() => controller.abort(), 4000);
    void (async () => {
        let ok = false;
        try {
            const response = await fetch(`${url}/health`, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal });
            const health = response.ok ? await response.json() as { success?: boolean; status?: string } : null;
            ok = health?.success === true && health.status === 'operational';
        } catch { /* Una red Wi-Fi sin salida o una API caída no están en línea. */ }
        finally { clearTimeout(timeout); }
        if (probe !== controller) return;
        probe = undefined;
        if (!linkAvailable()) { lostLink(); return; }
        publish({ connectivity: ok ? 'reachable' : 'unreachable' });
        timer = setTimeout(requestConnectionCheck, ok ? HEALTHY_INTERVAL : UNREACHABLE_INTERVAL);
    })();
}

function onOnline() {
    publish({ connectivity: 'checking' });
    requestConnectionCheck();
}

function onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY || event.key === null) publish({ manualOnlineEnabled: getManualOnline() });
}

export function subscribeConnection(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', lostLink);
        window.addEventListener('focus', requestConnectionCheck);
        window.addEventListener('storage', onStorage);
        document.addEventListener('visibilitychange', requestConnectionCheck);
        if (state.connectivity === 'no-link' && linkAvailable()) onOnline();
        else requestConnectionCheck();
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', lostLink);
        window.removeEventListener('focus', requestConnectionCheck);
        window.removeEventListener('storage', onStorage);
        document.removeEventListener('visibilitychange', requestConnectionCheck);
        stopProbe();
    };
}

export function setManualOnline(enabled: boolean) {
    if (enabled && (!linkAvailable() || state.connectivity !== 'reachable')) return;
    try { localStorage.setItem(STORAGE_KEY, String(enabled)); }
    catch { /* Aún se puede cambiar el modo en esta pestaña. */ }
    publish({ manualOnlineEnabled: enabled });
}

import { publicApiUrl } from '../api/runtimeUrl';

const HEALTHY_INTERVAL = 60_000;
const UNREACHABLE_INTERVAL = 10_000;
const RECHECK_INTERVAL = 2000;
const PROBE_TIMEOUT = 8000;
const linkAvailable = () => typeof navigator !== 'undefined' && navigator.onLine;

type Connectivity = 'checking' | 'reachable' | 'unreachable' | 'no-link';
type ConnectionState = { connectivity: Connectivity };
let state: ConnectionState = { connectivity: linkAvailable() ? 'checking' : 'no-link' };
let failures = 0;
const listeners = new Set<() => void>();
let probe: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function publish(next: ConnectionState) {
    if (next.connectivity === state.connectivity) return;
    state = next;
    listeners.forEach(listener => listener());
}

export const getConnectionSnapshot = () => state;

export const syncTransportAvailable = () => linkAvailable()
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
    const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT);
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
        failures = ok ? 0 : failures + 1;
        if (!ok && failures < 2 && state.connectivity === 'reachable') {
            // One slow answer on a weak signal is not a lost connection.
            timer = setTimeout(requestConnectionCheck, RECHECK_INTERVAL);
            return;
        }
        publish({ connectivity: ok ? 'reachable' : 'unreachable' });
        timer = setTimeout(requestConnectionCheck, ok ? HEALTHY_INTERVAL : UNREACHABLE_INTERVAL);
    })();
}

// Any answer from the API proves the connection, without waiting for the next check.
export function confirmServerReachable() {
    if (!linkAvailable()) return;
    failures = 0;
    publish({ connectivity: 'reachable' });
}

function onOnline() {
    publish({ connectivity: 'checking' });
    requestConnectionCheck();
}

export function subscribeConnection(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) {
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', lostLink);
        window.addEventListener('focus', requestConnectionCheck);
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
        document.removeEventListener('visibilitychange', requestConnectionCheck);
        stopProbe();
    };
}

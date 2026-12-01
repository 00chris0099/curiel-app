import axios, { type InternalAxiosRequestConfig } from 'axios';
import { reportError } from '../utils/monitoring';
import authService from '../services/auth.service';
import { currentSession, isSessionCurrent } from '../auth/sessionIdentity';

declare global {
    interface Window {
        __APP_CONFIG__?: {
            VITE_API_URL?: string;
        };
    }
}

type ApiErrorPayload = {
    message?: string;
    error?: {
        message?: string;
        code?: string;
    };
};

export const getApiErrorMessage = (error: unknown, fallback = 'Ocurrio un error inesperado') => {
    if (axios.isAxiosError<ApiErrorPayload>(error)) {
        return error.response?.data?.error?.message
            || error.response?.data?.message
            || error.message
            || fallback;
    }

    if (error instanceof Error) {
        return error.message;
    }

    return fallback;
};

export const isNetworkError = (error: unknown): boolean => {
    if (!axios.isAxiosError(error) || axios.isCancel(error)) return false;

    const message = error.message || '';

    return !!(
        error.code === 'ERR_NETWORK'
        || error.code === 'ECONNABORTED'
        || message.includes('Network Error')
        || message.includes('timeout')
        || (!error.response && !error.request)
    );
};

export const canUseOfflineSnapshot = (error: unknown) =>
    isNetworkError(error) || (axios.isAxiosError(error) && (error.response?.status ?? 0) >= 500);

const normalizeApiUrl = (value?: string) => value?.trim().replace(/\/+$/, '');

const runtimeApiUrl = normalizeApiUrl(window.__APP_CONFIG__?.VITE_API_URL) || normalizeApiUrl(import.meta.env.VITE_API_URL);
const API_URL_KEY = 'curiel-public-api-url';
if (runtimeApiUrl) localStorage.setItem(API_URL_KEY, runtimeApiUrl);
const API_URL = runtimeApiUrl || localStorage.getItem(API_URL_KEY);

if (!API_URL) {
    throw new Error('VITE_API_URL no esta configurado');
}

const api = axios.create({
    baseURL: API_URL,
    headers: {
        'Content-Type': 'application/json',
    },
    timeout: 120000,
});

type SessionRequest = InternalAxiosRequestConfig & { curielSession?: string | null; retried?: boolean };

const publicEndpoints = new Set(['/auth/login', '/auth/refresh', '/auth/forgot-password', '/auth/reset-password']);
const stale = () => new axios.CanceledError('La sesión cambió');
const inFlight = new Map<string | null, Promise<string | null>>();

function refreshSession(session: string | null, expiredAuthorization: string) {
    const existing = inFlight.get(session);
    if (existing) return existing;
    const refresh = async () => {
        if (!isSessionCurrent(session)) throw stale();
        const currentToken = authService.getAccessToken();
        // Otra pestaña pudo renovar y rotar el token mientras esperábamos.
        if (currentToken && expiredAuthorization !== `Bearer ${currentToken}`) return currentToken;
        const token = authService.getRefreshToken();
        return token ? (await authService.refresh(token))?.token ?? null : null;
    };
    const run = (async () => globalThis.navigator?.locks
        ? await navigator.locks.request(`curiel-refresh:${session ?? 'legacy'}`, refresh)
        : await refresh()
    )().finally(() => { inFlight.delete(session); });
    inFlight.set(session, run);
    return run;
}

api.interceptors.request.use((options: SessionRequest) => {
    const url = options.url || '';
    if (publicEndpoints.has(url)) return options;
    const session = options.curielSession === undefined ? currentSession() : options.curielSession;
    if (!isSessionCurrent(session)) throw stale();
    options.curielSession = session;
    const token = authService.getAccessToken();
    if (!isSessionCurrent(session)) throw stale();
    if (token) options.headers.Authorization = `Bearer ${token}`;
    return options;
}, (error: unknown) => { throw error; }, { synchronous: true });

api.interceptors.response.use(
    (response) => {
        const { curielSession } = response.config as SessionRequest;
        if (curielSession !== undefined && !isSessionCurrent(curielSession)) throw stale();
        return response;
    },
    async (error) => {
        const request = error.config as SessionRequest | undefined;
        const session = request?.curielSession;
        if (session !== undefined && !isSessionCurrent(session)) throw stale();
        if (request && session !== undefined && request.url !== '/auth/logout' && error.response?.status === 401) {
            const rawBody: unknown = error.response.data;
            const body = rawBody instanceof Blob
                ? await rawBody.text().then((text) => JSON.parse(text) as ApiErrorPayload).catch(() => null)
                : rawBody as ApiErrorPayload | undefined;
            if (!isSessionCurrent(session)) throw stale();

            if (body?.error?.code === 'TOKEN_EXPIRED' && !request.retried) {
                request.retried = true;
                const token = await refreshSession(session, String(request.headers.Authorization || ''));
                if (!isSessionCurrent(session)) throw stale();
                if (token) return api(request);
            }
            authService.clearTokens();
            window.location.assign('/login');
        }

        if (isNetworkError(error)) {
            error.isNetworkError = true;
        }

        if (error.response && error.response.status === 429) {
            const retryAfter = error.response.headers?.['retry-after'];
            const minutes = retryAfter ? Math.ceil(Number(retryAfter) / 60) : 15;
            error.message = `Límite de solicitudes alcanzado. Espera ${minutes} minuto${minutes > 1 ? 's' : ''} e intenta de nuevo.`;
        }

        if (error.response && error.response.status >= 500) {
            reportError(new Error(`La API devolvió el estado ${error.response.status}`));
        }

        return Promise.reject(error);
    }
);

export default api;

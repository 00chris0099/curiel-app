const API_URL_KEY = 'curiel-public-api-url';
const normalize = (value?: string) => value?.trim().replace(/\/+$/, '');

declare global {
    interface Window {
        __APP_CONFIG__?: { VITE_API_URL?: string };
    }
}

export function publicApiUrl() {
    const runtime = typeof window !== 'undefined' ? normalize(window.__APP_CONFIG__?.VITE_API_URL) : undefined;
    const configured = runtime || normalize(import.meta.env.VITE_API_URL);
    try {
        if (configured) localStorage.setItem(API_URL_KEY, configured);
        return configured || normalize(localStorage.getItem(API_URL_KEY) || undefined);
    } catch {
        return configured;
    }
}

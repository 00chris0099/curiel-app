import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'curiel-manual-online-enabled';
const ONLINE_MODE_EVENT = 'curiel-online-mode';

export const getManualOnline = () => {
    try {
        return localStorage.getItem(STORAGE_KEY) !== 'false';
    } catch {
        return true;
    }
};

export const useOnlineStatus = () => {
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [manualOnlineEnabled, setManualOnlineEnabled] = useState(getManualOnline);

    useEffect(() => {
        const handleOnline = () => setIsOnline(true);
        const handleOffline = () => setIsOnline(false);
        const handleManual = (event: Event) => {
            if (event instanceof CustomEvent) setManualOnlineEnabled(Boolean(event.detail));
            else if (event instanceof StorageEvent && event.key === STORAGE_KEY) setManualOnlineEnabled(getManualOnline());
        };

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        window.addEventListener(ONLINE_MODE_EVENT, handleManual);
        window.addEventListener('storage', handleManual);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            window.removeEventListener(ONLINE_MODE_EVENT, handleManual);
            window.removeEventListener('storage', handleManual);
        };
    }, []);

    const effectiveOnline = isOnline && manualOnlineEnabled;

    const setManualOnline = useCallback((enabled: boolean) => {
        if (enabled && !navigator.onLine) return;
        setManualOnlineEnabled(enabled);
        try {
            localStorage.setItem(STORAGE_KEY, String(enabled));
        } catch {
            // El selector sigue funcionando para la sesión si el navegador impide escribir.
        }
        window.dispatchEvent(new CustomEvent(ONLINE_MODE_EVENT, { detail: enabled }));
    }, []);

    const toggleManualOnline = useCallback(() => {
        setManualOnline(!manualOnlineEnabled);
    }, [manualOnlineEnabled, setManualOnline]);

    return {
        isOnline,
        manualOnlineEnabled,
        effectiveOnline,
        toggleManualOnline,
        setManualOnline,
    };
};

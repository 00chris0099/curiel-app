import { useSyncExternalStore } from 'react';
import { getConnectionSnapshot, setManualOnline, subscribeConnection } from '../services/connectivity';

export { getManualOnline } from '../services/connectivity';

function toggleManualOnline() {
    setManualOnline(!getConnectionSnapshot().manualOnlineEnabled);
}

export function useOnlineStatus() {
    const { connectivity, manualOnlineEnabled } = useSyncExternalStore(subscribeConnection, getConnectionSnapshot);
    const isOnline = connectivity === 'reachable';
    return { connectivity, isOnline, manualOnlineEnabled, effectiveOnline: isOnline && manualOnlineEnabled,
        toggleManualOnline, setManualOnline };
}

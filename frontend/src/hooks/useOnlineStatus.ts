import { useSyncExternalStore } from 'react';
import { getConnectionSnapshot, subscribeConnection } from '../services/connectivity';

export function useOnlineStatus() {
    const { connectivity } = useSyncExternalStore(subscribeConnection, getConnectionSnapshot);
    return { connectivity, effectiveOnline: connectivity === 'reachable' };
}

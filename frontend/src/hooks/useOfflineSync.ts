import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import syncService, { needsAttention, waitsForCloud } from '../services/sync.service'
import { getApiErrorMessage } from '../api/axios'
import { getPendingQueueItems } from '../utils/offlineDb'
import { subscribeOfflineChanges } from '../utils/offlineEvents'
import { useOnlineStatus } from './useOnlineStatus'
import { useAuthStore } from '../store/authStore'

export const useOfflineSync = (
    inspectionId?: string,
    onSynced?: () => Promise<void> | void,
    automatic = false,
) => {
    const onlineStatus = useOnlineStatus()
    const accountId = useAuthStore((state) => state.user?.id)
    const [pendingCount, setPendingCount] = useState(0)
    const [attentionCount, setAttentionCount] = useState(0)
    const [cloudCount, setCloudCount] = useState(0)
    const [isSyncing, setIsSyncing] = useState(false)
    const [lastConfirmedScope, setLastConfirmedScope] = useState('')
    const scope = JSON.stringify([accountId, inspectionId])
    const [lastSyncError, setLastSyncError] = useState<string | null>(null)
    const inFlight = useRef<Promise<void> | null>(null)
    const reconnected = useRef(true)
    const onSyncedRef = useRef(onSynced)

    useEffect(() => {
        onSyncedRef.current = onSynced
    }, [onSynced])

    const refreshPendingCount = useCallback(async () => {
        try {
            const items = accountId ? await getPendingQueueItems(accountId, inspectionId) : []
            setPendingCount(items.length)
            const attention = items.filter(needsAttention)
            setAttentionCount(attention.length)
            // One photo waiting for the cloud keeps the other new photos waiting behind it.
            setCloudCount(items.some(waitsForCloud) ? items.filter(item => item.entityType === 'photo' && item.action === 'create' && !needsAttention(item)).length : 0)
            setLastSyncError(attention[0]?.errorMessage || null)
        } catch {
            setLastSyncError('No se pueden comprobar los cambios guardados en este teléfono.')
        }
    }, [accountId, inspectionId])

    const sync = useCallback((auto: boolean, retryAfterReconnect = false) => {
        if (!accountId || !onlineStatus.effectiveOnline) return Promise.resolve()
        if (inFlight.current) return inFlight.current

        setIsSyncing(true)
        const run = async () => {
            try {
                const results = await syncService.syncPendingInspectionChanges(accountId, inspectionId, true, auto, retryAfterReconnect)
                const errors = results.filter((item) => !item.success)
                if (errors.length) {
                    const message = errors[0].message || 'No se pudieron sincronizar todos los cambios'
                    if (!auto) toast.error(message)
                }
                await refreshPendingCount()
            } catch (error: unknown) {
                const message = getApiErrorMessage(error, 'Error al sincronizar cambios pendientes')
                if (!auto) toast.error(message)
                await refreshPendingCount()
            } finally {
                inFlight.current = null
                setIsSyncing(false)
            }
        }
        inFlight.current = run()
        return inFlight.current
    }, [accountId, inspectionId, onlineStatus.effectiveOnline, refreshPendingCount])
    const syncNow = useCallback(() => sync(false), [sync])
    const syncSoon = useCallback(() => sync(true), [sync])

    useEffect(() => {
        void refreshPendingCount()
    }, [refreshPendingCount])

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const unsubscribe = subscribeOfflineChanges(change => {
            if (change.accountId !== accountId || (inspectionId && change.inspectionId !== inspectionId)) return
            void refreshPendingCount()
            if (change.kind === 'confirmed') setLastConfirmedScope(scope)
            clearTimeout(timer)
            timer = setTimeout(() => { void onSyncedRef.current?.() }, 100)
        })
        return () => { clearTimeout(timer); unsubscribe() }
    }, [accountId, inspectionId, refreshPendingCount, scope])

    useEffect(() => {
        if (!onlineStatus.effectiveOnline) reconnected.current = true
        if (!automatic || !accountId || !onlineStatus.effectiveOnline || pendingCount <= 0) return
        let active = true
        const tick = async () => {
            if (document.visibilityState === 'hidden') return
            const items = await getPendingQueueItems(accountId).catch(() => [])
            if (!active) return
            const justReconnected = reconnected.current
            reconnected.current = false
            if (items.some(item => item.syncStatus === 'pending'
                || (item.nextRetryAt && (justReconnected || item.nextRetryAt <= Date.now())))) {
                await sync(true, justReconnected)
            }
        }
        const resume = () => { void tick() }
        void tick()
        const interval = setInterval(() => { void tick() }, 8000)
        let queued: ReturnType<typeof setTimeout> | undefined
        const unsubscribe = subscribeOfflineChanges(change => {
            if (change.accountId !== accountId || change.kind !== 'queued') return
            clearTimeout(queued)
            queued = setTimeout(resume, 300)
        })
        document.addEventListener('visibilitychange', resume)
        return () => {
            active = false
            clearInterval(interval)
            clearTimeout(queued)
            unsubscribe()
            document.removeEventListener('visibilitychange', resume)
        }
    }, [accountId, automatic, onlineStatus.effectiveOnline, pendingCount, sync])

    useEffect(() => {
        const refresh = () => { void refreshPendingCount() }
        window.addEventListener('focus', refresh)
        return () => window.removeEventListener('focus', refresh)
    }, [refreshPendingCount])

    return {
        ...onlineStatus,
        pendingCount,
        attentionCount,
        cloudCount,
        isSyncing,
        lastSyncError,
        serverConfirmed: lastConfirmedScope === scope && pendingCount === 0 && !lastSyncError,
        syncNow,
        syncSoon,
        refreshPendingCount,
    }
}

export function OfflineSyncRunner() {
    useOfflineSync(undefined, undefined, true)
    return null
}

export type UseOfflineSyncReturn = ReturnType<typeof useOfflineSync>

export type OfflineChange = {
    accountId: string
    inspectionId: string
    kind: 'queued' | 'state' | 'confirmed' | 'discarded'
}

const eventName = 'curiel-offline-change'
let channel: BroadcastChannel | null | undefined

function getChannel() {
    if (channel !== undefined) return channel
    channel = null
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return channel
    try {
        channel = new BroadcastChannel(eventName)
        channel.onmessage = ({ data }: MessageEvent<OfflineChange>) => {
            if (data?.accountId && data.inspectionId) window.dispatchEvent(new CustomEvent(eventName, { detail: data }))
        }
    } catch { /* Saving locally remains available without cross-tab notifications. */ }
    return channel
}

export function publishOfflineChange(detail: OfflineChange) {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent(eventName, { detail }))
    try { getChannel()?.postMessage(detail) } catch { /* Local listeners already received it. */ }
}

export function subscribeOfflineChanges(callback: (detail: OfflineChange) => void) {
    getChannel()
    const listener = (event: Event) => callback((event as CustomEvent<OfflineChange>).detail)
    window.addEventListener(eventName, listener)
    return () => window.removeEventListener(eventName, listener)
}

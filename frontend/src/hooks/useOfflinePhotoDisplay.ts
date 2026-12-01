import { useEffect, useState } from 'react'
import type { InspectionPhoto } from '../types'
import { getOfflinePhotoPreviews, prepareOfflinePhotos, type OfflineSyncItem } from '../utils/offlineDb'

export function useOfflinePhotoDisplay(
    accountId: string, inspectionId: string | undefined, photos: InspectionPhoto[],
    queue: OfflineSyncItem[], online: boolean, revision = 0,
) {
    const scope = JSON.stringify([accountId, inspectionId])
    const [state, setState] = useState({ scope: '', urls: new Map<string, string>() })

    useEffect(() => {
        if (!accountId || !inspectionId) return
        const controller = new AbortController()
        const acquired: string[] = []
        const load = async () => {
            const local = await getOfflinePhotoPreviews(accountId, photos).catch(() => new Map<string, Blob>())
            if (controller.signal.aborted) return
            for (const item of queue) {
                if (item.inspectionId === inspectionId && item.entityType === 'photo' && item.action === 'create' && item.file) {
                    local.set(item.clientId, item.file)
                }
            }
            const urls = new Map([...local].map(([id, blob]) => {
                const url = URL.createObjectURL(blob)
                acquired.push(url)
                return [id, url]
            }))
            setState({ scope, urls })
            if (online) {
                // Snapshot preparation never blocks capture or inspection. Only approved image origins are requested.
                void prepareOfflinePhotos(accountId, photos, controller.signal).catch(() => undefined)
            }
        }
        void load()
        return () => { controller.abort(); acquired.forEach(url => URL.revokeObjectURL(url)) }
    }, [accountId, inspectionId, online, photos, queue, revision, scope])

    return (photo: InspectionPhoto) => {
        const local = state.scope === scope ? state.urls.get(photo.id) : undefined
        if (!online) return local || (photo.url.startsWith('data:') ? photo.url : undefined)
        return local || photo.url || undefined
    }
}

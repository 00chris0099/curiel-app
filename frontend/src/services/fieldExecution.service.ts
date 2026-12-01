import axios from 'axios'
import { canUseOfflineSnapshot } from '../api/axios'
import type { InspectionExecutionData } from '../types'
import { forgetExecutionSnapshot, getExecutionWorkspace, saveExecutionSnapshot, type OfflineSyncItem } from '../utils/offlineDb'
import inspectionService from './inspection.service'

export const isInspectionUnavailable = (error: unknown) =>
    axios.isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)

export async function loadFieldExecution({
    accountId, inspectionId, subjectId, online, localOnly, signal, present, onCacheError,
}: {
    accountId: string
    inspectionId: string
    subjectId?: string
    online: boolean
    localOnly: boolean
    signal: AbortSignal
    present: (data: InspectionExecutionData, pending: OfflineSyncItem[], subjectId?: string) => void
    onCacheError?: () => void
}) {
    const workspace = await getExecutionWorkspace(accountId, inspectionId, subjectId).catch(() => undefined)
    const snapshot = workspace?.snapshot
    if (signal.aborted) return
    if (snapshot && workspace) present(snapshot.data, workspace.queue, workspace.subjectId)
    if (signal.aborted || (localOnly && snapshot)) return
    if (!online) {
        if (!snapshot) throw new Error('No hay datos guardados sin conexión para esta inspección.')
        return
    }
    try {
        const remote = await inspectionService.getExecution(inspectionId, signal)
        if (signal.aborted) return
        // A sync acknowledgment or a newer refresh may have updated the same snapshot during this GET.
        const saved = await saveExecutionSnapshot(accountId, inspectionId, remote, snapshot?.updatedAt ?? null)
            .catch(() => { if (!signal.aborted) onCacheError?.(); return remote })
        const current = await getExecutionWorkspace(accountId, inspectionId, subjectId).catch(() => undefined)
        const data = current?.snapshot?.data ?? saved
        if (!signal.aborted && data) present(data, current?.queue ?? [], current?.subjectId ?? subjectId)
    } catch (error) {
        if (signal.aborted) return
        if (snapshot && canUseOfflineSnapshot(error)) return
        if (isInspectionUnavailable(error)) await forgetExecutionSnapshot(accountId, inspectionId).catch(() => undefined)
        throw error
    }
}

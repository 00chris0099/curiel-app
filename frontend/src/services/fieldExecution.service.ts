import axios from 'axios'
import { canUseOfflineSnapshot } from '../api/axios'
import type { InspectionExecutionData } from '../types'
import { forgetExecutionSnapshot, getExecutionWorkspace, saveExecutionSnapshot, type OfflineSyncItem } from '../utils/offlineDb'
import inspectionService from './inspection.service'

export const isInspectionUnavailable = (error: unknown) =>
    axios.isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)

async function readWithoutBlocking<T>(task: Promise<T>, limit = 2500): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([task.catch(() => undefined), new Promise<undefined>(resolve => { timer = setTimeout(resolve, limit) })])
    } finally { clearTimeout(timer) }
}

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
    const workspace = await readWithoutBlocking(getExecutionWorkspace(accountId, inspectionId, subjectId))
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
        const saved = await readWithoutBlocking(saveExecutionSnapshot(accountId, inspectionId, remote, snapshot?.updatedAt ?? null))
        if (signal.aborted) return
        if (!saved) onCacheError?.()
        const current = await readWithoutBlocking(getExecutionWorkspace(accountId, inspectionId, subjectId))
        if (!signal.aborted) present(current?.snapshot?.data ?? saved ?? remote, current?.queue ?? workspace?.queue ?? [], current?.subjectId ?? subjectId)
    } catch (error) {
        if (signal.aborted) return
        if (snapshot && canUseOfflineSnapshot(error)) return
        if (isInspectionUnavailable(error)) await readWithoutBlocking(forgetExecutionSnapshot(accountId, inspectionId))
        throw error
    }
}

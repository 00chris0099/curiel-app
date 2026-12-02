import type { CreateInspectionPhotoDto, InspectionObservation, InspectionPhoto, ObservationSeverity } from '../types'
import { fieldsChanged, photoFields } from '../utils/offlineEdits'
import { prepareInspectionPhoto, type PhotoPoint } from '../utils/inspectionPhotoInput'
import { addObservationEditorChanges, createLocalId, getServerIdForLocalId, photoQueueKey } from '../utils/offlineDb'

export type CapturePriority = ObservationSeverity | 'informativa'

export type ObservationCaptureDraft = {
    areaId: string
    description: string
    file: File | null
    editor?: boolean
    priority?: CapturePriority
    observation?: Pick<InspectionObservation, 'id' | 'description' | 'severity'>
    informativePhoto?: Pick<InspectionPhoto, 'id' | 'caption' | 'isMain'>
    mutationId?: string
    editRevision?: string
    isMain?: boolean
    turns?: number
    marks?: PhotoPoint[]
}

export function newObservationCapture(areaId: string, observation?: InspectionObservation): ObservationCaptureDraft {
    return {
        areaId, editor: true, file: null,
        description: observation?.description || '',
        priority: observation?.severity ?? 'leve',
        observation: observation && { id: observation.id, description: observation.description, severity: observation.severity },
        mutationId: createLocalId('local-observation'),
        editRevision: createLocalId('capture-edit'),
    }
}

export function editInformativePhoto(areaId: string, photo: InspectionPhoto): ObservationCaptureDraft {
    return { ...newObservationCapture(areaId), priority: 'informativa', description: photo.caption || '', isMain: photo.isMain,
        informativePhoto: { id: photo.id, caption: photo.caption, isMain: photo.isMain } };
}

export async function saveObservationCapture(accountId: string, inspectionId: string, areaId: string, draft: ObservationCaptureDraft) {
    const description = draft.description.trim()
    const priority = draft.priority ?? 'informativa'
    const mutationId = draft.mutationId || createLocalId('local-observation')
    const items: Parameters<typeof addObservationEditorChanges>[2] = []
    let observationId = draft.observation?.id

    if (draft.informativePhoto) {
        const data = fieldsChanged(photoFields(draft.informativePhoto), { caption: description || null, isMain: Boolean(draft.isMain) })
        if (data) items.push({ inspectionId, entityType: 'photo', action: 'update', id: 'editor-photo:' + mutationId,
            targetId: draft.informativePhoto.id, data })
    } else if (priority === 'informativa') {
        if (observationId) throw new Error('Un hallazgo guardado no se puede convertir en una foto informativa.')
        if (!draft.file) throw new Error('Adjunta una foto para guardar la evidencia informativa.')
    } else if (draft.observation) {
        const baseline = { description: draft.observation.description || '', severity: draft.observation.severity }
        const data = fieldsChanged(baseline, { description, severity: priority })
        if (data) items.push({
            inspectionId, entityType: 'observation', action: 'update',
            id: 'editor-observation:' + mutationId, targetId: draft.observation.id, data,
        })
    } else {
        if (description.length < 2) throw new Error('Escribe una descripción breve para el hallazgo.')
        observationId = mutationId
        if (!await getServerIdForLocalId(accountId, mutationId)) items.push({
            inspectionId, entityType: 'observation', action: 'create', clientId: mutationId,
            id: 'observation:' + mutationId, data: {
                areaId, title: Array.from(description.replace(/\s+/g, ' ')).slice(0, 76).join(''),
                description, severity: priority, type: 'acabados',
            },
        })
    }
    if (draft.file && !draft.informativePhoto) {
        if (draft.file.size > 16 * 1024 * 1024) {
            throw new Error('La foto original supera 16 MB. Descarga una copia y vuelve a adjuntar una foto más pequeña.')
        }
        const data: CreateInspectionPhotoDto = {
            type: observationId ? 'observacion' : 'area', areaId, observationId,
            caption: observationId ? undefined : description || 'Evidencia fotográfica',
            isMain: draft.isMain || undefined,
        }
        const file = await prepareInspectionPhoto(draft.file, draft.turns, draft.marks)
        const clientId = await photoQueueKey(draft.file, data)
        items.push({
            inspectionId, entityType: 'photo', action: 'create', data, clientId,
            file, fileName: file.name, fileType: file.type,
            originalFile: file === draft.file ? undefined : draft.file,
        })
    }
    await addObservationEditorChanges(accountId, inspectionId, items, {
        areaId: draft.areaId, mutationId: draft.mutationId, editRevision: draft.editRevision, nextAreaId: areaId,
    })
    return { areaId, description: '', file: null } satisfies ObservationCaptureDraft
}

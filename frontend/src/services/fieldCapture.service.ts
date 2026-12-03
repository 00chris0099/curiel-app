import type { CreateInspectionPhotoDto } from '../types'
import { prepareInspectionPhoto } from '../utils/inspectionPhotoInput'
import { addSyncQueueItem, photoQueueKey, requestOfflinePersistence } from '../utils/offlineDb'
import { protectPhotoWrite, PhotoInputError } from '../utils/unsavedPhotos'
import { assertReportText } from '../utils/reportTextLimits'

export function saveFieldCapture(accountId: string, inspectionId: string, original: File, data: CreateInspectionPhotoDto, onSaved: () => void, quarterTurns = 0) {
    requestOfflinePersistence()
    let prepared: { file: File; clientId: string } | undefined
    return protectPhotoWrite(accountId, inspectionId, original, async () => {
        assertReportText('photoCaption', data.caption, 'Pie de foto')
        if (data.type === 'observacion' && !data.observationId) {
            throw new PhotoInputError('Selecciona una observación y vuelve a adjuntar el archivo. Puedes guardar una copia del original.')
        }
        prepared ??= { file: await prepareInspectionPhoto(original, quarterTurns), clientId: await photoQueueKey(original, data) }
        const { file, clientId } = prepared
        await addSyncQueueItem(accountId, {
            inspectionId, entityType: 'photo', action: 'create', clientId,
            data, file, fileName: file.name, fileType: file.type,
        })
        queueMicrotask(onSaved)
    })
}

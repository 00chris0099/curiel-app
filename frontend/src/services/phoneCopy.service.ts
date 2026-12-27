import { getConnectionSnapshot } from './connectivity'
import { markPhoneCopy } from '../utils/photoArchive'
import { downloadPhotoCopy } from '../utils/unsavedPhotos'

export function phoneCopyName(file: Blob & { name?: string; lastModified?: number }, taken = file.lastModified || Date.now()) {
    const date = new Date(taken)
    const two = (value: number) => String(value).padStart(2, '0')
    const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
    const time = `${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, '0')}`
    const extension = /\.(jpe?g|png|webp|heic|heif)$/i.exec(file.name || '')?.[1].toLowerCase()
        || (/^image\/(png|webp|heic|heif)$/.exec(file.type)?.[1] ?? 'jpg')
    return `CURIEL_${day}_${time}.${extension}`
}

export async function savePhoneCopy(accountId: string, file: File) {
    downloadPhotoCopy(file, phoneCopyName(file))
    await markPhoneCopy(accountId, file)
}

// With a connection the photo goes to the cloud. Without one, leave a copy outside the app as well.
export async function keepOfflineCapture(accountId: string, file: File) {
    const { connectivity, manualOnlineEnabled } = getConnectionSnapshot()
    if (connectivity === 'reachable' && manualOnlineEnabled) return false
    await savePhoneCopy(accountId, file)
    return true
}

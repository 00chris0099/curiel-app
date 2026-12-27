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

// iPhone opens a dialog for every download, so there the person saves the copies together.
export const asksForEachCopy = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

// Every photo taken leaves a copy outside the app, with or without a connection:
// it stays on the phone even if the app stops working or its data is erased.
export async function keepPhoneCopy(accountId: string, file: File) {
    if (asksForEachCopy()) return false
    if (!navigator.maxTouchPoints) {
        // On a computer the camera button opens files that are already on the disk.
        await markPhoneCopy(accountId, file)
        return false
    }
    await savePhoneCopy(accountId, file)
    return true
}

const pause = () => new Promise(resolve => setTimeout(resolve, 500))

export async function savePhoneCopies(accountId: string, files: File[]) {
    if (asksForEachCopy()) {
        const named = files.map(file => new File([file], phoneCopyName(file), { type: file.type || 'image/jpeg', lastModified: file.lastModified }))
        if (navigator.canShare?.({ files: named })) {
            await navigator.share({ files: named })
            for (const file of files) await markPhoneCopy(accountId, file)
            return
        }
    }
    for (const file of files) {
        await savePhoneCopy(accountId, file)
        await pause()
    }
}

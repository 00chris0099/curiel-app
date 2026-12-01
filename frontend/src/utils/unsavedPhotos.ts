type Recovery = {
    id: string
    accountId: string
    inspectionId: string
    file: File
    busy: boolean
    error?: string
    unsupported?: boolean
    retry: () => Promise<boolean>
    onDiscard?: () => void
}

let entries: Recovery[] = []
const listeners = new Set<() => void>()
const fileKeys = new WeakMap<File, string>()
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `capture-${Date.now()}-${Math.random()}`
export function draftPhotoKey(scope: string, file: File) {
    let key = fileKeys.get(file)
    if (!key) {
        key = newKey()
        fileKeys.set(file, key)
    }
    return `field-draft:${scope}:${key}`
}
function publish(next: Recovery[]) {
    entries = next
    listeners.forEach(listener => listener())
}

export const getUnsavedPhotos = () => entries
export const hasUnsavedPhotos = (accountId: string, inspectionId: string) =>
    entries.some(entry => entry.accountId === accountId && entry.inspectionId === inspectionId)
export function subscribeUnsavedPhotos(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
}

export function clearUnsavedPhoto(id: string) {
    if (entries.some(entry => entry.id === id)) publish(entries.filter(entry => entry.id !== id))
}

export function discardUnsavedPhoto(id: string) {
    const entry = entries.find(value => value.id === id && !value.busy)
    if (!entry) return
    clearUnsavedPhoto(id)
    entry.onDiscard?.()
}

// Keep the original in this tab until the transaction commits, including across route changes.
export function protectPhotoWrite(accountId: string, inspectionId: string, file: File, save: () => Promise<unknown>, key?: string, onDiscard?: () => void) {
    const id = key ?? newKey()
    const entry: Recovery = {
        id, accountId, inspectionId, file, busy: true, onDiscard,
        retry: async () => {
            const current = entries.find(value => value.id === id)
            if (current?.retry !== entry.retry || current.busy) return false
            return attempt()
        },
    }
    const attempt = async () => {
        publish([...entries.filter(value => value.id !== id), { ...entry, busy: true }])
        try {
            await save()
            if (entries.find(value => value.id === id)?.retry === entry.retry) clearUnsavedPhoto(id)
            return true
        } catch (err) {
            publish(entries.map(value => value.id === id && value.retry === entry.retry
                ? {
                    ...value, busy: false, unsupported: err instanceof PhotoInputError,
                    error: err instanceof PhotoInputError ? err.message : 'No se pudo guardar la foto en este equipo. Revisa el espacio disponible o guarda una copia.',
                }
                : value))
            return false
        }
    }
    return attempt()
}

export class PhotoInputError extends Error {}

export function downloadPhotoCopy(file: Blob, name: string) {
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

import { openDB, type DBSchema } from 'idb'

// Synced photos stay on this phone for a while. This is a separate database on purpose:
// its size or a failure here can never block the inspection queue or its drafts.
export const photoArchiveDays = 30
const dayMs = 24 * 60 * 60 * 1000
const lowSpaceBytes = 300 * 1024 * 1024

export type ArchivedPhoto = {
  key: string
  inspectionId: string
  file: Blob
  fileName: string
  caption?: string
  takenAt: string
  syncedAt: number
}

interface PhotoArchiveSchema extends DBSchema {
  photos: { key: string; value: ArchivedPhoto; indexes: { 'by-inspection': string; 'by-synced': number } }
  copies: { key: string; value: { key: string; savedAt: number } }
}

const databases = new Map<string, ReturnType<typeof openArchive>>()

const openArchive = (accountId: string) => openDB<PhotoArchiveSchema>(`curiel-photo-archive-${encodeURIComponent(accountId)}`, 1, {
  upgrade(db) {
    const photos = db.createObjectStore('photos', { keyPath: 'key' })
    photos.createIndex('by-inspection', 'inspectionId')
    photos.createIndex('by-synced', 'syncedAt')
    db.createObjectStore('copies', { keyPath: 'key' })
  },
  terminated() { databases.delete(accountId) },
})

function archiveFor(accountId: string) {
  let pending = databases.get(accountId)
  if (!pending) {
    pending = openArchive(accountId)
    databases.set(accountId, pending)
    void pending.catch(() => { databases.delete(accountId) })
  }
  return pending
}

export async function hasLowPhotoSpace() {
  const estimate = await globalThis.navigator?.storage?.estimate?.().catch(() => undefined)
  return Boolean(estimate?.quota && estimate.quota - (estimate.usage ?? 0) < lowSpaceBytes)
}

async function removeOldest(accountId: string, amount: number, before?: number) {
  const db = await archiveFor(accountId)
  const tx = db.transaction('photos', 'readwrite')
  const range = before === undefined ? undefined : IDBKeyRange.upperBound(before)
  for (const key of await tx.store.index('by-synced').getAllKeys(range, amount)) await tx.store.delete(key)
  await tx.done
}

export async function pruneArchivedPhotos(accountId: string, now = Date.now()) {
  await removeOldest(accountId, 500, now - photoArchiveDays * dayMs)
  const db = await archiveFor(accountId)
  const tx = db.transaction('copies', 'readwrite')
  for (const copy of await tx.store.getAll()) if (copy.savedAt < now - 2 * photoArchiveDays * dayMs) await tx.store.delete(copy.key)
  await tx.done
}

export async function archivePhoto(accountId: string, photo: ArchivedPhoto) {
  await pruneArchivedPhotos(accountId)
  // Room for new captures matters more than old photos that are already in the cloud.
  if (await hasLowPhotoSpace()) await removeOldest(accountId, 10)
  await (await archiveFor(accountId)).put('photos', photo)
}

export async function getArchivedPhotos(accountId: string, inspectionId: string) {
  const photos = await (await archiveFor(accountId)).getAllFromIndex('photos', 'by-inspection', inspectionId)
  return photos.sort((left, right) => left.takenAt.localeCompare(right.takenAt))
}

const copyKey = (file: File) => `${file.lastModified}:${file.size}`

export async function markPhoneCopy(accountId: string, file: File) {
  await (await archiveFor(accountId)).put('copies', { key: copyKey(file), savedAt: Date.now() })
}

export async function withoutPhoneCopy<T extends { file: File }>(accountId: string, photos: T[]) {
  const db = await archiveFor(accountId)
  const copied = await Promise.all(photos.map(({ file }) => db.get('copies', copyKey(file))))
  return photos.filter((_, index) => !copied[index])
}

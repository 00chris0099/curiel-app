import { useCallback, useEffect, useRef, useState } from 'react'
import { getFieldDraft, requestOfflinePersistence, saveFieldDraft } from '../utils/offlineDb'
import { clearUnsavedPhoto, draftPhotoKey, protectPhotoWrite } from '../utils/unsavedPhotos'

type WriteState = 'idle' | 'saving' | 'saved' | 'error'
const photoInDraft = (value: unknown) =>
    typeof value === 'object' && value && 'file' in value && value.file instanceof File ? value.file : null

export function useFieldDraft<T>(accountId: string, inspectionId: string | undefined, subject: string | undefined, field: string) {
    const scope = JSON.stringify([accountId, inspectionId, subject, field])
    const [restored, setRestored] = useState('')
    const [stored, setStored] = useState<T | null>(null)
    const [status, setStatus] = useState<WriteState>('idle')
    const [restoreAttempt, setRestoreAttempt] = useState(0)
    const current = useRef<T | null>(null)
    const durable = useRef<T | null>(null)
    const generation = useRef(0)
    const revision = useRef(0)
    const writes = useRef(Promise.resolve(true))
    const unresolved = useRef(false)

    useEffect(() => {
        if (!accountId || !inspectionId || !subject) return
        const active = ++generation.current
        void writes.current.then(() => getFieldDraft<T>(accountId, inspectionId, subject, field)).then(value => {
            if (generation.current !== active) return
            current.current = value ?? null
            durable.current = current.current
            unresolved.current = false
            setStored(current.current)
            setStatus(value === undefined ? 'idle' : 'saved')
            setRestored(scope)
        }).catch(() => {
            if (generation.current !== active) return
            setStatus('error')
        })
        return () => { generation.current += 1 }
    }, [accountId, field, inspectionId, restoreAttempt, scope, subject])

    const setValue = useCallback((nextValue: T | null | ((previous: T | null) => T | null)) => {
        if (!accountId || !inspectionId || !subject || restored !== scope) return Promise.resolve(false)
        const previousFile = photoInDraft(current.current)
        const next = typeof nextValue === 'function' ? (nextValue as (previous: T | null) => T | null)(current.current) : nextValue
        current.current = next
        setStored(next)
        setStatus('saving')
        unresolved.current = true
        if (next !== null) requestOfflinePersistence()
        const active = generation.current
        const change = ++revision.current
        // Indexing writes outside React also orders writes across a quick unmount and reopen.
        const file = photoInDraft(next)
        const started = Date.now()
        let tried = false
        const save = async () => {
            const recoveryStarted = tried ? started : undefined
            tried = true
            await saveFieldDraft(accountId, inspectionId, subject, field, next, recoveryStarted)
            if (generation.current === active) durable.current = next
            if (generation.current === active && revision.current === change) {
                unresolved.current = false
                writes.current = Promise.resolve(true)
                setStatus(next === null ? 'idle' : 'saved')
            }
        }
        writes.current = (file
            ? protectPhotoWrite(accountId, inspectionId, file, save, draftPhotoKey(scope, file), () => {
                if (generation.current !== active || revision.current !== change) return
                current.current = durable.current
                unresolved.current = false
                writes.current = Promise.resolve(true)
                setStored(durable.current)
                setStatus(durable.current === null ? 'idle' : 'saved')
            })
            : save().then(() => true, () => false)
        ).then(saved => {
            if (saved) {
                if (previousFile && previousFile !== file && revision.current === change) clearUnsavedPhoto(draftPhotoKey(scope, previousFile))
                return true
            }
            if (generation.current === active && revision.current === change) setStatus('error')
            return false
        })
        return writes.current
    }, [accountId, field, inspectionId, restored, scope, subject])

    useEffect(() => {
        const protect = (event: BeforeUnloadEvent) => {
            if (!unresolved.current) return
            event.preventDefault()
            event.returnValue = ''
        }
        window.addEventListener('beforeunload', protect)
        return () => window.removeEventListener('beforeunload', protect)
    }, [])

    const flush = useCallback(() => writes.current, [])
    const replaceIfCurrent = useCallback((saved: T | null, next: T | null) => {
        if (current.current === saved) return setValue(next)
        return writes.current
    }, [setValue])
    const clearIfCurrent = useCallback((saved: T | null) => replaceIfCurrent(saved, null), [replaceIfCurrent])

    // The specialized editor has already updated IndexedDB in the same transaction as the queue.
    const adoptCommitted = useCallback((previous: T, next: T) => {
        if (current.current !== previous) return
        current.current = next
        durable.current = next
        unresolved.current = false
        writes.current = Promise.resolve(true)
        setStored(next)
        setStatus('saved')
    }, [])

    return {
        value: restored === scope ? stored : null,
        ready: restored === scope,
        status,
        setValue,
        flush,
        replaceIfCurrent,
        adoptCommitted,
        clearIfCurrent,
        retry: () => restored === scope ? setValue(current.current) : setRestoreAttempt(attempt => attempt + 1),
    }
}

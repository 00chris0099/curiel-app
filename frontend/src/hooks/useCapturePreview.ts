import { useEffect, useState } from 'react'
import { createCaptureThumbnail } from '../utils/inspectionPhotoInput'

/** A preview is disposable; the original remains in the offline draft. */
export function useCapturePreview(file: File | null | undefined, locallySaved = true) {
    const [preview, setPreview] = useState<{ file: File; url?: string } | null>(null)
    const [request, setRequest] = useState<File | null>(null)
    const requested = Boolean(file && request === file)
    const canPrepare = locallySaved || preview?.file === file
    useEffect(() => {
        let active = true
        let url: string | undefined
        if (!file) {
            queueMicrotask(() => { if (active) setPreview(null) })
            return () => { active = false }
        }
        if (!canPrepare) return
        let started = false
        const prepare = () => {
            if (!active || started || document.visibilityState === 'hidden') return
            started = true
            void createCaptureThumbnail(file, requested).then(blob => {
                if (!active) return
                if (blob) url = URL.createObjectURL(blob)
                setPreview({ file, url })
            }).catch(() => { if (active) setPreview({ file }) })
        }
        // Yield after the picker returns so a render and the durable write can finish first.
        const timer = setTimeout(prepare, 250)
        document.addEventListener('visibilitychange', prepare)
        return () => {
            active = false
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', prepare)
            if (url) URL.revokeObjectURL(url)
        }
    }, [canPrepare, file, requested])
    return {
        url: preview?.file === file ? preview?.url : undefined,
        loading: Boolean(file && preview?.file !== file),
        requestPreview: file && canPrepare && preview?.file === file && !preview.url && !requested
            ? () => setRequest(file) : undefined,
    }
}

import { useEffect, useState } from 'react'
import { createCaptureThumbnail } from '../utils/inspectionPhotoInput'

/** A preview is disposable; the original remains in the offline draft. */
export function useCapturePreview(file: File | null | undefined, locallySaved = true) {
    const [preview, setPreview] = useState<{ file: File; url?: string } | null>(null)
    const canPrepare = locallySaved || preview?.file === file
    useEffect(() => {
        let active = true
        let url: string | undefined
        if (!file) {
            queueMicrotask(() => { if (active) setPreview(null) })
            return () => { active = false }
        }
        if (!canPrepare) return
        const prepare = () => {
            void createCaptureThumbnail(file).then(blob => {
                if (!active) return
                if (blob) url = URL.createObjectURL(blob)
                setPreview({ file, url })
            }).catch(() => { if (active) setPreview({ file }) })
        }
        // Yield after the picker returns so a render and the durable write can finish first.
        const timer = setTimeout(prepare, 0)
        return () => {
            active = false
            clearTimeout(timer)
            if (url) URL.revokeObjectURL(url)
        }
    }, [canPrepare, file])
    return { url: preview?.file === file ? preview?.url : undefined, loading: Boolean(file && preview?.file !== file) }
}

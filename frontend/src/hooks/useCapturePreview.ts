import { useEffect, useState } from 'react'
import { createCaptureThumbnail } from '../utils/inspectionPhotoInput'

/** A preview is disposable; the original remains in the offline draft. */
export function useCapturePreview(file: File | null | undefined) {
    const [preview, setPreview] = useState<{ file: File; url?: string } | null>(null)
    useEffect(() => {
        let active = true
        let url: string | undefined
        if (!file) {
            queueMicrotask(() => { if (active) setPreview(null) })
            return () => { active = false }
        }
        void createCaptureThumbnail(file).then(blob => {
            if (!active) return
            if (blob) url = URL.createObjectURL(blob)
            setPreview({ file, url })
        }).catch(() => { if (active) setPreview({ file }) })
        return () => {
            active = false
            if (url) URL.revokeObjectURL(url)
        }
    }, [file])
    return { url: preview?.file === file ? preview?.url : undefined, loading: Boolean(file && preview?.file !== file) }
}

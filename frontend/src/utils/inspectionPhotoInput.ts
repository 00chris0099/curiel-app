import { PhotoInputError } from './unsavedPhotos'

const maxPhotoBytes = 10 * 1024 * 1024
export const photoGalleryAccept = 'image/jpeg,image/png,image/webp,.heic,.heif'

async function imageType(file: File) {
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer())
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end))
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    if (bytes[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n') return 'image/png'
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
    if (ascii(4, 8) === 'ftyp' && (/^hei[cfmx]|^mif1|^msf1/.test(ascii(8, 12)) || /\.hei[cf]$/i.test(file.name))) return 'heif'
    return null
}

export async function createCaptureThumbnail(file: File): Promise<Blob | undefined> {
    if (file.size > 18 * 1024 * 1024 || !await imageType(file)) return
    if (typeof createImageBitmap !== 'function') {
        // Do not make older phones decode a full-size capture just to show a preview.
        return
    }
    const bitmap = await createImageBitmap(file, { resizeWidth: 480, resizeQuality: 'low' })
    const canvas = document.createElement('canvas')
    try {
        const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')
        if (!context) return
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    } finally {
        bitmap.close()
    }
    return (await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.75))) ?? undefined
}

export function getPhotoRotation(width: number, height: number, quarterTurns: number) {
    const turns = ((quarterTurns % 4) + 4) % 4
    return { width: turns % 2 ? height : width, height: turns % 2 ? width : height, angle: turns * Math.PI / 2 }
}

export type PhotoPoint = { x: number; y: number }

export function unrotatePhotoPoint({ x, y }: PhotoPoint, quarterTurns: number): PhotoPoint {
    switch (quarterTurns % 4) {
        case 1: return { x: y, y: 1 - x }
        case 2: return { x: 1 - x, y: 1 - y }
        case 3: return { x: 1 - y, y: x }
        default: return { x, y }
    }
}

async function convertToJpeg(file: File, quarterTurns: number, marks: readonly PhotoPoint[]) {
    let source: ImageBitmap | HTMLImageElement | undefined
    let url: string | undefined
    try {
        source = await createImageBitmap(file).catch(() => undefined)
    } catch { /* Older browsers can decode through the image element instead. */ }
    try {
        if (!source) {
            url = URL.createObjectURL(file)
            const image = new Image()
            image.src = url
            await image.decode()
            source = image
        }
        const ratio = Math.min(1, 2400 / Math.max(source.width, source.height))
        const canvas = document.createElement('canvas')
        const width = Math.max(1, Math.round(source.width * ratio))
        const height = Math.max(1, Math.round(source.height * ratio))
        const rotation = getPhotoRotation(width, height, quarterTurns)
        canvas.width = rotation.width
        canvas.height = rotation.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('No se pudo preparar la imagen')
        context.fillStyle = 'white'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.translate(canvas.width / 2, canvas.height / 2)
        context.rotate(rotation.angle)
        context.drawImage(source, -width / 2, -height / 2, width, height)
        const radius = Math.max(10, Math.min(width, height) * 0.044)
        for (const mark of marks) {
            context.beginPath()
            context.arc((mark.x - 0.5) * width, (mark.y - 0.5) * height, radius, 0, 2 * Math.PI)
            context.lineWidth = Math.max(4, radius * 0.21)
            context.strokeStyle = '#ffffff'
            context.stroke()
            context.lineWidth = Math.max(2, radius * 0.12)
            context.strokeStyle = '#d31637'
            context.stroke()
        }
        if ('close' in source) {
            source.close()
            source = undefined
        }
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88))
        if (!blob || blob.size > maxPhotoBytes) throw new Error('La imagen excede el tamaño permitido')
        return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified })
    } finally {
        if (source && 'close' in source) source.close()
        if (url) URL.revokeObjectURL(url)
    }
}

export async function prepareInspectionPhoto(file: File, quarterTurns = 0, marks: readonly PhotoPoint[] = []): Promise<File> {
    const type = await imageType(file)
    if (!type) throw new PhotoInputError('La captura no está en un formato admitido. Usa JPG, PNG o WebP; puedes conservar el original.')
    if (type === 'heif' || file.size > maxPhotoBytes || quarterTurns % 4 !== 0 || marks.length) {
        try {
            return await convertToJpeg(file, quarterTurns, marks)
        } catch {
            throw new PhotoInputError(type === 'heif'
                ? 'Este equipo no pudo convertir la foto HEIC/HEIF. Guarda el original y vuelve a adjuntarlo como JPG.'
                : quarterTurns % 4 !== 0 || marks.length
                    ? 'No se pudo preparar la foto editada. Conserva el original o deshaz el giro y las marcas.'
                    : 'No se pudo reducir esta foto al límite de 10 MB. Guarda el original y adjunta una copia más pequeña.')
        }
    }
    // A camera or file picker can omit the MIME or report a generic one.
    return file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified })
}

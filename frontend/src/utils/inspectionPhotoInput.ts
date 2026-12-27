import { PhotoInputError } from './unsavedPhotos'

const maxPhotoBytes = 10 * 1024 * 1024
const maxCapturePreviewPixels = 16_000_000
const maxPhotoDecodePixels = 24_000_000
// Phones that shoot at 48-50 MP. Only decoded on an explicit save, once the draft is already stored.
const maxPhotoPixels = 52_000_000
export const photoStrokeWidth = 0.014
export const photoGalleryAccept = 'image/jpeg,image/png,image/webp,.heic,.heif'

async function imageType(file: File) {
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer())
    const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end))
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    if (bytes[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n') return 'image/png'
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
    if (ascii(4, 8) === 'ftyp' && /^(hei[cfmx]|mif1|msf1)$/.test(ascii(8, 12))) return 'heif'
    return null
}

async function dimensions(file: Blob) {
    const data = new DataView(await file.slice(0, 256 * 1024).arrayBuffer())
    if (data.byteLength < 4) return
    if (data.byteLength >= 24 && data.getUint32(0) === 0x89504e47) {
        return { width: data.getUint32(16), height: data.getUint32(20) }
    }
    if (data.byteLength >= 30 && data.getUint32(0) === 0x52494646 && data.getUint32(8) === 0x57454250) {
        const chunk = data.getUint32(12)
        const uint24 = (offset: number) => data.getUint16(offset, true) + (data.getUint8(offset + 2) << 16)
        if (chunk === 0x56503858) return { width: 1 + uint24(24), height: 1 + uint24(27) } // VP8X
        if (chunk === 0x56503820 && uint24(23) === 0x2a019d) { // VP8
            return { width: data.getUint16(26, true) & 0x3fff, height: data.getUint16(28, true) & 0x3fff }
        }
        if (chunk === 0x5650384c && data.getUint8(20) === 0x2f) { // VP8L
            const bits = data.getUint32(21, true)
            return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
        }
        return
    }
    if (data.getUint16(0) !== 0xffd8) return
    for (let index = 2; index + 4 < data.byteLength;) {
        if (data.getUint8(index++) !== 0xff) return
        while (index < data.byteLength && data.getUint8(index) === 0xff) index++
        if (index + 3 > data.byteLength) return
        const marker = data.getUint8(index++)
        if (marker === 0xda || marker === 0xd9) return
        const size = data.getUint16(index)
        if (size < 2 || index + size > data.byteLength) return
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && size >= 7) {
            return { width: data.getUint16(index + 5), height: data.getUint16(index + 3) }
        }
        index += size
    }
}

export function bitmapOptions(size: { width: number; height: number } | undefined, maximum: number, fallbackWidth: number, resizeQuality: ResizeQuality): ImageBitmapOptions {
    if (!size?.width || !size.height) return { resizeWidth: fallbackWidth, resizeQuality }
    const longest = Math.max(size.width, size.height)
    if (longest <= maximum) return {}
    const scale = maximum / longest
    // A single bound lets the browser retain EXIF orientation and aspect ratio.
    return size.width >= size.height
        ? { resizeWidth: Math.round(size.width * scale), resizeQuality }
        : { resizeHeight: Math.round(size.height * scale), resizeQuality }
}

export async function createBoundedBitmap(file: Blob, maximum: number, fallbackWidth: number, quality: ResizeQuality) {
    return createImageBitmap(file, bitmapOptions(await dimensions(file), maximum, fallbackWidth, quality))
}

export async function createCaptureThumbnail(file: File): Promise<Blob | undefined> {
    if (file.size > 18 * 1024 * 1024 || !await imageType(file)) return
    if (typeof createImageBitmap !== 'function') {
        // Do not make older phones decode a full-size capture just to show a preview.
        return
    }
    const size = await dimensions(file)
    // Resize options do not guarantee that a mobile decoder avoids the full source allocation.
    if (!size?.width || !size.height || size.width * size.height > maxCapturePreviewPixels) return
    const bitmap = await createImageBitmap(file, bitmapOptions(size, 640, 480, 'low'))
    const canvas = document.createElement('canvas')
    try {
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
    } finally {
        canvas.width = 0
        canvas.height = 0
    }
}

export function getPhotoRotation(width: number, height: number, quarterTurns: number) {
    const turns = ((quarterTurns % 4) + 4) % 4
    return { width: turns % 2 ? height : width, height: turns % 2 ? width : height, angle: turns * Math.PI / 2 }
}

// Size, relative to a 3:4 vertical frame, that makes a photo fill it after being turned.
export function coverVerticalFrame(ratio: number, quarterTurns: number) {
    const turned = quarterTurns % 2 !== 0
    const shown = turned ? 1 / ratio : ratio
    const across = Math.max(3, 4 * shown)
    const down = across / shown
    return { width: `${(turned ? down : across) / 3 * 100}%`, height: `${(turned ? across : down) / 4 * 100}%` }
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

export type PhotoStroke = { color: string; points: PhotoPoint[] }

// Shared by the brush screen and the saved photo, so what the inspector sees is what the report shows.
// The origin must be at the center of the photo.
export function paintPhotoMarks(context: CanvasRenderingContext2D, width: number, height: number, marks: readonly PhotoPoint[], strokes: readonly PhotoStroke[]) {
    const place = ({ x, y }: PhotoPoint) => [(x - 0.5) * width, (y - 0.5) * height] as const
    const shortest = Math.min(width, height)
    // Circles come from drafts made before the brush.
    const radius = Math.max(10, shortest * 0.044)
    for (const mark of marks) {
        context.beginPath()
        context.arc(...place(mark), radius, 0, 2 * Math.PI)
        context.lineWidth = Math.max(4, radius * 0.21)
        context.strokeStyle = '#ffffff'
        context.stroke()
        context.lineWidth = Math.max(2, radius * 0.12)
        context.strokeStyle = '#d31637'
        context.stroke()
    }
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.lineWidth = Math.max(3, shortest * photoStrokeWidth)
    for (const { color, points } of strokes) {
        if (!points.length) continue
        context.strokeStyle = color
        context.beginPath()
        context.moveTo(...place(points[0]))
        // A tap leaves a dot.
        for (const point of points.length > 1 ? points.slice(1) : points) context.lineTo(...place(point))
        context.stroke()
    }
}

async function convertToJpeg(file: File, quarterTurns: number, marks: readonly PhotoPoint[], strokes: readonly PhotoStroke[]) {
    let source: ImageBitmap | HTMLImageElement | undefined
    let url: string | undefined
    let canvas: HTMLCanvasElement | undefined
    try {
        source = await createBoundedBitmap(file, 2400, 1600, 'medium').catch(() => undefined)
    } catch { /* Older browsers can decode through the image element instead. */ }
    try {
        if (!source) {
            const size = await dimensions(file)
            if (size && size.width * size.height > maxPhotoDecodePixels) throw new Error('La cámara entregó una imagen demasiado grande para este equipo')
            url = URL.createObjectURL(file)
            const image = new Image()
            image.src = url
            await image.decode()
            source = image
        }
        const ratio = Math.min(1, 2400 / Math.max(source.width, source.height))
        const output = canvas = document.createElement('canvas')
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
        paintPhotoMarks(context, width, height, marks, strokes)
        if ('close' in source) {
            source.close()
            source = undefined
        }
        const blob = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/jpeg', 0.88))
        if (!blob || blob.size > maxPhotoBytes) throw new Error('La imagen excede el tamaño permitido')
        return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified })
    } finally {
        if (source && 'close' in source) source.close()
        if (url) URL.revokeObjectURL(url)
        if (canvas) {
            canvas.width = 0
            canvas.height = 0
        }
    }
}

export async function prepareInspectionPhoto(file: File, quarterTurns = 0, marks: readonly PhotoPoint[] = [], strokes: readonly PhotoStroke[] = []): Promise<File> {
    const type = await imageType(file)
    if (!type) throw new PhotoInputError('La captura no está en un formato admitido. Usa JPG, PNG o WebP; puedes conservar el original.')
    const size = await dimensions(file)
    if (size && size.width * size.height > maxPhotoPixels) {
        throw new PhotoInputError('Esta foto tiene demasiada resolución para procesarla sin riesgo en el teléfono. Conserva el original y toma otra con menor resolución (por ejemplo, 12 MP) o adjunta una copia más pequeña desde Galería.')
    }
    const oversized = size && size.width * size.height > 12_000_000
    if (type === 'heif' || file.size > maxPhotoBytes || oversized || quarterTurns % 4 !== 0 || marks.length || strokes.length) {
        try {
            return await convertToJpeg(file, quarterTurns, marks, strokes)
        } catch {
            throw new PhotoInputError(type === 'heif'
                ? 'Este equipo no pudo convertir la foto HEIC/HEIF. Guarda el original y vuelve a adjuntarlo como JPG.'
                : quarterTurns % 4 !== 0 || marks.length || strokes.length
                    ? 'No se pudo preparar la foto editada. Conserva el original o deshaz el giro y las marcas.'
                    : 'No se pudo reducir esta foto al límite de 10 MB. Guarda el original y adjunta una copia más pequeña.')
        }
    }
    // A camera or file picker can omit the MIME or report a generic one.
    return file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified })
}

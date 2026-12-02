import type {
    InspectionArea, InspectionObservation, InspectionPhoto,
    UpdateInspectionAreaDto, UpdateInspectionObservationDto, UpdateInspectionPhotoDto,
} from '../types'

export const areaFields = (area: InspectionArea): NonNullable<UpdateInspectionAreaDto['expected']> => ({
    name: area.name, category: area.category, lengthM: area.lengthM ?? null,
    widthM: area.widthM ?? null, ceilingHeightM: area.ceilingHeightM ?? null,
    measurementMode: area.measurementMode ?? null,
    status: area.status, sortOrder: area.sortOrder, notes: area.notes || null,
})

export const observationFields = (observation: InspectionObservation): NonNullable<UpdateInspectionObservationDto['expected']> => ({
    areaId: observation.areaId, title: observation.title, description: observation.description || '',
    severity: observation.severity, type: observation.type, status: observation.status,
    recommendation: observation.recommendation || null, metricValue: observation.metricValue ?? null,
    metricUnit: observation.metricUnit || null,
})

export const photoFields = (photo: Pick<InspectionPhoto, 'caption' | 'isMain'>): NonNullable<UpdateInspectionPhotoDto['expected']> => ({
    caption: photo.caption || null, isMain: Boolean(photo.isMain),
})

export function fieldsChanged<T extends object>(base: T, proposed: Partial<T>) {
    const changes: Partial<T> = {}
    const expected: Partial<T> = {}
    for (const field of Object.keys(proposed) as (keyof T)[]) {
        if (proposed[field] === undefined || proposed[field] === base[field]) continue
        changes[field] = proposed[field]
        expected[field] = base[field]
    }
    return Object.keys(changes).length ? { ...changes, expected } : null
}

import { memo, useMemo, type FormEvent } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import { type AreaFormState, emptyAreaForm } from './executionTypes';
import type { InspectionArea, UpdateInspectionAreaDto } from '../../types';
import { useFieldDraft } from '../../hooks/useFieldDraft';
import { areaFields } from '../../utils/offlineEdits';
import { isWallArea, wallRemainder } from '../../utils/wallMeasurements';
import { createLocalId } from '../../utils/offlineDb';
import type { OfflineSyncItem } from '../../utils/offlineDb';

type ModuleAreasProps = {
    accountId: string;
    inspectionId?: string;
    areas: InspectionArea[];
    totalSquareMeters?: number | null;
    busyAction: string | null;
    canEdit: boolean;
    getEntitySyncState: (entityType: OfflineSyncItem['entityType'], entityId: string) => 'pending' | 'failed' | 'synced';
    onCreateDefaultAreas: () => void;
    onCreateArea: (form: AreaFormState, clientId: string) => Promise<boolean>;
    onUpdateArea?: (areaId: string, form: AreaFormState, base: NonNullable<UpdateInspectionAreaDto['expected']>, initialM2: string) => Promise<boolean>;
    onDeleteArea: (area: InspectionArea) => void;
};

export const ModuleAreas = memo(({
    accountId, inspectionId,
    areas,
    totalSquareMeters,
    busyAction,
    canEdit,
    getEntitySyncState,
    onCreateDefaultAreas,
    onCreateArea,
    onUpdateArea,
    onDeleteArea,
}: ModuleAreasProps) => {
    const newDraft = useFieldDraft<{ clientId: string; form: AreaFormState }>(accountId, inspectionId, 'inspection', 'new-area');
    const editDraft = useFieldDraft<{
        id: string; initialM2: string; base: NonNullable<UpdateInspectionAreaDto['expected']>; form: AreaFormState;
    }>(accountId, inspectionId, 'inspection', 'edit-area');
    const showForm = !!newDraft.value;
    const form = newDraft.value?.form ?? emptyAreaForm;
    const editingId = editDraft.value?.id ?? null;
    const editForm = editDraft.value?.form ?? emptyAreaForm;
    const setForm = (patch: (form: AreaFormState) => AreaFormState) =>
        void newDraft.setValue(previous => previous ? { ...previous, form: patch(previous.form) } : null);
    const setEditForm = (patch: (form: AreaFormState) => AreaFormState) =>
        void editDraft.setValue(previous => previous ? { ...previous, form: patch(previous.form) } : null);

    const autoMurosM2 = wallRemainder(totalSquareMeters, areas);
    const modeFor = (value: AreaFormState, adding = false) => value.measurementMode ?? (autoMurosM2 === null || (adding && value.lengthM) ? 'manual' : 'automatico');
    const areaInput = (value: AreaFormState, change: typeof setForm, adding = false) => <>
        {isWallArea(value.name) && <label className="block text-sm">
            Medición de Muros y vanos
            <select aria-label="Medición de Muros y vanos" className="input mt-1" value={modeFor(value, adding)}
                onChange={event => change(previous => ({ ...previous, measurementMode: event.target.value === 'manual' ? 'manual' : 'automatico' }))}>
                <option value="automatico">Automática (diferencia)</option>
                <option value="manual">Manual (conservar mi medida)</option>
            </select>
        </label>}
        {isWallArea(value.name) && modeFor(value, adding) === 'automatico'
            ? <p className="text-sm text-slate-700 dark:text-slate-300">{autoMurosM2 === null ? 'Registra el área total del inmueble o cambia a modo manual.'
                : autoMurosM2 < 0 ? 'Los ambientes superan el área total. No se reemplazará la medida guardada.' : `Diferencia calculada: ${autoMurosM2.toFixed(2)} m²`}</p>
            : <input aria-label="Metros cuadrados" className="input" type="number" min="0" step="0.01" required={isWallArea(value.name)}
                placeholder="Metros cuadrados (m²)" value={value.lengthM} onChange={event => change(previous => ({ ...previous, lengthM: event.target.value, widthM: '1' }))} />}
    </>;

    const totalM2 = useMemo(
        () => areas.reduce((sum, area) => sum + Number(area?.calculatedAreaM2 || 0), 0),
        [areas],
    );

    const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const draft = newDraft.value;
        if (!draft || !form.name.trim() || !await newDraft.flush()) return;
        const measurementMode = isWallArea(form.name) ? modeFor(form, true) : undefined;
        const finalForm = {
            ...form,
            measurementMode,
            lengthM: measurementMode === 'automatico' ? '' : form.lengthM,
            widthM: measurementMode === 'automatico' ? '' : form.widthM,
        };
        if (await onCreateArea(finalForm, draft.clientId)) await newDraft.clearIfCurrent(draft);
    };

    const handleEditClick = (area: InspectionArea) => {
        if (!editDraft.ready || editDraft.value) return;
        const initialM2 = area.calculatedAreaM2?.toString() || '';
        void editDraft.setValue({ id: area.id, base: areaFields(area), initialM2, form: {
            name: area.name,
            category: area.category,
            lengthM: initialM2,
            widthM: '1',
            measurementMode: area.measurementMode,
            ceilingHeightM: '',
            status: area.status,
            notes: area.notes || '',
        } });
    };

    const handleSaveEdit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const draft = editDraft.value;
        if (!draft || !onUpdateArea || !await editDraft.flush()) return;
        const finalForm = { ...draft.form, measurementMode: isWallArea(draft.form.name) ? modeFor(draft.form) : undefined };
        if (await onUpdateArea(draft.id, finalForm, draft.base, draft.initialM2)) await editDraft.clearIfCurrent(draft);
    };

    const getAreaIcon = (name: string) => {
        const lower = name.toLowerCase();
        if (lower.includes('baño') || lower.includes('toilet')) return 'bath' as const;
        if (lower.includes('cocina') || lower.includes('kitchen')) return 'utensils' as const;
        if (lower.includes('dormitorio') || lower.includes('recámara')) return 'bed' as const;
        if (lower.includes('sala') || lower.includes('living')) return 'sofa' as const;
        if (lower.includes('comedor')) return 'utensils' as const;
        if (lower.includes('balcón') || lower.includes('terraza')) return 'rooms' as const;
        if (lower.includes('muros') || lower.includes('vanos')) return 'ruler' as const;
        if (lower.includes('entrada') || lower.includes('lobby')) return 'door' as const;
        if (lower.includes('lavado') || lower.includes('lavandería')) return 'rooms' as const;
        if (lower.includes('estudio') || lower.includes('despacho')) return 'note-pencil' as const;
        return 'rooms' as const;
    };

    return (
        <div className="space-y-3">
            {canEdit && (
                <div className="flex gap-2">
                    <button
                        type="button"
                        className="btn btn-secondary flex items-center justify-center gap-2 text-sm"
                        onClick={onCreateDefaultAreas}
                        disabled={busyAction === 'default-areas'}
                    >
                        {busyAction === 'default-areas' ? (
                            <CustomIcon name="sync" size="xs" tone="cream" spin />
                        ) : (
                            <CustomIcon name="rooms" size="xs" tone="cream" />
                        )}
                        <span className="hidden sm:inline">Crear áreas por defecto</span>
                        <span className="sm:hidden">Por defecto</span>
                    </button>
                    <button
                        type="button"
                        className="btn btn-primary flex items-center justify-center gap-2 text-sm"
                        disabled={!newDraft.ready || showForm}
                        onClick={() => { void newDraft.setValue({ clientId: createLocalId('local-area'), form: emptyAreaForm }); }}
                    >
                        <CustomIcon name="plus" size="xs" tone="white" />
                        {showForm ? 'Cancelar' : 'Agregar'}
                    </button>
                </div>
            )}

            {canEdit && showForm && (
                <form onSubmit={handleSubmit} className="space-y-3 rounded-2xl border border-dashed border-gray-300 p-3 dark:border-gray-600">
                    <div className="grid grid-cols-1 gap-2">
                        <input className="input uppercase" placeholder="Nombre del área" value={form.name} onChange={(e) => setForm((c) => ({ ...c, name: e.target.value.toUpperCase() }))} required />
                        {areaInput(form, setForm, true)}
                    </div>
                    <div className="flex gap-2">
                        <button type="submit" className="btn btn-primary text-sm" disabled={busyAction === 'create-area'}>Guardar</button>
                        <button type="button" className="btn btn-secondary text-sm" onClick={() => { if (window.confirm('¿Descartar el borrador del área?')) void newDraft.setValue(null); }}>Cancelar</button>
                    </div>
                </form>
            )}

            {areas.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center dark:border-gray-600 dark:bg-gray-900/40">
                    <CustomIcon name="rooms" size="md" tone="mist" />
                    <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Crea áreas por defecto o agrega una manual.</p>
                </div>
            ) : (
                <div className="space-y-2">
                    {areas.map((area) => (
                        <div key={area.id}>
                            {editingId === area.id ? (
                                <form onSubmit={handleSaveEdit} className="space-y-2 rounded-2xl border border-primary-300 bg-primary-50/50 p-3 dark:border-primary-700 dark:bg-primary-900/10">
                                    <input className="input text-sm uppercase" placeholder="Nombre" value={editForm.name} onChange={(e) => setEditForm((c) => ({ ...c, name: e.target.value.toUpperCase() }))} required />
                                    {areaInput(editForm, setEditForm)}
                                    <div className="flex gap-2">
                                        <button type="submit" className="btn btn-primary text-sm flex-1">Guardar</button>
                                        <button type="button" className="btn btn-secondary text-sm" onClick={() => { if (window.confirm('¿Descartar la edición del área?')) void editDraft.setValue(null); }}>Cancelar</button>
                                    </div>
                                </form>
                            ) : (
                                <div className="flex items-center gap-1 rounded-2xl border border-gray-200 pr-1 dark:border-gray-700">
                                <button
                                    type="button"
                                    onClick={() => handleEditClick(area)}
                                    disabled={!canEdit}
                                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-gray-800/80"
                                >
                                    <CustomIcon name={getAreaIcon(area.name)} size="xs" tone="mist" />
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">{area.name}</p>
                                        <p className="text-[11px] text-gray-400 dark:text-gray-500">
                                            {getEntitySyncState('area', area.id) === 'pending' && 'Pendiente sync'}
                                            {getEntitySyncState('area', area.id) === 'failed' && 'Error sync'}
                                            {(getEntitySyncState('area', area.id) === 'synced' || getEntitySyncState('area', area.id) === undefined) && 'Guardado'}
                                        </p>
                                    </div>
                                    <span className="shrink-0 text-sm font-bold text-gray-700 dark:text-gray-200">
                                        {area.calculatedAreaM2 != null ? `${Number(area.calculatedAreaM2).toFixed(2)} m²` : '—'}
                                    </span>
                                </button>
                                    {canEdit && (
                                        <button
                                            type="button"
                                            onClick={() => onDeleteArea(area)}
                                            disabled={busyAction === `delete-area-${area.id}`}
                                            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                            aria-label={`Eliminar area ${area.name}`}
                                        >
                                            <CustomIcon name="trash" size="xs" tone="rose" />
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    ))}

                    {areas.length > 0 && (
                        <div className="rounded-2xl bg-gray-50 px-3 py-2 text-xs text-gray-700 dark:bg-gray-900/50 dark:text-gray-200">
                            Total: <span className="font-bold">{totalM2.toFixed(1)} m²</span> · {areas.length} área{areas.length !== 1 ? 's' : ''}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
});
ModuleAreas.displayName = 'ModuleAreas';

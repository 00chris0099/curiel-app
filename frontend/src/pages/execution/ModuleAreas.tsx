import { memo, useEffect, type FormEvent } from 'react';
import { CustomIcon } from '../../components/CustomIcon';
import { type AreaFormState, type AreaMeasurementEdit, emptyAreaForm } from './executionTypes';
import type { InspectionArea } from '../../types';
import { useFieldDraft } from '../../hooks/useFieldDraft';
import { areaFields } from '../../utils/offlineEdits';
import { calculateWallMeasurement, countsTowardArea, isWallArea, wallMeasurementMessage } from '../../utils/wallMeasurements';
import { createLocalId, getServerIdForLocalId } from '../../utils/offlineDb';
import type { OfflineSyncItem } from '../../utils/offlineDb';

type MeasurementDraft = {
    rows?: Record<string, AreaMeasurementEdit>;
    // Shape saved by earlier versions, when only one area could be edited.
    id?: string; initialM2?: string; base?: AreaMeasurementEdit['base']; form?: AreaFormState;
};

const draftRows = (draft: MeasurementDraft | null): Record<string, AreaMeasurementEdit> => {
    if (draft?.rows) return draft.rows;
    if (!draft?.id || !draft.base || !draft.form) return {};
    return { [draft.id]: { base: draft.base, initialM2: draft.initialM2 ?? '', name: draft.form.name,
        category: draft.form.category, m2: draft.form.lengthM } };
};
const rowFor = (area: InspectionArea): AreaMeasurementEdit => {
    const m2 = area.calculatedAreaM2?.toString() ?? '';
    return { base: areaFields(area), initialM2: m2, name: area.name, category: area.category, m2 };
};
const validM2 = (value: string) => value === '' || (Number.isFinite(Number(value)) && Number(value) > 0);

type ModuleAreasProps = {
    accountId: string;
    inspectionId?: string;
    areas: InspectionArea[];
    totalSquareMeters?: number | string | null;
    historical?: boolean;
    registeredTotal?: number | null;
    onReviewDeclaredArea?: () => void;
    busyAction: string | null;
    canEdit: boolean;
    getEntitySyncState: (entityType: OfflineSyncItem['entityType'], entityId: string) => 'pending' | 'failed' | 'synced';
    onCreateDefaultAreas: () => void;
    onCreateArea: (form: AreaFormState, clientId: string) => Promise<boolean>;
    onUpdateAreas?: (edits: Record<string, AreaMeasurementEdit>) => Promise<boolean>;
    onDeleteArea: (area: InspectionArea) => void;
};

export const ModuleAreas = memo(({
    accountId, inspectionId,
    areas,
    totalSquareMeters,
    historical,
    registeredTotal,
    onReviewDeclaredArea,
    busyAction,
    canEdit,
    getEntitySyncState,
    onCreateDefaultAreas,
    onCreateArea,
    onUpdateAreas,
    onDeleteArea,
}: ModuleAreasProps) => {
    const newDraft = useFieldDraft<{ clientId: string; form: AreaFormState }>(accountId, inspectionId, 'inspection', 'new-area');
    const editDraft = useFieldDraft<MeasurementDraft>(accountId, inspectionId, 'inspection', 'edit-area');
    const showForm = !!newDraft.value;
    const form = newDraft.value?.form ?? emptyAreaForm;
    const setForm = (patch: (form: AreaFormState) => AreaFormState) =>
        void newDraft.setValue(previous => previous ? { ...previous, form: patch(previous.form) } : null);
    const editing = canEdit && !!editDraft.value;
    const rows = draftRows(editDraft.value);
    const setRow = (area: InspectionArea, patch: Partial<Pick<AreaMeasurementEdit, 'name' | 'category' | 'm2'>>) =>
        void editDraft.setValue(previous => {
            const current = draftRows(previous);
            return { rows: { ...current, [area.id]: { ...(current[area.id] ?? rowFor(area)), ...patch } } };
        });

    // An area created offline changes its id when it reaches the server.
    const renamedRow = Object.keys(rows).find(id => id.startsWith('local-') && !areas.some(area => area.id === id));
    const setEditDraft = editDraft.setValue;
    useEffect(() => {
        if (!renamedRow) return;
        let active = true;
        void getServerIdForLocalId(accountId, renamedRow).then(serverId => {
            if (!active || !serverId) return;
            void setEditDraft(previous => {
                const { [renamedRow]: row, ...rest } = draftRows(previous);
                return row ? { rows: { [serverId]: row, ...rest } } : previous;
            });
        }).catch(() => undefined);
        return () => { active = false; };
    }, [accountId, renamedRow, setEditDraft]);

    const rooms = areas.filter(area => !isWallArea(area.name));
    const newName = form.name.trim();
    const newArea = { name: newName, category: form.category, calculatedAreaM2: form.lengthM !== '' ? Number(form.lengthM) : null };
    const reservedName = isWallArea(newName);
    const preview = [
        ...rooms.map(area => editing && rows[area.id] ? { name: rows[area.id].name || area.name, category: rows[area.id].category,
            calculatedAreaM2: rows[area.id].m2 !== '' ? Number(rows[area.id].m2) : null } : area),
        ...(showForm && newName && !reservedName ? [newArea] : []),
    ];
    const recorded = calculateWallMeasurement(totalSquareMeters, areas);
    const metric = calculateWallMeasurement(totalSquareMeters, preview);
    const excess = !historical && metric.state === 'excess';
    const invalidRows = Object.values(rows).some(row => !row.name.trim() || isWallArea(row.name) || !validM2(row.m2));
    const newAreaBlocked = reservedName || (excess && countsTowardArea(newArea));
    const wallM2 = historical ? areas.find(area => isWallArea(area.name))?.calculatedAreaM2
        : metric.state === 'ready' ? metric.difference : null;
    const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const draft = newDraft.value;
        if (!draft || !newName || newAreaBlocked || !await newDraft.flush()) return;
        if (await onCreateArea(form, draft.clientId)) await newDraft.clearIfCurrent(draft);
    };

    const handleSaveEdit = async () => {
        const draft = editDraft.value;
        if (!draft || !onUpdateAreas || excess || invalidRows || !await editDraft.flush()) return;
        const present = Object.fromEntries(Object.entries(rows).filter(([id]) => rooms.some(area => area.id === id)));
        if (await onUpdateAreas(present)) await editDraft.clearIfCurrent(draft);
    };

    const handleCancelEdit = () => {
        if (Object.keys(rows).length && !window.confirm('¿Descartar los cambios de las medidas?')) return;
        void editDraft.setValue(null);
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

    // While editing it stays next to Guardar, so a new warning never moves the rows.
    const wallStatus = !historical && (
        <div className={`rounded-xl border px-3 py-2 text-sm ${excess
            ? 'border-red-400 bg-red-50 text-red-800 dark:border-red-700 dark:bg-red-950 dark:text-red-200'
            : 'border-gray-200 dark:border-gray-700'}`}>
            <p role={excess ? 'alert' : 'status'} className={excess ? 'font-semibold' : ''}>{excess || metric.state !== 'ready'
                ? wallMeasurementMessage(metric) : `Quedan ${metric.difference!.toFixed(2)} m² para Muros y vanos.`}</p>
            <p className="text-xs opacity-80">Ambientes: {metric.measured.toFixed(2)} m²{metric.total !== null ? ` · Área declarada: ${metric.total.toFixed(2)} m²` : ''}</p>
            {onReviewDeclaredArea && (metric.state === 'missing-total' || excess) &&
                <button type="button" className="min-h-11 text-blue-700 underline dark:text-blue-300" onClick={onReviewDeclaredArea}>Ver área declarada</button>}
        </div>
    );

    return (
        <div className="space-y-3">
            {!editing && wallStatus}
            {canEdit && !editing && (
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        className="btn btn-primary flex items-center justify-center gap-2 text-sm"
                        disabled={!newDraft.ready || showForm}
                        onClick={() => { void newDraft.setValue({ clientId: createLocalId('local-area'), form: emptyAreaForm }); }}
                    >
                        <CustomIcon name="plus" size="xs" tone="white" />
                        Agregar
                    </button>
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
                    {onUpdateAreas && rooms.length > 0 && (
                        <button type="button" aria-label="Editar medidas" title="Editar medidas"
                            className="btn btn-secondary ml-auto flex min-h-11 min-w-11 items-center justify-center gap-2 px-2 text-sm"
                            disabled={!editDraft.ready || showForm} onClick={() => { void editDraft.setValue({ rows: {} }); }}>
                            <CustomIcon name="pencil" size="xs" tone="mist" />
                            <span className="hidden sm:inline">Editar medidas</span>
                        </button>
                    )}
                </div>
            )}

            {canEdit && showForm && (
                <form onSubmit={handleSubmit} className="space-y-3 rounded-2xl border border-dashed border-gray-300 p-3 dark:border-gray-600">
                    <div className="grid grid-cols-1 gap-2">
                        <input className="input uppercase" placeholder="Nombre del área" value={form.name} onChange={(e) => setForm((c) => ({ ...c, name: e.target.value.toUpperCase() }))} required />
                        {reservedName ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">Muros y vanos ya está incluido y se calcula solo.</p> : <>
                            <input aria-label="Metros cuadrados" className="input" type="number" inputMode="decimal" min="0.01" step="0.01"
                                placeholder="Metros cuadrados (m²)" value={form.lengthM} onChange={event => setForm(previous => ({ ...previous, lengthM: event.target.value, widthM: '1' }))} />
                            <label className="block text-xs">
                                Cómo cuenta en el área del inmueble
                                <select className="input mt-1 text-sm" value={['anexo', 'metraje del inmueble'].includes(form.category) ? form.category : ''}
                                    onChange={event => {
                                        const category = event.target.value;
                                        setForm(previous => ({ ...previous, category: category || 'interior' }));
                                    }}>
                                    <option value="">Según el nombre (cocheras y depósitos se excluyen)</option>
                                    <option value="metraje del inmueble">Incluido en el área declarada</option>
                                    <option value="anexo">Fuera del área declarada</option>
                                </select>
                            </label>
                        </>}
                    </div>
                    <div className="flex gap-2">
                        <button type="submit" className="btn btn-primary text-sm" disabled={busyAction === 'create-area' || newAreaBlocked}>Guardar</button>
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
                <form noValidate onSubmit={event => { event.preventDefault(); void handleSaveEdit(); }} className="space-y-3">
                    <ul className="divide-y divide-gray-200 overflow-hidden rounded-2xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                        {rooms.map((area) => {
                            const row = rows[area.id] ?? rowFor(area);
                            const syncState = getEntitySyncState('area', area.id);
                            const detail = [syncState === 'pending' && 'Pendiente sync', syncState === 'failed' && 'Error sync',
                                !historical && !countsTowardArea(area) && 'Fuera del área declarada'].filter(Boolean).join(' · ');
                            const optional = !countsTowardArea(area) || ['anexo', 'metraje del inmueble'].includes(area.category);
                            return editing ? (
                                <li key={area.id} className="space-y-1 px-2 py-2">
                                    <div className="flex items-center gap-1.5">
                                        <input aria-label={`Nombre de ${area.name}`} className="input min-w-0 flex-1 px-2 text-xs uppercase" value={row.name}
                                            aria-invalid={!row.name.trim() || isWallArea(row.name)}
                                            onChange={event => setRow(area, { name: event.target.value.toUpperCase() })} />
                                        <input aria-label={`Metros cuadrados de ${area.name}`} className="input w-20 shrink-0 px-2 text-right text-sm"
                                            type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="m²" value={row.m2}
                                            aria-invalid={!validM2(row.m2)} onChange={event => setRow(area, { m2: event.target.value })} />
                                        <button type="button" onClick={() => onDeleteArea(area)} disabled={busyAction === `delete-area-${area.id}`}
                                            className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                                            aria-label={`Eliminar area ${area.name}`}>
                                            <CustomIcon name="trash" size="xs" tone="rose" />
                                        </button>
                                    </div>
                                    {optional && (
                                        <label className="flex min-h-11 items-center gap-2 px-1 text-xs">
                                            <input type="checkbox" checked={countsTowardArea(row)}
                                                onChange={event => setRow(area, { category: event.target.checked ? 'metraje del inmueble' : 'anexo' })} />
                                            Cuenta en el área declarada
                                        </label>
                                    )}
                                </li>
                            ) : (
                                <li key={area.id} className="flex min-h-12 items-center gap-3 px-3 py-2">
                                    <CustomIcon name={getAreaIcon(area.name)} size="xs" tone="mist" />
                                    <div className="min-w-0 flex-1">
                                        <p className="break-words text-sm font-semibold text-gray-900 dark:text-white">{area.name}</p>
                                        {detail && <p className="text-xs text-gray-600 dark:text-gray-300">{detail}</p>}
                                    </div>
                                    <span className="shrink-0 text-sm font-bold text-gray-700 dark:text-gray-200">
                                        {area.calculatedAreaM2 != null ? `${Number(area.calculatedAreaM2).toFixed(2)} m²` : 'Sin medir'}
                                    </span>
                                </li>
                            );
                        })}
                        <li className="flex min-h-12 items-center gap-3 bg-gray-50 px-3 py-2 dark:bg-gray-900/50">
                            <CustomIcon name="ruler" size="xs" tone="mist" />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-gray-900 dark:text-white">MUROS Y VANOS</p>
                                {!historical && <p className="text-xs text-gray-600 dark:text-gray-300">Se calcula solo</p>}
                            </div>
                            <span className="shrink-0 text-sm font-bold text-gray-700 dark:text-gray-200">{wallM2 != null ? `${Number(wallM2).toFixed(2)} m²` : '—'}</span>
                        </li>
                        <li className="flex items-center justify-between px-3 py-2 text-sm font-bold">
                            <span>{historical ? 'Total registrado' : recorded.state === 'ready' ? 'Total del inmueble' : 'Ambientes medidos'}</span>
                            <span>{(historical ? registeredTotal ?? areas.reduce((sum, area) => sum + (area.calculatedAreaM2 ?? 0), 0)
                                : recorded.state === 'ready' ? recorded.total! : recorded.measured).toFixed(2)} m²</span>
                        </li>
                    </ul>
                    {editing && (
                        <div className="sticky bottom-0 space-y-2 border-t border-gray-200 bg-white py-3 dark:border-gray-700 dark:bg-gray-900">
                            {invalidRows && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Cada área necesita un nombre propio y una medida mayor que cero (o vacía si aún no la mides).</p>}
                            {wallStatus}
                            <div className="flex gap-2">
                                <button type="submit" className="btn btn-primary min-h-11 flex-1 text-sm disabled:cursor-not-allowed disabled:opacity-50" disabled={excess || invalidRows || busyAction === 'update-areas'}>Guardar medidas</button>
                                <button type="button" className="btn btn-secondary min-h-11 text-sm" onClick={handleCancelEdit}>Cancelar</button>
                            </div>
                        </div>
                    )}
                </form>
            )}
        </div>
    );
});
ModuleAreas.displayName = 'ModuleAreas';

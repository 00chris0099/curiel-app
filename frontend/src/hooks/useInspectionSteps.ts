import { useLocation, useNavigate } from 'react-router-dom';

export type ObservationSteps = {
    areaId: string | null;
    editing: boolean;
    select: (id: string) => void;
    openEditor: () => void;
    closeEditor: () => void;
    closeArea: () => void;
};

export function useInspectionSteps() {
    const location = useLocation();
    const navigate = useNavigate();
    const current = new URLSearchParams(location.search);
    // Links saved before the module was renamed still open it.
    const module = current.get('modulo') === 'consideraciones' ? 'conclusion' : current.get('modulo');
    const areaId = module === 'observaciones' ? current.get('ambiente') : null;
    const editing = Boolean(areaId && current.get('editor') === '1');

    const go = (query: URLSearchParams, closing = false) => {
        const value = query.toString();
        const search = value ? `?${value}` : '';
        if (search === location.search) return;
        if (closing && location.state?.inspectionPreviousSearch === search) {
            navigate(-1);
            return;
        }
        navigate({ pathname: location.pathname, search }, {
            replace: closing, preventScrollReset: true,
            state: closing ? null : { inspectionPreviousSearch: location.search },
        });
    };
    const update = (mod: string | null, area: string | null = null, editor = false, closing = false) => {
        const next = new URLSearchParams(location.search);
        for (const [key, value] of [['modulo', mod], ['ambiente', area], ['editor', editor ? '1' : null]]) {
            if (value) next.set(key!, value);
            else next.delete(key!);
        }
        go(next, closing);
    };

    return {
        module,
        setModule: (next: string | null) => {
            if (next) update(next);
            else if (editing) update('observaciones', areaId, false, true);
            else if (areaId) update('observaciones', null, false, true);
            else update(null, null, false, true);
        },
        openObservationDraft: (id: string) => update('observaciones', id, true),
        observations: {
            areaId, editing, select: (id) => update('observaciones', id),
            openEditor: () => { if (areaId) update('observaciones', areaId, true); },
            closeEditor: () => update('observaciones', areaId, false, true),
            closeArea: () => update('observaciones', null, false, true),
        } satisfies ObservationSteps,
    };
}

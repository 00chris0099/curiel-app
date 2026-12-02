import { useEffect, useState } from 'react';
import { getObservationCatalog, saveObservationCatalog } from '../../utils/offlineDb';

const defaults = [
    'Se observan juntas abiertas. Revisar el sellado.',
    'Se observa una fisura. Evaluar y resanar el acabado.',
    'La puerta roza al cerrar. Revisar su alineación.',
    'Se observan manchas de humedad. Identificar el origen.',
    'La superficie presenta desniveles. Verificar el acabado.',
];

export function ObservationDescriptionCatalog({ accountId, onInsert, onClose }: {
    accountId: string; onInsert: (description: string) => void; onClose: () => void;
}) {
    const [catalog, setCatalog] = useState<string[] | null>(null);
    const [editing, setEditing] = useState<string[] | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        void getObservationCatalog(accountId).then(saved => { if (active) setCatalog(saved ?? defaults); })
            .catch(() => { if (active) setError('No se pudo abrir el catálogo local. Tu descripción sigue intacta.'); });
        return () => { active = false; };
    }, [accountId]);

    const save = async () => {
        if (!editing || saving) return;
        const entries = [...new Set(editing.map(item => item.trim()).filter(Boolean))];
        setSaving(true);
        setError('');
        try {
            await saveObservationCatalog(accountId, entries);
            setCatalog(entries);
            setEditing(null);
        } catch {
            setError('No se pudo guardar el catálogo. Reintenta sin cerrar el editor.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-700" aria-label="Descripciones frecuentes">
            {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
            {!catalog && !error && <p role="status" className="text-sm">Cargando el catálogo…</p>}
            {editing ? (
                <div className="space-y-2">
                    <p className="text-xs text-slate-600 dark:text-slate-300">Los textos se guardan para tu cuenta en este equipo y funcionan sin señal.</p>
                    {editing.map((item, index) => (
                        <div key={index} className="flex items-center gap-2">
                            <input className="input min-w-0 flex-1" aria-label={`Texto frecuente ${index + 1}`}
                                maxLength={240} value={item} disabled={saving}
                                onChange={event => {
                                    const value = event.target.value;
                                    setEditing(previous => previous?.map((entry, i) => i === index ? value : entry) ?? null);
                                }} />
                            <button type="button" disabled={saving} aria-label={`Quitar texto frecuente ${index + 1}`}
                                className="min-h-11 px-2 text-sm text-rose-700 dark:text-rose-300"
                                onClick={() => setEditing(previous => previous?.filter((_, i) => i !== index) ?? null)}>Quitar</button>
                        </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn btn-secondary min-h-11" disabled={saving || editing.length >= 40}
                            onClick={() => setEditing(previous => [...(previous ?? []), ''])}>Agregar texto</button>
                        <button type="button" className="btn btn-primary min-h-11" disabled={saving} onClick={() => void save()}>
                            {saving ? 'Guardando…' : 'Guardar catálogo'}
                        </button>
                        <button type="button" className="btn btn-secondary min-h-11" disabled={saving} onClick={() => setEditing(null)}>Cancelar edición</button>
                    </div>
                </div>
            ) : catalog && (
                <>
                    {!catalog.length && <p className="text-sm">No hay textos frecuentes. Añade los que usas en tus visitas.</p>}
                    <ul className="max-h-48 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-700">
                        {catalog.map(item => <li key={item}><button type="button" onClick={() => { onInsert(item); onClose(); }}
                            className="min-h-11 w-full px-2 py-2 text-left text-sm hover:bg-blue-50 dark:hover:bg-slate-800">{item}</button></li>)}
                    </ul>
                    <button type="button" className="btn btn-secondary min-h-11" onClick={() => setEditing([...catalog])}>Editar catálogo</button>
                </>
            )}
        </section>
    );
}

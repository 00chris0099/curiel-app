import { useId, useState } from 'react';
import { ReportTextFeedback } from './ReportTextFeedback';
import syncService, { pendingReportTextFields } from '../services/sync.service';
import type { OfflineSyncItem } from '../utils/offlineDb';
import { reportTextState, type ReportTextField } from '../utils/reportTextLimits';
import { guardReportTextEdit } from '../utils/guardReportTextEdit';

export function PendingReportTextCorrection({ accountId, item, disabled, onCorrected }: {
    accountId: string;
    item: OfflineSyncItem;
    disabled?: boolean;
    onCorrected: () => void;
}) {
    const id = useId();
    const fields = pendingReportTextFields(item);
    const [values, setValues] = useState<Partial<Record<ReportTextField, string>> | null>(null);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    if (!fields.length) return null;
    if (!values) return <button type="button" className="btn btn-secondary min-h-11" disabled={disabled}
        onClick={() => setValues(Object.fromEntries(fields.map(({ field, value }) => [field, value])))}>Corregir texto pendiente</button>;
    const invalid = fields.some(({ field, kind }) => reportTextState(kind, values[field]).invalid);
    const save = async () => {
        if (invalid || disabled || saving) return;
        setSaving(true);
        setError('');
        try {
            await syncService.correctReportText(accountId, item, values);
            setValues(null);
            onCorrected();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo corregir. El envío anterior se conserva.');
        } finally { setSaving(false); }
    };
    return (
        <div className="w-full space-y-3 rounded-lg border p-3">
            <p>Edita solo el texto marcado. Si hay una foto, no necesitas volver a adjuntarla.</p>
            {fields.map(({ field, kind, label }) => (
                <div key={field}>
                    <label htmlFor={`${id}-${field}`} className="block font-semibold">{label}</label>
                    <textarea id={`${id}-${field}`} className="input mt-1" rows={3} value={values[field] ?? ''}
                        aria-describedby={`${id}-${field}-count`} aria-invalid={reportTextState(kind, values[field]).invalid || undefined}
                        disabled={saving} onChange={event => {
                            const value = event.target.value;
                            if (guardReportTextEdit(kind, values[field] ?? '', value)) setValues(previous => ({ ...previous, [field]: value }));
                        }} />
                    <ReportTextFeedback id={`${id}-${field}-count`} kind={kind} value={values[field]} />
                </div>
            ))}
            {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary min-h-11" disabled={invalid || disabled || saving}
                    onClick={() => void save()}>Guardar corrección</button>
                <button type="button" className="btn btn-secondary min-h-11" disabled={saving}
                    onClick={() => { setValues(null); setError(''); }}>Volver</button>
            </div>
        </div>
    );
}

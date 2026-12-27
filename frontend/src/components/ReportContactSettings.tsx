import { useEffect, useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import apiClient, { getApiErrorMessage } from '../api/axios';

type Contact = { phone: string; email: string };

// Only the superadmin sees this block. The same limits are enforced by the server.
export function ReportContactSettings() {
    const [contact, setContact] = useState<Contact>();
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const request = new AbortController();
        apiClient.get('/admin/settings/report-contact', { signal: request.signal }).then(({ data }) => {
            setError('');
            setContact({ phone: data.data?.phone ?? '', email: data.data?.email ?? '' });
        }).catch((err: unknown) => {
            if (!request.signal.aborted) setError(getApiErrorMessage(err, 'No se pudieron cargar los datos de contacto'));
        });
        return () => request.abort();
    }, [attempt]);

    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (!contact || saving) return;
        setSaving(true);
        try {
            await apiClient.put('/admin/settings/report-contact', contact);
            toast.success('Datos del informe guardados');
        } catch (err: unknown) {
            toast.error(getApiErrorMessage(err, 'No se pudieron guardar los datos'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={event => void save(event)} className="rounded-lg border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
            <h2 className="text-sm font-bold text-gray-900 dark:text-white">Celular y correo del informe</h2>
            <p className="mb-4 text-xs text-gray-600 dark:text-gray-300">Salen en el pie de cada hoja. Solo tú, como superadministrador, puedes verlos aquí y cambiarlos.</p>
            {error ? <div role="alert" className="text-sm text-red-700 dark:text-red-300">
                <p>{error}</p>
                <button type="button" className="btn btn-secondary mt-2 min-h-11" onClick={() => setAttempt(value => value + 1)}>Reintentar</button>
            </div> : <>
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-sm font-medium">Celular
                        <input type="tel" className="input mt-1 w-full" maxLength={20} disabled={!contact} value={contact?.phone ?? ''}
                            onChange={event => setContact(current => current && { ...current, phone: event.target.value })} />
                    </label>
                    <label className="text-sm font-medium">Correo
                        <input type="email" className="input mt-1 w-full" maxLength={40} disabled={!contact} value={contact?.email ?? ''}
                            onChange={event => setContact(current => current && { ...current, email: event.target.value })} />
                    </label>
                </div>
                <button type="submit" className="btn btn-primary mt-3 min-h-11" disabled={!contact || saving}>{saving ? 'Guardando…' : 'Guardar datos'}</button>
            </>}
        </form>
    );
}

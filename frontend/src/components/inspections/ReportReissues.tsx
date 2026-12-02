import { useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../api/axios';
import inspectionService from '../../services/inspection.service';
import type { InspectionReportReissues } from '../../types';
import { useConfirmDialog } from '../common/useConfirmDialog';

const copyDate = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });

export function ReportReissues({ inspectionId, online, onOpen }: { inspectionId: string; online: boolean; onOpen: (version: string) => void }) {
    const [history, setHistory] = useState<InspectionReportReissues>();
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const request = useRef<AbortController>(null);
    const confirming = useRef(false);
    const { confirm, ConfirmDialog } = useConfirmDialog();

    useEffect(() => {
        if (!online) return;
        const controller = new AbortController();
        void inspectionService.listReportReissues(inspectionId, controller.signal).then(result => {
            if (controller.signal.aborted) return;
            setHistory(result);
            setError('');
        }).catch((err: unknown) => {
            if (!controller.signal.aborted) setError(getApiErrorMessage(err, 'No se pudieron consultar las copias del informe.'));
        });
        return () => controller.abort();
    }, [inspectionId, online, refresh]);

    useEffect(() => () => request.current?.abort(), []);

    const create = async () => {
        if (!history || !online || request.current || confirming.current) return;
        confirming.current = true;
        try {
            const source = history.origin === 'archived'
                ? 'La copia usará los datos de la versión aprobada, sin reproducir sus firmas.'
                : 'No hay una versión aprobada guardada. La copia se reconstruirá con los datos registrados.';
            if (!await confirm({ title: '¿Generar copia con DEPAINSPECT?', message: `${source} No reemplaza ningún informe ni envía correo.`, confirmText: 'Generar copia', variant: 'info' })) return;
        } finally {
            confirming.current = false;
        }
        const controller = new AbortController();
        request.current = controller;
        setBusy(true);
        setError('');
        try {
            const copy = await inspectionService.createReportReissue(inspectionId, controller.signal);
            if (controller.signal.aborted) return;
            setHistory(current => current && ({ ...current, copies: [copy, ...current.copies.filter(entry => entry.version !== copy.version)] }));
            onOpen(copy.version);
        } catch (err) {
            if (!controller.signal.aborted) setError(getApiErrorMessage(err, 'No se pudo confirmar la generación. Puedes consultar las copias o volver a intentarlo.'));
        } finally {
            if (!controller.signal.aborted) setBusy(false);
            request.current = null;
        }
    };

    return (
        <section aria-label="Copias DEPAINSPECT" className="card space-y-3 border-l-4 border-l-amber-400 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="font-semibold">Copias DEPAINSPECT</h2>
                    <p className="text-gray-600 dark:text-gray-300">Copias de consulta. No reemplazan el original ni se envían al cliente.</p>
                </div>
                {online && history && <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => { void create(); }}>
                    {busy ? 'Registrando copia…' : 'Generar con plantilla actual'}
                </button>}
            </div>
            {!online ? <p role="status">Conéctate para consultar o generar copias.</p> : (
                <>
                    {error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-red-700 dark:text-red-300">{error}</p>
                        <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Consultar copias</button>
                    </div>}
                    {!history && !error && <p role="status">Consultando copias…</p>}
                    {history?.origin === 'reconstructed' && <p className="text-amber-900 dark:text-amber-200">No hay una versión aprobada guardada; las nuevas copias usarán los datos registrados.</p>}
                    {history?.copies.length === 0 && <p>Aún no hay copias para esta inspección.</p>}
                    {!!history?.copies.length && <ul className="divide-y divide-slate-200 dark:divide-slate-700">
                        {history.copies.map(copy => (
                            <li key={copy.version} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                <div>
                                    <p className="font-medium">{copyDate.format(new Date(copy.createdAt))} <span className="font-mono text-xs">· {copy.version.slice(0, 8)}</span></p>
                                    <p className="text-xs text-gray-600 dark:text-gray-300">{copy.sourceVersion ? 'Basada en la versión aprobada' : 'Reconstruida con los datos registrados'}</p>
                                </div>
                                <button type="button" className="btn btn-secondary min-h-11" aria-label={`Abrir copia ${copy.version.slice(0, 8)}`} onClick={() => onOpen(copy.version)}>Abrir copia</button>
                            </li>
                        ))}
                    </ul>}
                </>
            )}
            <ConfirmDialog />
        </section>
    );
}

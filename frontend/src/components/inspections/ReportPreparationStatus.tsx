import { useEffect, useState } from 'react';
import { getApiErrorMessage } from '../../api/axios';
import inspectionService from '../../services/inspection.service';
import type { InspectionReportPreparation } from '../../types';

const stateMessage: Record<InspectionReportPreparation['status'], string> = {
    idle: 'Todavía no hay un PDF preparado para esta versión.',
    pending: 'Preparando el PDF. Puedes continuar sin esperar aquí.',
    processing: 'Preparando el PDF. Puedes continuar sin esperar aquí.',
    ready: 'PDF listo para revisar. Aún no se ha enviado al cliente.',
    failed: 'No se pudo preparar el PDF. Puedes reintentar sin perder la evidencia.',
};

export function ReportPreparationStatus({ inspectionId, online }: { inspectionId: string; online: boolean }) {
    const [preparation, setPreparation] = useState<InspectionReportPreparation | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [refresh, setRefresh] = useState(0);

    useEffect(() => {
        if (!online) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const read = async () => {
            try {
                const result = await inspectionService.getReportPreparation(inspectionId, controller.signal);
                if (controller.signal.aborted) return;
                setPreparation(result);
                setError('');
                if (result.status === 'pending' || result.status === 'processing') timer = setTimeout(() => { void read(); }, 8000);
            } catch (err) {
                if (!controller.signal.aborted) setError(getApiErrorMessage(err, 'No se pudo consultar el estado del PDF.'));
            }
        };
        void read();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [inspectionId, online, refresh]);

    const retry = async () => {
        setBusy(true);
        try {
            const result = await inspectionService.retryReportPreparation(inspectionId);
            setPreparation(result);
            setError('');
            if (result.status !== 'ready') setRefresh(value => value + 1);
        } catch (err) {
            setError(getApiErrorMessage(err, 'No se pudo confirmar la solicitud. Consulta el estado antes de reintentar.'));
        } finally {
            setBusy(false);
        }
    };

    const status = preparation?.status;
    return (
        <section aria-label="Borrador PDF" className="card flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="space-y-1">
                <h2 className="font-semibold">Borrador PDF</h2>
                <p role="status" className="text-gray-600 dark:text-gray-300">
                    {!online ? 'Conéctate para consultar el estado del PDF.' : busy ? 'Solicitando preparación…' : error ? 'Estado no disponible.' : status ? stateMessage[status] : 'Consultando estado…'}
                </p>
                {online && error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
            </div>
            {online && error && <button type="button" className="btn btn-secondary min-h-11" onClick={() => setRefresh(value => value + 1)}>Consultar estado</button>}
            {online && !error && (status === 'idle' || status === 'failed') && (
                <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => { void retry(); }}>
                    {status === 'failed' ? 'Reintentar PDF' : 'Preparar PDF'}
                </button>
            )}
        </section>
    );
}

import { useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../api/axios';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { CustomIcon } from '../CustomIcon';
import inspectionService from '../../services/inspection.service';
import { ReportExportStillPreparing, ReportVersionChangedError } from '../../services/reportExport';
import type { InspectionReportFormat } from '../../types';

type ReportPreviewProps = {
    inspectionId: string;
    projectName: string;
    reissueVersion?: string;
    isOpen: boolean;
    onClose: () => void;
};

type DownloadState = { status: 'pending' | 'paused' | 'done' | 'failed'; message: string };
const labels = { pdf: 'PDF', docx: 'Word' } as const;

function saveReport(blob: Blob, projectName: string, format: InspectionReportFormat, reissueVersion?: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const name = projectName.trim().replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 80);
    link.href = url;
    const prefix = reissueVersion ? `copia-depainspect-${reissueVersion.slice(0, 8)}` : 'informe-inspeccion';
    link.download = `${prefix}-${name || 'curiel'}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReportPreviewSession({ inspectionId, projectName, reissueVersion, onClose }: Omit<ReportPreviewProps, 'isOpen'>) {
    const dialog = useRef<HTMLDialogElement>(null);
    const requests = useRef(new Map<InspectionReportFormat, AbortController>());
    const [preview, setPreview] = useState<{ html: string; version: string }>();
    const [error, setError] = useState<string>();
    const [revision, setRevision] = useState(0);
    const [downloads, setDownloads] = useState<Partial<Record<InspectionReportFormat, DownloadState>>>({});
    const [versionChanged, setVersionChanged] = useState(false);
    const { effectiveOnline } = useOnlineStatus();

    useEffect(() => {
        const modal = dialog.current;
        modal?.showModal();
        const active = requests.current;
        return () => {
            active.forEach((request) => request.abort());
            active.clear();
            modal?.close();
        };
    }, []);

    useEffect(() => {
        if (!effectiveOnline || preview) return;
        const request = new AbortController();
        void inspectionService.previewReport(inspectionId, request.signal, reissueVersion).then((result) => {
            if (!request.signal.aborted) { setError(undefined); setPreview(result); }
        }).catch((err: unknown) => {
            if (!request.signal.aborted) setError(getApiErrorMessage(err, 'No se pudo cargar la vista previa.'));
        });
        return () => request.abort();
    }, [inspectionId, reissueVersion, revision, effectiveOnline, preview]);

    useEffect(() => {
        if (effectiveOnline || !requests.current.size) return;
        const paused = [...requests.current.entries()];
        requests.current.clear();
        paused.forEach(([, request]) => request.abort());
        setDownloads(current => {
            const next = { ...current };
            for (const [format] of paused) next[format] = { status: 'paused', message: `Descarga de ${labels[format]} en pausa. El servidor puede seguir preparando el informe.` };
            return next;
        });
    }, [effectiveOnline]);

    const refresh = () => {
        requests.current.forEach((request) => request.abort());
        requests.current.clear();
        setDownloads({});
        setVersionChanged(false);
        setPreview(undefined);
        setError(undefined);
        setRevision((value) => value + 1);
    };

    const download = async (format: InspectionReportFormat) => {
        if (!effectiveOnline || !preview || versionChanged || requests.current.has(format)) return;
        const request = new AbortController();
        requests.current.set(format, request);
        const progress = (state: DownloadState) => {
            if (!request.signal.aborted) setDownloads((current) => ({ ...current, [format]: state }));
        };
        progress({ status: 'pending', message: `Consultando ${labels[format]}…` });
        try {
            const method = format === 'pdf' ? inspectionService.downloadReport : inspectionService.downloadReportDocx;
            const blob = await method(inspectionId, {
                version: preview.version,
                reissueVersion,
                signal: request.signal,
                retry: downloads[format]?.status === 'failed',
                onPending: () => progress({ status: 'pending', message: `Preparando ${labels[format]} en segundo plano…` }),
            });
            if (request.signal.aborted) return;
            saveReport(blob, projectName, format, reissueVersion);
            progress({ status: 'done', message: `Descarga de ${labels[format]} iniciada.` });
        } catch (err: unknown) {
            if (!request.signal.aborted && err instanceof ReportVersionChangedError) {
                requests.current.forEach((other) => { if (other !== request) other.abort(); });
                setDownloads({});
                setVersionChanged(true);
                return;
            }
            progress({ status: err instanceof ReportExportStillPreparing ? 'paused' : 'failed',
                message: getApiErrorMessage(err, `No se pudo descargar ${labels[format]}.`) });
        } finally {
            if (requests.current.get(format) === request) requests.current.delete(format);
        }
    };

    return (
        <dialog
            ref={dialog}
            aria-labelledby="report-preview-title"
            onCancel={(event) => { event.preventDefault(); onClose(); }}
            className="m-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-white text-slate-900 backdrop:bg-slate-950/75 dark:bg-slate-950 dark:text-slate-100 sm:h-[94dvh] sm:w-[calc(100%_-_2rem)] sm:max-w-6xl sm:rounded-xl"
        >
            <div className="flex h-full flex-col">
                <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900 sm:px-6">
                    <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                            <p className="text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400">{reissueVersion ? 'Copia DEPAINSPECT · No sustituye el informe original' : 'Informe de inspección'}</p>
                            <h2 id="report-preview-title" className="truncate text-lg font-semibold sm:text-xl">{projectName || 'Vista previa'}</h2>
                        </div>
                        <button type="button" onClick={onClose} className="shrink-0 rounded-md px-3 py-2 text-sm font-medium hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800">
                            Cerrar
                        </button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button type="button" onClick={() => void download('docx')} disabled={!effectiveOnline || !preview || versionChanged || downloads.docx?.status === 'pending'}
                            className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50">
                            {downloads.docx?.status === 'paused' ? 'Continuar Word' : downloads.docx?.status === 'failed' ? 'Reintentar Word' : 'Descargar Word'}
                        </button>
                        <button type="button" onClick={() => void download('pdf')} disabled={!effectiveOnline || !preview || versionChanged || downloads.pdf?.status === 'pending'}
                            className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800">
                            {downloads.pdf?.status === 'paused' ? 'Continuar PDF' : downloads.pdf?.status === 'failed' ? 'Reintentar PDF' : 'Descargar PDF'}
                        </button>
                        {(preview || error) && (
                            <button type="button" onClick={refresh} disabled={!effectiveOnline} className="px-2 py-2 text-sm font-medium text-blue-700 underline-offset-4 hover:underline disabled:opacity-50 dark:text-blue-300">
                                {versionChanged ? 'Cargar versión actual' : error ? 'Reintentar vista previa' : 'Actualizar vista previa'}
                            </button>
                        )}
                    </div>
                    <div aria-live="polite" className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        {!effectiveOnline ? <p>Sin conexión con el servidor. Podrás consultar y descargar al reconectar.</p>
                            : versionChanged ? <p className="text-amber-800 dark:text-amber-200">El informe cambió. Carga la versión actual y revísala antes de descargar.</p>
                            : !downloads.pdf && !downloads.docx && <p>Revisa el informe mientras se prepara el PDF. El Word se puede editar después de descargarlo.</p>}
                        {Object.entries(downloads).map(([format, state]) => (
                            <p key={format} className={state.status === 'failed' ? 'text-red-700 dark:text-red-300' : undefined}>{state.message}</p>
                        ))}
                    </div>
                </header>
                <div className="relative flex min-h-0 flex-1 justify-center bg-slate-100 dark:bg-slate-800">
                    {preview ? (
                        <iframe title="Vista previa del informe de inspección" sandbox="" referrerPolicy="no-referrer" srcDoc={preview.html}
                            className="h-full w-full max-w-[900px] border-0 bg-white shadow-sm" />
                    ) : (
                        <div className="flex max-w-sm items-center gap-3 self-center px-4 text-sm" role={error ? 'alert' : 'status'}>
                            {!error && effectiveOnline && <CustomIcon name="sync" size="sm" spin />}
                            {!effectiveOnline ? 'Esperando conexión para abrir el informe…' : error || 'Cargando la vista previa…'}
                        </div>
                    )}
                </div>
            </div>
        </dialog>
    );
}

export const ReportPreview = ({ isOpen, ...props }: ReportPreviewProps) =>
    isOpen && props.inspectionId ? <ReportPreviewSession key={`${props.inspectionId}:${props.reissueVersion || 'original'}`} {...props} /> : null;

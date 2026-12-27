import { useEffect, useRef, useState } from 'react';
import { getApiErrorMessage } from '../../api/axios';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { CustomIcon } from '../CustomIcon';
import inspectionService from '../../services/inspection.service';
import { ReportExportStillPreparing } from '../../services/reportExport';
import { PdfPages } from './PdfPages';

type ReportPreviewProps = {
    inspectionId: string;
    projectName: string;
    reissueVersion?: string;
    isOpen: boolean;
    onClose: () => void;
};

function saveReport(blob: Blob, projectName: string, reissueVersion?: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const name = projectName.trim().replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 80);
    link.href = url;
    const prefix = reissueVersion ? `copia-informe-${reissueVersion.slice(0, 8)}` : 'informe-inspeccion';
    link.download = `${prefix}-${name || 'inmueble'}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReportPreviewSession({ inspectionId, projectName, reissueVersion, onClose }: Omit<ReportPreviewProps, 'isOpen'>) {
    const dialog = useRef<HTMLDialogElement>(null);
    // The sheets on screen and the downloaded file are the same PDF.
    const [file, setFile] = useState<Blob>();
    const [problem, setProblem] = useState<{ message: string; failed: boolean }>();
    const [attempt, setAttempt] = useState(0);
    const retry = useRef(false);
    const { effectiveOnline } = useOnlineStatus();

    useEffect(() => {
        const modal = dialog.current;
        modal?.showModal();
        return () => modal?.close();
    }, []);

    useEffect(() => {
        if (!effectiveOnline || file) return;
        const request = new AbortController();
        void inspectionService.downloadReport(inspectionId, { reissueVersion, signal: request.signal, retry: retry.current }).then(pdf => {
            if (!request.signal.aborted) { setProblem(undefined); setFile(pdf); }
        }).catch((err: unknown) => {
            if (!request.signal.aborted) setProblem({
                message: getApiErrorMessage(err, 'No se pudo preparar el informe.'), failed: !(err instanceof ReportExportStillPreparing),
            });
        });
        return () => request.abort();
    }, [attempt, effectiveOnline, file, inspectionId, reissueVersion]);

    const refresh = () => {
        retry.current = Boolean(problem?.failed);
        setFile(undefined);
        setProblem(undefined);
        setAttempt(value => value + 1);
    };

    return (
        <dialog
            ref={dialog}
            aria-labelledby="report-preview-title"
            onCancel={(event) => { event.preventDefault(); onClose(); }}
            className="m-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-white text-slate-900 backdrop:bg-slate-950/75 dark:bg-slate-950 dark:text-slate-100 sm:h-[94dvh] sm:w-[calc(100%_-_2rem)] sm:max-w-6xl sm:rounded-xl"
        >
            <div className="flex h-full flex-col">
                <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900 sm:px-6">
                    <div className="min-w-0 flex-1 basis-full sm:basis-0">
                        <h2 id="report-preview-title" className="truncate text-base font-semibold sm:text-lg">{projectName || 'Informe de inspección'}</h2>
                        {reissueVersion && <p className="text-xs text-slate-600 dark:text-slate-300">Copia · No sustituye el informe original</p>}
                    </div>
                    <button type="button" onClick={() => { if (file) saveReport(file, projectName, reissueVersion); }} disabled={!file}
                        className="min-h-11 flex-1 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-50 sm:flex-none">
                        Descargar PDF
                    </button>
                    {(file || problem) && (
                        <button type="button" onClick={refresh} disabled={!effectiveOnline}
                            className="min-h-11 rounded-md px-3 text-sm font-medium text-blue-700 hover:bg-slate-100 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-slate-800">
                            {problem ? 'Reintentar' : 'Actualizar'}
                        </button>
                    )}
                    <button type="button" onClick={onClose} className="min-h-11 rounded-md px-3 text-sm font-medium hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800">
                        Cerrar
                    </button>
                </header>
                <div className="relative flex min-h-0 flex-1 justify-center bg-slate-200 dark:bg-slate-800">
                    {file ? <PdfPages file={file} /> : (
                        <div className="flex max-w-sm items-center gap-3 self-center px-4 text-sm" role={problem ? 'alert' : 'status'}>
                            {!problem && effectiveOnline && <CustomIcon name="sync" size="sm" spin />}
                            {!effectiveOnline ? 'Esperando conexión para abrir el informe…' : problem?.message || 'Preparando el PDF…'}
                        </div>
                    )}
                </div>
            </div>
        </dialog>
    );
}

export const ReportPreview = ({ isOpen, ...props }: ReportPreviewProps) =>
    isOpen && props.inspectionId ? <ReportPreviewSession key={`${props.inspectionId}:${props.reissueVersion || 'original'}`} {...props} /> : null;

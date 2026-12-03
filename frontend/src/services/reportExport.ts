import axios from 'axios';
import apiClient from '../api/axios';
import type { ApiResponse, InspectionReportJobStatus, InspectionReportFormat } from '../types';

export interface ReportDownloadOptions {
    signal?: AbortSignal;
    version?: string;
    reissueVersion?: string;
    retry?: boolean;
    onPending?: () => void;
}

const mimeTypes: Record<InspectionReportFormat, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const signatures: Record<InspectionReportFormat, number[]> = {
    pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
    docx: [0x50, 0x4b, 0x03, 0x04],       // Contenedor ZIP de un Word.
};

async function isExpectedFile(blob: Blob, format: InspectionReportFormat, contentType: unknown) {
    if (String(contentType || blob.type).split(';', 1)[0].trim().toLowerCase() !== mimeTypes[format]) return false;
    const signature = signatures[format];
    const bytes = new Uint8Array(await blob.slice(0, signature.length).arrayBuffer());
    return signature.every((byte, index) => bytes[index] === byte);
}

const pollDelay = (retryAfter: unknown) => Math.max(3000, Math.min(10000, (Number(retryAfter) || 3) * 1000));
const versionPattern = /^[a-f0-9]{64}$/;

export function inspectionReportPath(id: string, reissueVersion?: string) {
    const base = `/inspections/${id}/report`;
    if (!reissueVersion) return base;
    if (!versionPattern.test(reissueVersion)) throw new Error('La versión de la copia no es válida.');
    return `${base}/reissues/${reissueVersion}`;
}

export class ReportVersionChangedError extends Error {
    constructor(message = 'El informe cambió. Actualiza la vista previa antes de volver a descargar.') {
        super(message);
        this.name = 'ReportVersionChangedError';
    }
}

export class ReportExportStillPreparing extends Error {
    constructor() {
        super('El informe sigue en preparación. Puedes continuar la descarga sin iniciar otra generación.');
        this.name = 'ReportExportStillPreparing';
    }
}

function checkVersion(expected: string | undefined, received: unknown) {
    if (typeof received !== 'string' || !versionPattern.test(received)) {
        throw new Error('No se pudo verificar la versión del informe. Vuelve a intentarlo.');
    }
    if (expected && expected !== received) throw new ReportVersionChangedError();
    return received;
}

function delay(ms: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', abort, { once: true });
    });
}

async function readBlob<T>(blob: Blob): Promise<T | null> {
    try {
        return JSON.parse(await blob.text()) as T;
    } catch {
        return null;
    }
}

async function retryReportRequest<T>(request: () => Promise<T>, deadline: number, signal?: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        try {
            return await request();
        } catch (error) {
            const transient = axios.isAxiosError(error) && !axios.isCancel(error) && (
                [408, 502, 503, 504].includes(error.response?.status ?? 0)
                || ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error.code || '')
            );
            const wait = 1500 * 2 ** attempt;
            if (!transient || attempt >= 2 || Date.now() + wait >= deadline) throw error;
            await delay(wait, signal);
        }
    }
}

export function retryReportPreview<T>(request: () => Promise<T>, signal?: AbortSignal) {
    return retryReportRequest(request, Date.now() + 35_000, signal);
}

export async function downloadInspectionExport(id: string, format: InspectionReportFormat, options: ReportDownloadOptions = {}): Promise<Blob> {
    const { signal, onPending } = options;
    let version = options.version ?? options.reissueVersion;
    let retry = options.retry;
    const base = inspectionReportPath(id, options.reissueVersion);
    const url = format === 'pdf' ? base : `${base}/docx`;
    const deadline = Date.now() + 10 * 60 * 1000;
    try {
        while (Date.now() < deadline) {
            const response = await retryReportRequest(() => apiClient.get<Blob>(url, {
                responseType: 'blob', signal, timeout: 30000,
                params: { version, retry: retry ? '1' : undefined },
            }), deadline, signal);
            retry = false;

            if (response.status === 200) {
                if (!await isExpectedFile(response.data, format, response.headers['content-type'])) {
                    throw new Error('El servidor no devolvió un archivo de informe válido.');
                }
                checkVersion(version, response.headers['x-report-version']);
                return response.data;
            }
            if (response.status !== 202) throw new Error('El informe no está disponible.');
            const receipt = await readBlob<ApiResponse<InspectionReportJobStatus>>(response.data);
            version = checkVersion(version, receipt?.data?.version);
            onPending?.();

            let interval = pollDelay(response.headers['retry-after']);
            while (Date.now() < deadline) {
                await delay(interval, signal);
                const statusResponse = await retryReportRequest(() => apiClient.get<ApiResponse<InspectionReportJobStatus>>(`${base}/status`, {
                    params: { version, format }, signal, timeout: 20000,
                }), deadline, signal);
                const job = statusResponse.data.data;
                checkVersion(version, job?.version);
                if (job?.status === 'idle' || job?.status === 'completed') break;
                if (job?.status === 'failed') throw new Error(job.error || 'No se pudo preparar el informe.');
                interval = Math.min(10000, interval + 1000);
            }
        }
        throw new ReportExportStillPreparing();
    } catch (error: unknown) {
        if (axios.isAxiosError(error) && error.response) {
            type ErrorPayload = { message?: string; error?: { message?: string; code?: string } };
            const payload: unknown = error.response.data;
            const body = payload instanceof Blob ? await readBlob<ErrorPayload>(payload) : payload as ErrorPayload | null;
            const message = body?.error?.message || body?.message;
            if (error.response.status === 409 && body?.error?.code === 'REPORT_VERSION_CHANGED') {
                throw new ReportVersionChangedError(message);
            }
            if (message || payload instanceof Blob) throw new Error(message || 'No se pudo descargar el informe.');
        }
        throw error;
    }
}

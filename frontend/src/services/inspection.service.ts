import axios from 'axios';
import apiClient from '../api/axios';
import { downloadInspectionExport, inspectionReportPath, retryReportPreview, ReportVersionChangedError, type ReportDownloadOptions } from './reportExport';
import type {
    Inspection,
    InspectionArea,
    InspectionExecutionData,
    InspectionExecutionSummary,
    InspectionPhoto,
    InspectionObservation,
    InspectionStats,
    InspectionConclusionDraft,
    InspectionReportDelivery,
    InspectionReportPreparation,
    InspectionReportReissue,
    InspectionReportReissues,
    InspectionFilters,
    CreateInspectionAreaDto,
    CreateInspectionDto,
    CreateInspectionObservationDto,
    CreateInspectionPhotoDto,
    CompleteInspectionDto,
    UpdateInspectionDto,
    UpdateInspectionStatusDto,
    UpdateInspectionAreaDto,
    UpdateInspectionExecutionSummaryDto,
    UpdateInspectionObservationDto,
    UpdateInspectionPhotoDto,
    ApiResponse,
    PaginatedResponse,
} from '../types';

interface ExecutionAreaMutationResponse {
    area: InspectionArea;
    summary: InspectionExecutionSummary;
}

interface ExecutionObservationMutationResponse {
    observation: InspectionObservation;
    summary: InspectionExecutionSummary;
}

interface ExecutionPhotoMutationResponse {
    photo: InspectionPhoto;
    summary: InspectionExecutionSummary;
}

interface ExecutionSummaryResponse {
    summary: InspectionExecutionSummary;
}

interface ExecutionCompletionResponse {
    inspection: Inspection;
    summary: InspectionExecutionSummary;
}

interface ExecutionDefaultAreasResponse {
    createdCount: number;
    summary: InspectionExecutionSummary;
    areas: Array<Pick<InspectionArea, 'name' | 'category' | 'sortOrder' | 'status'>>;
}

const normalizeExecutionData = (payload: unknown): InspectionExecutionData => {
    const source = (payload && typeof payload === 'object' && 'data' in (payload as Record<string, unknown>))
        ? (payload as { data?: unknown }).data
        : payload;

    const execution = (source && typeof source === 'object' ? source : {}) as Partial<InspectionExecutionData>;
    const areas = Array.isArray(execution.areas) ? execution.areas : [];
    const observations = Array.isArray(execution.observations) ? execution.observations : [];
    const photos = Array.isArray(execution.photos) ? execution.photos : [];
    const summary = execution.summary ?? null;

    const stats = execution.stats ?? {
        totalAreaM2: areas.reduce((sum, area) => sum + Number(area?.calculatedAreaM2 || 0), 0),
        areasRegistered: areas.length,
        totalObservations: observations.length,
        criticalObservations: observations.filter((item) => item?.severity === 'critica').length,
        highObservations: observations.filter((item) => item?.severity === 'alta').length,
        mediumObservations: observations.filter((item) => item?.severity === 'media').length,
        lightObservations: observations.filter((item) => item?.severity === 'leve').length,
        photosCount: photos.length,
        reportStatus: summary?.reportStatus || 'borrador',
    };

    return {
        inspection: (execution.inspection || null) as InspectionExecutionData['inspection'],
        areas,
        observations,
        photos,
        summary,
        stats,
    };
};

const parseBlobErrorMessage = async (blob: Blob, fallback: string) => {
    try {
        const text = await blob.text();
        const parsed = JSON.parse(text) as { message?: string; error?: { message?: string } };
        return parsed.error?.message || parsed.message || text || fallback;
    } catch {
        return fallback;
    }
};

const parseRequiresAuthResponse = async (blob: Blob): Promise<{ requiresAuth: true; authUrl: string } | null> => {
    try {
        const text = await blob.text();
        const parsed = JSON.parse(text) as {
            requiresAuth?: boolean;
            data?: { authUrl?: string };
        };
        if (parsed.requiresAuth && parsed.data?.authUrl) {
            return { requiresAuth: true, authUrl: parsed.data.authUrl };
        }
    } catch {
        // not JSON
    }
    return null;
};

const inspectionService = {
    async getInspections(filters: InspectionFilters = {}, signal?: AbortSignal): Promise<PaginatedResponse<Inspection>> {
        const response = await apiClient.get<PaginatedResponse<Inspection>>('/inspections', {
            params: filters, signal, timeout: 10_000,
        });
        return response.data;
    },

    async getInspectionById(id: string, signal?: AbortSignal): Promise<Inspection> {
        const response = await apiClient.get<ApiResponse<Inspection>>(`/inspections/${id}`, { signal, timeout: 10_000 });
        if (!response.data.data) {
            throw new Error('La inspeccion solicitada no existe');
        }

        return response.data.data;
    },

    async getReportPreparation(id: string, signal?: AbortSignal): Promise<InspectionReportPreparation> {
        const { data } = await apiClient.get<ApiResponse<InspectionReportPreparation>>(`/inspections/${id}/report/preparation`, { signal, timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo consultar la preparación del PDF.');
        return data.data;
    },

    async retryReportPreparation(id: string): Promise<InspectionReportPreparation> {
        const { data } = await apiClient.post<ApiResponse<InspectionReportPreparation>>(`/inspections/${id}/report/preparation/retry`, undefined, { timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo confirmar la solicitud de preparación.');
        return data.data;
    },

    async getConclusionDraft(id: string, signal?: AbortSignal): Promise<InspectionConclusionDraft> {
        const { data } = await apiClient.get<ApiResponse<InspectionConclusionDraft>>(`/inspections/${id}/report/conclusion`, { signal, timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo consultar la conclusión.');
        return data.data;
    },

    async prepareConclusionDraft(id: string, signal?: AbortSignal): Promise<InspectionConclusionDraft> {
        const { data } = await apiClient.post<ApiResponse<InspectionConclusionDraft>>(`/inspections/${id}/report/conclusion/prepare`, undefined, { signal, timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo solicitar la propuesta de conclusión.');
        return data.data;
    },

    async saveReviewedConclusion(id: string, revision: string, generalConclusion: string, signal?: AbortSignal): Promise<InspectionConclusionDraft> {
        const { data } = await apiClient.put<ApiResponse<InspectionConclusionDraft>>(`/inspections/${id}/report/conclusion`, { revision, generalConclusion }, { signal, timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo confirmar el guardado de la conclusión.');
        return data.data;
    },

    async getReportDelivery(id: string, signal?: AbortSignal): Promise<InspectionReportDelivery> {
        const { data } = await apiClient.get<ApiResponse<InspectionReportDelivery>>(`/inspections/${id}/report/delivery`, { signal, timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo consultar el envío del informe.');
        return data.data;
    },

    async retryReportDelivery(id: string): Promise<InspectionReportDelivery> {
        const { data } = await apiClient.post<ApiResponse<InspectionReportDelivery>>(`/inspections/${id}/report/delivery/retry`, undefined, { timeout: 10_000 });
        if (!data.data) throw new Error('No se pudo confirmar la solicitud de envío.');
        return data.data;
    },

    async createInspection(data: CreateInspectionDto): Promise<Inspection> {
        const response = await apiClient.post<ApiResponse<Inspection>>('/inspections', data);
        if (!response.data.data) {
            throw new Error('No se pudo crear la inspeccion');
        }

        return response.data.data;
    },

    async updateInspection(id: string, data: UpdateInspectionDto): Promise<Inspection> {
        const response = await apiClient.put<ApiResponse<Inspection>>(`/inspections/${id}`, data);
        if (!response.data.data) {
            throw new Error('No se pudo actualizar la inspeccion');
        }

        return response.data.data;
    },

    async updateStatus(id: string, data: UpdateInspectionStatusDto): Promise<Inspection> {
        const response = await apiClient.patch<ApiResponse<Inspection>>(`/inspections/${id}/status`, data);
        if (!response.data.data) {
            throw new Error('No se pudo actualizar el estado de la inspeccion');
        }

        return response.data.data;
    },

    async deleteInspection(id: string): Promise<void> {
        await apiClient.delete(`/inspections/${id}`);
    },

    async getStats(): Promise<InspectionStats> {
        const response = await apiClient.get<ApiResponse<InspectionStats>>('/inspections/stats');
        if (!response.data.data) {
            throw new Error('No se pudieron obtener las estadisticas');
        }

        return response.data.data;
    },

    async getExecution(id: string, signal?: AbortSignal): Promise<InspectionExecutionData> {
        const response = await apiClient.get<ApiResponse<InspectionExecutionData>>(`/inspections/${id}/execution`, { signal, timeout: 10_000 });
        if (!response.data.data) {
            throw new Error('No se pudo cargar la ejecución de la inspección');
        }

        return normalizeExecutionData(response.data.data);
    },

    async createDefaultAreas(id: string): Promise<ExecutionDefaultAreasResponse> {
        const response = await apiClient.post<ApiResponse<ExecutionDefaultAreasResponse>>(`/inspections/${id}/execution/areas/default`);
        if (!response.data.data) {
            throw new Error('No se pudieron crear las áreas por defecto');
        }

        return response.data.data;
    },

    async createExecutionArea(id: string, data: CreateInspectionAreaDto): Promise<ExecutionAreaMutationResponse> {
        const response = await apiClient.post<ApiResponse<ExecutionAreaMutationResponse>>(`/inspections/${id}/execution/areas`, data);
        if (!response.data.data) {
            throw new Error('No se pudo crear el área');
        }

        return response.data.data;
    },

    async updateExecutionArea(id: string, areaId: string, data: UpdateInspectionAreaDto): Promise<ExecutionAreaMutationResponse> {
        const response = await apiClient.put<ApiResponse<ExecutionAreaMutationResponse>>(`/inspections/${id}/execution/areas/${areaId}`, data);
        if (!response.data.data) {
            throw new Error('No se pudo actualizar el área');
        }

        return response.data.data;
    },

    async deleteExecutionArea(id: string, areaId: string, expectedUpdatedAt: string): Promise<ExecutionAreaMutationResponse> {
        const response = await apiClient.delete<ApiResponse<ExecutionAreaMutationResponse>>(`/inspections/${id}/execution/areas/${areaId}`, { params: { expectedUpdatedAt } });
        if (!response.data.data) {
            throw new Error('No se pudo eliminar el área');
        }

        return response.data.data;
    },

    async createExecutionObservation(id: string, data: CreateInspectionObservationDto): Promise<ExecutionObservationMutationResponse> {
        const response = await apiClient.post<ApiResponse<ExecutionObservationMutationResponse>>(`/inspections/${id}/execution/observations`, data);
        if (!response.data.data) {
            throw new Error('No se pudo crear la observación');
        }

        return response.data.data;
    },

    async updateExecutionObservation(id: string, observationId: string, data: UpdateInspectionObservationDto): Promise<ExecutionObservationMutationResponse> {
        const response = await apiClient.put<ApiResponse<ExecutionObservationMutationResponse>>(`/inspections/${id}/execution/observations/${observationId}`, data);
        if (!response.data.data) {
            throw new Error('No se pudo actualizar la observación');
        }

        return response.data.data;
    },

    async deleteExecutionObservation(id: string, observationId: string, expectedUpdatedAt: string): Promise<ExecutionObservationMutationResponse> {
        const response = await apiClient.delete<ApiResponse<ExecutionObservationMutationResponse>>(`/inspections/${id}/execution/observations/${observationId}`, { params: { expectedUpdatedAt } });
        if (!response.data.data) {
            throw new Error('No se pudo eliminar la observación');
        }

        return response.data.data;
    },

    async createExecutionPhoto(id: string, data: CreateInspectionPhotoDto, file?: File, original?: File): Promise<ExecutionPhotoMutationResponse> {
        const payload = new FormData();

        payload.append('type', data.type);
        if (data.areaId) payload.append('areaId', data.areaId);
        if (data.observationId) payload.append('observationId', data.observationId);
        if (data.caption) payload.append('caption', data.caption);
        if (data.url) payload.append('url', data.url);
        if (data.clientId) payload.append('clientId', data.clientId);
        if (data.isMain !== undefined) payload.append('isMain', String(data.isMain));
        if (file) payload.append('photo', file);
        if (original) payload.append('original', original, original.name);

        const response = await apiClient.post<ApiResponse<ExecutionPhotoMutationResponse>>(`/inspections/${id}/execution/photos`, payload, {
            headers: {
                'Content-Type': 'multipart/form-data',
            },
        });

        if (!response.data.data) {
            throw new Error('No se pudo registrar la foto');
        }

        return response.data.data;
    },

    async downloadExecutionPhotoOriginal(inspectionId: string, photoId: string): Promise<Blob> {
        const response = await apiClient.get<Blob>(`/inspections/${inspectionId}/execution/photos/${photoId}/original`, { responseType: 'blob' });
        return response.data;
    },

    async updateExecutionSummary(id: string, data: UpdateInspectionExecutionSummaryDto): Promise<ExecutionSummaryResponse> {
        const response = await apiClient.put<ApiResponse<ExecutionSummaryResponse>>(`/inspections/${id}/execution/summary`, data);
        if (!response.data.data) {
            throw new Error('No se pudo actualizar el resumen');
        }

        return response.data.data;
    },

    async completeExecution(id: string, data: CompleteInspectionDto = {}): Promise<ExecutionCompletionResponse> {
        const response = await apiClient.post<ApiResponse<ExecutionCompletionResponse>>(`/inspections/${id}/execution/complete`, data);
        if (!response.data.data) {
            throw new Error('No se pudo finalizar la inspección');
        }

        return response.data.data;
    },

    async downloadReport(id: string, options?: ReportDownloadOptions): Promise<Blob> {
        return downloadInspectionExport(id, 'pdf', options);
    },

    async downloadReportDocx(id: string, options?: ReportDownloadOptions): Promise<Blob> {
        return downloadInspectionExport(id, 'docx', options);
    },

    async listReportReissues(id: string, signal?: AbortSignal): Promise<InspectionReportReissues> {
        const { data } = await apiClient.get<ApiResponse<InspectionReportReissues>>(`${inspectionReportPath(id)}/reissues`, { signal, timeout: 10_000 });
        if (!data.data) throw new Error('No se pudieron consultar las copias del informe.');
        return data.data;
    },

    async createReportReissue(id: string, signal?: AbortSignal): Promise<InspectionReportReissue> {
        const { data } = await apiClient.post<ApiResponse<InspectionReportReissue>>(`${inspectionReportPath(id)}/reissues`, undefined, { signal, timeout: 15_000 });
        if (!data.data) throw new Error('No se pudo confirmar la creación de la copia.');
        return data.data;
    },

    async previewReport(id: string, signal?: AbortSignal, reissueVersion?: string): Promise<{ html: string; version: string }> {
        const response = await retryReportPreview(() => apiClient.get<string>(`${inspectionReportPath(id, reissueVersion)}/preview`, {
            responseType: 'text',
            timeout: 10000,
            signal,
        }), signal);
        if (!String(response.headers['content-type'] || '').toLowerCase().startsWith('text/html')) {
            throw new Error('El servidor no devolvió una vista previa válida.');
        }
        const version = response.headers['x-report-version'];
        if (typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) {
            throw new Error('El servidor no devolvió una versión válida del informe.');
        }
        if (reissueVersion && version !== reissueVersion) throw new ReportVersionChangedError('La versión no corresponde a la copia seleccionada.');
        return { html: response.data, version };
    },

    async downloadReportAndSaveToDrive(id: string): Promise<{ blob: Blob; driveUrl?: string } | { requiresAuth: boolean; authUrl: string }> {
        try {
            const response = await apiClient.post(`/inspections/${id}/report/download-and-drive`, {}, {
                responseType: 'blob',
                withCredentials: true,
                timeout: 120000,
            });

            const contentType = String(response.headers['content-type'] || response.data.type || '').toLowerCase();

            if (!contentType.includes('application/pdf')) {
                // El backend responde con JSON `{ requiresAuth: true }` (status 200)
                // cuando falta autorizar Google Drive. Detectarlo antes de tirar error.
                const requiresAuthResult = await parseRequiresAuthResponse(response.data);
                if (requiresAuthResult) {
                    return requiresAuthResult;
                }

                const message = await parseBlobErrorMessage(response.data, 'El servidor no devolvió un PDF válido');
                throw new Error(message);
            }

            return { blob: new Blob([response.data], { type: 'application/pdf' }) };
        } catch (error: unknown) {
            if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
                const requiresAuthResult = await parseRequiresAuthResponse(error.response.data);
                if (requiresAuthResult) {
                    return requiresAuthResult;
                }
                const message = await parseBlobErrorMessage(error.response.data, 'No se pudo descargar el informe');
                throw new Error(message);
            }
            throw error;
        }
    },

    async deletePhoto(photoId: string, expectedUpdatedAt: string): Promise<void> {
        await apiClient.delete(`/photos/${photoId}`, { params: { expectedUpdatedAt } });
    },

    async updateExecutionPhoto(id: string, photoId: string, data: UpdateInspectionPhotoDto): Promise<InspectionPhoto> {
        const response = await apiClient.put<ApiResponse<{ photo: InspectionPhoto }>>(`/inspections/${id}/execution/photos/${photoId}`, data);
        if (!response.data.data?.photo) {
            throw new Error('No se pudo actualizar la foto');
        }
        return response.data.data.photo;
    },
};

export default inspectionService;

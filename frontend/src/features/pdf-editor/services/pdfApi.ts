import apiClient from '../../../api/axios';

export interface PdfTemplate {
  id: string;
  name: string;
  description?: string;
  category: string;
  layoutJson: Record<string, unknown>;
  thumbnailUrl?: string;
  createdBy: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PdfVersion {
  id: string;
  inspectionId: string;
  versionNumber: number;
  snapshotJson: Record<string, unknown>;
  createdBy: string;
  description?: string;
  createdAt: string;
}

export interface PdfDraft {
  id: string;
  inspectionId: string;
  snapshotJson: Record<string, unknown>;
  savedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export const pdfTemplateService = {
  async getAll(category?: string, search?: string): Promise<PaginatedResponse<PdfTemplate>> {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (search) params.set('search', search);
    const res = await apiClient.get(`/pdf-templates?${params}`);
    return res.data;
  },

  async getById(id: string): Promise<PdfTemplate> {
    const res = await apiClient.get(`/pdf-templates/${id}`);
    return res.data.data.template;
  },

  async create(data: Omit<PdfTemplate, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>): Promise<PdfTemplate> {
    const res = await apiClient.post(`/pdf-templates`, data);
    return res.data.data.template;
  },

  async update(id: string, data: Partial<PdfTemplate>): Promise<PdfTemplate> {
    const res = await apiClient.put(`/pdf-templates/${id}`, data);
    return res.data.data.template;
  },

  async delete(id: string): Promise<void> {
    await apiClient.delete(`/pdf-templates/${id}`);
  }
};

export const pdfDraftService = {
  async getDraft(inspectionId: string): Promise<PdfDraft | null> {
    const res = await apiClient.get(`/inspections/${inspectionId}/pdf-draft`);
    return res.data.data.draft;
  },

  async saveDraft(inspectionId: string, snapshotJson: Record<string, unknown>): Promise<PdfDraft> {
    const res = await apiClient.post(`/inspections/${inspectionId}/pdf-draft`,
      { snapshotJson }
    );
    return res.data.data.draft;
  }
};

export const pdfVersionService = {
  async getVersions(inspectionId: string): Promise<PdfVersion[]> {
    const res = await apiClient.get(`/inspections/${inspectionId}/pdf-versions`);
    return res.data.data.versions;
  },

  async createVersion(inspectionId: string, snapshotJson: Record<string, unknown>, description?: string): Promise<PdfVersion> {
    const res = await apiClient.post(`/inspections/${inspectionId}/pdf-versions`,
      { snapshotJson, description }
    );
    return res.data.data.version;
  },

  async restoreVersion(inspectionId: string, versionNumber: number): Promise<Record<string, unknown>> {
    const res = await apiClient.post(
      `/inspections/${inspectionId}/pdf-versions/${versionNumber}/restore`,
      {}
    );
    return res.data.data.snapshot;
  }
};

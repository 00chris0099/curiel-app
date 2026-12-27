// 🎯 TIPOS GLOBALES DE LA APLICACIÓN
// Centralizar todos los tipos aquí evita dependencias circulares

// ============================================
// AUTH & USER TYPES
// ============================================

export type UserRole = 'admin' | 'supervisor' | 'arquitecto' | 'inspector';

export interface User {
    id: string;
    email: string;
    fullName: string;
    firstName?: string;
    lastName?: string;
    name?: string;
    role: UserRole;
    roles?: UserRole[];
    phone?: string;
    isActive: boolean;
    isMasterAdmin?: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface CreateUserDto {
    fullName?: string;
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    role: UserRole;
    phone?: string;
}

export interface UpdateUserDto {
    firstName?: string;
    lastName?: string;
    role?: UserRole;
    phone?: string;
}

export interface UserStats {
    total: number;
    active: number;
    inactive: number;
    byRole: Array<{
        role: UserRole;
        count: number | string;
    }>;
}

export type NotificationType =
    | 'inspection_created'
    | 'inspection_assigned'
    | 'inspection_started'
    | 'inspection_ready_for_review'
    | 'inspection_returned_for_correction'
    | 'inspection_approved'
    | 'inspection_finalized'
    | 'inspection_cancelled'
    | 'inspection_rescheduled'
    | 'inspection_overdue'
    | 'inspection_reminder_30min'
    | 'inspection_not_started'
    | 'client_created'
    | 'client_updated'
    | 'client_deleted'
    | 'alert_created'
    | 'evaluation_received'
    | 'sync_failed'
    | 'offline_changes_synced';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';
export type NotificationCategory = 'inspection' | 'client' | 'evaluation' | 'alert' | 'system';

export interface Notification {
    id: string;
    userId: string;
    inspectionId?: string | null;
    type: NotificationType;
    title: string;
    message: string;
    channel?: string;
    priority?: NotificationPriority;
    category?: NotificationCategory;
    metadata?: Record<string, unknown> | null;
    readAt?: string | null;
    sentAt?: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface NotificationPreference {
    id: string;
    userId: string;
    emailEnabled: boolean;
    pushEnabled: boolean;
    inAppEnabled: boolean;
    categories: Record<string, boolean>;
    quietHoursStart?: string | null;
    quietHoursEnd?: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface LoginCredentials {
    email: string;
    password: string;
}

export interface LoginResponse {
    success: boolean;
    message: string;
    data: {
        user: User;
        token: string;
        refreshToken: string;
    };
}

export interface ProfileResponse {
    success: boolean;
    data: User;
}

// ============================================
// CLIENT TYPES
// ============================================

export type ClientDocumentType = 'dni' | 'ruc' | 'ce';

export interface Client {
    id: string;
    documentType: ClientDocumentType;
    documentNumber: string;
    firstName?: string;
    lastName?: string;
    razonSocial?: string;
    email: string;
    phone?: string;
    address?: string;
    isProtected: boolean;
    inspectionCount?: number;
    createdAt: string;
    updatedAt: string;
}

export interface CreateClientDto {
    documentType: ClientDocumentType;
    documentNumber: string;
    firstName?: string;
    lastName?: string;
    razonSocial?: string;
    email: string;
    phone?: string;
    address?: string;
    isProtected?: boolean;
}

export interface UpdateClientDto {
    documentType?: ClientDocumentType;
    documentNumber?: string;
    firstName?: string;
    lastName?: string;
    razonSocial?: string;
    email?: string;
    phone?: string;
    address?: string;
    isProtected?: boolean;
}

export interface ClientFilters {
    search?: string;
    documentType?: ClientDocumentType;
    page?: number;
    limit?: number;
}

// ============================================
// INSPECTION TYPES
// ============================================

export type InspectionStatus = 'pendiente' | 'en_proceso' | 'lista_revision' | 'finalizada' | 'cancelada' | 'reprogramada';
export type InspectionType = 'estructural' | 'electrica' | 'hidraulica' | 'integral' | 'seguridad' | 'general';
export type DepartmentServiceType = 'Entrega de departamento' | 'Pre-compra' | 'Post-remodelación' | 'General';
export type ContactChannel = 'WhatsApp' | 'Llamada' | 'Facebook' | 'Referido' | 'Otro';
export type LimaDistrict =
    | 'Miraflores'
    | 'San Isidro'
    | 'Santiago de Surco'
    | 'San Borja'
    | 'La Molina'
    | 'Jesús María'
    | 'Magdalena'
    | 'Pueblo Libre'
    | 'Lince'
    | 'Barranco'
    | 'Chorrillos'
    | 'San Miguel'
    | 'Cercado de Lima'
    | 'Ate'
    | 'Breña'
    | 'Comas'
    | 'El Agustino'
    | 'Independencia'
    | 'La Victoria'
    | 'Los Olivos'
    | 'Rímac'
    | 'San Juan de Lurigancho'
    | 'San Juan de Miraflores'
    | 'San Luis'
    | 'San Martín de Porres'
    | 'Santa Anita'
    | 'Surquillo'
    | 'Villa El Salvador'
    | 'Villa María del Triunfo'
    | 'Otro';
export type PropertyType = 'Departamento' | 'Dúplex' | 'Penthouse';
export type YesNoOption = 'Sí' | 'No';
export type PropertyCondition =
    | 'Nuevo / entrega de constructora'
    | 'Usado'
    | 'En remodelación'
    | 'Remodelado recientemente';
export type ReviewPoint =
    | 'Humedad / filtraciones'
    | 'Instalaciones eléctricas'
    | 'Instalaciones sanitarias'
    | 'Pisos y acabados'
    | 'Puertas y ventanas'
    | 'Grietas o fisuras'
    | 'Cocina'
    | 'Baños'
    | 'Balcón / terraza'
    | 'Otro';
export type InspectionPriority = 'Normal' | 'Alta' | 'Urgente';

export interface DepartmentInspectionMetadata {
    schema: 'department-inspection-v1';
    serviceType: DepartmentServiceType;
    scheduledTime: string;
    // Optional fields without a form control only exist in older inspections.
    contactChannel?: ContactChannel;
    district: LimaDistrict;
    exactAddress: string;
    buildingName?: string;
    arrivalReference?: string;
    propertyType: PropertyType;
    apartmentNumber: string;
    propertyCondition?: PropertyCondition;
    reviewPoints?: ReviewPoint[];
    reviewPointOther?: string;
    priority?: InspectionPriority;
    technicalReport?: YesNoOption;
    observations?: string;
    squareMeters?: number | string;
}

export interface Inspection {
    id: string;
    projectName: string;
    clientName: string;
    clientEmail?: string;
    clientPhone?: string;
    address: string;
    city?: string;
    state?: string;
    zipCode?: string;
    inspectionType: InspectionType;
    status: InspectionStatus;
    scheduledDate: string;
    completedDate?: string;
    inspectorId: string;
    createdById: string;
    notes?: string;
    clientId?: string;
    createdAt: string;
    updatedAt: string;
    inspector?: User;
    creator?: User;
    inspectorName?: string;
    statusHistory?: InspectionStatusHistory[];
    client?: Client;
}

export interface InspectionStats {
    total: number;
    pendiente: number;
    en_proceso: number;
    lista_revision: number;
    finalizada: number;
    cancelada: number;
    reprogramada: number;
}

export interface InspectionStatusHistory {
    id: string;
    inspectionId: string;
    changedByUserId: string;
    fromStatus: InspectionStatus;
    toStatus: InspectionStatus;
    reasonCode?: string | null;
    reasonLabel?: string | null;
    comment?: string | null;
    notifyClient: boolean;
    notifyInspector: boolean;
    changedByUser?: User;
    createdAt: string;
    updatedAt: string;
}

export interface CreateInspectionDto {
    projectName: string;
    clientName: string;
    clientEmail?: string;
    clientPhone?: string;
    address: string;
    city?: string;
    state?: string;
    zipCode?: string;
    inspectionType: InspectionType;
    scheduledDate: string;
    inspectorId: string;
    notes?: string;
    clientId?: string;
}

export interface UpdateInspectionDto extends Partial<CreateInspectionDto> {
    status?: InspectionStatus;
    completedDate?: string;
}

export interface UpdateInspectionStatusDto {
    status: InspectionStatus;
    reasonCode?: string;
    reasonLabel?: string;
    comment?: string;
    notifyClient?: boolean;
    notifyInspector?: boolean;
    scheduledDate?: string;
}

export type ExecutionAreaStatus = 'pendiente' | 'en_revision' | 'observado' | 'aprobado';
export type ObservationSeverity = 'leve' | 'media' | 'alta' | 'critica';
export type ObservationType = 'humedad' | 'electrico' | 'sanitario' | 'acabados' | 'carpinteria' | 'estructura' | 'seguridad' | 'otro';
export type ObservationResolutionStatus = 'pendiente' | 'corregido' | 'requiere_revision';
export type ExecutionPhotoType = 'edificio' | 'plano' | 'area' | 'observacion' | 'general';
export type ExecutionReportStatus = 'borrador' | 'listo_para_revision' | 'aprobado';

export interface InspectionArea {
    id: string;
    inspectionId: string;
    name: string;
    category: string;
    lengthM: number | null;
    widthM: number | null;
    calculatedAreaM2: number | null;
    measurementMode?: 'manual' | 'automatico' | null;
    ceilingHeightM: number | null;
    notes?: string | null;
    status: ExecutionAreaStatus;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
}

export interface InspectionObservation {
    id: string;
    inspectionId: string;
    areaId: string;
    title: string;
    description: string;
    severity: ObservationSeverity;
    type: ObservationType;
    recommendation?: string | null;
    metricValue: number | null;
    metricUnit?: string | null;
    status: ObservationResolutionStatus;
    createdBy: string;
    creator?: User;
    createdAt: string;
    updatedAt: string;
}

export interface InspectionPhoto {
    id: string;
    inspectionId: string;
    areaId?: string | null;
    observationId?: string | null;
    type: ExecutionPhotoType;
    url: string;
    publicId?: string | null;
    caption?: string | null;
    clientId?: string | null;
    isMain?: boolean;
    hasOriginal?: boolean;
    originalFormat?: 'jpg' | 'png' | 'webp' | 'heif';
    latitude?: number | null;
    longitude?: number | null;
    uploadedById: string;
    uploader?: User;
    createdAt: string;
    updatedAt: string;
}

export interface InspectionExecutionSummary {
    id: string;
    inspectionId: string;
    totalAreaM2: number;
    totalObservations: number;
    criticalObservations: number;
    highObservations: number;
    mediumObservations: number;
    lightObservations: number;
    generalConclusion?: string | null;
    metricNotes?: string | null;
    finalRecommendations?: string | null;
    reportStatus: ExecutionReportStatus;
    createdAt: string;
    updatedAt: string;
}

export interface InspectionExecutionStats {
    totalAreaM2: number;
    areasRegistered: number;
    totalObservations: number;
    criticalObservations: number;
    highObservations: number;
    mediumObservations: number;
    lightObservations: number;
    photosCount: number;
    reportStatus: ExecutionReportStatus;
}

export interface InspectionExecutionData {
    inspection: Inspection;
    areas: InspectionArea[];
    observations: InspectionObservation[];
    photos: InspectionPhoto[];
    summary: InspectionExecutionSummary | null;
    stats: InspectionExecutionStats;
}

export interface CreateInspectionAreaDto {
    syncKey?: string;
    name: string;
    category: string;
    lengthM?: number | null;
    widthM?: number | null;
    measurementMode?: InspectionArea['measurementMode'];
    ceilingHeightM?: number | null;
    notes?: string | null;
    status?: ExecutionAreaStatus;
    sortOrder?: number;
}

export interface UpdateInspectionAreaDto extends Partial<CreateInspectionAreaDto> {
    expected?: Partial<Omit<CreateInspectionAreaDto, 'syncKey'>>;
}

export interface CreateInspectionObservationDto {
    syncKey?: string;
    areaId: string;
    title: string;
    description: string;
    severity: ObservationSeverity;
    type: ObservationType;
    recommendation?: string | null;
    metricValue?: number | null;
    metricUnit?: string | null;
    status?: ObservationResolutionStatus;
}

export interface UpdateInspectionObservationDto extends Partial<CreateInspectionObservationDto> {
    expected?: Partial<Omit<CreateInspectionObservationDto, 'syncKey'>>;
}

export interface CreateInspectionPhotoDto {
    areaId?: string;
    observationId?: string;
    type: ExecutionPhotoType;
    caption?: string;
    url?: string;
    clientId?: string;
    isMain?: boolean;
}

export interface UpdateInspectionPhotoDto {
    caption?: string | null;
    isMain?: boolean;
    expected?: { caption?: string | null; isMain?: boolean };
}

export interface UpdateInspectionExecutionSummaryDto {
    expected?: Omit<UpdateInspectionExecutionSummaryDto, 'expected'>;
    generalConclusion?: string | null;
    finalRecommendations?: string | null;
    metricNotes?: string | null;
    reportStatus?: ExecutionReportStatus;
}

export interface CompleteInspectionDto extends Omit<UpdateInspectionExecutionSummaryDto, 'reportStatus'> {
    completionId?: string;
    reportStatus?: 'listo_para_revision' | 'aprobado';
}

// ============================================
// API RESPONSE TYPES
// ============================================

export interface ApiResponse<T = unknown> {
    success: boolean;
    message?: string;
    data?: T;
    error?: {
        message: string;
        code?: string;
    };
}

export interface PaginatedResponse<T> {
    success: boolean;
    data: T[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

// ============================================
// FILTER & QUERY TYPES  
// ============================================

export interface InspectionFilters {
    page?: number;
    limit?: number;
    status?: InspectionStatus;
    inspectionType?: InspectionType;
    inspectorId?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
}

// ============================================
// SUPERVISOR TYPES (Fase 4)
// ============================================

export type GravityLevel = 1 | 2 | 3;
export type AlertStatus = 'abierta' | 'en_revision' | 'resuelta';
export type SuspensionReason = 'abandono' | 'rendimiento' | 'conducta' | 'otro';
export type SuspensionStatus = 'activa' | 'levantada';
export type EvaluationStatus = 'borrador' | 'confirmada' | 'enviada';

export interface Alert {
    id: string;
    inspectionId?: string | null;
    suspensionId?: string | null;
    supervisorId: string;
    gravityLevel: GravityLevel;
    title: string;
    description: string;
    status: AlertStatus;
    notifiedUsers: string[];
    supervisor?: User;
    inspection?: Inspection;
    suspension?: Suspension;
    createdAt: string;
    updatedAt: string;
}

export interface CreateAlertDto {
    inspectionId?: string;
    suspensionId?: string;
    gravityLevel: GravityLevel;
    title: string;
    description: string;
}

export interface Suspension {
    id: string;
    inspectorId: string;
    supervisorId: string;
    reason: SuspensionReason;
    description: string;
    gravityLevel: GravityLevel;
    status: SuspensionStatus;
    evidence?: string[];
    inspector?: User;
    supervisor?: User;
    createdAt: string;
    updatedAt: string;
}

export interface CreateSuspensionDto {
    inspectorId: string;
    reason: SuspensionReason;
    description: string;
    gravityLevel: GravityLevel;
    evidence?: string[];
}

export interface Evaluation {
    id: string;
    evaluatedUserId: string;
    supervisorId: string;
    weekStart: string;
    weekEnd: string;
    inspectionsCompleted: number;
    avgTimePerInspection: number;
    punctualityRate: number;
    avgPhotosPerInspection: number;
    criticalObservations: number;
    rejectionRate: number;
    completionRate: number;
    compositeScore: number;
    notes?: string;
    actions?: string;
    status: EvaluationStatus;
    evaluatedUser?: User;
    supervisor?: User;
    createdAt: string;
    updatedAt: string;
}

export interface CreateEvaluationDto {
    evaluatedUserId: string;
    weekStart: string;
    weekEnd: string;
    notes?: string;
    actions?: string;
}

export interface SupervisorDashboardData {
    kpis: {
        totalActiveInspections: number;
        overdueInspections: number;
        avgTimeGeneral: number;
        cancellationRate: number;
        dailyProductivity: Array<{ date: string; count: number }>;
    };
    inspectorRanking: Array<{
        userId: string;
        fullName: string;
        score: number;
        inspectionsCompleted: number;
        punctualityRate: number;
    }>;
    architectRanking: Array<{
        userId: string;
        fullName: string;
        score: number;
        inspectionsCreated: number;
        approvalRate: number;
    }>;
    recentAlerts: Alert[];
    activeSuspensions: Suspension[];
}

export interface KpiData {
    inspectionsCompleted: number;
    avgTimePerInspection: number;
    punctualityRate: number;
    avgPhotosPerInspection: number;
    criticalObservations: number;
    rejectionRate: number;
    completionRate: number;
    compositeScore: number;
}

export interface DashboardKPIs {
    totalActiveInspections: number;
    overdueInspections: number;
    completedThisMonth: number;
    totalThisMonth: number;
    cancellationRate: number;
    avgTimeGeneral: number;
    activeInspectors: number;
    activeArchitects: number;
    dailyProductivity: Array<{ date: string; count: number }>;
}

export interface InspectionReportReissue {
    version: string;
    sourceVersion: string | null;
    createdAt: string;
}

export interface InspectionReportReissues {
    origin: 'archived' | 'reconstructed';
    copies: InspectionReportReissue[];
}

export type InspectionReportPreparation =
    | { status: 'idle' | 'pending' | 'processing' | 'failed' }
    | { status: 'ready'; version: string };

export interface InspectionConclusionDraft {
    revision: string;
    status: 'pending' | 'processing' | 'ready';
    source: 'local' | 'ai';
    reviewed: boolean;
    canPrepare: boolean;
    currentConclusion: string;
    suggestedConclusion: string;
    highlights: { category: string; priority: string; fact: string; action: string }[];
}

export type InspectionReportDelivery = {
    status: 'not_requested' | 'pending' | 'sending' | 'failed' | 'sent';
    canRetry: boolean;
    attempts?: number;
    sentAt?: string | null;
    linkExpires?: string | null;
    nextAttempt?: string | null;
    lastFailure?: string | null;
};

export interface InspectionReportJobStatus {
    version: string;
    status: 'idle' | 'pending' | 'processing' | 'completed' | 'failed';
    retries: number;
    enqueuedAt?: string;
    completedAt?: string | null;
    error?: string;
}

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { canUseOfflineSnapshot, getApiErrorMessage } from '../api/axios';
import { CustomIcon } from '../components/CustomIcon';
import { InspectionsSkeleton } from '../components/Skeleton';
import { useOfflineSync } from '../hooks/useOfflineSync';
import inspectionService from '../services/inspection.service';
import { useAuthStore } from '../store/authStore';
import type { Inspection, InspectionStatus } from '../types';
import { canSendExecutionToReview, canCreateInspection } from '../utils/inspectionPermissions';
import { inspectionStatusIconMap } from '../utils/iconSystem';
import { getInspectionLocationLabel, getInspectionServiceLabel, getInspectorName } from '../utils/inspectionMetadata';
import { saveCachedInspections, getCachedInspections } from '../utils/offlineDb';
import { inspectionStatusBadgeClasses, inspectionStatusLabels } from '../utils/inspectionStatus';

const statusToneMap: Record<InspectionStatus, 'amber' | 'blue' | 'sage' | 'rose' | 'mist'> = {
    pendiente: 'amber',
    en_proceso: 'blue',
    lista_revision: 'blue',
    finalizada: 'sage',
    cancelada: 'rose',
    reprogramada: 'mist',
};

export const Inspections = () => {
    const navigate = useNavigate();
    const { user } = useAuthStore();
    const accountId = user?.id || '';
    const { effectiveOnline, pendingCount, lastSyncError, serverConfirmed } = useOfflineSync();
    const [inspections, setInspections] = useState<Inspection[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState<InspectionStatus | ''>('');
    const [isOfflineData, setIsOfflineData] = useState(false);

    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [loadedAccount, setLoadedAccount] = useState('');

    useEffect(() => {
        const timer = setTimeout(() => {
            setQuery(searchTerm.trim());
            setPage(1);
        }, 250);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    useEffect(() => {
        if (!accountId) return;
        const controller = new AbortController();
        setIsLoading(true);
        const load = async () => {
            let hasCache = false;
            try {
                const cached = await getCachedInspections(accountId, user?.role === 'inspector' ? accountId : undefined).catch(() => []);
                if (controller.signal.aborted) return;
                hasCache = cached.length > 0;
                if (hasCache || !effectiveOnline) {
                    setInspections(cached.map(({ data }) => data).filter(item => !statusFilter || item.status === statusFilter));
                    setIsOfflineData(true);
                    setTotalPages(1);
                    setLoadedAccount(accountId);
                    setIsLoading(false);
                }
                if (effectiveOnline) {
                    try {
                        const result = await inspectionService.getInspections({
                            page, limit: 20,
                            ...(statusFilter ? { status: statusFilter } : {}),
                            ...(query ? { search: query } : {}),
                        }, controller.signal);
                        if (controller.signal.aborted) return;
                        setInspections(result.data);
                        setTotalPages(Math.max(1, result.pagination?.totalPages ?? 1));
                        setIsOfflineData(false);
                        await saveCachedInspections(accountId, result.data).catch(() => undefined);
                        return;
                    } catch (error) {
                        if (controller.signal.aborted) return;
                        if (!hasCache || !canUseOfflineSnapshot(error)) throw error;
                    }
                }
            } catch (error) {
                if (controller.signal.aborted) return;
                setInspections([]);
                setTotalPages(1);
                setIsOfflineData(!effectiveOnline);
                toast.error(getApiErrorMessage(error, 'Error al cargar inspecciones'));
            } finally {
                if (!controller.signal.aborted) {
                    setLoadedAccount(accountId);
                    setIsLoading(false);
                }
            }
        };
        void load();
        return () => controller.abort();
    }, [accountId, effectiveOnline, statusFilter, page, query, serverConfirmed, user?.role]);

    const filteredInspections = isOfflineData ? inspections.filter(inspection => {
        const text = query.toLowerCase();
        return [inspection.projectName, inspection.clientName, getInspectionServiceLabel(inspection),
            getInspectionLocationLabel(inspection), inspection.address].some(value => value?.toLowerCase().includes(text));
    }) : inspections;

    if (loadedAccount !== accountId) return <InspectionsSkeleton />;

    return (
        <div className="space-y-3 pb-10 sm:space-y-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div>
                    <div className="flex flex-wrap items-center gap-3">
                        <p className="section-eyebrow hidden sm:block">Operación</p>
                        {isOfflineData && (
                            <span className="badge badge-warning">
                                <CustomIcon name="database" size="xs" tone="white" />
                                Datos offline
                            </span>
                        )}
                    </div>
                    <h1 className="text-2xl font-bold tracking-tight sm:mt-2 text-gray-900 dark:text-white">Inspecciones</h1>
                </div>

                {canCreateInspection(user) && (
                    <button
                        onClick={() => navigate('/inspections/create')}
                        className="btn btn-primary w-full gap-3 sm:w-auto"
                    >
                        <CustomIcon name="plus" size="xs" tone="white" />
                        Nueva inspección
                    </button>
                )}
            </div>

                    {pendingCount > 0 && <p role="status" className="text-sm text-slate-700 dark:text-slate-200">
                {pendingCount} {pendingCount === 1 ? 'cambio guardado' : 'cambios guardados'} en este teléfono. Pendiente de confirmación del servidor.
            </p>}
            {serverConfirmed && <p role="status" className="text-sm">Cambios confirmados por el servidor.</p>}
            {lastSyncError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{lastSyncError}</p>}
            <nav aria-label="Vistas de inspecciones" className="flex flex-wrap gap-2">
                <button type="button" className={`btn ${statusFilter === '' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={statusFilter === ''}
                    onClick={() => { setStatusFilter(''); setPage(1); }}>Todas</button>
                <button type="button" className={`btn ${statusFilter === 'finalizada' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={statusFilter === 'finalizada'}
                    onClick={() => { setStatusFilter('finalizada'); setPage(1); }}>Finalizadas</button>
            </nav>
            <div className="card py-3 max-sm:border-0 max-sm:!bg-transparent max-sm:p-0 max-sm:!shadow-none">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                            <div className="flex-1">
                                <div className="relative">
                                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"><CustomIcon name="search" size="xs" tone="mist" /></span>
                                    <input
                                        type="text"
                                        aria-label="Buscar inspecciones"
                                        maxLength={120}
                                        placeholder="Buscar por servicio, cliente o distrito..."
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        className="input !pl-11"
                                    />
                                </div>
                            </div>
                            <div className="w-full sm:w-48">
                                <select
                                    value={statusFilter}
                                    aria-label="Filtrar por estado"
                                    onChange={(e) => {
                                        setStatusFilter(e.target.value as InspectionStatus | '');
                                        setPage(1);
                                    }}
                                    className="input py-2"
                                >
                                    <option value="">Todos los estados</option>
                                    <option value="pendiente">Pendiente</option>
                                    <option value="en_proceso">En proceso</option>
                                    <option value="lista_revision">Lista para revisión</option>
                                    <option value="finalizada">Finalizada</option>
                                    <option value="cancelada">Cancelada</option>
                                    <option value="reprogramada">Reprogramada</option>
                                </select>
                            </div>
                        </div>
                    </div>

                    {isLoading ? <InspectionsSkeleton /> : (
                    <div className="space-y-2 sm:space-y-3">
                        {filteredInspections.length === 0 ? (
                            <div className="card py-6 text-center text-slate-600 dark:text-slate-400">
                                <div className="mb-4 flex justify-center">
                                    <CustomIcon name="folder-open" size="md" tone="mist" />
                                </div>
                                {isOfflineData ? 'No hay coincidencias entre las inspecciones guardadas en este equipo.' : 'No se encontraron inspecciones.'}
                            </div>
                        ) : (
                            filteredInspections.map((inspection) => (
                                <article
                                    key={inspection.id}
                                    className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white px-3 py-3 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:hover:bg-gray-800/80 sm:px-5 sm:py-4 sm:space-y-3 sm:block cursor-pointer"
                                    onClick={() => navigate(`/inspections/${inspection.id}${canSendExecutionToReview(inspection, user) ? '/execute' : ''}`)}
                                >
                                    {/* Mobile: full name first, then date, place and status */}
                                    <div className="min-w-0 flex-1 sm:hidden">
                                        <p className="break-words text-sm font-semibold leading-snug text-slate-900 dark:text-slate-100">{inspection.projectName}</p>
                                        <div className="mt-1.5 flex items-center justify-between gap-2">
                                            <p className="min-w-0 truncate text-xs text-slate-600 dark:text-slate-300">
                                                {new Date(inspection.scheduledDate).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' })}
                                                {inspection.address ? ` · ${inspection.address}` : ''}
                                            </p>
                                            <span className={`badge shrink-0 ${inspectionStatusBadgeClasses[inspection.status]}`}>
                                                <CustomIcon name={inspectionStatusIconMap[inspection.status]} size="xs" tone={statusToneMap[inspection.status] || 'mist'} />
                                                {inspectionStatusLabels[inspection.status]}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Desktop: full card */}
                                    <div className="hidden sm:block">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">{inspection.projectName}</p>
                                                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 truncate">{inspection.address}</p>
                                                <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{new Date(inspection.scheduledDate).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                                            </div>
                                            <span className={`badge shrink-0 ${inspectionStatusBadgeClasses[inspection.status]}`}>
                                                <CustomIcon name={inspectionStatusIconMap[inspection.status]} size="xs" tone={statusToneMap[inspection.status] || 'mist'} />
                                                {inspectionStatusLabels[inspection.status]}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-700 pt-3 mt-3">
                                            <span className="text-sm text-slate-600 dark:text-slate-400">{getInspectorName(inspection)}</span>
                                        </div>
                                    </div>
                                </article>
                            ))
                        )}
                    </div>
                    )}
                    {!isOfflineData && totalPages > 1 && (
                        <nav aria-label="Páginas de inspecciones" className="flex items-center justify-between gap-2">
                            <button type="button" className="btn btn-secondary" disabled={page <= 1 || isLoading} onClick={() => setPage(page - 1)}>Anterior</button>
                            <span aria-live="polite">Página {page} de {totalPages}</span>
                            <button type="button" className="btn btn-secondary" disabled={page >= totalPages || isLoading} onClick={() => setPage(page + 1)}>Siguiente</button>
                        </nav>
                    )}
        </div>
    );
};

import { useEffect, useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import { Loader } from '../components/Loader';
import { getApiErrorMessage } from '../api/axios';
import inspectionService from '../services/inspection.service';
import type { Inspection, GravityLevel } from '../types';

type ActionType = 'cancel' | 'delete' | 'reject';

export const SupervisorActions = () => {
    const [isLoading, setIsLoading] = useState(true);
    const [inspections, setInspections] = useState<Inspection[]>([]);
    const [selectedInspection, setSelectedInspection] = useState<Inspection | null>(null);
    const [actionType, setActionType] = useState<ActionType>('cancel');
    const [showForm, setShowForm] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [form, setForm] = useState({
        reasonCode: '',
        description: '',
        gravityLevel: 1 as GravityLevel,
    });

    const loadInspections = useCallback(async () => {
        try {
            const response = await inspectionService.getInspections({});
            setInspections(response.data ?? []);
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al cargar inspecciones'));
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        loadInspections();
    }, [loadInspections]);

    const cancellationReasons = [
        { value: 'cliente_reprogramo', label: 'Cliente reprogramó la visita' },
        { value: 'cliente_no_responde', label: 'Cliente no responde' },
        { value: 'cliente_cancelo_servicio', label: 'Cliente canceló el servicio' },
        { value: 'inspector_no_disponible', label: 'Inspector no disponible' },
        { value: 'direccion_incorrecta', label: 'Dirección incorrecta' },
        { value: 'pago_no_confirmado', label: 'Pago no confirmado' },
        { value: 'acceso_no_autorizado', label: 'Acceso no autorizado' },
        { value: 'problema_interno', label: 'Problema interno' },
        { value: 'otro', label: 'Otro' },
    ];

    const deletionReasons = [
        { value: 'duplicada', label: 'Inspeccion duplicada' },
        { value: 'error_carga', label: 'Error de carga' },
        { value: 'cliente_lo_solicito', label: 'Cliente lo solicito' },
        { value: 'otro', label: 'Otro' },
    ];

    const rejectionReasons = [
        { value: 'faltan_fotos', label: 'Faltan fotos' },
        { value: 'faltan_observaciones', label: 'Faltan observaciones' },
        { value: 'mediciones_incompletas', label: 'Mediciones incompletas' },
        { value: 'recomendaciones_insuficientes', label: 'Recomendaciones insuficientes' },
        { value: 'error_datos_inmueble', label: 'Error en datos del inmueble' },
        { value: 'informe_poco_claro', label: 'Informe poco claro' },
        { value: 'otro', label: 'Otro' },
    ];

    const getReasons = () => {
        switch (actionType) {
            case 'cancel': return cancellationReasons;
            case 'delete': return deletionReasons;
            case 'reject': return rejectionReasons;
        }
    };

    const openAction = (inspection: Inspection, type: ActionType) => {
        setSelectedInspection(inspection);
        setActionType(type);
        setForm({ reasonCode: '', description: '', gravityLevel: 1 });
        setShowForm(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedInspection) return;
        if (form.description.length < 20) {
            toast.error('La descripcion debe tener al menos 20 caracteres');
            return;
        }
        setIsSubmitting(true);
        try {
            if (actionType === 'cancel') {
                await inspectionService.updateStatus(selectedInspection.id, {
                    status: 'cancelada',
                    reasonCode: form.reasonCode,
                    comment: form.description,
                });
                toast.success('Solicitud de cancelacion enviada');
            } else if (actionType === 'reject') {
                await inspectionService.updateStatus(selectedInspection.id, {
                    status: 'pendiente',
                    reasonCode: form.reasonCode,
                    comment: form.description,
                });
                toast.success('Inspeccion rechazada, vuelve a pendiente');
            } else if (actionType === 'delete') {
                await inspectionService.deleteInspection(selectedInspection.id);
                toast.success('Inspeccion eliminada');
            }
            setShowForm(false);
            loadInspections();
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al procesar accion'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const statusBadge = (status: string) => {
        const styles: Record<string, string> = {
            pendiente: 'bg-yellow-100 text-yellow-800',
            en_proceso: 'bg-blue-100 text-blue-800',
            lista_revision: 'bg-purple-100 text-purple-800',
            finalizada: 'bg-green-100 text-green-800',
            cancelada: 'bg-red-100 text-red-800',
            reprogramada: 'bg-orange-100 text-orange-800',
        };
        return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status] || 'bg-gray-100 text-gray-800'}`}>{status.replace('_', ' ')}</span>;
    };

    const actionTitle = () => {
        switch (actionType) {
            case 'cancel': return 'Cancelar Inspeccion';
            case 'delete': return 'Eliminar Inspeccion';
            case 'reject': return 'Rechazar Inspeccion';
        }
    };

    if (isLoading) return <Loader />;

    return (
        <div className="space-y-3 sm:space-y-5 pb-10 animate-in fade-in duration-300">
            <div>
                <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Acciones de Supervisor</h1>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Cancelar, eliminar o rechazar inspecciones</p>
            </div>

            {showForm && selectedInspection && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
                    <form onSubmit={handleSubmit} className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900 p-4 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3 dark:border-gray-800">
                            <div>
                                <h3 className="text-lg font-bold text-gray-900 dark:text-white">{actionTitle()}</h3>
                                <p className="text-xs text-gray-500 dark:text-gray-400">Inspección: {selectedInspection.projectName} ({selectedInspection.status})</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowForm(false)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                            >
                                ✕
                            </button>
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Motivo *</label>
                                <select value={form.reasonCode} onChange={(e) => setForm({ ...form, reasonCode: e.target.value })} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" required>
                                    <option value="">Seleccionar motivo</option>
                                    {getReasons().map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                                </select>
                            </div>
                            {actionType === 'reject' && (
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Nivel de Gravedad</label>
                                    <select value={form.gravityLevel} onChange={(e) => setForm({ ...form, gravityLevel: Number(e.target.value) as GravityLevel })} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500">
                                        <option value={1}>Nivel 1 - Bajo</option>
                                        <option value={2}>Nivel 2 - Medio</option>
                                        <option value={3}>Nivel 3 - Alto</option>
                                    </select>
                                </div>
                            )}
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Descripción * (mín 20 caracteres)</label>
                            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500" rows={3} required minLength={20} placeholder="Describe el motivo..." />
                        </div>
                        <div className="flex justify-end gap-3 pt-2">
                            <button type="button" onClick={() => setShowForm(false)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50">Cancelar</button>
                            <button type="submit" disabled={isSubmitting} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">{isSubmitting ? 'Procesando...' : 'Confirmar'}</button>
                        </div>
                    </form>
                </div>
            )}

            <div className="rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 overflow-hidden">
                {inspections.length === 0 ? (
                    <div className="p-5 text-center text-slate-500 dark:text-slate-400">No hay inspecciones</div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-gray-100 bg-gray-50 dark:border-gray-800 dark:bg-gray-800/50 text-left text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
                                    <th className="px-4 py-3">Proyecto</th>
                                    <th className="px-4 py-3">Estado</th>
                                    <th className="px-4 py-3">Inspector</th>
                                    <th className="px-4 py-3">Fecha</th>
                                    <th className="px-4 py-3">Acciones</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                {inspections.map((insp) => (
                                    <tr key={insp.id} className="hover:bg-slate-50">
                                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">{insp.projectName}</td>
                                        <td className="px-4 py-3">{statusBadge(insp.status)}</td>
                                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{insp.inspectorName ?? '-'}</td>
                                        <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{new Date(insp.scheduledDate).toLocaleDateString('es-PE')}</td>
                                        <td className="px-4 py-3">
                                            <div className="flex gap-2">
                                                {insp.status !== 'finalizada' && insp.status !== 'cancelada' && (
                                                    <button onClick={() => openAction(insp, 'cancel')} className="text-xs font-medium text-orange-600 hover:text-orange-800">Cancelar</button>
                                                )}
                                                {insp.status === 'lista_revision' && (
                                                    <button onClick={() => openAction(insp, 'reject')} className="text-xs font-medium text-red-600 hover:text-red-800">Rechazar</button>
                                                )}
                                                {insp.status === 'pendiente' && (
                                                    <button onClick={() => openAction(insp, 'delete')} className="text-xs font-medium text-red-600 hover:text-red-800">Eliminar</button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
};

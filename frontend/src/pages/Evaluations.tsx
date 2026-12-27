import { useEffect, useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import { Loader } from '../components/Loader';
import { getApiErrorMessage } from '../api/axios';
import evaluationService from '../services/evaluation.service';
import { useAuthStore } from '../store/authStore';
import type { Evaluation } from '../types';

export const Evaluations = () => {
    const canEdit = useAuthStore(({ user }) => Boolean(user?.isMasterAdmin || user?.role === 'supervisor' || user?.roles?.includes('supervisor')));
    const [isLoading, setIsLoading] = useState(true);
    const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
    const [statusFilter, setStatusFilter] = useState('');
    const [selectedEvaluation, setSelectedEvaluation] = useState<Evaluation | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [editNotes, setEditNotes] = useState('');
    const [editActions, setEditActions] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const loadEvaluations = useCallback(async () => {
        try {
            const response = await evaluationService.getAll({
                status: statusFilter || undefined,
                limit: 50,
            });
            setEvaluations(response.data ?? []);
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al cargar evaluaciones'));
        } finally {
            setIsLoading(false);
        }
    }, [statusFilter]);

    useEffect(() => {
        loadEvaluations();
    }, [loadEvaluations]);

    const handleConfirm = async (id: string) => {
        try {
            await evaluationService.update(id, { status: 'confirmada' });
            toast.success('Evaluacion confirmada');
            loadEvaluations();
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al confirmar evaluacion'));
        }
    };

    const handleSend = async (id: string) => {
        try {
            await evaluationService.update(id, { status: 'enviada' });
            toast.success('Envío de evaluación programado');
            loadEvaluations();
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al enviar evaluacion'));
        }
    };

    const handleSaveNotes = async () => {
        if (!selectedEvaluation) return;
        setIsSubmitting(true);
        try {
            await evaluationService.update(selectedEvaluation.id, {
                notes: editNotes,
                actions: editActions,
            });
            toast.success('Notas actualizadas');
            setIsEditing(false);
            loadEvaluations();
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al guardar notas'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const startEdit = (ev: Evaluation) => {
        setSelectedEvaluation(ev);
        setEditNotes(ev.notes || '');
        setEditActions(ev.actions || '');
        setIsEditing(true);
    };

    const statusBadge = (status: string) => {
        const styles: Record<string, string> = {
            borrador: 'bg-gray-100 text-gray-800',
            confirmada: 'bg-blue-100 text-blue-800',
            enviada: 'bg-green-100 text-green-800',
        };
        return (
            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status] || 'bg-gray-100 text-gray-800'}`}>
                {status.charAt(0).toUpperCase() + status.slice(1)}
            </span>
        );
    };

    const scoreColor = (score: number) => {
        if (score >= 70) return 'text-green-600';
        if (score >= 50) return 'text-yellow-600';
        return 'text-red-600';
    };

    if (isLoading) return <Loader />;

    return (
        <div className="space-y-3 sm:space-y-5 pb-10 animate-in fade-in duration-300">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Evaluaciones</h1>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Historial de evaluaciones semanales de inspectores y arquitectos</p>
                </div>
            </div>

            {/* Filter */}
            <div className="flex gap-3">
                <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                    <option value="">Todos los estados</option>
                    <option value="borrador">Borrador</option>
                    <option value="confirmada">Confirmada</option>
                    <option value="enviada">Enviada</option>
                </select>
            </div>

            {/* Evaluations Table */}
            <div className="rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 overflow-hidden">
                {evaluations.length === 0 ? (
                    <div className="p-5 text-center text-slate-500 dark:text-slate-400">No hay evaluaciones registradas</div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-gray-100 bg-gray-50 dark:border-gray-800 dark:bg-gray-800/50 text-left text-xs font-medium uppercase text-gray-500 dark:text-gray-400">
                                    <th className="px-4 py-3">Evaluado</th>
                                    <th className="px-4 py-3">Semana</th>
                                    <th className="px-4 py-3">Score</th>
                                    <th className="px-4 py-3">Completadas</th>
                                    <th className="px-4 py-3">Puntualidad</th>
                                    <th className="px-4 py-3">Rechazo</th>
                                    <th className="px-4 py-3">Estado</th>
                                    <th className="px-4 py-3">Acciones</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                {evaluations.map((ev) => (
                                    <tr key={ev.id} className="hover:bg-slate-50">
                                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">{ev.evaluatedUser?.fullName ?? '-'}</td>
                                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400 text-xs">
                                            {ev.weekStart.slice(0, 10)} al {ev.weekEnd.slice(0, 10)}
                                        </td>
                                        <td className="px-4 py-3">
                                            <span className={`text-lg font-bold ${scoreColor(ev.compositeScore)}`}>
                                                {ev.compositeScore}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{ev.inspectionsCompleted}</td>
                                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{ev.punctualityRate}%</td>
                                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{ev.rejectionRate}%</td>
                                        <td className="px-4 py-3">{statusBadge(ev.status)}</td>
                                        <td className="px-4 py-3">
                                            {canEdit && <div className="flex gap-2">
                                                <button
                                                    onClick={() => startEdit(ev)}
                                                    className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900"
                                                >
                                                    Editar
                                                </button>
                                                {ev.status === 'borrador' && (
                                                    <button
                                                        onClick={() => handleConfirm(ev.id)}
                                                        className="text-xs font-medium text-blue-600 hover:text-blue-800"
                                                    >
                                                        Confirmar
                                                    </button>
                                                )}
                                                {ev.status === 'confirmada' && (
                                                    <button
                                                        onClick={() => handleSend(ev.id)}
                                                        className="text-xs font-medium text-green-600 hover:text-green-800"
                                                    >
                                                        Enviar por correo
                                                    </button>
                                                )}
                                            </div>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Edit Modal */}
            {isEditing && selectedEvaluation && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
                    <div className="mx-4 w-full max-w-lg rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 p-4 sm:p-6 shadow-xl">
                        <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-4">Editar Evaluacion</h3>
                        <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
                            {selectedEvaluation.evaluatedUser?.fullName} - Semana {selectedEvaluation.weekStart}
                        </p>
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Notas</label>
                                <textarea
                                    value={editNotes}
                                    onChange={(e) => setEditNotes(e.target.value)}
                                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                                    rows={3}
                                    placeholder="Notas sobre incidentes o observaciones"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Acciones Tomadas</label>
                                <textarea
                                    value={editActions}
                                    onChange={(e) => setEditActions(e.target.value)}
                                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                                    rows={3}
                                    placeholder="Acciones tomadas por el supervisor"
                                />
                            </div>
                        </div>
                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                onClick={() => setIsEditing(false)}
                                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handleSaveNotes}
                                disabled={isSubmitting}
                                className="rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
                            >
                                {isSubmitting ? 'Guardando...' : 'Guardar'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

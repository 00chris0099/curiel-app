import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Loader } from '../components/Loader';
import { CustomIcon } from '../components/CustomIcon';
import { getApiErrorMessage } from '../api/axios';
import { useAuthStore } from '../store/authStore';
import clientService from '../services/client.service';
import type { Client, CreateClientDto, ClientDocumentType } from '../types';
import { useConfirmDialog } from '../components/common/useConfirmDialog';
import { AddressMapPicker } from '../components/common/AddressMapPicker';
import { filterDocumentInput, filterPhoneInput, validateDocument, validatePhone } from '../utils/validation';

type ClientFormState = {
    documentType: ClientDocumentType;
    documentNumber: string;
    firstName: string;
    lastName: string;
    razonSocial: string;
    email: string;
    phone: string;
    address: string;
    isProtected: boolean;
};

const emptyForm: ClientFormState = {
    documentType: 'dni',
    documentNumber: '',
    firstName: '',
    lastName: '',
    razonSocial: '',
    email: '',
    phone: '',
    address: '',
    isProtected: false,
};

const documentTypeLabels: Record<ClientDocumentType, string> = {
    dni: 'DNI',
    ruc: 'RUC',
    ce: 'CE',
};

const documentTypeBadgeColors: Record<ClientDocumentType, string> = {
    dni: 'bg-blue-100 text-blue-800',
    ruc: 'bg-purple-100 text-purple-800',
    ce: 'bg-green-100 text-green-800',
};

export const Clients = () => {
    const navigate = useNavigate();
    const { user } = useAuthStore();
    const isMasterAdmin = user?.isMasterAdmin === true;
    const { confirm, ConfirmDialog } = useConfirmDialog();

    const [clients, setClients] = useState<Client[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showCreateForm, setShowCreateForm] = useState(false);
    const [editingClient, setEditingClient] = useState<Client | null>(null);
    const [search, setSearch] = useState('');
    const [docTypeFilter, setDocTypeFilter] = useState<ClientDocumentType | ''>('');
    const [form, setForm] = useState<ClientFormState>(emptyForm);
    const [totalClients, setTotalClients] = useState(0);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const pageSize = 20;

    const isEditing = Boolean(editingClient);
    const isFormVisible = showCreateForm || isEditing;

    const loadClients = useCallback(async () => {
        try {
            const response = await clientService.getAll({
                search: search || undefined,
                documentType: (docTypeFilter as ClientDocumentType) || undefined,
                page,
                limit: pageSize,
            });
            setClients(response.data ?? []);
            setTotalClients(response.pagination?.total ?? 0);
            setTotalPages(response.pagination?.totalPages ?? 1);
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al cargar clientes'));
        } finally {
            setIsLoading(false);
        }
    }, [search, docTypeFilter, page]);

    useEffect(() => {
        loadClients();
    }, [loadClients]);

    useEffect(() => {
        setPage(1);
    }, [search, docTypeFilter]);

    const resetForm = () => {
        setEditingClient(null);
        setShowCreateForm(false);
        setForm(emptyForm);
    };

    const handleCreate = () => {
        if (isFormVisible) {
            resetForm();
            return;
        }
        setEditingClient(null);
        setForm(emptyForm);
        setShowCreateForm(true);
    };

    const handleEdit = (client: Client) => {
        setEditingClient(client);
        setShowCreateForm(false);
        setForm({
            documentType: client.documentType,
            documentNumber: client.documentNumber,
            firstName: client.firstName || '',
            lastName: client.lastName || '',
            razonSocial: client.razonSocial || '',
            email: client.email,
            phone: client.phone || '',
            address: client.address || '',
            isProtected: client.isProtected,
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        // Validaciones estrictas de cliente
        const docValidation = validateDocument(form.documentType, form.documentNumber);
        if (!docValidation.isValid) {
            toast.error(docValidation.error || 'Número de documento inválido');
            return;
        }

        const phoneValidation = validatePhone(form.phone);
        if (!phoneValidation.isValid) {
            toast.error(phoneValidation.error || 'Número celular inválido');
            return;
        }

        setIsSubmitting(true);

        try {
            const payload: CreateClientDto = {
                documentType: form.documentType,
                documentNumber: form.documentNumber,
                firstName: form.firstName || undefined,
                lastName: form.lastName || undefined,
                razonSocial: form.razonSocial || undefined,
                email: form.email,
                phone: form.phone || undefined,
                address: form.address || undefined,
                isProtected: isMasterAdmin ? form.isProtected : undefined,
            };

            if (isEditing && editingClient) {
                await clientService.update(editingClient.id, payload);
                toast.success('Cliente actualizado exitosamente');
            } else {
                await clientService.create(payload);
                toast.success('Cliente creado exitosamente');
            }

            resetForm();
            loadClients();
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al guardar cliente'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (client: Client) => {
        const name = client.razonSocial || `${client.firstName} ${client.lastName}`;
        const confirmed = await confirm({
            title: 'Eliminar Cliente',
            message: `¿Deseas eliminar al cliente "${name}"?\nEsta acción no se puede deshacer.${isMasterAdmin ? ' Como SuperAdmin, las inspecciones asociadas se conservarán desvinculadas.' : ''}`,
            confirmText: 'Sí, eliminar',
            cancelText: 'Cancelar',
            variant: 'danger'
        });

        if (!confirmed) return;

        try {
            await clientService.delete(client.id);
            toast.success('Cliente eliminado exitosamente');
            loadClients();
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al eliminar cliente'));
        }
    };

    const getClientDisplayName = (client: Client) => {
        if (client.razonSocial) return client.razonSocial;
        return `${client.firstName || ''} ${client.lastName || ''}`.trim();
    };

    if (isLoading) {
        return (
            <div className="flex h-64 items-center justify-center">
                <Loader />
            </div>
        );
    }

    return (
        <div className="space-y-3 sm:space-y-5 pb-10 animate-in fade-in duration-300">
            <ConfirmDialog />

            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Clientes</h1>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{totalClients} clientes registrados</p>
                </div>
                <button onClick={handleCreate} className="btn btn-primary flex items-center gap-2">
                    <CustomIcon name={isFormVisible ? 'x-circle' : 'plus'} size="xs" tone="white" />
                    {isFormVisible ? 'Cancelar' : 'Nuevo Cliente'}
                </button>
            </div>

            {/* Form Modal */}
            {isFormVisible && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200 overflow-y-auto">
                    <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-6 shadow-2xl dark:border-gray-800 dark:bg-gray-900">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3 dark:border-gray-800">
                            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{isEditing ? 'Editar Cliente' : 'Nuevo Cliente'}</h2>
                            <button
                                type="button"
                                onClick={resetForm}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                            >
                                ✕
                            </button>
                        </div>
                        <form onSubmit={handleSubmit} className="mt-4 space-y-5">
                            <div className="grid gap-4 sm:grid-cols-2">
                                {/* Document Type */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Tipo de documento
                                    </label>
                                    <select
                                        value={form.documentType}
                                        onChange={(e) => {
                                            const newType = e.target.value as ClientDocumentType;
                                            setForm({
                                                ...form,
                                                documentType: newType,
                                                documentNumber: filterDocumentInput(newType, form.documentNumber)
                                            });
                                        }}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                    >
                                        <option value="dni">DNI (8 dígitos)</option>
                                        <option value="ruc">RUC (11 dígitos)</option>
                                        <option value="ce">CE (Carnet Extranjería)</option>
                                    </select>
                                </div>

                                {/* Document Number */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Número de documento *
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        value={form.documentNumber}
                                        onChange={(e) => setForm({ ...form, documentNumber: filterDocumentInput(form.documentType, e.target.value) })}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                        placeholder={form.documentType === 'dni' ? 'Ej. 73043172 (8 dígitos)' : form.documentType === 'ruc' ? 'Ej. 20123456789 (11 dígitos)' : 'Número de documento'}
                                    />
                                </div>

                                {/* First Name */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Nombre
                                    </label>
                                    <input
                                        type="text"
                                        value={form.firstName}
                                        onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                        placeholder="Nombre"
                                    />
                                </div>

                                {/* Last Name */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Apellido
                                    </label>
                                    <input
                                        type="text"
                                        value={form.lastName}
                                        onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                        placeholder="Apellido"
                                    />
                                </div>

                                {/* Razon Social */}
                                <div className="sm:col-span-2">
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Razón Social
                                    </label>
                                    <input
                                        type="text"
                                        value={form.razonSocial}
                                        onChange={(e) => setForm({ ...form, razonSocial: e.target.value })}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                        placeholder="Razón social (empresa o negocio)"
                                    />
                                </div>

                                {/* Email */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Email *
                                    </label>
                                    <input
                                        type="email"
                                        required
                                        value={form.email}
                                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                        placeholder="correo@ejemplo.com"
                                    />
                                </div>

                                {/* Phone / Celular */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                        Teléfono / Celular
                                    </label>
                                    <input
                                        type="text"
                                        value={form.phone}
                                        onChange={(e) => setForm({ ...form, phone: filterPhoneInput(e.target.value) })}
                                        className="block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                        placeholder="Ej. 955250185 (9 dígitos)"
                                    />
                                </div>

                                {/* Address with Map Picker & Autocomplete */}
                                <div className="sm:col-span-2">
                                    <AddressMapPicker
                                        address={form.address}
                                        onAddressChange={(newAddr) => setForm((prev) => ({ ...prev, address: newAddr }))}
                                        label="Dirección"
                                        placeholder="Buscar dirección en el mapa..."
                                    />
                                </div>

                                {/* isProtected - solo masterAdmin */}
                                {isMasterAdmin && (
                                    <div className="sm:col-span-2">
                                        <label className="flex items-center gap-3 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={form.isProtected || false}
                                                onChange={(e) => setForm({ ...form, isProtected: e.target.checked })}
                                                className="h-4 w-4 rounded border-slate-300 text-[#17324a] focus:ring-[#17324a]"
                                            />
                                            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                                                Proteger de auto-eliminación
                                            </span>
                                        </label>
                                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                            Los clientes protegidos no se eliminan automáticamente a los 15 días.
                                        </p>
                                    </div>
                                )}
                            </div>

                            <div className="flex justify-end gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={resetForm}
                                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-700"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className="inline-flex items-center gap-2 rounded-xl bg-[#17324a] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1e3d56] disabled:opacity-50"
                                >
                                    {isSubmitting ? 'Guardando...' : isEditing ? 'Actualizar' : 'Crear Cliente'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Filters */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"><CustomIcon name="search" size="xs" tone="mist" /></span>
                    <input
                        type="text"
                        placeholder="Buscar por nombre, documento o email..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-2.5 pl-11 pr-4 text-sm text-slate-900 dark:text-slate-100 focus:border-[#17324a] focus:outline-none focus:ring-2 focus:ring-[#17324a]/20"
                    />
                </div>
                <select
                    value={docTypeFilter}
                    onChange={(e) => setDocTypeFilter(e.target.value as ClientDocumentType | '')}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm text-slate-700 dark:text-slate-300 focus:border-[#17324a] focus:outline-none focus:ring-2 focus:ring-[#17324a]/20"
                >
                    <option value="">Todos los tipos</option>
                    <option value="dni">DNI</option>
                    <option value="ruc">RUC</option>
                    <option value="ce">CE</option>
                </select>
            </div>

            {/* Clients Table */}
            <div className="rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 overflow-hidden shadow-sm">
                {clients.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16">
                        <CustomIcon name="users" size="lg" tone="mist" />
                        <p className="mt-4 text-sm font-medium text-gray-500 dark:text-gray-400">No se encontraron clientes</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-slate-100 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-800/40">
                                    <th className="px-6 py-4 font-semibold text-slate-600 dark:text-slate-400">Cliente</th>
                                    <th className="px-6 py-4 font-semibold text-slate-600 dark:text-slate-400">Documento</th>
                                    <th className="px-6 py-4 font-semibold text-slate-600 dark:text-slate-400">Email</th>
                                    <th className="px-6 py-4 font-semibold text-slate-600 dark:text-slate-400">Teléfono</th>
                                    <th className="px-6 py-4 font-semibold text-slate-600 dark:text-slate-400">Acciones</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {clients.map((client) => (
                                    <tr key={client.id} className="transition-colors hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-3">
                                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#17324a] text-white shadow-sm">
                                                    <CustomIcon name="users" size="xs" tone="white" />
                                                </div>
                                                <div>
                                                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                                                        {getClientDisplayName(client)}
                                                    </p>
                                                    {client.razonSocial && client.firstName && (
                                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                                            {client.firstName} {client.lastName}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${documentTypeBadgeColors[client.documentType]}`}>
                                                {documentTypeLabels[client.documentType]}
                                            </span>
                                            <span className="ml-2 text-slate-700 dark:text-slate-300 font-mono text-xs">{client.documentNumber}</span>
                                        </td>
                                        <td className="px-6 py-4 text-slate-600 dark:text-slate-400">{client.email}</td>
                                        <td className="px-6 py-4 text-slate-600 dark:text-slate-400">{client.phone || '-'}</td>
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-2">
                                                <button
                                                    onClick={() => navigate(`/clients/${client.id}`)}
                                                    className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                                                    title="Ver detalles"
                                                >
                                                    <CustomIcon name="search" size="sm" tone="mist" />
                                                </button>
                                                <button
                                                    onClick={() => handleEdit(client)}
                                                    className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                                                    title="Editar"
                                                >
                                                    <CustomIcon name="pencil" size="sm" tone="mist" />
                                                </button>
                                                <button
                                                    onClick={() => handleDelete(client)}
                                                    className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                                                    title="Eliminar"
                                                >
                                                    <CustomIcon name="trash" size="sm" tone="mist" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {totalPages > 1 && (
                <div className="flex items-center justify-between">
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                        Página {page} de {totalPages}
                    </p>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                            disabled={page === 1}
                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Anterior
                        </button>
                        <button
                            type="button"
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                            disabled={page === totalPages}
                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Siguiente
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '../api/axios';
import { AddressMapPicker } from '../components/common/AddressMapPicker';
import { CustomIcon } from '../components/CustomIcon';
import clientService from '../services/client.service';
import inspectionService from '../services/inspection.service';
import userService from '../services/user.service';
import { useAuthStore } from '../store/authStore';
import type { Client, CreateInspectionDto, DepartmentInspectionMetadata, User } from '../types';
import {
    buildDepartmentInspectionNotes,
    buildInspectionAddress,
    buildInspectionProjectName,
    DEPARTMENT_SERVICE_OPTIONS,
    parseDepartmentInspectionNotes,
    SERVICE_TYPE_TO_BACKEND_TYPE,
} from '../utils/inspectionMetadata';
import {
    districtOptions,
    initialFormState,
    limaDate,
    propertyTypeOptions,
    readAddress,
    type DepartmentInspectionFormState,
} from './createInspection/createInspectionConstants';

type FormField = keyof DepartmentInspectionFormState;

const clientLabel = (client: Client) => client.razonSocial || `${client.firstName || ''} ${client.lastName || ''}`.trim();
const labelClass = 'mb-1 block text-sm font-medium';

const findProblem = (form: DepartmentInspectionFormState): [FormField, string] | null => {
    if (form.clientFullName.trim().length < 3) return ['clientFullName', 'Escribe el nombre del cliente'];
    if (!form.clientPhone.trim()) return ['clientPhone', 'Escribe el teléfono del cliente'];
    if (form.exactAddress.trim().length < 5) return ['exactAddress', 'Escribe la dirección'];
    if (!form.district) return ['district', 'Selecciona el distrito'];
    if (!form.apartmentNumber.trim()) return ['apartmentNumber', 'Escribe el número de departamento'];
    if (form.squareMeters.trim() && !(Number(form.squareMeters) > 0)) return ['squareMeters', 'El área debe ser mayor que cero'];
    if (!form.scheduledDate) return ['scheduledDate', 'Elige la fecha'];
    if (!form.scheduledTime) return ['scheduledTime', 'Elige la hora'];
    if (!form.inspectorId) return ['inspectorId', 'Selecciona un inspector'];
    if (form.clientEmail.trim() && !/^\S+@\S+\.\S+$/.test(form.clientEmail.trim())) return ['clientEmail', 'Revisa el correo del cliente'];
    return null;
};

export const CreateInspection = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const duplicateId = searchParams.get('duplicar');
    const canLinkClient = useAuthStore((state) => state.user?.isMasterAdmin || state.user?.role === 'admin');
    const [isLoading, setIsLoading] = useState(false);
    const [inspectors, setInspectors] = useState<Array<Pick<User, 'id' | 'fullName'>>>([]);
    const [formData, setFormData] = useState<DepartmentInspectionFormState>(initialFormState);
    const [problem, setProblem] = useState<[FormField, string] | null>(null);
    const [showMore, setShowMore] = useState(false);
    const [duplicatedFrom, setDuplicatedFrom] = useState<string | null>(null);

    const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
    const [clientResults, setClientResults] = useState<Client[]>([]);
    const [showClients, setShowClients] = useState(false);
    const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const searchRequest = useRef<AbortController | null>(null);
    const formRef = useRef<HTMLFormElement>(null);

    useEffect(() => {
        let active = true;
        userService.getInspectors().then((list) => {
            if (!active) return;
            setInspectors(list);
            if (list.length === 1) setFormData((current) => ({ ...current, inspectorId: current.inspectorId || list[0].id }));
        }).catch(() => { if (active) toast.error('Error al cargar inspectores'); });
        return () => { active = false; };
    }, []);

    useEffect(() => {
        if (!duplicateId) return;
        const request = new AbortController();
        inspectionService.getInspectionById(duplicateId, request.signal).then((source) => {
            if (request.signal.aborted) return;
            const { metadata } = parseDepartmentInspectionNotes(source.notes);
            setSelectedClientId(source.clientId ?? null);
            setDuplicatedFrom(source.projectName);
            // Apartment, area, date and notes belong to each inspection, so they stay empty.
            setFormData((current) => ({
                ...current,
                clientFullName: source.clientName,
                clientPhone: source.clientPhone || source.client?.phone || '',
                clientEmail: source.clientEmail || source.client?.email || '',
                exactAddress: metadata?.exactAddress ?? source.address,
                district: metadata?.district ?? '',
                buildingName: metadata?.buildingName ?? '',
                arrivalReference: metadata?.arrivalReference ?? '',
                propertyType: metadata?.propertyType ?? current.propertyType,
                serviceType: metadata?.serviceType ?? current.serviceType,
                inspectorId: source.inspectorId || current.inspectorId,
            }));
        }).catch((error: unknown) => {
            if (!request.signal.aborted) toast.error(getApiErrorMessage(error, 'No se pudieron copiar los datos de la inspección'));
        });
        return () => request.abort();
    }, [duplicateId]);

    const cancelClientSearch = useCallback(() => {
        if (searchTimer.current) clearTimeout(searchTimer.current);
        searchRequest.current?.abort();
    }, []);
    useEffect(() => cancelClientSearch, [cancelClientSearch]);

    const setField = (name: FormField, value: string) => {
        setFormData((current) => ({ ...current, [name]: value }));
        setProblem((current) => (current?.[0] === name ? null : current));
    };
    const handleChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
        setField(event.target.name as FormField, event.target.value);

    const handleClientName = (event: ChangeEvent<HTMLInputElement>) => {
        const { value } = event.target;
        cancelClientSearch();
        setClientResults([]);
        setShowClients(false);
        if (selectedClientId) {
            // Another name is another person: do not keep the previous contact.
            setSelectedClientId(null);
            setFormData((current) => ({ ...current, clientPhone: '', clientEmail: '' }));
        }
        setField('clientFullName', value);
        if (!canLinkClient || value.trim().length < 2) return;
        searchTimer.current = setTimeout(async () => {
            const request = new AbortController();
            searchRequest.current = request;
            try {
                const response = await clientService.search(value.trim(), request.signal);
                if (request.signal.aborted) return;
                setClientResults(response.data?.clients || []);
                setShowClients(true);
            } catch {
                // Without results the name typed is used as it is.
            }
        }, 300);
    };

    const handleSelectClient = (client: Client) => {
        cancelClientSearch();
        setSelectedClientId(client.id);
        setShowClients(false);
        setProblem(null);
        setFormData((current) => {
            const known = client.address && !current.exactAddress.trim() ? readAddress(client.address) : null;
            return {
                ...current,
                clientFullName: clientLabel(client),
                clientPhone: client.phone || '',
                clientEmail: client.email || '',
                exactAddress: known?.address ?? current.exactAddress,
                district: known?.district ?? current.district,
            };
        });
    };

    const handleAddressChange = (value: string) => {
        const { address, district } = readAddress(value);
        setFormData((current) => ({ ...current, exactAddress: address, district: district ?? current.district }));
        setProblem((current) => (current && ['exactAddress', 'district'].includes(current[0]) ? null : current));
    };

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (isLoading) return;
        const found = findProblem(formData);
        setProblem(found);
        if (found) {
            if (found[0] === 'clientEmail') setShowMore(true);
            toast.error(found[1]);
            requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`#${found[0]}`)?.focus());
            return;
        }
        if (!formData.district) return;

        setIsLoading(true);
        try {
            const metadata: DepartmentInspectionMetadata = {
                schema: 'department-inspection-v1',
                serviceType: formData.serviceType,
                scheduledTime: formData.scheduledTime,
                district: formData.district,
                exactAddress: formData.exactAddress.trim(),
                buildingName: formData.buildingName.trim() || undefined,
                arrivalReference: formData.arrivalReference.trim() || undefined,
                propertyType: formData.propertyType,
                apartmentNumber: formData.apartmentNumber.trim(),
                observations: formData.observations.trim() || undefined,
                squareMeters: formData.squareMeters.trim() ? Number(formData.squareMeters) : undefined,
            };
            const payload: CreateInspectionDto = {
                projectName: buildInspectionProjectName(metadata),
                clientName: formData.clientFullName.trim(),
                clientEmail: formData.clientEmail.trim() || undefined,
                clientPhone: formData.clientPhone.trim(),
                address: buildInspectionAddress(metadata),
                city: 'Lima',
                state: formData.district,
                inspectionType: SERVICE_TYPE_TO_BACKEND_TYPE[formData.serviceType],
                scheduledDate: `${formData.scheduledDate}T${formData.scheduledTime}:00-05:00`,
                inspectorId: formData.inspectorId,
                notes: buildDepartmentInspectionNotes(metadata),
                ...(canLinkClient && selectedClientId ? { clientId: selectedClientId } : {}),
            };
            const created = await inspectionService.createInspection(payload);
            toast.success('Inspección creada');
            navigate(`/inspections/${created.id}`, { replace: true });
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al crear inspección'));
        } finally {
            setIsLoading(false);
        }
    };

    const field = (name: FormField) => ({
        id: name, name, value: formData[name], onChange: handleChange,
        className: `input ${problem?.[0] === name ? 'border-red-500' : ''}`,
        'aria-invalid': problem?.[0] === name || undefined,
        'aria-describedby': problem?.[0] === name ? `${name}-error` : undefined,
    });
    const errorFor = (name: FormField) => problem?.[0] === name
        && <p id={`${name}-error`} className="mt-1 text-xs text-red-600 dark:text-red-400">{problem[1]}</p>;
    const required = <span aria-hidden="true" className="text-red-500">*</span>;

    return (
        <div className="mx-auto max-w-2xl space-y-3 pb-24">
            <div className="flex items-center gap-3">
                <button
                    type="button"
                    aria-label="Volver a inspecciones"
                    onClick={() => navigate('/inspections')}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-900 dark:hover:bg-gray-800"
                >
                    <CustomIcon name="arrow-left" size="xs" tone="mist" />
                </button>
                <h1 className="text-xl font-bold leading-tight sm:text-2xl">Nueva inspección</h1>
            </div>

            {duplicatedFrom && (
                <p role="status" className="rounded-xl bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:bg-blue-900/20 dark:text-blue-200">
                    Copiado de {duplicatedFrom}. Revisa el cliente y completa departamento, área y fecha.
                </p>
            )}

            <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-3">
                <section className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                    <div className="relative" onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setShowClients(false);
                    }}>
                        <label htmlFor="clientFullName" className={labelClass}>Cliente {required}</label>
                        <input {...field('clientFullName')} type="text" autoComplete="off" onChange={handleClientName}
                            onFocus={() => setShowClients(clientResults.length > 0 && !selectedClientId)}
                            placeholder={canLinkClient ? 'Busca o escribe un nombre nuevo' : 'Nombre completo'} />
                        {errorFor('clientFullName')}
                        {selectedClientId && <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">✓ Cliente registrado</p>}
                        {showClients && clientResults.length > 0 && (
                            <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-800">
                                {clientResults.map((client) => (
                                    <button key={client.id} type="button" onClick={() => handleSelectClient(client)}
                                        className="block min-h-11 w-full px-4 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-700">
                                        <span className="block text-sm font-medium">{clientLabel(client)}</span>
                                        <span className="block text-xs text-gray-500 dark:text-gray-400">
                                            {client.documentType.toUpperCase()}: {client.documentNumber}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                    <div>
                        <label htmlFor="clientPhone" className={labelClass}>Teléfono / WhatsApp {required}</label>
                        <input {...field('clientPhone')} type="tel" autoComplete="off" placeholder="987 654 321" />
                        {errorFor('clientPhone')}
                    </div>
                </section>

                <section className="card grid grid-cols-2 gap-3 p-4">
                    <div className="col-span-2">
                        <AddressMapPicker compact id="exactAddress" address={formData.exactAddress} onAddressChange={handleAddressChange}
                            label="Dirección" placeholder="Av. Ejemplo 123" required />
                        {errorFor('exactAddress')}
                    </div>
                    <div>
                        <label htmlFor="district" className={labelClass}>Distrito {required}</label>
                        <select {...field('district')}>
                            <option value="">Selecciona</option>
                            {districtOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                        {errorFor('district')}
                    </div>
                    <div>
                        <label htmlFor="buildingName" className={labelClass}>Edificio</label>
                        <input {...field('buildingName')} type="text" placeholder="Opcional" />
                    </div>
                    <div>
                        <label htmlFor="apartmentNumber" className={labelClass}>N.º de dpto. {required}</label>
                        <input {...field('apartmentNumber')} type="text" placeholder="702" />
                        {errorFor('apartmentNumber')}
                    </div>
                    <div>
                        <label htmlFor="squareMeters" className={labelClass}>Área total (m²)</label>
                        <input {...field('squareMeters')} type="number" inputMode="decimal" step="0.01" min="0" placeholder="75.50" />
                        {errorFor('squareMeters')}
                    </div>
                </section>

                <section className="card grid grid-cols-2 gap-3 p-4">
                    <div>
                        <label htmlFor="scheduledDate" className={labelClass}>Fecha {required}</label>
                        <input {...field('scheduledDate')} type="date" />
                        {errorFor('scheduledDate')}
                    </div>
                    <div>
                        <label htmlFor="scheduledTime" className={labelClass}>Hora {required}</label>
                        <input {...field('scheduledTime')} type="time" />
                        {errorFor('scheduledTime')}
                    </div>
                    <div className="col-span-2 flex gap-2">
                        {(['Hoy', 'Mañana'] as const).map((label, days) => {
                            const date = limaDate(days);
                            const active = formData.scheduledDate === date;
                            return (
                                <button key={label} type="button" aria-pressed={active} onClick={() => setField('scheduledDate', date)}
                                    className={`min-h-11 rounded-xl border px-4 text-sm font-medium ${active
                                        ? 'border-[#17324a] bg-[#17324a] text-white dark:border-blue-600 dark:bg-blue-600'
                                        : 'border-gray-200 dark:border-gray-700'}`}>
                                    {label}
                                </button>
                            );
                        })}
                    </div>
                    <div className="col-span-2">
                        <label htmlFor="inspectorId" className={labelClass}>Inspector {required}</label>
                        <select {...field('inspectorId')}>
                            <option value="">Selecciona un inspector</option>
                            {inspectors.map((inspector) => <option key={inspector.id} value={inspector.id}>{inspector.fullName}</option>)}
                        </select>
                        {errorFor('inspectorId')}
                    </div>
                </section>

                <section className="card p-4">
                    <button type="button" aria-expanded={showMore} aria-controls="more-data" onClick={() => setShowMore((open) => !open)}
                        className="flex min-h-11 w-full items-center justify-between text-left text-sm font-semibold">
                        <span>Más datos <span className="font-normal text-gray-500 dark:text-gray-400">(opcional)</span></span>
                        <span aria-hidden="true">{showMore ? '−' : '+'}</span>
                    </button>
                    {showMore && (
                        <div id="more-data" className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div className="sm:col-span-2">
                                <label htmlFor="clientEmail" className={labelClass}>Correo del cliente</label>
                                <input {...field('clientEmail')} type="email" placeholder="Necesario para enviarle el informe" />
                                {errorFor('clientEmail')}
                            </div>
                            <div>
                                <label htmlFor="serviceType" className={labelClass}>Tipo de servicio</label>
                                <select {...field('serviceType')}>
                                    {DEPARTMENT_SERVICE_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                                </select>
                            </div>
                            <div>
                                <label htmlFor="propertyType" className={labelClass}>Tipo de inmueble</label>
                                <select {...field('propertyType')}>
                                    {propertyTypeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                                </select>
                            </div>
                            <div className="sm:col-span-2">
                                <label htmlFor="arrivalReference" className={labelClass}>Referencia de llegada</label>
                                <input {...field('arrivalReference')} type="text" placeholder="Portería frente al parque, torre B" />
                            </div>
                            <div className="sm:col-span-2">
                                <label htmlFor="observations" className={labelClass}>Notas para el inspector</label>
                                <textarea {...field('observations')} rows={3} placeholder="Acceso, horarios, pedidos del cliente…" />
                            </div>
                        </div>
                    )}
                </section>

                <button type="submit" disabled={isLoading} className="btn btn-primary min-h-12 w-full">
                    {isLoading ? 'Creando…' : 'Crear inspección'}
                </button>
            </form>
        </div>
    );
};

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigate = vi.fn();
vi.mock('react-router-dom', async () => ({ ...await vi.importActual('react-router-dom'), useNavigate: () => navigate }));
vi.mock('../services/inspection.service', () => ({ default: { createInspection: vi.fn(), getInspectionById: vi.fn() } }));
vi.mock('../services/user.service', () => ({ default: { getInspectors: vi.fn() } }));
vi.mock('../services/client.service', () => ({ default: { search: vi.fn() } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { CreateInspection } from '../pages/CreateInspection';
import { limaDate, readAddress } from '../pages/createInspection/createInspectionConstants';
import clientService from '../services/client.service';
import inspectionService from '../services/inspection.service';
import userService from '../services/user.service';
import { useAuthStore } from '../store/authStore';
import type { Client, Inspection, User } from '../types';
import { buildDepartmentInspectionNotes, parseDepartmentInspectionNotes } from '../utils/inspectionMetadata';

const show = (url = '/inspections/create') => render(<MemoryRouter initialEntries={[url]}><CreateInspection /></MemoryRouter>);
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Crear inspección' }));
const inspectors = [{ id: 'i1', fullName: 'Inspector Uno' }, { id: 'i2', fullName: 'Inspector Dos' }];
const sent = () => vi.mocked(inspectionService.createInspection).mock.calls[0][0];

describe('CreateInspection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useAuthStore.setState({ user: { id: 'u1', role: 'admin' } as User });
        vi.mocked(userService.getInspectors).mockResolvedValue(inspectors);
        vi.mocked(clientService.search).mockResolvedValue({ success: true, data: { clients: [] } });
        vi.mocked(inspectionService.createInspection).mockResolvedValue({ id: 'nueva' } as Inspection);
    });

    it('crea en una sola pantalla, conserva la hora de Lima y abre la inspección', async () => {
        show();
        await screen.findByRole('option', { name: 'Inspector Uno' });
        type(/^cliente/i, 'Cliente Prueba');
        type(/tel[eé]fono/i, '999888777');
        type(/^direcci[oó]n/i, 'Av. de prueba 120, Surquillo');
        expect(screen.getByLabelText(/distrito/i)).toHaveValue('Surquillo');
        type(/n\.º de dpto/i, '804');
        type(/[aá]rea total/i, '70.5');
        type(/^fecha/i, '2032-11-30');
        type(/^hora/i, '09:30');
        type(/^inspector/i, 'i2');
        submit();
        await waitFor(() => expect(navigate).toHaveBeenCalledWith('/inspections/nueva', { replace: true }));
        expect(sent()).toMatchObject({ clientName: 'Cliente Prueba', clientPhone: '999888777', state: 'Surquillo',
            scheduledDate: '2032-11-30T09:30:00-05:00', inspectorId: 'i2', projectName: 'Departamento 804 - Surquillo' });
        expect(sent()).not.toHaveProperty('clientId');
        expect(parseDepartmentInspectionNotes(sent().notes).metadata).toMatchObject({ squareMeters: 70.5, apartmentNumber: '804' });
    });

    it('señala y enfoca el primer dato que falta', async () => {
        show();
        submit();
        expect(await screen.findByText('Escribe el nombre del cliente')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByLabelText(/^cliente/i)).toHaveFocus());
        expect(inspectionService.createInspection).not.toHaveBeenCalled();
    });

    it('elige solo al único inspector y pone la fecha con un toque', async () => {
        vi.mocked(userService.getInspectors).mockResolvedValue([inspectors[0]]);
        show();
        await waitFor(() => expect(screen.getByLabelText(/^inspector/i)).toHaveValue('i1'));
        fireEvent.click(screen.getByRole('button', { name: 'Mañana' }));
        expect(screen.getByLabelText(/^fecha/i)).toHaveValue(limaDate(1));
    });

    it('al elegir un cliente completa sus datos y al cambiar el nombre lo desvincula', async () => {
        const client = { id: 'c1', documentType: 'dni', documentNumber: '12345678', firstName: 'Ana', lastName: 'Rojas',
            email: 'ana@example.test', phone: '911222333', address: 'Calle Uno 10, Lince' } as Client;
        vi.mocked(clientService.search).mockResolvedValue({ success: true, data: { clients: [client] } });
        show();
        type(/^cliente/i, 'Ana');
        fireEvent.click(await screen.findByRole('button', { name: /Ana Rojas/ }));
        expect(screen.getByLabelText(/tel[eé]fono/i)).toHaveValue('911222333');
        expect(screen.getByLabelText(/^direcci[oó]n/i)).toHaveValue('Calle Uno 10, Lince');
        expect(screen.getByLabelText(/distrito/i)).toHaveValue('Lince');
        expect(screen.getByText('✓ Cliente registrado')).toBeInTheDocument();
        type(/^cliente/i, 'Otra persona');
        expect(screen.queryByText('✓ Cliente registrado')).not.toBeInTheDocument();
        expect(screen.getByLabelText(/tel[eé]fono/i)).toHaveValue('');
    });

    it('duplica cliente y edificio, pero no departamento, área, fecha ni notas', async () => {
        vi.mocked(inspectionService.getInspectionById).mockResolvedValue({ id: 'o1', projectName: 'Departamento 101', clientName: 'Cliente Base',
            clientPhone: '900111222', address: 'x', inspectorId: 'i2', notes: buildDepartmentInspectionNotes({
                schema: 'department-inspection-v1', serviceType: 'Pre-compra', scheduledTime: '10:00', district: 'Miraflores',
                exactAddress: 'Calle Dos 20', buildingName: 'Torre Sol', propertyType: 'Departamento', apartmentNumber: '101',
                observations: 'Nota ajena', squareMeters: 50 }) } as Inspection);
        show('/inspections/create?duplicar=o1');
        expect(await screen.findByText(/Copiado de Departamento 101/)).toBeInTheDocument();
        expect(screen.getByLabelText(/^cliente/i)).toHaveValue('Cliente Base');
        expect(screen.getByLabelText(/^edificio/i)).toHaveValue('Torre Sol');
        expect(screen.getByLabelText(/^inspector/i)).toHaveValue('i2');
        expect(screen.getByLabelText(/n\.º de dpto/i)).toHaveValue('');
        expect(screen.getByLabelText(/[aá]rea total/i)).toHaveValue(null);
        expect(screen.getByLabelText(/^fecha/i)).toHaveValue('');
        fireEvent.click(screen.getByRole('button', { name: /más datos/i }));
        expect(screen.getByLabelText(/notas/i)).toHaveValue('');
        expect(screen.getByLabelText(/tipo de servicio/i)).toHaveValue('Pre-compra');
    });

    it('puede volver al listado', () => {
        show();
        fireEvent.click(screen.getByRole('button', { name: 'Volver a inspecciones' }));
        expect(navigate).toHaveBeenCalledWith('/inspections');
    });
});

describe('dirección y fecha', () => {
    it('lee el distrito como parte propia y acorta lo que devuelve el mapa', () => {
        expect(readAddress('Av. La Molina 120')).toEqual({ address: 'Av. La Molina 120' });
        expect(readAddress('Calle Berlín, 150, La Victoria, Lima, 15033, Perú')).toEqual({ address: 'Calle Berlín, 150', district: 'La Victoria' });
        expect(readAddress('Jr. Uno 5, Surco')).toEqual({ address: 'Jr. Uno 5, Surco', district: 'Santiago de Surco' });
    });

    it('usa el día de Lima aunque en UTC ya sea mañana', () => {
        expect(limaDate(0, new Date('2032-03-02T03:00:00Z'))).toBe('2032-03-01');
        expect(limaDate(1, new Date('2032-12-31T12:00:00Z'))).toBe('2033-01-01');
    });
});

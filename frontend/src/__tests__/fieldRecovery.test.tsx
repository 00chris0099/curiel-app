// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { useInspectionSteps } from '../hooks/useInspectionSteps';
import { bitmapOptions } from '../utils/inspectionPhotoInput';
import { automaticMetricNote, calculateWallMeasurement } from '../utils/wallMeasurements';
import { captureDraftHasChanges } from '../utils/captureDraftChanges';
import { ModuleAreas } from '../pages/execution/ModuleAreas';
import { ModuleObsMetrica } from '../pages/execution/ModuleObsMetrica';
import type { InspectionArea } from '../types';

function Journey() {
    const steps = useInspectionSteps();
    const navigate = useNavigate();
    const location = useLocation();
    return <>
        <output>{location.pathname} {steps.module || 'inicio'} {steps.observations.areaId} {steps.observations.editing ? 'editor' : null}</output>
        <button onClick={() => steps.setModule('observaciones')}>Abrir observaciones</button>
        <button onClick={() => steps.observations.select('sala')}>Seleccionar sala</button>
        <button onClick={steps.observations.openEditor}>Abrir editor</button>
        <button onClick={steps.observations.closeEditor}>Guardar y volver</button>
        <button onClick={() => navigate(-1)}>Atrás del teléfono</button>
    </>;
}

it('Atrás vuelve al ambiente, luego a observaciones, sin salir a inspecciones', () => {
    render(<MemoryRouter initialEntries={['/inspections', '/inspections/qa/execute']} initialIndex={1}><Journey /></MemoryRouter>);
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    click('Abrir observaciones'); click('Seleccionar sala'); click('Abrir editor');
    expect(screen.getByRole('status')).toHaveTextContent('observaciones sala editor');
    click('Atrás del teléfono');
    expect(screen.getByRole('status')).toHaveTextContent('observaciones sala');
    expect(screen.getByRole('status')).not.toHaveTextContent('editor');
    click('Abrir editor'); click('Guardar y volver'); click('Atrás del teléfono');
    expect(screen.getByRole('status')).toHaveTextContent('/inspections/qa/execute observaciones');
    expect(screen.getByRole('status')).not.toHaveTextContent('sala');
});

it('exige que quede espacio para muros y vanos', () => {
    const areas = [{ name: 'Cocina', calculatedAreaM2: 30.25 }, { name: 'Muros y vanos', calculatedAreaM2: 2 }] as InspectionArea[];
    expect(calculateWallMeasurement(20, areas)).toMatchObject({ state: 'excess', difference: -10.25 });
    expect(calculateWallMeasurement(30.25, areas)).toMatchObject({ state: 'excess', difference: 0 });
    expect(calculateWallMeasurement(35.5, areas)).toMatchObject({ state: 'ready', difference: 5.25 });
});

const rooms = [
    { id: 'sala', name: 'SALA', category: 'social', status: 'pendiente', calculatedAreaM2: 30, lengthM: 6, widthM: 5 },
    { id: 'cocina', name: 'COCINA', category: 'cocina', status: 'pendiente', calculatedAreaM2: 13.25, lengthM: 13.25, widthM: 1 },
    { id: 'muros', name: 'MUROS Y VANOS', category: 'estructura/acabados', status: 'pendiente', calculatedAreaM2: 6.75 },
] as InspectionArea[];

it('edita todas las medidas a la vez, bloquea el exceso y nunca ofrece editar muros y vanos', async () => {
    const update = vi.fn().mockResolvedValue(true);
    render(<ModuleAreas accountId="live-wall-inspector" inspectionId="live-wall-visit" areas={rooms}
        totalSquareMeters={50} busyAction={null} canEdit getEntitySyncState={() => 'synced'}
        onCreateDefaultAreas={vi.fn()} onCreateArea={vi.fn()} onUpdateAreas={update} onDeleteArea={vi.fn()} />);
    expect(screen.queryByRole('spinbutton')).toBeNull();
    const edit = screen.getByRole('button', { name: 'Editar medidas' });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2);
    expect(screen.queryByLabelText(/de MUROS Y VANOS/)).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Eliminar area/ })).toBeNull();
    const sala = screen.getByLabelText('Metros cuadrados de SALA');
    const save = screen.getByRole('button', { name: 'Guardar medidas' });
    fireEvent.keyDown(sala, { key: 'Enter' });
    expect(screen.getByLabelText('Metros cuadrados de COCINA')).toHaveFocus();
    fireEvent.change(sala, { target: { value: '40.74' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/superan el área declarada por 3[.,]99 m²/);
    expect(save).toBeDisabled();
    fireEvent.change(sala, { target: { value: '36.75' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/no queda espacio para Muros y vanos/);
    expect(save).toBeDisabled();
    fireEvent.change(sala, { target: { value: '32' } });
    expect(screen.getByRole('status')).toHaveTextContent('Quedan 4.75 m² para Muros y vanos.');
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(Object.keys(update.mock.calls[0][0])).toEqual(['sala']);
    expect(update.mock.calls[0][0].sala).toMatchObject({ m2: '32', initialM2: '30' });
    await waitFor(() => expect(screen.queryByRole('spinbutton')).toBeNull());
});

it('siempre muestra el total y al agregar un área solo pide nombre y medida', async () => {
    const unmeasured = rooms.map(area => ({ ...area, calculatedAreaM2: null }));
    render(<ModuleAreas accountId="total-visible" inspectionId="total-visible" areas={unmeasured}
        totalSquareMeters={50} busyAction={null} canEdit getEntitySyncState={() => 'synced'}
        onCreateDefaultAreas={vi.fn()} onCreateArea={vi.fn()} onUpdateAreas={vi.fn()} onDeleteArea={vi.fn()} />);
    expect(screen.getByText('Total del inmueble').parentElement).toHaveTextContent('50.00 m²');
    expect(screen.getAllByRole('button', { name: /Eliminar area/ })).toHaveLength(2);
    const add = screen.getByRole('button', { name: 'Agregar' });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(screen.getByLabelText('Metros cuadrados')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('Total del inmueble')).toBeInTheDocument();
});

it('la observación métrica es automática según el 12 %, editable y avisa si queda desactualizada', () => {
    const note = (total: number) => automaticMetricNote(calculateWallMeasurement(total, rooms));
    expect(note(49.14)).toMatch(/representan el 11\.99% del área total, por lo que el área se encuentra conforme\.$/);
    expect(note(50)).toMatch(/representan el 13\.50% .* se encuentra no conforme\.$/);
    expect(note(43.25)).toBe('');
    const change = vi.fn();
    const view = (metricNotes: string) => <ModuleObsMetrica areas={rooms} totalSquareMeters={50} automaticNote={note(50)}
        metricNotes={metricNotes} hasUnsavedChanges={false} canEdit onChange={change} onSaveMetric={vi.fn()} />;
    const { rerender } = render(view(''));
    expect(screen.getByRole('textbox')).toHaveValue(note(50));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Texto propio' } });
    expect(change).toHaveBeenCalledWith('Texto propio');
    rerender(view('Los muros y vanos representan el 11.99% del total.'));
    expect(screen.getByRole('alert')).toHaveTextContent('ahora es 13.50%');
    fireEvent.click(screen.getByRole('button', { name: 'Usar texto automático' }));
    expect(change).toHaveBeenLastCalledWith(note(50));
});

it('limita la decodificación de una foto grande y no agranda una pequeña', () => {
    expect(bitmapOptions({ width: 3000, height: 6000 }, 2400, 1600, 'medium')).toEqual({ resizeHeight: 2400, resizeQuality: 'medium' });
    expect(bitmapOptions({ width: 800, height: 600 }, 2400, 1600, 'medium')).toEqual({});
});

it('abrir y cerrar una observación intacta no bloquea el cierre por un falso borrador', () => {
    const draft = { description: 'Texto previo', priority: 'media', observation: { description: 'Texto previo', severity: 'media' } };
    expect(captureDraftHasChanges(draft)).toBe(false);
    expect(captureDraftHasChanges({ ...draft, description: 'Texto nuevo' })).toBe(true);
});

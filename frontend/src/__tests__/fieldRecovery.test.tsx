// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { useInspectionSteps } from '../hooks/useInspectionSteps';
import { bitmapOptions } from '../utils/inspectionPhotoInput';
import { calculateWallMeasurement } from '../utils/wallMeasurements';
import { captureDraftHasChanges } from '../utils/captureDraftChanges';
import { ModuleAreas } from '../pages/execution/ModuleAreas';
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

it('distingue una diferencia negativa de una medida cero válida', () => {
    const areas = [{ name: 'Cocina', calculatedAreaM2: 30.25 }, { name: 'Muros y vanos', calculatedAreaM2: 2 }] as InspectionArea[];
    expect(calculateWallMeasurement(20, areas)).toMatchObject({ state: 'excess', difference: -10.25 });
    expect(calculateWallMeasurement(30.25, areas)).toMatchObject({ state: 'ready', difference: 0 });
    expect(calculateWallMeasurement(35.5, areas)).toMatchObject({ state: 'ready', difference: 5.25 });
});

it('avisa la diferencia mientras se edita el ambiente, antes de guardar', async () => {
    const update = vi.fn();
    render(<ModuleAreas accountId="live-wall-inspector" inspectionId="live-wall-visit"
        areas={[{ id: 'sala', name: 'SALA', category: 'social', status: 'pendiente', calculatedAreaM2: 43.25 }] as InspectionArea[]}
        totalSquareMeters={50} busyAction={null} canEdit getEntitySyncState={() => 'synced'}
        onCreateDefaultAreas={vi.fn()} onCreateArea={vi.fn()} onUpdateArea={update} onDeleteArea={vi.fn()} />);
    const edit = screen.getByRole('button', { name: /^SALA/ });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    const size = screen.getByRole('spinbutton', { name: 'Metros cuadrados' });
    fireEvent.change(size, { target: { value: '53.99' } });
    expect(screen.getByRole('status')).toHaveTextContent(/superan el área declarada por 3[.,]99 m²/);
    fireEvent.change(size, { target: { value: '50' } });
    expect(screen.getByRole('status')).toHaveTextContent(/Cálculo automático: 0[.,]00 m²/);
    expect(update).not.toHaveBeenCalled();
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

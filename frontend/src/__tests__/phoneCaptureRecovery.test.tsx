import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PhoneCaptureResume } from '../components/inspections/PhoneCaptureResume';
import { clearPhoneCapture, confirmPhoneFileReceived, readPhoneCapture, startPhoneCapture } from '../utils/phoneCaptureRecovery';

afterEach(() => {
    cleanup();
    localStorage.clear();
    history.replaceState(null, '', '/');
    vi.restoreAllMocks();
});

it('ofrece volver al mismo ambiente y editor al reiniciar la app, solo en la cuenta correcta', () => {
    const path = '/inspections/test-visit/execute?modulo=observaciones&ambiente=area-1&editor=1';
    history.replaceState(null, '', `${path}&token=discarded`);
    const attempt = startPhoneCapture('cuenta-a', 'observacion')!;
    history.replaceState(null, '', '/dashboard');

    const view = render(<MemoryRouter><PhoneCaptureResume accountId="cuenta-a" /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Volver a la captura' })).toHaveAttribute('href', path);
    expect(localStorage.getItem('curiel-phone-capture:cuenta-a')).not.toContain('discarded');
    view.rerender(<MemoryRouter><PhoneCaptureResume accountId="cuenta-b" /></MemoryRouter>);
    expect(screen.queryByRole('link', { name: 'Volver a la captura' })).not.toBeInTheDocument();
    view.rerender(<MemoryRouter><PhoneCaptureResume accountId="cuenta-a" /></MemoryRouter>);
    act(() => clearPhoneCapture('cuenta-a', attempt.id));
    expect(screen.queryByRole('link', { name: 'Volver a la captura' })).not.toBeInTheDocument();
});

it('una captura antigua no marca ni borra una nueva y la ruta caduca', () => {
    const time = vi.spyOn(Date, 'now').mockReturnValue(1796200000000);
    history.replaceState(null, '', '/inspections/test-visit/execute?modulo=edificio');
    const first = startPhoneCapture('cuenta-a', 'edificio')!;
    history.replaceState(null, '', '/inspections/test-visit/execute?modulo=plano');
    const current = startPhoneCapture('cuenta-a', 'plano')!;
    expect(first.id).not.toBe(current.id);
    confirmPhoneFileReceived('cuenta-a', first.id);
    clearPhoneCapture('cuenta-a', first.id);
    expect(readPhoneCapture('cuenta-a')).toMatchObject({ id: current.id, stage: 'opened' });
    time.mockReturnValue(1796200000000 + 60 * 60 * 1000);
    expect(readPhoneCapture('cuenta-a')).toBeUndefined();
});

it('vuelve directamente a la sección de fotos cuando la captura fue desde la ficha de un área', () => {
    history.replaceState(null, '', '/inspections/test-visit/execute/areas/local-sala');
    startPhoneCapture('cuenta-a', 'fotos-area');
    expect(readPhoneCapture('cuenta-a')?.path).toBe('/inspections/test-visit/execute/areas/local-sala#fotos-del-area');
});

it('ignora un destino externo o fuera de la ejecución aunque esté en el almacenamiento', () => {
    const base = { id: 'intento', scope: 'scope', startedAt: Date.now(), stage: 'opened' };
    for (const path of ['//example.com/inspections/id/execute', '/inspections/id/report', '/login']) {
        localStorage.setItem('curiel-phone-capture:cuenta-a', JSON.stringify({ ...base, path }));
        expect(readPhoneCapture('cuenta-a')).toBeUndefined();
    }
});

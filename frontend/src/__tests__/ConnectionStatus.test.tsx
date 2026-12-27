import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ConnectionStatus from '../components/ConnectionStatus';
import { confirmServerReachable } from '../services/connectivity';

vi.mock('../api/runtimeUrl', () => ({ publicApiUrl: () => 'https://api.example.test/v1' }));

const health = (healthy: boolean) => new Response(
    JSON.stringify({ success: healthy, status: healthy ? 'operational' : 'degraded' }), { status: healthy ? 200 : 503 });

it('pasa a sin conexión y vuelve sola, sin confundir una respuesta lenta con una caída', async () => {
    let connected = true;
    let healthy = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected);
    const check = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => health(healthy));
    // A leftover from the old manual switch must not keep the app offline.
    localStorage.setItem('curiel-manual-online-enabled', 'false');
    const view = render(<ConnectionStatus pendingCount={2} />);
    const status = () => screen.getByRole('status');
    try {
        await waitFor(() => expect(status()).toHaveTextContent('Guardando 2…'));
        expect(check).toHaveBeenCalledWith('https://api.example.test/v1/health', expect.objectContaining({ credentials: 'omit', cache: 'no-store' }));
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();

        check.mockClear();
        healthy = false;
        fireEvent(window, new Event('focus'));
        await waitFor(() => expect(check).toHaveBeenCalledOnce());
        expect(status()).toHaveTextContent('Guardando 2…');
        await waitFor(() => expect(status()).toHaveTextContent('Sin conexión · 2 en el celular'), { timeout: 4000 });

        confirmServerReachable();
        await waitFor(() => expect(status()).toHaveTextContent('Guardando 2…'));

        connected = false;
        fireEvent(window, new Event('offline'));
        expect(status()).toHaveTextContent('Sin conexión');
        connected = true;
        healthy = true;
        fireEvent(window, new Event('online'));
        await waitFor(() => expect(status()).toHaveTextContent('Guardando 2…'));
    } finally {
        view.unmount();
        localStorage.clear();
        vi.restoreAllMocks();
    }
});

it('solo pide intervenir cuando un cambio no se puede enviar solo', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => health(true));
    const retry = vi.fn();
    const view = render(<ConnectionStatus pendingCount={0} onRetry={retry} />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Todo guardado'));
    view.rerender(<ConnectionStatus pendingCount={3} cloudCount={3} onRetry={retry} />);
    expect(screen.getByRole('status')).toHaveTextContent('3 fotos en el celular');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    view.rerender(<ConnectionStatus pendingCount={3} attentionCount={1} onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(retry).toHaveBeenCalledOnce();
    view.unmount();
    vi.restoreAllMocks();
});

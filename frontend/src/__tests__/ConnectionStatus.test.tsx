import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ConnectionStatus from '../components/ConnectionStatus';

vi.mock('../api/runtimeUrl', () => ({ publicApiUrl: () => 'https://api.example.test/v1' }));

it('verifica la API, baja la palanca aunque el Wi-Fi siga activo y conserva el modo manual', async () => {
    let connected = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected);
    let healthy = true;
    const check = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(
        JSON.stringify({ success: healthy, status: healthy ? 'operational' : 'degraded' }), { status: healthy ? 200 : 503 }));
    localStorage.removeItem('curiel-manual-online-enabled');
    const view = render(<ConnectionStatus />);
    try {
        const toggle = screen.getByRole('switch');
        await waitFor(() => expect(toggle).toBeChecked());
        expect(check).toHaveBeenCalledWith('https://api.example.test/v1/health', expect.objectContaining({ credentials: 'omit', cache: 'no-store' }));
        healthy = false;
        fireEvent(window, new Event('focus'));
        await waitFor(() => expect(toggle).toBeDisabled());
        expect(connected).toBe(true);
        expect(toggle).not.toBeChecked();
        connected = false;
        fireEvent(window, new Event('offline'));
        expect(toggle).not.toBeChecked();
        expect(toggle).toBeDisabled();
        connected = true;
        healthy = true;
        fireEvent(window, new Event('online'));
        expect(toggle).toBeDisabled();
        await waitFor(() => expect(toggle).toBeChecked());
        fireEvent.click(toggle);
        connected = false;
        fireEvent(window, new Event('offline'));
        connected = true;
        fireEvent(window, new Event('online'));
        await waitFor(() => expect(toggle).toBeEnabled());
        expect(toggle).not.toBeChecked();
        fireEvent.click(toggle);
    } finally {
        view.unmount();
        localStorage.removeItem('curiel-manual-online-enabled');
        vi.restoreAllMocks();
    }
});

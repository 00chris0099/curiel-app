import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ConnectionStatus from '../components/ConnectionStatus';

it('apaga y bloquea la palanca sin red y respeta la elección manual al reconectar', () => {
    let connected = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected);
    localStorage.removeItem('curiel-manual-online-enabled');
    const view = render(<ConnectionStatus />);
    try {
        const toggle = screen.getByRole('switch');
        expect(toggle).toBeChecked();
        connected = false;
        fireEvent(window, new Event('offline'));
        expect(toggle).not.toBeChecked();
        expect(toggle).toBeDisabled();
        connected = true;
        fireEvent(window, new Event('online'));
        expect(toggle).toBeEnabled();
        expect(toggle).toBeChecked();
        fireEvent.click(toggle);
        connected = false;
        fireEvent(window, new Event('offline'));
        connected = true;
        fireEvent(window, new Event('online'));
        expect(toggle).not.toBeChecked();
    } finally {
        view.unmount();
        localStorage.removeItem('curiel-manual-online-enabled');
        vi.restoreAllMocks();
    }
});

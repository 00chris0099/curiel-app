import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { NotificationDropdown } from '../components/NotificationDropdown';

vi.mock('../services/notification.service', () => ({
    default: new Proxy({}, { get: () => vi.fn().mockResolvedValue({ data: [] }) }),
}));

it('abre el panel fuera de la barra, cuyo desenfoque lo sacaba de la pantalla en celular', async () => {
    const { container } = render(<MemoryRouter><NotificationDropdown /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Notificaciones' }));
    const panels = await screen.findAllByRole('dialog', { name: 'Panel de notificaciones' });
    for (const panel of panels) {
        expect(container).not.toContainElement(panel);
        expect(panel.parentElement).toBe(document.body);
    }
    fireEvent.click(screen.getAllByRole('button', { name: 'Cerrar notificaciones' })[0]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

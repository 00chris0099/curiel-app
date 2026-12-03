import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useInspectionPhotoPicker } from '../hooks/useInspectionPhotoPicker';

function Picker({ onPhoto, canPick = true }: { onPhoto: (file: File) => Promise<boolean>; canPick?: boolean }) {
    const picker = useInspectionPhotoPicker({ scope: 'test-visit', canPick, onPhoto });
    return <>
        <input {...picker.cameraInput} aria-label="Selector de cámara del teléfono" />
        <input {...picker.galleryInput} aria-label="Selector de galería" />
        <button onClick={picker.openCamera} disabled={picker.disabled}>Cámara</button>
        <button onClick={picker.openGallery} disabled={picker.disabled}>Galería</button>
        {picker.notice && <p role="status">{picker.notice}</p>}
    </>;
}

const cameraInput = () => screen.getByLabelText('Selector de cámara del teléfono');
const openCamera = () => fireEvent.click(screen.getByRole('button', { name: 'Cámara' }));

afterEach(() => {
    cleanup();
    sessionStorage.clear();
    vi.restoreAllMocks();
});

it('abre el selector nativo en el mismo toque y Galería no solicita cámara', () => {
    render(<Picker onPhoto={vi.fn()} />);
    const camera = cameraInput();
    const gallery = screen.getByLabelText('Selector de galería');
    const cameraClick = vi.spyOn(camera, 'click');
    const galleryClick = vi.spyOn(gallery, 'click');
    expect(camera).toHaveAttribute('capture', 'environment');
    expect(gallery).not.toHaveAttribute('capture');
    openCamera();
    expect(cameraClick).toHaveBeenCalledOnce();
    expect(galleryClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Galería' }));
    expect(galleryClick).toHaveBeenCalledOnce();
});

it('no abre la cámara mientras el borrador todavía no está confirmado', () => {
    render(<Picker canPick={false} onPhoto={vi.fn()} />);
    const click = vi.spyOn(cameraInput(), 'click');
    openCamera();
    expect(click).not.toHaveBeenCalled();
});

it('avisa si se reabrió la pantalla sin confirmación y no crea una foto falsa al cancelar', () => {
    const onPhoto = vi.fn();
    const first = render(<Picker onPhoto={onPhoto} />);
    openCamera();
    first.unmount();

    const reopened = render(<Picker onPhoto={onPhoto} />);
    expect(screen.getByRole('status')).toHaveTextContent('La última toma no se confirmó');
    openCamera();
    fireEvent(cameraInput(), new Event('cancel', { bubbles: true }));
    reopened.unmount();

    render(<Picker onPhoto={onPhoto} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(onPhoto).not.toHaveBeenCalled();
});

it('entrega el archivo original una sola vez durante la escritura y permite la siguiente captura', async () => {
    let complete!: (saved: boolean) => void;
    const onPhoto = vi.fn<(file: File) => Promise<boolean>>()
        .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
        .mockResolvedValue(true);
    const view = render(<Picker onPhoto={onPhoto} />);
    const file = new File(['foto'], 'captura.jpg', { type: 'image/jpeg' });
    openCamera();
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    expect(onPhoto).toHaveBeenCalledExactlyOnceWith(file);
    expect(screen.getByRole('button', { name: 'Cámara' })).toBeDisabled();
    await act(() => complete(true));
    expect(screen.getByRole('button', { name: 'Cámara' })).toBeEnabled();
    view.unmount();

    render(<Picker onPhoto={onPhoto} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    openCamera();
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cámara' })).toBeEnabled());
    expect(onPhoto).toHaveBeenCalledTimes(2);
});

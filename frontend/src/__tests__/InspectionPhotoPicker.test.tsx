import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PhoneCameraControl } from '../components/inspections/PhoneCameraControl';
import { useInspectionPhotoPicker } from '../hooks/useInspectionPhotoPicker';
import { readPhoneCapture } from '../utils/phoneCaptureRecovery';

function Picker({ onPhoto, canPick = true }: { onPhoto: (file: File, source: 'camera' | 'gallery') => Promise<boolean>; canPick?: boolean }) {
    const picker = useInspectionPhotoPicker({ accountId: 'qa-account', scope: 'test-visit', canPick, onPhoto });
    return <>
        <PhoneCameraControl picker={picker} className="camera">Cámara del teléfono</PhoneCameraControl>
        <input {...picker.galleryInput} aria-label="Selector de galería" />
        <button onClick={picker.openGallery} disabled={picker.disabled}>Galería</button>
        {picker.notice && <p role="status">{picker.notice}</p>}
    </>;
}

const copy = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../services/phoneCopy.service', () => ({ keepPhoneCopy: copy }));

const cameraInput = () => screen.getByLabelText<HTMLInputElement>('Cámara del teléfono');
const openCamera = () => fireEvent.click(cameraInput());
const editorPath = '/inspections/123/execute?modulo=observaciones&ambiente=sala&editor=1';

beforeEach(() => window.history.replaceState(null, '', editorPath));

afterEach(() => {
    cleanup();
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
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
    expect(cameraClick).not.toHaveBeenCalled();
    expect(readPhoneCapture('qa-account')?.stage).toBe('opened');
    expect(galleryClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Galería' }));
    expect(galleryClick).toHaveBeenCalledOnce();
});

it('no abre la cámara mientras el borrador todavía no está confirmado', () => {
    render(<Picker canPick={false} onPhoto={vi.fn()} />);
    expect(cameraInput()).toBeDisabled();
    openCamera();
    expect(readPhoneCapture('qa-account')).toBeUndefined();
});

it('avisa si se reabrió la pantalla sin confirmación y no crea una foto falsa al cancelar', () => {
    const onPhoto = vi.fn();
    const first = render(<Picker onPhoto={onPhoto} />);
    openCamera();
    expect(readPhoneCapture('qa-account')).toMatchObject({ path: editorPath, stage: 'opened' });
    first.unmount();
    sessionStorage.clear(); // El sistema puede cerrar la pestaña sin entregar ningún archivo.

    const reopened = render(<Picker onPhoto={onPhoto} />);
    expect(screen.getByRole('status')).toHaveTextContent('La última toma no se confirmó');
    openCamera();
    fireEvent(cameraInput(), new Event('cancel', { bubbles: true }));
    reopened.unmount();

    render(<Picker onPhoto={onPhoto} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(onPhoto).not.toHaveBeenCalled();
    expect(readPhoneCapture('qa-account')).toBeUndefined();
});

it('entrega el archivo original una sola vez durante la escritura y permite la siguiente captura', async () => {
    let complete!: (saved: boolean) => void;
    const onPhoto = vi.fn<(file: File, source: 'camera' | 'gallery') => Promise<boolean>>()
        .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
        .mockResolvedValue(true);
    const view = render(<Picker onPhoto={onPhoto} />);
    const file = new File(['foto'], 'captura.jpg', { type: 'image/jpeg' });
    openCamera();
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    expect(onPhoto).toHaveBeenCalledExactlyOnceWith(file, 'camera');
    expect(cameraInput().getAttribute('capture')).toBe('environment');
    expect(cameraInput().files?.[0]).toBe(file);
    expect(readPhoneCapture('qa-account')?.stage).toBe('received');
    expect(cameraInput()).toBeDisabled();
    await act(() => complete(true));
    expect(readPhoneCapture('qa-account')).toBeUndefined();
    expect(cameraInput()).toBeEnabled();
    view.unmount();

    render(<Picker onPhoto={onPhoto} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    openCamera();
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    await waitFor(() => expect(cameraInput()).toBeEnabled());
    expect(onPhoto).toHaveBeenCalledTimes(2);
});

it('copia la foto en el celular antes de guardarla en la app, aunque ese guardado falle; Galería no se duplica', async () => {
    const onPhoto = vi.fn(async () => { expect(copy).toHaveBeenCalled(); throw new Error('sin espacio'); });
    render(<Picker onPhoto={onPhoto} />);
    copy.mockClear();
    const file = new File(['foto'], 'captura.jpg');
    openCamera();
    fireEvent.change(cameraInput(), { target: { files: [file] } });
    await waitFor(() => expect(cameraInput()).toBeEnabled());
    expect(copy).toHaveBeenCalledExactlyOnceWith('qa-account', file);
    fireEvent.change(screen.getByLabelText('Selector de galería'), { target: { files: [file] } });
    await waitFor(() => expect(onPhoto).toHaveBeenCalledTimes(2));
    expect(copy).toHaveBeenCalledOnce();
});

it('distingue una foto recibida pero no confirmada de una cámara sin retorno', async () => {
    const onPhoto = vi.fn(async () => false);
    const first = render(<Picker onPhoto={onPhoto} />);
    openCamera();
    fireEvent.change(cameraInput(), { target: { files: [new File(['foto'], 'captura.jpg')] } });
    await waitFor(() => expect(cameraInput()).toBeEnabled());
    first.unmount();
    sessionStorage.clear();
    render(<Picker onPhoto={onPhoto} />);
    expect(screen.getByRole('status')).toHaveTextContent('CURIEL recibió la foto, pero no confirmó');
    expect(readPhoneCapture('otra-cuenta')).toBeUndefined();
});

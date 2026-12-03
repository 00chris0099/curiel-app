import type { ReactNode } from 'react';
import type { useInspectionPhotoPicker } from '../../hooks/useInspectionPhotoPicker';

type Props = {
    picker: Pick<ReturnType<typeof useInspectionPhotoPicker>, 'cameraInput' | 'disabled'>;
    className: string;
    children: ReactNode;
};

export function PhoneCameraControl({ picker, children, className }: Props) {
    // Use a real tappable file input, not a hidden input opened by a simulated click.
    return <label className={`${className} relative focus-within:ring-2 focus-within:ring-blue-500 ${picker.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
        {children}
        <input {...picker.cameraInput} disabled={picker.disabled} aria-label="Cámara del teléfono"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
    </label>;
}

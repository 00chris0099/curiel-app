import { useRef, useState, type ChangeEvent } from 'react';
import { photoGalleryAccept } from '../utils/inspectionPhotoInput';

const interruptedMessage = 'La última toma no se confirmó. Revisa el borrador; si la foto no aparece, vuelve a tomarla o búscala en Galería.';

function wasInterrupted(key: string) {
    try {
        const time = Number(sessionStorage.getItem(key));
        return time > 0 && Date.now() - time < 60 * 60 * 1000;
    } catch { return false; }
}

export function useInspectionPhotoPicker({ scope, canPick, onPhoto, replacePrompt }: {
    scope: string;
    canPick: boolean;
    onPhoto: (file: File) => Promise<boolean>;
    replacePrompt?: string;
}) {
    const key = `inspection-native-capture:${scope}`;
    const camera = useRef<HTMLInputElement>(null);
    const gallery = useRef<HTMLInputElement>(null);
    const writing = useRef(false);
    const [receiving, setReceiving] = useState(false);
    const [notice, setNotice] = useState(() => wasInterrupted(key) ? { key, message: interruptedMessage } : null);

    const clearAttempt = () => {
        try { sessionStorage.removeItem(key); } catch { /* Recovery hints are optional. */ }
        setNotice(null);
    };

    const open = (native: boolean) => {
        const input = native ? camera.current : gallery.current;
        if (!input || !canPick || writing.current) return;
        if (replacePrompt && !window.confirm(replacePrompt)) return;
        clearAttempt();
        if (native) {
            try { sessionStorage.setItem(key, String(Date.now())); } catch { /* Keep capture available. */ }
        }
        input.value = '';
        // No await here: the browser needs the original tap to open the system camera.
        input.click();
    };

    const pick = async (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = '';
        if (writing.current) return;
        if (!file) {
            clearAttempt();
            return;
        }
        writing.current = true;
        setReceiving(true);
        try {
            if (await onPhoto(file)) clearAttempt();
        } catch {
            setNotice({ key, message: 'No se pudo confirmar esta foto. Revisa el borrador antes de volver a tomarla.' });
        } finally {
            writing.current = false;
            setReceiving(false);
        }
    };

    return {
        cameraInput: { ref: camera, type: 'file', accept: 'image/*', capture: 'environment' as const, onChange: pick, onCancelCapture: clearAttempt },
        galleryInput: { ref: gallery, type: 'file', accept: photoGalleryAccept, onChange: pick },
        openCamera: () => open(true),
        openGallery: () => open(false),
        receiving,
        disabled: !canPick || receiving,
        notice: notice?.key === key ? notice.message : undefined,
    };
}

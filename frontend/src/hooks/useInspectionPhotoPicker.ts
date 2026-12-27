import { useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import { keepPhoneCopy } from '../services/phoneCopy.service';
import { photoGalleryAccept } from '../utils/inspectionPhotoInput';
import { markPhoneCopy } from '../utils/photoArchive';
import { clearPhoneCapture, confirmPhoneFileReceived, readPhoneCapture, startPhoneCapture } from '../utils/phoneCaptureRecovery';

const interruptedMessage = 'La última toma no se confirmó: la cámara no devolvió el archivo a CURIEL. Si quedó en el teléfono, adjúntala desde Galería.';
const receivedMessage = 'CURIEL recibió la foto, pero no confirmó el guardado local. Revisa el borrador antes de volver a tomarla.';

function wasInterrupted(key: string) {
    try {
        const time = Number(sessionStorage.getItem(key));
        return time > 0 && Date.now() - time < 60 * 60 * 1000;
    } catch { return false; }
}

export function useInspectionPhotoPicker({ accountId, scope, canPick, onPhoto, replacePrompt }: {
    accountId: string;
    scope: string;
    canPick: boolean;
    onPhoto: (file: File, source: 'camera' | 'gallery') => Promise<boolean>;
    replacePrompt?: string;
}) {
    const key = `inspection-native-capture:${scope}`;
    const camera = useRef<HTMLInputElement>(null);
    const gallery = useRef<HTMLInputElement>(null);
    const writing = useRef(false);
    const activeAttempt = useRef<{ key: string; id: string }>(null);
    const [receiving, setReceiving] = useState(false);
    const [recovered] = useState(() => readPhoneCapture(accountId));
    const recovery = recovered?.scope === scope ? recovered : undefined;
    const [notice, setNotice] = useState(() => recovery || wasInterrupted(key)
        ? { key, message: recovery?.stage === 'received' ? receivedMessage : interruptedMessage } : null);

    const attemptId = () => activeAttempt.current?.key === key ? activeAttempt.current.id : recovery?.id;
    const clearAttempt = (id?: string) => {
        try { sessionStorage.removeItem(key); } catch { /* Recovery hints are optional. */ }
        if (id) clearPhoneCapture(accountId, id);
        if (activeAttempt.current?.id === id) activeAttempt.current = null;
        setNotice(null);
    };
    const noFileReturned = (id?: string) => {
        clearAttempt(id);
        setNotice({ key, message: 'No se recibió una foto de la cámara. El borrador no cambió.' });
    };

    const allowedToPick = () => canPick && !writing.current && (!replacePrompt || window.confirm(replacePrompt));

    const prepareCamera = (event: MouseEvent<HTMLInputElement>) => {
        if (!allowedToPick()) {
            event.preventDefault();
            return;
        }
        setNotice(null);
        const attempt = startPhoneCapture(accountId, scope);
        if (attempt) activeAttempt.current = { key, id: attempt.id };
        try { sessionStorage.setItem(key, String(Date.now())); } catch { /* Keep capture available. */ }
        // The actual input receives the tap. Let the browser perform its native default action.
        event.currentTarget.value = '';
    };

    const openGallery = () => {
        const input = gallery.current;
        if (!input || !allowedToPick()) return;
        input.value = '';
        try { input.click(); } catch {
            setNotice({ key, message: 'No se pudo abrir Galería.' });
        }
    };

    const pick = async (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        const native = input === camera.current;
        const id = attemptId();
        if (writing.current) return;
        if (!file) {
            if (native) noFileReturned(id);
            return;
        }
        if (native && id) confirmPhoneFileReceived(accountId, id);
        writing.current = true;
        setReceiving(true);
        // First of all, outside the app: it must survive even if saving inside the app fails.
        // A copy that fails is offered again on the inspection screen.
        if (native) void keepPhoneCopy(accountId, file).catch(() => undefined);
        try {
            // Keep the system picker selection until IndexedDB confirms the original.
            if (await onPhoto(file, native ? 'camera' : 'gallery')) {
                input.value = '';
                clearAttempt(id);
                // It is already in the phone's gallery: no second copy, and no reminder about it.
                if (!native) void markPhoneCopy(accountId, file).catch(() => undefined);
            } else {
                setNotice({ key, message: 'La foto no se guardó en este teléfono. Revisa el borrador o adjúntala desde Galería.' });
            }
        } catch {
            setNotice({ key, message: 'No se pudo confirmar esta foto. Revisa el borrador antes de volver a tomarla.' });
        } finally {
            writing.current = false;
            setReceiving(false);
        }
    };

    return {
        cameraInput: { ref: camera, type: 'file', accept: 'image/*', capture: 'environment' as const, onClick: prepareCamera, onChange: pick,
            onCancelCapture: () => { if (!writing.current) noFileReturned(attemptId()); } },
        galleryInput: { ref: gallery, type: 'file', accept: photoGalleryAccept, onChange: pick },
        openGallery,
        receiving,
        disabled: !canPick || receiving,
        notice: notice?.key === key ? notice.message : undefined,
    };
}

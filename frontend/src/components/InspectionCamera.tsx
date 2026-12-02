import { useEffect, useRef, useState } from 'react';
import { Camera, Check, X } from 'lucide-react';
import { captureVideoPhoto } from '../utils/inspectionPhotoInput';
import { downloadPhotoCopy } from '../utils/unsavedPhotos';

type Props = {
    onPhoto: (file: File) => Promise<boolean>;
    onClose: () => void;
    onFallback: () => void;
};

const stopStream = (stream?: MediaStream | null) => stream?.getTracks().forEach(track => track.stop());
const cameraUnavailable = 'No se pudo abrir la cámara dentro de CURIEL. Revisa el permiso o usa la cámara del teléfono.';

export function InspectionCamera({ onPhoto, onClose, onFallback }: Props) {
    const video = useRef<HTMLVideoElement>(null);
    const stream = useRef<MediaStream | null>(null);
    const currentFile = useRef<File | null>(null);
    const busy = useRef(false);
    const mounted = useRef(false);
    const [attempt, setAttempt] = useState(0);
    const [ready, setReady] = useState(false);
    const [saving, setSaving] = useState(false);
    const [retained, setRetained] = useState<File | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        const element = video.current;
        const release = () => {
            stopStream(stream.current);
            stream.current = null;
            if (element) element.srcObject = null;
        };
        mounted.current = true;
        const onHidden = () => {
            if (document.visibilityState !== 'hidden' || !stream.current) return;
            release();
            setReady(false);
            if (!busy.current) setError('La cámara se pausó al salir de la pantalla. Puedes volver a abrirla.');
        };
        document.addEventListener('visibilitychange', onHidden);
        // Avoid two permission requests when development StrictMode restarts the effect.
        void Promise.resolve().then(async () => {
            if (!active || !element) return;
            if (!navigator.mediaDevices?.getUserMedia) throw new Error(cameraUnavailable);
            const opened = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600, max: 1920 }, height: { ideal: 1200, max: 1920 } },
            });
            if (!active || document.visibilityState === 'hidden') {
                stopStream(opened);
                if (active) setError('Vuelve a abrir la cámara cuando estés en esta pantalla.');
                return;
            }
            stream.current = opened;
            element.srcObject = opened;
            opened.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
                if (!active || stream.current !== opened) return;
                release();
                setReady(false);
                if (!busy.current) setError(cameraUnavailable);
            }, { once: true }));
            await element.play();
        }).catch(() => {
            if (!active) return;
            release();
            setReady(false);
            setError(cameraUnavailable);
        });
        return () => {
            active = false;
            mounted.current = false;
            document.removeEventListener('visibilitychange', onHidden);
            release();
        };
    }, [attempt]);

    const confirmPhoto = async () => {
        if (busy.current || (!currentFile.current && (!video.current || !ready))) return;
        busy.current = true;
        setSaving(true);
        setError('');
        try {
            const file = currentFile.current ?? await captureVideoPhoto(video.current!);
            if (!mounted.current) return;
            currentFile.current = file;
            setRetained(file);
            stopStream(stream.current);
            stream.current = null;
            if (video.current) video.current.srcObject = null;
            setReady(false);
            if (await onPhoto(file)) {
                if (mounted.current) onClose();
            } else if (mounted.current) {
                setError('La foto todavía no se pudo guardar. Reintenta o conserva una copia antes de salir.');
            }
        } catch {
            if (mounted.current) setError(currentFile.current
                ? 'No se pudo guardar la foto. Reintenta o conserva una copia.'
                : 'No se pudo capturar la imagen. Intenta de nuevo o usa la cámara del teléfono.');
        } finally {
            busy.current = false;
            if (mounted.current) setSaving(false);
        }
    };

    const close = () => {
        if (busy.current) return;
        if (currentFile.current && !window.confirm('¿Salir sin confirmar el guardado de esta foto?')) return;
        onClose();
    };

    return (
        <section aria-label="Cámara de inspección" className="space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-3 text-white"
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
            <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><Camera aria-hidden="true" size={18} /> Cámara de inspección</h3>
                <button type="button" aria-label="Cerrar cámara" onClick={close} disabled={saving} className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-slate-800 disabled:opacity-50"><X aria-hidden="true" size={20} /></button>
            </div>
            <video ref={video} autoPlay muted playsInline onPlaying={() => { if (stream.current) setReady(true); }}
                className={`max-h-72 w-full rounded-lg bg-black object-contain ${retained ? 'hidden' : ''}`} />
            <p role={error ? 'alert' : 'status'} className={`text-sm ${error ? 'text-amber-200' : 'text-slate-200'}`}>
                {error || (saving ? 'Guardando la captura en este teléfono…' : ready ? 'Encuadra la evidencia y confirma la foto.' : 'Abriendo cámara…')}
            </p>
            <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void confirmPhoto()} disabled={saving || (!ready && !retained)}
                    className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0960da] px-3 text-sm font-semibold hover:bg-blue-700 disabled:opacity-50">
                    <Check aria-hidden="true" size={18} /> {retained ? 'Reintentar guardado' : 'Confirmar foto'}
                </button>
                {retained ? <button type="button" onClick={() => downloadPhotoCopy(retained, retained.name)} className="min-h-11 rounded-lg border border-slate-500 px-3 text-sm">Guardar una copia</button>
                    : <button type="button" disabled={saving} className="min-h-11 rounded-lg border border-slate-500 px-3 text-sm disabled:opacity-50"
                        onClick={() => { stopStream(stream.current); stream.current = null; onFallback(); }}>Usar cámara del teléfono</button>}
                {error && !retained && !ready && <button type="button" className="min-h-11 px-2 text-sm underline"
                    onClick={() => { setError(''); setAttempt(value => value + 1); }}>Volver a abrir cámara</button>}
            </div>
        </section>
    );
}

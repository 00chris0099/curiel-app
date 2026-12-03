import { useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { readPhoneCapture, subscribePhoneCapture } from '../../utils/phoneCaptureRecovery';

export function PhoneCaptureResume({ accountId }: { accountId: string }) {
    const path = useSyncExternalStore(subscribePhoneCapture, () => readPhoneCapture(accountId)?.path || '', () => '');
    if (!path) return null;

    return <aside className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30" aria-label="Captura de cámara pendiente">
        <div>
            <p className="font-semibold">Quedó una captura por confirmar</p>
            <p className="text-sm">Vuelve a la misma pantalla para revisar el borrador. No se abrirá la cámara sola.</p>
        </div>
        <Link className="btn btn-secondary min-h-11" to={path}>Volver a la captura</Link>
    </aside>;
}

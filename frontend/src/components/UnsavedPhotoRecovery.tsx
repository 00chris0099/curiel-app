import { useEffect, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { useAuthStore } from '../store/authStore'
import { discardUnsavedPhoto, downloadPhotoCopy, getUnsavedPhotos, subscribeUnsavedPhotos } from '../utils/unsavedPhotos'

export function ProtectUnsavedPhotos() {
    useEffect(() => {
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault()
            event.returnValue = ''
        }
        const sync = () => {
            if (getUnsavedPhotos().length) window.addEventListener('beforeunload', warn)
            else window.removeEventListener('beforeunload', warn)
        }
        const unsubscribe = subscribeUnsavedPhotos(sync)
        sync()
        return () => { unsubscribe(); window.removeEventListener('beforeunload', warn) }
    }, [])
    return null
}

export function UnsavedPhotoRecovery() {
    const accountId = useAuthStore(state => state.user?.id)
    const entries = useSyncExternalStore(subscribeUnsavedPhotos, getUnsavedPhotos)
        .filter(entry => entry.accountId === accountId && !entry.busy)
    if (!entries.length) return null
    return (
        <section id="fotos-por-recuperar" aria-label="Fotos sin guardar" className="card mb-3 scroll-mt-24 space-y-3 border border-amber-300 text-sm dark:border-amber-700">
            <p role="alert">Estas fotos todavía están solo en esta pestaña. Antes de cerrarla, reintenta guardarlas o guarda una copia.</p>
            {entries.map(entry => (
                <div key={entry.id} className="space-y-2">
                    <p className="break-words font-semibold">{entry.file.name}</p>
                    <p>{entry.error}</p>
                    <div className="flex flex-wrap gap-2">
                        {!entry.unsupported &&
                            <button type="button" className="btn btn-secondary min-h-11" onClick={() => void entry.retry()}>Reintentar guardar foto</button>}
                        <button type="button" className="btn btn-secondary min-h-11" onClick={() => downloadPhotoCopy(entry.file, entry.file.name)}>Guardar una copia</button>
                        <button type="button" className="btn btn-secondary min-h-11" onClick={() => {
                            if (window.confirm('¿Descartar esta captura sin guardar? Si no conservaste una copia, puede perderse.')) discardUnsavedPhoto(entry.id)
                        }}>Descartar captura</button>
                        <Link className="btn btn-secondary min-h-11" to={`/inspections/${entry.inspectionId}/execute`}>Abrir inspección</Link>
                    </div>
                </div>
            ))}
        </section>
    )
}

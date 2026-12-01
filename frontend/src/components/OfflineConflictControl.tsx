import { useState } from 'react'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from '../api/axios'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import syncService, { needsOfflineReview, type OfflineConflictReview } from '../services/sync.service'
import type { OfflineSyncItem } from '../utils/offlineDb'

const labels: Record<string, string> = {
    name: 'Nombre', category: 'Categoría', lengthM: 'Largo', widthM: 'Ancho', ceilingHeightM: 'Altura',
    status: 'Estado', notes: 'Notas', title: 'Título', description: 'Descripción', severity: 'Severidad',
    type: 'Tipo', recommendation: 'Recomendación', metricValue: 'Medida', metricUnit: 'Unidad',
    caption: 'Pie de foto', isMain: 'Foto principal', areaId: 'Ambiente', sortOrder: 'Orden',
    generalConclusion: 'Conclusión', finalRecommendations: 'Recomendaciones finales',
    metricNotes: 'Nota métrica', reportStatus: 'Estado del informe',
}
const valueLabel = (value: OfflineConflictReview['fields'][number]['server']) =>
    value === null || value === '' ? 'Sin valor' : typeof value === 'boolean' ? value ? 'Sí' : 'No' : String(value)

export default function OfflineConflictControl({ accountId, item }: { accountId: string; item: OfflineSyncItem }) {
    const { effectiveOnline } = useOnlineStatus()
    const [review, setReview] = useState<OfflineConflictReview | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    if (!needsOfflineReview(item) || (item.action !== 'update' && item.action !== 'delete' && item.entityType !== 'summary')) return null
    const deleting = item.action === 'delete'
    const inspect = async () => {
        setBusy(true)
        setError('')
        try {
            setReview(await syncService.getConflictReview(accountId, item))
        } catch (err) {
            setError(getApiErrorMessage(err, 'No se pudo consultar la versión del servidor. Tu cambio se conserva.'))
        } finally { setBusy(false) }
    }
    const apply = async () => {
        if (!review) return
        setBusy(true)
        setError('')
        try {
            await syncService.confirmConflictReview(accountId, review)
            setReview(null)
            toast.success('Cambio conservado. Pendiente de confirmación del servidor.')
        } catch (err) {
            setError(getApiErrorMessage(err, 'No se pudo enviar. El cambio sigue guardado.'))
        } finally { setBusy(false) }
    }
    return (
        <div className="min-w-0 space-y-2">
            {!review && <button type="button" className="btn btn-secondary min-h-11" disabled={!effectiveOnline || busy}
                onClick={() => { void inspect() }}>
                {busy ? 'Consultando…' : 'Comparar con el servidor'}
            </button>}
            {review && <div className="space-y-2 rounded-lg border border-slate-300 p-3 dark:border-slate-600">
                <p>{deleting
                    ? 'Revisa la versión actual antes de eliminarla. Si vuelve a cambiar, no se borrará.'
                    : 'Si aplicas tu cambio, reemplazará los valores que se muestran abajo. Si alguien vuelve a editarlos, CURIEL te avisará.'}</p>
                {review.fields.map(field => <div key={field.key} className="break-words border-b border-slate-200 pb-2 dark:border-slate-700">
                    <p className="font-semibold">{labels[field.key] || field.key}</p>
                    <p className="whitespace-pre-wrap">Servidor: {valueLabel(field.server)}</p>
                    {!deleting && <p className="whitespace-pre-wrap">Tu cambio: {valueLabel(field.proposed)}</p>}
                </div>)}
                <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => setReview(null)}>Volver</button>
                    <button type="button" className="btn btn-primary min-h-11" disabled={busy || !effectiveOnline || !review.fields.length}
                        onClick={() => { void apply() }}>{deleting ? 'Confirmar eliminación' : 'Aplicar mis cambios'}</button>
                </div>
            </div>}
            {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        </div>
    )
}

import { useEffect, useState } from 'react'
import { getApiErrorMessage } from '../../api/axios'
import inspectionService from '../../services/inspection.service'
import type { InspectionReportDelivery } from '../../types'
import { useConfirmDialog } from '../common/useConfirmDialog'

const statusText: Record<InspectionReportDelivery['status'], string> = {
    not_requested: 'No se solicitó el envío por correo.',
    pending: 'En cola para envío.',
    sending: 'El servidor está procesando el envío.',
    failed: 'No se pudo enviar el informe.',
    sent: 'Correo aceptado por el servidor de correo. No confirma su recepción o lectura.',
}

const failureText: Record<string, string> = {
    SMTP_NOT_DELIVERED: 'Revisa la configuración del correo y el destinatario.',
    SMTP_AUTH_FAILED: 'El proveedor rechazó el usuario o la contraseña SMTP. Corrige la configuración del backend antes de reintentar.',
    SMTP_NOT_CONFIGURED: 'El backend no tiene las credenciales SMTP configuradas. Configúralas antes de reintentar.',
    PUBLIC_HTTPS_REQUIRED: 'El enlace público del informe necesita una dirección HTTPS.',
    PDF_EXPORT_FAILED: 'No se pudo preparar el PDF final.',
    PDF_ARCHIVE_PENDING: 'Todavía no se pudo guardar el PDF final.',
}

export function ReportDeliveryStatus({ inspectionId, online }: { inspectionId: string; online: boolean }) {
    const [delivery, setDelivery] = useState<InspectionReportDelivery | null>(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [refresh, setRefresh] = useState(0)
    const { confirm, ConfirmDialog } = useConfirmDialog()
    useEffect(() => {
        if (!online || busy) return
        const controller = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        const read = async () => {
            try {
                const result = await inspectionService.getReportDelivery(inspectionId, controller.signal)
                if (controller.signal.aborted) return
                setDelivery(result)
                setError('')
                if (result.status === 'pending' || result.status === 'sending' || (result.status === 'sent' && !result.canRetry)) {
                    timer = setTimeout(() => { void read() }, 30_000)
                }
            } catch (err) {
                if (controller.signal.aborted) return
                setDelivery(null)
                setError(getApiErrorMessage(err, 'No se pudo consultar el envío del informe.'))
            }
        }
        void read()
        return () => { controller.abort(); clearTimeout(timer) }
    }, [inspectionId, online, refresh, busy])
    const retry = async () => {
        if (!await confirm({
            title: delivery?.status === 'sent' ? '¿Reenviar el informe?' : '¿Reintentar el envío?',
            message: 'Se enviará el mismo PDF aprobado al destinatario registrado, con un nuevo enlace privado.',
            confirmText: 'Poner en cola', cancelText: 'Cancelar', variant: 'info',
        })) return
        setBusy(true)
        try {
            setDelivery(await inspectionService.retryReportDelivery(inspectionId))
            setError('')
        } catch (err) {
            setError(getApiErrorMessage(err, 'No se pudo confirmar el reenvío. Actualiza el estado antes de volver a intentarlo.'))
        } finally { setBusy(false) }
    }
    const linkExpiration = delivery?.linkExpires ? new Date(delivery.linkExpires) : null
    return (
        <section aria-label="Entrega del informe" className="card space-y-2 text-sm">
            <h2 className="font-semibold">Entrega del informe</h2>
            <p role="status">{!online ? 'Conéctate para consultar el envío.' : delivery ? statusText[delivery.status] : error ? 'Estado no disponible.' : 'Consultando estado…'}</p>
            {online && delivery?.lastFailure && <p>{failureText[delivery.lastFailure] || 'El servidor no pudo completar el último intento.'}</p>}
            {online && delivery?.nextAttempt && delivery.attempts !== undefined && delivery.attempts > 0 &&
                <p>Próximo intento: {new Date(delivery.nextAttempt).toLocaleString('es-PE')}</p>}
            {online && linkExpiration && <p>{linkExpiration.getTime() <= Date.now() ? 'El enlace venció: ' : 'El enlace vence: '}{linkExpiration.toLocaleString('es-PE')}</p>}
            {online && error && <p role="alert">{error}</p>}
            {online && <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-secondary min-h-11" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Actualizar estado</button>
                {delivery?.canRetry && <button type="button" className="btn btn-secondary min-h-11" disabled={busy || !!error}
                    onClick={() => { void retry() }}>{delivery.status === 'sent' ? 'Reenviar informe' : 'Reintentar envío'}</button>}
            </div>}
            <ConfirmDialog />
        </section>
    )
}

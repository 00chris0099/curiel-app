import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface ConnectionStatusProps {
    pendingCount?: number;
    attentionCount?: number;
    cloudCount?: number;
    onRetry?: () => void;
    isSyncing?: boolean;
}

const tones = {
    ok: 'bg-emerald-500',
    busy: 'bg-sky-500 animate-pulse motion-reduce:animate-none',
    wait: 'bg-amber-500',
    problem: 'bg-red-500',
};

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

function describe(connectivity: string, pending: number, attention: number, cloud: number): { tone: keyof typeof tones; text: string; hint: string } {
    if (connectivity === 'no-link' || connectivity === 'unreachable') {
        return { tone: 'wait', text: pending ? `Sin conexión · ${pending} en el celular` : 'Sin conexión',
            hint: 'Puedes seguir trabajando. Todo se guarda en este celular y se envía solo cuando vuelva la señal.' };
    }
    if (attention) return { tone: 'problem', text: `${attention} por revisar`, hint: 'Este cambio necesita tu decisión. Sigue guardado en este celular.' };
    if (connectivity === 'checking') return { tone: 'busy', text: 'Conectando…', hint: 'Comprobando la conexión con el servidor.' };
    if (pending > cloud) return { tone: 'busy', text: `Guardando ${pending}…`, hint: 'Se está enviando solo. No tienes que hacer nada.' };
    if (cloud) return { tone: 'wait', text: `${count(cloud, 'foto', 'fotos')} en el celular`,
        hint: 'La nube de fotos todavía no responde. Las fotos están guardadas en este celular y se enviarán solas.' };
    return { tone: 'ok', text: 'Todo guardado', hint: 'Conectado. Todo está guardado en el servidor.' };
}

const ConnectionStatus = ({ pendingCount, attentionCount = 0, cloudCount = 0, onRetry, isSyncing }: ConnectionStatusProps) => {
    const { connectivity, effectiveOnline } = useOnlineStatus();
    const status = describe(connectivity, pendingCount ?? 0, attentionCount, cloudCount);
    // The top bar only knows about the connection, not about each inspection's changes.
    const text = pendingCount === undefined && status.tone === 'ok' ? 'En línea' : status.text;

    return (
        <div className="flex min-w-0 items-center gap-2">
            <span role="status" title={status.hint} className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200">
                <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${tones[status.tone]}`} />
                <span className="truncate">{text}</span>
            </span>
            {attentionCount > 0 && effectiveOnline && onRetry && (
                <button type="button" onClick={onRetry} disabled={isSyncing} className="btn btn-secondary min-h-9 px-2 py-1 text-xs">
                    {isSyncing ? 'Enviando…' : 'Reintentar'}
                </button>
            )}
        </div>
    );
};

export default ConnectionStatus;

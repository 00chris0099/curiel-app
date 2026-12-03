import { reportTextState, type ReportTextKind } from '../utils/reportTextLimits';

export function ReportTextFeedback({ id, kind, value, saved }: {
    id: string;
    kind: ReportTextKind;
    value: string | null | undefined;
    saved?: string | null;
}) {
    const { count, limit, excess, invalid, legacy } = reportTextState(kind, value, saved);
    return (
        <div id={id} className={`flex flex-wrap justify-between gap-x-2 text-xs ${invalid ? 'font-semibold text-red-700 dark:text-red-300' : 'text-slate-600 dark:text-slate-300'}`}>
            <span>{count}/{limit} caracteres</span>
            <span aria-live="polite">
                {invalid ? excess === 1 ? 'Sobra 1 carácter' : `Sobran ${excess} caracteres`
                    : legacy ? 'Texto anterior conservado. El límite se aplica si lo editas.' : ''}
            </span>
        </div>
    );
}

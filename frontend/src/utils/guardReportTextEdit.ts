import toast from 'react-hot-toast';
import { reportTextState, type ReportTextKind } from './reportTextLimits';

export function guardReportTextEdit(kind: ReportTextKind, previous: string, proposed: string) {
    const next = reportTextState(kind, proposed);
    // Old drafts can be shortened without being silently truncated.
    if (!next.invalid || next.count < reportTextState(kind, previous).count) return true;
    toast.error(`Máximo ${next.limit} caracteres. Acorta el texto antes de agregar más.`, { id: `report-limit-${kind}` });
    return false;
}

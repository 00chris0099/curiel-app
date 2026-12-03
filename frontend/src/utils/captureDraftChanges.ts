type CaptureContent = {
    file?: Blob | null;
    description?: string;
    recommendation?: string;
    priority?: string;
    isMain?: boolean;
    observation?: { description?: string; severity?: string; recommendation?: string | null };
    informativePhoto?: { caption?: string | null; isMain?: boolean };
};

export function captureDraftHasChanges(draft: CaptureContent) {
    if (draft.file) return true;
    const text = draft.description?.trim() || '';
    if (draft.observation) return text !== (draft.observation.description?.trim() || '') || draft.priority !== draft.observation.severity
        || (draft.recommendation !== undefined && draft.recommendation.trim() !== (draft.observation.recommendation?.trim() || ''));
    if (draft.informativePhoto) return text !== (draft.informativePhoto.caption?.trim() || '') || Boolean(draft.isMain) !== Boolean(draft.informativePhoto.isMain);
    return Boolean(text || draft.recommendation?.trim());
}

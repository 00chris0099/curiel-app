type CaptureContent = {
    file?: Blob | null;
    description?: string;
    priority?: string;
    isMain?: boolean;
    observation?: { description?: string; severity?: string };
    informativePhoto?: { caption?: string | null; isMain?: boolean };
};

export function captureDraftHasChanges(draft: CaptureContent) {
    if (draft.file) return true;
    const text = draft.description?.trim() || '';
    if (draft.observation) return text !== (draft.observation.description?.trim() || '') || draft.priority !== draft.observation.severity;
    if (draft.informativePhoto) return text !== (draft.informativePhoto.caption?.trim() || '') || Boolean(draft.isMain) !== Boolean(draft.informativePhoto.isMain);
    return Boolean(text);
}

import { createContext, useContext, useLayoutEffect, useRef } from 'react';

export type SheetHeader = { title: string; subtitle?: string; onBack: () => void };

export const SheetHeaderContext = createContext<(header: SheetHeader | null) => void>(() => undefined);

// A step inside a section names itself in the section's only header instead of drawing a second one.
export function useSheetHeader(title: string | undefined, subtitle: string | undefined, onBack: () => void) {
    const setHeader = useContext(SheetHeaderContext);
    const back = useRef(onBack);
    useLayoutEffect(() => { back.current = onBack; });
    useLayoutEffect(() => {
        setHeader(title ? { title, subtitle, onBack: () => back.current() } : null);
        return () => setHeader(null);
    }, [setHeader, subtitle, title]);
}

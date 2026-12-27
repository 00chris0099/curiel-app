import { memo, useEffect, useRef, useState } from 'react';
import { CustomIcon, type CustomIconName } from '../../components/CustomIcon';
import { SheetHeaderContext, type SheetHeader } from './sheetHeader';

type ModuleSheetProps = {
    isOpen: boolean;
    title: string;
    icon: CustomIconName;
    onClose: () => void;
    children: React.ReactNode;
};

export const ModuleSheet = memo(({
    isOpen,
    title,
    icon,
    onClose,
    children,
}: ModuleSheetProps) => {
    const closeButton = useRef<HTMLButtonElement>(null);
    const [step, setStep] = useState<SheetHeader | null>(null);
    const goBack = step?.onBack ?? onClose;
    const close = useRef(goBack);
    useEffect(() => { close.current = goBack; }, [goBack]);

    useEffect(() => {
        if (!isOpen) return;
        const previousFocus = document.activeElement;
        const previousOverflow = document.body.style.overflow;
        const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') close.current(); };
        document.addEventListener('keydown', handleKeyDown);
        document.body.style.overflow = 'hidden';
        closeButton.current?.focus({ preventScroll: true });
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = previousOverflow;
            if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
        };
    }, [isOpen]);

    if (!isOpen) return null;

    return (
        <>
            {/* Backdrop */}
            <div
                className="fixed inset-0 z-50 bg-black/60"
                onClick={onClose}
            />

            {/* Sheet — mobile: full-screen slide-up. Desktop: modal centered */}
            <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6 pointer-events-none">
                <div role="dialog" aria-modal="true" aria-label={title}
                    className="pointer-events-auto flex h-full w-full flex-col bg-white dark:bg-slate-900 sm:h-auto sm:max-h-[85vh] sm:max-w-3xl lg:max-w-4xl sm:rounded-3xl sm:border sm:border-gray-200 sm:shadow-2xl sm:dark:border-gray-700">
                    <div className="flex items-center gap-3 border-b border-gray-200 px-3 py-2 dark:border-gray-700 sm:px-6 sm:py-4">
                        <button
                            ref={closeButton}
                            type="button"
                            onClick={goBack}
                            aria-label={step ? 'Volver' : 'Cerrar sección'}
                            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700"
                        >
                            <CustomIcon name="arrow-left" size="xs" tone="mist" />
                        </button>
                        <CustomIcon name={icon} size="sm" tone="cream" />
                        <div className="min-w-0 flex-1">
                            <h2 className="truncate text-base font-bold leading-tight text-gray-900 dark:text-white sm:text-lg">{step?.title ?? title}</h2>
                            {step?.subtitle && <p className="truncate text-xs text-gray-600 dark:text-gray-300">{step.subtitle}</p>}
                        </div>
                    </div>

                    {/* Keep one draft and one set of file inputs at every viewport size. */}
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-6">
                        <SheetHeaderContext.Provider value={setStep}>{children}</SheetHeaderContext.Provider>
                    </div>
                </div>
            </div>
        </>
    );
});
ModuleSheet.displayName = 'ModuleSheet';

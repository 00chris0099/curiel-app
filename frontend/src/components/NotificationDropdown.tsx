import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '../api/axios';
import notificationService from '../services/notification.service';
import type { Notification } from '../types';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { CustomIcon, type CustomIconName } from './CustomIcon';
import { safeArray } from '../utils/offlineDb';

interface PanelPosition {
    top: number;
    right: number;
}

export const NotificationDropdown = () => {
    const navigate = useNavigate();
    const { effectiveOnline } = useOnlineStatus();
    const [isOpen, setIsOpen] = useState(false);
    const [notifications, setNotifications] = useState<Notification[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [isLoading, setIsLoading] = useState(false);
    const [panelPos, setPanelPos] = useState<PanelPosition>({ top: 0, right: 0 });
    const mobilePanelRef = useRef<HTMLDivElement>(null);
    const desktopPanelRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);

    const loadNotifications = useCallback(async () => {
        if (!effectiveOnline) {
            setIsLoading(false);
            return;
        }
        try {
            const [listResponse, count] = await Promise.all([
                notificationService.getNotifications(1, 5),
                notificationService.getUnreadCount(),
            ]);
            setNotifications(safeArray(listResponse.data));
            setUnreadCount(count);
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'No se pudieron cargar las notificaciones'));
        } finally {
            setIsLoading(false);
        }
    }, [effectiveOnline]);

    useEffect(() => {
        if (!effectiveOnline) return;
        const controller = new AbortController();
        let requesting = false;
        const refreshCount = async () => {
            if (document.hidden || requesting || controller.signal.aborted) return;
            requesting = true;
            try {
                const count = await notificationService.getUnreadCount(controller.signal);
                if (!controller.signal.aborted) setUnreadCount(count);
            } catch {
                // No generar alertas repetidas en segundo plano si la red se interrumpe.
            } finally {
                requesting = false;
            }
        };
        void refreshCount();
        const intervalId = window.setInterval(refreshCount, 60000);
        document.addEventListener('visibilitychange', refreshCount);
        window.addEventListener('curiel-notifications-read', refreshCount);
        return () => {
            controller.abort();
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', refreshCount);
            window.removeEventListener('curiel-notifications-read', refreshCount);
        };
    }, [effectiveOnline]);

    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsOpen(false);
        };

        const handleClickOutside = (e: MouseEvent) => {
            const target = e.target as Node;
            const clickedInsideMobile = mobilePanelRef.current?.contains(target);
            const clickedInsideDesktop = desktopPanelRef.current?.contains(target);
            const clickedButton = buttonRef.current?.contains(target);

            if (!clickedInsideMobile && !clickedInsideDesktop && !clickedButton) {
                setIsOpen(false);
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen]);

    const latestNotifications = useMemo(() => safeArray(notifications), [notifications]);

    const handleToggle = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isOpen) {
            setIsOpen(false);
        } else {
            if (buttonRef.current) {
                const rect = buttonRef.current.getBoundingClientRect();
                setPanelPos({
                    top: rect.bottom + 8,
                    right: window.innerWidth - rect.right,
                });
            }
            setIsOpen(true);
            setIsLoading(true);
            loadNotifications();
        }
    };

    const handleClose = (e?: React.MouseEvent) => {
        e?.stopPropagation();
        setIsOpen(false);
    };

    const handleMarkAsRead = async (notification: Notification) => {
        try {
            await notificationService.markAsRead(notification.id);
            setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, readAt: item.readAt || new Date().toISOString() } : item));
            setUnreadCount((current) => Math.max(0, current - (notification.readAt ? 0 : 1)));
            if (notification.inspectionId) {
                navigate(`/inspections/${notification.inspectionId}`);
                setIsOpen(false);
            }
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'No se pudo actualizar la notificacion'));
        }
    };

    const handleMarkAll = async () => {
        try {
            await notificationService.markAllAsRead();
            setNotifications((current) => current.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
            setUnreadCount(0);
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'No se pudieron marcar las notificaciones'));
        }
    };

    const renderList = () => {
        if (!effectiveOnline && notifications.length === 0) {
            return <p className="px-5 py-8 text-center text-sm text-slate-500">Conéctate para consultar tus notificaciones.</p>;
        }
        if (isLoading) {
            return (
                <div className="space-y-1 px-3 py-2 sm:px-2">
                    {Array.from({ length: 3 }).map((_, i) => (
                        <div key={i} className="flex items-start gap-3 rounded-2xl px-3 py-3 sm:py-4">
                            <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-700" />
                            <div className="flex-1 space-y-1.5">
                                <div className="h-3.5 w-2/3 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-700" />
                                <div className="h-3 w-full animate-pulse rounded-lg bg-slate-200 dark:bg-slate-700" />
                            </div>
                        </div>
                    ))}
                </div>
            );
        }

        if (latestNotifications.length === 0) {
            return (
                <div className="px-5 py-6 text-center">
                    <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800">
                        <CustomIcon name="bell" size="xs" tone="mist" variant="plain" />
                    </div>
                    <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Sin notificaciones</p>
                </div>
            );
        }

        const getIcon = (item: Notification): CustomIconName => {
            if (item.category === 'client' || item.type?.startsWith('client_')) return 'users';
            if (item.type === 'inspection_assigned') return 'user-gear';
            if (item.type === 'inspection_started') return 'play';
            if (item.type === 'inspection_rescheduled') return 'calendar';
            if (item.type === 'inspection_cancelled') return 'x-circle';
            if (item.type === 'inspection_approved') return 'seal-check';
            if (item.category === 'inspection' || item.type?.startsWith('inspection_')) return 'clipboard-check';
            return item.readAt ? 'check-circle' : 'bell';
        };

        return (
            <div className="py-1">
                {latestNotifications.map((notification) => (
                    <button
                        key={notification.id}
                        type="button"
                        onClick={() => handleMarkAsRead(notification)}
                        className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:mx-2 sm:my-0.5 sm:w-[calc(100%-16px)] sm:rounded-2xl sm:px-4 sm:py-3 dark:hover:bg-slate-800 ${notification.readAt ? '' : 'bg-[#17324a]/5 dark:bg-blue-900/15'}`}
                    >
                        <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${notification.readAt ? 'bg-slate-100 dark:bg-slate-800' : 'bg-[#17324a]'}`}>
                            <CustomIcon name={getIcon(notification)} size="xs" tone={notification.readAt ? 'mist' : 'white'} />
                        </div>
                        <div className="min-w-0 flex-1">
                            <p className={`text-sm leading-snug ${notification.readAt ? 'font-medium text-slate-600 dark:text-slate-400' : 'font-bold text-slate-900 dark:text-slate-100'}`}>{notification.title}</p>
                            <p className="mt-0.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">{notification.message}</p>
                            <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">{new Date(notification.createdAt).toLocaleString('es-PE')}</p>
                        </div>
                        {!notification.readAt && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-[#17324a] dark:bg-blue-500" />}
                    </button>
                ))}
            </div>
        );
    };

    const header = (
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700 sm:px-5 sm:py-4">
            <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 sm:text-base">Notificaciones</h3>
                {unreadCount > 0 && (
                    <span className="rounded-full bg-[#17324a] px-1.5 py-0.5 text-[10px] font-bold text-white dark:bg-primary-600 sm:text-[11px]">
                        {unreadCount}
                    </span>
                )}
            </div>
            <div className="flex items-center gap-1.5">
                {unreadCount > 0 && (
                    <button type="button" onClick={handleMarkAll} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-primary-700 transition-colors hover:bg-slate-100 dark:text-primary-400 dark:hover:bg-slate-800 sm:text-xs">
                        Marcar todo
                    </button>
                )}
                <button
                    type="button"
                    onClick={handleClose}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus:outline-none focus:ring-2 focus:ring-primary-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
                    aria-label="Cerrar notificaciones"
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            </div>
        </div>
    );

    const footer = (
        <div className="border-t border-slate-200 px-4 py-2.5 dark:border-slate-700 sm:px-5 sm:py-3">
            <button
                type="button"
                onClick={() => {
                    navigate('/notifications');
                    setIsOpen(false);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold text-primary-700 transition-colors hover:bg-slate-50 dark:text-primary-400 dark:hover:bg-slate-800 sm:rounded-2xl sm:py-2.5 sm:text-sm"
            >
                Ver todas
            </button>
        </div>
    );

    return (
        <div className="relative">
            <button
                ref={buttonRef}
                className="relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 dark:hover:bg-gray-800"
                aria-label="Notificaciones"
                aria-expanded={isOpen}
                onClick={handleToggle}
            >
                <CustomIcon name="bell" size="xs" tone="cream" variant="plain" />
                {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 min-w-[20px] rounded-full bg-[#17324a] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                )}
            </button>

            {/* The navbar blur would trap fixed panels inside it, so they open on the body. */}
            {isOpen && createPortal(
                <>
                    {/* Backdrop — covers entire screen on both mobile and desktop */}
                    <div
                        className="fixed inset-0 z-[60]"
                        onClick={handleClose}
                    />

                    {/* Mobile: bottom sheet */}
                    <div
                        ref={mobilePanelRef}
                        role="dialog"
                        aria-label="Panel de notificaciones"
                        className="fixed bottom-0 left-0 right-0 z-[70] flex max-h-[75vh] flex-col rounded-t-[24px] bg-white shadow-[0_-8px_40px_rgba(0,0,0,0.2)] dark:bg-slate-900 sm:hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex justify-center pt-2.5">
                            <div className="h-1 w-8 rounded-full bg-slate-300 dark:bg-slate-600" />
                        </div>
                        {header}
                        <div className="flex-1 overflow-y-auto">
                            {renderList()}
                        </div>
                        {footer}
                    </div>

                    {/* Desktop: positioned dropdown below the bell button */}
                    <div
                        ref={desktopPanelRef}
                        role="dialog"
                        aria-label="Panel de notificaciones"
                        className="hidden max-h-[480px] w-[380px] flex-col rounded-[28px] border border-slate-200 bg-white shadow-[0_24px_60px_rgba(23,50,74,0.16)] dark:border-slate-700 dark:bg-slate-900 sm:flex"
                        style={{ position: 'fixed', top: panelPos.top, right: panelPos.right, zIndex: 70 }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {header}
                        <div className="flex-1 overflow-y-auto">
                            {renderList()}
                        </div>
                        {footer}
                    </div>
                </>,
                document.body
            )}
        </div>
    );
};

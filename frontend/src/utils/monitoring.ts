let pending: Promise<Pick<typeof import('@sentry/react'), 'captureException'>> | undefined;

export function startMonitoring() {
    const dsn = import.meta.env.VITE_SENTRY_DSN;
    if (!dsn) return;
    pending ??= import('@sentry/react').then((sdk) => {
        sdk.init({
            dsn,
            environment: import.meta.env.MODE,
            release: import.meta.env.VITE_APP_VERSION || '1.0.0',
            sendDefaultPii: false,
            beforeSend(event) {
                // Nunca reenviar tokens de recuperación, credenciales ni cuerpos de peticiones.
                if (event.request?.url) event.request = { url: event.request.url.split(/[?#]/, 1)[0] };
                event.breadcrumbs = undefined;
                return event;
            },
        });
        return { captureException: sdk.captureException };
    });
    return pending;
}

export function reportError(error: Error, reactStack?: string | null) {
    void startMonitoring()?.then((sdk) => {
        sdk.captureException(error, reactStack ? { contexts: { react: { componentStack: reactStack } } } : undefined);
    }).catch(() => undefined);
}

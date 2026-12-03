import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../utils/monitoring';
import { CustomIcon } from './CustomIcon';

type ErrorBoundaryProps = {
    children: ReactNode;
    backHref?: string;
};

type ErrorBoundaryState = {
    hasError: boolean;
    errorMessage: string;
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = {
        hasError: false,
        errorMessage: '',
    };

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        const outdatedModule = /failed to fetch dynamically imported module|error loading dynamically imported module|loading chunk .+ failed|importing a module script failed/i.test(error.message);
        return {
            hasError: true,
            errorMessage: outdatedModule
                ? 'No se pudo cargar esta parte de la aplicación. Si hubo una actualización, recarga la pantalla cuando vuelva la conexión.'
                : error.message || 'Ocurrió un error inesperado al abrir la pantalla.',
        };
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        reportError(error, errorInfo.componentStack);
    }

    handleRetry = () => {
        if (!navigator.onLine) {
            this.setState({ errorMessage: 'Todavía no hay conexión. Tus cambios guardados siguen en el teléfono. Reintenta cuando vuelva la señal.' });
            return;
        }
        window.location.reload();
    };

    handleBack = () => {
        window.location.href = this.props.backHref || '/inspections';
    };

    render() {
        if (this.state.hasError) {
            return (
                <div className="mx-auto max-w-3xl pb-10 pt-6">
                    <div className="card space-y-5 text-center">
                        <div className="flex justify-center">
                            <CustomIcon name="warning-circle" size="lg" tone="rose" />
                        </div>
                        <div>
                            <h1 className="text-xl font-bold text-slate-900">Error al cargar esta pantalla</h1>
                            <p className="mt-2 text-sm text-slate-600">{this.state.errorMessage}</p>
                        </div>
                        <div className="flex flex-col justify-center gap-3 sm:flex-row">
                            <button type="button" className="btn btn-secondary flex items-center justify-center gap-2" onClick={this.handleBack}>
                                <CustomIcon name="arrow-left" size="xs" tone="mist" />
                                Volver a inspecciones
                            </button>
                            <button type="button" className="btn btn-primary flex items-center justify-center gap-2" onClick={this.handleRetry}>
                                <CustomIcon name="sync" size="xs" tone="white" />
                                Reintentar
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

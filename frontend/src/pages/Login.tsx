import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Navigate, useNavigate, Link } from 'react-router-dom';
import { CustomIcon } from '../components/CustomIcon';
import { useAuthStore } from '../store/authStore';

export const Login = () => {
    const navigate = useNavigate();
    const { login, isAuthenticated, isLoading } = useAuthStore();

    const [formData, setFormData] = useState({
        email: '',
        password: '',
    });

    if (isAuthenticated) {
        return <Navigate to="/dashboard" replace />;
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (isLoading) return;
        const success = await login({ ...formData, email: formData.email.trim().toLowerCase() });
        if (success) {
            navigate('/dashboard');
        }
    };

    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
        setFormData({
            ...formData,
            [e.target.name]: e.target.value,
        });
    };

    return (
        <div className="min-h-screen bg-white dark:bg-gray-950">
            <div className="grid min-h-screen lg:grid-cols-2">
                {/* Left panel — branding (hidden on mobile) */}
                <div className="relative hidden overflow-hidden bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950 lg:flex lg:flex-col lg:justify-between lg:p-12">
                    {/* Decorative blobs */}
                    <div className="absolute -left-20 -top-20 h-72 w-72 rounded-full bg-red-600/20 blur-3xl" />
                    <div className="absolute -bottom-20 -right-20 h-96 w-96 rounded-full bg-red-600/10 blur-3xl" />
                    <div className="absolute left-1/2 top-1/2 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-600/5 blur-3xl" />

                    {/* Logo + brand */}
                    <div className="relative z-10">
                        <div className="flex items-center gap-3">
                            <img src="/icon.jpeg" alt="CURIEL" className="h-10 w-10 rounded-xl object-cover" />
                            <span className="text-xl font-bold text-white">CURIEL</span>
                        </div>
                    </div>

                    {/* Main content */}
                    <div className="relative z-10 max-w-md">
                        <h1 className="text-4xl font-bold leading-tight text-white lg:text-5xl">
                            Inspeccion tecnica
                            <span className="mt-2 block text-red-400">inteligente.</span>
                        </h1>
                        <p className="mt-6 text-lg text-gray-400">
                            Coordina visitas, evidencia fotografica, estados y reportes con una interfaz clara para operaciones de campo.
                        </p>

                        {/* Stats */}
                        <div className="mt-12 grid grid-cols-3 gap-6">
                            <div>
                                <p className="text-3xl font-bold text-white">150+</p>
                                <p className="mt-1 text-sm text-gray-500">Inspecciones</p>
                            </div>
                            <div>
                                <p className="text-3xl font-bold text-white">40%</p>
                                <p className="mt-1 text-sm text-gray-500">Mas eficiente</p>
                            </div>
                            <div>
                                <p className="text-3xl font-bold text-white">98%</p>
                                <p className="mt-1 text-sm text-gray-500">Satisfaccion</p>
                            </div>
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="relative z-10">
                        <p className="text-sm text-gray-600">© 2026 CURIEL. Todos los derechos reservados.</p>
                    </div>
                </div>

                {/* Right panel — form */}
                <div className="flex items-center justify-center px-6 py-12 lg:px-12">
                    <div className="w-full max-w-sm">
                        {/* Mobile logo */}
                        <div className="mb-8 flex items-center gap-3 lg:hidden">
                            <img src="/icon.jpeg" alt="CURIEL" className="h-10 w-10 rounded-xl object-cover" />
                            <span className="text-xl font-bold text-gray-900 dark:text-white">CURIEL</span>
                        </div>

                        <div>
                            <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
                                Bienvenido de vuelta
                            </h2>
                            <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                                Ingresa con tu cuenta para acceder al panel.
                            </p>
                        </div>

                        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
                            <div>
                                <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                                    Correo electronico
                                </label>
                                <div className="relative">
                                    <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                        <CustomIcon name="bell" size="xs" tone="mist" variant="plain" />
                                    </div>
                                    <input
                                        id="email"
                                        name="email"
                                        type="email"
                                        required
                                        autoComplete="email"
                                        value={formData.email}
                                        onChange={handleChange}
                                        className="input pl-10"
                                        placeholder="tu@correo.com"
                                    />
                                </div>
                            </div>

                            <div>
                                <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                                    Contrasena
                                </label>
                                <div className="relative">
                                    <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                        <CustomIcon name="settings" size="xs" tone="mist" variant="plain" />
                                    </div>
                                    <input
                                        id="password"
                                        name="password"
                                        type="password"
                                        required
                                        autoComplete="current-password"
                                        value={formData.password}
                                        onChange={handleChange}
                                        className="input pl-10"
                                        placeholder="••••••••"
                                    />
                                </div>
                            </div>

                            <div className="flex items-center justify-between">
                                <span className="text-xs text-gray-500 dark:text-gray-400">En equipos compartidos, cierra sesión al terminar.</span>
                                <Link to="/forgot-password" className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300">
                                    Olvide mi contrasena
                                </Link>
                            </div>

                            <button
                                type="submit"
                                disabled={isLoading}
                                className="btn btn-primary flex w-full items-center justify-center gap-2"
                            >
                                {isLoading ? (
                                    <>
                                        <CustomIcon name="sync" size="xs" tone="white" spin />
                                        Ingresando...
                                    </>
                                ) : (
                                    <>
                                        Iniciar sesion
                                        <CustomIcon name="arrow-right" size="xs" tone="white" />
                                    </>
                                )}
                            </button>
                        </form>

                        <p className="mt-6 text-sm text-gray-500 dark:text-gray-400">
                            Si no tienes cuenta, solicita acceso al administrador.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
};

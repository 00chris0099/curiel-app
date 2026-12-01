import { Fragment } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';

interface PrivateRouteProps {
    children: React.ReactNode;
    allowedRoles?: string[];
}

export const PrivateRoute = ({ children, allowedRoles }: PrivateRouteProps) => {
    const { isAuthenticated, user } = useAuthStore();

    if (!isAuthenticated || !user) {
        return <Navigate to="/login" replace />;
    }

    // Si se especifican roles permitidos, verificar que el usuario tenga uno de ellos
    if (allowedRoles && allowedRoles.length > 0) {
        if (!user.isMasterAdmin && ![user.role, ...(user.roles || [])].some((role) => allowedRoles.includes(role))) {
            return <Navigate to="/dashboard" replace />;
        }
    }

    return <Fragment key={user.id}>{children}</Fragment>;
};

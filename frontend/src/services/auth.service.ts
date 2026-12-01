import api from '../api/axios';
import { currentSession, isSessionCurrent, writeSession } from '../auth/sessionIdentity';
import type {
    User,
    LoginCredentials,
    LoginResponse,
} from '../types';

const STORAGE_KEYS = {
    ACCESS_TOKEN: 'accessToken',
    REFRESH_TOKEN: 'refreshToken',
    USER: 'user',
} as const;
const credentialsKey = (session: string) => `curiel-credentials-${session}`;
const scopedCredentials = () => {
    const session = currentSession();
    if (!session) return null;
    try {
        return JSON.parse(localStorage.getItem(credentialsKey(session)) || 'null') as { accessToken: string; refreshToken: string } | null;
    } catch {
        return null;
    }
};

const authService = {
    async login(credentials: LoginCredentials): Promise<LoginResponse> {
        const session = currentSession();
        const response = await api.post<LoginResponse>('/auth/login', credentials);

        if (response.data.success) {
            if (!isSessionCurrent(session)) throw new Error('La sesión cambió en otra pestaña. Vuelve a intentar.');
            writeSession((next) => {
                this.storeTokens(response.data.data.token, response.data.data.refreshToken, next);
                localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(response.data.data.user));
                if (session) localStorage.removeItem(credentialsKey(session));
                localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
                localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
            });
        }

        return response.data;
    },

    async register(userData: {
        email: string;
        password: string;
        firstName: string;
        lastName: string;
    }): Promise<LoginResponse> {
        const response = await api.post<LoginResponse>('/auth/register', userData);

        // El registro es una acción del administrador, no un cambio de sesión.
        return response.data;
    },

    async refresh(refreshToken: string): Promise<{ token: string; refreshToken: string } | null> {
        const session = currentSession();
        try {
            const response = await api.post<{ success: boolean; data: { token: string; refreshToken: string } }>(
                '/auth/refresh',
                { refreshToken }
            );

            if (response.data.success && isSessionCurrent(session)) {
                this.storeTokens(response.data.data.token, response.data.data.refreshToken);
                return response.data.data;
            }
        } catch (error) {
            // Un corte de red no invalida los datos offline ni la sesión local.
            if (!(error instanceof Error) || !('response' in error)) throw error;
            const status = (error.response as { status?: number } | undefined)?.status;
            if (!status || ![400, 401, 403].includes(status)) throw error;
        }
        return null;
    },

    logout(): void {
        if (!isSessionCurrent()) return;
        // Attempt to revoke refresh token on backend (best effort)
        const refreshToken = this.getRefreshToken();
        if (refreshToken) {
            api.post('/auth/logout', { refreshToken }).catch(() => {});
        }
        this.clearTokens();
    },

    storeTokens(accessToken: string, refreshToken: string, session = currentSession()): void {
        if (session) {
            localStorage.setItem(credentialsKey(session), JSON.stringify({ accessToken, refreshToken }));
            return;
        }
        localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, accessToken);
        localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
    },

    getAccessToken(): string | null {
        if (!isSessionCurrent()) return null;
        return currentSession() ? scopedCredentials()?.accessToken ?? null : localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);
    },

    getRefreshToken(): string | null {
        if (!isSessionCurrent()) return null;
        return currentSession() ? scopedCredentials()?.refreshToken ?? null : localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
    },

    clearTokens(): void {
        const previous = currentSession();
        writeSession(() => {
            if (previous) localStorage.removeItem(credentialsKey(previous));
            localStorage.removeItem(STORAGE_KEYS.ACCESS_TOKEN);
            localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
            localStorage.removeItem(STORAGE_KEYS.USER);
        });
    },

    getCurrentUser(): User | null {
        if (!isSessionCurrent()) return null;
        const userStr = localStorage.getItem(STORAGE_KEYS.USER);
        if (!userStr) return null;
        try {
            return JSON.parse(userStr);
        } catch {
            return null;
        }
    },

    isAuthenticated(): boolean {
        return !!this.getAccessToken();
    },

    async getProfile(): Promise<User> {
        const response = await api.get<{ success: boolean; data: User }>('/auth/me');
        const userData = response.data.data;

        if (response.data.success && userData) {
            localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(userData));
        }

        return userData;
    },

    async updateProfile(data: Partial<User>): Promise<User> {
        const response = await api.put<{ success: boolean; data: User }>('/auth/me', data);
        const userData = response.data.data;

        if (response.data.success && userData) {
            localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(userData));
        }

        return userData;
    },

    async changePassword(currentPassword: string, newPassword: string): Promise<void> {
        await api.put('/auth/change-password', { currentPassword, newPassword });
    },
};

export default authService;

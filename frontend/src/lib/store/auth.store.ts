import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import Cookies from 'js-cookie';
import type { AuthState } from '@/types/auth.types';

/**
 * Safe LocalStorage wrapper to prevent DOMExceptions / QuotaExceededError in restricted
 * mobile browsers (e.g. Safari Private Mode, Android WebViews, disabled storage).
 */
const safeLocalStorage = {
    getItem: (key: string): string | null => {
        try {
            if (typeof window !== 'undefined') {
                return localStorage.getItem(key);
            }
        } catch { }
        return null;
    },
    setItem: (key: string, value: string): void => {
        try {
            if (typeof window !== 'undefined') {
                localStorage.setItem(key, value);
            }
        } catch { }
    },
    removeItem: (key: string): void => {
        try {
            if (typeof window !== 'undefined') {
                localStorage.removeItem(key);
            }
        } catch { }
    },
};

/**
 * Wipes ALL IndexedDB offline data and React Query persister cache.
 * Runs asynchronously — fire-and-forget on logout.
 */
async function purgeOfflineCache(): Promise<void> {
    try {
        // Dynamically import to avoid circular deps at module load time
        const { clearAllOfflineData } = await import('@/lib/offline/db');
        await clearAllOfflineData(false); // false = also wipe outbox on logout

        // Also clear the React Query IDB persister key
        const { deleteKeyVal } = await import('@/lib/offline/db');
        await deleteKeyVal('REACT_QUERY_OFFLINE_CACHE').catch(() => { });

        console.log('[AuthStore] ✅ Offline IndexedDB cache purged on logout.');
    } catch (err) {
        console.warn('[AuthStore] Failed to purge offline cache:', err);
    }
}

const AUTH_COOKIE_EXPIRES_DAYS = 30;

function setTokenCookie(token: string): void {
    try {
        Cookies.set('token', token, {
            expires: AUTH_COOKIE_EXPIRES_DAYS,
            path: '/',
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
        });
    } catch (cookieErr) {
        console.error('Failed to set auth cookie:', cookieErr);
    }
}

function readPersistedAuthSnapshot(): { user: any | null; token: string | null } {
    try {
        const raw = safeLocalStorage.getItem('auth-storage');
        if (!raw) return { user: null, token: null };
        const parsed = JSON.parse(raw);
        const state = parsed?.state || parsed;
        return {
            user: state?.user || null,
            token: state?.token || null,
        };
    } catch {
        return { user: null, token: null };
    }
}

function resolveInitialToken(): string | null {
    if (typeof window === 'undefined') return null;
    const cookieToken = Cookies.get('token');
    if (cookieToken) return cookieToken;

    const snapshot = readPersistedAuthSnapshot();
    if (snapshot.token) {
        setTokenCookie(snapshot.token);
        return snapshot.token;
    }
    if (snapshot.user) {
        // Legacy session upgrade: user was persisted before token persistence was added
        const fallbackToken = 'offline_session_restored';
        setTokenCookie(fallbackToken);
        return fallbackToken;
    }
    return null;
}

/**
 * Zustand Store for Global Authentication State.
 * Utilizes persist middleware to retain user and token across page reloads and offline restarts.
 */
export const useAuthStore = create<AuthState>()(
    persist(
        (set, get) => {
            const initialToken = resolveInitialToken();
            const initialSnapshot = typeof window !== 'undefined' ? readPersistedAuthSnapshot() : { user: null, token: null };

            return {
                user: initialSnapshot.user,
                token: initialToken,
                isAuthenticated: !!initialToken || !!initialSnapshot.user,

                login: (user, token) => {
                    const prevUser = get().user;
                    const normalizedUser = user ? {
                        ...user,
                        id: user.id || (user as any)._id,
                    } : null;

                    const isUserChanged = prevUser?.id && normalizedUser?.id && prevUser.id !== normalizedUser.id;
                    const isNonCenterRole = normalizedUser && normalizedUser.role !== 'centerOwner' && normalizedUser.role !== 'centerSupervisor';
                    if (isUserChanged || isNonCenterRole) {
                        try {
                            Cookies.remove('selectedBranchId', { path: '/' });
                            Cookies.remove('selectedBranchId');
                        } catch { }
                    }

                    if (token) {
                        setTokenCookie(token);
                    }

                    set({ user: normalizedUser, token, isAuthenticated: true });
                },

                logout: () => {
                    try {
                        Cookies.remove('token', { path: '/' });
                        Cookies.remove('selectedBranchId', { path: '/' });
                        Cookies.remove('selectedBranchId');
                    } catch { }
                    if (typeof window !== 'undefined') {
                        safeLocalStorage.removeItem('auth-storage');
                        try {
                            localStorage.removeItem('REACT_QUERY_OFFLINE_CACHE');
                        } catch { }
                    }

                    // Wipe IndexedDB offline data on explicit logout to prevent cross-tenant leaks
                    purgeOfflineCache();

                    set({ user: null, token: null, isAuthenticated: false });
                },
            };
        },
        {
            name: 'auth-storage',
            storage: createJSONStorage(() => safeLocalStorage),
            partialize: (state) => ({ user: state.user, token: state.token }),
            onRehydrateStorage: () => (state) => {
                if (typeof window === 'undefined' || !state) return;
                const cookieToken = Cookies.get('token');
                const activeToken = cookieToken || state.token || (state.user ? 'offline_session_restored' : null);
                if (activeToken) {
                    // Refresh cookie expiry to 30 days so mobile browsers don't evict it after 24h
                    setTokenCookie(activeToken);
                    if (state.token !== activeToken || !state.isAuthenticated) {
                        state.token = activeToken;
                        state.isAuthenticated = true;
                    }
                }
            },
        }
    )
);


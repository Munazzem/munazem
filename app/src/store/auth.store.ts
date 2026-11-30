import { create } from 'zustand';
import { AppRole, ParentUser, StudentUser, DiscoveredStudent } from '../types/auth.types';
import { StorageService } from '../services/storage.service';
import { NotificationService } from '../services/notification.service';
import { AuthApi } from '../api/auth.api';
import { useChildStore } from './child.store';
import { queryClient } from '../api/queryClient';

interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  role: AppRole;
  parent: ParentUser | null;
  student: StudentUser | null;
  accessToken: string | null;
  deviceId: string | null;
  discoveredStudents: DiscoveredStudent[];

  // Actions
  hydrate: () => Promise<void>;
  setSession: (params: {
    parent: ParentUser;
    accessToken: string;
    refreshToken: string;
    discoveredStudents?: DiscoveredStudent[];
  }) => Promise<void>;
  setStudentSession: (params: {
    student: StudentUser;
    accessToken: string;
    refreshToken: string;
  }) => Promise<void>;
  updateAccessToken: (token: string) => Promise<void>;
  setDiscoveredStudents: (students: DiscoveredStudent[]) => void;
  clearDiscoveredStudents: () => void;
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isAuthenticated: false,
  isLoading: true,
  role: 'parent',
  parent: null,
  student: null,
  accessToken: null,
  deviceId: null,
  discoveredStudents: [],

  hydrate: async () => {
    try {
      const [token, refreshToken, deviceId, storedRole] = await Promise.all([
        StorageService.getAccessToken(),
        StorageService.getRefreshToken(),
        StorageService.getOrCreateDeviceId(),
        StorageService.getAppRole(),
      ]);

      if (token && refreshToken) {
        set({
          isAuthenticated: true,
          role: storedRole, // Defaults to 'parent' for all existing users!
          accessToken: token,
          deviceId,
          isLoading: false,
        });
      } else {
        set({
          isAuthenticated: false,
          role: 'parent',
          accessToken: null,
          deviceId,
          isLoading: false,
        });
      }
    } catch (error) {
      console.warn('[AuthStore] Hydration error:', error);
      set({ isAuthenticated: false, role: 'parent', isLoading: false });
    }
  },

  setSession: async ({ parent, accessToken, refreshToken, discoveredStudents = [] }) => {
    await Promise.all([
      StorageService.setAccessToken(accessToken),
      StorageService.setRefreshToken(refreshToken),
      StorageService.setAppRole('parent'),
    ]);

    set({
      isAuthenticated: true,
      role: 'parent',
      parent,
      student: null,
      accessToken,
      discoveredStudents,
    });
  },

  setStudentSession: async ({ student, accessToken, refreshToken }) => {
    await Promise.all([
      StorageService.setAccessToken(accessToken),
      StorageService.setRefreshToken(refreshToken),
      StorageService.setAppRole('student'),
    ]);

    set({
      isAuthenticated: true,
      role: 'student',
      parent: null,
      student,
      accessToken,
      discoveredStudents: [],
    });
  },

  updateAccessToken: async (token: string) => {
    await StorageService.setAccessToken(token);
    set({ accessToken: token });
  },

  setDiscoveredStudents: (students) => {
    set({ discoveredStudents: students });
  },

  clearDiscoveredStudents: () => {
    set({ discoveredStudents: [] });
  },

  logout: async () => {
    const currentRole = get().role;

    try {
      await AuthApi.logout(currentRole);
    } catch (e) {
      console.warn('[AuthStore] Backend logout request failed (proceeding with local cleanup):', e);
    }

    try {
      await StorageService.clearSession();
    } catch (e) {
      console.warn('[AuthStore] Failed to clear session storage:', e);
    }

    try {
      await NotificationService.clearBadge();
    } catch {}

    try {
      await useChildStore.getState().clearSelectedChild();
    } catch (e) {
      console.warn('[AuthStore] Failed to clear selected child state:', e);
    }

    try {
      queryClient.clear();
    } catch (e) {
      console.warn('[AuthStore] Failed to clear query client cache:', e);
    }

    set({
      isAuthenticated: false,
      role: 'parent',
      parent: null,
      student: null,
      accessToken: null,
      discoveredStudents: [],
    });
  },
}));

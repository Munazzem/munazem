/**
 * frontend/src/lib/store/offline-sync.store.ts
 *
 * Unified Zustand store for managing ALL offline synchronization state
 * (Teacher Attendance Outbox + Generic/Center Mutations Outbox + Manual Offline Mode).
 */

import { create } from 'zustand';
import { OutboxService } from '@/lib/offline/outbox.service';
import { OfflineStorageService } from '@/lib/offline/storage.service';
import { syncBatchAttendance } from '@/lib/api/attendance';
import type { SyncAttendanceRecordDTO } from '@/types/session.types';

const FORCE_OFFLINE_KEY = 'munazem_force_offline_mode';

function readInitialForceOffline(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        return window.localStorage.getItem(FORCE_OFFLINE_KEY) === '1';
    } catch {
        return false;
    }
}

interface OfflineSyncState {
    /** Total pending count across BOTH attendance outbox and generic/center mutations */
    pendingCount: number;
    pendingAttendanceCount: number;
    pendingGenericCount: number;
    isSyncing: boolean;
    failedCount: number;
    lastSyncTime: Date | null;
    /** Manual "Force Offline Mode" for basement/zero-reception venues (0ms local writes) */
    forceOfflineMode: boolean;
    setForceOfflineMode: (enabled: boolean) => void;
    refreshPendingCount: (sessionId?: string) => Promise<void>;
    triggerFullSync: () => void;
    flushQueue: (sessionId?: string, onSuccess?: () => void) => Promise<{ synced: number; failed: number }>;
}

export const useOfflineSyncStore = create<OfflineSyncState>((set, get) => ({
    pendingCount: 0,
    pendingAttendanceCount: 0,
    pendingGenericCount: 0,
    isSyncing: false,
    failedCount: 0,
    lastSyncTime: null,
    forceOfflineMode: readInitialForceOffline(),

    setForceOfflineMode: (enabled: boolean) => {
        if (typeof window !== 'undefined') {
            try {
                if (enabled) {
                    window.localStorage.setItem(FORCE_OFFLINE_KEY, '1');
                } else {
                    window.localStorage.removeItem(FORCE_OFFLINE_KEY);
                }
            } catch { }
            window.dispatchEvent(new CustomEvent('munazem:force-offline-changed', { detail: { enabled } }));
            if (!enabled && navigator.onLine) {
                window.dispatchEvent(new CustomEvent('munazem:trigger-sync'));
            }
        }
        set({ forceOfflineMode: enabled });
    },

    triggerFullSync: () => {
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('munazem:trigger-sync'));
        }
    },

    refreshPendingCount: async (sessionId?: string) => {
        const [attCount, genericPending, genericFailed] = await Promise.all([
            OutboxService.getPendingCount(sessionId),
            OfflineStorageService.getPendingGenericMutations().then((l) => l.length).catch(() => 0),
            OfflineStorageService.getFailedGenericMutations().then((l) => l.length).catch(() => 0),
        ]);
        set({
            pendingAttendanceCount: attCount,
            pendingGenericCount: genericPending,
            pendingCount: attCount + genericPending,
            failedCount: genericFailed,
        });
    },

    flushQueue: async (sessionId?: string, onSuccess?: () => void) => {
        if (get().isSyncing || get().forceOfflineMode) return { synced: 0, failed: 0 };
        if (typeof window !== 'undefined' && !navigator.onLine) {
            return { synced: 0, failed: 0 };
        }

        const pending = await OutboxService.getPendingMutations(sessionId);
        if (pending.length === 0) {
            await get().refreshPendingCount(sessionId);
            set({ isSyncing: false });
            return { synced: 0, failed: 0 };
        }

        set({ isSyncing: true });
        let totalSynced = 0;
        let totalFailed = 0;

        // Group pending mutations by sessionId
        const sessionGroups = new Map<string, typeof pending>();
        for (const item of pending) {
            const list = sessionGroups.get(item.sessionId) || [];
            list.push(item);
            sessionGroups.set(item.sessionId, list);
        }

        const CHUNK_SIZE = 25;
        for (const [sId, items] of sessionGroups.entries()) {
            if (typeof window !== 'undefined' && !navigator.onLine) break;

            for (let i = 0; i < items.length; i += CHUNK_SIZE) {
                if (typeof window !== 'undefined' && !navigator.onLine) break;

                const chunk = items.slice(i, i + CHUNK_SIZE);
                const clientMutationIds = chunk.map(c => c.clientMutationId);
                await OutboxService.markMutationsSyncing(clientMutationIds);

                const records: SyncAttendanceRecordDTO[] = chunk.map(c => ({
                    clientMutationId: c.clientMutationId,
                    ...(c.studentId ? { studentId: c.studentId } : {}),
                    ...(c.rawToken ? { rawToken: c.rawToken } : {}),
                    status: c.status,
                    isGuest: c.isGuest,
                    homeworkDone: c.homeworkDone ?? undefined,
                    scannedAt: c.scannedAt,
                    notes: c.notes,
                }));

                try {
                    const res = await syncBatchAttendance(sId, records);
                    if (res.success) {
                        await OutboxService.removeResolvedMutations(clientMutationIds);
                        totalSynced += records.length;
                    } else {
                        await OutboxService.markMutationsFailed(clientMutationIds, res.message || 'فشلت المزامنة');
                        totalFailed += records.length;
                    }
                } catch (err: any) {
                    const status = err?.response?.status;
                    const errorMsg = err?.response?.data?.message || err?.message || 'خطأ في الاتصال بالخادم';
                    await OutboxService.markMutationsFailed(clientMutationIds, errorMsg);
                    totalFailed += records.length;

                    if (status === 429 || (status >= 500 && status < 600)) {
                        break;
                    }
                }

                if (i + CHUNK_SIZE < items.length) {
                    await new Promise(r => setTimeout(r, 250));
                }
            }
        }

        await get().refreshPendingCount(sessionId);
        set({
            isSyncing: false,
            lastSyncTime: new Date(),
        });

        if (totalSynced > 0 && onSuccess) {
            onSuccess();
        }

        return { synced: totalSynced, failed: totalFailed };
    },
}));

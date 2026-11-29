/**
 * frontend/src/components/pwa/OfflineSyncWorker.tsx
 *
 * Production-grade background sync engine that:
 * 1. Uses Web Locks API (`navigator.locks`) so multiple open tabs never race or double-submit.
 * 2. Isolates mutations per logged-in user and replays each mutation with its saved `x-branch-id` & `X-Idempotency-Key`.
 * 3. Persists `localId -> realMongoId` mappings in IndexedDB across batches and tab reloads (students, sessions, groups, packages, teachers).
 * 4. Batches Center offline attendance (Gate Check-In + Class Scans + Quick Attendance) into `POST /centers/attendance/batch-sync` (chunks of 50) preserving true `scannedAt`.
 * 5. Flushes Teacher attendance outbox via `/attendance/batch-sync` (chunks of 25).
 * 6. Notifies the user if any mutation fails permanently so nothing is silently lost.
 */

'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useOfflineSyncStore } from '@/lib/store/offline-sync.store';
import { OutboxService } from '@/lib/offline/outbox.service';
import { OfflineStorageService, type GenericOfflineMutation } from '@/lib/offline/storage.service';
import { apiClient } from '@/lib/api/axios';
import { useAuthStore } from '@/lib/store/auth.store';
import { toast } from 'sonner';

function replaceLocalIdsInValue(value: any, idMap: Map<string, string>): any {
    if (value == null || idMap.size === 0) return value;
    if (typeof value === 'string') {
        if (idMap.has(value)) return idMap.get(value)!;
        let out = value;
        for (const [locId, realId] of idMap.entries()) {
            if (out.includes(locId)) {
                out = out.split(locId).join(realId);
            }
        }
        return out;
    }
    if (Array.isArray(value)) {
        return value.map((item) => replaceLocalIdsInValue(item, idMap));
    }
    if (typeof value === 'object') {
        const cloned: Record<string, any> = {};
        for (const [k, v] of Object.entries(value)) {
            cloned[k] = replaceLocalIdsInValue(v, idMap);
        }
        return cloned;
    }
    return value;
}

function isCenterBatchableAttendance(mut: GenericOfflineMutation): boolean {
    if (mut.method !== 'POST') return false;
    const url = mut.url.split('?')[0];
    return (
        url === '/centers/attendance/check-in' ||
        url === '/centers/attendance' ||
        (/^\/centers\/sessions\/[^/]+\/attendance$/.test(url))
    );
}

function toCenterBatchRecord(mut: GenericOfflineMutation, resolvedUrl: string, cleanData: any) {
    const cleanPath = resolvedUrl.split('?')[0];
    const scannedAt = cleanData?.scannedAt || cleanData?.checkInTime || mut.capturedAt || new Date(mut.createdAt).toISOString();

    if (cleanPath === '/centers/attendance/check-in') {
        return {
            clientMutationId: mut.id,
            kind: 'GATE_CHECKIN' as const,
            studentIdOrCode: cleanData?.studentIdOrCode || cleanData?.studentId,
            groupIds: cleanData?.groupIds,
            autoAttendScheduledToday: cleanData?.autoAttendScheduledToday,
            source: cleanData?.source || 'QR_SCAN',
            notes: cleanData?.notes ?? null,
            date: cleanData?.date,
            scannedAt,
        };
    }

    const sessionMatch = cleanPath.match(/^\/centers\/sessions\/([^/]+)\/attendance$/);
    if (sessionMatch) {
        return {
            clientMutationId: mut.id,
            kind: 'SESSION_SCAN' as const,
            sessionId: sessionMatch[1],
            studentIdOrCode: cleanData?.studentIdOrCode || cleanData?.studentId,
            status: cleanData?.status || 'PRESENT',
            source: cleanData?.source || 'QR_SCAN',
            notes: cleanData?.notes ?? null,
            date: cleanData?.date,
            scannedAt,
        };
    }

    return {
        clientMutationId: mut.id,
        kind: 'GROUP_ATTENDANCE' as const,
        groupId: cleanData?.groupId || cleanData?.centerGroupId,
        studentId: cleanData?.studentId,
        status: cleanData?.status || 'PRESENT',
        source: cleanData?.source || 'MANUAL',
        notes: cleanData?.notes ?? '',
        date: cleanData?.date,
        scannedAt,
    };
}

export function OfflineSyncWorker() {
    const queryClient = useQueryClient();
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const user = useAuthStore((s) => s.user);
    const flushQueue = useOfflineSyncStore((s) => s.flushQueue);
    const refreshPendingCount = useOfflineSyncStore((s) => s.refreshPendingCount);
    const isSyncingRef = useRef(false);

    useEffect(() => {
        if (!isAuthenticated) return;

        const currentUserId = user?.id || (user as any)?._id || null;

        // Prune old outbox entries on initial startup
        OutboxService.pruneOldEntries().catch(() => { });
        refreshPendingCount().catch(() => { });

        const runSyncLocked = async (isManual = false) => {
            if (typeof window === 'undefined' || !navigator.onLine || isSyncingRef.current) return;
            if (useOfflineSyncStore.getState().forceOfflineMode) return;

            const executeSync = async () => {
                if (isSyncingRef.current) return;
                try {
                    isSyncingRef.current = true;
                    useOfflineSyncStore.setState({ isSyncing: true });

                    // Load persistent local -> server ID map from IndexedDB
                    const persistedMap = await OfflineStorageService.getLocalToServerIdMap();
                    const localToServerIdMap = new Map<string, string>(Object.entries(persistedMap));

                    // 1. Flush Generic CRUD Mutations (filtered by currentUserId)
                    const genericMutations = await OfflineStorageService.getPendingGenericMutations(
                        currentUserId ? String(currentUserId) : undefined
                    );

                    let syncedMutations = 0;
                    let permanentFailures = 0;

                    if (genericMutations.length > 0) {
                        // Separate non-attendance CRUD (entities created first) from batchable Center attendance
                        const nonBatchable: GenericOfflineMutation[] = [];
                        const centerAttendanceBatch: GenericOfflineMutation[] = [];

                        for (const mut of genericMutations) {
                            if (isCenterBatchableAttendance(mut)) {
                                centerAttendanceBatch.push(mut);
                            } else {
                                nonBatchable.push(mut);
                            }
                        }

                        // 1A. Process entity creations & other CRUD first so temp IDs resolve before attendance
                        const crudBatch = nonBatchable.slice(0, 25);
                        for (const mut of crudBatch) {
                            if (!navigator.onLine || useOfflineSyncStore.getState().forceOfflineMode) break;

                            try {
                                const resolvedUrl = replaceLocalIdsInValue(mut.url, localToServerIdMap);
                                let cleanData = mut.data ? replaceLocalIdsInValue(mut.data, localToServerIdMap) : undefined;
                                const localEntityId = mut.localEntityId || cleanData?._localSessionId || cleanData?._localId;

                                if (cleanData && typeof cleanData === 'object') {
                                    delete cleanData._localSessionId;
                                    delete cleanData._localId;
                                }

                                const reqHeaders: Record<string, string> = {
                                    'x-skip-offline-adapter': 'true',
                                    'x-skip-error-toast': '1',
                                    'x-idempotency-key': mut.idempotencyKey || mut.id,
                                };
                                if (mut.branchId) {
                                    reqHeaders['x-branch-id'] = mut.branchId;
                                }

                                const res: any = await apiClient.request({
                                    url: resolvedUrl,
                                    method: mut.method,
                                    data: cleanData,
                                    headers: reqHeaders,
                                });

                                const createdId = res?.data?._id || res?._id;
                                if (localEntityId && createdId && String(localEntityId).startsWith('loc_')) {
                                    localToServerIdMap.set(String(localEntityId), String(createdId));
                                    await OfflineStorageService.saveLocalToServerId(String(localEntityId), String(createdId));

                                    // If this was a local Teacher session, migrate local attendance records
                                    if (String(localEntityId).startsWith('loc_sess_')) {
                                        const locAtt = await OfflineStorageService.getOfflineAttendanceRecords(String(localEntityId));
                                        if (locAtt.length > 0) {
                                            await OfflineStorageService.saveOfflineAttendanceRecords(
                                                locAtt.map((r: any) => ({ ...r, sessionId: createdId }))
                                            );
                                        }
                                        await OfflineStorageService.deleteOfflineSession(String(localEntityId));
                                        if (res?.data) {
                                            await OfflineStorageService.saveOneOfflineSession(res.data);
                                        }
                                        if (window.location.pathname === `/sessions/${localEntityId}`) {
                                            window.history.replaceState(null, '', `/sessions/${createdId}`);
                                        }
                                    }
                                } else if (resolvedUrl === '/sessions/generate/today' && mut.method === 'POST') {
                                    try {
                                        const now = new Date();
                                        const todayStr = [
                                            now.getFullYear(),
                                            String(now.getMonth() + 1).padStart(2, '0'),
                                            String(now.getDate()).padStart(2, '0'),
                                        ].join('-');
                                        const localSessions = await OfflineStorageService.getOfflineSessions({ date: todayStr });
                                        const localGenerated = localSessions.filter((s: any) => s._id?.toString().startsWith('loc_sess_'));
                                        if (localGenerated.length > 0) {
                                            const serverSessionsRes: any = await apiClient.get('/sessions', {
                                                params: { date: todayStr, limit: 500 },
                                                headers: { 'x-skip-offline-adapter': 'true', 'x-skip-error-toast': '1' },
                                            });
                                            const serverSessions: any[] = serverSessionsRes?.data?.data || serverSessionsRes?.data || [];
                                            for (const locSess of localGenerated) {
                                                const locGid = (typeof locSess.groupId === 'object' ? locSess.groupId?._id : locSess.groupId)?.toString();
                                                const matchedServer = serverSessions.find((srv: any) => {
                                                    const srvGid = (typeof srv.groupId === 'object' ? srv.groupId?._id : srv.groupId)?.toString();
                                                    return srvGid === locGid && (srv.startTime === locSess.startTime || !locSess.startTime);
                                                });
                                                if (matchedServer?._id) {
                                                    localToServerIdMap.set(locSess._id, matchedServer._id);
                                                    await OfflineStorageService.saveLocalToServerId(locSess._id, matchedServer._id);
                                                    const locAtt = await OfflineStorageService.getOfflineAttendanceRecords(locSess._id);
                                                    if (locAtt.length > 0) {
                                                        await OfflineStorageService.saveOfflineAttendanceRecords(
                                                            locAtt.map((r: any) => ({ ...r, sessionId: matchedServer._id }))
                                                        );
                                                    }
                                                    await OfflineStorageService.deleteOfflineSession(locSess._id);
                                                    if (window.location.pathname === `/sessions/${locSess._id}`) {
                                                        window.history.replaceState(null, '', `/sessions/${matchedServer._id}`);
                                                    }
                                                }
                                            }
                                            if (serverSessions.length > 0) {
                                                await OfflineStorageService.saveOfflineSessions(serverSessions);
                                            }
                                        }
                                    } catch { }
                                }

                                await OfflineStorageService.removeGenericMutation(mut.id);
                                syncedMutations++;
                                await new Promise((r) => setTimeout(r, 200));
                            } catch (err: any) {
                                const status = err?.response?.status;
                                const errMsg = err?.response?.data?.message || err?.message || 'فشل المزامنة';
                                if (status === 409 && err?.response?.data?.code !== 'IDEMPOTENCY_IN_PROGRESS') {
                                    await OfflineStorageService.removeGenericMutation(mut.id);
                                    continue;
                                }
                                const isPermanentError = status === 400 || status === 404 || status === 422;
                                if (isPermanentError) permanentFailures++;
                                console.error('[OfflineSyncWorker] Failed to sync mutation:', mut, err);
                                await OfflineStorageService.markGenericMutationFailed(mut.id, errMsg, isPermanentError);

                                if (status === 429 || (status >= 500 && status < 600) || !status) {
                                    break;
                                }
                            }
                        }

                        // 1B. Batch-Sync Center Attendance grouped by branchId (chunks of 50!)
                        if (centerAttendanceBatch.length > 0 && navigator.onLine && !useOfflineSyncStore.getState().forceOfflineMode) {
                            const byBranch = new Map<string, GenericOfflineMutation[]>();
                            for (const mut of centerAttendanceBatch) {
                                const bKey = mut.branchId || '__default__';
                                const list = byBranch.get(bKey) || [];
                                list.push(mut);
                                byBranch.set(bKey, list);
                            }

                            const CHUNK_SIZE = 50;
                            for (const [bKey, list] of byBranch.entries()) {
                                for (let i = 0; i < list.length; i += CHUNK_SIZE) {
                                    if (!navigator.onLine || useOfflineSyncStore.getState().forceOfflineMode) break;
                                    const chunk = list.slice(i, i + CHUNK_SIZE);
                                    const records = chunk.map((mut) => {
                                        const resolvedUrl = replaceLocalIdsInValue(mut.url, localToServerIdMap);
                                        const cleanData = mut.data ? replaceLocalIdsInValue(mut.data, localToServerIdMap) : {};
                                        return toCenterBatchRecord(mut, resolvedUrl, cleanData);
                                    });

                                    const reqHeaders: Record<string, string> = {
                                        'x-skip-offline-adapter': 'true',
                                        'x-skip-error-toast': '1',
                                    };
                                    if (bKey !== '__default__') {
                                        reqHeaders['x-branch-id'] = bKey;
                                    }

                                    try {
                                        const res: any = await apiClient.post(
                                            '/centers/attendance/batch-sync',
                                            { records },
                                            { headers: reqHeaders }
                                        );
                                        const results: Array<{ clientMutationId: string; ok: boolean; error?: string }> =
                                            res?.data?.results || [];
                                        const resultMap = new Map(results.map((r) => [r.clientMutationId, r]));

                                        for (const mut of chunk) {
                                            const r = resultMap.get(mut.id);
                                            if (!r || r.ok) {
                                                await OfflineStorageService.removeGenericMutation(mut.id);
                                                syncedMutations++;
                                            } else {
                                                await OfflineStorageService.markGenericMutationFailed(mut.id, r.error, false);
                                            }
                                        }
                                    } catch (err: any) {
                                        const status = err?.response?.status;
                                        if (status === 429 || (status >= 500 && status < 600) || !status) {
                                            break;
                                        }
                                        for (const mut of chunk) {
                                            await OfflineStorageService.markGenericMutationFailed(
                                                mut.id,
                                                err?.response?.data?.message || err?.message,
                                                false
                                            );
                                        }
                                    }
                                }
                            }
                        }

                        if (syncedMutations > 0) {
                            toast.success(`تمت مزامنة ${syncedMutations} عملية مع الخادم بنجاح`);
                            await queryClient.invalidateQueries();
                            await queryClient.refetchQueries({ type: 'active' });
                            window.dispatchEvent(new CustomEvent('munazem:offline-transaction-recorded'));
                        }
                        if (permanentFailures > 0) {
                            toast.warning(`تعذر مزامنة ${permanentFailures} عملية بسبب بيانات غير صالحة — يمكنك مراجعتها من لوحة الأوفلاين`, {
                                duration: 6000,
                            });
                        }
                    }

                    // 2. Flush Teacher Attendance Outbox (remapping any local session/student IDs first)
                    const pendingOutbox = await OutboxService.getPendingMutations();
                    for (const item of pendingOutbox) {
                        let mappedSessionId = localToServerIdMap.get(item.sessionId);
                        const mappedStudentId = item.studentId ? localToServerIdMap.get(item.studentId) : undefined;

                        if (!mappedSessionId && item.sessionId?.toString().startsWith('loc_sess_')) {
                            try {
                                const locSess = await OfflineStorageService.getOfflineSessionById(item.sessionId);
                                const locGid = (typeof locSess?.groupId === 'object' ? locSess?.groupId?._id : locSess?.groupId)?.toString();
                                const locDate = typeof locSess?.date === 'string' ? locSess.date.split('T')[0] : new Date().toISOString().split('T')[0];
                                if (locGid) {
                                    const srvRes: any = await apiClient.get('/sessions', {
                                        params: { groupId: locGid, date: locDate, limit: 50 },
                                        headers: { 'x-skip-offline-adapter': 'true', 'x-skip-error-toast': '1' },
                                    });
                                    const srvList: any[] = srvRes?.data?.data || srvRes?.data || [];
                                    const foundSrv = srvList.find((s: any) => s.startTime === locSess?.startTime) || srvList[0];
                                    if (foundSrv?._id) {
                                        mappedSessionId = foundSrv._id;
                                    } else {
                                        const createdRes: any = await apiClient.post(
                                            '/sessions',
                                            { groupId: locGid, date: locDate, startTime: locSess?.startTime || '12:00' },
                                            { headers: { 'x-skip-offline-adapter': 'true', 'x-skip-error-toast': '1' } }
                                        );
                                        mappedSessionId = createdRes?.data?._id || createdRes?._id;
                                    }
                                    if (mappedSessionId) {
                                        localToServerIdMap.set(item.sessionId, mappedSessionId);
                                        await OfflineStorageService.saveLocalToServerId(item.sessionId, mappedSessionId);
                                        const locAtt = await OfflineStorageService.getOfflineAttendanceRecords(item.sessionId);
                                        if (locAtt.length > 0) {
                                            await OfflineStorageService.saveOfflineAttendanceRecords(
                                                locAtt.map((r: any) => ({ ...r, sessionId: mappedSessionId }))
                                            );
                                        }
                                        await OfflineStorageService.deleteOfflineSession(item.sessionId);
                                    }
                                }
                            } catch { }
                        }

                        if (mappedSessionId || mappedStudentId) {
                            await OutboxService.updateMutation(item.clientMutationId, {
                                ...(mappedSessionId ? { sessionId: mappedSessionId } : {}),
                                ...(mappedStudentId ? { studentId: mappedStudentId } : {}),
                            });
                        }
                    }

                    const currentPending = await OutboxService.getPendingCount();
                    if (currentPending > 0) {
                        const { synced } = await flushQueue(undefined, () => {
                            queryClient.invalidateQueries({ queryKey: ['attendance'] });
                        });
                        if (synced > 0) {
                            toast.success(`تمت مزامنة ${synced} سجل حضور معلق مع السيرفر بنجاح`);
                            await queryClient.invalidateQueries({ queryKey: ['attendance'] });
                            await queryClient.invalidateQueries({ queryKey: ['sessions'] });
                            await queryClient.refetchQueries({ type: 'active' });
                        }
                    }

                    // 3. Clean up any synced temporary local records
                    await OfflineStorageService.purgeSyncedLocalRecords();
                    await refreshPendingCount();

                    if (isManual && syncedMutations === 0 && currentPending === 0) {
                        toast.info('جميع البيانات متزامنة بالكامل مع الخادم');
                    }
                } catch (err) {
                    console.error('[OfflineSyncWorker] Sync loop error:', err);
                } finally {
                    isSyncingRef.current = false;
                    useOfflineSyncStore.setState({ isSyncing: false });
                }
            };

            // Multi-tab mutex via Web Locks API (prevents 2 tabs from double-flushing)
            const navLocks = (navigator as any)?.locks;
            if (navLocks && typeof navLocks.request === 'function') {
                await navLocks.request('munazem_offline_sync_lock', { ifAvailable: true }, async (lock: any) => {
                    if (!lock) return; // Another tab is already syncing
                    await executeSync();
                });
            } else {
                await executeSync();
            }
        };

        let onlineTimer: ReturnType<typeof setTimeout> | null = null;
        const handleOnline = () => {
            if (onlineTimer) clearTimeout(onlineTimer);
            onlineTimer = setTimeout(() => {
                runSyncLocked(false);
            }, 500);
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                refreshPendingCount().catch(() => { });
                runSyncLocked(false);
            }
        };

        const handleOutboxChanged = () => {
            refreshPendingCount().catch(() => { });
        };

        const handleManualTrigger = () => {
            runSyncLocked(true);
        };

        window.addEventListener('online', handleOnline);
        window.addEventListener('munazem:outbox-changed', handleOutboxChanged);
        window.addEventListener('munazem:trigger-sync', handleManualTrigger);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        const intervalId = setInterval(() => {
            runSyncLocked(false);
        }, 20000);

        return () => {
            if (onlineTimer) clearTimeout(onlineTimer);
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('munazem:outbox-changed', handleOutboxChanged);
            window.removeEventListener('munazem:trigger-sync', handleManualTrigger);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            clearInterval(intervalId);
        };
    }, [isAuthenticated, user, flushQueue, refreshPendingCount, queryClient]);

    return null;
}

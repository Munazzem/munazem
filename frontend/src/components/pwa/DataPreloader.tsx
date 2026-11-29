/**
 * frontend/src/components/pwa/DataPreloader.tsx
 *
 * Proactive dataset preloader that caches vital entities:
 * - Groups
 * - Students (ALL pages — no 1000 cap)
 * - Student Comprehensive Reports (Profiles, Attendance, Payments, Debts, Exam Grades)
 * - Sessions
 * - Exams & Exam Results
 * - Daily Summary & Financial Ledgers
 * into IndexedDB & React Query cache so teachers and staff can access
 * their entire workspace completely offline.
 *
 * FIXES:
 * 1. Cross-tenant cache protection: detects user ID mismatch and purges stale data
 * 2. Paginated student fetching: loops pages instead of single limit:1000 call
 * 3. Mobile-safe operation: each store cleared separately, no large IDB transactions
 * 4. Reduced stale window: 10 min instead of 15 to catch fresher account switches
 */

'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Cookies from 'js-cookie';
import { useAuthStore } from '@/lib/store/auth.store';
import { fetchGroups } from '@/lib/api/groups';
import { fetchStudents } from '@/lib/api/students';
import { fetchSessions } from '@/lib/api/sessions';
import { getSessionAttendance } from '@/lib/api/attendance';
import { fetchExams, getExamResults } from '@/lib/api/exams';
import { fetchDailySummary, fetchOfflineReportsBundle } from '@/lib/api/reports';
import { getDailyLedger, getMonthlyLedger, getPriceSettings } from '@/lib/api/payments';
import { fetchNotebooks, fetchReservations } from '@/lib/api/notebooks';
import { fetchUsers } from '@/lib/api/users';
import { apiClient } from '@/lib/api/axios';
import { getCairoDateString, getCairoYearMonth } from '@/lib/utils/formatters';
import {
    fetchMyCenters,
    fetchCenterTeachers,
    fetchCenterPackages,
    fetchCenterGroups,
    fetchCenterStudents,
    fetchCenterEnrollments,
    fetchCenterSupervisors,
    fetchDailyCheckIns,
    fetchCenterDailyTally,
    fetchCenterFinancialSummary,
} from '@/lib/api/centers';
import { OfflineStorageService } from '@/lib/offline/storage.service';
import { QK } from '@/lib/query-keys';
import { toast } from 'sonner';

/** Page size for paginated student preloading */
const STUDENT_PRELOAD_PAGE_SIZE = 200;
/** Maximum pages to fetch (safety cap: 200 * 30 = 6,000 students) */
const STUDENT_MAX_PAGES = 30;
/** Cache stale window: 10 minutes */
const CACHE_STALE_MS = 10 * 60 * 1000;

export function DataPreloader() {
    const queryClient = useQueryClient();
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const user = useAuthStore((s) => s.user);
    const isPreloadingRef = useRef(false);

    useEffect(() => {
        const token = Cookies.get('token');
        if (!isAuthenticated && !token) return;

        // Determine user workspace type
        const isTeacherRole = user && ['teacher', 'assistant'].includes(user.role);
        const isCenterRole = user && ['centerOwner', 'centerSupervisor'].includes(user.role);

        if (!isTeacherRole && !isCenterRole) {
            return;
        }

        const today = getCairoDateString();
        const { year: currentYear, month: currentMonth } = getCairoYearMonth();

        // ── Cross-Tenant Guard ─────────────────────────────────────────────────
        /**
         * Checks if the current logged-in user matches the user who last populated
         * the IndexedDB cache. If different, wipes ALL cached data before loading.
         * This prevents Teacher A's 1,400 students showing in Teacher B's account.
         */
        const checkAndClearCrossUserCache = async (): Promise<boolean> => {
            try {
                const currentUserId = user?.id || (user as any)?._id;
                if (!currentUserId) return false;

                const cachedUserId = await OfflineStorageService.getCurrentUserId();

                if (cachedUserId && cachedUserId !== String(currentUserId)) {
                    console.warn(
                        `[DataPreloader] ⚠️ Cross-tenant cache detected! Cached: ${cachedUserId}, Current: ${currentUserId}. Purging...`
                    );
                    // Purge all cached data but preserve outbox mutations in case they belong to this session
                    await OfflineStorageService.clearAllOfflineData(true);
                    // Also invalidate all React Query cache
                    queryClient.removeQueries();
                    console.log('[DataPreloader] ✅ Cross-tenant cache purged.');
                    return true; // was dirty
                }
                return false;
            } catch (err) {
                console.warn('[DataPreloader] Cross-tenant check failed:', err);
                return false;
            }
        };

        // ── Teacher/Assistant: Warm local IndexedDB → React Query ──────────────
        const warmLocalCache = async (forceOverwrite = false) => {
            const setCache = (key: readonly unknown[], value: unknown) => {
                if (forceOverwrite || queryClient.getQueryData(key) === undefined) {
                    queryClient.setQueryData(key, value);
                }
            };

            try {
                const [
                    localGroups,
                    localStudents,
                    localSessions,
                    localExams,
                    localDailySummary,
                    localDailyLedger,
                    localPrices,
                    localNotebooks,
                    localReservations,
                    localUsers,
                    localDashboardStats,
                    localUnpaidStudents,
                ] = await Promise.all([
                    OfflineStorageService.getOfflineGroups(),
                    OfflineStorageService.getOfflineStudents(),
                    OfflineStorageService.getOfflineSessions(),
                    OfflineStorageService.getOfflineExams(),
                    OfflineStorageService.getDailySummary(today),
                    OfflineStorageService.getDailyLedger(today),
                    OfflineStorageService.getPriceSettings(),
                    OfflineStorageService.getOfflineNotebooks(),
                    OfflineStorageService.getOfflineReservations(),
                    OfflineStorageService.getOfflineUsers(),
                    OfflineStorageService.getOfflineDashboardStats(),
                    OfflineStorageService.getOfflineUnpaidStudents(),
                ]);

                if (localNotebooks.length > 0) {
                    const nbPayload = {
                        data: localNotebooks,
                        pagination: { total: localNotebooks.length, page: 1, limit: 100, totalPages: 1 },
                    };
                    setCache(['notebooks'], nbPayload);
                    setCache(['notebooks', { page: 1, limit: 20, search: '', gradeLevel: undefined }], nbPayload);
                    setCache(['notebooks', { page: 1, limit: 20, search: '', gradeLevel: '' }], nbPayload);
                }

                if (localReservations.length > 0) {
                    const resvPayload = {
                        data: localReservations,
                        pagination: { total: localReservations.length, page: 1, limit: 100, totalPages: 1 },
                    };
                    setCache(QK.notebooks.reservations(), resvPayload);
                    setCache(QK.notebooks.reservations(''), resvPayload);
                }

                if (localUsers.length > 0 && user?.role === 'teacher') {
                    const assistantsList = localUsers.filter((u: any) => u.role === 'assistant');
                    setCache(['assistants', ''], { data: assistantsList });
                    setCache(['assistants', undefined], { data: assistantsList });
                    setCache(['assistants'], { data: assistantsList });
                    setCache(['users'], { data: localUsers });
                }

                if (localGroups.length > 0) {
                    const groupsPayload = {
                        data: localGroups,
                        pagination: { total: localGroups.length, page: 1, limit: 100, totalPages: 1 },
                    };
                    setCache(QK.groups.list({ limit: 100 }), groupsPayload);
                    setCache(['groups'], groupsPayload);
                }

                if (localStudents.length > 0) {
                    const studentsPayload = {
                        data: localStudents,
                        pagination: { total: localStudents.length, page: 1, limit: localStudents.length, totalPages: 1 },
                    };
                    setCache(QK.students.list({ limit: 1000 }), studentsPayload);

                    for (const st of localStudents) {
                        setCache(QK.students.detail(st._id), st);
                    }
                }

                if (localSessions.length > 0) {
                    const sessionsPayload = {
                        data: localSessions,
                        pagination: { total: localSessions.length, page: 1, limit: 200, totalPages: 1 },
                    };
                    setCache(QK.sessions.list({ limit: 200 }), sessionsPayload);
                    setCache(QK.sessions.list({}), sessionsPayload);

                    const todaySessions = localSessions.filter((s: any) =>
                        typeof s.date === 'string' && s.date.startsWith(today)
                    );
                    setCache(['sessions-today', today], {
                        data: todaySessions,
                        pagination: { total: todaySessions.length, page: 1, limit: 50, totalPages: 1 },
                    });

                    for (const sess of localSessions) {
                        setCache(QK.sessions.detail(sess._id), sess);
                    }
                }

                if (localExams.length > 0) {
                    setCache(['exams', { page: 1, limit: 20, status: '', gradeLevel: '' }], {
                        data: localExams.slice(0, 20),
                        pagination: { page: 1, limit: 20, total: localExams.length, totalPages: Math.ceil(localExams.length / 20) || 1 },
                    });

                    for (const ex of localExams) {
                        setCache(['exam', ex._id], ex);
                        const results = await OfflineStorageService.getOfflineExamResults(ex._id).catch(() => null);
                        if (results) {
                            setCache(['exam-results', ex._id], results);
                        }
                    }
                }

                if (localDashboardStats) {
                    setCache(['dashboardSummary'], localDashboardStats);
                    setCache(['dashboard-stats'], localDashboardStats);
                }

                if (localUnpaidStudents) {
                    setCache(['unpaid-students'], localUnpaidStudents);
                    setCache(['unpaid-count'], localUnpaidStudents);
                    setCache(['unpaid-list'], localUnpaidStudents);
                }

                if (localDailySummary) {
                    setCache(['dailySummary'], localDailySummary);
                    setCache(['daily-summary', today], localDailySummary);
                }
                if (localDailyLedger) {
                    setCache(QK.payments.dailyLedger(today), localDailyLedger);
                }
                if (localPrices) {
                    setCache(QK.payments.priceSettings, localPrices);
                }
            } catch (err) {
                console.warn('[DataPreloader] Local cache warmup warning:', err);
            }
        };

        /**
         * Fetch ALL students using pagination to overcome the backend's per-request cap.
         * Saves each page batch IMMEDIATELY to IndexedDB and generates baseline profile reports,
         * ensuring data is safe locally even if interrupted.
         */
        const fetchAllStudentsPaginated = async (): Promise<any[]> => {
            const allStudents: any[] = [];
            let currentPage = 1;
            let hasMore = true;

            while (hasMore && currentPage <= STUDENT_MAX_PAGES) {
                try {
                    const pageRes = await fetchStudents({
                        page: currentPage,
                        limit: STUDENT_PRELOAD_PAGE_SIZE,
                    });
                    const pageData = pageRes?.data ?? [];
                    if (pageData.length > 0) {
                        // Immediately persist this chunk into IndexedDB + generate baseline profile reports
                        await OfflineStorageService.saveOfflineStudents(pageData);
                        allStudents.push(...pageData);
                    }

                    const pagination = pageRes?.pagination;
                    if (pagination && currentPage < pagination.totalPages) {
                        currentPage++;
                    } else {
                        hasMore = false;
                    }

                    // Brief pause between pages to be kind to server
                    if (hasMore) {
                        await new Promise(r => setTimeout(r, 100));
                    }
                } catch (pageErr) {
                    console.warn(`[DataPreloader] Student page ${currentPage} fetch failed:`, pageErr);
                    hasMore = false;
                }
            }

            console.log(`[DataPreloader] Fetched & saved ${allStudents.length} students across ${currentPage - 1 || 1} page(s).`);
            return allStudents;
        };

        const performPreload = async (isManual = false) => {
            if (typeof window === 'undefined' || isPreloadingRef.current) return;

            // ── Step 0: Cross-Tenant Protection ───────────────────────────────
            const wasDirty = await checkAndClearCrossUserCache();

            // ── Step 1: Instantly seed React Query from local IndexedDB (both offline & online!) ───
            if (!wasDirty) {
                await warmLocalCache(!navigator.onLine);
            }

            // Cannot fetch from server if completely offline
            if (!navigator.onLine) return;

            const stats = await OfflineStorageService.getOfflineStorageStats().catch(() => null);
            const isCacheEmpty = !stats ||
                stats.studentsCount === 0 ||
                stats.groupsCount === 0 ||
                stats.sessionsCount === 0;
            const now = Date.now();
            const lastPreload = stats?.lastPreloadAt || 0;
            const isStale = (now - lastPreload) > CACHE_STALE_MS;

            // If not manual, not empty, and cache is fresh, skip background refetch
            if (!isManual && !isCacheEmpty && !isStale && !wasDirty) {
                return;
            }

            try {
                isPreloadingRef.current = true;
                const toastId = 'offline-dataset-preload';

                if (isManual) {
                    toast.loading('جاري تحميل وتجهيز كافة البيانات للعمل دون إنترنت...', { id: toastId });
                }

                console.log('📦 [DataPreloader] Downloading workspace dataset (3-Tier Mobile-Optimized Pipeline)...');

                // ══════════════════════════════════════════════════════════════
                // TIER 1: Critical Core (Parallel Groups + Sessions + Dashboard + Daily Summary + Students)
                // ══════════════════════════════════════════════════════════════
                let allGroups: any[] = [];
                let allSessions: any[] = [];
                let allStudents: any[] = [];

                const [groupsSettled, sessionsSettled, dashboardSettled, dailySummarySettled] = await Promise.allSettled([
                    fetchGroups({ limit: 100 }),
                    fetchSessions({ limit: 200 }),
                    apiClient.get('/reports/dashboard'),
                    fetchDailySummary(today),
                ]);

                if (groupsSettled.status === 'fulfilled' && groupsSettled.value?.data) {
                    allGroups = groupsSettled.value.data;
                    if (allGroups.length > 0) {
                        await OfflineStorageService.saveOfflineGroups(allGroups);
                        queryClient.invalidateQueries({ queryKey: QK.groups.all });
                    }
                }

                if (sessionsSettled.status === 'fulfilled' && sessionsSettled.value?.data) {
                    allSessions = sessionsSettled.value.data;
                    if (allSessions.length > 0) {
                        await OfflineStorageService.saveOfflineSessions(allSessions);
                        queryClient.invalidateQueries({ queryKey: QK.sessions.all });
                    }
                }

                if (dashboardSettled.status === 'fulfilled') {
                    const dashData = (dashboardSettled.value as any)?.data ?? dashboardSettled.value;
                    if (dashData) {
                        await OfflineStorageService.saveOfflineDashboardStats(dashData);
                        queryClient.setQueryData(['dashboardSummary'], dashData);
                        queryClient.setQueryData(['dashboard-stats'], dashData);
                    }
                }

                if (dailySummarySettled.status === 'fulfilled' && dailySummarySettled.value) {
                    await OfflineStorageService.saveDailySummary(today, dailySummarySettled.value);
                    queryClient.setQueryData(['dailySummary'], dailySummarySettled.value);
                    queryClient.setQueryData(['daily-summary', today], dailySummarySettled.value);
                }

                // Fetch & Store Students (paginated)
                try {
                    allStudents = await fetchAllStudentsPaginated();
                    if (allStudents.length > 0) {
                        queryClient.invalidateQueries({ queryKey: QK.students.all });
                    }
                } catch (e) {
                    console.warn('[DataPreloader] Students fetch failed:', e);
                }

                // Mark cache owner & initial preload timestamp immediately after Tier 1
                const currentUserId = user?.id || (user as any)?._id;
                if (currentUserId) {
                    await OfflineStorageService.setCurrentUserId(String(currentUserId));
                }
                await OfflineStorageService.setLastPreloadTime(Date.now());

                // ══════════════════════════════════════════════════════════════
                // TIER 2: Operational Data (Today's Session Attendance, Financials, Notebooks, Exams List, Users)
                // ══════════════════════════════════════════════════════════════

                // 2A. Preload Attendance Records for Today's Sessions & IN_PROGRESS Sessions (up to 15 most recent)
                try {
                    const prioritySessions = allSessions
                        .filter((s: any) =>
                            s.status === 'IN_PROGRESS' ||
                            (typeof s.date === 'string' && s.date.startsWith(today))
                        )
                        .slice(0, 15);

                    const attBatchSize = 3;
                    for (let i = 0; i < prioritySessions.length; i += attBatchSize) {
                        const batch = prioritySessions.slice(i, i + attBatchSize);
                        await Promise.allSettled(
                            batch.map(async (sess: any) => {
                                try {
                                    const records = await getSessionAttendance(sess._id);
                                    if (Array.isArray(records) && records.length > 0) {
                                        await OfflineStorageService.saveOfflineAttendanceRecords(records);
                                        queryClient.setQueryData(QK.attendance.bySession(sess._id), records);
                                    }
                                } catch {}
                            })
                        );
                    }
                } catch (e) {
                    console.warn('[DataPreloader] Priority session attendance preload warning:', e);
                }

                // 2B. Financials, Unpaid Students, Notebooks, Reservations, Users
                let allNotebooks: any[] = [];
                let allUsers: any[] = [];

                try {
                    const isTeacher = user?.role === 'teacher';
                    const tier2Promises: Promise<any>[] = [
                        getDailyLedger(today),
                        getPriceSettings(),
                        apiClient.get('/reports/unpaid-students?includeList=true'),
                        fetchNotebooks({ limit: 500 }),
                        fetchReservations({ status: 'PENDING', limit: 200 }),
                    ];
                    if (isTeacher) {
                        tier2Promises.push(getMonthlyLedger(currentYear, currentMonth));
                        tier2Promises.push(fetchUsers());
                    }

                    const settledTier2 = await Promise.allSettled(tier2Promises);
                    const dailyLedgerRes = settledTier2[0];
                    const pricesRes = settledTier2[1];
                    const unpaidRes = settledTier2[2];
                    const notebooksRes = settledTier2[3];
                    const reservationsRes = settledTier2[4];
                    const monthlyLedgerRes = isTeacher ? settledTier2[5] : undefined;
                    const usersRes = isTeacher ? settledTier2[6] : undefined;

                    if (dailyLedgerRes?.status === 'fulfilled' && dailyLedgerRes.value) {
                        await OfflineStorageService.saveDailyLedger(today, dailyLedgerRes.value);
                        queryClient.setQueryData(QK.payments.dailyLedger(today), dailyLedgerRes.value);
                    }
                    if (pricesRes?.status === 'fulfilled' && pricesRes.value) {
                        await OfflineStorageService.savePriceSettings(pricesRes.value);
                        queryClient.setQueryData(QK.payments.priceSettings, pricesRes.value);
                    }
                    if (unpaidRes?.status === 'fulfilled') {
                        const unpaidData = (unpaidRes.value as any)?.data ?? unpaidRes.value;
                        if (unpaidData) {
                            await OfflineStorageService.saveOfflineUnpaidStudents(unpaidData);
                            queryClient.setQueryData(['unpaid-students'], unpaidData);
                            queryClient.setQueryData(['unpaid-count'], unpaidData);
                            queryClient.setQueryData(['unpaid-list'], unpaidData);
                        }
                    }
                    if (notebooksRes?.status === 'fulfilled' && notebooksRes.value) {
                        allNotebooks = Array.isArray((notebooksRes.value as any)?.data)
                            ? (notebooksRes.value as any).data
                            : Array.isArray(notebooksRes.value)
                            ? notebooksRes.value
                            : [];
                        if (allNotebooks.length > 0) {
                            await OfflineStorageService.saveOfflineNotebooks(allNotebooks);
                            const nbPayload = { data: allNotebooks, pagination: { total: allNotebooks.length, page: 1, limit: 100, totalPages: 1 } };
                            queryClient.setQueryData(['notebooks'], nbPayload);
                            queryClient.setQueryData(['notebooks', { page: 1, limit: 20, search: '', gradeLevel: undefined }], nbPayload);
                            queryClient.setQueryData(['notebooks', { page: 1, limit: 20, search: '', gradeLevel: '' }], nbPayload);
                        }
                    }
                    if (reservationsRes?.status === 'fulfilled' && reservationsRes.value) {
                        const resvs = (reservationsRes.value as any)?.data || [];
                        if (resvs.length > 0) {
                            await OfflineStorageService.saveOfflineReservations(resvs);
                            const resvPayload = { data: resvs, pagination: { total: resvs.length, page: 1, limit: 100, totalPages: 1 } };
                            queryClient.setQueryData(QK.notebooks.reservations(), resvPayload);
                            queryClient.setQueryData(QK.notebooks.reservations(''), resvPayload);
                        }
                    }
                    if (monthlyLedgerRes?.status === 'fulfilled' && monthlyLedgerRes.value) {
                        await OfflineStorageService.saveMonthlyLedger(currentYear, currentMonth, monthlyLedgerRes.value);
                        queryClient.setQueryData(QK.payments.monthlyLedger(currentYear, currentMonth), monthlyLedgerRes.value);
                    }
                    if (usersRes?.status === 'fulfilled' && usersRes.value) {
                        allUsers = Array.isArray((usersRes.value as any)?.data)
                            ? (usersRes.value as any).data
                            : Array.isArray(usersRes.value)
                            ? usersRes.value
                            : [];
                        if (allUsers.length > 0) {
                            await OfflineStorageService.saveOfflineUsers(allUsers);
                            const assistantsList = allUsers.filter((u: any) => u.role === 'assistant');
                            queryClient.setQueryData(['assistants', ''], { data: assistantsList });
                            queryClient.setQueryData(['assistants', undefined], { data: assistantsList });
                            queryClient.setQueryData(['assistants'], { data: assistantsList });
                            queryClient.setQueryData(['users'], { data: allUsers });
                        }
                    }
                } catch (e) {
                    console.warn('[DataPreloader] Tier 2 operational fetch warning:', e);
                }

                // ══════════════════════════════════════════════════════════════
                // TIER 3: Throttled Background Data (Exams & Results in batches of 3 + Student Reports Bundle)
                // ══════════════════════════════════════════════════════════════
                try {
                    const examsRes = await fetchExams({ page: 1, limit: 100 });
                    const allExams = examsRes?.data ?? [];
                    if (allExams.length > 0) {
                        await OfflineStorageService.saveOfflineExams(allExams);
                        queryClient.invalidateQueries({ queryKey: ['exams'] });

                        // Fetch exam results in small batches of 3 to avoid saturating mobile TCP connections
                        const examBatchSize = 3;
                        for (let i = 0; i < allExams.length; i += examBatchSize) {
                            if (!navigator.onLine) break;
                            const batch = allExams.slice(i, i + examBatchSize);
                            await Promise.allSettled(
                                batch.map(async (exam: any) => {
                                    try {
                                        const results = await getExamResults(exam._id);
                                        if (results) {
                                            await OfflineStorageService.saveOfflineExamResults(exam._id, results);
                                        }
                                    } catch {}
                                })
                            );
                        }
                    }
                } catch (e) {
                    console.warn('[DataPreloader] Exams fetch warning:', e);
                }

                // Finally, preload comprehensive student reports bundle in background
                try {
                    if (navigator.onLine) {
                        const bundleRes = await fetchOfflineReportsBundle();
                        const bundleReports = bundleRes?.reports ?? [];
                        if (bundleReports.length > 0) {
                            await OfflineStorageService.saveOfflineStudentReportsBundle(bundleReports);
                        }
                    }
                } catch (e) {
                    console.warn('[DataPreloader] Offline reports bundle fetch warning:', e);
                }

                await OfflineStorageService.setLastPreloadTime(Date.now());

                if (isManual) {
                    toast.success('تم تجهيز كافة البيانات للعمل دون إنترنت بنجاح!', {
                        id: toastId,
                        description: `تم حفظ ${allStudents.length} طالب، ${allSessions.length} حصة، ${allNotebooks.length} مذكرة، والماليات محلياً.`,
                        duration: 4000,
                    });
                }
                console.log(`✅ [DataPreloader] Offline storage primed with ${allStudents.length} students, ${allSessions.length} sessions, ${allNotebooks.length} notebooks, and financials.`);
            } catch (err) {
                console.warn('[DataPreloader] Background preload error:', err);
            } finally {
                isPreloadingRef.current = false;
            }
        };

        // ── Center Owner/Supervisor Preload Pipeline ───────────────────────────

        const warmLocalCenterCache = async () => {
            try {
                const [
                    localCenters,
                    localTeachers,
                    localPackages,
                    localGroups,
                    localStudentsRes,
                    localEnrollments,
                    localCheckIns,
                    localDailyTally,
                    localFinancials,
                    localSupervisors,
                ] = await Promise.all([
                    OfflineStorageService.getOfflineCenters(),
                    OfflineStorageService.getOfflineCenterTeachers(),
                    OfflineStorageService.getOfflineCenterPackages(),
                    OfflineStorageService.getOfflineCenterGroups(),
                    OfflineStorageService.getOfflineCenterStudents(),
                    OfflineStorageService.getOfflineCenterEnrollments(),
                    OfflineStorageService.getOfflineCenterCheckIns({ date: today }),
                    OfflineStorageService.getOfflineCenterDailyTally(today),
                    OfflineStorageService.getOfflineCenterFinancialSummary(),
                    OfflineStorageService.getOfflineCenterSupervisors(),
                ]);

                if (localCenters.length > 0) {
                    queryClient.setQueryData(['center', 'my-centers'], localCenters);
                }
                if (localTeachers.length > 0) {
                    queryClient.setQueryData(['center', 'teachers'], localTeachers);
                    queryClient.setQueryData(['center', 'teachers', ''], localTeachers);
                }
                if (localPackages.length > 0) {
                    queryClient.setQueryData(['center', 'packages'], localPackages);
                }
                if (localGroups.length > 0) {
                    queryClient.setQueryData(['center', 'groups'], localGroups);
                }
                if (localEnrollments.length > 0) {
                    queryClient.setQueryData(['center', 'enrollments'], localEnrollments);
                }
                if (localStudentsRes && localStudentsRes.stageCounts) {
                    queryClient.setQueryData(['center', 'students', 'stage-counts'], localStudentsRes);
                }
                if (localCheckIns && localCheckIns.checkIns.length > 0) {
                    queryClient.setQueryData(['center', 'daily-checkins', today, ''], localCheckIns);
                    queryClient.setQueryData(['center', 'daily-checkins', today], localCheckIns);
                }
                if (localDailyTally) {
                    queryClient.setQueryData(['center', 'daily-tally', today], localDailyTally);
                }
                if (localFinancials) {
                    queryClient.setQueryData(['center', 'financials-summary'], localFinancials);
                }
                if (localSupervisors.length > 0) {
                    queryClient.setQueryData(['center', 'supervisors'], localSupervisors);
                }
            } catch (err) {
                console.warn('[DataPreloader] Center cache warm error:', err);
            }
        };

        const fetchAllCenterStudentsPaginated = async (): Promise<{ data: any[]; stageCounts?: any; total?: number }> => {
            const allCenterStudents: any[] = [];
            let currentPage = 1;
            let hasMore = true;
            let stageCounts: any = undefined;
            let total = 0;

            while (hasMore && currentPage <= STUDENT_MAX_PAGES) {
                try {
                    const pageRes: any = await fetchCenterStudents({
                        page: currentPage,
                        limit: STUDENT_PRELOAD_PAGE_SIZE,
                        ...(currentPage === 1 ? { includeCounts: 'true' as any } : {}),
                    });
                    const pageData = pageRes?.data ?? [];
                    if (currentPage === 1) {
                        stageCounts = pageRes?.stageCounts;
                        total = pageRes?.total ?? pageRes?.pagination?.total ?? pageData.length;
                    }
                    if (pageData.length > 0) {
                        await OfflineStorageService.saveOfflineCenterStudents(pageData);
                        allCenterStudents.push(...pageData);
                    }
                    const totalPages = pageRes?.pagination?.totalPages ?? Math.ceil((total || pageData.length) / STUDENT_PRELOAD_PAGE_SIZE);
                    if (currentPage < totalPages && pageData.length >= STUDENT_PRELOAD_PAGE_SIZE) {
                        currentPage++;
                    } else {
                        hasMore = false;
                    }
                    if (hasMore) {
                        await new Promise((r) => setTimeout(r, 100));
                    }
                } catch (err) {
                    console.warn(`[DataPreloader] Center students page ${currentPage} failed:`, err);
                    hasMore = false;
                }
            }

            return { data: allCenterStudents, stageCounts, total: total || allCenterStudents.length };
        };

        const performCenterPreload = async (isManual = false) => {
            if (isPreloadingRef.current) return;
            isPreloadingRef.current = true;

            // Cross-tenant check for center users too
            const wasDirty = await checkAndClearCrossUserCache();

            if (!wasDirty) {
                await warmLocalCenterCache();
            }

            if (typeof navigator !== 'undefined' && !navigator.onLine) {
                isPreloadingRef.current = false;
                return;
            }

            // Skip redundant heavy preload if Center cache is already populated and fresh (< 10 min)
            const stats = await OfflineStorageService.getOfflineStorageStats().catch(() => null);
            const isCacheEmpty = !stats || (stats.centerStudentsCount || 0) === 0 || (stats.centerGroupsCount || 0) === 0;
            const isStale = (Date.now() - (stats?.lastPreloadAt || 0)) > CACHE_STALE_MS;
            if (!isManual && !isCacheEmpty && !isStale && !wasDirty) {
                isPreloadingRef.current = false;
                return;
            }

            const isOwner = user?.role === 'centerOwner';
            const perms = user?.supervisorPermissions;
            const canViewAttendance = isOwner || Boolean(perms?.canViewAttendance);
            const canViewFinancials = isOwner || Boolean(perms?.canViewFinancials);
            const canViewAllFinancials = isOwner || Boolean(perms?.canViewAllFinancials);
            const canManageAffairs = isOwner || Boolean(perms?.canManageAffairs);
            const canManageStudents = isOwner || Boolean(perms?.canManageStudents);

            try {
                const [
                    centersRes,
                    teachersRes,
                    packagesRes,
                    groupsRes,
                    enrollmentsRes,
                    checkInsRes,
                    tallyRes,
                    summaryRes,
                    supervisorsRes,
                    affairsRes,
                    treasuriesRes,
                    cardsRes,
                    todaySessionsRes,
                ] = await Promise.allSettled([
                    fetchMyCenters(),
                    fetchCenterTeachers({ isActive: true }),
                    fetchCenterPackages({ isActive: true }),
                    fetchCenterGroups({ isActive: true }),
                    fetchCenterEnrollments({ isActive: true }),
                    canViewAttendance ? fetchDailyCheckIns({ date: today }) : Promise.resolve(null),
                    canViewFinancials ? fetchCenterDailyTally(today) : Promise.resolve(null),
                    canViewAllFinancials ? fetchCenterFinancialSummary() : Promise.resolve(null),
                    isOwner ? fetchCenterSupervisors() : Promise.resolve(null),
                    canManageAffairs ? apiClient.get('/centers/students-affairs', { headers: { 'x-skip-error-toast': '1' } }) : Promise.resolve(null),
                    canViewFinancials ? apiClient.get('/centers/financials/treasuries', { headers: { 'x-skip-error-toast': '1' } }) : Promise.resolve(null),
                    canManageStudents || canViewAttendance ? apiClient.get('/centers/cards', { params: { limit: 2000 }, headers: { 'x-skip-error-toast': '1' } }) : Promise.resolve(null),
                    canViewAttendance ? apiClient.get('/centers/sessions/today', { params: { date: today }, headers: { 'x-skip-error-toast': '1' } }) : Promise.resolve(null),
                ]);

                // Paginated Center students preload (supports 6,000+ students without 1,000 cap)
                const studentsBundle = await fetchAllCenterStudentsPaginated();
                if (studentsBundle.data.length > 0) {
                    queryClient.setQueryData(['center', 'students', 'stage-counts'], studentsBundle);
                }

                if (centersRes.status === 'fulfilled' && Array.isArray(centersRes.value)) {
                    await OfflineStorageService.saveOfflineCenters(centersRes.value);
                    queryClient.setQueryData(['center', 'my-centers'], centersRes.value);
                }
                if (teachersRes.status === 'fulfilled' && Array.isArray(teachersRes.value)) {
                    await OfflineStorageService.saveOfflineCenterTeachers(teachersRes.value);
                    queryClient.setQueryData(['center', 'teachers'], teachersRes.value);
                    queryClient.setQueryData(['center', 'teachers', ''], teachersRes.value);
                }
                if (packagesRes.status === 'fulfilled' && Array.isArray(packagesRes.value)) {
                    await OfflineStorageService.saveOfflineCenterPackages(packagesRes.value);
                    queryClient.setQueryData(['center', 'packages'], packagesRes.value);
                }
                if (groupsRes.status === 'fulfilled' && Array.isArray(groupsRes.value)) {
                    await OfflineStorageService.saveOfflineCenterGroups(groupsRes.value);
                    queryClient.setQueryData(['center', 'groups'], groupsRes.value);
                }
                if (enrollmentsRes.status === 'fulfilled' && Array.isArray(enrollmentsRes.value)) {
                    await OfflineStorageService.saveOfflineCenterEnrollments(enrollmentsRes.value);
                    queryClient.setQueryData(['center', 'enrollments'], enrollmentsRes.value);
                }
                if (checkInsRes.status === 'fulfilled' && checkInsRes.value?.checkIns) {
                    await OfflineStorageService.saveOfflineCenterCheckIns(checkInsRes.value.checkIns);
                    queryClient.setQueryData(['center', 'daily-checkins', today, ''], checkInsRes.value);
                    queryClient.setQueryData(['center', 'daily-checkins', today], checkInsRes.value);
                }
                if (tallyRes.status === 'fulfilled' && tallyRes.value) {
                    await OfflineStorageService.saveOfflineCenterDailyTally(today, tallyRes.value);
                    queryClient.setQueryData(['center', 'daily-tally', today], tallyRes.value);
                }
                if (summaryRes.status === 'fulfilled' && summaryRes.value) {
                    await OfflineStorageService.saveOfflineCenterFinancialSummary(summaryRes.value);
                    queryClient.setQueryData(['center', 'financials-summary'], summaryRes.value);
                }
                if (supervisorsRes.status === 'fulfilled' && Array.isArray(supervisorsRes.value)) {
                    await OfflineStorageService.saveOfflineCenterSupervisors(supervisorsRes.value);
                    queryClient.setQueryData(['center', 'supervisors'], supervisorsRes.value);
                }
                if (affairsRes.status === 'fulfilled' && affairsRes.value) {
                    const affData = (affairsRes.value as any)?.data ?? affairsRes.value;
                    if (affData) await OfflineStorageService.saveOfflineCenterAffairs(affData);
                }
                if (treasuriesRes.status === 'fulfilled' && treasuriesRes.value) {
                    const trData = (treasuriesRes.value as any)?.data ?? treasuriesRes.value;
                    if (trData) await OfflineStorageService.saveOfflineCenterTreasuries(trData);
                }
                if (cardsRes.status === 'fulfilled' && cardsRes.value) {
                    const cardsArr = (cardsRes.value as any)?.data?.cards || (cardsRes.value as any)?.data || [];
                    if (Array.isArray(cardsArr) && cardsArr.length > 0) {
                        await OfflineStorageService.saveOfflineCenterCards(cardsArr);
                    }
                }
                if (todaySessionsRes.status === 'fulfilled' && todaySessionsRes.value) {
                    const sessData = (todaySessionsRes.value as any)?.data ?? todaySessionsRes.value;
                    if (sessData) {
                        queryClient.setQueryData(['center', 'sessions', 'today', today], sessData);
                    }
                }

                // Mark cache owner
                const currentUserId = user?.id || (user as any)?._id;
                if (currentUserId) {
                    await OfflineStorageService.setCurrentUserId(String(currentUserId));
                }
                await OfflineStorageService.setLastPreloadTime();

                if (isManual) {
                    const stuCount = studentsBundle.data.length;
                    const grpCount = groupsRes.status === 'fulfilled' && Array.isArray(groupsRes.value) ? groupsRes.value.length : 0;
                    toast.success('تم تحديث وتجهيز كافة بيانات السنتر للعمل دون إنترنت بنجاح!', {
                        description: `تم حفظ ${stuCount} طالب، و${grpCount} مجموعة، والكروت الذكية، وحصص اليوم، والماليات محلياً.`,
                    });
                }
                console.log('✅ [DataPreloader] Center offline storage primed successfully.');
            } catch (err) {
                console.warn('[DataPreloader] Center background preload error:', err);
            } finally {
                isPreloadingRef.current = false;
            }
        };

        // Run appropriate preload pipeline
        if (isCenterRole) {
            performCenterPreload();
        } else {
            performPreload();
        }

        const handleOnline = () => {
            // Revalidate all active queries immediately with the live server
            queryClient.invalidateQueries();
            if (isCenterRole) {
                performCenterPreload(false);
            } else {
                performPreload(false);
            }
        };

        const handleOffline = async () => {
            // Immediately warm React Query from local IndexedDB when network drops
            if (isCenterRole) {
                await warmLocalCenterCache();
            } else {
                await warmLocalCache(true);
            }
            try {
                const stats = await OfflineStorageService.getOfflineStorageStats().catch(() => null);
                if (isCenterRole) {
                    const stuCount = stats?.centerStudentsCount || 0;
                    const grpCount = stats?.centerGroupsCount || 0;
                    const tchCount = stats?.centerTeachersCount || 0;
                    toast.success('تم الانتقال لوضع عدم الاتصال (أوفلاين) للسنتر!', {
                        id: 'munazem-center-offline-toast',
                        description: `جميع بيانات السنتر (${stuCount} طالب، ${grpCount} مجموعة، ${tchCount} مدرس، التحضير بالباركود) متاحة وتعمل محلياً.`,
                        duration: 5000,
                    });
                } else {
                    const count = stats?.studentsCount || 0;
                    const nbCount = stats?.notebooksCount || 0;
                    const userCount = stats?.usersCount || 0;
                    if (count > 0) {
                        toast.success('تم الانتقال لوضع عدم الاتصال (أوفلاين)!', {
                            id: 'munazem-offline-ready-toast',
                            description: `تم حفظ ${count} طالب، والمساعدين (${userCount})، والمتجر والمذكرات (${nbCount})، والامتحانات، والماليات محلياً.`,
                            duration: 5000,
                        });
                    } else {
                        toast.warning('أنت الآن في وضع عدم الاتصال (أوفلاين)', {
                            id: 'munazem-offline-ready-toast',
                            description: 'لم تكتمل المزامنة الكاملة مسبقاً، سيتم عرض البيانات المتوفرة محلياً.',
                            duration: 5000,
                        });
                    }
                }
            } catch {
                toast.info('أنت الآن في وضع عدم الاتصال (أوفلاين)');
            }
        };

        const handleManualPreloadEvent = () => {
            if (isCenterRole) {
                performCenterPreload(true);
            } else {
                performPreload(true);
            }
        };

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        window.addEventListener('munazem:preload-offline-data', handleManualPreloadEvent);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            window.removeEventListener('munazem:preload-offline-data', handleManualPreloadEvent);
        };
    }, [isAuthenticated, user, queryClient]);

    return null;
}

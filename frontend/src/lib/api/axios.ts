import axios from 'axios';
import Cookies from 'js-cookie';
import { toast } from 'sonner';
import { useAuthStore } from '@/lib/store/auth.store';
import { useOfflineSyncStore } from '@/lib/store/offline-sync.store';
import { OfflineStorageService } from '@/lib/offline/storage.service';
import { OutboxService } from '@/lib/offline/outbox.service';

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

/**
 * Resolve local IndexedDB data for essential entity GET requests when offline.
 */
async function resolveOfflineData(url: string, params?: any): Promise<any | null> {
    try {
        const rawUrl = url || '';
        const [cleanPath, queryString] = rawUrl.split('?');
        const cleanUrl = cleanPath.replace(/^https?:\/\/[^\/]+/, '');

        // NEVER resolve offline data for auth routes
        if (cleanUrl.startsWith('/auth') || cleanUrl.includes('/auth/')) {
            return null;
        }

        // Extract query parameters from URL string if present and merge with params object
        const urlParams: Record<string, any> = {};
        if (queryString) {
            const sp = new URLSearchParams(queryString);
            sp.forEach((value, key) => {
                urlParams[key] = value;
            });
        }
        const effectiveParams = { ...urlParams, ...(params || {}) };

        // 1. Groups
        if (cleanUrl === '/groups') {
            const groups = await OfflineStorageService.getOfflineGroups();
            return {
                status: 'success',
                message: 'تم استرجاع المجموعات من الكاش المحلي',
                data: {
                    data: groups,
                    pagination: { total: groups.length, page: 1, limit: 100, totalPages: 1 }
                }
            };
        }
        if (cleanUrl.startsWith('/groups/')) {
            const id = cleanUrl.replace('/groups/', '');
            const group = await OfflineStorageService.getOfflineGroupById(id);
            if (group) {
                return {
                    status: 'success',
                    message: 'تم استرجاع المجموعة من الكاش المحلي',
                    data: group
                };
            }
        }

        // 2. Students List
        if (cleanUrl === '/students') {
            const students = await OfflineStorageService.getOfflineStudents(effectiveParams);
            const page = parseInt(effectiveParams.page) || 1;
            const limit = parseInt(effectiveParams.limit) || 1000;
            const start = (page - 1) * limit;
            const pagedStudents = effectiveParams.page ? students.slice(start, start + limit) : students;
            return {
                status: 'success',
                message: 'تم استرجاع الطلاب من الكاش المحلي',
                data: {
                    data: pagedStudents,
                    pagination: {
                        total: students.length,
                        page,
                        limit,
                        totalPages: Math.ceil(students.length / limit) || 1
                    }
                }
            };
        }

        // 3. Single Student Details
        if (cleanUrl.startsWith('/students/')) {
            const id = cleanUrl.replace('/students/', '');
            const student = await OfflineStorageService.getOfflineStudentById(id);
            if (student) {
                return {
                    status: 'success',
                    message: 'تم استرجاع بيانات الطالب من الكاش المحلي',
                    data: student
                };
            }
        }

        // 4. Student Full Profile Report (Attendance, Subscriptions, Payments, Debts, Grades)
        if (cleanUrl.startsWith('/reports/student/') && !cleanUrl.endsWith('/pdf')) {
            const studentId = cleanUrl.replace('/reports/student/', '');
            const cachedReport = await OfflineStorageService.getOfflineStudentReport(studentId);
            if (cachedReport) {
                return {
                    status: 'success',
                    message: 'تم استرجاع تقرير الطالب من الكاش المحلي',
                    data: cachedReport
                };
            }

            // Fallback: build an offline report on the fly from local student data
            const student = await OfflineStorageService.getOfflineStudentById(studentId);
            if (student) {
                const targetGid = typeof student.groupId === 'object' ? student.groupId?._id : (student.groupId || student.groupDetails?._id);
                const [group, offlineGrades, groupSessions] = await Promise.all([
                    targetGid ? OfflineStorageService.getOfflineGroupById(targetGid) : null,
                    OfflineStorageService.getOfflineStudentGrades(studentId),
                    targetGid ? OfflineStorageService.getOfflineSessions(targetGid) : [],
                ]);

                const attendanceHistory = groupSessions.map(s => ({
                    sessionId: s._id,
                    date: s.date,
                    status: 'PRESENT',
                    homeworkDone: null,
                }));

                const fallbackReport = {
                    student: {
                        ...student,
                        groupName: group?.name || '—',
                        monthlySessionsQuota: (group as any)?.cycle?.capacity || 8,
                        remainingSessions: student.remainingSessions ?? 0,
                    },
                    attendance: {
                        totalSessions: attendanceHistory.length,
                        presentCount: attendanceHistory.length,
                        absentCount: 0,
                        attendanceRate: '100%',
                        history: attendanceHistory,
                        cycles: [],
                    },
                    payments: {
                        totalPaid: 0,
                        totalDiscount: 0,
                        subscriptionsCount: student.hasActiveSubscription ? 1 : 0,
                        notebookSalesCount: 0,
                        history: [],
                        subscriptions: [],
                        cycleEnrollments: [],
                        pastUnpaidCycles: [],
                        pastCyclesDebt: student.totalDebt || 0,
                        currentCycleNumber: 1,
                    },
                    grades: {
                        total: offlineGrades.length,
                        history: offlineGrades,
                    },
                };
                return {
                    status: 'success',
                    message: 'تم تجهيز تقرير الطالب محلياً في وضع عدم الاتصال',
                    data: fallbackReport,
                };
            }
        }

        // 5. Sessions
        if (cleanUrl === '/sessions') {
            const [sessions, groups] = await Promise.all([
                OfflineStorageService.getOfflineSessions({
                    groupId: effectiveParams?.groupId,
                    date: effectiveParams?.date,
                    status: effectiveParams?.status,
                }),
                OfflineStorageService.getOfflineGroups(),
            ]);
            const groupMap = new Map(groups.map((g: any) => [g._id?.toString(), g]));
            const populatedSessions = sessions.map((s: any) => {
                const rawGid = typeof s.groupId === 'object' ? s.groupId?._id?.toString() : s.groupId?.toString();
                const grp = rawGid ? groupMap.get(rawGid) : null;
                const populatedGroup = grp
                    ? { _id: grp._id, name: grp.name, gradeLevel: grp.gradeLevel, schedule: grp.schedule }
                    : s.groupId;
                return {
                    ...s,
                    status: s.status === 'ACTIVE' ? 'IN_PROGRESS' : s.status,
                    groupId: populatedGroup,
                };
            });
            return {
                status: 'success',
                message: 'تم استرجاع الحصص من الكاش المحلي',
                data: {
                    data: populatedSessions,
                    pagination: { total: populatedSessions.length, page: 1, limit: 500, totalPages: 1 }
                }
            };
        }
        if (cleanUrl.startsWith('/sessions/')) {
            const id = cleanUrl.replace('/sessions/', '');
            const session = await OfflineStorageService.getOfflineSessionById(id);
            if (session) {
                const rawGid = typeof session.groupId === 'object' ? session.groupId?._id?.toString() : session.groupId?.toString();
                const needsPopulate = rawGid && (typeof session.groupId !== 'object' || !session.groupId?.name);
                const grp = needsPopulate ? await OfflineStorageService.getOfflineGroupById(rawGid) : null;
                const populatedSession = {
                    ...session,
                    status: session.status === 'ACTIVE' ? 'IN_PROGRESS' : session.status,
                    groupId: grp
                        ? { _id: grp._id, name: grp.name, gradeLevel: grp.gradeLevel, schedule: grp.schedule }
                        : session.groupId,
                };
                return {
                    status: 'success',
                    message: 'تم استرجاع الحصة من الكاش المحلي',
                    data: populatedSession
                };
            }
        }

        // 6. Exams
        if (cleanUrl === '/exams') {
            const exams = await OfflineStorageService.getOfflineExams(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع الامتحانات من الكاش المحلي',
                data: {
                    data: exams,
                    pagination: { total: exams.length, page: 1, limit: 100, totalPages: 1 }
                }
            };
        }
        if (cleanUrl.startsWith('/exams/') && cleanUrl.endsWith('/results')) {
            const examId = cleanUrl.replace('/exams/', '').replace('/results', '');
            const cachedResults = await OfflineStorageService.getOfflineExamResults(examId);
            if (cachedResults) {
                return {
                    status: 'success',
                    message: 'تم استرجاع نتائج الامتحان من الكاش المحلي',
                    data: cachedResults,
                };
            }
            const exam = await OfflineStorageService.getOfflineExamById(examId);
            return {
                status: 'success',
                message: 'لا توجد نتائج مسجلة محلياً لهذا الامتحان',
                data: {
                    exam: exam || null,
                    results: [],
                    stats: { totalStudents: 0, appearedStudents: 0, averageScore: 0, passRate: 0 },
                },
            };
        }
        if (cleanUrl.startsWith('/exams/')) {
            const id = cleanUrl.replace('/exams/', '');
            const exam = await OfflineStorageService.getOfflineExamById(id);
            if (exam) {
                return {
                    status: 'success',
                    message: 'تم استرجاع الامتحان من الكاش المحلي',
                    data: exam
                };
            }
        }

        // 7a. WhatsApp links for session (offline/Lie-Fi local generation from IndexedDB)
        if (cleanUrl.startsWith('/attendance/session/') && cleanUrl.endsWith('/whatsapp-links')) {
            const sessionId = cleanUrl.replace('/attendance/session/', '').replace('/whatsapp-links', '');
            const [session, storedRecords, pendingMutations] = await Promise.all([
                OfflineStorageService.getOfflineSessionById(sessionId),
                OfflineStorageService.getOfflineAttendanceRecords(sessionId),
                OutboxService.getPendingMutations(sessionId),
            ]);
            const rawGid = typeof session?.groupId === 'object' ? session?.groupId?._id : session?.groupId;
            const students = rawGid
                ? await OfflineStorageService.getOfflineStudents({ groupId: rawGid.toString() })
                : [];
            const group = rawGid ? await OfflineStorageService.getOfflineGroupById(rawGid.toString()) : null;
            const groupName = group?.name || (typeof session?.groupId === 'object' ? session?.groupId?.name : '') || 'المجموعة';

            const attMap = new Map<string, any>();
            for (const r of storedRecords || []) {
                const sId = (typeof r.studentId === 'object' ? r.studentId?._id : r.studentId)?.toString();
                if (sId) attMap.set(sId, r);
            }
            for (const m of pendingMutations || []) {
                const sId = (m.studentId || m.clientMutationId)?.toString();
                if (sId && !attMap.has(sId)) {
                    attMap.set(sId, { status: m.status || 'PRESENT', homeworkDone: m.homeworkDone });
                }
            }

            const formatPhone = (phone?: string) => {
                if (!phone) return '';
                let clean = phone.replace(/\D/g, '');
                if (clean.startsWith('01')) clean = '2' + clean;
                else if (!clean.startsWith('20') && clean.length === 10) clean = '20' + clean;
                return clean;
            };

            const links = students
                .filter((s: any) => s.isActive !== false)
                .map((s: any) => {
                    const rec = attMap.get(s._id?.toString());
                    const isCompensated = rec && rec.status === 'EXCUSED' && rec.notes?.includes('معوّض');
                    const isPresent = rec && rec.status !== 'ABSENT' && rec.status !== 'EXCUSED';
                    const status = isCompensated ? 'COMPENSATED' : isPresent ? 'PRESENT' : 'ABSENT';
                    const waPhone = formatPhone(s.parentPhone);
                    const msg = status === 'PRESENT'
                        ? `السلام عليكم ولي أمر الطالب ${s.studentName}، نحيطكم علماً بحضوره حصة اليوم (${groupName}).`
                        : status === 'COMPENSATED'
                            ? `السلام عليكم ولي أمر الطالب ${s.studentName}، تم تعويض حصة اليوم (${groupName}).`
                            : `السلام عليكم ولي أمر الطالب ${s.studentName}، نحيطكم علماً بغيابه عن حصة اليوم (${groupName}).`;
                    return {
                        studentId: s._id,
                        studentName: s.studentName,
                        parentPhone: s.parentPhone || '',
                        status,
                        homeworkDone: rec?.homeworkDone,
                        whatsappLink: waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}` : '',
                    };
                });

            return {
                status: 'success',
                message: 'تم تجهيز روابط واتساب من الكاش المحلي',
                data: links,
            };
        }

        // 7b. Attendance for session (merge STORES.ATTENDANCE + OutboxService so nothing is ever lost)
        if (cleanUrl.startsWith('/attendance/session/') && !cleanUrl.endsWith('/whatsapp-links') && !cleanUrl.endsWith('/pdf')) {
            const sessionId = cleanUrl.replace('/attendance/session/', '');
            const [storedRecords, pendingMutations] = await Promise.all([
                OfflineStorageService.getOfflineAttendanceRecords(sessionId),
                OutboxService.getPendingMutations(sessionId),
            ]);

            const records = Array.isArray(storedRecords) ? [...storedRecords] : [];
            const seenStudentIds = new Set(
                records
                    .map((r: any) => (typeof r.studentId === 'object' ? r.studentId?._id : r.studentId)?.toString())
                    .filter(Boolean)
            );

            const missingToSave: any[] = [];
            for (const m of pendingMutations) {
                const sId = (m.studentId || m.clientMutationId)?.toString();
                if (sId && !seenStudentIds.has(sId)) {
                    seenStudentIds.add(sId);
                    const mappedRec = {
                        _id: `temp-${m.clientMutationId}`,
                        studentId: {
                            _id: sId,
                            studentName: m.studentName || 'طالب',
                            studentCode: m.studentCode || '...',
                            studentPhone: m.studentPhone || '',
                        },
                        sessionId: m.sessionId,
                        status: m.status || 'PRESENT',
                        isGuest: Boolean(m.isGuest),
                        homeworkDone: m.homeworkDone ?? true,
                        notes: m.notes,
                        scannedAt: m.scannedAt,
                        _syncStatus: m.syncStatus || 'QUEUED',
                    };
                    records.push(mappedRec);
                    missingToSave.push(mappedRec);
                }
            }

            if (missingToSave.length > 0) {
                await OfflineStorageService.saveOfflineAttendanceRecords(missingToSave);
            }

            return {
                status: 'success',
                message: 'تم استرجاع سجلات الحضور من الكاش المحلي',
                data: records,
            };
        }

        // 8. Daily Summary (الجرد اليومي)
        if (cleanUrl === '/reports/daily-summary') {
            const date = effectiveParams.date || new Date().toISOString().split('T')[0];
            const cachedSummary = await OfflineStorageService.getDailySummary(date);
            if (cachedSummary) {
                return {
                    status: 'success',
                    message: 'تم استرجاع ملخص اليوم من الكاش المحلي',
                    data: cachedSummary,
                };
            }
            return {
                status: 'success',
                message: 'ملخص اليوم في وضع الأوفلاين',
                data: {
                    date,
                    totalAttendance: 0,
                    totalIncome: 0,
                    totalExpenses: 0,
                    netBalance: 0,
                    sessions: [],
                    transactions: [],
                },
            };
        }

        // 9. Financial Ledgers & Prices (الماليات)
        if (cleanUrl === '/payments/ledger/daily') {
            const date = effectiveParams.date || new Date().toISOString().split('T')[0];
            const cachedLedger = await OfflineStorageService.getDailyLedger(date);
            if (cachedLedger) {
                return {
                    status: 'success',
                    message: 'تم استرجاع الجارد اليومي من الكاش المحلي',
                    data: cachedLedger,
                };
            }
            return {
                status: 'success',
                message: 'الجارد اليومي (محلي)',
                data: {
                    date,
                    totalIncome: 0,
                    totalExpense: 0,
                    netBalance: 0,
                    transactions: [],
                },
            };
        }

        if (cleanUrl === '/payments/ledger/monthly') {
            const now = new Date();
            const year = parseInt(effectiveParams.year) || now.getFullYear();
            const month = parseInt(effectiveParams.month) || (now.getMonth() + 1);
            const cachedMonthly = await OfflineStorageService.getMonthlyLedger(year, month);
            if (cachedMonthly) {
                return {
                    status: 'success',
                    message: 'تم استرجاع الجارد الشهري من الكاش المحلي',
                    data: cachedMonthly,
                };
            }
            return {
                status: 'success',
                message: 'الجارد الشهري (محلي)',
                data: {
                    year,
                    month,
                    totalIncome: 0,
                    totalExpense: 0,
                    netBalance: 0,
                    days: [],
                },
            };
        }

        if (cleanUrl === '/payments/prices') {
            const cachedPrices = await OfflineStorageService.getPriceSettings();
            if (cachedPrices) {
                return {
                    status: 'success',
                    message: 'تم استرجاع قائمة الأسعار من الكاش المحلي',
                    data: cachedPrices,
                };
            }
            return {
                status: 'success',
                data: { prices: [], centerDiscounts: [] },
            };
        }

        // 10. Notebooks & Store (المتجر والمذكرات)
        if (cleanUrl === '/notebooks') {
            const notebooks = await OfflineStorageService.getOfflineNotebooks(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع المذكرات من الكاش المحلي',
                data: {
                    data: notebooks,
                    pagination: { total: notebooks.length, page: 1, limit: 100, totalPages: 1 },
                },
            };
        }
        if (cleanUrl.startsWith('/notebooks/') && !cleanUrl.includes('/reservations') && !cleanUrl.includes('/restock')) {
            const id = cleanUrl.replace('/notebooks/', '');
            const notebook = await OfflineStorageService.getOfflineNotebookById(id);
            if (notebook) {
                return {
                    status: 'success',
                    message: 'تم استرجاع المذكرة من الكاش المحلي',
                    data: notebook,
                };
            }
        }
        if (cleanUrl === '/notebooks/reservations' || cleanUrl.startsWith('/notebooks/reservations')) {
            const reservations = await OfflineStorageService.getOfflineReservations(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع الحجوزات من الكاش المحلي',
                data: {
                    data: reservations,
                    pagination: { total: reservations.length, page: 1, limit: 100, totalPages: 1 },
                },
            };
        }

        // 11. Users & Assistants (المساعدين والمستخدمين)
        if (cleanUrl === '/users') {
            const users = await OfflineStorageService.getOfflineUsers(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع المستخدمين والمساعدين من الكاش المحلي',
                data: users,
            };
        }
        if (cleanUrl.startsWith('/users/') && !cleanUrl.includes('/pay-salary')) {
            const id = cleanUrl.replace('/users/', '');
            const user = await OfflineStorageService.getOfflineUserById(id);
            if (user) {
                return {
                    status: 'success',
                    data: user,
                };
            }
        }

        // 12. Centers (السناتر والفروع)
        if (cleanUrl === '/centers' || cleanUrl === '/centers/my') {
            const centers = await OfflineStorageService.getOfflineCenters();
            return {
                status: 'success',
                message: 'تم استرجاع السناتر من الكاش المحلي',
                data: centers,
            };
        }

        // 12.1 Center Teachers (/centers/teachers)
        if (cleanUrl === '/centers/teachers') {
            const teachers = await OfflineStorageService.getOfflineCenterTeachers(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع مدرسي السنتر من الكاش المحلي',
                data: teachers,
            };
        }
        if (cleanUrl.startsWith('/centers/teachers/')) {
            const id = cleanUrl.replace('/centers/teachers/', '');
            const teacher = await OfflineStorageService.getOfflineCenterTeacherById(id);
            if (teacher) {
                return {
                    status: 'success',
                    data: teacher,
                };
            }
        }

        // 12.2 Center Packages (/centers/packages)
        if (cleanUrl === '/centers/packages') {
            const packages = await OfflineStorageService.getOfflineCenterPackages(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع باقات السنتر من الكاش المحلي',
                data: packages,
            };
        }
        if (cleanUrl.startsWith('/centers/packages/')) {
            const id = cleanUrl.replace('/centers/packages/', '');
            const pkg = await OfflineStorageService.getOfflineCenterPackageById(id);
            if (pkg) {
                return {
                    status: 'success',
                    data: pkg,
                };
            }
        }

        // 12.3 Center Groups (/centers/groups)
        if (cleanUrl === '/centers/groups') {
            const groups = await OfflineStorageService.getOfflineCenterGroups(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع مجموعات السنتر من الكاش المحلي',
                data: groups,
            };
        }
        if (cleanUrl.startsWith('/centers/groups/')) {
            const id = cleanUrl.replace('/centers/groups/', '');
            const group = await OfflineStorageService.getOfflineCenterGroupById(id);
            if (group) {
                return {
                    status: 'success',
                    data: group,
                };
            }
        }

        // 12.4 Center Students (/centers/students)
        if (cleanUrl === '/centers/students') {
            const result = await OfflineStorageService.getOfflineCenterStudents(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع طلاب السنتر من الكاش المحلي',
                data: result,
            };
        }
        if (cleanUrl.startsWith('/centers/students/')) {
            const id = cleanUrl.replace('/centers/students/', '');
            const student = await OfflineStorageService.getOfflineCenterStudentById(id);
            if (student) {
                return {
                    status: 'success',
                    data: student,
                };
            }
        }

        // 12.5 Center Enrollments (/centers/enrollments)
        if (cleanUrl === '/centers/enrollments') {
            const enrollments = await OfflineStorageService.getOfflineCenterEnrollments(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع اشتراكات السنتر من الكاش المحلي',
                data: enrollments,
            };
        }
        if (cleanUrl.startsWith('/centers/enrollments/student/')) {
            const studentId = cleanUrl.replace('/centers/enrollments/student/', '');
            const enrollment = await OfflineStorageService.getOfflineStudentEnrollment(studentId);
            if (enrollment) {
                return {
                    status: 'success',
                    data: enrollment,
                };
            }
        }

        // 12.6 Center Gate Check-Ins (/centers/attendance/check-ins)
        if (cleanUrl === '/centers/attendance/check-ins') {
            const checkIns = await OfflineStorageService.getOfflineCenterCheckIns(effectiveParams);
            return {
                status: 'success',
                message: 'تم استرجاع تسجيلات الدخول من الكاش المحلي',
                data: checkIns,
            };
        }

        // 12.7 Center Group Attendance (/centers/attendance/group/:groupId)
        if (cleanUrl.startsWith('/centers/attendance/group/')) {
            const groupId = cleanUrl.replace('/centers/attendance/group/', '');
            const date = effectiveParams.date || new Date().toISOString().split('T')[0];
            const records = await OfflineStorageService.getOfflineGroupAttendance(groupId, date);
            return {
                status: 'success',
                data: records,
            };
        }

        // 12.8 Center Financials (/centers/financials/daily-tally, summary, monthly-tally)
        if (cleanUrl === '/centers/financials/daily-tally') {
            const date = effectiveParams.date || new Date().toISOString().split('T')[0];
            const tally = await OfflineStorageService.getOfflineCenterDailyTally(date);
            if (tally) {
                return {
                    status: 'success',
                    data: tally,
                };
            }
            return {
                status: 'success',
                data: {
                    date,
                    totalIncome: 0,
                    packageRevenue: 0,
                    privateRevenue: 0,
                    totalDebtCollected: 0,
                    totalExpenses: 0,
                    netBalance: 0,
                    transactions: [],
                },
            };
        }

        if (cleanUrl === '/centers/financials/monthly-tally') {
            const now = new Date();
            const year = Number(effectiveParams.year) || now.getFullYear();
            const month = Number(effectiveParams.month) || (now.getMonth() + 1);
            const tally = await OfflineStorageService.getOfflineCenterMonthlyTally(year, month);
            if (tally) {
                return {
                    status: 'success',
                    data: tally,
                };
            }
            return {
                status: 'success',
                data: { year, month, totalIncome: 0, totalExpenses: 0, netBalance: 0, dailyTallies: [] },
            };
        }

        if (cleanUrl === '/centers/financials/summary') {
            const summary = await OfflineStorageService.getOfflineCenterFinancialSummary();
            if (summary) {
                return {
                    status: 'success',
                    data: summary,
                };
            }
            return {
                status: 'success',
                data: {
                    totalRevenue: 0,
                    totalExpenses: 0,
                    netProfit: 0,
                    totalPendingDebt: 0,
                    totalStudents: 0,
                    totalActiveEnrollments: 0,
                },
            };
        }

        // 12.9 Center Supervisors (/centers/supervisors)
        if (cleanUrl === '/centers/supervisors') {
            const supervisors = await OfflineStorageService.getOfflineCenterSupervisors();
            return {
                status: 'success',
                data: supervisors,
            };
        }

        // 12.10 Center Student Affairs (/centers/students-affairs)
        if (cleanUrl === '/centers/students-affairs') {
            const cached = await OfflineStorageService.getOfflineCenterAffairs();
            if (cached) {
                return { status: 'success', data: cached };
            }
            return {
                status: 'success',
                data: {
                    summary: { overdueCount: 0, debtCount: 0, dropoutsCount: 0, missingDataCount: 0, totalDebtAmount: 0 },
                    overdueStudents: [],
                    debtStudents: [],
                    dropoutStudents: [],
                    missingDataStudents: [],
                },
            };
        }

        // 12.11 Center Treasuries (/centers/financials/treasuries)
        if (cleanUrl === '/centers/financials/treasuries') {
            const cached = await OfflineStorageService.getOfflineCenterTreasuries();
            if (cached) {
                return { status: 'success', data: cached };
            }
            return {
                status: 'success',
                data: { treasuries: [], totalPendingBalance: 0 },
            };
        }

        // 12.12 Center Smart Card Resolve (/centers/cards/resolve/:token)
        if (cleanUrl.startsWith('/centers/cards/resolve/')) {
            const rawInput = decodeURIComponent(cleanUrl.replace('/centers/cards/resolve/', '')).trim();
            const [cards, studentsRes] = await Promise.all([
                OfflineStorageService.getOfflineCenterCards(),
                OfflineStorageService.getOfflineCenterStudents({ limit: 10000 }),
            ]);
            const allCenterStudents = studentsRes.data || [];
            const matchedCard = cards.find(
                (c: any) =>
                    c.cardToken === rawInput ||
                    c.cardNumber === rawInput ||
                    c.qrToken === rawInput ||
                    c._id === rawInput
            );
            const matchedStudent = matchedCard?.studentId
                ? allCenterStudents.find((s: any) => String(s._id) === String(typeof matchedCard.studentId === 'object' ? matchedCard.studentId._id : matchedCard.studentId))
                : allCenterStudents.find(
                    (s: any) =>
                        s._id === rawInput ||
                        s.studentCode === rawInput ||
                        s.barcode === rawInput ||
                        s.cardToken === rawInput ||
                        s.studentCode?.toLowerCase() === rawInput.toLowerCase()
                );
            if (matchedStudent) {
                return {
                    status: 'success',
                    data: {
                        cardStatus: 'LINKED',
                        cardNumber: matchedCard?.cardNumber || matchedStudent.barcode || matchedStudent.studentCode,
                        cardToken: matchedCard?.cardToken || matchedStudent.barcode || matchedStudent.studentCode,
                        student: matchedStudent,
                    },
                };
            }
            return null;
        }

        // 13. Dashboard Stats (/reports/dashboard)
        if (cleanUrl === '/reports/dashboard') {
            const cachedDashboard = await OfflineStorageService.getOfflineDashboardStats();
            if (cachedDashboard && typeof cachedDashboard.totalStudents === 'number') {
                return {
                    status: 'success',
                    data: cachedDashboard,
                };
            }
            const [allStudents, allGroups, allSessions, allFinancials, allNotebooks] = await Promise.all([
                OfflineStorageService.getOfflineStudents(),
                OfflineStorageService.getOfflineGroups(),
                OfflineStorageService.getOfflineSessions(),
                OfflineStorageService.getOfflineFinancialTransactions(),
                OfflineStorageService.getOfflineNotebooks(),
            ]);
            const now = new Date();
            const currentMonth = now.getMonth();
            const currentYear = now.getFullYear();

            const sessionsThisMonth = allSessions.filter((s: any) => {
                if (!s.date) return false;
                const d = new Date(s.date);
                return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
            }).length;

            let totalIncome = 0;
            let totalExpenses = 0;
            for (const tx of allFinancials) {
                const amt = Number(tx.amount || tx.paidAmount || 0);
                if (tx.type === 'EXPENSE') totalExpenses += amt;
                else totalIncome += amt;
            }

            let totalNbQty = 0;
            let totalNbRev = 0;
            for (const nb of allNotebooks) {
                const q = Number(nb.stock ?? nb.quantity ?? 0);
                const sold = Number(nb.soldCount ?? 0);
                const price = Number(nb.price ?? 0);
                totalNbQty += q;
                totalNbRev += sold * price;
            }

            return {
                status: 'success',
                data: {
                    totalStudents: allStudents.length,
                    activeStudents: allStudents.filter((s: any) => s.isActive !== false).length,
                    totalGroups: allGroups.length,
                    sessionsThisMonth,
                    notebooks: {
                        totalQuantity: totalNbQty,
                        totalRevenue: totalNbRev,
                    },
                    financial: {
                        totalIncome,
                        totalExpenses,
                        netBalance: totalIncome - totalExpenses,
                    },
                    charts: {
                        attendanceTrend: [],
                        monthlyRevenue: [],
                        groupDistribution: allGroups.slice(0, 8).map((g: any) => ({
                            name: g.name,
                            students: g.studentsCount ?? allStudents.filter((s: any) => {
                                const gid = typeof s.groupId === 'object' ? s.groupId?._id : s.groupId;
                                return gid === g._id;
                            }).length,
                        })),
                    },
                },
            };
        }

        // 14. Unpaid Students (/reports/unpaid-students)
        if (cleanUrl === '/reports/unpaid-students' || cleanUrl.startsWith('/reports/unpaid-students')) {
            const cachedUnpaid = await OfflineStorageService.getOfflineUnpaidStudents();
            if (cachedUnpaid) {
                return {
                    status: 'success',
                    data: cachedUnpaid,
                };
            }
            const allStudents = await OfflineStorageService.getOfflineStudents();
            const unpaidList = allStudents.filter((s: any) => s.hasActiveSubscription === false);
            return {
                status: 'success',
                data: {
                    totalUnpaidAmount: 0,
                    unpaidStudentsCount: unpaidList.length,
                    count: unpaidList.length,
                    students: unpaidList,
                    data: unpaidList,
                },
            };
        }

        // 15. Group Report (/reports/group/:id)
        if (cleanUrl.startsWith('/reports/group/') && !cleanUrl.endsWith('/pdf')) {
            const groupId = cleanUrl.replace('/reports/group/', '');
            const [group, groupStudents, sessions, attendanceRecords, exams] = await Promise.all([
                OfflineStorageService.getOfflineGroupById(groupId),
                OfflineStorageService.getOfflineStudents({ groupId }),
                OfflineStorageService.getOfflineSessions({ groupId }),
                OfflineStorageService.getOfflineAttendanceByGroup(groupId),
                OfflineStorageService.getOfflineExams({ groupId }),
            ]);
            const completedSessions = sessions.filter((s: any) => s.status === 'COMPLETED' || s.status === 'IN_PROGRESS');
            const totalSessCount = completedSessions.length || sessions.length || 1;

            const studentStats = groupStudents.map((st: any) => {
                const stAtt = attendanceRecords.filter((a: any) => {
                    const sid = typeof a.studentId === 'object' ? a.studentId?._id : a.studentId;
                    return sid === st._id;
                });
                const presentCount = stAtt.filter((a: any) => a.status === 'PRESENT' || a.status === 'LATE').length;
                const absentCount = stAtt.filter((a: any) => a.status === 'ABSENT').length;
                const attendanceRate = completedSessions.length > 0
                    ? Math.min(100, Math.round((presentCount / totalSessCount) * 100))
                    : 100;
                return {
                    _id: st._id,
                    studentId: st._id,
                    studentName: st.studentName,
                    studentCode: st.studentCode,
                    studentPhone: st.studentPhone,
                    parentPhone: st.parentPhone,
                    presentCount,
                    absentCount,
                    attendanceRate,
                    hasActiveSubscription: st.hasActiveSubscription ?? true,
                };
            });

            const avgAttendance = studentStats.length > 0
                ? Math.round(studentStats.reduce((sum: number, s: any) => sum + s.attendanceRate, 0) / studentStats.length)
                : 0;

            return {
                status: 'success',
                data: {
                    group: group || { _id: groupId, name: 'مجموعة (أوفلاين)', gradeLevel: '' },
                    summary: {
                        totalStudents: groupStudents.length,
                        activeStudents: groupStudents.filter((s: any) => s.isActive !== false).length,
                        totalSessions: sessions.length,
                        completedSessions: completedSessions.length,
                        averageAttendanceRate: avgAttendance,
                        averageExamPercentage: 0,
                    },
                    students: studentStats,
                    sessions,
                    exams,
                },
            };
        }

        // 16. Financial Monthly Report (/reports/financial/monthly)
        if (cleanUrl === '/reports/financial/monthly') {
            const now = new Date();
            const year = Number(params?.year || now.getFullYear());
            const month = Number(params?.month || (now.getMonth() + 1));
            const ledger = await OfflineStorageService.getMonthlyLedger(year, month);
            return {
                status: 'success',
                data: ledger || {
                    year,
                    month,
                    totalIncome: 0,
                    totalExpenses: 0,
                    netProfit: 0,
                    transactions: [],
                    byCategory: {},
                },
            };
        }

        // 17. Attendance Snapshot & Group History (/attendance/snapshot/:sessionId & /attendance/history/:groupId)
        if (cleanUrl.startsWith('/attendance/snapshot/')) {
            const sessionId = cleanUrl.replace('/attendance/snapshot/', '');
            const [records, session] = await Promise.all([
                OfflineStorageService.getOfflineAttendanceBySession(sessionId),
                OfflineStorageService.getOfflineSessionById(sessionId),
            ]);
            const presentCount = records.filter((r: any) => r.status === 'PRESENT').length;
            const lateCount = records.filter((r: any) => r.status === 'LATE').length;
            const excusedCount = records.filter((r: any) => r.status === 'EXCUSED').length;
            const absentCount = records.filter((r: any) => r.status === 'ABSENT').length;
            const guestCount = records.filter((r: any) => r.isGuest).length;

            return {
                status: 'success',
                data: {
                    sessionId,
                    date: session?.date || new Date().toISOString(),
                    presentCount,
                    lateCount,
                    excusedCount,
                    absentCount,
                    guestCount,
                    totalStudents: records.length,
                    records,
                },
            };
        }

        if (cleanUrl.startsWith('/attendance/history/')) {
            const groupId = cleanUrl.replace('/attendance/history/', '');
            const records = await OfflineStorageService.getOfflineAttendanceByGroup(groupId);
            return {
                status: 'success',
                data: records,
            };
        }

        // 18. Smart Cards (/cards/*)
        if (cleanUrl.startsWith('/cards/resolve/')) {
            const rawInput = decodeURIComponent(cleanUrl.replace('/cards/resolve/', '')).trim();
            const allStudents = await OfflineStorageService.getOfflineStudents();
            const matched = allStudents.find((s: any) =>
                s._id === rawInput ||
                s.studentCode === rawInput ||
                s.barcode === rawInput ||
                (s as any).cardToken === rawInput ||
                s.studentCode?.toLowerCase() === rawInput.toLowerCase()
            );
            if (matched) {
                const gid = typeof matched.groupId === 'object' ? matched.groupId?._id : matched.groupId;
                const grp = gid ? await OfflineStorageService.getOfflineGroupById(gid) : null;
                const groupName = grp?.name || (typeof matched.groupId === 'object' ? matched.groupId?.name : '') || '';
                return {
                    status: 'success',
                    data: {
                        source: 'studentCode',
                        cardStatus: 'LINKED',
                        cardNumber: matched.barcode || matched.studentCode || matched._id,
                        cardToken: matched.barcode || matched.studentCode || matched._id,
                        student: {
                            ...matched,
                            studentId: matched._id,
                            _id: matched._id,
                            studentName: matched.studentName,
                            studentCode: matched.studentCode,
                            gradeLevel: matched.gradeLevel || grp?.gradeLevel || '',
                            groupId: gid || '',
                            groupName,
                            remainingSessions: matched.remainingSessions ?? 0,
                            totalDebt: matched.totalDebt ?? 0,
                            hasActiveSubscription: matched.hasActiveSubscription ?? true,
                            lastAttendanceDate: null,
                            lastAttendanceStatus: null,
                            lastPaymentDate: null,
                            lastPaymentAmount: null,
                            isActive: matched.isActive !== false,
                        },
                        group: grp || (typeof matched.groupId === 'object' ? matched.groupId : null),
                        subscription: {
                            isPaid: matched.hasActiveSubscription ?? true,
                        },
                    },
                };
            }
            return null;
        }

        if (cleanUrl.startsWith('/cards/by-group/')) {
            const groupId = cleanUrl.replace('/cards/by-group/', '');
            const groupStudents = await OfflineStorageService.getOfflineStudents({ groupId });
            const cards = groupStudents.map((s: any) => ({
                _id: s._id,
                studentId: s._id,
                studentName: s.studentName,
                studentCode: s.studentCode,
                cardToken: s.barcode || s.studentCode || s._id,
                status: 'ACTIVE',
            }));
            return {
                status: 'success',
                data: cards,
            };
        }

        if (cleanUrl === '/cards/stats' || cleanUrl === '/centers/cards/stats') {
            const stats = await OfflineStorageService.getOfflineStorageStats();
            const count = stats.centerStudentsCount || stats.studentsCount || 0;
            return {
                status: 'success',
                data: {
                    NEW: 0,
                    LINKED: count,
                    DISABLED: 0,
                    total: count,
                    totalCards: count,
                    activeCards: count,
                    printedCards: count,
                    unprintedStudents: 0,
                    revokedCards: 0,
                    totalBatches: 0,
                },
            };
        }

        if (cleanUrl === '/cards' || cleanUrl === '/centers/cards') {
            const page = Number(params?.page) || 1;
            const limit = Number(params?.limit) || 20;
            const allMatched = await OfflineStorageService.getOfflineStudents({
                search: params?.search,
                groupId: params?.groupId,
            });
            const start = (page - 1) * limit;
            const paged = allMatched.slice(start, start + limit);
            const cards = paged.map((s: any) => ({
                _id: s._id,
                studentId: s,
                studentName: s.studentName,
                studentCode: s.studentCode,
                cardToken: s.barcode || s.studentCode || s._id,
                status: 'ACTIVE',
                isPrinted: true,
                createdAt: s.createdAt || new Date().toISOString(),
            }));
            return {
                status: 'success',
                data: cards,
                pagination: {
                    total: allMatched.length,
                    page,
                    limit,
                    totalPages: Math.ceil(allMatched.length / limit) || 1,
                },
            };
        }

        if (cleanUrl === '/cards/batches' || cleanUrl === '/centers/cards/batches') {
            return {
                status: 'success',
                data: [],
                pagination: { total: 0, page: 1, limit: 20, totalPages: 1 },
            };
        }

        if (cleanUrl === '/cards/template' || cleanUrl === '/centers/cards/template') {
            return {
                status: 'success',
                data: {
                    primaryColor: '#0f4c81',
                    accentColor: '#3b82f6',
                    showLogo: true,
                    showQr: true,
                    showStudentCode: true,
                    showGroupName: true,
                },
            };
        }

        // 19. Center Today's Sessions & Session Detail (/centers/sessions/today & /centers/sessions/:groupId)
        if (cleanUrl === '/centers/sessions/today') {
            const dateStr = params?.date || new Date().toISOString().split('T')[0];
            const includeAll = Boolean(params?.includeAllClasses === true || params?.includeAllClasses === 'true');
            const [groups, teachers, studentsRes] = await Promise.all([
                OfflineStorageService.getOfflineCenterGroups({ isActive: true }),
                OfflineStorageService.getOfflineCenterTeachers(),
                OfflineStorageService.getOfflineCenterStudents({ limit: 10000 }),
            ]);
            const allStudents = studentsRes.data || [];
            const teacherMap = new Map(teachers.map((t: any) => [t._id, t]));

            const dayNamesAr = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
            const dayNamesEn = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
            const targetDateObj = new Date(dateStr);
            const dayIdx = isNaN(targetDateObj.getTime()) ? new Date().getDay() : targetDateObj.getDay();
            const dayAr = dayNamesAr[dayIdx];
            const dayEn = dayNamesEn[dayIdx];

            const classes = await Promise.all(
                groups.map(async (g: any) => {
                    const scheduleArr = Array.isArray(g.schedule) ? g.schedule : [];
                    const todaySlot = scheduleArr.find((slot: any) =>
                        slot?.day === dayAr ||
                        slot?.day === dayEn ||
                        (typeof slot?.day === 'string' && slot.day.includes(dayAr.replace('أ', 'ا')))
                    );
                    const isScheduledToday = scheduleArr.length === 0 ? true : Boolean(todaySlot);
                    const att = await OfflineStorageService.getOfflineCenterAttendanceByGroup(g._id, dateStr);
                    const presentCount = att.filter((a: any) => a.status === 'PRESENT' || a.status === 'LATE').length;
                    const absentCount = att.filter((a: any) => a.status === 'ABSENT').length;
                    const enrolledCount = g.studentsCount || allStudents.filter((s: any) => {
                        const gids = Array.isArray(s.groupIds) ? s.groupIds : (s.groupId ? [s.groupId] : []);
                        return gids.some((id: any) => (typeof id === 'object' ? id?._id : id) === g._id);
                    }).length;

                    const teacherId = typeof g.teacherId === 'object' ? g.teacherId?._id : g.teacherId;
                    const teacherObj = teacherMap.get(teacherId) || (typeof g.teacherId === 'object' ? g.teacherId : null);

                    return {
                        group: g,
                        teacher: teacherObj ? { _id: teacherObj._id, name: teacherObj.name, subject: teacherObj.subject } : null,
                        isScheduledToday: includeAll ? true : isScheduledToday,
                        scheduledTime: todaySlot?.time || scheduleArr[0]?.time || '',
                        session: att.length > 0 ? {
                            _id: `offline_csess_${g._id}_${dateStr}`,
                            status: 'IN_PROGRESS',
                            presentCount,
                            absentCount,
                        } : null,
                        stats: {
                            totalEnrolled: enrolledCount,
                            presentCount,
                            absentCount,
                            attendanceRate: enrolledCount > 0 ? Math.round((presentCount / enrolledCount) * 100) : 0,
                        },
                    };
                })
            );

            return {
                status: 'success',
                data: {
                    date: dateStr,
                    dayOfWeek: dayAr,
                    totalScheduled: classes.filter((c: any) => c.isScheduledToday).length,
                    totalCompleted: 0,
                    totalPresentToday: classes.reduce((s: number, c: any) => s + (c.stats?.presentCount || 0), 0),
                    classes,
                },
            };
        }

        if (cleanUrl.startsWith('/centers/sessions/') && cleanUrl !== '/centers/sessions/today') {
            const parts = cleanUrl.replace('/centers/sessions/', '').split('/');
            const groupId = parts[0];
            const dateStr = params?.date || new Date().toISOString().split('T')[0];
            const [group, teachers, studentsRes, attRecords] = await Promise.all([
                OfflineStorageService.getOfflineCenterGroupById(groupId),
                OfflineStorageService.getOfflineCenterTeachers(),
                OfflineStorageService.getOfflineCenterStudents({ groupId, limit: 5000 }),
                OfflineStorageService.getOfflineCenterAttendanceByGroup(groupId, dateStr),
            ]);
            const enrolledStudents = studentsRes.data || [];
            const attMap = new Map(
                attRecords.map((a: any) => [typeof a.studentId === 'object' ? a.studentId?._id : a.studentId, a])
            );

            const studentsList = enrolledStudents.map((s: any) => {
                const rec = attMap.get(s._id);
                const remDebt = Number(s.remainingAmount ?? s.totalRemainingDebt ?? 0);
                return {
                    student: {
                        _id: s._id,
                        studentName: s.studentName,
                        studentCode: s.studentCode,
                        studentPhone: s.studentPhone,
                        parentPhone: s.parentPhone,
                        gradeLevel: s.gradeLevel,
                    },
                    attendanceStatus: rec?.status || null,
                    checkInTime: rec?.checkInTime || rec?.createdAt || null,
                    financialStatus: {
                        hasDebt: remDebt > 0,
                        totalRemaining: remDebt,
                        totalPaid: Number(s.paidAmount ?? 0),
                    },
                };
            });

            const presentCount = studentsList.filter((s: any) => s.attendanceStatus === 'PRESENT' || s.attendanceStatus === 'LATE').length;
            const absentCount = studentsList.filter((s: any) => s.attendanceStatus === 'ABSENT').length;
            const teacherId = typeof group?.teacherId === 'object' ? group?.teacherId?._id : group?.teacherId;
            const teacher = teachers.find((t: any) => t._id === teacherId) || null;

            return {
                status: 'success',
                data: {
                    session: {
                        _id: `offline_csess_${groupId}_${dateStr}`,
                        groupId,
                        date: dateStr,
                        status: 'IN_PROGRESS',
                    },
                    group: group || { _id: groupId, name: 'مجموعة السنتر', gradeLevel: '' },
                    teacher,
                    summary: {
                        totalEnrolled: studentsList.length,
                        presentCount,
                        absentCount,
                        lateCount: 0,
                        notRecordedCount: Math.max(0, studentsList.length - presentCount - absentCount),
                        totalDebtStudents: studentsList.filter((s: any) => s.financialStatus.hasDebt).length,
                    },
                    students: studentsList,
                },
            };
        }

        // 20. Center Reports & Student Full Profile & Financials
        if (cleanUrl.startsWith('/centers/students/') && cleanUrl.endsWith('/full-profile')) {
            const studentId = cleanUrl.replace('/centers/students/', '').replace('/full-profile', '');
            const [student, enrollments, checkInsRes] = await Promise.all([
                OfflineStorageService.getOfflineCenterStudentById(studentId),
                OfflineStorageService.getOfflineCenterEnrollments({ studentId }),
                OfflineStorageService.getOfflineCenterCheckIns(),
            ]);
            const checkInsList = Array.isArray(checkInsRes) ? checkInsRes : (checkInsRes?.checkIns || []);
            const stCheckIns = checkInsList.filter((c: any) => {
                const sid = typeof c.studentId === 'object' ? c.studentId?._id : c.studentId;
                return sid === studentId;
            });
            return {
                status: 'success',
                data: {
                    student,
                    enrollments,
                    attendance: stCheckIns,
                    payments: [],
                    summary: {
                        totalPaid: Number(student?.paidAmount || 0),
                        totalRemaining: Number(student?.remainingAmount || 0),
                        totalPresent: stCheckIns.length,
                    },
                },
            };
        }

        if (cleanUrl.startsWith('/centers/reports/')) {
            const [studentsRes, groups, teachers] = await Promise.all([
                OfflineStorageService.getOfflineCenterStudents({ limit: 5000 }),
                OfflineStorageService.getOfflineCenterGroups(),
                OfflineStorageService.getOfflineCenterTeachers(),
            ]);
            return {
                status: 'success',
                data: {
                    totalStudents: studentsRes.total ?? studentsRes.data?.length ?? 0,
                    totalGroups: groups.length,
                    totalTeachers: teachers.length,
                    teachers,
                    groups,
                },
            };
        }

        if (cleanUrl.startsWith('/centers/financials/')) {
            const summary = await OfflineStorageService.getOfflineCenterFinancialSummary();
            return {
                status: 'success',
                data: summary || {
                    transactions: [],
                    totalRevenue: 0,
                    totalExpenses: 0,
                    netBalance: 0,
                },
            };
        }

        // 21. Safe Offline Fallbacks for Auxiliary Routes (Messages, Subscriptions, Announcements)
        if (cleanUrl.startsWith('/teacher-messages') || cleanUrl.startsWith('/centers/messages') || cleanUrl.startsWith('/announcements')) {
            return {
                status: 'success',
                data: [],
            };
        }

        if (cleanUrl.startsWith('/subscriptions')) {
            return {
                status: 'success',
                data: null,
            };
        }

        return null;
    } catch (err) {
        console.error('[Axios Offline Resolver] Error resolving from IndexedDB:', err);
        return null;
    }
}

/**
 * Routes that MUST NOT be queued in the offline outbox (require live internet / R2 / external APIs).
 */
function isOnlineOnlyMutationRoute(rawUrl: string, rawData?: any): boolean {
    const cleanPath = (rawUrl || '').split('?')[0].replace(/^https?:\/\/[^\/]+/, '');
    if (
        cleanPath.startsWith('/auth') ||
        cleanPath.includes('/auth/') ||
        cleanPath.startsWith('/teacher-messages/attachments') ||
        cleanPath.startsWith('/whatsapp-cloud') ||
        cleanPath.startsWith('/whatsapp') ||
        cleanPath.startsWith('/admin') ||
        cleanPath.startsWith('/ai/') ||
        cleanPath.startsWith('/subscriptions') ||
        cleanPath.includes('/upload')
    ) {
        return true;
    }
    if (typeof FormData !== 'undefined' && rawData instanceof FormData) {
        return true;
    }
    return false;
}

/**
 * Handle offline CRUD mutations (POST, PUT, PATCH, DELETE) gracefully without throwing Network Error.
 * Persists changes into local IndexedDB and queues them in generic mutations outbox for auto-sync.
 */
async function resolveOfflineMutation(config: any): Promise<any | null> {
    try {
        const method = (config.method || 'post').toUpperCase();
        const rawUrl = config.url || '';
        const [cleanPath] = rawUrl.split('?');
        const cleanUrl = cleanPath.replace(/^https?:\/\/[^\/]+/, '');

        // NEVER intercept or queue online-only mutations (auth, R2 presign/uploads, WhatsApp Cloud, admin, AI, FormData)
        if (isOnlineOnlyMutationRoute(rawUrl, config.data)) {
            return null;
        }

        const data = typeof config.data === 'string' ? JSON.parse(config.data || '{}') : (config.data || {});

        // Don't queue teacher messages that contain file attachments offline
        if (cleanUrl === '/teacher-messages' && Array.isArray(data?.attachments) && data.attachments.length > 0) {
            return null;
        }

        // 1. Create Student (POST /students)
        if (cleanUrl === '/students' && method === 'POST') {
            const tempId = `loc_stu_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localStudent = {
                _id: tempId,
                ...data,
                isActive: true,
                totalDebt: 0,
                hasActiveSubscription: false,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineStudent(localStudent);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                localEntityId: tempId,
                idempotencyKey: config.headers?.['x-idempotency-key'],
                description: `إضافة طالب: ${data.studentName || 'طالب جديد'}`,
            });
            return {
                status: 'success',
                message: 'تم حفظ الطالب محلياً وسيتم رفعه تلقائياً فور الاتصال بالإنترنت',
                data: localStudent,
            };
        }

        // 2. Update Student (PUT /students/:id or PATCH /students/:id)
        if (cleanUrl.startsWith('/students/') && (method === 'PUT' || method === 'PATCH')) {
            const studentId = cleanUrl.replace('/students/', '');
            const existing = await OfflineStorageService.getOfflineStudentById(studentId);
            const updated = { ...(existing || {}), ...data, _id: studentId, updatedAt: new Date().toISOString() };
            await OfflineStorageService.saveOneOfflineStudent(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method,
                data,
                description: `تعديل بيانات الطالب: ${updated.studentName || studentId}`,
            });
            return {
                status: 'success',
                message: 'تم تعديل بيانات الطالب محلياً وسيتم المزامنة تلقائياً',
                data: updated,
            };
        }

        // 3. Delete Student (DELETE /students/:id)
        if (cleanUrl.startsWith('/students/') && method === 'DELETE') {
            const studentId = cleanUrl.replace('/students/', '');
            await OfflineStorageService.deleteOfflineStudent(studentId);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'DELETE',
                description: `حذف الطالب: ${studentId}`,
            });
            return {
                status: 'success',
                message: 'تم حذف الطالب محلياً وسيتم تطبيق الحذف على السيرفر فور الاتصال',
            };
        }

        // 4. Sessions & Attendance Mutations
        // 4.1 Create Session (POST /sessions)
        if (cleanUrl === '/sessions' && method === 'POST') {
            const tempId = `loc_sess_${Date.now()}`;
            const rawGroupId = typeof data.groupId === 'object' ? data.groupId?._id : data.groupId;
            const group = rawGroupId ? await OfflineStorageService.getOfflineGroupById(rawGroupId) : null;
            const now = new Date();
            const todayLocal = [
                now.getFullYear(),
                String(now.getMonth() + 1).padStart(2, '0'),
                String(now.getDate()).padStart(2, '0'),
            ].join('-');
            const sessionDate = data.date || todayLocal;
            const isFuture = sessionDate > todayLocal;
            const localSession = {
                _id: tempId,
                ...data,
                groupId: group
                    ? { _id: group._id, name: group.name, gradeLevel: group.gradeLevel, schedule: group.schedule }
                    : data.groupId,
                date: sessionDate,
                startTime: data.startTime || group?.schedule?.[0]?.time || '14:00',
                status: isFuture ? 'SCHEDULED' : 'IN_PROGRESS',
                presentCount: 0,
                absentCount: 0,
                totalStudents: group?.studentsCount || 0,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineSession(localSession);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data: { ...data, _localSessionId: tempId },
                description: `إنشاء حصة للمجموعة: ${group?.name || data.groupId || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إنشاء الحصة محلياً بنجاح',
                data: localSession,
            };
        }

        // 4.2 Generate Today's Sessions (POST /sessions/generate/today)
        if (cleanUrl === '/sessions/generate/today' && method === 'POST') {
            const now = new Date();
            const todayStr = [
                now.getFullYear(),
                String(now.getMonth() + 1).padStart(2, '0'),
                String(now.getDate()).padStart(2, '0'),
            ].join('-');
            const todayDayIdx = now.getDay(); // 0 = Sunday ... 6 = Saturday
            const DAY_MAP: Record<string, number> = {
                'الأحد': 0, 'الاحد': 0, 'SUNDAY': 0,
                'الاثنين': 1, 'الإثنين': 1, 'MONDAY': 1,
                'الثلاثاء': 2, 'TUESDAY': 2,
                'الأربعاء': 3, 'الاربعاء': 3, 'WEDNESDAY': 3,
                'الخميس': 4, 'THURSDAY': 4,
                'الجمعة': 5, 'FRIDAY': 5,
                'السبت': 6, 'SATURDAY': 6,
            };

            const [allGroups, existingToday] = await Promise.all([
                OfflineStorageService.getOfflineGroups(),
                OfflineStorageService.getOfflineSessions({ date: todayStr }),
            ]);
            const groups = allGroups.filter((g: any) => g.isActive !== false);

            let createdCount = 0;
            let skippedCount = 0;

            for (const group of groups) {
                const scheduleArr = Array.isArray(group.schedule) ? group.schedule : [];
                const matchingSlots = scheduleArr.filter((slot: any) => {
                    const rawDay = (slot?.day || '').toString().trim();
                    return DAY_MAP[rawDay] === todayDayIdx || DAY_MAP[rawDay.toUpperCase()] === todayDayIdx;
                });

                for (const slot of matchingSlots) {
                    const slotTime = slot.time || '14:00';
                    const alreadyExists = existingToday.some((s: any) => {
                        const sGid = typeof s.groupId === 'object' ? s.groupId?._id : s.groupId;
                        return sGid?.toString() === group._id?.toString() && (s.startTime === slotTime || !s.startTime);
                    });

                    if (alreadyExists) {
                        skippedCount++;
                        continue;
                    }

                    const tempId = `loc_sess_${Date.now()}_${createdCount}`;
                    const newSess = {
                        _id: tempId,
                        groupId: {
                            _id: group._id,
                            name: group.name,
                            gradeLevel: group.gradeLevel,
                            schedule: group.schedule,
                        },
                        date: todayStr,
                        startTime: slotTime,
                        status: 'SCHEDULED',
                        presentCount: 0,
                        absentCount: 0,
                        totalStudents: group.studentsCount || 0,
                        createdAt: new Date().toISOString(),
                        isOfflineCreated: true,
                    };
                    await OfflineStorageService.saveOneOfflineSession(newSess);
                    existingToday.push(newSess);
                    createdCount++;
                }
            }

            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data: {},
                description: `توليد حصص اليوم (${todayStr})`,
            });

            const msg = createdCount > 0
                ? `تم توليد ${createdCount} حصة لليوم بنجاح`
                : skippedCount > 0
                    ? `جميع حصص اليوم (${skippedCount}) مولدة بالفعل`
                    : 'لا توجد مجموعات مجدولة لهذا اليوم';

            return {
                status: 'success',
                message: msg,
                data: {
                    date: todayStr,
                    createdCount,
                    skippedCount,
                    message: msg,
                },
            };
        }

        // 4.3 Update Session Status (PATCH /sessions/:id/status)
        if (cleanUrl.startsWith('/sessions/') && cleanUrl.endsWith('/status') && method === 'PATCH') {
            const sessionId = cleanUrl.replace('/sessions/', '').replace('/status', '');
            const existing = await OfflineStorageService.getOfflineSessionById(sessionId);
            const updated = {
                ...(existing || { _id: sessionId }),
                status: data.status || 'IN_PROGRESS',
                updatedAt: new Date().toISOString(),
            };
            await OfflineStorageService.saveOneOfflineSession(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'PATCH',
                data,
                description: `تحديث حالة الحصة إلى ${data.status || ''}`,
            });
            return {
                status: 'success',
                message: 'تم تحديث حالة الحصة محلياً',
                data: updated,
            };
        }

        // 4.4 Delete Session (DELETE /sessions/:id)
        if (cleanUrl.startsWith('/sessions/') && !cleanUrl.includes('/status') && method === 'DELETE') {
            const sessionId = cleanUrl.replace('/sessions/', '');
            await OfflineStorageService.deleteOfflineSession(sessionId);
            if (sessionId.startsWith('loc_sess_')) {
                const allMut = await OfflineStorageService.getPendingGenericMutations();
                for (const m of allMut) {
                    if (m.data?._localSessionId === sessionId || m.url.includes(sessionId)) {
                        await OfflineStorageService.removeGenericMutation(m.id);
                    }
                }
            } else {
                await OfflineStorageService.queueGenericMutation({
                    url: cleanUrl,
                    method: 'DELETE',
                    description: `حذف الحصة: ${sessionId}`,
                });
            }
            return {
                status: 'success',
                message: 'تم حذف الحصة محلياً بنجاح',
            };
        }

        // 4.5 Record Attendance (POST /attendance & POST /attendance/manual/:studentId)
        if ((cleanUrl === '/attendance' || cleanUrl.startsWith('/attendance/manual/')) && method === 'POST') {
            const studentId = cleanUrl.startsWith('/attendance/manual/')
                ? cleanUrl.replace('/attendance/manual/', '')
                : data.studentId;
            const sessionId = data.sessionId || '';
            const [student, session, existingAtt] = await Promise.all([
                studentId ? OfflineStorageService.getOfflineStudentById(studentId) : Promise.resolve(null),
                sessionId ? OfflineStorageService.getOfflineSessionById(sessionId) : Promise.resolve(null),
                sessionId ? OfflineStorageService.getOfflineAttendanceRecords(sessionId) : Promise.resolve([]),
            ]);

            const studentGroupId = typeof student?.groupId === 'object' ? student?.groupId?._id : student?.groupId;
            const sessionGroupId = typeof session?.groupId === 'object' ? session?.groupId?._id : session?.groupId;
            const isGuest = Boolean(studentGroupId && sessionGroupId && studentGroupId.toString() !== sessionGroupId.toString());

            const prevRec = existingAtt.find((r: any) => {
                const rSid = typeof r.studentId === 'object' ? r.studentId?._id : r.studentId;
                return rSid?.toString() === studentId?.toString();
            });

            const clientMutationId = prevRec?._id
                ? prevRec._id.toString().replace(/^temp-/, '')
                : `mut-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
            const recId = `temp-${clientMutationId}`;
            const scannedAt = new Date().toISOString();
            const populatedRecord = {
                _id: recId,
                sessionId,
                studentId: student
                    ? {
                        _id: student._id,
                        studentName: student.studentName,
                        studentCode: student.studentCode,
                        studentPhone: student.studentPhone,
                        totalDebt: student.totalDebt ?? 0,
                        hasActiveSubscription: student.hasActiveSubscription ?? true,
                    }
                    : {
                        _id: studentId,
                        studentName: 'طالب',
                        studentCode: '...',
                    },
                status: data.status || 'PRESENT',
                isGuest,
                homeworkDone: data.homeworkDone ?? true,
                notes: data.notes,
                scannedAt,
                _syncStatus: 'QUEUED',
                financialStatus: student
                    ? {
                        hasOutstandingFees: (student.totalDebt && student.totalDebt > 0) || student.hasActiveSubscription === false,
                        debtAmount: student.totalDebt || 0,
                    }
                    : undefined,
            };

            await OfflineStorageService.saveOfflineAttendanceRecords([populatedRecord]);

            if (session) {
                const updatedSession = {
                    ...session,
                    status: session.status === 'SCHEDULED' || session.status === 'ACTIVE' ? 'IN_PROGRESS' : session.status,
                    presentCount: !prevRec ? (session.presentCount || 0) + 1 : (session.presentCount || 1),
                };
                await OfflineStorageService.saveOneOfflineSession(updatedSession);
            }

            if (sessionId && cleanUrl === '/attendance') {
                // Enqueue into batch-sync Outbox (syncs in chunks of 25 via /attendance/batch-sync to protect the server)
                await OutboxService.enqueueAttendance({
                    clientMutationId,
                    sessionId,
                    studentId,
                    studentName: student?.studentName || 'طالب',
                    studentCode: student?.studentCode || '...',
                    studentPhone: student?.studentPhone || '',
                    status: data.status || 'PRESENT',
                    isGuest,
                    homeworkDone: data.homeworkDone ?? true,
                    notes: data.notes,
                    scannedAt,
                    createdAt: Date.now(),
                    syncStatus: 'QUEUED',
                    retryCount: 0,
                });
            } else {
                await OfflineStorageService.queueGenericMutation({
                    url: cleanUrl,
                    method: 'POST',
                    data,
                    description: `تسجيل حضور الطالب: ${student?.studentName || studentId}`,
                });
            }

            return {
                status: 'success',
                message: 'تم تسجيل الحضور محلياً بنجاح',
                data: populatedRecord,
            };
        }

        // 4.6 Update or Adjust Attendance (PATCH /attendance/:id & PATCH /attendance/session/:sessionId/adjust)
        if (cleanUrl.startsWith('/attendance/') && method === 'PATCH') {
            if (cleanUrl.endsWith('/adjust')) {
                const sessionId = cleanUrl.replace('/attendance/session/', '').replace('/adjust', '');
                const records = await OfflineStorageService.getOfflineAttendanceRecords(sessionId);
                const target = records.find((r: any) => {
                    const rSid = typeof r.studentId === 'object' ? r.studentId?._id : r.studentId;
                    return rSid?.toString() === data.studentId?.toString();
                });
                if (target) {
                    const updated = {
                        ...target,
                        ...(data.status ? { status: data.status } : {}),
                        ...(data.notes !== undefined ? { notes: data.notes } : {}),
                        ...(data.homeworkDone !== undefined ? { homeworkDone: data.homeworkDone } : {}),
                    };
                    await OfflineStorageService.saveOfflineAttendanceRecords([updated]);
                }
                await OfflineStorageService.queueGenericMutation({
                    url: cleanUrl,
                    method: 'PATCH',
                    data,
                    description: `تعديل حضور الطالب في الحصة: ${sessionId}`,
                });
                return {
                    status: 'success',
                    message: 'تم تعديل الحضور محلياً بنجاح',
                    data: { success: true, message: 'تم تعديل الحضور محلياً بنجاح', record: target },
                };
            } else {
                const attendanceId = cleanUrl.replace('/attendance/', '');
                const dbSessionRecords = await OfflineStorageService.getOfflineSessions();
                let updatedRec: any = null;
                for (const s of dbSessionRecords) {
                    const recs = await OfflineStorageService.getOfflineAttendanceRecords(s._id);
                    const match = recs.find((r: any) => r._id === attendanceId);
                    if (match) {
                        updatedRec = {
                            ...match,
                            ...(data.status ? { status: data.status } : {}),
                            ...(data.notes !== undefined ? { notes: data.notes } : {}),
                            ...(data.homeworkDone !== undefined ? { homeworkDone: data.homeworkDone } : {}),
                        };
                        await OfflineStorageService.saveOfflineAttendanceRecords([updatedRec]);
                        break;
                    }
                }
                if (attendanceId.startsWith('temp-') || attendanceId.startsWith('loc_att_')) {
                    const clientMutationId = attendanceId.replace(/^temp-/, '');
                    await OutboxService.updateMutation(clientMutationId, {
                        ...(data.status ? { status: data.status } : {}),
                        ...(data.notes !== undefined ? { notes: data.notes } : {}),
                        ...(data.homeworkDone !== undefined ? { homeworkDone: data.homeworkDone } : {}),
                    });
                } else {
                    await OfflineStorageService.queueGenericMutation({
                        url: cleanUrl,
                        method: 'PATCH',
                        data,
                        description: `تحديث حالة الحضور: ${attendanceId}`,
                    });
                }
                return {
                    status: 'success',
                    message: 'تم تحديث حالة الحضور محلياً',
                    data: updatedRec || { _id: attendanceId, ...data },
                };
            }
        }

        // 4.7 Complete Session (POST /attendance/session/:sessionId/complete)
        if (cleanUrl.startsWith('/attendance/session/') && cleanUrl.endsWith('/complete') && method === 'POST') {
            const sessionId = cleanUrl.replace('/attendance/session/', '').replace('/complete', '');
            const session = await OfflineStorageService.getOfflineSessionById(sessionId);
            const records = await OfflineStorageService.getOfflineAttendanceRecords(sessionId);
            const groupId = typeof session?.groupId === 'object' ? session?.groupId?._id : session?.groupId;
            const groupStudents = groupId ? await OfflineStorageService.getOfflineStudents({ groupId }) : [];

            const recordedIds = new Set(
                records.map((r: any) => (typeof r.studentId === 'object' ? r.studentId?._id : r.studentId)?.toString())
            );
            const presentStudents = records
                .filter((r: any) => r.status === 'PRESENT' || r.status === 'LATE' || r.status === 'EXCUSED')
                .map((r: any) => ({
                    studentId: typeof r.studentId === 'object' ? r.studentId?._id : r.studentId,
                    studentName: typeof r.studentId === 'object' ? r.studentId?.studentName : 'طالب',
                    studentCode: typeof r.studentId === 'object' ? r.studentId?.studentCode : '',
                    status: r.status,
                    scannedAt: r.scannedAt,
                }));
            const absentStudents = groupStudents
                .filter((s: any) => !recordedIds.has(s._id?.toString()))
                .map((s: any) => ({
                    studentId: s._id,
                    studentName: s.studentName,
                    studentCode: s.studentCode,
                    parentPhone: s.parentPhone,
                }));

            const updatedSession = {
                ...(session || { _id: sessionId }),
                status: 'COMPLETED',
                presentCount: presentStudents.length,
                absentCount: absentStudents.length,
            };
            await OfflineStorageService.saveOneOfflineSession(updatedSession);

            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data: {},
                description: `إنهاء الحصة وإصدار التقرير: ${sessionId}`,
            });

            const snapshot = {
                _id: `offline_snap_${sessionId}`,
                sessionId,
                groupId: groupId || '',
                date: session?.date || new Date().toISOString(),
                presentCount: presentStudents.length,
                absentCount: absentStudents.length,
                lateCount: records.filter((r: any) => r.status === 'LATE').length,
                totalCount: groupStudents.length || presentStudents.length + absentStudents.length,
                presentStudents,
                absentStudents,
            };

            return {
                status: 'success',
                message: 'تم إنهاء الحصة محلياً وسيتم المزامنة عند عودة الإنترنت',
                data: {
                    session: { _id: sessionId, status: 'COMPLETED' },
                    snapshot,
                },
            };
        }

        // 5. Financials & Payments Mutations (Subscriptions, Notebooks, Expenses, Debts)
        const resolveStudentSubscriptionAmount = async (studentId: string, explicitAmount?: any, discountAmount?: any): Promise<number> => {
            const discount = Number(discountAmount) || 0;
            if (explicitAmount !== undefined && explicitAmount !== null && explicitAmount !== '' && !isNaN(Number(explicitAmount)) && Number(explicitAmount) > 0) {
                return Math.max(0, Number(explicitAmount));
            }
            const [student, priceSettings] = await Promise.all([
                studentId ? OfflineStorageService.getOfflineStudentById(studentId) : Promise.resolve(undefined),
                OfflineStorageService.getPriceSettings(),
            ]);
            let grade = student?.gradeLevel || (typeof student?.groupId === 'object' ? student?.groupId?.gradeLevel : '');
            if (!grade && student?.groupId && typeof student.groupId === 'string') {
                const grp = await OfflineStorageService.getOfflineGroupById(student.groupId);
                grade = grp?.gradeLevel || '';
            }
            const pricesList: any[] = Array.isArray(priceSettings?.prices) ? priceSettings.prices : [];
            const matchedPrice =
                pricesList.find((p: any) => p.gradeLevel === grade || p.gradeLevel?.trim() === grade?.trim()) ||
                pricesList.find((p: any) => grade && (p.gradeLevel?.includes(grade) || grade.includes(p.gradeLevel))) ||
                pricesList[0];
            const baseAmount = Number(matchedPrice?.amount ?? matchedPrice?.price ?? student?.subscriptionPrice ?? 0);
            return Math.max(0, baseAmount - discount);
        };

        const resolveNotebookSaleAmount = async (notebookId: string, explicitAmount?: any, quantity?: any, discountAmount?: any): Promise<number> => {
            if (explicitAmount !== undefined && explicitAmount !== null && explicitAmount !== '' && !isNaN(Number(explicitAmount)) && Number(explicitAmount) > 0) {
                return Math.max(0, Number(explicitAmount));
            }
            const nb = notebookId ? await OfflineStorageService.getOfflineNotebookById(notebookId) : undefined;
            const unitPrice = Number(nb?.price) || 0;
            const qty = Math.max(1, Number(quantity) || 1);
            const discount = Number(discountAmount) || 0;
            return Math.max(0, unitPrice * qty - discount);
        };

        // 5.1 Single Subscription (POST /payments/subscription)
        if (cleanUrl === '/payments/subscription' && method === 'POST') {
            const resolvedAmount = await resolveStudentSubscriptionAmount(data.studentId, data.paidAmount ?? data.customAmount, data.discountAmount);
            const tx = await OfflineStorageService.recordOfflineTransaction({
                type: 'INCOME',
                category: 'SUBSCRIPTION',
                paidAmount: resolvedAmount,
                studentId: data.studentId,
                description: data.description,
                date: data.date,
            });
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسجيل اشتراك بمبلغ ${resolvedAmount} ج للـطالب: ${tx.studentName || ''}`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل الاشتراك محلياً وسيتم إرساله للسيرفر فور الاتصال',
                data: tx,
            };
        }

        // 5.2 Batch Subscription (POST /payments/subscription/batch)
        if (cleanUrl === '/payments/subscription/batch' && method === 'POST') {
            const studentIds: string[] = Array.isArray(data.studentIds) ? data.studentIds : [];
            const results: any[] = [];
            let totalPaid = 0;
            for (const sId of studentIds) {
                const studentAmount = await resolveStudentSubscriptionAmount(sId, data.customAmount ?? data.paidAmount, data.discountAmount);
                const tx = await OfflineStorageService.recordOfflineTransaction({
                    type: 'INCOME',
                    category: 'SUBSCRIPTION',
                    paidAmount: studentAmount,
                    studentId: sId,
                    description: data.description,
                    date: data.date,
                });
                totalPaid += studentAmount;
                results.push({
                    studentId: sId,
                    studentName: tx.studentName,
                    paidAmount: studentAmount,
                    status: 'success',
                });
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسجيل ${studentIds.length} اشتراك مجمع أوفلاين (إجمالي ${totalPaid} ج)`,
            });
            return {
                status: 'success',
                message: `تم تسجيل ${studentIds.length} اشتراك محلياً بنجاح`,
                data: {
                    results,
                    successCount: studentIds.length,
                    failCount: 0,
                    totalPaid,
                },
            };
        }

        // 5.3 Notebook Sale & Reservation (POST /payments/notebook, /payments/notebook/reserve)
        if ((cleanUrl === '/payments/notebook' || cleanUrl === '/payments/notebook/reserve') && method === 'POST') {
            const isReservation = cleanUrl.includes('reserve');
            const resolvedAmount = await resolveNotebookSaleAmount(data.notebookId, data.paidAmount, data.quantity, data.discountAmount);
            const tx = await OfflineStorageService.recordOfflineTransaction({
                type: 'INCOME',
                category: isReservation ? 'NOTEBOOK_RESERVATION' : 'NOTEBOOK_SALE',
                paidAmount: resolvedAmount,
                studentId: data.studentId,
                description: data.description || (isReservation ? 'حجز مذكرة' : 'بيع مذكرة'),
                date: data.date,
            });
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `${isReservation ? 'حجز' : 'بيع'} مذكرة بمبلغ ${resolvedAmount} ج للـطالب: ${tx.studentName || ''}`,
            });
            return {
                status: 'success',
                message: `تم تسجيل ${isReservation ? 'حجز' : 'بيع'} المذكرة محلياً`,
                data: tx,
            };
        }

        // 5.4 Batch Notebook Sales & Reservations
        if ((cleanUrl === '/payments/notebook/batch' || cleanUrl === '/payments/notebook/reserve/batch') && method === 'POST') {
            const studentIds: string[] = Array.isArray(data.studentIds) ? data.studentIds : [];
            const amount = await resolveNotebookSaleAmount(data.notebookId, data.paidAmount, data.quantity, data.discountAmount);
            const isReservation = cleanUrl.includes('reserve');
            const results: any[] = [];
            let totalPaid = 0;
            for (const sId of studentIds) {
                const tx = await OfflineStorageService.recordOfflineTransaction({
                    type: 'INCOME',
                    category: isReservation ? 'NOTEBOOK_RESERVATION' : 'NOTEBOOK_SALE',
                    paidAmount: amount,
                    studentId: sId,
                    description: data.description || (isReservation ? 'حجز مذكرة' : 'بيع مذكرة'),
                    date: data.date,
                });
                totalPaid += amount;
                results.push({
                    studentId: sId,
                    studentName: tx.studentName,
                    paidAmount: amount,
                    status: 'success',
                });
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسجيل ${studentIds.length} ${isReservation ? 'حجز' : 'بيع'} مذكرة مجمع`,
            });
            return {
                status: 'success',
                message: `تم تسجيل ${studentIds.length} عملية محلياً بنجاح`,
                data: {
                    results,
                    successCount: studentIds.length,
                    failCount: 0,
                    totalPaid,
                },
            };
        }

        // 5.5 Debt Payments (POST /payments/pay-debt, /payments/debt/pay, /payments/pay-cycle-debt, /payments/pay-all-past-cycles)
        if ((cleanUrl === '/payments/pay-debt' || cleanUrl === '/payments/debt/pay' || cleanUrl === '/payments/pay-cycle-debt' || cleanUrl === '/payments/pay-all-past-cycles') && method === 'POST') {
            const paidAmount = Number(data.paidAmount || data.amount) || 0;
            const tx = await OfflineStorageService.recordOfflineTransaction({
                type: 'INCOME',
                category: 'DEBT_PAYMENT',
                paidAmount,
                studentId: data.studentId,
                description: data.description || 'سداد باقي مصاريف/مديونية',
                date: data.date,
            });
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `سداد مديونية بمبلغ ${paidAmount} ج للـطالب: ${tx.studentName || ''}`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل سداد المديونية محلياً',
                data: tx,
            };
        }

        // 5.6 Expenses (POST /payments/expense)
        if (cleanUrl === '/payments/expense' && method === 'POST') {
            const amount = Number(data.amount) || 0;
            const tx = await OfflineStorageService.recordOfflineTransaction({
                type: 'EXPENSE',
                category: data.category || 'OTHER_EXPENSE',
                paidAmount: amount,
                description: data.description || 'مصروف',
                date: data.date,
            });
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسجيل مصروف: ${data.description || data.category || 'مصروف'} (${amount} ج)`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل المصروف محلياً بنجاح',
                data: tx,
            };
        }

        // 5.7 Center Deductions (POST /payments/center-deduction)
        if (cleanUrl === '/payments/center-deduction' && method === 'POST') {
            const amount = Number(data.amount) || 0;
            const tx = await OfflineStorageService.recordOfflineTransaction({
                type: 'EXPENSE',
                category: 'OTHER_EXPENSE',
                paidAmount: amount,
                description: `خصم سنتر: ${data.centerName || ''} ${data.description ? `- ${data.description}` : ''}`,
                date: data.date,
            });
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `خصم سنتر: ${data.centerName || ''} (${amount} ج)`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل خصم السنتر محلياً بنجاح',
                data: tx,
            };
        }

        // 5.8 Delete Transaction (DELETE /payments/:id)
        if (cleanUrl.startsWith('/payments/') && method === 'DELETE') {
            const txId = cleanUrl.replace('/payments/', '');
            const { isLocal } = await OfflineStorageService.markTransactionPendingDelete(txId);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم مسح المعاملة المحلية نهائياً بنجاح'
                    : 'تم جدولة مسح المعاملة: سيتم الحذف نهائياً من السيرفر فور استعادة الاتصال بالإنترنت',
                data: { deleted: true, transactionId: txId, isPendingDelete: !isLocal },
            };
        }

        // 5.9 Batch Delete Transactions (POST /payments/batch-delete)
        if (cleanUrl === '/payments/batch-delete' && method === 'POST') {
            const txIds: string[] = Array.isArray(data.transactionIds) ? data.transactionIds : [];
            for (const id of txIds) {
                await OfflineStorageService.markTransactionPendingDelete(id);
            }
            return {
                status: 'success',
                message: `تم جدولة مسح المعاملات المحددة`,
                data: { deletedCount: txIds.length, failedCount: 0, total: txIds.length, results: [] },
            };
        }

        // 5.10 Deliver Reserved Notebook (POST /payments/notebook/deliver/:id)
        if (cleanUrl.startsWith('/payments/notebook/deliver/') && method === 'POST') {
            const reservationId = cleanUrl.replace('/payments/notebook/deliver/', '');
            const paidAmount = Number(data.paidAmount) || 0;
            if (paidAmount > 0) {
                await OfflineStorageService.recordOfflineTransaction({
                    type: 'INCOME',
                    category: 'NOTEBOOK_DELIVERY',
                    paidAmount,
                    description: data.description || 'استلام مذكرة وسداد باقي المبلغ',
                });
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسليم مذكرة محجوزة (${reservationId}) بمبلغ ${paidAmount} ج`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل تسليم المذكرة محلياً بنجاح',
                data: { delivered: true, reservationId },
            };
        }

        // 6. Record Exam Results (POST /exams/:id/results or /batch)
        if (cleanUrl.includes('/exams/') && cleanUrl.includes('/results') && method === 'POST') {
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: 'تسجيل درجات الامتحان',
            });
            return {
                status: 'success',
                message: 'تم حفظ درجات الامتحان محلياً بنجاح وسيتم رفعها تلقائياً',
                data: {
                    inserted: data.results?.length || 1,
                    total: data.results?.length || 1,
                },
            };
        }

        // 6.1 Delete Single Exam Result (DELETE /exams/:examId/results/:resultId)
        if (cleanUrl.includes('/exams/') && cleanUrl.includes('/results/') && method === 'DELETE') {
            const parts = cleanUrl.split('/');
            const examId = parts[2];
            const resultId = parts[4];
            const { isLocal, studentName } = await OfflineStorageService.markExamResultPendingDelete(examId, resultId);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم مسح درجة الطالب محلياً نهائياً (لم تكن مرفوعة للسيرفر)'
                    : `تم جدولة حذف درجة الطالب ${studentName || ''}: سيتم الحذف نهائياً من السيرفر فور استعادة الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, studentName, resultId },
            };
        }

        // 6.2 Update Single Exam Result (PUT /exams/:examId/results/:resultId)
        if (cleanUrl.includes('/exams/') && cleanUrl.includes('/results/') && method === 'PUT') {
            const parts = cleanUrl.split('/');
            const examId = parts[2];
            const resultId = parts[4];
            const cached = await OfflineStorageService.getOfflineExamResults(examId);
            if (cached && Array.isArray(cached.results)) {
                const target = cached.results.find((r: any) => r._id === resultId || r.resultId === resultId);
                if (target) {
                    target.score = Number(data.score) || 0;
                    target.isPendingSync = true;
                    await OfflineStorageService.saveOfflineExamResults(examId, cached);
                }
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'PUT',
                data,
                description: `تعديل درجة الامتحان إلى ${data.score}`,
            });
            return {
                status: 'success',
                message: 'تم حفظ تعديل الدرجة محلياً وسيتم المزامنة فور الاتصال',
                data: { ...data, _id: resultId, isPendingSync: true },
            };
        }

        // 6.3 Delete Exam (DELETE /exams/:id)
        if (cleanUrl.startsWith('/exams/') && !cleanUrl.includes('/results') && method === 'DELETE') {
            const examId = cleanUrl.replace('/exams/', '');
            const isLocal = examId.startsWith('loc_exam_');
            if (isLocal) {
                const all = await OfflineStorageService.getOfflineExams();
                await OfflineStorageService.saveOfflineExams(all.filter(e => e._id !== examId));
            } else {
                await OfflineStorageService.queueGenericMutation({
                    url: cleanUrl,
                    method: 'DELETE',
                    description: `حذف الامتحان من السيرفر: ${examId}`,
                });
            }
            return {
                status: 'success',
                message: isLocal
                    ? 'تم حذف الامتحان المحلي نهائياً'
                    : 'تم جدولة حذف الامتحان: سيتم الحذف نهائياً من السيرفر فور استعادة الاتصال',
                data: { deleted: true, isPendingDelete: !isLocal },
            };
        }

        // 7. Notebooks & Store Mutations (المتجر والمذكرات)
        if (cleanUrl === '/notebooks' && method === 'POST') {
            const tempId = `loc_nb_${Date.now()}`;
            const localNotebook = {
                _id: tempId,
                ...data,
                stock: Number(data.stock) || 0,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineNotebook(localNotebook);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إضافة مذكرة: ${data.name || ''}`,
            });
            return {
                status: 'success',
                message: 'تم حفظ المذكرة محلياً وسيتم رفعها للسيرفر فور الاتصال',
                data: localNotebook,
            };
        }

        if (cleanUrl.startsWith('/notebooks/') && cleanUrl.endsWith('/restock') && method === 'PATCH') {
            const id = cleanUrl.replace('/notebooks/', '').replace('/restock', '');
            const existing = await OfflineStorageService.getOfflineNotebookById(id);
            if (existing) {
                existing.stock = (existing.stock || 0) + (Number(data.quantity) || 0);
                await OfflineStorageService.saveOneOfflineNotebook(existing);
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'PATCH',
                data,
                description: `إعادة تزويد مخزون المذكرة: +${data.quantity || 0}`,
            });
            return {
                status: 'success',
                message: 'تم تحديث المخزون محلياً بنجاح',
                data: existing || { _id: id, ...data },
            };
        }

        if (cleanUrl.startsWith('/notebooks/') && method === 'PUT') {
            const id = cleanUrl.replace('/notebooks/', '');
            const existing = await OfflineStorageService.getOfflineNotebookById(id);
            const updated = { ...(existing || {}), ...data, _id: id };
            await OfflineStorageService.saveOneOfflineNotebook(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'PUT',
                data,
                description: `تعديل بيانات المذكرة: ${updated.name || id}`,
            });
            return {
                status: 'success',
                message: 'تم حفظ تعديلات المذكرة محلياً',
                data: updated,
            };
        }

        if (cleanUrl.startsWith('/notebooks/') && method === 'DELETE') {
            const id = cleanUrl.replace('/notebooks/', '');
            const { isLocal, name } = await OfflineStorageService.markNotebookPendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم مسح المذكرة المحلية نهائياً'
                    : `تم جدولة حذف المذكرة "${name || ''}": سيتم الحذف نهائياً من السيرفر فور استعادة الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, name },
            };
        }

        // 8. Users & Assistants Mutations (المساعدين والمستخدمين)
        if (cleanUrl === '/users' && method === 'POST') {
            const tempId = `loc_usr_${Date.now()}`;
            const localUser = {
                _id: tempId,
                ...data,
                role: data.role || 'assistant',
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineUser(localUser);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إضافة مساعد: ${data.name || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إضافة المساعد محلياً وسيتم المزامنة فور الاتصال',
                data: localUser,
            };
        }

        if (cleanUrl.startsWith('/users/') && cleanUrl.endsWith('/pay-salary') && method === 'POST') {
            const id = cleanUrl.replace('/users/', '').replace('/pay-salary', '');
            const amount = Number(data.amount) || 0;
            const user = await OfflineStorageService.getOfflineUserById(id);
            await OfflineStorageService.recordOfflineTransaction({
                type: 'EXPENSE',
                category: 'SALARY',
                paidAmount: amount,
                description: `صرف راتب للمساعد: ${user?.name || id} ${data.notes ? `(${data.notes})` : ''}`,
            });
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `صرف راتب للمساعد ${user?.name || id}: ${amount} ج`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل صرف الراتب في الخزينة محلياً بنجاح',
                data: { success: true },
            };
        }

        if (cleanUrl.startsWith('/users/') && (method === 'PUT' || method === 'PATCH')) {
            const id = cleanUrl.replace('/users/', '');
            const existing = await OfflineStorageService.getOfflineUserById(id);
            const updated = { ...(existing || {}), ...data, _id: id };
            await OfflineStorageService.saveOneOfflineUser(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method,
                data,
                description: `تعديل بيانات المستخدم: ${updated.name || id}`,
            });
            return {
                status: 'success',
                message: 'تم تعديل بيانات المستخدم محلياً',
                data: updated,
            };
        }

        if (cleanUrl.startsWith('/users/') && method === 'DELETE') {
            const id = cleanUrl.replace('/users/', '');
            const { isLocal, name } = await OfflineStorageService.markUserPendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم مسح المساعد المحلي نهائياً'
                    : `تم جدولة حذف المساعد "${name || ''}": سيتم الحذف نهائياً من السيرفر فور استعادة الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, name },
            };
        }

        if (cleanUrl === '/auth/assistants-access' && method === 'POST') {
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `${data.enabled ? 'فتح' : 'قفل'} وصول المساعدين`,
            });
            return {
                status: 'success',
                message: 'تم تعديل صلاحية وصول المساعدين محلياً',
                data: { assistantsAccessEnabled: data.enabled },
            };
        }

        // ── Center Offline Mutations ─────────────────────────────────────────

        // C0. Center Class Session Scan / Attendance (POST /centers/sessions/:sessionId/attendance)
        const centerSessAttMatch = cleanUrl.match(/^\/centers\/sessions\/([^/]+)\/attendance$/);
        if (centerSessAttMatch && method === 'POST') {
            const sessionIdOrGroupId = centerSessAttMatch[1];
            const dateStr = data.date || new Date().toISOString().split('T')[0];
            const scannedAt = data.scannedAt || new Date().toISOString();
            const rawInput = String(data.studentIdOrCode || data.studentId || '').trim();
            const [studentsRes, cards] = await Promise.all([
                OfflineStorageService.getOfflineCenterStudents({ limit: 10000 }),
                OfflineStorageService.getOfflineCenterCards(),
            ]);
            const allCenterStudents = studentsRes.data || [];
            const matchedCard = cards.find(
                (c: any) => c.cardToken === rawInput || c.cardNumber === rawInput || c.qrToken === rawInput
            );
            const matchedStudent = matchedCard?.studentId
                ? allCenterStudents.find(
                    (s: any) =>
                        String(s._id) ===
                        String(typeof matchedCard.studentId === 'object' ? matchedCard.studentId._id : matchedCard.studentId)
                )
                : allCenterStudents.find(
                    (s: any) =>
                        String(s._id) === rawInput ||
                        s.studentCode === rawInput ||
                        s.barcode === rawInput ||
                        s.studentPhone === rawInput ||
                        s.studentCode?.toLowerCase() === rawInput.toLowerCase()
                );

            const resolvedStudentId = matchedStudent?._id || rawInput;
            const tempRecId = `loc_ca_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const attRecord = {
                _id: tempRecId,
                groupId: sessionIdOrGroupId.replace(/^offline_csess_/, '').split('_')[0],
                centerGroupId: sessionIdOrGroupId.replace(/^offline_csess_/, '').split('_')[0],
                studentId: resolvedStudentId,
                status: data.status || 'PRESENT',
                source: data.source || 'QR_SCAN',
                notes: data.notes || '',
                date: dateStr,
                scannedAt,
                createdAt: scannedAt,
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterAttendance(attRecord);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data: { ...data, scannedAt },
                capturedAt: scannedAt,
                idempotencyKey: config.headers?.['x-idempotency-key'],
                description: `تحضير حصة سنتر: ${matchedStudent?.studentName || rawInput}`,
            });

            const remDebt = Number(matchedStudent?.remainingAmount ?? matchedStudent?.totalRemainingDebt ?? 0);
            return {
                status: 'success',
                message: 'تم تسجيل حضور الحصة محلياً وسيتم المزامنة تلقائياً',
                data: {
                    attendance: attRecord,
                    student: matchedStudent || {
                        _id: resolvedStudentId,
                        studentName: rawInput,
                        studentCode: rawInput,
                    },
                    financialStatus: {
                        hasDebt: remDebt > 0,
                        totalRemaining: remDebt,
                        totalPaid: Number(matchedStudent?.paidAmount ?? 0),
                    },
                    previousSessionAttendance: null,
                    isOffline: true,
                },
            };
        }

        // C0.1 Complete Center Class Session (POST /centers/sessions/:sessionId/complete)
        const centerSessCompleteMatch = cleanUrl.match(/^\/centers\/sessions\/([^/]+)\/complete$/);
        if (centerSessCompleteMatch && method === 'POST') {
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                idempotencyKey: config.headers?.['x-idempotency-key'],
                description: `إنهاء حصة السنتر وترحيل الغياب`,
            });
            return {
                status: 'success',
                message: 'تم جدولة إنهاء الحصة محلياً وسيتم إرسال إشعارات الغياب فور عودة الاتصال',
                data: { completed: true, completedAt: new Date().toISOString(), isOffline: true },
            };
        }

        // C1. Gate Check-In (POST /centers/attendance/check-in)
        if (cleanUrl === '/centers/attendance/check-in' && method === 'POST') {
            const scannedAt = data.scannedAt || new Date().toISOString();
            const checkInRes = await OfflineStorageService.recordOfflineGateCheckIn({ ...data, scannedAt });
            return {
                status: 'success',
                message: checkInRes.isNewCheckIn ? 'تم تسجيل حضور الطالب بنجاح محلياً' : 'الطالب مسجل حضور بالفعل اليوم',
                data: checkInRes,
            };
        }

        // C2. Update Check-In Groups (PUT /centers/attendance/check-in/groups)
        if (cleanUrl === '/centers/attendance/check-in/groups' && method === 'PUT') {
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'PUT',
                data,
                description: `تحديث حصص الحضور للطالب: ${data.studentId || ''}`,
            });
            return {
                status: 'success',
                message: 'تم تحديث الحصص محلياً',
                data: { success: true },
            };
        }

        // C2.1 Group Attendance Single (POST /centers/attendance/group)
        if (cleanUrl === '/centers/attendance/group' && method === 'POST') {
            const tempId = `loc_ca_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const record = {
                _id: tempId,
                ...data,
                date: data.date ? new Date(data.date).toISOString() : new Date().toISOString(),
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterAttendance(record);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسجيل حضور سنتر لطالب: ${data.studentId || ''}`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل الحضور محلياً بنجاح',
                data: record,
            };
        }

        // C2.2 Group Attendance Bulk (POST /centers/attendance/group/bulk)
        if (cleanUrl === '/centers/attendance/group/bulk' && method === 'POST') {
            const recordsList = Array.isArray(data.records) ? data.records : [];
            for (const item of recordsList) {
                const tempId = `loc_ca_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
                const record = {
                    _id: tempId,
                    centerGroupId: data.centerGroupId,
                    studentId: item.studentId,
                    status: item.status,
                    notes: item.notes,
                    date: data.date ? new Date(data.date).toISOString() : new Date().toISOString(),
                    createdAt: new Date().toISOString(),
                    isOfflineCreated: true,
                };
                await OfflineStorageService.saveOneOfflineCenterAttendance(record);
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `حفظ كشف حضور سنتر للمجموعة: ${data.centerGroupId || ''} (${recordsList.length} طالب)`,
            });
            return {
                status: 'success',
                message: 'تم حفظ كشف الحضور محلياً بنجاح',
                data: { modifiedCount: recordsList.length },
            };
        }

        // C3. Center Payment (POST /centers/financials/payment)
        if (cleanUrl === '/centers/financials/payment' && method === 'POST') {
            const tx = await OfflineStorageService.recordOfflineCenterPayment(data);
            return {
                status: 'success',
                message: 'تم تسجيل الدفعة محلياً وسيتم ترحيلها للسيرفر فور الاتصال',
                data: tx,
            };
        }

        // C4. Center Student CRUD (POST, PUT, DELETE /centers/students)
        if (cleanUrl === '/centers/students' && method === 'POST') {
            const tempId = `loc_cs_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localStudent = {
                _id: tempId,
                ...data,
                isActive: true,
                totalDebt: 0,
                hasActiveSubscription: false,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterStudent(localStudent);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                localEntityId: tempId,
                idempotencyKey: config.headers?.['x-idempotency-key'],
                description: `تسجيل طالب سنتر: ${data.studentName || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إضافة طالب السنتر محلياً بنجاح',
                data: localStudent,
            };
        }

        if (cleanUrl === '/centers/students/bulk' && method === 'POST') {
            const studentsList = Array.isArray(data.students) ? data.students : [];
            const savedList: any[] = [];
            for (const s of studentsList) {
                const tempId = `loc_cs_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
                const stObj = {
                    _id: tempId,
                    ...s,
                    gradeLevel: data.gradeLevel || s.gradeLevel,
                    isActive: true,
                    totalDebt: 0,
                    createdAt: new Date().toISOString(),
                    isOfflineCreated: true,
                };
                await OfflineStorageService.saveOneOfflineCenterStudent(stObj);
                savedList.push(stObj);
            }
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إضافة مجمعة لـ ${studentsList.length} طالب سنتر`,
            });
            return {
                status: 'success',
                message: `تم إضافة ${studentsList.length} طالب سنتر محلياً بنجاح`,
                data: { count: studentsList.length, students: savedList },
            };
        }

        if (cleanUrl.startsWith('/centers/students/') && (method === 'PUT' || method === 'PATCH')) {
            const id = cleanUrl.replace('/centers/students/', '');
            const existing = (await OfflineStorageService.getOfflineCenterStudentById(id)) || {};
            const updated = { ...existing, ...data, _id: id, updatedAt: new Date().toISOString() };
            await OfflineStorageService.saveOneOfflineCenterStudent(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method,
                data,
                description: `تعديل بيانات طالب السنتر: ${updated.studentName || id}`,
            });
            return {
                status: 'success',
                message: 'تم تعديل بيانات طالب السنتر محلياً',
                data: updated,
            };
        }

        if (cleanUrl.startsWith('/centers/students/') && method === 'DELETE') {
            const id = cleanUrl.replace('/centers/students/', '');
            const stu = await OfflineStorageService.getOfflineCenterStudentById(id);
            const { isLocal } = await OfflineStorageService.markCenterStudentPendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم حذف الطالب المحلي نهائياً'
                    : `تم جدولة حذف الطالب "${stu?.studentName || ''}": سيتم الحذف من السيرفر فور استعادة الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, studentName: stu?.studentName },
            };
        }

        // C5. Center Teachers CRUD (POST, PUT, DELETE /centers/teachers)
        if (cleanUrl === '/centers/teachers' && method === 'POST') {
            const tempId = `loc_ct_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localTeacher = {
                _id: tempId,
                ...data,
                isActive: true,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterTeacher(localTeacher);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إضافة مدرس سنتر: ${data.name || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إضافة المدرس محلياً بنجاح',
                data: localTeacher,
            };
        }

        if (cleanUrl.startsWith('/centers/teachers/') && (method === 'PUT' || method === 'PATCH')) {
            const id = cleanUrl.replace('/centers/teachers/', '');
            const existing = (await OfflineStorageService.getOfflineCenterTeacherById(id)) || {};
            const updated = { ...existing, ...data, _id: id };
            await OfflineStorageService.saveOneOfflineCenterTeacher(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method,
                data,
                description: `تعديل بيانات مدرس السنتر: ${updated.name || id}`,
            });
            return {
                status: 'success',
                message: 'تم تعديل بيانات المدرس محلياً',
                data: updated,
            };
        }

        if (cleanUrl.startsWith('/centers/teachers/') && method === 'DELETE') {
            const id = cleanUrl.replace('/centers/teachers/', '');
            const teacher = await OfflineStorageService.getOfflineCenterTeacherById(id);
            const { isLocal } = await OfflineStorageService.markCenterTeacherPendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم حذف المدرس المحلي نهائياً'
                    : `تم جدولة حذف المدرس "${teacher?.name || ''}": سيتم الحذف من السيرفر فور الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, name: teacher?.name },
            };
        }

        // C6. Center Packages CRUD (POST, PUT, DELETE /centers/packages)
        if (cleanUrl === '/centers/packages' && method === 'POST') {
            const tempId = `loc_cp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localPkg = {
                _id: tempId,
                ...data,
                isActive: true,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterPackage(localPkg);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إنشاء باقة سنتر: ${data.name || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إنشاء الباقة محلياً بنجاح',
                data: localPkg,
            };
        }

        if (cleanUrl.startsWith('/centers/packages/') && (method === 'PUT' || method === 'PATCH')) {
            const id = cleanUrl.replace('/centers/packages/', '');
            const existing = (await OfflineStorageService.getOfflineCenterPackageById(id)) || {};
            const updated = { ...existing, ...data, _id: id };
            await OfflineStorageService.saveOneOfflineCenterPackage(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method,
                data,
                description: `تعديل باقة السنتر: ${updated.name || id}`,
            });
            return {
                status: 'success',
                message: 'تم تعديل الباقة محلياً',
                data: updated,
            };
        }

        if (cleanUrl.startsWith('/centers/packages/') && method === 'DELETE') {
            const id = cleanUrl.replace('/centers/packages/', '');
            const pkg = await OfflineStorageService.getOfflineCenterPackageById(id);
            const { isLocal } = await OfflineStorageService.markCenterPackagePendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم حذف الباقة المحلية نهائياً'
                    : `تم جدولة حذف الباقة "${pkg?.name || ''}": سيتم الحذف من السيرفر فور الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, name: pkg?.name },
            };
        }

        // C7. Center Groups CRUD (POST, PUT, DELETE /centers/groups)
        if (cleanUrl === '/centers/groups' && method === 'POST') {
            const tempId = `loc_cg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localGroup = {
                _id: tempId,
                ...data,
                isActive: true,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterGroup(localGroup);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إنشاء مجموعة سنتر: ${data.name || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إنشاء مجموعة السنتر محلياً بنجاح',
                data: localGroup,
            };
        }

        if (cleanUrl.startsWith('/centers/groups/') && (method === 'PUT' || method === 'PATCH')) {
            const id = cleanUrl.replace('/centers/groups/', '');
            const existing = (await OfflineStorageService.getOfflineCenterGroupById(id)) || {};
            const updated = { ...existing, ...data, _id: id };
            await OfflineStorageService.saveOneOfflineCenterGroup(updated);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method,
                data,
                description: `تعديل مجموعة السنتر: ${updated.name || id}`,
            });
            return {
                status: 'success',
                message: 'تم تعديل مجموعة السنتر محلياً',
                data: updated,
            };
        }

        if (cleanUrl.startsWith('/centers/groups/') && method === 'DELETE') {
            const id = cleanUrl.replace('/centers/groups/', '');
            const grp = await OfflineStorageService.getOfflineCenterGroupById(id);
            const { isLocal } = await OfflineStorageService.markCenterGroupPendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم حذف المجموعة المحلية نهائياً'
                    : `تم جدولة حذف المجموعة "${grp?.name || ''}": سيتم الحذف من السيرفر فور الاتصال`,
                data: { deleted: true, isPendingDelete: !isLocal, name: grp?.name },
            };
        }

        // C8. Center Enrollments (POST /centers/enrollments)
        if (cleanUrl === '/centers/enrollments' && method === 'POST') {
            const tempId = `loc_ce_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localEnrollment = {
                _id: tempId,
                ...data,
                isActive: true,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterEnrollment(localEnrollment);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `تسجيل اشتراك سنتر للطالب: ${data.studentId || ''}`,
            });
            return {
                status: 'success',
                message: 'تم تسجيل اشتراك السنتر محلياً بنجاح',
                data: localEnrollment,
            };
        }

        // C9. Center Supervisors CRUD
        if (cleanUrl === '/centers/supervisors' && method === 'POST') {
            const tempId = `loc_csu_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const localSup = {
                _id: tempId,
                ...data,
                isActive: true,
                createdAt: new Date().toISOString(),
                isOfflineCreated: true,
            };
            await OfflineStorageService.saveOneOfflineCenterSupervisor(localSup);
            await OfflineStorageService.queueGenericMutation({
                url: cleanUrl,
                method: 'POST',
                data,
                description: `إضافة مشرف سنتر: ${data.name || ''}`,
            });
            return {
                status: 'success',
                message: 'تم إضافة المشرف محلياً بنجاح',
                data: localSup,
            };
        }

        if (cleanUrl.startsWith('/centers/supervisors/') && method === 'DELETE') {
            const id = cleanUrl.replace('/centers/supervisors/', '');
            const { isLocal } = await OfflineStorageService.markCenterSupervisorPendingDelete(id);
            return {
                status: 'success',
                message: isLocal
                    ? 'تم حذف المشرف المحلي نهائياً'
                    : 'تم جدولة حذف المشرف: سيتم الحذف من السيرفر فور استعادة الاتصال',
                data: { deleted: true, isPendingDelete: !isLocal },
            };
        }

        // Generic fallback for any other offline mutation
        await OfflineStorageService.queueGenericMutation({
            url: cleanUrl,
            method,
            data,
            idempotencyKey: config.headers?.['x-idempotency-key'],
            description: `عملية ${method} على ${cleanUrl}`,
        });

        return {
            status: 'success',
            message: 'تم حفظ العملية محلياً وستتم مزامنتها تلقائياً عند استعادة الاتصال',
            data: { _id: `loc_mut_${Date.now()}`, ...data },
        };
    } catch (err) {
        console.error('[Axios Offline Mutation Handler] Error handling offline mutation:', err);
        return null;
    }
}

/**
 * Fast-Offline Circuit Breaker for Mobile "Lie-Fi" (when navigator.onLine is true
 * even though the Wi-Fi router has no internet or cellular signal is dead),
 * plus support for Manual "Force Offline Mode" in zero-signal venues.
 */
let degradedOfflineUntil = 0;

if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
        degradedOfflineUntil = 0;
    });
}

function isForceOfflineEnabled(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        return useOfflineSyncStore.getState().forceOfflineMode;
    } catch {
        return false;
    }
}

function isEffectivelyOffline(): boolean {
    if (isForceOfflineEnabled()) return true;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
    return Date.now() < degradedOfflineUntil;
}

/**
 * Global Axios Instance for Client-Side Fetching (CSR)
 * It automatically attaches the JWT token & X-Idempotency-Key to every request if available.
 */
export const apiClient = axios.create({
    baseURL: API_BASE_URL,
    timeout: 15000,
    headers: {
        'Content-Type': 'application/json',
    },
});

// Request Interceptor: Attach Token, Idempotency-Key & Transparent Offline Fallback Adapter
apiClient.interceptors.request.use(async (config) => {
    // Check if running on the client (browser) before accessing cookies
    if (typeof window !== 'undefined') {
        const token = Cookies.get('token');
        if (token && config.headers) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        const branchId = Cookies.get('selectedBranchId');
        if (branchId && config.headers && !config.headers['x-branch-id']) {
            config.headers['x-branch-id'] = branchId;
        }

        const rawUrl = config.url || '';
        const methodLower = (config.method || 'get').toLowerCase();
        const isAuthRoute = rawUrl.startsWith('/auth') || rawUrl.includes('/auth/');
        const skipOffline = Boolean(config.headers?.['x-skip-offline-adapter']) || isAuthRoute;
        const isStrictlyOffline = (typeof navigator !== 'undefined' && !navigator.onLine) || isForceOfflineEnabled();

        // Attach X-Idempotency-Key to every write request so Lie-Fi timeouts can safely fall back without duplicates
        if (methodLower !== 'get' && !isAuthRoute && config.headers && !config.headers['x-idempotency-key']) {
            config.headers['x-idempotency-key'] = OfflineStorageService.generateIdempotencyKey();
        }

        // Fast timeouts to defeat mobile "Lie-Fi":
        // - 4.5s for barcode scans & attendance writes (instant fallback to local outbox!)
        // - 7s for interactive GET reads
        // - 9s for other writes (except heavy AI/PDF endpoints)
        const isFastAttendanceWrite =
            methodLower === 'post' &&
            (rawUrl.includes('/attendance/check-in') ||
                rawUrl.includes('/sessions/') && rawUrl.includes('/attendance') ||
                rawUrl === '/attendance');
        if (!config.timeout) {
            if (isFastAttendanceWrite) {
                config.timeout = 4500;
            } else if (methodLower === 'get' && !rawUrl.includes('offline-bundle') && !rawUrl.endsWith('/pdf')) {
                config.timeout = 7000;
            } else if (methodLower !== 'get' && !rawUrl.includes('/ai/') && !rawUrl.includes('/bulk')) {
                config.timeout = 9000;
            }
        }

        const rawPayloadStr = typeof config.data === 'string' ? config.data : JSON.stringify(config.data || {});
        const hasLocalEntityId =
            /\/(loc_[a-z]+_[a-z0-9_]+|temp-[a-z0-9_-]+)/i.test(rawUrl) ||
            /"(sessionId|studentId|groupId|examId|notebookId)"\s*:\s*"loc_[a-z]+_[a-z0-9_]+"/i.test(rawPayloadStr);

        if (!skipOffline) {
            if (methodLower === 'get' && (isEffectivelyOffline() || hasLocalEntityId)) {
                const offlinePayload = await resolveOfflineData(config.url || '', config.params);
                if (offlinePayload !== null) {
                    config.adapter = async () => ({
                        data: offlinePayload,
                        status: 200,
                        statusText: 'OK',
                        headers: { 'x-offline-cache': 'true' },
                        config,
                    });
                }
            } else if (methodLower !== 'get' && (isStrictlyOffline || isEffectivelyOffline() || hasLocalEntityId)) {
                const mutationPayload = await resolveOfflineMutation(config);
                if (mutationPayload !== null) {
                    config.adapter = async () => ({
                        data: mutationPayload,
                        status: 200,
                        statusText: 'OK',
                        headers: { 'x-offline-cache': 'true' },
                        config,
                    });
                }
            }
        }
    }
    return config;
}, (error) => {
    return Promise.reject(error);
});

// Response Interceptor: Auto-Cache & Handle Global Errors
apiClient.interceptors.response.use(
    async (response) => {
            if (typeof window !== 'undefined' && !response.headers?.['x-offline-cache']) {
                // Network succeeded — clear Lie-Fi circuit breaker
                degradedOfflineUntil = 0;
            }

            // Sliding Token renewal: If backend sent fresh token, update cookie and store state silently
            if (typeof window !== 'undefined') {
                const newToken = response.headers?.['x-new-token'] || (response.headers as any)?.get?.('x-new-token');
                if (newToken && typeof newToken === 'string') {
                    try {
                        Cookies.set('token', newToken, {
                            expires: 30,
                            path: '/',
                            secure: process.env.NODE_ENV === 'production',
                            sameSite: 'lax',
                        });
                        const currentUser = useAuthStore.getState().user;
                        if (currentUser) {
                            useAuthStore.setState({ token: newToken });
                        }
                    } catch { }
                }
            }

            // Silently update IndexedDB cache in background when online GET requests succeed
            if (typeof window !== 'undefined' && response.config?.method?.toLowerCase() === 'get' && !response.headers?.['x-offline-cache']) {
                const rawUrl = response.config.url || '';
                const url = rawUrl.split('?')[0].replace(/^https?:\/\/[^\/]+/, '');
                const resData = response.data;
                const items = resData?.data?.data || (Array.isArray(resData?.data) ? resData.data : null);

                if (items && Array.isArray(items)) {
                    if (url === '/groups') OfflineStorageService.saveOfflineGroups(items);
                    else if (url === '/students') OfflineStorageService.saveOfflineStudents(items);
                    else if (url === '/sessions') OfflineStorageService.saveOfflineSessions(items);
                    else if (url.startsWith('/attendance/session/') && !url.endsWith('/whatsapp-links') && !url.endsWith('/pdf')) {
                        const sessionId = url.replace('/attendance/session/', '');
                        const mergedAtt = await OfflineStorageService.syncSessionAttendanceFromServer(sessionId, items);
                        if (resData?.data?.data && Array.isArray(resData.data.data)) {
                            resData.data.data = mergedAtt;
                        } else if (Array.isArray(resData?.data)) {
                            resData.data = mergedAtt;
                        }
                    }
                    else if (url === '/exams') OfflineStorageService.saveOfflineExams(items);
                    else if (url === '/notebooks') OfflineStorageService.saveOfflineNotebooks(items);
                    else if (url === '/notebooks/reservations') OfflineStorageService.saveOfflineReservations(items);
                    else if (url === '/users') OfflineStorageService.saveOfflineUsers(items);
                    else if (url === '/centers' || url === '/centers/my') OfflineStorageService.saveOfflineCenters(items);
                    else if (url === '/centers/teachers') OfflineStorageService.saveOfflineCenterTeachers(items);
                    else if (url === '/centers/packages') OfflineStorageService.saveOfflineCenterPackages(items);
                    else if (url === '/centers/groups') OfflineStorageService.saveOfflineCenterGroups(items);
                    else if (url === '/centers/students') OfflineStorageService.saveOfflineCenterStudents(items);
                    else if (url === '/centers/enrollments') OfflineStorageService.saveOfflineCenterEnrollments(items);
                    else if (url === '/centers/supervisors') OfflineStorageService.saveOfflineCenterSupervisors(items);
                } else if (resData?.data && typeof resData.data === 'object' && resData.data._id) {
                    if (url.startsWith('/students/')) OfflineStorageService.saveOfflineStudents([resData.data]);
                    else if (url.startsWith('/groups/')) OfflineStorageService.saveOfflineGroups([resData.data]);
                    else if (url.startsWith('/sessions/')) OfflineStorageService.saveOfflineSessions([resData.data]);
                    else if (url.startsWith('/exams/')) OfflineStorageService.saveOfflineExams([resData.data]);
                    else if (url.startsWith('/notebooks/')) OfflineStorageService.saveOneOfflineNotebook(resData.data);
                    else if (url.startsWith('/users/')) OfflineStorageService.saveOneOfflineUser(resData.data);
                    else if (url.startsWith('/centers/teachers/')) OfflineStorageService.saveOneOfflineCenterTeacher(resData.data);
                    else if (url.startsWith('/centers/packages/')) OfflineStorageService.saveOneOfflineCenterPackage(resData.data);
                    else if (url.startsWith('/centers/groups/')) OfflineStorageService.saveOneOfflineCenterGroup(resData.data);
                    else if (url.startsWith('/centers/students/')) OfflineStorageService.saveOneOfflineCenterStudent(resData.data);
                    else if (url.startsWith('/centers/enrollments/')) OfflineStorageService.saveOneOfflineCenterEnrollment(resData.data);
                    else if (url.startsWith('/centers/supervisors/')) OfflineStorageService.saveOneOfflineCenterSupervisor(resData.data);
                }

                // Auto-cache student reports, exam results, financials, dashboard, and unpaid students
                if (url.startsWith('/reports/student/') && !url.endsWith('/pdf') && resData?.data) {
                    const studentId = url.replace('/reports/student/', '');
                    OfflineStorageService.saveOfflineStudentReport(studentId, resData.data);
                } else if (url.startsWith('/exams/') && url.endsWith('/results') && resData?.data) {
                    const examId = url.replace('/exams/', '').replace('/results', '');
                    OfflineStorageService.saveOfflineExamResults(examId, resData.data);
                } else if (url === '/reports/daily-summary' && resData?.data) {
                    const date = response.config.params?.date || new Date().toISOString().split('T')[0];
                    OfflineStorageService.saveDailySummary(date, resData.data);
                } else if (url === '/payments/ledger/daily' && resData?.data) {
                    let date = response.config.params?.date;
                    if (!date && rawUrl.includes('date=')) {
                        try {
                            date = new URLSearchParams(rawUrl.split('?')[1]).get('date') || undefined;
                        } catch { }
                    }
                    date = date || new Date().toISOString().split('T')[0];
                    resData.data = await OfflineStorageService.saveDailyLedger(date, resData.data);
                } else if (url === '/payments/ledger/monthly' && resData?.data) {
                    const now = new Date();
                    const year = response.config.params?.year || now.getFullYear();
                    const month = response.config.params?.month || (now.getMonth() + 1);
                    OfflineStorageService.saveMonthlyLedger(year, month, resData.data);
                } else if (url === '/payments/prices' && resData?.data) {
                    OfflineStorageService.savePriceSettings(resData.data);
                } else if (url === '/reports/dashboard' && resData?.data) {
                    OfflineStorageService.saveOfflineDashboardStats(resData.data);
                } else if (url.startsWith('/reports/unpaid-students') && resData?.data) {
                    OfflineStorageService.saveOfflineUnpaidStudents(resData.data);
                } else if (url === '/centers/attendance/check-ins' && resData?.data?.checkIns) {
                    OfflineStorageService.saveOfflineCenterCheckIns(resData.data.checkIns);
                } else if (url.startsWith('/centers/attendance/group/') && items) {
                    OfflineStorageService.saveOfflineCenterAttendance(items);
                } else if (url === '/centers/financials/daily-tally' && resData?.data) {
                    const date = response.config.params?.date || new Date().toISOString().split('T')[0];
                    OfflineStorageService.saveOfflineCenterDailyTally(date, resData.data);
                } else if (url === '/centers/financials/monthly-tally' && resData?.data) {
                    const now = new Date();
                    const year = response.config.params?.year || now.getFullYear();
                    const month = response.config.params?.month || (now.getMonth() + 1);
                    OfflineStorageService.saveOfflineCenterMonthlyTally(year, month, resData.data);
                } else if (url === '/centers/financials/summary' && resData?.data) {
                    OfflineStorageService.saveOfflineCenterFinancialSummary(resData.data);
                } else if (url === '/centers/students-affairs' && resData?.data) {
                    OfflineStorageService.saveOfflineCenterAffairs(resData.data);
                } else if (url === '/centers/financials/treasuries' && resData?.data) {
                    OfflineStorageService.saveOfflineCenterTreasuries(resData.data);
                } else if (url === '/centers/cards' && Array.isArray(resData?.data?.cards || resData?.data)) {
                    OfflineStorageService.saveOfflineCenterCards(resData?.data?.cards || resData?.data);
                }
            }
            return response.data;
        },
            async (error) => {
                // Immediately pass through canceled requests (React Query abort/cancelQueries) without triggering offline mode
                if (
                    axios.isCancel(error) ||
                    error?.code === 'ERR_CANCELED' ||
                    error?.name === 'CanceledError' ||
                    error?.name === 'AbortError'
                ) {
                    return Promise.reject(error);
                }

                // Prevent showing toast from server side requests if applicable
                if (typeof window !== 'undefined') {
                    const url: string = error.config?.url || '';
                    const isAuthRoute = url.startsWith('/auth') || url.includes('/auth/');
                    const isLoginRequest = url.includes('/auth/login');
                    const skipOffline = Boolean(error.config?.headers?.['x-skip-offline-adapter']) || isAuthRoute;
                    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
                    const isHardNetworkDisconnect =
                        isOffline ||
                        error.code === 'ERR_NETWORK' ||
                        (!error.response && error.message?.includes('Network Error'));
                    const isNetworkOrTimeoutError =
                        isHardNetworkDisconnect ||
                        error.code === 'ECONNABORTED' ||
                        error.message?.toLowerCase().includes('timeout');

                    if (isNetworkOrTimeoutError && !skipOffline) {
                        // Activate 20s Fast-Offline Circuit Breaker on hard disconnect OR Lie-Fi timeout
                        degradedOfflineUntil = Date.now() + 20000;
                    }

                    // If a network or timeout error occurred on a GET, attempt offline fallback before failing (never for auth/sync)
                    if (!skipOffline && isNetworkOrTimeoutError && error.config?.method?.toLowerCase() === 'get') {
                        const fallback = await resolveOfflineData(url, error.config?.params);
                        if (fallback !== null) {
                            return fallback;
                        }
                    } else if (!skipOffline && isNetworkOrTimeoutError && error.config?.method && error.config.method.toLowerCase() !== 'get') {
                        // Safe Lie-Fi write fallback: every write carries a unique X-Idempotency-Key validated by the backend,
                        // so queueing on ECONNABORTED timeout can NEVER double-charge or duplicate records.
                        const mutationFallback = await resolveOfflineMutation(error.config);
                        if (mutationFallback !== null) {
                            return mutationFallback;
                        }
                    }

                    // When offline or experiencing network/timeout failure, do NOT redirect to login or trigger global error toasts
                    // Except for explicit online-only mutations (file uploads, WhatsApp Cloud, admin, AI) so the user gets clear feedback
                    if (isOffline || isNetworkOrTimeoutError) {
                        const isWrite = Boolean(error.config?.method && error.config.method.toLowerCase() !== 'get');
                        if (
                            isWrite &&
                            !isAuthRoute &&
                            !error.config?.headers?.['x-skip-error-toast'] &&
                            isOnlineOnlyMutationRoute(url, error.config?.data)
                        ) {
                            toast.error('هذه العملية تتطلب اتصالاً بالإنترنت');
                        }
                        return Promise.reject(error);
                    }

                    if (error.response?.status === 401) {
                        // If it is not the login request itself (which handles its own error UI)
                        if (!isLoginRequest) {
                            useAuthStore.getState().logout();

                            if (window.location.pathname !== '/login') {
                                window.location.href = '/login';
                            }
                        }
                    } else if (error.response?.status === 403) {
                        // Silently suppress 403s from background queries that don't belong to the current user's role
                        const currentUser = useAuthStore.getState().user;
                        const isSuperAdminRoute = url.startsWith('/admin') || url === '/subscriptions';
                        const isTeacherRoute = url.startsWith('/sessions') || url.startsWith('/groups') || url.startsWith('/reports') || url.startsWith('/students') || url.startsWith('/daily-summary') || url.startsWith('/unpaid-students') || url.startsWith('/ledger');
                        const isCenterRoute = url.startsWith('/centers');

                        const isRoleMismatch =
                            (currentUser?.role !== 'superAdmin' && isSuperAdminRoute) ||
                            ((currentUser?.role === 'centerOwner' || currentUser?.role === 'centerSupervisor') && isTeacherRoute) ||
                            ((currentUser?.role === 'teacher' || currentUser?.role === 'assistant') && isCenterRoute);

                        if (!isRoleMismatch && !error.config?.headers?.['x-skip-error-toast']) {
                            const errorMsg = error.response?.data?.message || 'ليس لديك الصلاحيات الكافية للوصول إلى هذا المسار';
                            toast.error(errorMsg);
                        }
                    } else if (!isLoginRequest && !error.config?.headers?.['x-skip-error-toast']) {
                        const errorMsg = error.response?.data?.message || 'تعذر الاتصال بالخادم، حاول مرة أخرى لاحقاً';
                        toast.error(errorMsg);
                    }
                }
                return Promise.reject(error);
            }
);

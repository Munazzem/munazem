'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { getCairoDateString } from '@/lib/utils/formatters';
import {
    CalendarCheck,
    QrCode,
    CheckCircle2,
    XCircle,
    Clock,
    Users,
    Camera,
    Volume2,
    VolumeX,
    Search,
    LogIn,
    ClipboardList,
    GraduationCap,
    BookOpen,
    ExternalLink,
    AlertTriangle,
    Layers,
    UserCheck,
    X,
    Printer,
    DollarSign,
    Send,
    BellRing,
    Lock,
    CheckCheck,
    Loader2,
    Sparkles,
} from 'lucide-react';
import {
    fetchCenterGroups,
    checkInStudent,
    updateCheckInGroups,
    fetchDailyCheckIns,
    fetchCenterStudents,
    fetchTodayCenterSessions,
    notifyQuickCheckInAbsentees,
    recordCenterPayment,
} from '@/lib/api/centers';
import {
    ICenterGroup,
    CenterCheckInResponse,
    DailyCheckInsResult,
    TodayCenterSessionsResponse,
} from '@/types/center.types';
import {
    STAGE_HIERARCHY,
    STAGE_HIERARCHY_MAP,
    StageKey,
    getStageForGrade,
    ALL_GRADES,
} from '@/lib/constants/grade.constants';
import { BranchSwitcher } from '@/components/center/BranchSwitcher';
import { soundEffects } from '@/lib/utils/sound';
import { printHtmlContent } from '@/lib/utils/print';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog';

const QrScanner = dynamic(
    () => import('@/components/scanner/QrScanner').then((m) => m.QrScanner),
    { ssr: false }
);

const EMPTY_GROUPS: ICenterGroup[] = [];

export default function CenterAttendancePage() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const searchParams = useSearchParams();
    const paramGroupId = searchParams.get('groupId');
    const paramDate = searchParams.get('date');

    // If groupId is in URL params (e.g. from groups list or calendar), redirect to dedicated class page
    useEffect(() => {
        if (paramGroupId) {
            router.replace(`/center/attendance/${paramGroupId}?date=${paramDate || selectedDate}`);
        }
    }, [paramGroupId, paramDate, router]);

    // ── Mode Switcher: CLASSES (حصص اليوم والغياب) vs GATE_CHECKIN (التحضير السريع) ──
    const [activeTab, setActiveTab] = useState<'CLASSES' | 'GATE_CHECKIN'>('CLASSES');

    // ── Global Date ───────────────────────────────────────────────────────────
    const [selectedDate, setSelectedDate] = useState<string>(
        paramDate || getCairoDateString()
    );

    // ── Shared Sound & Camera State ───────────────────────────────────────────
    const [isMuted, setIsMuted] = useState(soundEffects.getMuted());

    // ── Mode 1: Today's Scheduled Classes (حصص اليوم والغياب) State ────────────
    const [classStageFilter, setClassStageFilter] = useState<'ALL' | StageKey>('ALL');
    const [classGradeFilter, setClassGradeFilter] = useState<string>('ALL');
    const [includeAllClasses, setIncludeAllClasses] = useState<boolean>(false);

    // ── Mode 2: Gate Quick Check-In (التحضير السريع) State ─────────────────────
    const [barcodeInput, setBarcodeInput] = useState('');
    const barcodeInputRef = useRef<HTMLInputElement>(null);
    const [showCamera, setShowCamera] = useState(false);
    const [lastCheckIn, setLastCheckIn] = useState<CenterCheckInResponse | null>(null);
    const [feedSearch, setFeedSearch] = useState('');
    const [activeStageFilter, setActiveStageFilter] = useState<'ALL' | StageKey | 'OTHER'>('ALL');
    const [activeQuickGradeFilter, setActiveQuickGradeFilter] = useState<string>('ALL');
    const [isClassStageModalOpen, setIsClassStageModalOpen] = useState(false);
    const [isQuickFilterModalOpen, setIsQuickFilterModalOpen] = useState(false);
    const [quickSheetModal, setQuickSheetModal] = useState<{
        stageKey: StageKey;
        stageTitle: string;
        grade?: string;
    } | null>(null);
    const [quickModalTab, setQuickModalTab] = useState<'PRESENT' | 'ABSENT'>('PRESENT');
    const [quickModalSearch, setQuickModalSearch] = useState('');

    // ── Multi-Session Quick Check-In & Clean Feed State ───────────────────────
    const [autoAttendScheduledToday, setAutoAttendScheduledToday] = useState<boolean>(true);
    const [pinnedGroupIds, setPinnedGroupIds] = useState<string[]>([]);
    const [showPinClassesBar, setShowPinClassesBar] = useState<boolean>(false);
    const [hudSelectedGroupIds, setHudSelectedGroupIds] = useState<string[]>([]);
    const [isHudClassesDropdownOpen, setIsHudClassesDropdownOpen] = useState<boolean>(false);
    const [showOtherGroupsInHud, setShowOtherGroupsInHud] = useState<boolean>(false);
    const [quickViewTab, setQuickViewTab] = useState<'PRESENT' | 'ABSENT'>('PRESENT');
    const [showManualSuggestions, setShowManualSuggestions] = useState<boolean>(false);

    // ── Shared Quick Fee Collection Modal State (تحصيل المصاريف) ────────────────
    const [paymentModalStudent, setPaymentModalStudent] = useState<{
        studentId: string;
        studentName: string;
        studentCode?: string;
        gradeLevel?: string;
        totalRemainingDebt: number;
    } | null>(null);
    const [paymentAmount, setPaymentAmount] = useState<string>('');
    const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'INSTAPAY' | 'VODAFONE_CASH' | 'BANK_TRANSFER'>('CASH');
    const [paymentNotes, setPaymentNotes] = useState<string>('');

    const handleOpenPaymentModal = (studentInfo: {
        studentId: string;
        studentName: string;
        studentCode?: string;
        gradeLevel?: string;
        totalRemainingDebt: number;
    }) => {
        setPaymentModalStudent(studentInfo);
        setPaymentAmount(studentInfo.totalRemainingDebt > 0 ? String(studentInfo.totalRemainingDebt) : '');
        setPaymentMethod('CASH');
        setPaymentNotes(`تحصيل مصاريف من شاشة الحضور والغياب (${selectedDate})`);
    };

    const collectPaymentMutation = useMutation({
        mutationFn: recordCenterPayment,
        onSuccess: () => {
            toast.success(`✅ تم تحصيل المصاريف للطالب ${paymentModalStudent?.studentName} بنجاح`);
            soundEffects.playSuccess();
            const paidAmount = Number(paymentAmount) || 0;

            if (lastCheckIn && paymentModalStudent && lastCheckIn.student._id === paymentModalStudent.studentId) {
                const newRem = Math.max(0, (lastCheckIn.financialStatus.totalRemaining || 0) - paidAmount);
                setLastCheckIn({
                    ...lastCheckIn,
                    financialStatus: {
                        ...lastCheckIn.financialStatus,
                        totalPaid: (lastCheckIn.financialStatus.totalPaid || 0) + paidAmount,
                        totalRemaining: newRem,
                        hasDebt: newRem > 0,
                    },
                });
            }

            setPaymentModalStudent(null);
            queryClient.invalidateQueries({ queryKey: ['center', 'today-sessions'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'daily-checkins'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'financials'] });
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تحصيل المصاريف');
        },
    });

    const handlePaymentSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!paymentModalStudent) return;
        const amt = Number(paymentAmount);
        if (!amt || amt <= 0) {
            toast.error('يرجى إدخال مبلغ صحيح أكبر من صفر');
            return;
        }
        const debtAmt = paymentModalStudent.totalRemainingDebt || amt;
        collectPaymentMutation.mutate({
            studentId: paymentModalStudent.studentId,
            category: 'CENTER_PACKAGE',
            originalAmount: debtAmt,
            discountAmount: 0,
            paidAmount: amt,
            remainingAmount: Math.max(0, debtAmt - amt),
            description: paymentNotes.trim() || `تحصيل مصروفات من الحضور والغياب (${paymentMethod})`,
        });
    };

    // ── Queries: Mode 1 (Today's Classes & Session Detail) ────────────────────
    const { data: todaySessionsData, isLoading: loadingTodaySessions } = useQuery<TodayCenterSessionsResponse>({
        queryKey: ['center', 'today-sessions', selectedDate, includeAllClasses],
        queryFn: () =>
            fetchTodayCenterSessions({
                date: selectedDate,
                includeAllClasses,
            }),
    });

    const rawTodayClasses = todaySessionsData?.classes || [];

    // Filter today's classes by Stage -> Grade hierarchy & sort by Educational Grade Level
    const filteredTodayClasses = useMemo(() => {
        return rawTodayClasses
            .filter((cls) => {
                const gStage = getStageForGrade(cls.group.gradeLevel);
                if (classStageFilter !== 'ALL' && gStage !== classStageFilter) return false;
                if (classGradeFilter !== 'ALL' && cls.group.gradeLevel !== classGradeFilter) return false;
                if (!includeAllClasses && !cls.isScheduledToday) {
                    return false;
                }
                return true;
            })
            .sort((a, b) => {
                const idxA = (ALL_GRADES as readonly string[]).indexOf(a.group.gradeLevel);
                const idxB = (ALL_GRADES as readonly string[]).indexOf(b.group.gradeLevel);
                const ordA = idxA !== -1 ? idxA : 999;
                const ordB = idxB !== -1 ? idxB : 999;
                if (ordA !== ordB) return ordA - ordB;
                return (a.scheduledTime || '').localeCompare(b.scheduledTime || '');
            });
    }, [rawTodayClasses, classStageFilter, classGradeFilter, includeAllClasses]);

    // Group today's sorted classes by Stage for visual separation
    const groupedStages = useMemo(() => {
        const stageDefs: Array<{
            id: StageKey | 'OTHER';
            label: string;
            badgeColor: string;
        }> = [
            {
                id: 'PRIMARY',
                label: 'المرحلة الابتدائية',
                badgeColor: 'bg-emerald-50 text-emerald-800 border-emerald-200',
            },
            {
                id: 'PREPARATORY',
                label: 'المرحلة الإعدادية',
                badgeColor: 'bg-blue-50 text-blue-800 border-blue-200',
            },
            {
                id: 'SECONDARY',
                label: 'المرحلة الثانوية',
                badgeColor: 'bg-purple-50 text-purple-800 border-purple-200',
            },
            {
                id: 'OTHER',
                label: 'مراحل أخرى',
                badgeColor: 'bg-gray-50 text-gray-800 border-gray-200',
            },
        ];

        return stageDefs
            .map((def) => ({
                ...def,
                classes: filteredTodayClasses.filter(
                    (cls) => getStageForGrade(cls.group.gradeLevel) === def.id
                ),
            }))
            .filter((st) => st.classes.length > 0);
    }, [filteredTodayClasses]);



    // ── Queries & Mutations: Mode 2 (Quick Check-In) ──────────────────────────
    const { data: groupsData } = useQuery<ICenterGroup[]>({
        queryKey: ['center', 'groups'],
        queryFn: () => fetchCenterGroups({ isActive: true }),
    });
    const groups = groupsData || EMPTY_GROUPS;

    const { data: dailyCheckInsData, isLoading: loadingDailyCheckIns } = useQuery<DailyCheckInsResult>({
        queryKey: ['center', 'daily-checkins', selectedDate, feedSearch],
        queryFn: () => fetchDailyCheckIns({ date: selectedDate, search: feedSearch }),
    });

    const { data: allActiveStudents = [] } = useQuery<any[]>({
        queryKey: ['center', 'students', 'all-active-for-attendance'],
        queryFn: async () => {
            const all: any[] = [];
            let page = 1;
            let totalPages = 1;
            do {
                const res = await fetchCenterStudents({ isActive: true, page, limit: 100 });
                all.push(...(res.data || []));
                totalPages = res.totalPages || 1;
                page++;
            } while (page <= totalPages && page <= 100);
            return all;
        },
        staleTime: 60_000,
    });

    const allCheckIns = dailyCheckInsData?.checkIns || [];
    const presentStudentIds = new Set(
        allCheckIns.map((ci) => String(ci.studentId?._id || ci.studentId))
    );
    const feedSearchTerm = feedSearch.trim().toLowerCase();
    const allAbsentStudents = allActiveStudents.filter((s) => {
        if (presentStudentIds.has(String(s._id))) return false;
        // Do not count students who were created after the selected date as absent
        if (s.createdAt) {
            const createdCairoDate = getCairoDateString(new Date(s.createdAt));
            if (createdCairoDate > selectedDate) return false;
        }
        if (!feedSearchTerm) return true;
        return (
            (s.studentName || '').toLowerCase().includes(feedSearchTerm) ||
            (s.studentCode || '').toLowerCase().includes(feedSearchTerm) ||
            (s.studentPhone || '').includes(feedSearchTerm)
        );
    });

    const absentByStage = (stage: string) =>
        allAbsentStudents.filter((s) => getStageForGrade(s.gradeLevel) === stage);
    const secondaryAbsent = absentByStage('SECONDARY');
    const prepAbsent = absentByStage('PREPARATORY');
    const primaryAbsent = absentByStage('PRIMARY');
    const otherAbsent = absentByStage('OTHER');

    const secondaryCheckIns = allCheckIns.filter(
        (ci) => getStageForGrade(ci.studentId?.gradeLevel) === 'SECONDARY'
    );
    const prepCheckIns = allCheckIns.filter(
        (ci) => getStageForGrade(ci.studentId?.gradeLevel) === 'PREPARATORY'
    );
    const primaryCheckIns = allCheckIns.filter(
        (ci) => getStageForGrade(ci.studentId?.gradeLevel) === 'PRIMARY'
    );
    const otherCheckIns = allCheckIns.filter(
        (ci) => getStageForGrade(ci.studentId?.gradeLevel) === 'OTHER'
    );

    const checkInMutation = useMutation({
        mutationFn: checkInStudent,
        onSuccess: (data) => {
            setLastCheckIn(data);
            const scheduledTodayIdSet = new Set(data.scheduledTodayGroups.map((g) => g._id));
            const validAttendedToday = (data.attendedGroupIds || []).filter((id) =>
                scheduledTodayIdSet.has(id)
            );
            const initialGroupIds =
                validAttendedToday.length > 0
                    ? validAttendedToday
                    : data.scheduledTodayGroups.map((g) => g._id);
            setHudSelectedGroupIds(initialGroupIds);
            setIsHudClassesDropdownOpen(false);
            setShowOtherGroupsInHud(false);
            setShowManualSuggestions(false);

            const wasAbsentLastTime = data.previousAttendance?.lastStatus === 'ABSENT';
            if (data.financialStatus.hasDebt || wasAbsentLastTime) {
                soundEffects.playWarning();
            } else {
                soundEffects.playSuccess();
            }

            queryClient.invalidateQueries({
                queryKey: ['center', 'daily-checkins', selectedDate],
            });
            queryClient.invalidateQueries({
                queryKey: ['center', 'today-sessions'],
            });
            setBarcodeInput('');
            if (barcodeInputRef.current) barcodeInputRef.current.focus();
        },
        onError: (err: any) => {
            soundEffects.playWarning();
            const msg = err.response?.data?.message || 'لم يتم العثور على الطالب أو حدث خطأ';
            toast.error(msg);
            if (barcodeInputRef.current) barcodeInputRef.current.focus();
        },
    });

    const updateGroupsMutation = useMutation({
        mutationFn: updateCheckInGroups,
        onSuccess: (_res, variables) => {
            toast.success(`✅ تم تحديث حضور الحصص للطالب (${variables.groupIds.length} حصة)`);
            if (lastCheckIn && lastCheckIn.student._id === variables.studentId) {
                setLastCheckIn({
                    ...lastCheckIn,
                    attendedGroupIds: variables.groupIds,
                });
            }
            queryClient.invalidateQueries({
                queryKey: ['center', 'daily-checkins', selectedDate],
            });
            queryClient.invalidateQueries({
                queryKey: ['center', 'today-sessions'],
            });
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تحديث حصص الطالب');
        },
    });

    const triggerCheckInForCode = (
        studentIdOrCode: string,
        source: 'QR_SCAN' | 'BARCODE' | 'MANUAL'
    ) => {
        const code = studentIdOrCode.trim();
        if (!code) return;
        checkInMutation.mutate({
            studentIdOrCode: code,
            date: selectedDate,
            groupIds: pinnedGroupIds.length > 0 ? pinnedGroupIds : undefined,
            autoAttendScheduledToday: pinnedGroupIds.length === 0 ? autoAttendScheduledToday : false,
            source,
        });
    };

    const manualStudentSuggestions = useMemo(() => {
        const q = barcodeInput.trim().toLowerCase();
        if (q.length < 2) return [];
        return allActiveStudents
            .filter(
                (s) =>
                    (s.studentName || '').toLowerCase().includes(q) ||
                    (s.studentCode || '').toLowerCase().includes(q) ||
                    (s.studentPhone || '').includes(q)
            )
            .slice(0, 8);
    }, [barcodeInput, allActiveStudents]);

    const handleToggleHudGroup = (groupId: string) => {
        setHudSelectedGroupIds((prev) =>
            prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
        );
    };

    const handleSaveHudGroups = () => {
        if (!lastCheckIn) return;
        updateGroupsMutation.mutate({
            studentId: lastCheckIn.student._id,
            date: selectedDate,
            groupIds: hudSelectedGroupIds,
        });
    };

    const notifyAbsenteesMutation = useMutation({
        mutationFn: notifyQuickCheckInAbsentees,
        onSuccess: (res) => {
            toast.success(
                `📨 تم إرسال رسائل الغياب لأولياء الأمور بنجاح (${res.sent} إشعار مرسل من أصل ${res.absentCount} غائب)`
            );
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء إرسال رسائل الغياب');
        },
    });

    const handleSendAbsenteeMessages = (gradeLevel?: string) => {
        const targetLabel = gradeLevel ? `لصف (${gradeLevel})` : 'لجميع الطلاب الغائبين اليوم';
        if (!window.confirm(`هل تريد إرسال إشعارات غياب الآن لأولياء الأمور ${targetLabel}؟`)) {
            return;
        }
        notifyAbsenteesMutation.mutate({
            date: selectedDate,
            gradeLevel: gradeLevel && gradeLevel !== 'ALL' ? gradeLevel : undefined,
        });
    };

    const handleBarcodeSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const code = barcodeInput.trim();
        if (!code) return;
        triggerCheckInForCode(code, 'BARCODE');
    };

    const handleToggleMute = () => {
        const next = soundEffects.toggleMute();
        setIsMuted(next);
        toast.info(next ? 'تم كتم الصوت' : 'تم تفعيل التنبيهات الصوتية');
    };

    const handlePrintDailySheet = () => {
        if (!allCheckIns || allCheckIns.length === 0) {
            toast.error('لا يوجد حضور مسجل اليوم لطباعته');
            return;
        }

        const dateStr = new Date(selectedDate).toLocaleDateString('ar-EG', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
        });

        const gradeOrder: string[] = [
            ...STAGE_HIERARCHY_MAP.SECONDARY.grades,
            ...STAGE_HIERARCHY_MAP.PREPARATORY.grades,
            ...STAGE_HIERARCHY_MAP.PRIMARY.grades,
        ];
        const getGradeRank = (g?: string | null) => {
            if (!g) return 999;
            const i = gradeOrder.indexOf(g);
            return i === -1 ? 998 : i;
        };

        const sortedCheckInsForPrint = [...allCheckIns].sort((a, b) => {
            const rankDiff = getGradeRank(a.studentId?.gradeLevel) - getGradeRank(b.studentId?.gradeLevel);
            if (rankDiff !== 0) return rankDiff;
            return new Date(a.checkInTime).getTime() - new Date(b.checkInTime).getTime();
        });

        const rowsHtml = sortedCheckInsForPrint
            .map((ci, idx) => {
                const student = ci.studentId;
                const timeStr = new Date(ci.checkInTime).toLocaleTimeString('ar-EG', {
                    hour: '2-digit',
                    minute: '2-digit',
                });
                const stage = getStageForGrade(student?.gradeLevel);
                const stageLabel =
                    stage === 'SECONDARY'
                        ? 'ثانوي'
                        : stage === 'PREPARATORY'
                            ? 'إعدادي'
                            : stage === 'PRIMARY'
                                ? 'ابتدائي'
                                : 'أخرى';

                let enrollmentInfo = 'دخول عام بالسنتر';
                if (ci.enrollment) {
                    const e = ci.enrollment;
                    const parts: string[] = [];
                    if (e.packageId?.name) parts.push(`باقة: ${e.packageId.name}`);
                    if (e.privateTeachers && e.privateTeachers.length > 0) {
                        const tchs = e.privateTeachers
                            .map((pt) => pt.centerTeacherId?.name)
                            .filter(Boolean)
                            .join('، ');
                        if (tchs) parts.push(`حصص خاصة: ${tchs}`);
                    }
                    if (parts.length > 0) enrollmentInfo = parts.join(' | ');
                }

                const debt = ci.totalRemainingDebt || 0;
                const debtBadge =
                    debt > 0
                        ? `<span style="color: #b45309; font-weight: bold;">متبقي ${debt} ج.م</span>`
                        : `<span style="color: #15803d; font-weight: bold;">خالص</span>`;

                return `
                    <tr style="border-bottom: 1px solid #e5e7eb; text-align: right;">
                        <td style="padding: 7px; font-size: 11px; text-align: center;">${idx + 1}</td>
                        <td style="padding: 7px; font-size: 11px; font-weight: bold; font-family: monospace;">${student?.studentCode || '—'}</td>
                        <td style="padding: 7px; font-size: 12px; font-weight: bold;">${student?.studentName || '—'}</td>
                        <td style="padding: 7px; font-size: 11px;">${student?.gradeLevel || '—'} (${stageLabel})</td>
                        <td style="padding: 7px; font-size: 11px; text-align: center; font-weight: bold;">${timeStr}</td>
                        <td style="padding: 7px; font-size: 11px; text-align: center;"><span style="color: #166534; font-weight: bold; background-color: #dcfce7; padding: 2px 6px; border-radius: 4px;">حاضر بالسنتر</span></td>
                        <td style="padding: 7px; font-size: 11px;">${enrollmentInfo}</td>
                        <td style="padding: 7px; font-size: 11px; text-align: center;">${debtBadge}</td>
                    </tr>
                `;
            })
            .join('');

        const html = `
            <!DOCTYPE html>
            <html dir="rtl" lang="ar">
            <head>
                <meta charset="utf-8" />
                <title>كشف حضور واستقبال السنتر اليومي - ${selectedDate}</title>
                <style>
                    body {
                        font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif;
                        direction: rtl;
                        margin: 20px;
                        color: #111827;
                    }
                    .header {
                        display: flex;
                        justify-content: space-between;
                        align-items: center;
                        border-bottom: 2px solid #2563eb;
                        padding-bottom: 12px;
                        margin-bottom: 16px;
                    }
                    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
                    th {
                        background-color: #f3f4f6;
                        padding: 8px;
                        font-size: 11px;
                        font-weight: bold;
                        border-bottom: 2px solid #d1d5db;
                        text-align: right;
                    }
                </style>
            </head>
            <body>
                <div class="header">
                    <div>
                        <h2 style="margin: 0; font-size: 20px; font-weight: 900;">كشف حضور واستقبال السنتر اليومي</h2>
                        <div style="font-size: 12px; color: #4b5563; margin-top: 4px;">التاريخ: ${dateStr}</div>
                    </div>
                    <div style="text-align: left; font-size: 11px; color: #6b7280;">
                        <div>إجمالي الحضور: ${allCheckIns.length} طالب | الغياب: ${allAbsentStudents.length} طالب</div>
                    </div>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th style="width: 25px; text-align: center;">#</th>
                            <th style="width: 75px;">الكود</th>
                            <th>اسم الطالب</th>
                            <th>الصف والمرحلة</th>
                            <th style="text-align: center; width: 75px;">وقت الدخول</th>
                            <th style="text-align: center; width: 95px;">الحالة</th>
                            <th>الاشتراكات والحصص</th>
                            <th style="text-align: center; width: 85px;">الموقف المالي</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            </body>
            </html>
        `;

        printHtmlContent(html, `كشف_حضور_السنتر_${selectedDate}`);
    };



    // ── Stage Sections for Mode 2 (Quick Check-In) ────────────────────────────
    const stageSections = [
        {
            key: 'SECONDARY' as const,
            title: 'المرحلة الثانوية',
            subtitle: 'الصف الأول الثانوي، الصف الثاني الثانوي، الصف الثالث الثانوي',
            grades: STAGE_HIERARCHY_MAP.SECONDARY.grades,
            icon: GraduationCap,
            items: secondaryCheckIns,
            absent: secondaryAbsent,
            headerClass: 'bg-gradient-to-l from-indigo-50/90 via-white to-indigo-50/20 border-b border-indigo-100',
            iconBoxClass: 'bg-indigo-600 text-white shadow-xs',
            badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
            emptyText: 'لا يوجد حضور مسجل لطلاب المرحلة الثانوية اليوم حتى الآن.',
        },
        {
            key: 'PREPARATORY' as const,
            title: 'المرحلة الإعدادية',
            subtitle: 'الصف الأول الإعدادي، الصف الثاني الإعدادي، الصف الثالث الإعدادي',
            grades: STAGE_HIERARCHY_MAP.PREPARATORY.grades,
            icon: BookOpen,
            items: prepCheckIns,
            absent: prepAbsent,
            headerClass: 'bg-gradient-to-l from-emerald-50/90 via-white to-emerald-50/20 border-b border-emerald-100',
            iconBoxClass: 'bg-emerald-600 text-white shadow-xs',
            badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            emptyText: 'لا يوجد حضور مسجل لطلاب المرحلة الإعدادية اليوم حتى الآن.',
        },
        {
            key: 'PRIMARY' as const,
            title: 'المرحلة الابتدائية',
            subtitle: 'صفوف المرحلة الابتدائية (من الصف الأول إلى السادس الابتدائي)',
            grades: STAGE_HIERARCHY_MAP.PRIMARY.grades,
            icon: Layers,
            items: primaryCheckIns,
            absent: primaryAbsent,
            headerClass: 'bg-gradient-to-l from-amber-50/90 via-white to-amber-50/20 border-b border-amber-100',
            iconBoxClass: 'bg-amber-600 text-white shadow-xs',
            badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
            emptyText: 'لا يوجد حضور مسجل لطلاب المرحلة الابتدائية اليوم حتى الآن.',
        },
    ];

    const visibleSections =
        activeStageFilter === 'ALL'
            ? stageSections
            : stageSections.filter((s) => s.key === activeStageFilter);

    return (
        <div className="space-y-5 pb-16" dir="rtl">
            {/* ── Top Header ─────────────────────────────────────────────────── */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/80 backdrop-blur-md p-4 sm:p-6 rounded-2xl border border-gray-100 shadow-xs">
                <div>
                    <h1 className="text-xl sm:text-2xl font-black text-gray-900 flex items-center gap-2.5">
                        <CalendarCheck className="h-7 w-7 text-primary shrink-0" />
                        <span>الحضور والغياب بالسنتر</span>
                    </h1>
                    <p className="text-xs sm:text-sm text-gray-500 mt-1">
                        اختر بين تحضير حصص اليوم المجدولة (مع السناب شوت وإشعارات الحصة) أو التحضير السريع على بوابة السنتر.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <BranchSwitcher />
                    <div className="flex items-center gap-2 bg-gray-50 px-3 py-1.5 rounded-xl border border-gray-200">
                        <span className="text-xs font-bold text-gray-600">التاريخ:</span>
                        <Input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => setSelectedDate(e.target.value)}
                            className="h-8 w-36 rounded-lg border-gray-200 text-xs font-bold bg-white"
                        />
                    </div>
                </div>
            </div>

            {/* ── Two-Mode Switcher Bar (حصص اليوم vs التحضير السريع) ─────────── */}
            <div className="bg-white p-2.5 rounded-2xl border border-gray-100 shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="grid grid-cols-2 sm:flex items-center gap-2 p-1 bg-gray-100/90 rounded-xl">
                    <button
                        type="button"
                        onClick={() => setActiveTab('CLASSES')}
                        className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black transition-all ${activeTab === 'CLASSES'
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'text-gray-600 hover:text-gray-900'
                            }`}
                    >
                        <ClipboardList className="w-4 h-4 shrink-0" />
                        <span>حصص اليوم والغياب</span>
                        <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${activeTab === 'CLASSES'
                                    ? 'bg-white/20 text-white'
                                    : 'bg-gray-200 text-gray-700'
                                }`}
                        >
                            {rawTodayClasses.length} حصة
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveTab('GATE_CHECKIN')}
                        className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black transition-all ${activeTab === 'GATE_CHECKIN'
                                ? 'bg-primary text-white shadow-sm'
                                : 'text-gray-600 hover:text-gray-900'
                            }`}
                    >
                        <LogIn className="w-4 h-4 shrink-0" />
                        <span>التحضير السريع (بوابة السنتر)</span>
                        <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${activeTab === 'GATE_CHECKIN'
                                    ? 'bg-white/20 text-white'
                                    : 'bg-gray-200 text-gray-700'
                                }`}
                        >
                            {allCheckIns.length} حاضر
                        </span>
                    </button>
                </div>

                <div className="flex items-center gap-2 justify-end">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleToggleMute}
                        className="rounded-xl border-gray-200 h-9 px-3 gap-1.5 text-xs font-bold text-gray-600"
                    >
                        {isMuted ? (
                            <VolumeX className="w-4 h-4 text-rose-500" />
                        ) : (
                            <Volume2 className="w-4 h-4 text-emerald-600" />
                        )}
                        <span>{isMuted ? 'صامت' : 'الصوت مفعّل'}</span>
                    </Button>
                    <Link href="/center/reports">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="rounded-xl border-gray-200 h-9 px-3 gap-1.5 text-xs font-bold text-indigo-700 bg-indigo-50/50 hover:bg-indigo-100"
                        >
                            <Printer className="w-4 h-4" />
                            <span>طباعة كشف أسبوعي</span>
                        </Button>
                    </Link>
                </div>
            </div>

            {/* ════════════════════════════════════════════════════════════════════ */}
            {/* MODE 1: TODAY'S SCHEDULED CLASSES (حصص اليوم والغياب)               */}
            {/* ════════════════════════════════════════════════════════════════════ */}
            {activeTab === 'CLASSES' && (
                <div className="space-y-6">
                    {/* Stage -> Grade Compact Modal Trigger Bar */}
                    <div className="bg-white p-3.5 sm:px-5 rounded-2xl border border-gray-100 shadow-xs flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setIsClassStageModalOpen(true)}
                                className="rounded-xl border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100 text-indigo-800 font-black text-xs h-9 px-3.5 gap-2"
                            >
                                <Layers className="w-4 h-4 text-indigo-600" />
                                <span>
                                    المرحلة والصف:{' '}
                                    {classStageFilter === 'ALL'
                                        ? 'كل المراحل والصفوف'
                                        : classGradeFilter === 'ALL'
                                            ? STAGE_HIERARCHY_MAP[classStageFilter].label
                                            : `${STAGE_HIERARCHY_MAP[classStageFilter].shortLabel} — ${classGradeFilter}`}
                                </span>
                            </Button>

                            {(classStageFilter !== 'ALL' || classGradeFilter !== 'ALL') && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                        setClassStageFilter('ALL');
                                        setClassGradeFilter('ALL');
                                    }}
                                    className="h-8 px-2.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 gap-1"
                                >
                                    <X className="w-3.5 h-3.5" />
                                    <span>إلغاء التصفية</span>
                                </Button>
                            )}
                        </div>

                        <label className="flex items-center gap-2 text-xs font-bold text-gray-600 cursor-pointer bg-gray-50 px-3 py-1.5 rounded-xl border border-gray-200">
                            <input
                                type="checkbox"
                                checked={includeAllClasses}
                                onChange={(e) => setIncludeAllClasses(e.target.checked)}
                                className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span>عرض كل حصص السنتر (حتى غير المجدولة اليوم)</span>
                        </label>
                    </div>

                    {/* ── TODAY'S CLASSES HORIZONTAL CARDS (حصص اليوم مرتبة وموفرة للمساحة) ───────────── */}
                    <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-gray-200/80 shadow-xs space-y-2.5">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                            <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-black shadow-xs shrink-0">
                                    <CalendarCheck className="w-4 h-4" />
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-sm sm:text-base font-black text-gray-900 flex items-center gap-2">
                                        <span>حصص اليوم ({todaySessionsData?.arabicDay || ''})</span>
                                        <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 text-xs font-black">
                                            {filteredTodayClasses.length} حصة
                                        </Badge>
                                    </h2>
                                    <span className="text-[11px] text-gray-400 hidden md:inline">
                                        (مرتبة بحسب الصف الدراسي — اضغط على الحصة لفتح الكشف)
                                    </span>
                                </div>
                            </div>
                        </div>

                        {loadingTodaySessions ? (
                            <div className="py-6 text-center text-xs text-gray-400 flex items-center justify-center gap-2">
                                <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                                <span>جاري تحميل حصص اليوم...</span>
                            </div>
                        ) : filteredTodayClasses.length === 0 ? (
                            <div className="py-8 text-center space-y-2.5 bg-gray-50/60 rounded-xl border border-dashed border-gray-200 p-5">
                                <CalendarCheck className="w-8 h-8 text-gray-300 mx-auto" />
                                <div className="space-y-1">
                                    <p className="text-xs sm:text-sm font-bold text-gray-700">
                                        لا توجد حصص مجدولة ليوم ({todaySessionsData?.arabicDay || selectedDate}) في هذا القسم
                                    </p>
                                    <p className="text-[11px] text-gray-400">
                                        يمكنك إظهار جميع حصص السنتر حتى غير المجدولة اليوم بالضغط على الزر بالأسفل.
                                    </p>
                                </div>
                                {!includeAllClasses && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setIncludeAllClasses(true)}
                                        className="rounded-xl text-xs font-bold border-indigo-200 text-indigo-700 hover:bg-indigo-50 h-8"
                                    >
                                        عرض كل الحصص المسجلة بالسنتر
                                    </Button>
                                )}
                            </div>
                        ) : (
                            <div className="space-y-3 pt-0.5">
                                {groupedStages.map((stage) => (
                                    <div key={stage.id} className="space-y-2">
                                        <div className="flex items-center gap-2 pt-1 first:pt-0">
                                            <span className={`text-[11px] sm:text-xs font-black px-2.5 py-0.5 rounded-lg border flex items-center gap-1.5 shadow-2xs ${stage.badgeColor}`}>
                                                <Layers className="w-3.5 h-3.5 shrink-0" />
                                                <span>{stage.label}</span>
                                                <span className="opacity-75 text-[10px] font-bold">({stage.classes.length} حصة)</span>
                                            </span>
                                            <div className="flex-1 h-px bg-gray-100" />
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
                                            {stage.classes.map((cls) => {
                                                const isCompleted = cls.sessionStatus === 'COMPLETED';
                                                const isInProgress = cls.sessionStatus === 'IN_PROGRESS';

                                                return (
                                                    <div
                                                        key={cls.group._id}
                                                        onClick={() => {
                                                            router.push(`/center/attendance/${cls.group._id}?date=${selectedDate}`);
                                                        }}
                                                        role="button"
                                                        tabIndex={0}
                                                        className={`p-3 rounded-2xl border-2 cursor-pointer transition-all flex flex-col justify-between gap-2 relative overflow-hidden group hover:scale-[1.01] hover:shadow-md active:scale-[0.99] ${
                                                            isCompleted
                                                                ? 'border-emerald-200 bg-emerald-50/20 hover:border-emerald-400'
                                                                : isInProgress
                                                                    ? 'border-amber-300 bg-amber-50/25 hover:border-amber-400'
                                                                    : 'border-gray-200/90 bg-white hover:border-indigo-400'
                                                        }`}
                                                    >
                                                        <div>
                                                            <div className="flex items-center justify-between gap-1 mb-1.5">
                                                                <span className="text-[10px] sm:text-[11px] font-black text-indigo-950 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 leading-tight">
                                                                    {cls.group.gradeLevel}
                                                                </span>
                                                                {isCompleted ? (
                                                                    <span className="inline-flex items-center gap-0.5 bg-emerald-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0">
                                                                        <CheckCheck className="w-2.5 h-2.5" />
                                                                        منتهية
                                                                    </span>
                                                                ) : isInProgress ? (
                                                                    <span className="inline-flex items-center bg-amber-500 text-white text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0">
                                                                        جارية
                                                                    </span>
                                                                ) : null}
                                                            </div>

                                                            <h3 className="font-black text-gray-900 text-xs sm:text-sm truncate group-hover:text-indigo-600 transition-colors">
                                                                {cls.group.name}
                                                            </h3>
                                                            <p className="text-[10px] sm:text-[11px] text-gray-500 font-semibold truncate mt-0.5">
                                                                {cls.teacher?.name || 'مدرس بالسنتر'}
                                                                {cls.subject && cls.subject !== cls.group.name ? ` — ${cls.subject}` : ''}
                                                            </p>
                                                        </div>

                                                        <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-[10px]">
                                                            <span className="flex items-center gap-1 font-bold text-gray-600">
                                                                <Clock className="w-3 h-3 text-indigo-600 shrink-0" />
                                                                {cls.scheduledTime || '—'}
                                                            </span>
                                                            <span className={`font-black px-1.5 py-0.5 rounded text-[10px] ${
                                                                isCompleted
                                                                    ? 'bg-emerald-100 text-emerald-800'
                                                                    : (cls.presentCount + cls.lateCount) > 0
                                                                        ? 'bg-indigo-100 text-indigo-800'
                                                                        : 'bg-gray-100 text-gray-600'
                                                            }`}>
                                                                {cls.presentCount + cls.lateCount} / {cls.totalEnrolled} حاضر
                                                            </span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    </div>
            )}

            {/* ════════════════════════════════════════════════════════════════════ */}
            {/* MODE 2: QUICK GATE CHECK-IN (التحضير السريع متعدد الحصص)             */}
            {/* ════════════════════════════════════════════════════════════════════ */}
            {activeTab === 'GATE_CHECKIN' && (() => {
                const filteredPresentList = allCheckIns.filter((ci) => {
                    const grade = ci.studentId?.gradeLevel;
                    const stg = getStageForGrade(grade);
                    if (activeStageFilter !== 'ALL' && stg !== activeStageFilter) return false;
                    if (activeQuickGradeFilter !== 'ALL' && grade !== activeQuickGradeFilter) return false;
                    return true;
                });

                const filteredAbsentList = allAbsentStudents.filter((s: any) => {
                    const stg = getStageForGrade(s.gradeLevel);
                    if (activeStageFilter !== 'ALL' && stg !== activeStageFilter) return false;
                    if (activeQuickGradeFilter !== 'ALL' && s.gradeLevel !== activeQuickGradeFilter) return false;
                    return true;
                });

                const todayAvailableClasses = rawTodayClasses.filter((c) => c.isScheduledToday);

                return (
                    <div className="space-y-5">
                        {/* 1. Compact & Clean Action Header + Multi-Session Pre-Select Bar */}
                        <div className="bg-white border border-gray-200 p-4 sm:p-5 rounded-2xl shadow-xs space-y-4">
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                    <div className="w-11 h-11 rounded-xl bg-primary text-white flex items-center justify-center shadow-xs shrink-0">
                                        <QrCode className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h2 className="text-base sm:text-lg font-black text-gray-900">
                                            التحضير السريع (باركود / يدوي) لأكثر من حصة معاً
                                        </h2>
                                        <p className="text-xs text-gray-500">
                                            امسح الكارت أو ابحث بالاسم لتحضير الطالب في حصة أو أكثر في نفس اللحظة مع كشف اليوم السابق والمصاريف.
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
                                    <Button
                                        type="button"
                                        variant={showCamera ? 'destructive' : 'outline'}
                                        size="sm"
                                        onClick={() => setShowCamera(!showCamera)}
                                        className="rounded-xl h-9 px-2.5 sm:px-3 gap-1.5 text-xs font-bold w-full sm:w-auto justify-center"
                                    >
                                        <Camera className="w-4 h-4 shrink-0" />
                                        <span className="truncate">{showCamera ? 'إغلاق الكاميرا' : 'مسح بالكاميرا'}</span>
                                    </Button>

                                    <Button
                                        type="button"
                                        variant={showPinClassesBar || pinnedGroupIds.length > 0 ? 'default' : 'outline'}
                                        size="sm"
                                        onClick={() => setShowPinClassesBar(!showPinClassesBar)}
                                        className={`rounded-xl h-9 px-2.5 sm:px-3 gap-1.5 text-xs font-bold w-full sm:w-auto justify-center ${
                                            pinnedGroupIds.length > 0
                                                ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                                : ''
                                        }`}
                                    >
                                        <CheckCheck className="w-4 h-4 shrink-0" />
                                        <span className="truncate">
                                            {pinnedGroupIds.length > 0
                                                ? `مثبّت (${pinnedGroupIds.length}) حصص`
                                                : 'تثبيت حصص اليوم'}
                                        </span>
                                    </Button>

                                    <Button
                                        type="button"
                                        onClick={() => handleSendAbsenteeMessages(activeQuickGradeFilter)}
                                        disabled={notifyAbsenteesMutation.isPending || allAbsentStudents.length === 0}
                                        className="rounded-xl h-9 px-2.5 sm:px-3 gap-1.5 text-xs font-black bg-rose-600 hover:bg-rose-700 text-white w-full sm:w-auto justify-center"
                                    >
                                        {notifyAbsenteesMutation.isPending ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                        ) : (
                                            <BellRing className="w-3.5 h-3.5 shrink-0" />
                                        )}
                                        <span className="truncate">إشعار الغائبين ({allAbsentStudents.length})</span>
                                    </Button>

                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={handlePrintDailySheet}
                                        className="rounded-xl border-gray-200 h-9 px-2.5 sm:px-3 gap-1.5 text-xs font-bold text-gray-700 w-full sm:w-auto justify-center"
                                    >
                                        <Printer className="w-4 h-4 text-primary shrink-0" />
                                        <span className="truncate">طباعة اليوم</span>
                                    </Button>
                                </div>
                            </div>

                            {/* Optional Pre-Select / Pin Multiple Classes Bar */}
                            {(showPinClassesBar || pinnedGroupIds.length > 0) && (
                                <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200/80 space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-xs font-black text-indigo-950">
                                            اختر حصة أو أكثر لتسجيل الطالب فيها تلقائياً فور المسح أو الاختيار اليدوي:
                                        </span>
                                        {pinnedGroupIds.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => setPinnedGroupIds([])}
                                                className="text-xs font-bold text-rose-600 hover:underline"
                                            >
                                                إلغاء تثبيت الحصص ({pinnedGroupIds.length})
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                                        {todayAvailableClasses.length === 0 ? (
                                            <span className="text-xs text-gray-500">
                                                لا توجد حصص مجدولة في هذا اليوم لتثبيتها.
                                            </span>
                                        ) : (
                                            todayAvailableClasses
                                                .map((c) => c.group)
                                                .map((grp) => {
                                                    const isPinned = pinnedGroupIds.includes(grp._id);
                                                    return (
                                                        <button
                                                            key={grp._id}
                                                            type="button"
                                                            onClick={() =>
                                                                setPinnedGroupIds((prev) =>
                                                                    prev.includes(grp._id)
                                                                        ? prev.filter((id) => id !== grp._id)
                                                                        : [...prev, grp._id]
                                                                )
                                                            }
                                                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                                                                isPinned
                                                                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                                                    : 'bg-white text-gray-700 border-gray-200 hover:border-indigo-300'
                                                            }`}
                                                        >
                                                            <span>{isPinned ? '✓' : '+'}</span>
                                                            <span>{grp.name}</span>
                                                            <span className="text-[10px] opacity-75">({grp.gradeLevel})</span>
                                                        </button>
                                                    );
                                                })
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Camera QR Scanner */}
                            {showCamera && (
                                <div className="relative rounded-2xl overflow-hidden border-2 border-primary/30 bg-black/5 p-2 max-w-xl mx-auto">
                                    <div className="flex items-center justify-between pb-2 px-2 text-xs font-bold text-gray-700">
                                        <span>وجّه الكاميرا نحو باركود أو QR كارت الطالب</span>
                                        <button
                                            type="button"
                                            onClick={() => setShowCamera(false)}
                                            className="text-gray-400 hover:text-gray-700 p-1"
                                        >
                                            <X className="w-4 h-4" />
                                        </button>
                                    </div>
                                    <QrScanner
                                        mode="attendance"
                                        keepOpen={true}
                                        autoStart={true}
                                        onScanned={(code) => triggerCheckInForCode(code, 'QR_SCAN')}
                                    />
                                </div>
                            )}

                            {/* Smart Barcode + Manual Autocomplete Search Input */}
                            <div className="relative">
                                <form onSubmit={handleBarcodeSubmit} className="flex flex-col sm:flex-row items-center gap-2.5">
                                    <div className="relative flex-1 w-full">
                                        <QrCode className="absolute right-4 top-1/2 -translate-y-1/2 h-5 w-5 text-primary" />
                                        <Input
                                            ref={barcodeInputRef}
                                            value={barcodeInput}
                                            onChange={(e) => {
                                                setBarcodeInput(e.target.value);
                                                setShowManualSuggestions(true);
                                            }}
                                            onFocus={() => setShowManualSuggestions(true)}
                                            placeholder="امسح الباركود، أو اكتب اسم الطالب / الكود / رقم الموبايل للتحضير اليدوي..."
                                            className="pr-12 h-12 text-sm font-bold bg-gray-50/60 focus:bg-white rounded-xl border-gray-300 focus:border-primary"
                                            autoFocus={!showCamera}
                                            disabled={checkInMutation.isPending}
                                        />
                                    </div>
                                    <Button
                                        type="submit"
                                        disabled={checkInMutation.isPending || !barcodeInput.trim()}
                                        className="h-12 px-7 rounded-xl font-black text-sm w-full sm:w-auto shrink-0"
                                    >
                                        {checkInMutation.isPending ? 'جاري التحضير...' : 'تحضير الطالب'}
                                    </Button>
                                </form>

                                {/* Manual Autocomplete Dropdown (Mobile & Desktop Optimized) */}
                                {showManualSuggestions && manualStudentSuggestions.length > 0 && (
                                    <div className="absolute z-30 top-full mt-1.5 w-full bg-white rounded-2xl border border-gray-200 shadow-xl overflow-hidden">
                                        <div className="px-3.5 py-2 bg-gray-50 border-b border-gray-100 flex items-center justify-between text-[11px] font-bold text-gray-500">
                                            <span className="truncate">نتائج البحث اليدوي (اضغط لتحضير الطالب)</span>
                                            <button
                                                type="button"
                                                onClick={() => setShowManualSuggestions(false)}
                                                className="text-gray-500 hover:text-gray-800 px-1.5 py-0.5 rounded bg-white border border-gray-200 shrink-0"
                                            >
                                                إغلاق ✕
                                            </button>
                                        </div>
                                        <div className="max-h-72 overflow-y-auto divide-y divide-gray-100">
                                            {manualStudentSuggestions.map((st) => (
                                                <button
                                                    key={st._id}
                                                    type="button"
                                                    onClick={() => triggerCheckInForCode(st.studentCode || st._id, 'MANUAL')}
                                                    className="w-full p-3 text-right hover:bg-primary/5 flex items-center justify-between gap-2.5 transition-colors"
                                                >
                                                    <div className="min-w-0 flex-1 space-y-1">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <span className="font-black text-sm text-gray-900 break-words">
                                                                {st.studentName}
                                                            </span>
                                                            <span className="font-mono text-[11px] font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded border border-gray-200 shrink-0">
                                                                {st.studentCode}
                                                            </span>
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 font-medium">
                                                            <span>{st.gradeLevel}</span>
                                                            {(st.studentPhone || st.parentPhone) && (
                                                                <span className="font-mono dir-ltr">
                                                                    • {st.studentPhone || st.parentPhone}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <span className="px-3 py-1.5 rounded-xl bg-primary text-white text-xs font-black shrink-0 shadow-2xs">
                                                        تحضير ←
                                                    </span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Quick Toggle: Auto-attend scheduled classes today */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-gray-600">
                                <label className="flex items-center gap-2 font-bold cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={autoAttendScheduledToday}
                                        onChange={(e) => setAutoAttendScheduledToday(e.target.checked)}
                                        className="rounded border-gray-300 text-primary focus:ring-primary"
                                    />
                                    <span>
                                        تحضير الطالب تلقائياً في جميع حصصه المجدولة اليوم فور المسح (مع إمكانية تعديلها من الكارت)
                                    </span>
                                </label>
                            </div>
                        </div>

                        {/* 2. LARGE & CLEAR LIVE SCAN HUD CARD (مع الحصة/اليوم اللي فات + المصاريف + تحديد أكثر من حصة) */}
                        {lastCheckIn && (() => {
                            const hasDebt = !!lastCheckIn.financialStatus.hasDebt;
                            const prev = lastCheckIn.previousAttendance;
                            const wasAbsentLast = prev?.lastStatus === 'ABSENT';
                            const isDoubleAlert = hasDebt && wasAbsentLast;

                            const cardTheme = isDoubleAlert
                                ? 'bg-rose-50/95 border-rose-400 ring-4 ring-rose-500/15'
                                : hasDebt
                                ? 'bg-amber-50/95 border-amber-400 ring-4 ring-amber-500/15'
                                : wasAbsentLast
                                ? 'bg-orange-50/95 border-orange-400 ring-4 ring-orange-500/15'
                                : 'bg-emerald-50/95 border-emerald-400 ring-4 ring-emerald-500/15';

                            const avatarTheme = isDoubleAlert
                                ? 'bg-rose-600 text-white'
                                : hasDebt
                                ? 'bg-amber-500 text-white'
                                : wasAbsentLast
                                ? 'bg-orange-500 text-white'
                                : 'bg-emerald-600 text-white';

                            const selectedGroupNames = lastCheckIn.scheduledTodayGroups
                                .filter((g) => hudSelectedGroupIds.includes(g._id))
                                .map((g) => g.name);

                            return (
                                <div className={`relative p-4 sm:p-6 rounded-2xl sm:rounded-3xl border-2 shadow-md transition-all space-y-4 ${cardTheme}`}>
                                    {/* Top Row: Identity (Zero Mobile Overflow) */}
                                    <div className="flex items-start justify-between gap-2.5">
                                        <div className="flex items-start gap-3 min-w-0 flex-1">
                                            <div
                                                className={`w-12 h-12 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center text-lg sm:text-2xl font-black shrink-0 shadow-sm ${avatarTheme}`}
                                            >
                                                {lastCheckIn.student.studentName.charAt(0)}
                                            </div>
                                            <div className="min-w-0 flex-1 space-y-1.5">
                                                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                                                    <h3 className="text-base sm:text-2xl font-black text-gray-900 break-words leading-snug">
                                                        {lastCheckIn.student.studentName}
                                                    </h3>
                                                    <Badge variant="outline" className="font-mono font-bold text-xs sm:text-sm px-2 py-0.5 bg-white text-gray-800 border-gray-300 shrink-0">
                                                        {lastCheckIn.student.studentCode}
                                                    </Badge>
                                                    <Badge className="bg-emerald-600 text-white font-black text-[11px] sm:text-xs px-2.5 py-0.5 shrink-0">
                                                        ✅ حاضر ({hudSelectedGroupIds.length} حصة)
                                                    </Badge>
                                                </div>
                                                <div className="text-xs font-bold text-gray-600 flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                                                    <span>الصف: {lastCheckIn.student.gradeLevel}</span>
                                                    {lastCheckIn.student.studentPhone && (
                                                        <span>الهاتف: {lastCheckIn.student.studentPhone}</span>
                                                    )}
                                                    <span>
                                                        وقت الدخول:{' '}
                                                        {new Date(lastCheckIn.checkIn.checkInTime).toLocaleTimeString('ar-EG', {
                                                            hour: '2-digit',
                                                            minute: '2-digit',
                                                        })}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => setLastCheckIn(null)}
                                            className="shrink-0 text-gray-500 hover:text-gray-800 bg-white/90 hover:bg-white rounded-xl p-1.5 sm:p-2 border border-gray-200 shadow-2xs"
                                            aria-label="إغلاق"
                                        >
                                            <X className="w-4 h-4 sm:w-5 sm:h-5" />
                                        </button>
                                    </div>

                                    {/* Middle Row: 2 Big Clear Boxes (Previous Day/Session Status + Financial Status Only) */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {/* Box 1: Previous Day Attendance */}
                                        <div
                                            className={`p-3.5 sm:p-4 rounded-2xl border-2 flex items-center gap-3 ${
                                                wasAbsentLast
                                                    ? 'bg-rose-100/90 border-rose-300 text-rose-950'
                                                    : prev?.hasHistory
                                                    ? 'bg-white/90 border-emerald-300 text-emerald-950'
                                                    : 'bg-white/90 border-gray-200 text-gray-800'
                                            }`}
                                        >
                                            <div
                                                className={`w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shrink-0 font-black text-lg sm:text-xl ${
                                                    wasAbsentLast
                                                        ? 'bg-rose-600 text-white'
                                                        : prev?.hasHistory
                                                        ? 'bg-emerald-600 text-white'
                                                        : 'bg-gray-200 text-gray-700'
                                                }`}
                                            >
                                                {wasAbsentLast ? '!' : '✓'}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="text-[11px] sm:text-xs font-bold opacity-75">
                                                    موقف الحضور المرة اللي فاتت
                                                </div>
                                                <div className="text-sm sm:text-lg font-black mt-0.5 leading-snug break-words">
                                                    {prev?.label || 'حضر المرة السابقة'}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Box 2: Financial Status (Display Only - No Fee Collection Button) */}
                                        <div
                                            className={`p-3.5 sm:p-4 rounded-2xl border-2 flex items-center gap-3 ${
                                                hasDebt
                                                    ? 'bg-amber-100/90 border-amber-400 text-amber-950'
                                                    : 'bg-white/90 border-emerald-300 text-emerald-950'
                                            }`}
                                        >
                                            <div
                                                className={`w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shrink-0 ${
                                                    hasDebt
                                                        ? 'bg-amber-600 text-white'
                                                        : 'bg-emerald-600 text-white'
                                                }`}
                                            >
                                                <DollarSign className="w-5 h-5 sm:w-6 sm:h-6" />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="text-[11px] sm:text-xs font-bold opacity-75">
                                                    الموقف المالي والمصاريف
                                                </div>
                                                {hasDebt ? (
                                                    <div className="text-sm sm:text-lg font-black text-rose-700 mt-0.5">
                                                        عليه مصاريف متبقية:{' '}
                                                        <span className="text-base sm:text-xl underline">
                                                            {lastCheckIn.financialStatus.totalRemaining} ج.م
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <div className="text-sm sm:text-lg font-black text-emerald-800 mt-0.5">
                                                        ✅ الطالب خالص المصاريف
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Bottom Row: Multi-Select Dropdown for Today's Scheduled Classes */}
                                    <div className="bg-white/95 p-3.5 sm:p-5 rounded-2xl border border-gray-200 space-y-3">
                                        <div>
                                            <h4 className="text-sm sm:text-base font-black text-gray-900">
                                                اختر حصص اليوم التي سيحضرها الطالب ({lastCheckIn.todayArabicDay})
                                            </h4>
                                            <p className="text-[11px] sm:text-xs text-gray-500 mt-0.5">
                                                افتح القائمة المنسدلة لاختيار حصة أو أكثر من حصص اليوم الخاصة بالطالب ثم اضغط تأكيد.
                                            </p>
                                        </div>

                                        {lastCheckIn.scheduledTodayGroups.length > 0 ? (
                                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                                                {/* Multi-Select Dropdown Container */}
                                                <div className="relative flex-1 min-w-0">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setIsHudClassesDropdownOpen(!isHudClassesDropdownOpen)
                                                        }
                                                        className="w-full h-11 px-3.5 rounded-xl border-2 border-indigo-200 bg-white hover:border-indigo-400 text-right flex items-center justify-between gap-2 transition-all"
                                                    >
                                                        <div className="min-w-0 flex-1 truncate text-xs sm:text-sm font-black text-gray-900">
                                                            {selectedGroupNames.length > 0
                                                                ? `تم اختيار (${selectedGroupNames.length}) حصة: ${selectedGroupNames.join(' ، ')}`
                                                                : 'اضغط لاختيار الحصص من القائمة...'}
                                                        </div>
                                                        <span className="text-indigo-600 text-xs font-black shrink-0">
                                                            {isHudClassesDropdownOpen ? '▲ إغلاق' : '▼ اختر الحصص'}
                                                        </span>
                                                    </button>

                                                    {isHudClassesDropdownOpen && (
                                                        <div className="mt-1.5 w-full bg-white rounded-2xl border-2 border-indigo-200 shadow-lg overflow-hidden divide-y divide-gray-100">
                                                            {/* Select All / Clear All inside Dropdown */}
                                                            <div className="px-3.5 py-2 bg-indigo-50/70 flex items-center justify-between text-xs font-bold">
                                                                <span className="text-indigo-950">
                                                                    حصص اليوم المتاحة ({lastCheckIn.scheduledTodayGroups.length})
                                                                </span>
                                                                <div className="flex items-center gap-3">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            setHudSelectedGroupIds(
                                                                                lastCheckIn.scheduledTodayGroups.map(
                                                                                    (g) => g._id
                                                                                )
                                                                            )
                                                                        }
                                                                        className="text-indigo-700 hover:underline font-black"
                                                                    >
                                                                        تحديد الكل
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setHudSelectedGroupIds([])}
                                                                        className="text-rose-600 hover:underline"
                                                                    >
                                                                        إلغاء الكل
                                                                    </button>
                                                                </div>
                                                            </div>

                                                            {/* Dropdown Multi-Select Items */}
                                                            <div className="max-h-60 overflow-y-auto divide-y divide-gray-100">
                                                                {lastCheckIn.scheduledTodayGroups.map((group) => {
                                                                    const checked = hudSelectedGroupIds.includes(
                                                                        group._id
                                                                    );
                                                                    return (
                                                                        <button
                                                                            key={group._id}
                                                                            type="button"
                                                                            onClick={() =>
                                                                                handleToggleHudGroup(group._id)
                                                                            }
                                                                            className={`w-full p-3 text-right flex items-center justify-between gap-2.5 transition-colors ${
                                                                                checked
                                                                                    ? 'bg-indigo-50/90 text-indigo-950'
                                                                                    : 'bg-white hover:bg-gray-50 text-gray-800'
                                                                            }`}
                                                                        >
                                                                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                                                <div
                                                                                    className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-black shrink-0 border ${
                                                                                        checked
                                                                                            ? 'bg-indigo-600 border-indigo-600 text-white'
                                                                                            : 'bg-white border-gray-300 text-transparent'
                                                                                    }`}
                                                                                >
                                                                                    ✓
                                                                                </div>
                                                                                <div className="min-w-0 flex-1">
                                                                                    <div className="text-xs sm:text-sm font-black truncate">
                                                                                        {group.name}
                                                                                    </div>
                                                                                    {group.centerTeacher?.name && (
                                                                                        <div className="text-[11px] text-gray-500 truncate">
                                                                                            أ/ {group.centerTeacher.name}
                                                                                        </div>
                                                                                    )}
                                                                                </div>
                                                                            </div>
                                                                            {group.scheduleTime && (
                                                                                <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-[10px] font-bold text-gray-700 shrink-0">
                                                                                    {group.scheduleTime}
                                                                                </span>
                                                                            )}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>

                                                <Button
                                                    type="button"
                                                    onClick={() => {
                                                        setIsHudClassesDropdownOpen(false);
                                                        handleSaveHudGroups();
                                                    }}
                                                    disabled={updateGroupsMutation.isPending}
                                                    className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs sm:text-sm h-11 px-5 gap-1.5 w-full sm:w-auto justify-center shrink-0"
                                                >
                                                    {updateGroupsMutation.isPending ? (
                                                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                                    ) : (
                                                        <CheckCheck className="w-4 h-4 shrink-0" />
                                                    )}
                                                    <span>
                                                        تأكيد حضور الحصص ({hudSelectedGroupIds.length})
                                                    </span>
                                                </Button>
                                            </div>
                                        ) : (
                                            <p className="text-xs font-bold text-gray-500 py-2">
                                                لا توجد حصص مجدولة لهذا الطالب في يوم ({lastCheckIn.todayArabicDay}).
                                            </p>
                                        )}
                                    </div>
                                </div>
                            );
                        })()}

                        {/* 3. CLEAN & UNIFIED DAILY FEED (بدلاً من تكدس كروت المراحل) */}
                        <div className="bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden">
                            {/* Top Unified Filter & Tabs Bar */}
                            <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
                                {/* Present / Absent Switcher Tabs */}
                                <div className="flex items-center gap-2 bg-gray-100 p-1 rounded-xl w-full sm:w-auto">
                                    <button
                                        type="button"
                                        onClick={() => setQuickViewTab('PRESENT')}
                                        className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                                            quickViewTab === 'PRESENT'
                                                ? 'bg-emerald-600 text-white shadow-2xs'
                                                : 'text-gray-700 hover:text-gray-900'
                                        }`}
                                    >
                                        <CheckCircle2 className="w-4 h-4" />
                                        <span>الحاضرون اليوم ({filteredPresentList.length})</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setQuickViewTab('ABSENT')}
                                        className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                                            quickViewTab === 'ABSENT'
                                                ? 'bg-rose-600 text-white shadow-2xs'
                                                : 'text-gray-700 hover:text-gray-900'
                                        }`}
                                    >
                                        <XCircle className="w-4 h-4" />
                                        <span>الغائبون اليوم ({filteredAbsentList.length})</span>
                                    </button>
                                </div>

                                {/* Stage Pills + Grade Dropdown + Search */}
                                <div className="flex flex-wrap items-center gap-2">
                                    {[
                                        { id: 'ALL', label: 'كل المراحل' },
                                        { id: 'SECONDARY', label: 'ثانوي' },
                                        { id: 'PREPARATORY', label: 'إعدادي' },
                                        { id: 'PRIMARY', label: 'ابتدائي' },
                                    ].map((st) => (
                                        <button
                                            key={st.id}
                                            type="button"
                                            onClick={() => {
                                                setActiveStageFilter(st.id as any);
                                                setActiveQuickGradeFilter('ALL');
                                            }}
                                            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                                activeStageFilter === st.id
                                                    ? 'bg-gray-900 text-white'
                                                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                            }`}
                                        >
                                            {st.label}
                                        </button>
                                    ))}

                                    {activeStageFilter !== 'ALL' && activeStageFilter !== 'OTHER' && (
                                        <select
                                            value={activeQuickGradeFilter}
                                            onChange={(e) => setActiveQuickGradeFilter(e.target.value)}
                                            className="h-9 px-3 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold"
                                        >
                                            <option value="ALL">كل الصفوف</option>
                                            {STAGE_HIERARCHY_MAP[activeStageFilter].grades.map((g) => (
                                                <option key={g} value={g}>
                                                    {g}
                                                </option>
                                            ))}
                                        </select>
                                    )}

                                    <div className="relative flex-1 sm:w-56 min-w-[180px]">
                                        <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                                        <Input
                                            value={feedSearch}
                                            onChange={(e) => setFeedSearch(e.target.value)}
                                            placeholder="بحث في القائمة..."
                                            className="pr-8 h-9 text-xs rounded-xl bg-gray-50 border-gray-200"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Clean Feed Content */}
                            {loadingDailyCheckIns ? (
                                <div className="py-16 text-center text-xs text-gray-400">
                                    جاري تحميل سجل الحضور اليومي...
                                </div>
                            ) : quickViewTab === 'PRESENT' ? (
                                filteredPresentList.length === 0 ? (
                                    <div className="py-14 text-center text-xs text-gray-400">
                                        لا يوجد طلاب حاضرون مطابقون للفلتر الحالي.
                                    </div>
                                ) : (
                                    <>
                                        {/* Mobile Present Cards (Zero horizontal overflow) */}
                                        <div className="md:hidden divide-y divide-gray-100">
                                            {filteredPresentList.map((ci) => {
                                                const student = ci.studentId;
                                                const timeStr = new Date(ci.checkInTime).toLocaleTimeString('ar-EG', {
                                                    hour: '2-digit',
                                                    minute: '2-digit',
                                                });
                                                const debt = ci.totalRemainingDebt || 0;
                                                const attGroups = ci.attendedGroups || [];

                                                return (
                                                    <div key={ci._id} className="p-3.5 space-y-2.5">
                                                        <div className="flex items-start justify-between gap-2">
                                                            <div className="min-w-0 flex-1 space-y-1">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <span className="font-black text-sm text-gray-900 break-words">
                                                                        {student?.studentName || 'طالب'}
                                                                    </span>
                                                                    <span className="font-mono text-[11px] font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded shrink-0">
                                                                        {student?.studentCode || '—'}
                                                                    </span>
                                                                </div>
                                                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 font-bold">
                                                                    <span>{student?.gradeLevel || '—'}</span>
                                                                    <span className="font-mono">• {timeStr}</span>
                                                                </div>
                                                            </div>
                                                            <div className="shrink-0">
                                                                {debt > 0 ? (
                                                                    <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-[10px] font-black">
                                                                        متبقي {debt} ج.م
                                                                    </Badge>
                                                                ) : (
                                                                    <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-bold">
                                                                        خالص
                                                                    </Badge>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-wrap items-center gap-1">
                                                            {attGroups.length > 0 ? (
                                                                attGroups.map((g: any) => (
                                                                    <Badge
                                                                        key={g._id}
                                                                        variant="outline"
                                                                        className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] font-bold"
                                                                    >
                                                                        {g.name}
                                                                    </Badge>
                                                                ))
                                                            ) : (
                                                                <span className="text-[11px] text-gray-400">
                                                                    دخول سنتر فقط
                                                                </span>
                                                            )}
                                                        </div>

                                                        <div className="flex items-center gap-2 pt-1">
                                                            {student?.studentCode && (
                                                                <Button
                                                                    type="button"
                                                                    variant="outline"
                                                                    size="sm"
                                                                    onClick={() =>
                                                                        triggerCheckInForCode(
                                                                            student.studentCode,
                                                                            'MANUAL'
                                                                        )
                                                                    }
                                                                    className="w-full h-8 rounded-xl text-xs font-bold text-indigo-700 border-indigo-200 hover:bg-indigo-50"
                                                                >
                                                                    تعديل حصص اليوم
                                                                </Button>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {/* Desktop Present Table */}
                                        <div className="hidden md:block overflow-x-auto">
                                            <table className="w-full text-sm">
                                                <thead>
                                                    <tr className="border-b border-gray-100 bg-gray-50/70 text-right text-xs text-gray-500">
                                                        <th className="px-4 py-3 font-bold">وقت الدخول</th>
                                                        <th className="px-4 py-3 font-bold">الكود</th>
                                                        <th className="px-4 py-3 font-bold">الطالب</th>
                                                        <th className="px-4 py-3 font-bold">الصف</th>
                                                        <th className="px-4 py-3 font-bold">الحصص المحضّرة اليوم</th>
                                                        <th className="px-4 py-3 font-bold text-center">المصاريف</th>
                                                        <th className="px-4 py-3 font-bold text-center">إجراءات</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-gray-100">
                                                    {filteredPresentList.map((ci) => {
                                                        const student = ci.studentId;
                                                        const timeStr = new Date(ci.checkInTime).toLocaleTimeString('ar-EG', {
                                                            hour: '2-digit',
                                                            minute: '2-digit',
                                                        });
                                                        const debt = ci.totalRemainingDebt || 0;
                                                        const attGroups = ci.attendedGroups || [];

                                                        return (
                                                            <tr key={ci._id} className="hover:bg-gray-50/70">
                                                                <td className="px-4 py-3 font-mono text-xs font-bold text-gray-600">
                                                                    {timeStr}
                                                                </td>
                                                                <td className="px-4 py-3 font-mono text-xs font-bold text-gray-700">
                                                                    {student?.studentCode || '—'}
                                                                </td>
                                                                <td className="px-4 py-3 font-black text-gray-900">
                                                                    {student?.studentName || 'طالب'}
                                                                </td>
                                                                <td className="px-4 py-3 text-xs font-bold text-gray-600">
                                                                    {student?.gradeLevel || '—'}
                                                                </td>
                                                                <td className="px-4 py-3">
                                                                    <div className="flex flex-wrap items-center gap-1">
                                                                        {attGroups.length > 0 ? (
                                                                            attGroups.map((g: any) => (
                                                                                <Badge
                                                                                    key={g._id}
                                                                                    variant="outline"
                                                                                    className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] font-bold"
                                                                                >
                                                                                    {g.name}
                                                                                </Badge>
                                                                            ))
                                                                        ) : (
                                                                            <span className="text-[11px] text-gray-400">
                                                                                دخول سنتر فقط
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </td>
                                                                <td className="px-4 py-3 text-center">
                                                                    {debt > 0 ? (
                                                                        <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-[10px] font-black">
                                                                            متبقي {debt} ج.م
                                                                        </Badge>
                                                                    ) : (
                                                                        <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-bold">
                                                                            خالص
                                                                        </Badge>
                                                                    )}
                                                                </td>
                                                                <td className="px-4 py-3 text-center">
                                                                    {student?.studentCode && (
                                                                        <Button
                                                                            type="button"
                                                                            variant="outline"
                                                                            size="sm"
                                                                            onClick={() =>
                                                                                triggerCheckInForCode(
                                                                                    student.studentCode,
                                                                                    'MANUAL'
                                                                                )
                                                                            }
                                                                            className="h-8 px-3 rounded-xl text-xs font-bold text-indigo-700 border-indigo-200 hover:bg-indigo-50"
                                                                        >
                                                                            تعديل الحصص
                                                                        </Button>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                )
                            ) : filteredAbsentList.length === 0 ? (
                                <div className="py-14 text-center text-xs text-gray-400">
                                    لا يوجد طلاب غائبون مطابقون للفلتر الحالي.
                                </div>
                            ) : (
                                <>
                                    {/* Mobile Absent Cards (Zero horizontal overflow) */}
                                    <div className="md:hidden divide-y divide-gray-100">
                                        {filteredAbsentList.slice(0, 150).map((s: any) => (
                                            <div key={s._id} className="p-3.5 flex items-center justify-between gap-2.5">
                                                <div className="min-w-0 flex-1 space-y-1">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span className="font-black text-sm text-gray-900 break-words">
                                                            {s.studentName}
                                                        </span>
                                                        <span className="font-mono text-[11px] font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded shrink-0">
                                                            {s.studentCode || '—'}
                                                        </span>
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 font-medium">
                                                        <span>{s.gradeLevel}</span>
                                                        {(s.parentPhone || s.studentPhone) && (
                                                            <span className="font-mono dir-ltr">
                                                                • {s.parentPhone || s.studentPhone}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={() =>
                                                        triggerCheckInForCode(s.studentCode || s._id, 'MANUAL')
                                                    }
                                                    disabled={checkInMutation.isPending}
                                                    className="h-8 px-3 rounded-xl text-xs font-bold bg-primary hover:bg-primary/90 text-white shrink-0"
                                                >
                                                    تحضير ←
                                                </Button>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Desktop Absent Table */}
                                    <div className="hidden md:block overflow-x-auto">
                                        <table className="w-full text-sm">
                                            <thead>
                                                <tr className="border-b border-gray-100 bg-rose-50/40 text-right text-xs text-gray-500">
                                                    <th className="px-4 py-3 font-bold">الكود</th>
                                                    <th className="px-4 py-3 font-bold">اسم الطالب الغائب</th>
                                                    <th className="px-4 py-3 font-bold">الصف</th>
                                                    <th className="px-4 py-3 font-bold">هاتف الطالب / ولي الأمر</th>
                                                    <th className="px-4 py-3 font-bold text-center">تحضير يدوي سريع</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {filteredAbsentList.slice(0, 150).map((s: any) => (
                                                    <tr key={s._id} className="hover:bg-gray-50/70">
                                                        <td className="px-4 py-2.5 font-mono text-xs font-bold text-gray-700">
                                                            {s.studentCode || '—'}
                                                        </td>
                                                        <td className="px-4 py-2.5 font-black text-gray-900">
                                                            {s.studentName}
                                                        </td>
                                                        <td className="px-4 py-2.5 text-xs font-bold text-gray-600">
                                                            {s.gradeLevel}
                                                        </td>
                                                        <td className="px-4 py-2.5 font-mono text-xs text-gray-500">
                                                            {s.parentPhone || s.studentPhone || '—'}
                                                        </td>
                                                        <td className="px-4 py-2.5 text-center">
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                onClick={() =>
                                                                    triggerCheckInForCode(s.studentCode || s._id, 'MANUAL')
                                                                }
                                                                disabled={checkInMutation.isPending}
                                                                className="h-8 px-3 rounded-xl text-xs font-bold bg-primary hover:bg-primary/90 text-white"
                                                            >
                                                                تحضير وتحديد الحصص
                                                            </Button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                );
            })()}

            {/* ── Shared Quick Fee Collection Modal (نافذة تحصيل المصاريف) ─────── */}
            <Dialog open={!!paymentModalStudent} onOpenChange={(open) => !open && setPaymentModalStudent(null)}>
                <DialogContent className="sm:max-w-md text-right font-sans" dir="rtl">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-black text-gray-900 flex items-center gap-2">
                            <DollarSign className="w-5 h-5 text-amber-600" />
                            <span>تحصيل مصاريف الطالب</span>
                        </DialogTitle>
                    </DialogHeader>

                    {paymentModalStudent && (
                        <form onSubmit={handlePaymentSubmit} className="space-y-4 py-2">
                            <div className="p-3.5 rounded-2xl bg-gray-50 border border-gray-200 space-y-1">
                                <div className="font-black text-gray-900 text-sm">
                                    {paymentModalStudent.studentName}
                                </div>
                                <div className="text-xs text-gray-500 flex items-center gap-3">
                                    {paymentModalStudent.studentCode && (
                                        <span>الكود: {paymentModalStudent.studentCode}</span>
                                    )}
                                    {paymentModalStudent.gradeLevel && (
                                        <span>الصف: {paymentModalStudent.gradeLevel}</span>
                                    )}
                                </div>
                                <div className="pt-1 text-xs font-black text-amber-800">
                                    إجمالي المتبقي على الطالب حالياً:{' '}
                                    <span className="text-rose-600">{paymentModalStudent.totalRemainingDebt} ج.م</span>
                                </div>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">
                                    المبلغ المحصّل (ج.م) *
                                </label>
                                <Input
                                    type="number"
                                    min="1"
                                    step="any"
                                    value={paymentAmount}
                                    onChange={(e) => setPaymentAmount(e.target.value)}
                                    placeholder="أدخل المبلغ..."
                                    className="rounded-xl font-bold"
                                    required
                                    autoFocus
                                />
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">
                                    طريقة الدفع
                                </label>
                                <select
                                    value={paymentMethod}
                                    onChange={(e) => setPaymentMethod(e.target.value as any)}
                                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold"
                                >
                                    <option value="CASH">نقدي (كاش)</option>
                                    <option value="VODAFONE_CASH">فودافون كاش / محفظة</option>
                                    <option value="INSTAPAY">إنستا باي (InstaPay)</option>
                                    <option value="BANK_TRANSFER">تحويل بنكي</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">
                                    ملاحظات (اختياري)
                                </label>
                                <Input
                                    value={paymentNotes}
                                    onChange={(e) => setPaymentNotes(e.target.value)}
                                    placeholder="بيان التحصيل..."
                                    className="rounded-xl text-xs"
                                />
                            </div>

                            <DialogFooter className="gap-2 sm:justify-start pt-2">
                                <Button
                                    type="submit"
                                    disabled={collectPaymentMutation.isPending}
                                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl gap-2"
                                >
                                    {collectPaymentMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                                    <span>تأكيد تحصيل المبلغ</span>
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => setPaymentModalStudent(null)}
                                    className="rounded-xl"
                                >
                                    إلغاء
                                </Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>

            {/* ── Mode 1: Stage & Grade Filter Modal (حصص اليوم) ──────────────── */}
            <Dialog open={isClassStageModalOpen} onOpenChange={setIsClassStageModalOpen}>
                <DialogContent
                    className="flex flex-col gap-0 p-0 overflow-hidden w-[calc(100%-1.25rem)] sm:max-w-lg max-h-[88dvh] text-right font-sans"
                    dir="rtl"
                >
                    <DialogHeader className="p-4 pb-3 pl-10 border-b border-gray-100 shrink-0 text-right">
                        <DialogTitle className="text-sm sm:text-lg font-black text-gray-900 flex items-center gap-2">
                            <Layers className="w-5 h-5 text-indigo-600 shrink-0" />
                            <span>اختيار المرحلة والصف الدراسي (حصص اليوم)</span>
                        </DialogTitle>
                    </DialogHeader>

                    <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 space-y-3.5">
                        <button
                            type="button"
                            onClick={() => {
                                setClassStageFilter('ALL');
                                setClassGradeFilter('ALL');
                                setIsClassStageModalOpen(false);
                            }}
                            className={`w-full p-3 rounded-xl text-xs font-black border text-right flex items-center justify-between gap-2 transition-all ${
                                classStageFilter === 'ALL'
                                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                    : 'bg-gray-50 text-gray-800 border-gray-200 hover:bg-gray-100'
                                }`}
                        >
                            <span>عرض كل المراحل والصفوف الدراسية</span>
                            <Badge variant="outline" className="bg-white/20 text-current border-current/20 text-[10px] shrink-0">
                                {rawTodayClasses.length} حصة
                            </Badge>
                        </button>

                        {STAGE_HIERARCHY.map((st) => {
                            const isStageSelected = classStageFilter === st.id;
                            return (
                                <div key={st.id} className="p-3 sm:p-3.5 rounded-2xl border border-gray-200 bg-gray-50/40 space-y-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-black text-gray-900">{st.label}</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setClassStageFilter(st.id);
                                                setClassGradeFilter('ALL');
                                                setIsClassStageModalOpen(false);
                                            }}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all shrink-0 ${
                                                isStageSelected && classGradeFilter === 'ALL'
                                                    ? 'bg-indigo-600 text-white'
                                                    : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50'
                                                }`}
                                        >
                                            كل صفوف {st.shortLabel}
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        {st.grades.map((grade) => {
                                            const active = isStageSelected && classGradeFilter === grade;
                                            return (
                                                <button
                                                    key={grade}
                                                    type="button"
                                                    onClick={() => {
                                                        setClassStageFilter(st.id);
                                                        setClassGradeFilter(grade);
                                                        setIsClassStageModalOpen(false);
                                                    }}
                                                    className={`p-2.5 rounded-xl text-xs font-bold border text-center transition-all ${
                                                        active
                                                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                                            : 'bg-white text-gray-700 border-gray-200 hover:border-indigo-300'
                                                        }`}
                                                >
                                                    {grade}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </DialogContent>
            </Dialog>

            {/* ── Mode 2: Stage & Grade Filter Modal (التحضير السريع) ─────────── */}
            <Dialog open={isQuickFilterModalOpen} onOpenChange={setIsQuickFilterModalOpen}>
                <DialogContent
                    className="flex flex-col gap-0 p-0 overflow-hidden w-[calc(100%-1.25rem)] sm:max-w-lg max-h-[88dvh] text-right font-sans"
                    dir="rtl"
                >
                    <DialogHeader className="p-4 pb-3 pl-10 border-b border-gray-100 shrink-0 text-right">
                        <DialogTitle className="text-sm sm:text-lg font-black text-gray-900 flex items-center gap-2">
                            <Layers className="w-5 h-5 text-primary shrink-0" />
                            <span>اختيار المرحلة والصف الدراسي</span>
                        </DialogTitle>
                    </DialogHeader>

                    <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 space-y-3.5">
                        <button
                            type="button"
                            onClick={() => {
                                setActiveStageFilter('ALL');
                                setActiveQuickGradeFilter('ALL');
                                setIsQuickFilterModalOpen(false);
                            }}
                            className={`w-full p-3 rounded-xl text-xs font-black border text-right flex flex-wrap items-center justify-between gap-2 transition-all ${
                                activeStageFilter === 'ALL'
                                    ? 'bg-gray-900 text-white border-gray-900 shadow-xs'
                                    : 'bg-gray-50 text-gray-800 border-gray-200 hover:bg-gray-100'
                                }`}
                        >
                            <span>كل المراحل والصفوف الدراسية</span>
                            <span className="text-[11px] font-bold">
                                ({allCheckIns.length} حاضر / {allAbsentStudents.length} غائب)
                            </span>
                        </button>

                        {STAGE_HIERARCHY.map((st) => {
                            const isStageSelected = activeStageFilter === st.id;
                            return (
                                <div key={st.id} className="p-3 sm:p-3.5 rounded-2xl border border-gray-200 bg-gray-50/40 space-y-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-black text-gray-900">{st.label}</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setActiveStageFilter(st.id);
                                                setActiveQuickGradeFilter('ALL');
                                                setIsQuickFilterModalOpen(false);
                                            }}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all shrink-0 ${
                                                isStageSelected && activeQuickGradeFilter === 'ALL'
                                                    ? 'bg-primary text-white'
                                                    : 'bg-white text-primary border border-primary/30 hover:bg-primary/5'
                                                }`}
                                        >
                                            كل صفوف {st.shortLabel}
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        {st.grades.map((grade) => {
                                            const active = isStageSelected && activeQuickGradeFilter === grade;
                                            const pCount = allCheckIns.filter((ci) => ci.studentId?.gradeLevel === grade).length;
                                            const aCount = allAbsentStudents.filter((s: any) => s.gradeLevel === grade).length;
                                            return (
                                                <button
                                                    key={grade}
                                                    type="button"
                                                    onClick={() => {
                                                        setActiveStageFilter(st.id);
                                                        setActiveQuickGradeFilter(grade);
                                                        setIsQuickFilterModalOpen(false);
                                                    }}
                                                    className={`p-2.5 rounded-xl text-xs font-bold border text-center transition-all space-y-1 ${
                                                        active
                                                            ? 'bg-primary text-white border-primary shadow-xs'
                                                            : 'bg-white text-gray-700 border-gray-200 hover:border-primary/40'
                                                        }`}
                                                >
                                                    <div className="truncate">{grade}</div>
                                                    <div className="text-[10px] opacity-85">
                                                        {pCount} حاضر | {aCount} غائب
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </DialogContent>
            </Dialog>

            {/* ── Stage / Grade Attendance & Absence Full Sheet Modal ──────────── */}
            <Dialog open={!!quickSheetModal} onOpenChange={(open) => !open && setQuickSheetModal(null)}>
                <DialogContent
                    className="flex flex-col gap-0 p-0 overflow-hidden w-[calc(100%-1rem)] sm:max-w-4xl max-h-[90dvh] text-right font-sans"
                    dir="rtl"
                >
                    {quickSheetModal && (() => {
                        const targetSection = stageSections.find((s) => s.key === quickSheetModal.stageKey);
                        const gradeList = (targetSection?.grades || []) as readonly string[];
                        const activeGrades = quickSheetModal.grade
                            ? [quickSheetModal.grade]
                            : gradeList;

                        const qSearch = quickModalSearch.trim().toLowerCase();
                        const rawPresent = (targetSection?.items || []).filter((ci) => {
                            if (quickSheetModal.grade && ci.studentId?.gradeLevel !== quickSheetModal.grade) {
                                return false;
                            }
                            if (!qSearch) return true;
                            const st = ci.studentId;
                            return (
                                (st?.studentName || '').toLowerCase().includes(qSearch) ||
                                (st?.studentCode || '').toLowerCase().includes(qSearch) ||
                                (st?.studentPhone || '').includes(qSearch)
                            );
                        });

                        const rawAbsent = (targetSection?.absent || []).filter((s: any) => {
                            if (quickSheetModal.grade && s.gradeLevel !== quickSheetModal.grade) {
                                return false;
                            }
                            if (!qSearch) return true;
                            return (
                                (s.studentName || '').toLowerCase().includes(qSearch) ||
                                (s.studentCode || '').toLowerCase().includes(qSearch) ||
                                (s.studentPhone || '').includes(qSearch)
                            );
                        });

                        const presentGroups = activeGrades
                            .map((grade) => ({
                                grade,
                                items: rawPresent.filter((ci) => ci.studentId?.gradeLevel === grade),
                            }))
                            .filter((g) => g.items.length > 0);

                        const absentGroups = activeGrades
                            .map((grade) => ({
                                grade,
                                items: rawAbsent.filter((s: any) => s.gradeLevel === grade),
                            }))
                            .filter((g) => g.items.length > 0);

                        return (
                            <>
                                {/* Fixed Header & Controls */}
                                <div className="p-4 sm:p-5 pb-3 border-b border-gray-100 space-y-3 shrink-0 min-w-0 bg-white">
                                    <DialogHeader className="text-right pl-8">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                            <div className="min-w-0">
                                                <DialogTitle className="text-sm sm:text-lg font-black text-gray-900 flex items-center gap-2 text-right">
                                                    <GraduationCap className="w-5 h-5 text-primary shrink-0" />
                                                    <span className="leading-snug">
                                                        {quickSheetModal.grade
                                                            ? `${quickSheetModal.grade} (${quickSheetModal.stageTitle})`
                                                            : `كشف ${quickSheetModal.stageTitle} بالكامل`}
                                                    </span>
                                                </DialogTitle>
                                                <p className="text-[11px] sm:text-xs text-gray-500 mt-1 text-right">
                                                    تاريخ اليوم: {new Date(selectedDate).toLocaleDateString('ar-EG')} — مرتب حسب الصف الدراسي
                                                </p>
                                            </div>

                                            {rawAbsent.length > 0 && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={() => handleSendAbsenteeMessages(quickSheetModal.grade)}
                                                    disabled={notifyAbsenteesMutation.isPending}
                                                    className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs h-9 px-3.5 gap-1.5 w-full sm:w-auto shrink-0"
                                                >
                                                    <BellRing className="w-3.5 h-3.5" />
                                                    <span>إرسال رسائل للغائبين ({rawAbsent.length})</span>
                                                </Button>
                                            )}
                                        </div>
                                    </DialogHeader>

                                    {/* Present/Absent Tabs + Search */}
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-gray-50 p-2.5 sm:p-3 rounded-2xl border border-gray-200/80">
                                        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                                            <button
                                                type="button"
                                                onClick={() => setQuickModalTab('PRESENT')}
                                                className={`px-2.5 sm:px-3.5 py-2 rounded-xl text-[11px] sm:text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                                                    quickModalTab === 'PRESENT'
                                                        ? 'bg-emerald-600 text-white shadow-xs'
                                                        : 'bg-white text-emerald-700 border border-emerald-200'
                                                }`}
                                            >
                                                <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                                                <span className="truncate">الحضور ({rawPresent.length})</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setQuickModalTab('ABSENT')}
                                                className={`px-2.5 sm:px-3.5 py-2 rounded-xl text-[11px] sm:text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                                                    quickModalTab === 'ABSENT'
                                                        ? 'bg-rose-600 text-white shadow-xs'
                                                        : 'bg-white text-rose-700 border border-rose-200'
                                                }`}
                                            >
                                                <XCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                                                <span className="truncate">الغياب ({rawAbsent.length})</span>
                                            </button>
                                        </div>

                                        <div className="relative w-full sm:w-64">
                                            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                                            <Input
                                                value={quickModalSearch}
                                                onChange={(e) => setQuickModalSearch(e.target.value)}
                                                placeholder="ابحث بالاسم أو الكود..."
                                                className="pr-9 h-9 text-xs bg-white rounded-xl"
                                            />
                                        </div>
                                    </div>

                                    {/* Grade Quick Switcher inside Modal */}
                                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                                        <span className="text-[11px] font-bold text-gray-500 shrink-0 ml-1">الصف:</span>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setQuickSheetModal({
                                                    ...quickSheetModal,
                                                    grade: undefined,
                                                })
                                            }
                                            className={`px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-bold shrink-0 transition-all ${
                                                !quickSheetModal.grade
                                                    ? 'bg-gray-900 text-white'
                                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                                }`}
                                        >
                                            كل الصفوف
                                        </button>
                                        {gradeList.map((g) => (
                                            <button
                                                key={g}
                                                type="button"
                                                onClick={() =>
                                                    setQuickSheetModal({
                                                        ...quickSheetModal,
                                                        grade: g,
                                                    })
                                                }
                                                className={`px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-bold shrink-0 transition-all ${
                                                    quickSheetModal.grade === g
                                                        ? 'bg-primary text-white'
                                                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                                }`}
                                            >
                                                {g}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Scrollable Modal Body */}
                                <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-3 sm:p-5 bg-gray-50/40">
                                    {quickModalTab === 'PRESENT' ? (
                                        presentGroups.length === 0 ? (
                                            <div className="py-12 text-center text-xs text-gray-400 bg-white rounded-2xl border border-dashed border-gray-200">
                                                لا يوجد طلاب حاضرون مسجلون في هذا القسم.
                                            </div>
                                        ) : (
                                            <div className="space-y-4">
                                                {presentGroups.map((grp) => (
                                                    <div key={grp.grade} className="rounded-2xl border border-gray-200 overflow-hidden bg-white shadow-2xs">
                                                        <div className="px-3.5 sm:px-4 py-2.5 bg-emerald-50 border-b border-emerald-100 flex items-center justify-between gap-2">
                                                            <span className="text-xs font-black text-emerald-950 flex items-center gap-1.5 min-w-0 truncate">
                                                                <GraduationCap className="w-4 h-4 text-emerald-700 shrink-0" />
                                                                <span className="truncate">{grp.grade}</span>
                                                            </span>
                                                            <Badge variant="outline" className="bg-white text-emerald-800 border-emerald-200 text-[11px] font-black shrink-0">
                                                                {grp.items.length} حاضر
                                                            </Badge>
                                                        </div>

                                                        {/* Mobile Cards (Zero horizontal overflow) */}
                                                        <div className="md:hidden divide-y divide-gray-100">
                                                            {grp.items.map((ci) => {
                                                                const student = ci.studentId;
                                                                const timeStr = new Date(ci.checkInTime).toLocaleTimeString('ar-EG', {
                                                                    hour: '2-digit',
                                                                    minute: '2-digit',
                                                                });
                                                                const debt = ci.totalRemainingDebt || 0;

                                                                return (
                                                                    <div key={ci._id} className="p-3.5 space-y-2.5">
                                                                        <div className="flex items-start justify-between gap-2">
                                                                            <div className="min-w-0 space-y-1">
                                                                                <div className="font-black text-sm text-gray-900 leading-snug break-words">
                                                                                    {student?.studentName || 'طالب'}
                                                                                </div>
                                                                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                                                                    <span className="font-mono font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-md">
                                                                                        {student?.studentCode || '—'}
                                                                                    </span>
                                                                                    <span className="font-mono font-bold text-gray-500 flex items-center gap-1">
                                                                                        <Clock className="w-3 h-3" />
                                                                                        {timeStr}
                                                                                    </span>
                                                                                </div>
                                                                            </div>

                                                                            <div className="shrink-0">
                                                                                {debt > 0 ? (
                                                                                    <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-[10px] font-black">
                                                                                        متبقي {debt} ج.م
                                                                                    </Badge>
                                                                                ) : (
                                                                                    <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-bold">
                                                                                        خالص
                                                                                    </Badge>
                                                                                )}
                                                                            </div>
                                                                        </div>

                                                                        {student?._id && (
                                                                            <div className="flex items-center gap-2 pt-1">
                                                                                <Button
                                                                                    type="button"
                                                                                    size="sm"
                                                                                    variant={debt > 0 ? 'default' : 'outline'}
                                                                                    onClick={() =>
                                                                                        handleOpenPaymentModal({
                                                                                            studentId: student._id,
                                                                                            studentName: student.studentName,
                                                                                            studentCode: student.studentCode,
                                                                                            gradeLevel: student.gradeLevel,
                                                                                            totalRemainingDebt: debt,
                                                                                        })
                                                                                    }
                                                                                    className={`flex-1 h-8 px-3 rounded-xl text-xs font-bold gap-1 ${
                                                                                        debt > 0
                                                                                            ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                                                                            : 'border-gray-200 text-gray-700'
                                                                                    }`}
                                                                                >
                                                                                    <DollarSign className="w-3.5 h-3.5" />
                                                                                    <span>تحصيل مصاريف</span>
                                                                                </Button>
                                                                                <Link
                                                                                    href={`/center/students/${student._id}`}
                                                                                    className="h-8 px-3 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 inline-flex items-center justify-center gap-1 text-xs text-primary font-bold shrink-0"
                                                                                >
                                                                                    <span>الملف</span>
                                                                                    <ExternalLink className="w-3 h-3" />
                                                                                </Link>
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>

                                                        {/* Desktop Table */}
                                                        <div className="hidden md:block overflow-x-auto">
                                                            <table className="w-full text-sm">
                                                                <thead>
                                                                    <tr className="border-b border-gray-100 text-right text-gray-500 text-xs bg-gray-50/60">
                                                                        <th className="px-4 py-2.5 font-semibold">وقت الدخول</th>
                                                                        <th className="px-4 py-2.5 font-semibold">الكود</th>
                                                                        <th className="px-4 py-2.5 font-semibold">اسم الطالب</th>
                                                                        <th className="px-4 py-2.5 font-semibold text-center">الموقف المالي</th>
                                                                        <th className="px-4 py-2.5 font-semibold text-center">تحصيل مصاريف</th>
                                                                        <th className="px-4 py-2.5 font-semibold text-center">الملف</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-gray-50">
                                                                    {grp.items.map((ci) => {
                                                                        const student = ci.studentId;
                                                                        const timeStr = new Date(ci.checkInTime).toLocaleTimeString('ar-EG', {
                                                                            hour: '2-digit',
                                                                            minute: '2-digit',
                                                                        });
                                                                        const debt = ci.totalRemainingDebt || 0;

                                                                        return (
                                                                            <tr key={ci._id} className="hover:bg-gray-50/70">
                                                                                <td className="px-4 py-2.5 font-mono text-xs font-bold">{timeStr}</td>
                                                                                <td className="px-4 py-2.5 font-mono text-xs text-gray-600 font-bold">
                                                                                    {student?.studentCode || '—'}
                                                                                </td>
                                                                                <td className="px-4 py-2.5 font-bold text-gray-900">
                                                                                    {student?.studentName || 'طالب'}
                                                                                </td>
                                                                                <td className="px-4 py-2.5 text-center">
                                                                                    {debt > 0 ? (
                                                                                        <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-[10px] font-black">
                                                                                            متبقي {debt} ج.م
                                                                                        </Badge>
                                                                                    ) : (
                                                                                        <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-bold">
                                                                                            خالص
                                                                                        </Badge>
                                                                                    )}
                                                                                </td>
                                                                                <td className="px-4 py-2.5 text-center">
                                                                                    {student?._id && (
                                                                                        <Button
                                                                                            type="button"
                                                                                            size="sm"
                                                                                            variant={debt > 0 ? 'default' : 'outline'}
                                                                                            onClick={() =>
                                                                                                handleOpenPaymentModal({
                                                                                                    studentId: student._id,
                                                                                                    studentName: student.studentName,
                                                                                                    studentCode: student.studentCode,
                                                                                                    gradeLevel: student.gradeLevel,
                                                                                                    totalRemainingDebt: debt,
                                                                                                })
                                                                                            }
                                                                                            className={`h-8 px-3 rounded-xl text-xs font-bold gap-1 ${
                                                                                                debt > 0
                                                                                                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                                                                                    : 'border-gray-200 text-gray-600'
                                                                                            }`}
                                                                                        >
                                                                                            <DollarSign className="w-3.5 h-3.5" />
                                                                                            <span>تحصيل</span>
                                                                                        </Button>
                                                                                    )}
                                                                                </td>
                                                                                <td className="px-4 py-2.5 text-center">
                                                                                    {student?._id && (
                                                                                        <Link
                                                                                            href={`/center/students/${student._id}`}
                                                                                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline font-bold"
                                                                                        >
                                                                                            عرض
                                                                                            <ExternalLink className="w-3 h-3" />
                                                                                        </Link>
                                                                                    )}
                                                                                </td>
                                                                            </tr>
                                                                        );
                                                                    })}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )
                                    ) : absentGroups.length === 0 ? (
                                        <div className="py-12 text-center text-xs text-gray-400 bg-white rounded-2xl border border-dashed border-gray-200">
                                            لا يوجد طلاب غائبون في هذا القسم.
                                        </div>
                                    ) : (
                                        <div className="space-y-4">
                                            {absentGroups.map((grp) => (
                                                <div key={grp.grade} className="rounded-2xl border border-rose-200 overflow-hidden bg-white shadow-2xs">
                                                    <div className="px-3.5 sm:px-4 py-2.5 bg-rose-50 border-b border-rose-100 flex items-center justify-between gap-2">
                                                        <span className="text-xs font-black text-rose-950 flex items-center gap-1.5 min-w-0 truncate">
                                                            <GraduationCap className="w-4 h-4 text-rose-700 shrink-0" />
                                                            <span className="truncate">{grp.grade}</span>
                                                        </span>
                                                        <Badge variant="outline" className="bg-white text-rose-700 border-rose-200 text-[11px] font-black shrink-0">
                                                            {grp.items.length} غائب
                                                        </Badge>
                                                    </div>

                                                    {/* Mobile Cards (Zero horizontal overflow) */}
                                                    <div className="md:hidden divide-y divide-rose-100">
                                                        {grp.items.map((s: any) => (
                                                            <div key={s._id} className="p-3.5 flex items-center justify-between gap-2.5">
                                                                <div className="min-w-0 space-y-1">
                                                                    <div className="font-black text-sm text-gray-900 leading-snug break-words">
                                                                        {s.studentName}
                                                                    </div>
                                                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                                                        <span className="font-mono font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-md">
                                                                            {s.studentCode || '—'}
                                                                        </span>
                                                                        <Badge className="bg-rose-600 text-white font-bold text-[10px]">
                                                                            غائب
                                                                        </Badge>
                                                                    </div>
                                                                </div>

                                                                <Link
                                                                    href={`/center/students/${s._id}`}
                                                                    className="h-8 px-3 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 inline-flex items-center gap-1 text-xs text-primary font-bold shrink-0"
                                                                >
                                                                    <span>الملف</span>
                                                                    <ExternalLink className="w-3 h-3" />
                                                                </Link>
                                                            </div>
                                                        ))}
                                                    </div>

                                                    {/* Desktop Table */}
                                                    <div className="hidden md:block overflow-x-auto">
                                                        <table className="w-full text-sm">
                                                            <thead>
                                                                <tr className="border-b border-rose-100 text-right text-gray-500 text-xs bg-rose-50/40">
                                                                    <th className="px-4 py-2.5 font-semibold">الكود</th>
                                                                    <th className="px-4 py-2.5 font-semibold">اسم الطالب</th>
                                                                    <th className="px-4 py-2.5 font-semibold">الصف الدراسي</th>
                                                                    <th className="px-4 py-2.5 font-semibold text-center">الحالة</th>
                                                                    <th className="px-4 py-2.5 font-semibold text-center">الملف</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-rose-50">
                                                                {grp.items.map((s: any) => (
                                                                    <tr key={s._id} className="hover:bg-rose-50/40">
                                                                        <td className="px-4 py-2.5 font-mono font-bold text-xs text-gray-600">
                                                                            {s.studentCode || '—'}
                                                                        </td>
                                                                        <td className="px-4 py-2.5 font-bold text-gray-900">
                                                                            {s.studentName}
                                                                        </td>
                                                                        <td className="px-4 py-2.5 text-xs font-bold">
                                                                            {s.gradeLevel || '—'}
                                                                        </td>
                                                                        <td className="px-4 py-2.5 text-center">
                                                                            <Badge className="bg-rose-600 text-white font-bold text-[11px]">
                                                                                غائب
                                                                            </Badge>
                                                                        </td>
                                                                        <td className="px-4 py-2.5 text-center">
                                                                            <Link
                                                                                href={`/center/students/${s._id}`}
                                                                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline font-bold"
                                                                            >
                                                                                عرض
                                                                                <ExternalLink className="w-3 h-3" />
                                                                            </Link>
                                                                        </td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </>
                        );
                    })()}
                </DialogContent>
            </Dialog>
        </div>
    );
}

'use client';

import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
    Loader2,
    AlertTriangle,
    BookOpen,
    UserX,
    Receipt,
    CreditCard,
    Clock,
    Trash2,
    Search,
    Phone,
    MessageCircle,
    DollarSign,
    QrCode,
} from 'lucide-react';
import {
    fetchCenterStudentAffairs,
    waiveCenterStudentDebt,
    recordCenterPayment,
    CenterStudentAffairsItem,
} from '@/lib/api/centers';
import { ALL_GRADES } from '@/lib/constants/grade.constants';
import { BranchSwitcher } from '@/components/center/BranchSwitcher';
import { useAuthStore } from '@/lib/store/auth.store';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
    DialogDescription,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

type GroupedAffairsStudents = Record<string, Record<string, CenterStudentAffairsItem[]>>;

export default function CenterStudentAffairsPage() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const user = useAuthStore((s) => s.user);
    const canWaiveDebt =
        user?.role === 'centerOwner' ||
        user?.role === 'superAdmin' ||
        Boolean(user?.supervisorPermissions?.canWaiveDebt);

    // ── Filters (Center Additions) ───────────────────────────────────────────
    const [gradeFilter, setGradeFilter] = useState<string>('ALL');
    const [typeFilter, setTypeFilter] = useState<string>('ALL');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [minConsecutiveAbsences, setMinConsecutiveAbsences] = useState<number>(2);

    // ── Main Query (Fetched ONCE per 5 minutes, filtered 100% locally in browser with 0 extra server requests) ──
    const { data, isLoading, isFetching, refetch } = useQuery({
        queryKey: ['center', 'students-affairs'],
        queryFn: () => fetchCenterStudentAffairs({ minConsecutiveAbsences: 1 }),
        staleTime: 5 * 60 * 1000,
        gcTime: 10 * 60 * 1000,
        refetchOnWindowFocus: false,
    });

    const matchesClientFilters = (s: CenterStudentAffairsItem) => {
        if (gradeFilter !== 'ALL' && s.gradeLevel !== gradeFilter) return false;
        if (typeFilter !== 'ALL' && s.studentType !== typeFilter) return false;
        if (searchQuery.trim()) {
            const q = searchQuery.trim().toLowerCase();
            const matched =
                (s.studentName || '').toLowerCase().includes(q) ||
                (s.studentCode || '').toLowerCase().includes(q) ||
                (s.studentPhone || '').includes(q) ||
                (s.parentPhone || '').includes(q);
            if (!matched) return false;
        }
        return true;
    };

    const lateStudents = useMemo(
        () => (data?.lateSubscriptions || []).filter(matchesClientFilters),
        [data?.lateSubscriptions, gradeFilter, typeFilter, searchQuery]
    );
    const pastCycleDebtsStudents = useMemo(
        () => (data?.pastCycleDebts || []).filter(matchesClientFilters),
        [data?.pastCycleDebts, gradeFilter, typeFilter, searchQuery]
    );
    const dropoutsStudents = useMemo(
        () =>
            (data?.dropouts || []).filter(
                (s) => s.consecutiveAbsences >= minConsecutiveAbsences && matchesClientFilters(s)
            ),
        [data?.dropouts, minConsecutiveAbsences, gradeFilter, typeFilter, searchQuery]
    );
    const incompleteStudents = useMemo(
        () => (data?.incompleteData || []).filter(matchesClientFilters),
        [data?.incompleteData, gradeFilter, typeFilter, searchQuery]
    );

    // ── Grouping Helper (Same Stage/Grade -> Group/Package hierarchy as Teacher Affairs) ──
    const groupStudents = (students: CenterStudentAffairsItem[]): GroupedAffairsStudents => {
        const grouped: GroupedAffairsStudents = {};
        students.forEach((student) => {
            const stage = student.gradeLevel || 'غير محدد';
            const groupName = student.groupName || 'بدون مجموعة';

            if (!grouped[stage]) grouped[stage] = {};
            if (!grouped[stage]![groupName]) grouped[stage]![groupName] = [];
            grouped[stage]![groupName]!.push(student);
        });
        return grouped;
    };

    const lateGrouped = useMemo(() => groupStudents(lateStudents), [lateStudents]);
    const pastCycleDebtsGrouped = useMemo(
        () => groupStudents(pastCycleDebtsStudents),
        [pastCycleDebtsStudents]
    );
    const dropoutsGrouped = useMemo(() => groupStudents(dropoutsStudents), [dropoutsStudents]);
    const incompleteGrouped = useMemo(() => groupStudents(incompleteStudents), [incompleteStudents]);

    // ── Instant Payment / Subscription Collection Modal State ────────────────
    const [paymentModalStudent, setPaymentModalStudent] = useState<CenterStudentAffairsItem | null>(null);
    const [paymentAmount, setPaymentAmount] = useState('');
    const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'INSTAPAY' | 'VODAFONE_CASH' | 'BANK_TRANSFER'>('CASH');
    const [paymentNotes, setPaymentNotes] = useState('');

    const collectPaymentMutation = useMutation({
        mutationFn: recordCenterPayment,
        onSuccess: () => {
            toast.success(`✅ تم تحصيل المصاريف للطالب (${paymentModalStudent?.studentName}) بنجاح`);
            setPaymentModalStudent(null);
            queryClient.invalidateQueries({ queryKey: ['center', 'students-affairs'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'financials'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'assistant-treasuries'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'حدث خطأ أثناء تحصيل المصاريف');
        },
    });

    const handleOpenPayment = (student: CenterStudentAffairsItem) => {
        setPaymentModalStudent(student);
        const amt = student.totalRemainingDebt || student.expectedAmount || 0;
        setPaymentAmount(amt > 0 ? String(amt) : '');
        setPaymentMethod('CASH');
        setPaymentNotes('تحصيل مصاريف من شئون الطلاب');
    };

    const handleSubmitPayment = (e: React.FormEvent) => {
        e.preventDefault();
        if (!paymentModalStudent) return;
        const amt = Number(paymentAmount);
        if (!amt || amt <= 0) {
            toast.error('يرجى إدخال مبلغ صحيح أكبر من صفر');
            return;
        }
        const totalExpected = paymentModalStudent.totalRemainingDebt || paymentModalStudent.expectedAmount || amt;
        collectPaymentMutation.mutate({
            studentId: paymentModalStudent._id,
            category:
                paymentModalStudent.studentType === 'PRIVATE'
                    ? 'CENTER_PRIVATE'
                    : paymentModalStudent.studentType === 'BOTH'
                    ? 'CENTER_COMBINED'
                    : 'CENTER_PACKAGE',
            originalAmount: totalExpected,
            discountAmount: 0,
            paidAmount: amt,
            remainingAmount: Math.max(0, totalExpected - amt),
            description: `${paymentNotes.trim() || 'تحصيل مصاريف من شئون الطلاب'} (${paymentMethod})`,
        });
    };

    // ── Waive Debt Dialog State & Mutation (Same UX as Teacher Affairs) ──────
    const [waiveStudent, setWaiveStudent] = useState<CenterStudentAffairsItem | null>(null);
    const [waiveReason, setWaiveReason] = useState('');
    const [waiveModalOpen, setWaiveModalOpen] = useState(false);

    const waiveMutation = useMutation({
        mutationFn: () =>
            waiveCenterStudentDebt({
                studentId: waiveStudent!._id,
                reason: waiveReason.trim() || undefined,
            }),
        onSuccess: (res) => {
            toast.success(res?.message || `تم حذف وإسقاط مديونية ${waiveStudent?.studentName} بنجاح`);
            setWaiveModalOpen(false);
            setWaiveStudent(null);
            setWaiveReason('');
            queryClient.invalidateQueries({ queryKey: ['center', 'students-affairs'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'financials'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || err?.message || 'حدث خطأ أثناء حذف المديونية');
        },
    });

    const handleOpenWaiveDebt = (student: CenterStudentAffairsItem) => {
        setWaiveStudent(student);
        setWaiveReason('');
        setWaiveModalOpen(true);
    };

    const formatWhatsAppLink = (phone?: string | null, text?: string) => {
        if (!phone) return '#';
        const digits = phone.replace(/\D/g, '');
        const intl = digits.startsWith('0') ? `2${digits}` : digits;
        return `https://wa.me/${intl}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
    };

    // ── Render Helper for Grouped Lists (Same structure as Teacher Affairs + Center Badges) ──
    const renderGroupedList = (
        grouped: GroupedAffairsStudents,
        emptyMessage: string,
        renderAction: (student: CenterStudentAffairsItem) => React.ReactNode,
        extraInfo?: (student: CenterStudentAffairsItem) => React.ReactNode
    ) => {
        const stages = Object.keys(grouped);
        if (stages.length === 0) {
            return (
                <div className="flex flex-col items-center justify-center p-12 bg-white rounded-2xl border border-dashed border-gray-200">
                    <p className="text-gray-500 font-medium">{emptyMessage}</p>
                </div>
            );
        }

        return (
            <div className="space-y-6">
                {stages.map((stage) => (
                    <div key={stage} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                        <div className="bg-primary/5 px-4 py-3 border-b border-gray-100 flex items-center justify-between">
                            <h2 className="font-bold text-primary text-lg">{stage}</h2>
                        </div>
                        <div className="divide-y divide-gray-50">
                            {Object.keys(grouped[stage]!).map((groupName) => (
                                <div key={groupName} className="p-4">
                                    <h3 className="font-semibold text-gray-700 mb-3 flex items-center gap-2">
                                        <div className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                                        <span>{groupName}</span>
                                        <Badge variant="outline" className="text-[10px] font-bold bg-gray-50">
                                            {grouped[stage]![groupName]!.length} طالب
                                        </Badge>
                                    </h3>
                                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                        {grouped[stage]![groupName]!.map((student) => (
                                            <div
                                                key={student._id}
                                                className="flex flex-col p-3.5 rounded-xl border border-gray-100 bg-gray-50/50 hover:bg-white transition-colors group"
                                            >
                                                <div className="flex items-start justify-between gap-2 mb-2">
                                                    <div className="min-w-0">
                                                        <div
                                                            className="font-bold text-sm text-gray-900 group-hover:text-primary transition-colors cursor-pointer truncate"
                                                            onClick={() => router.push(`/center/students/${student._id}`)}
                                                        >
                                                            {student.studentName}
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500 mt-1">
                                                            <span className="font-mono font-bold bg-white border border-gray-200 px-1.5 py-0.5 rounded text-[10px]">
                                                                {student.studentCode}
                                                            </span>
                                                            <span>{student.parentPhone || student.studentPhone || 'بدون هاتف'}</span>
                                                        </div>
                                                    </div>
                                                    <div className="shrink-0 flex flex-col items-end gap-1">
                                                        {extraInfo && extraInfo(student)}
                                                        <Badge
                                                            variant="outline"
                                                            className="text-[9px] font-bold bg-white text-gray-600"
                                                        >
                                                            {student.studentType === 'PRIVATE'
                                                                ? 'برايفت'
                                                                : student.studentType === 'BOTH'
                                                                ? 'باكيدج + برايفت'
                                                                : 'باكيدج'}
                                                        </Badge>
                                                    </div>
                                                </div>
                                                <div className="mt-auto pt-2.5 flex items-center justify-end gap-1.5">
                                                    {renderAction(student)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        );
    };

    return (
        <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6" dir="rtl">
            {/* Header + Branch Switcher */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 sm:p-6 rounded-2xl border border-gray-100 shadow-xs">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
                        <AlertTriangle className="h-6 w-6 text-primary" />
                        شئون الطلاب بالسنتر
                    </h1>
                    <p className="text-gray-500 text-sm mt-1">
                        متابعة الاشتراكات المتأخرة، مديونيات الباكيدج والبرايفت، والطلاب المنقطعين واستكمال الكروت.
                    </p>
                </div>
                <div className="shrink-0">
                    <BranchSwitcher />
                </div>
            </div>

            {/* Center Filters Bar */}
            <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-gray-100 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <select
                        value={gradeFilter}
                        onChange={(e) => setGradeFilter(e.target.value)}
                        className="h-9 px-3 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold"
                    >
                        <option value="ALL">كل الصفوف الدراسية</option>
                        {ALL_GRADES.map((g) => (
                            <option key={g} value={g}>
                                {g}
                            </option>
                        ))}
                    </select>

                    <select
                        value={typeFilter}
                        onChange={(e) => setTypeFilter(e.target.value)}
                        className="h-9 px-3 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold"
                    >
                        <option value="ALL">كل أنواع الاشتراك (باكيدج + برايفت)</option>
                        <option value="PACKAGE">طلاب الباكيدج فقط</option>
                        <option value="PRIVATE">طلاب البرايفت فقط</option>
                        <option value="BOTH">باكيدج + برايفت معاً</option>
                    </select>

                    <select
                        value={minConsecutiveAbsences}
                        onChange={(e) => setMinConsecutiveAbsences(Number(e.target.value))}
                        className="h-9 px-3 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold"
                    >
                        <option value={2}>معيار الانقطاع: غياب حصتين متتاليتين فأكثر</option>
                        <option value={3}>معيار الانقطاع: غياب 3 حصص متتالية فأكثر</option>
                        <option value={4}>معيار الانقطاع: غياب 4 حصص متتالية فأكثر</option>
                    </select>
                </div>

                <div className="relative w-full md:w-64">
                    <Search className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <Input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="بحث بالاسم أو الكود أو الهاتف..."
                        className="pr-9 h-9 text-xs rounded-xl bg-gray-50 border-gray-200"
                    />
                </div>
            </div>

            <Tabs defaultValue="late_subs" className="w-full">
                <TabsList className="mb-6 bg-white border border-gray-100 shadow-sm p-1 rounded-xl flex flex-wrap h-auto gap-1">
                    <TabsTrigger
                        value="late_subs"
                        className="flex-1 min-w-[140px] rounded-lg data-[state=active]:bg-primary/10 data-[state=active]:text-primary font-bold py-2.5 text-xs sm:text-sm"
                    >
                        <BookOpen className="h-4 w-4 ml-1.5" /> اشتراكات متأخرة ({lateStudents.length})
                    </TabsTrigger>
                    <TabsTrigger
                        value="past_cycle_debts"
                        className="flex-1 min-w-[140px] rounded-lg data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 font-bold py-2.5 text-xs sm:text-sm"
                    >
                        <Clock className="h-4 w-4 ml-1.5 text-amber-600" /> مديونيات ومتبقيات ({pastCycleDebtsStudents.length})
                    </TabsTrigger>
                    <TabsTrigger
                        value="dropouts"
                        className="flex-1 min-w-[140px] rounded-lg data-[state=active]:bg-red-50 data-[state=active]:text-red-700 font-bold py-2.5 text-xs sm:text-sm"
                    >
                        <UserX className="h-4 w-4 ml-1.5" /> المنقطعين ({dropoutsStudents.length})
                    </TabsTrigger>
                    <TabsTrigger
                        value="incomplete"
                        className="flex-1 min-w-[140px] rounded-lg data-[state=active]:bg-indigo-50 data-[state=active]:text-indigo-700 font-bold py-2.5 text-xs sm:text-sm"
                    >
                        <QrCode className="h-4 w-4 ml-1.5" /> استكمال الكروت والبيانات ({incompleteStudents.length})
                    </TabsTrigger>
                </TabsList>

                {/* 1. Late Subscriptions Tab */}
                <TabsContent value="late_subs" className="mt-0 focus-visible:outline-none">
                    {isLoading ? (
                        <div className="flex justify-center p-12">
                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                        </div>
                    ) : (
                        renderGroupedList(
                            lateGrouped,
                            'لا يوجد طلاب متأخرون عن سداد الاشتراك حالياً.',
                            (student) => (
                                <Button
                                    size="sm"
                                    className="h-8 text-xs font-bold bg-[#0f4c81] hover:bg-[#0f4c81]/90 w-full"
                                    onClick={() => handleOpenPayment(student)}
                                >
                                    <CreditCard className="h-3.5 w-3.5 ml-1.5" /> تسجيل وتحصيل الاشتراك ({student.expectedAmount} ج.م)
                                </Button>
                            ),
                            () => (
                                <Badge className="bg-red-50 text-red-600 border border-red-100 shadow-xs px-2 text-[10px]">
                                    لم يسدد الاشتراك
                                </Badge>
                            )
                        )
                    )}
                </TabsContent>

                {/* 2. Past Cycle & Remaining Debts Tab */}
                <TabsContent value="past_cycle_debts" className="mt-0 focus-visible:outline-none">
                    {isLoading ? (
                        <div className="flex justify-center p-12">
                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                        </div>
                    ) : (
                        renderGroupedList(
                            pastCycleDebtsGrouped,
                            'لا يوجد طلاب لديهم مديونيات أو مبالغ متبقية.',
                            (student) => (
                                <div className="flex items-center gap-1.5 w-full">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 text-xs font-bold text-amber-800 border-amber-300 bg-amber-50/50 hover:bg-amber-100 flex-1"
                                        onClick={() => handleOpenPayment(student)}
                                    >
                                        <Receipt className="h-3.5 w-3.5 ml-1" /> تحصيل المتبقي
                                    </Button>
                                    {canWaiveDebt && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-8 text-xs font-bold text-rose-700 border-rose-200 bg-rose-50/60 hover:bg-rose-100 hover:text-rose-800 hover:border-rose-300 transition-colors shrink-0"
                                            onClick={() => handleOpenWaiveDebt(student)}
                                            title="حذف وإسقاط المديونية بدون دفع"
                                        >
                                            <Trash2 className="h-3.5 w-3.5 ml-1" /> حذف المديونية
                                        </Button>
                                    )}
                                </div>
                            ),
                            (student) => (
                                <Badge className="bg-amber-100 text-amber-800 border border-amber-200 shadow-xs px-2 text-[10px] font-bold">
                                    متبقي {student.totalRemainingDebt} ج.م
                                </Badge>
                            )
                        )
                    )}
                </TabsContent>

                {/* 3. Dropouts Tab */}
                <TabsContent value="dropouts" className="mt-0 focus-visible:outline-none">
                    {isLoading ? (
                        <div className="flex justify-center p-12">
                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                        </div>
                    ) : (
                        renderGroupedList(
                            dropoutsGrouped,
                            'لا يوجد طلاب منقطعون عن الحضور.',
                            (student) => {
                                const phone = student.parentPhone || student.studentPhone;
                                return (
                                    <div className="flex items-center gap-1.5 w-full">
                                        {phone && (
                                            <>
                                                <a
                                                    href={formatWhatsAppLink(
                                                        phone,
                                                        `مرحباً ولي أمر الطالب ${student.studentName}، نود الاطمئنان على الطالب لتغيبه آخر ${student.consecutiveAbsences} حصص بالسنتر.`
                                                    )}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="h-8 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1"
                                                >
                                                    <MessageCircle className="w-3.5 h-3.5" />
                                                    <span>واتساب</span>
                                                </a>
                                                <a
                                                    href={`tel:${phone}`}
                                                    className="h-8 px-2.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold inline-flex items-center gap-1"
                                                >
                                                    <Phone className="w-3.5 h-3.5" />
                                                    <span>اتصال</span>
                                                </a>
                                            </>
                                        )}
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-8 text-xs font-bold text-gray-600 hover:text-gray-900 flex-1"
                                            onClick={() => router.push(`/center/students/${student._id}`)}
                                        >
                                            عرض الملف
                                        </Button>
                                    </div>
                                );
                            },
                            (student) => (
                                <Badge className="bg-red-50 text-red-700 border border-red-200 shadow-xs px-2 text-[10px] font-bold">
                                    غائب {student.consecutiveAbsences} حصص متتالية
                                </Badge>
                            )
                        )
                    )}
                </TabsContent>

                {/* 4. Incomplete Cards & Data Tab */}
                <TabsContent value="incomplete" className="mt-0 focus-visible:outline-none">
                    {isLoading ? (
                        <div className="flex justify-center p-12">
                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                        </div>
                    ) : (
                        renderGroupedList(
                            incompleteGrouped,
                            'جميع الطلاب مكتملو البيانات والكروت الذكية ✓',
                            (student) => (
                                <div className="flex items-center gap-1.5 w-full">
                                    {!student.hasSmartCard && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-8 text-xs font-bold text-indigo-700 border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100 flex-1"
                                            onClick={() => router.push('/center/cards')}
                                        >
                                            <QrCode className="w-3.5 h-3.5 ml-1" /> ربط كارت ذكي
                                        </Button>
                                    )}
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 text-xs font-bold flex-1"
                                        onClick={() => router.push(`/center/students/${student._id}`)}
                                    >
                                        استكمال البيانات
                                    </Button>
                                </div>
                            ),
                            (student) => (
                                <div className="flex flex-col items-end gap-1">
                                    {!student.hasSmartCard && (
                                        <Badge className="bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px]">
                                            بدون كارت ذكي
                                        </Badge>
                                    )}
                                    {!student.hasParentPhone && (
                                        <Badge className="bg-amber-50 text-amber-800 border border-amber-200 text-[10px]">
                                            بدون هاتف ولي أمر
                                        </Badge>
                                    )}
                                </div>
                            )
                        )
                    )}
                </TabsContent>
            </Tabs>

            {/* ── Quick Fee Collection Modal ─────────────────────────────────── */}
            <Dialog open={!!paymentModalStudent} onOpenChange={(open) => !open && setPaymentModalStudent(null)}>
                <DialogContent className="sm:max-w-md text-right font-sans" dir="rtl">
                    <DialogHeader>
                        <DialogTitle className="text-base font-black text-gray-900 flex items-center gap-2">
                            <DollarSign className="w-5 h-5 text-amber-600" />
                            <span>تحصيل مصاريف الطالب: {paymentModalStudent?.studentName}</span>
                        </DialogTitle>
                    </DialogHeader>

                    {paymentModalStudent && (
                        <form onSubmit={handleSubmitPayment} className="space-y-4 py-2">
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                                <div className="flex items-center justify-between font-bold">
                                    <span>{paymentModalStudent.groupName}</span>
                                    <span className="font-mono">{paymentModalStudent.studentCode}</span>
                                </div>
                                <div className="font-black text-amber-900">
                                    المبلغ المطلوب / المتبقي:{' '}
                                    <span className="text-rose-700 text-sm">
                                        {paymentModalStudent.totalRemainingDebt || paymentModalStudent.expectedAmount} ج.م
                                    </span>
                                </div>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">المبلغ المدفوع (ج.م) *</label>
                                <Input
                                    type="number"
                                    min="1"
                                    step="any"
                                    value={paymentAmount}
                                    onChange={(e) => setPaymentAmount(e.target.value)}
                                    className="rounded-xl font-bold"
                                    required
                                    autoFocus
                                />
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">طريقة الدفع</label>
                                <select
                                    value={paymentMethod}
                                    onChange={(e) => setPaymentMethod(e.target.value as any)}
                                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold"
                                >
                                    <option value="CASH">نقدي (كاش)</option>
                                    <option value="INSTAPAY">إنستا باي (InstaPay)</option>
                                    <option value="VODAFONE_CASH">فودافون كاش / محفظة</option>
                                    <option value="BANK_TRANSFER">تحويل بنكي</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">ملاحظات (اختياري)</label>
                                <Input
                                    value={paymentNotes}
                                    onChange={(e) => setPaymentNotes(e.target.value)}
                                    className="rounded-xl text-xs"
                                />
                            </div>

                            <DialogFooter className="gap-2 sm:justify-start pt-2">
                                <Button
                                    type="submit"
                                    disabled={collectPaymentMutation.isPending}
                                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl"
                                >
                                    {collectPaymentMutation.isPending && <Loader2 className="w-4 h-4 animate-spin ml-2" />}
                                    تأكيد التحصيل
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

            {/* ── Waive Debt Confirmation Modal (Same as Teacher Affairs) ──────── */}
            <Dialog
                open={waiveModalOpen}
                onOpenChange={(open) => {
                    if (!waiveMutation.isPending) setWaiveModalOpen(open);
                }}
            >
                <DialogContent className="sm:max-w-[440px] rounded-2xl" dir="rtl">
                    <DialogHeader className="text-right">
                        <DialogTitle className="flex items-center gap-2 text-rose-700 font-bold text-lg">
                            <Trash2 className="h-5 w-5" />
                            حذف وإسقاط مديونية الطالب
                        </DialogTitle>
                        <DialogDescription className="text-right text-gray-600 pt-1">
                            سيتم تصفير وإسقاط المديونية المتبقية على الطالب{' '}
                            <span className="font-bold text-gray-900">"{waiveStudent?.studentName}"</span> بقيمة{' '}
                            <span className="font-bold text-rose-600">{waiveStudent?.totalRemainingDebt} ج.م</span>{' '}
                            بدون تسجيل أي مبلغ نقدي في الخزنة (إعفاء).
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3 py-2">
                        <div>
                            <label className="block text-xs font-bold text-gray-700 mb-1.5">
                                سبب حذف المديونية (اختياري)
                            </label>
                            <Input
                                placeholder="مثال: إعفاء خاص / تسوية مع ولي الأمر..."
                                value={waiveReason}
                                onChange={(e) => setWaiveReason(e.target.value)}
                                className="text-sm rounded-xl"
                            />
                        </div>
                    </div>

                    <DialogFooter className="flex flex-row-reverse sm:justify-start gap-2 pt-2">
                        <Button
                            type="button"
                            className="bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl"
                            disabled={waiveMutation.isPending}
                            onClick={() => waiveMutation.mutate()}
                        >
                            {waiveMutation.isPending ? (
                                <>
                                    <Loader2 className="h-4 w-4 animate-spin ml-1.5" /> جاري الحذف...
                                </>
                            ) : (
                                <>
                                    <Trash2 className="h-4 w-4 ml-1.5" /> تأكيد حذف المديونية
                                </>
                            )}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            className="rounded-xl"
                            disabled={waiveMutation.isPending}
                            onClick={() => setWaiveModalOpen(false)}
                        >
                            إلغاء
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

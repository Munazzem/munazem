'use client';

import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useDebounce } from '@/lib/hooks/use-debounce';
import { toast } from 'sonner';
import {
    Wallet,
    Plus,
    Calendar,
    ArrowUpRight,
    Search,
    CreditCard,
    DollarSign,
    GraduationCap,
    TrendingUp,
    Users,
    Loader2,
    Calculator,
    BookOpen,
    CheckCircle2,
    Sparkles,
    Printer,
    FileText,
    History,
    RefreshCw,
    ChevronLeft,
    ChevronRight,
    ArrowDownRight,
    Receipt,
    CalendarDays,
    BarChart3,
    Filter,
    Edit2,
    Trash2,
    CheckSquare,
} from 'lucide-react';
import {
    fetchCenterFinancialSummary,
    fetchCenterTeachers,
    fetchTeacherFinancialReport,
    recordCenterPayment,
    fetchCenterEnrollments,
    fetchCenterStudents,
    fetchCenterPackages,
    fetchCenterGroups,
    fetchStudentEnrollment,
    fetchCenterDailyTally,
    fetchCenterMonthlyTally,
    fetchCenterTransactions,
    fetchMyCenters,
    updateCenterTransaction,
    deleteCenterTransaction,
    batchDeleteCenterTransactions,
    fetchCenterAssistantTreasuries,
    settleCenterAssistantTreasury,
    recordCenterExpense,
} from '@/lib/api/centers';
import {
    ICenterFinancialSummary,
    ICenterTeacher,
    ITeacherFinancialReport,
    RecordPaymentDTO,
    ICenterPackage,
    ICenterGroup,
    ICenterEnrollment,
    ICenterStudent,
    ICenterTransaction,
    IDailyTallyReport,
    IMonthlyTallyReport,
    IAssistantTreasuriesResponse,
    IAssistantTreasurySummary,
    ICenter,
} from '@/types/center.types';
import { BranchSwitcher } from '@/components/center/BranchSwitcher';
import { useAuthStore } from '@/lib/store/auth.store';
import {
    getCairoDateString,
    getCairoYearMonth,
    getTransactionDisplayDate,
    formatArabicDate,
    formatArabicTime,
} from '@/lib/utils/formatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from '@/components/ui/dialog';
import { printHtmlContent, isMobileDevice } from '@/lib/utils/print';
import { cn } from '@/lib/utils';

const MONTHS_AR = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

export default function CenterFinancialsPage() {
    const queryClient = useQueryClient();

    // Device detection (defer to client effect to prevent SSR hydration mismatch)
    const [isMobile, setIsMobile] = useState(false);

    useEffect(() => {
        const updateDevice = () => setIsMobile(isMobileDevice());
        updateDevice();
        window.addEventListener('resize', updateDevice);
        return () => window.removeEventListener('resize', updateDevice);
    }, []);

    // Active View Tab
    const [activeTab, setActiveTab] = useState<'daily' | 'monthly' | 'transactions' | 'treasuries' | 'teachers'>('daily');

    // Tabs Horizontal Scroll Controls
    const tabsContainerRef = useRef<HTMLDivElement>(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(true);

    const updateScrollIndicators = () => {
        const el = tabsContainerRef.current;
        if (!el) return;
        const { scrollLeft, scrollWidth, clientWidth } = el;
        const maxScroll = scrollWidth - clientWidth;
        if (maxScroll <= 5) {
            setCanScrollLeft(false);
            setCanScrollRight(false);
            return;
        }
        const currentScroll = Math.abs(scrollLeft);
        setCanScrollLeft(currentScroll > 8);
        setCanScrollRight(currentScroll < maxScroll - 8);
    };

    useEffect(() => {
        const el = tabsContainerRef.current;
        if (!el) return;
        updateScrollIndicators();
        const timer = setTimeout(updateScrollIndicators, 200);
        el.addEventListener('scroll', updateScrollIndicators, { passive: true });
        window.addEventListener('resize', updateScrollIndicators);
        return () => {
            clearTimeout(timer);
            el.removeEventListener('scroll', updateScrollIndicators);
            window.removeEventListener('resize', updateScrollIndicators);
        };
    }, []);

    // وظيفة سهم اليسار فقط: تمرير لليسار
    const handleScrollLeft = () => {
        const el = tabsContainerRef.current;
        if (!el) return;
        el.scrollBy({ left: -200, behavior: 'smooth' });
    };

    // وظيفة سهم اليمين فقط: تمرير لليمين
    const handleScrollRight = () => {
        const el = tabsContainerRef.current;
        if (!el) return;
        el.scrollBy({ left: 200, behavior: 'smooth' });
    };

    // ── Permissions ─────────────────────────────────────────────────────────
    const user = useAuthStore((s) => s.user);
    const isOwner = user?.role === 'centerOwner' || user?.role === 'superAdmin';
    const canViewAllFinancials = isOwner || Boolean(user?.supervisorPermissions?.canViewAllFinancials);
    const canViewFinancials =
        isOwner ||
        Boolean(
            user?.supervisorPermissions?.canViewFinancials ||
                user?.supervisorPermissions?.canViewOwnTreasury ||
                user?.supervisorPermissions?.canViewAllFinancials ||
                user?.supervisorPermissions?.canRecordPayments
        );
    const canManageExpenses = isOwner || Boolean(user?.supervisorPermissions?.canManageExpenses);
    const canEditDeleteTx = isOwner || Boolean(user?.supervisorPermissions?.canEditDeleteTransactions);

    // ── Assistant Treasuries & Settlement State ──────────────────────────────
    const { data: treasuriesData, isLoading: loadingTreasuries } = useQuery<IAssistantTreasuriesResponse>({
        queryKey: ['center', 'assistant-treasuries'],
        queryFn: fetchCenterAssistantTreasuries,
        enabled: canViewFinancials,
    });

    const [settleModalAssistant, setSettleModalAssistant] = useState<IAssistantTreasurySummary | null>(null);
    const [settleDeliveredAmount, setSettleDeliveredAmount] = useState('');
    const [settlePaymentMethod, setSettlePaymentMethod] = useState<'CASH' | 'INSTAPAY' | 'VODAFONE_CASH' | 'BANK_TRANSFER' | 'MIXED'>('CASH');
    const [settleNotes, setSettleNotes] = useState('');

    const [isExpenseOpen, setIsExpenseOpen] = useState(false);
    const [expenseAmount, setExpenseAmount] = useState('');
    const [expenseDescription, setExpenseDescription] = useState('');
    const [txCreatedBy, setTxCreatedBy] = useState('');

    // ── Centers for Branding Print ──────────────────────────────────────────
    const { data: centers = [] } = useQuery<ICenter[]>({
        queryKey: ['center', 'my-centers'],
        queryFn: fetchMyCenters,
    });
    const centerName = centers[0]?.name || 'سنتر تعليمي';

    // ── Tab 1: Daily Tally State ────────────────────────────────────────────
    const todayStr = getCairoDateString();
    const [dailyDate, setDailyDate] = useState(todayStr);

    const {
        data: dailyTally,
        isLoading: loadingDaily,
        refetch: refetchDaily,
    } = useQuery<IDailyTallyReport>({
        queryKey: ['center', 'daily-tally', dailyDate],
        queryFn: () => fetchCenterDailyTally(dailyDate),
        enabled: canViewFinancials,
    });

    // ── Tab 2: Monthly Tally State ──────────────────────────────────────────
    const { year: currentYear, month: currentMonth } = getCairoYearMonth();
    const [selectedYear, setSelectedYear] = useState<number>(currentYear);
    const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);

    const {
        data: monthlyTally,
        isLoading: loadingMonthly,
        refetch: refetchMonthly,
    } = useQuery<IMonthlyTallyReport>({
        queryKey: ['center', 'monthly-tally', selectedYear, selectedMonth],
        queryFn: () => fetchCenterMonthlyTally(selectedYear, selectedMonth),
        enabled: canViewFinancials,
    });

    // ── Tab 3: Transactions Ledger State ────────────────────────────────────
    const [txSearch, setTxSearch] = useState('');
    const [txCategory, setTxCategory] = useState('');
    const [txTeacherId, setTxTeacherId] = useState('');
    const [txStartDate, setTxStartDate] = useState('');
    const [txEndDate, setTxEndDate] = useState('');
    const [txPage, setTxPage] = useState(1);

    // ── Selection, Edit & Delete State for Transactions ─────────────────────
    const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
    const [editingTx, setEditingTx] = useState<ICenterTransaction | null>(null);
    const [editOriginalAmount, setEditOriginalAmount] = useState('');
    const [editDiscountAmount, setEditDiscountAmount] = useState('0');
    const [editPaidAmount, setEditPaidAmount] = useState('');
    const [editCategory, setEditCategory] = useState<'CENTER_PACKAGE' | 'CENTER_PRIVATE' | 'CENTER_COMBINED'>('CENTER_PACKAGE');
    const [editDescription, setEditDescription] = useState('');
    const [editDate, setEditDate] = useState('');
    const [initialEditDate, setInitialEditDate] = useState('');

    const invalidateAllFinancialQueries = () => {
        queryClient.invalidateQueries({ queryKey: ['center', 'financials-summary'] });
        queryClient.invalidateQueries({ queryKey: ['center', 'daily-tally'] });
        queryClient.invalidateQueries({ queryKey: ['center', 'monthly-tally'] });
        queryClient.invalidateQueries({ queryKey: ['center', 'transactions'] });
        queryClient.invalidateQueries({ queryKey: ['center', 'teacher-report'] });
        queryClient.invalidateQueries({ queryKey: ['center', 'assistant-treasuries'] });
    };

    const settleTreasuryMutation = useMutation({
        mutationFn: settleCenterAssistantTreasury,
        onSuccess: () => {
            toast.success('✅ تم استلام وتصفية عهدة المساعد بنجاح');
            setSettleModalAssistant(null);
            setSettleDeliveredAmount('');
            setSettleNotes('');
            invalidateAllFinancialQueries();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تصفية خزنة المساعد');
        },
    });

    const recordExpenseMutation = useMutation({
        mutationFn: recordCenterExpense,
        onSuccess: () => {
            toast.success('✅ تم تسجيل المصروف من الخزنة بنجاح');
            setIsExpenseOpen(false);
            setExpenseAmount('');
            setExpenseDescription('');
            invalidateAllFinancialQueries();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تسجيل المصروف');
        },
    });

    const handleOpenSettleModal = (assistant: IAssistantTreasurySummary) => {
        setSettleModalAssistant(assistant);
        setSettleDeliveredAmount(assistant.currentBalance > 0 ? String(assistant.currentBalance) : '');
        setSettlePaymentMethod('CASH');
        setSettleNotes('');
    };

    const handleSubmitSettle = (e: React.FormEvent) => {
        e.preventDefault();
        if (!settleModalAssistant) return;
        const amt = Number(settleDeliveredAmount);
        if (!amt || amt <= 0) {
            toast.error('يرجى إدخال مبلغ مستلم أكبر من صفر');
            return;
        }
        settleTreasuryMutation.mutate({
            assistantId: settleModalAssistant.userId,
            deliveredAmount: amt,
            paymentMethod: settlePaymentMethod,
            notes: settleNotes.trim() || undefined,
        });
    };

    const handleSubmitExpense = (e: React.FormEvent) => {
        e.preventDefault();
        const amt = Number(expenseAmount);
        if (!amt || amt <= 0) {
            toast.error('يرجى إدخال قيمة مصروف صحيحة');
            return;
        }
        if (!expenseDescription.trim()) {
            toast.error('يرجى كتابة بيان/سبب المصروف');
            return;
        }
        recordExpenseMutation.mutate({
            amount: amt,
            description: expenseDescription.trim(),
        });
    };

    const updateTxMutation = useMutation({
        mutationFn: ({ id, payload }: { id: string; payload: any }) => updateCenterTransaction(id, payload),
        onSuccess: () => {
            toast.success('✅ تم تعديل المعاملة المالية بنجاح');
            setEditingTx(null);
            invalidateAllFinancialQueries();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تعديل المعاملة');
        },
    });

    const deleteTxMutation = useMutation({
        mutationFn: (id: string) => deleteCenterTransaction(id),
        onSuccess: (_res, deletedId) => {
            toast.success('🗑️ تم حذف المعاملة المالية بنجاح');
            setSelectedTxIds((prev) => prev.filter((id) => id !== deletedId));
            invalidateAllFinancialQueries();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء حذف المعاملة');
        },
    });

    const batchDeleteTxMutation = useMutation({
        mutationFn: (ids: string[]) => batchDeleteCenterTransactions(ids),
        onSuccess: (res) => {
            toast.success(`🗑️ تم حذف ${res.deletedCount} معاملة مالية بنجاح`);
            setSelectedTxIds([]);
            invalidateAllFinancialQueries();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء حذف المعاملات المحددة');
        },
    });

    const handleOpenEditTx = (tx: ICenterTransaction) => {
        setEditingTx(tx);
        setEditOriginalAmount(String(tx.originalAmount || 0));
        setEditDiscountAmount(String(tx.discountAmount || 0));
        setEditPaidAmount(String(tx.paidAmount || 0));
        setEditCategory((tx.category as any) || 'CENTER_PACKAGE');
        setEditDescription(tx.description || '');
        const resolvedDateStr = tx.date ? getCairoDateString(tx.date) : getCairoDateString();
        setEditDate(resolvedDateStr);
        setInitialEditDate(resolvedDateStr);
    };

    const handleDeleteSingleTx = (tx: ICenterTransaction) => {
        if (window.confirm(`هل أنت متأكد من حذف معاملة الطالب "${tx.studentName || 'طالب'}" بقيمة ${tx.paidAmount} ج.م؟`)) {
            deleteTxMutation.mutate(tx._id);
        }
    };

    const handleBatchDeleteSelected = () => {
        if (selectedTxIds.length === 0) return;
        if (window.confirm(`هل أنت متأكد من حذف ${selectedTxIds.length} معاملة مالية محددة نهائياً؟`)) {
            batchDeleteTxMutation.mutate(selectedTxIds);
        }
    };

    const toggleSelectTx = (id: string) => {
        setSelectedTxIds((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
        );
    };

    const toggleSelectAllTxList = (list: ICenterTransaction[]) => {
        const listIds = list.map((t) => t._id);
        const allSelected = listIds.length > 0 && listIds.every((id) => selectedTxIds.includes(id));
        if (allSelected) {
            setSelectedTxIds((prev) => prev.filter((id) => !listIds.includes(id)));
        } else {
            setSelectedTxIds((prev) => Array.from(new Set([...prev, ...listIds])));
        }
    };

    const {
        data: txData,
        isLoading: loadingTx,
        refetch: refetchTx,
    } = useQuery({
        queryKey: ['center', 'transactions', txSearch, txCategory, txTeacherId, txCreatedBy, txStartDate, txEndDate, txPage],
        queryFn: () => fetchCenterTransactions({
            search: txSearch || undefined,
            category: txCategory || undefined,
            centerTeacherId: txTeacherId || undefined,
            createdBy: txCreatedBy || undefined,
            startDate: txStartDate || undefined,
            endDate: txEndDate || undefined,
            page: txPage,
            limit: 25,
        }),
        enabled: canViewFinancials,
    });

    // ── Tab 4: Teacher Reports State ────────────────────────────────────────
    const [selectedTeacherId, setSelectedTeacherId] = useState<string>('ALL');
    const [teacherStartDate, setTeacherStartDate] = useState('');
    const [teacherEndDate, setTeacherEndDate] = useState('');

    const { data: teachers = [] } = useQuery<ICenterTeacher[]>({
        queryKey: ['center', 'teachers'],
        queryFn: () => fetchCenterTeachers({ isActive: true }),
    });

    const { data: teacherReport, isLoading: loadingTeacherReport } = useQuery<ITeacherFinancialReport>({
        queryKey: ['center', 'teacher-report', selectedTeacherId, teacherStartDate, teacherEndDate],
        queryFn: () => fetchTeacherFinancialReport(selectedTeacherId, teacherStartDate || undefined, teacherEndDate || undefined),
        enabled: canViewFinancials && selectedTeacherId !== 'ALL' && !!selectedTeacherId,
    });

    // Overall summary for KPI header
    const { data: summary } = useQuery<ICenterFinancialSummary>({
        queryKey: ['center', 'financials-summary'],
        queryFn: () => fetchCenterFinancialSummary(),
        enabled: canViewFinancials,
    });

    // ── Payment Form Modal State ────────────────────────────────────────────
    const [isPaymentOpen, setIsPaymentOpen] = useState(false);
    const [studentSearch, setStudentSearch] = useState('');
    const [selectedStudentId, setSelectedStudentId] = useState('');
    const [category, setCategory] = useState<'CENTER_PACKAGE' | 'CENTER_PRIVATE' | 'CENTER_COMBINED'>('CENTER_PACKAGE');
    const [centerTeacherId, setCenterTeacherId] = useState('');
    const [selectedManualPkgId, setSelectedManualPkgId] = useState('');
    const [selectedManualGroupId, setSelectedManualGroupId] = useState('');
    const [originalAmount, setOriginalAmount] = useState('');
    const [discountAmount, setDiscountAmount] = useState('0');
    const [paidAmount, setPaidAmount] = useState('');
    const [description, setDescription] = useState('');

    const { data: packages = [] } = useQuery<ICenterPackage[]>({
        queryKey: ['center', 'packages'],
        queryFn: () => fetchCenterPackages({ isActive: true }),
    });

    const { data: groups = [] } = useQuery<ICenterGroup[]>({
        queryKey: ['center', 'groups'],
        queryFn: () => fetchCenterGroups({ isActive: true }),
    });

    const debouncedStudentSearch = useDebounce(studentSearch, 200);
    const trimmedStudentSearch = debouncedStudentSearch.trim();
    const { data: searchedStudentsData, isFetching: isSearchingStudents } = useQuery({
        queryKey: ['center', 'students', 'search', trimmedStudentSearch],
        queryFn: () => fetchCenterStudents({ search: trimmedStudentSearch, limit: 30 }),
        enabled: trimmedStudentSearch.length >= 1 && !selectedStudentId,
        placeholderData: keepPreviousData,
    });
    const studentOptions = searchedStudentsData?.data || [];

    // Fetch Student Enrollment to auto-detect pricing & category
    const { data: studentEnrollment } = useQuery<ICenterEnrollment | null>({
        queryKey: ['center', 'enrollment', 'student', selectedStudentId],
        queryFn: async () => {
            if (!selectedStudentId) return null;
            try {
                return await fetchStudentEnrollment(selectedStudentId);
            } catch (err: any) {
                return null;
            }
        },
        enabled: !!selectedStudentId,
    });

    // Auto-calculate when student enrollment loads
    useEffect(() => {
        if (!selectedStudentId) return;
        if (studentEnrollment === undefined) return;

        if (studentEnrollment) {
            if (studentEnrollment.type === 'PACKAGE') {
                setCategory('CENTER_PACKAGE');
                const base = studentEnrollment.packageMonthlyPrice || studentEnrollment.packageId?.monthlyPrice || 0;
                let disc = 0;
                if (studentEnrollment.packageDiscount?.type === 'PERCENTAGE') {
                    disc = (base * (Number(studentEnrollment.packageDiscount.value) || 0)) / 100;
                } else if (studentEnrollment.packageDiscount?.type === 'FIXED') {
                    disc = Number(studentEnrollment.packageDiscount.value) || 0;
                }
                setSelectedManualPkgId(studentEnrollment.packageId?._id || '');
                setOriginalAmount(base.toString());
                setDiscountAmount(disc.toString());
                setPaidAmount(Math.max(0, base - disc).toString());
                setDescription(`سداد اشتراك باقة: ${studentEnrollment.packageId?.name || ''}`);
            } else if (studentEnrollment.type === 'PRIVATE') {
                setCategory('CENTER_PRIVATE');
                const base = (studentEnrollment.privateTeachers || []).reduce((acc: number, pt: any) => acc + (pt.monthlyPrice || 0), 0);
                let disc = 0;
                if (studentEnrollment.privateDiscount?.type === 'PERCENTAGE') {
                    disc = (base * (Number(studentEnrollment.privateDiscount.value) || 0)) / 100;
                } else if (studentEnrollment.privateDiscount?.type === 'FIXED') {
                    disc = Number(studentEnrollment.privateDiscount.value) || 0;
                }
                if (studentEnrollment.privateTeachers?.[0]?.centerTeacherId) {
                    const tId = typeof studentEnrollment.privateTeachers[0].centerTeacherId === 'object'
                        ? (studentEnrollment.privateTeachers[0].centerTeacherId as any)._id
                        : studentEnrollment.privateTeachers[0].centerTeacherId;
                    setCenterTeacherId(tId);
                }
                if (studentEnrollment.privateTeachers?.[0]?.groupId) {
                    const gId = typeof studentEnrollment.privateTeachers[0].groupId === 'object'
                        ? (studentEnrollment.privateTeachers[0].groupId as any)._id
                        : studentEnrollment.privateTeachers[0].groupId;
                    setSelectedManualGroupId(gId);
                }
                setOriginalAmount(base.toString());
                setDiscountAmount(disc.toString());
                setPaidAmount(Math.max(0, base - disc).toString());
                setDescription('سداد اشتراك مجموعات خصوصي');
            } else if (studentEnrollment.type === 'BOTH') {
                setCategory('CENTER_COMBINED');
                const pkgBase = studentEnrollment.packageMonthlyPrice || studentEnrollment.packageId?.monthlyPrice || 0;
                const pvtBase = (studentEnrollment.privateTeachers || []).reduce((acc: number, pt: any) => acc + (pt.monthlyPrice || 0), 0);
                const totalBase = pkgBase + pvtBase;

                let totalDisc = 0;
                if (studentEnrollment.packageDiscount?.type === 'PERCENTAGE') totalDisc += (pkgBase * (Number(studentEnrollment.packageDiscount.value) || 0)) / 100;
                else if (studentEnrollment.packageDiscount?.type === 'FIXED') totalDisc += Number(studentEnrollment.packageDiscount.value) || 0;

                if (studentEnrollment.privateDiscount?.type === 'PERCENTAGE') totalDisc += (pvtBase * (Number(studentEnrollment.privateDiscount.value) || 0)) / 100;
                else if (studentEnrollment.privateDiscount?.type === 'FIXED') totalDisc += Number(studentEnrollment.privateDiscount.value) || 0;

                if (studentEnrollment.combinedDiscount?.type === 'PERCENTAGE') totalDisc += (totalBase * (Number(studentEnrollment.combinedDiscount.value) || 0)) / 100;
                else if (studentEnrollment.combinedDiscount?.type === 'FIXED') totalDisc += Number(studentEnrollment.combinedDiscount.value) || 0;

                setSelectedManualPkgId(studentEnrollment.packageId?._id || '');
                setOriginalAmount(totalBase.toString());
                setDiscountAmount(totalDisc.toString());
                setPaidAmount(Math.max(0, totalBase - totalDisc).toString());
                setDescription('سداد اشتراك مجمع (باقة + مجموعات خصوصي)');
            }
        }
    }, [studentEnrollment, selectedStudentId]);

    const paymentMutation = useMutation({
        mutationFn: recordCenterPayment,
        onSuccess: (res: any) => {
            if (res?.offline || !navigator.onLine) {
                toast.warning('تم تسجيل المعاملة المالية محلياً (أوفلاين) - سيتم ترحيلها للسيرفر فور استعادة الاتصال');
            } else {
                toast.success('تم تسجيل المعاملة المالية بنجاح');
            }
            queryClient.invalidateQueries({ queryKey: ['center', 'financials-summary'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'daily-tally'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'monthly-tally'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'transactions'] });
            queryClient.invalidateQueries({ queryKey: ['center', 'teacher-report'] });
            handleClosePayment();
            if (res && !isMobileDevice()) {
                printReceipt(centerName, res);
            }
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تسجيل المعاملة');
        },
    });

    const handleOpenPayment = () => {
        setSelectedStudentId('');
        setStudentSearch('');
        setCategory('CENTER_PACKAGE');
        setCenterTeacherId('');
        setSelectedManualPkgId('');
        setSelectedManualGroupId('');
        setOriginalAmount('');
        setDiscountAmount('0');
        setPaidAmount('');
        setDescription('');
        setIsPaymentOpen(true);
    };

    const handleClosePayment = () => {
        setIsPaymentOpen(false);
    };

    const handleOriginalAmountChange = (val: string) => {
        setOriginalAmount(val);
        const orig = Number(val) || 0;
        const disc = Number(discountAmount) || 0;
        setPaidAmount(Math.max(0, orig - disc).toString());
    };

    const handleDiscountChange = (val: string) => {
        setDiscountAmount(val);
        const orig = Number(originalAmount) || 0;
        const disc = Number(val) || 0;
        setPaidAmount(Math.max(0, orig - disc).toString());
    };

    const handleSubmitPayment = (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedStudentId) {
            toast.error('يرجى اختيار الطالب');
            return;
        }

        const orig = Number(originalAmount);
        const paid = Number(paidAmount);
        const disc = Number(discountAmount) || 0;

        if (!orig || orig <= 0) {
            toast.error('المبلغ الأصلي يجب أن يكون أكبر من صفر');
            return;
        }

        const remaining = Math.max(0, orig - disc - paid);

        const payload: RecordPaymentDTO = {
            studentId: selectedStudentId,
            category,
            centerTeacherId: category === 'CENTER_PRIVATE' ? centerTeacherId : null,
            originalAmount: orig,
            discountAmount: disc,
            paidAmount: paid,
            remainingAmount: remaining,
            description: description.trim() || undefined,
            date: new Date().toISOString(),
        };

        paymentMutation.mutate(payload);
    };

    // ── Print Handlers ──────────────────────────────────────────────────────
    const handlePrintDailyTally = () => {
        if (!dailyTally) return;
        const rowsHtml = (dailyTally.transactions || []).map((tx, idx) => `
            <tr>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-size: 11px;">${idx + 1}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; font-size: 10px; font-family: monospace;">${formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; font-size: 11px; font-weight: bold;">
                    ${tx.studentName || 'طالب'}
                    ${tx.studentCode ? `<div style="font-size: 9px; color: #64748b; font-family: monospace;">كود: ${tx.studentCode}</div>` : ''}
                </td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; font-size: 10px;">
                    ${tx.category === 'CENTER_PACKAGE' ? 'باقة سنتر' : tx.category === 'CENTER_PRIVATE' ? 'برايفت' : 'شامل مجمع'}
                </td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; font-size: 10px;">
                    ${tx.description || (tx.centerTeacherId?.name ? `مدرس: ${tx.centerTeacherId.name}` : '—')}
                </td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-size: 11px; font-family: monospace;">${tx.originalAmount || 0}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-size: 11px; font-family: monospace; color: #15803d;">${tx.discountAmount || 0}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-size: 11px; font-family: monospace; font-weight: bold; color: #047857;">${tx.paidAmount || 0}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-size: 11px; font-family: monospace; color: ${tx.remainingAmount > 0 ? '#b91c1c' : '#64748b'}; font-weight: ${tx.remainingAmount > 0 ? 'bold' : 'normal'};">${tx.remainingAmount || 0}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; font-size: 10px;">${tx.createdBy?.name || 'السيستم'}</td>
            </tr>
        `).join('');

        const html = `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head>
            <meta charset="utf-8"/>
            <title>جرد الخزينة اليومي - ${dailyTally.date}</title>
            <style>
                body { font-family: 'Cairo', system-ui, sans-serif; margin: 15px; color: #0f172a; line-height: 1.4; font-size: 12px; }
                .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f766e; padding-bottom: 10px; margin-bottom: 14px; }
                .badge { display: inline-block; padding: 4px 10px; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; border-radius: 6px; font-size: 12px; font-weight: bold; }
                .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 15px; }
                .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; text-align: center; }
                .card-title { font-size: 10px; color: #64748b; font-weight: bold; }
                .card-val { font-size: 16px; font-weight: 900; margin-top: 3px; font-family: monospace; }
                table { width: 100%; border-collapse: collapse; margin-top: 8px; }
                th { background: #f1f5f9; padding: 8px 6px; border: 1px solid #94a3b8; font-size: 11px; font-weight: bold; text-align: right; }
                .sign-section { display: flex; justify-content: space-between; margin-top: 35px; padding-top: 15px; border-top: 1px dashed #cbd5e1; }
                .sign-box { text-align: center; width: 180px; }
                .sign-line { border-bottom: 1px solid #94a3b8; height: 30px; margin-bottom: 5px; }
            </style>
        </head>
        <body>
            <div class="header">
                <div>
                    <h2 style="margin: 0; font-size: 18px; font-weight: 900;">${centerName}</h2>
                    <p style="margin: 2px 0 0 0; font-size: 12px; color: #475569;">تقرير جرد الخزينة اليومي — تقفيل وردية</p>
                </div>
                <div style="text-align: left;">
                    <div class="badge">تاريخ الجرد: ${dailyTally.date}</div>
                    <div style="font-size: 10px; color: #64748b; margin-top: 3px;">وقت الطباعة: ${formatArabicTime(new Date())}</div>
                </div>
            </div>

            <div class="summary-grid">
                <div class="card" style="border-color: #6ee7b7; background: #f0fdf4;">
                    <div class="card-title" style="color: #065f46;">إجمالي النقدية المحصلة بالخزينة</div>
                    <div class="card-val" style="color: #047857;">${dailyTally.totalPaid.toLocaleString()} ج.م</div>
                </div>
                <div class="card">
                    <div class="card-title">إيرادات الباقات</div>
                    <div class="card-val" style="color: #2563eb;">${dailyTally.packageRevenue.toLocaleString()} ج.م</div>
                </div>
                <div class="card">
                    <div class="card-title">إيرادات البرايفت</div>
                    <div class="card-val" style="color: #7c3aed;">${dailyTally.privateRevenue.toLocaleString()} ج.م</div>
                </div>
                <div class="card">
                    <div class="card-title">مستحقات آجلة (ديون اليوم)</div>
                    <div class="card-val" style="color: #e11d48;">${dailyTally.totalDebt.toLocaleString()} ج.م</div>
                </div>
            </div>

            <div style="font-weight: bold; font-size: 12px; margin-bottom: 4px;">
                تفاصيل المقبوضات وحركات الخزينة (${dailyTally.transactionCount} معاملة):
            </div>

            <table>
                <thead>
                    <tr>
                        <th style="text-align: center;">#</th>
                        <th>الوقت</th>
                        <th>الطالب</th>
                        <th>النوع</th>
                        <th>البيان / المدرس</th>
                        <th style="text-align: center;">المطلوب</th>
                        <th style="text-align: center;">الخصم</th>
                        <th style="text-align: center;">المدفوع</th>
                        <th style="text-align: center;">المتبقي</th>
                        <th>المسؤول</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHtml || '<tr><td colspan="10" style="text-align: center; padding: 20px; color: #94a3b8;">لا توجد معاملات مسجلة في هذا اليوم</td></tr>'}
                </tbody>
            </table>

            <div class="sign-section">
                <div class="sign-box">
                    <div class="sign-line"></div>
                    <span style="font-size: 11px; font-weight: bold;">توقيع أمين الخزينة / الكاشير</span>
                </div>
                <div class="sign-box">
                    <div class="sign-line"></div>
                    <span style="font-size: 11px; font-weight: bold;">اعتماد إدارة السنتر</span>
                </div>
            </div>
        </body>
        </html>
        `;
        printHtmlContent(html, `جرد_خزينة_${dailyTally.date}`);
    };

    const handlePrintMonthlyTally = () => {
        if (!monthlyTally) return;
        const monthName = MONTHS_AR[monthlyTally.month - 1];

        const dailyRowsHtml = (monthlyTally.dailyBreakdown || []).map((d) => `
            <tr>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-weight: bold; font-size: 11px;">يوم ${d.day} (${monthName})</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-size: 11px;">${d.count}</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-size: 11px; color: #2563eb;">${d.packageRevenue.toLocaleString()} ج.م</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-size: 11px; color: #7c3aed;">${d.privateRevenue.toLocaleString()} ج.م</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-size: 11px; color: #d97706;">${(d.combinedRevenue || 0).toLocaleString()} ج.م</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-size: 11px; font-weight: bold; color: #047857;">${d.totalPaid.toLocaleString()} ج.م</td>
                <td style="padding: 7px; border: 1px solid #cbd5e1; text-align: center; font-family: monospace; font-size: 11px; color: ${d.totalDebt > 0 ? '#dc2626' : '#64748b'};">${d.totalDebt.toLocaleString()} ج.م</td>
            </tr>
        `).join('');

        const html = `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head>
            <meta charset="utf-8"/>
            <title>الجرد الشهري - ${monthName} ${monthlyTally.year}</title>
            <style>
                body { font-family: 'Cairo', system-ui, sans-serif; margin: 15px; color: #0f172a; line-height: 1.4; font-size: 12px; }
                .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #2563eb; padding-bottom: 10px; margin-bottom: 14px; }
                .badge { display: inline-block; padding: 4px 10px; background: #eff6ff; color: #1e40af; border: 1px solid #bfdbfe; border-radius: 6px; font-size: 12px; font-weight: bold; }
                .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 15px; }
                .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; text-align: center; }
                .card-title { font-size: 10px; color: #64748b; font-weight: bold; }
                .card-val { font-size: 16px; font-weight: 900; margin-top: 3px; font-family: monospace; }
                table { width: 100%; border-collapse: collapse; margin-top: 8px; }
                th { background: #f1f5f9; padding: 8px 6px; border: 1px solid #94a3b8; font-size: 11px; font-weight: bold; text-align: center; }
                .sign-section { display: flex; justify-content: space-between; margin-top: 35px; padding-top: 15px; border-top: 1px dashed #cbd5e1; }
                .sign-box { text-align: center; width: 180px; }
                .sign-line { border-bottom: 1px solid #94a3b8; height: 30px; margin-bottom: 5px; }
            </style>
        </head>
        <body>
            <div class="header">
                <div>
                    <h2 style="margin: 0; font-size: 18px; font-weight: 900;">${centerName}</h2>
                    <p style="margin: 2px 0 0 0; font-size: 12px; color: #475569;">تقرير الجرد والتقفيل المالي المعتمد لشهر ${monthName} ${monthlyTally.year}</p>
                </div>
                <div style="text-align: left;">
                    <div class="badge">الفترة: شهر ${monthName} ${monthlyTally.year}</div>
                    <div style="font-size: 10px; color: #64748b; margin-top: 3px;">تاريخ الاستخراج: ${formatArabicDate(new Date())}</div>
                </div>
            </div>

            <div class="summary-grid">
                <div class="card" style="border-color: #93c5fd; background: #eff6ff;">
                    <div class="card-title" style="color: #1e40af;">إجمالي إيرادات الشهر المحصلة</div>
                    <div class="card-val" style="color: #1d4ed8;">${monthlyTally.totalPaid.toLocaleString()} ج.م</div>
                </div>
                <div class="card">
                    <div class="card-title">إجمالي إيراد الباقات</div>
                    <div class="card-val" style="color: #2563eb;">${monthlyTally.packageRevenue.toLocaleString()} ج.م</div>
                </div>
                <div class="card">
                    <div class="card-title">إجمالي إيراد البرايفت</div>
                    <div class="card-val" style="color: #7c3aed;">${monthlyTally.privateRevenue.toLocaleString()} ج.م</div>
                </div>
                <div class="card">
                    <div class="card-title">إجمالي الديون والمستحقات</div>
                    <div class="card-val" style="color: #dc2626;">${monthlyTally.totalDebt.toLocaleString()} ج.م</div>
                </div>
            </div>

            <div style="font-weight: bold; font-size: 12px; margin-bottom: 4px;">
                حركة الإيراد والتحصيل اليومي خلال الشهر (${monthlyTally.transactionCount} إجمالي المعاملات):
            </div>

            <table>
                <thead>
                    <tr>
                        <th>اليوم</th>
                        <th>عدد العمليات</th>
                        <th>إيراد الباقات</th>
                        <th>إيراد البرايفت</th>
                        <th>إيراد المجمع</th>
                        <th>الإجمالي المحصل</th>
                        <th>المتبقيات (الديون)</th>
                    </tr>
                </thead>
                <tbody>
                    ${dailyRowsHtml || '<tr><td colspan="7" style="text-align: center; padding: 20px; color: #94a3b8;">لا توجد معاملات مسجلة في هذا الشهر</td></tr>'}
                </tbody>
            </table>

            <div class="sign-section">
                <div class="sign-box">
                    <div class="sign-line"></div>
                    <span style="font-size: 11px; font-weight: bold;">المحاسب المالي للسنتر</span>
                </div>
                <div class="sign-box">
                    <div class="sign-line"></div>
                    <span style="font-size: 11px; font-weight: bold;">اعتماد المدير العام</span>
                </div>
            </div>
        </body>
        </html>
        `;
        printHtmlContent(html, `جرد_شهري_${monthName}_${monthlyTally.year}`);
    };

    const printReceipt = (centerTitle: string, tx: ICenterTransaction) => {
        const html = `
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head>
            <meta charset="utf-8"/>
            <title>إيصال سداد - ${tx.studentName || 'طالب'}</title>
            <style>
                body { font-family: 'Cairo', system-ui, sans-serif; margin: 0; padding: 16px; width: 330px; color: #0f172a; font-size: 12px; }
                .ticket { border: 1.5px dashed #94a3b8; padding: 14px; border-radius: 12px; background: #fff; }
                .title { text-align: center; font-weight: 900; font-size: 16px; color: #0f172a; margin-bottom: 2px; }
                .subtitle { text-align: center; font-size: 11px; color: #64748b; margin-bottom: 12px; }
                .divider { border-top: 1px dashed #cbd5e1; margin: 10px 0; }
                .row { display: flex; justify-content: space-between; margin-bottom: 5px; font-size: 11px; }
                .total-box { background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 8px; text-align: center; margin: 10px 0; }
                .total-val { font-size: 20px; font-weight: 900; color: #047857; font-family: monospace; }
                .footer { text-align: center; font-size: 10px; color: #94a3b8; margin-top: 12px; }
            </style>
        </head>
        <body>
            <div class="ticket">
                <div class="title">${centerTitle}</div>
                <div class="subtitle">إيصال سداد نقدي رسمي بالخزينة</div>
                <div class="row">
                    <span style="color: #64748b;">التاريخ:</span>
                    <span>${formatArabicDate(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)} - ${formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</span>
                </div>
                <div class="divider"></div>
                <div class="row">
                    <span style="color: #64748b;">اسم الطالب:</span>
                    <span style="font-weight: bold;">${tx.studentName || '—'}</span>
                </div>
                ${tx.studentCode ? `<div class="row"><span style="color: #64748b;">كود الطالب:</span><span style="font-family: monospace; font-weight: bold;">${tx.studentCode}</span></div>` : ''}
                ${tx.gradeLevel ? `<div class="row"><span style="color: #64748b;">المرحلة:</span><span>${tx.gradeLevel}</span></div>` : ''}
                <div class="row">
                    <span style="color: #64748b;">نوع الاشتراك:</span>
                    <span>${tx.category === 'CENTER_PACKAGE' ? 'باقة سنتر' : tx.category === 'CENTER_PRIVATE' ? 'برايفت مدرس' : 'شامل (مجمع)'}</span>
                </div>
                ${tx.description ? `<div class="row"><span style="color: #64748b;">البيان:</span><span>${tx.description}</span></div>` : ''}
                ${tx.centerTeacherId?.name ? `<div class="row"><span style="color: #64748b;">المدرس:</span><span>${tx.centerTeacherId.name}</span></div>` : ''}
                <div class="divider"></div>
                <div class="row">
                    <span>المبلغ الأصلي المطلوب:</span>
                    <span style="font-family: monospace;">${tx.originalAmount || 0} ج.م</span>
                </div>
                ${tx.discountAmount > 0 ? `<div class="row" style="color: #15803d;"><span>الخصم المطبق:</span><span style="font-family: monospace;">-${tx.discountAmount} ج.م</span></div>` : ''}
                <div class="total-box">
                    <div style="font-size: 10px; font-weight: bold; color: #065f46;">المبلغ المسدد نقدياً الآن</div>
                    <div class="total-val">${tx.paidAmount || 0} ج.م</div>
                </div>
                ${tx.remainingAmount > 0 ? `<div class="row" style="color: #dc2626; font-weight: bold;"><span>المتبقي دين / آجل:</span><span style="font-family: monospace;">${tx.remainingAmount} ج.م</span></div>` : ''}
                <div class="divider"></div>
                <div class="row" style="font-size: 10px; color: #64748b;">
                    <span>المسؤول: ${tx.createdBy?.name || 'الخزينة'}</span>
                    <span>معاملة #${tx._id.slice(-6).toUpperCase()}</span>
                </div>
                <div class="footer">شكراً لالتزامكم - نسعد بخدمتكم دائماً</div>
            </div>
        </body>
        </html>
        `;
        printHtmlContent(html, `إيصال_${tx.studentName || 'طالب'}`);
    };

    return (
        <div className="space-y-6 pb-12 font-sans" dir="rtl">
            {/* Header Banner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/80 backdrop-blur-md p-4 sm:p-6 rounded-2xl border border-gray-100 shadow-sm">
                <div>
                    <h1 className="text-xl sm:text-2xl font-black text-gray-900 flex items-center gap-2.5">
                        <Wallet className="h-6 w-6 text-primary shrink-0" />
                        <span>الماليات وحسابات السنتر</span>
                    </h1>
                    <p className="text-xs sm:text-sm text-gray-500 mt-1">
                        تقفيل الجرد اليومي والشهري للخزينة، إيرادات الباقات والبرايفت، وسجل المقبوضات المعتمد.
                    </p>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto shrink-0">
                    <BranchSwitcher />
                    {canManageExpenses && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setIsExpenseOpen(true)}
                            className="border-rose-200 text-rose-700 hover:bg-rose-50 gap-2 rounded-xl font-bold text-xs sm:text-sm h-10 px-4 w-full sm:w-auto"
                        >
                            <ArrowDownRight className="h-4 w-4 shrink-0" />
                            <span>تسجيل مصروف</span>
                        </Button>
                    )}
                    <Button
                        onClick={handleOpenPayment}
                        className="bg-primary hover:bg-primary/95 text-white gap-2 rounded-xl shadow-md shadow-primary/20 font-bold text-xs sm:text-sm h-10 px-4 w-full sm:w-auto"
                    >
                        <Plus className="h-4 w-4 shrink-0" />
                        <span>تسجيل دفعة نقدية</span>
                    </Button>
                </div>
            </div>

            {/* Personal Treasury Banner for Scoped Assistants */}
            {treasuriesData?.isScopedToOwnOnly && treasuriesData.myTreasury && (
                <div className="bg-gradient-to-l from-indigo-50 via-white to-indigo-50/40 border-2 border-indigo-200 p-4 sm:p-5 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                            <Wallet className="w-6 h-6" />
                        </div>
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-base sm:text-lg font-black text-gray-900">
                                    خزنتي وعهدتي الشخصية — {treasuriesData.myTreasury.name}
                                </h2>
                                <Badge className="bg-indigo-600 text-white text-[11px] font-bold">
                                    خزنة مستقلة
                                </Badge>
                            </div>
                            <p className="text-xs text-gray-600 mt-1">
                                المعروض أدناه هو معاملاتك ومقبوضاتك الشخصية فقط حتى يتم تسليم وتصفية العهدة مع إدارة السنتر.
                            </p>
                        </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3 shrink-0">
                        <div className="bg-white p-2.5 sm:p-3 rounded-xl border border-gray-200 text-center">
                            <span className="text-[10px] font-bold text-gray-500 block">إجمالي ما حصّلته</span>
                            <span className="text-sm sm:text-base font-black text-emerald-700 font-mono">
                                {treasuriesData.myTreasury.totalIncome.toLocaleString()} ج
                            </span>
                        </div>
                        <div className="bg-white p-2.5 sm:p-3 rounded-xl border border-gray-200 text-center">
                            <span className="text-[10px] font-bold text-gray-500 block">المسلّم للسنتر</span>
                            <span className="text-sm sm:text-base font-black text-blue-700 font-mono">
                                {treasuriesData.myTreasury.totalSettled.toLocaleString()} ج
                            </span>
                        </div>
                        <div className="bg-amber-50 p-2.5 sm:p-3 rounded-xl border-2 border-amber-300 text-center">
                            <span className="text-[10px] font-black text-amber-900 block">الرصيد في عهدتي الآن</span>
                            <span className="text-sm sm:text-base font-black text-rose-700 font-mono">
                                {treasuriesData.myTreasury.currentBalance.toLocaleString()} ج
                            </span>
                        </div>
                    </div>
                </div>
            )}

            {/* Overall KPI Quick Bar (Owner / Full Financials Only) */}
            {canViewAllFinancials && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
                    <span className="text-xs font-bold text-gray-400">إجمالي الإيرادات المحصلة</span>
                    <h3 className="text-2xl font-black text-gray-900 mt-2 font-mono">
                        {(summary?.totalRevenue || 0).toLocaleString()} ج.م
                    </h3>
                    <div className="mt-2 text-xs text-emerald-600 font-bold flex items-center gap-1">
                        <TrendingUp className="h-3.5 w-3.5" />
                        <span>تحصيلات السنتر الإجمالية</span>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
                    <span className="text-xs font-bold text-gray-400">إيرادات الباقات</span>
                    <h3 className="text-2xl font-black text-blue-600 mt-2 font-mono">
                        {(summary?.packageRevenue || 0).toLocaleString()} ج.م
                    </h3>
                    <div className="mt-2 text-xs text-gray-500 font-medium">
                        اشتراكات الباقات الشاملة
                    </div>
                </div>

                <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
                    <span className="text-xs font-bold text-gray-400">إيرادات البرايفت</span>
                    <h3 className="text-2xl font-black text-purple-600 mt-2 font-mono">
                        {(summary?.privateRevenue || 0).toLocaleString()} ج.م
                    </h3>
                    <div className="mt-2 text-xs text-gray-500 font-medium">
                        حصص المدرسين الخاصة
                    </div>
                </div>

                <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
                    <span className="text-xs font-bold text-gray-400">المبالغ المتبقية (الديون)</span>
                    <h3 className="text-2xl font-black text-rose-600 mt-2 font-mono">
                        {(summary?.totalDebt || 0).toLocaleString()} ج.م
                    </h3>
                    <div className="mt-2 text-xs text-rose-600 font-bold">
                        مستحقات لم تُسدد بعد
                    </div>
                </div>
            </div>
            )}

            {/* Main Tabs Navigation */}
            <Tabs value={activeTab} onValueChange={(val: any) => setActiveTab(val)} className="space-y-6">
                <div className="relative bg-white p-2 rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                    {/* Left Arrow (الرجوع للتبويبات السابقة يساراً) */}
                    <button
                        type="button"
                        onClick={handleScrollLeft}
                        disabled={!canScrollLeft}
                        className={cn(
                            "absolute left-2 top-2 bottom-2 z-20 w-10 flex items-center justify-center bg-gradient-to-r from-white via-white/95 to-transparent transition-opacity duration-200 rounded-l-xl",
                            canScrollLeft
                                ? "text-gray-700 hover:text-primary cursor-pointer opacity-100 pointer-events-auto"
                                : "opacity-0 pointer-events-none"
                        )}
                        title="الرجوع للتبويبات السابقة يساراً"
                        aria-label="الرجوع للتبويبات السابقة يساراً"
                    >
                        <div className="w-6 h-6 rounded-full bg-white shadow-xs border border-gray-200/80 flex items-center justify-center hover:bg-gray-50">
                            <ChevronLeft className="h-3.5 w-3.5 text-gray-600" />
                        </div>
                    </button>

                    {/* Native Scrollable Div with guaranteed ref & onScroll */}
                    <div
                        ref={tabsContainerRef}
                        onScroll={updateScrollIndicators}
                        className="w-full overflow-x-auto no-scrollbar scroll-smooth flex items-center px-4 sm:px-1.5"
                    >
                        <TabsList className="bg-gray-100/80 p-1.5 rounded-xl h-auto flex w-full justify-start sm:justify-center gap-1.5 flex-nowrap">
                            <TabsTrigger
                                value="daily"
                                className="rounded-lg font-bold text-xs py-2 px-3 sm:px-4 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-sm gap-2 shrink-0 whitespace-nowrap"
                            >
                                <CalendarDays className="h-4 w-4" />
                                الجرد اليومي (تقفيل الخزينة)
                            </TabsTrigger>

                            <TabsTrigger
                                value="treasuries"
                                className="rounded-lg font-bold text-xs py-2 px-3 sm:px-4 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-sm gap-2 shrink-0 whitespace-nowrap"
                            >
                                <Wallet className="h-4 w-4" />
                                {canViewAllFinancials ? 'خزن المساعدين والعُهد' : 'خزنتي وسجل التوريد'}
                            </TabsTrigger>

                            {canViewAllFinancials && (
                                <>
                                    <TabsTrigger
                                        value="monthly"
                                        className="rounded-lg font-bold text-xs py-2 px-3 sm:px-4 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-sm gap-2 shrink-0 whitespace-nowrap"
                                    >
                                        <FileText className="h-4 w-4" />
                                        الجرد الشهري (التقفيل المالي)
                                    </TabsTrigger>

                                    <TabsTrigger
                                        value="transactions"
                                        className="rounded-lg font-bold text-xs py-2 px-3 sm:px-4 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-sm gap-2 shrink-0 whitespace-nowrap"
                                    >
                                        <History className="h-4 w-4" />
                                        سجل كافة المعاملات
                                    </TabsTrigger>

                                    <TabsTrigger
                                        value="teachers"
                                        className="rounded-lg font-bold text-xs py-2 px-3 sm:px-4 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-sm gap-2 shrink-0 whitespace-nowrap"
                                    >
                                        <GraduationCap className="h-4 w-4" />
                                        كشف حساب المدرسين
                                    </TabsTrigger>
                                </>
                            )}
                        </TabsList>
                    </div>

                    {/* Right Arrow (المزيد من التبويبات يميناً) */}
                    <button
                        type="button"
                        onClick={handleScrollRight}
                        disabled={!canScrollRight}
                        className={cn(
                            "absolute right-2 top-2 bottom-2 z-20 w-9 flex items-center justify-center bg-gradient-to-l from-white via-white/95 to-transparent transition-opacity duration-200 rounded-r-xl",
                            canScrollRight
                                ? "text-primary hover:text-primary/80 cursor-pointer opacity-100 pointer-events-auto"
                                : "opacity-0 pointer-events-none"
                        )}
                        title="المزيد من التبويبات يميناً"
                        aria-label="المزيد من التبويبات يميناً"
                    >
                        <div className="w-6 h-6 rounded-full bg-white shadow-xs border border-primary/40 flex items-center justify-center hover:bg-gray-50 text-primary">
                            <ChevronRight className="h-3.5 w-3.5 text-primary" />
                        </div>
                    </button>
                </div>

                {/* ══════════════════════════════════════════════════════════════════
                    TAB 1: الجرد اليومي (Daily Tally & Cash Drawer)
                ══════════════════════════════════════════════════════════════════ */}
                <TabsContent value="daily" className="space-y-6 mt-0">
                    <div className="bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-sm space-y-6">
                        {/* Daily Controls Header */}
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-gray-100">
                            <div>
                                <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
                                    <CalendarDays className="h-5 w-5 text-emerald-600" />
                                    جرد الخزينة اليومي — تقفيل الوردية
                                </h2>
                                <p className="text-xs text-gray-500 mt-1">
                                    متابعة المقبوضات النقدية اللحظية بالخزينة لليوم المحدد وطباعة كشف التقفيل.
                                </p>
                            </div>

                            {/* Date Quick Controls & Print Button */}
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                                <div className="flex items-center justify-between bg-gray-50 p-1 rounded-xl border border-gray-200">
                                    <div className="flex items-center">
                                        <button
                                            type="button"
                                            onClick={() => setDailyDate(todayStr)}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                                dailyDate === todayStr ? 'bg-white shadow-sm text-primary font-black' : 'text-gray-600 hover:text-gray-900'
                                            }`}
                                        >
                                            اليوم
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setDailyDate(getCairoDateString(Date.now() - 86400000));
                                            }}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                                dailyDate !== todayStr ? 'bg-white shadow-sm text-primary font-black' : 'text-gray-600 hover:text-gray-900'
                                            }`}
                                        >
                                            أمس
                                        </button>
                                    </div>
                                    <input
                                        type="date"
                                        value={dailyDate}
                                        onChange={(e) => setDailyDate(e.target.value)}
                                        className="h-8 px-2 bg-transparent text-xs font-mono font-bold text-gray-700 outline-none border-r border-gray-200"
                                    />
                                </div>

                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => refetchDaily()}
                                        className="rounded-xl h-9 text-xs shrink-0"
                                        title="تحديث البيانات"
                                    >
                                        <RefreshCw className="h-3.5 w-3.5" />
                                    </Button>

                                    <Button
                                        onClick={handlePrintDailyTally}
                                        disabled={!dailyTally || dailyTally.transactionCount === 0}
                                        className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold gap-1.5 h-9 flex-1 sm:flex-initial"
                                    >
                                        <Printer className="h-4 w-4" />
                                        طباعة كشف جرد الخزينة اليومي
                                    </Button>
                                </div>
                            </div>
                        </div>

                        {/* Daily KPI Badges */}
                        {loadingDaily ? (
                            <div className="py-12 text-center text-gray-400">
                                <Loader2 className="h-7 w-7 animate-spin mx-auto mb-2 text-primary" />
                                جاري تحميل تقرير جرد الخزينة اليومي...
                            </div>
                        ) : (
                            <>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                                    <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-100">
                                        <span className="text-[11px] font-bold text-emerald-800 block">نقدية الخزينة المحصلة اليوم</span>
                                        <div className="text-xl font-black text-emerald-700 font-mono mt-1">
                                            {(dailyTally?.totalPaid || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-emerald-600 mt-0.5 block">
                                            {dailyTally?.transactionCount || 0} عملية سداد
                                        </span>
                                    </div>

                                    <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-100">
                                        <span className="text-[11px] font-bold text-blue-800 block">إيرادات الباقات اليوم</span>
                                        <div className="text-xl font-black text-blue-700 font-mono mt-1">
                                            {(dailyTally?.packageRevenue || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-blue-600 mt-0.5 block">اشتراكات باقات</span>
                                    </div>

                                    <div className="p-4 rounded-xl bg-purple-50/70 border border-purple-100">
                                        <span className="text-[11px] font-bold text-purple-800 block">إيرادات البرايفت اليوم</span>
                                        <div className="text-xl font-black text-purple-700 font-mono mt-1">
                                            {(dailyTally?.privateRevenue || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-purple-600 mt-0.5 block">حصص مجموعات المدرسين</span>
                                    </div>

                                    <div className="p-4 rounded-xl bg-rose-50/70 border border-rose-100">
                                        <span className="text-[11px] font-bold text-rose-800 block">مستحقات آجلة مسجلة اليوم</span>
                                        <div className="text-xl font-black text-rose-700 font-mono mt-1">
                                            {(dailyTally?.totalDebt || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-rose-600 mt-0.5 block">متبقيات ديون الطلاب</span>
                                    </div>
                                </div>

                                {/* Daily Transactions Table */}
                                <div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                                        <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                                            <span>حركات وسجلات الخزينة اليومية</span>
                                            <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-xs">
                                                {dailyTally?.transactions?.length || 0} حركة
                                            </Badge>
                                        </h3>

                                        {(dailyTally?.transactions?.length || 0) > 0 && (
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => toggleSelectAllTxList(dailyTally?.transactions || [])}
                                                    className="h-8 px-2.5 text-xs font-bold rounded-lg gap-1.5"
                                                >
                                                    <CheckSquare className="h-3.5 w-3.5 text-primary" />
                                                    <span>
                                                        {(dailyTally?.transactions || []).every((t) => selectedTxIds.includes(t._id))
                                                            ? 'إلغاء تحديد الكل'
                                                            : 'تحديد الكل'}
                                                    </span>
                                                </Button>

                                                {selectedTxIds.length > 0 && (
                                                    <Button
                                                        type="button"
                                                        variant="destructive"
                                                        size="sm"
                                                        disabled={batchDeleteTxMutation.isPending}
                                                        onClick={handleBatchDeleteSelected}
                                                        className="h-8 px-3 text-xs font-bold rounded-lg gap-1.5 bg-rose-600 hover:bg-rose-700 text-white"
                                                    >
                                                        {batchDeleteTxMutation.isPending ? (
                                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                        ) : (
                                                            <Trash2 className="h-3.5 w-3.5" />
                                                        )}
                                                        <span>حذف المحدد ({selectedTxIds.length})</span>
                                                    </Button>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {dailyTally?.transactions?.length === 0 ? (
                                        <div className="p-12 text-center text-gray-400 bg-gray-50/50 rounded-xl border border-dashed border-gray-200">
                                            <CalendarDays className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                                            <p className="text-xs font-bold text-gray-600">لا توجد حركات نقدية مسجلة في هذا اليوم حتى الآن</p>
                                            <p className="text-[11px] text-gray-400 mt-1">يمكنك تسجيل دفعة نقدية جديدة من الزر أعلاه</p>
                                        </div>
                                    ) : (
                                        <>
                                            {/* Mobile Cards View */}
                                            <div className="sm:hidden space-y-2.5">
                                                {dailyTally?.transactions?.map((tx, idx) => {
                                                    const isSelected = selectedTxIds.includes(tx._id);
                                                    return (
                                                        <div
                                                            key={tx._id}
                                                            className={cn(
                                                                "bg-white p-3.5 rounded-xl border shadow-xs space-y-2.5 transition-colors",
                                                                isSelected ? "border-primary bg-primary/5" : "border-gray-100"
                                                            )}
                                                        >
                                                            <div className="flex items-center justify-between">
                                                                <div className="flex items-center gap-2">
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={isSelected}
                                                                        onChange={() => toggleSelectTx(tx._id)}
                                                                        className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
                                                                    />
                                                                    <span className="font-mono text-xs font-bold text-gray-400">#{idx + 1}</span>
                                                                    <span className="font-bold text-gray-900 text-sm">{tx.studentName || 'طالب'}</span>
                                                                </div>
                                                                <Badge
                                                                    variant="outline"
                                                                    className={
                                                                        tx.category === 'CENTER_PACKAGE'
                                                                            ? 'bg-blue-50 text-blue-700 border-blue-200 text-[10px]'
                                                                            : tx.category === 'CENTER_PRIVATE'
                                                                            ? 'bg-purple-50 text-purple-700 border-purple-200 text-[10px]'
                                                                            : 'bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]'
                                                                    }
                                                                >
                                                                    {tx.category === 'CENTER_PACKAGE' ? 'باقة سنتر' : tx.category === 'CENTER_PRIVATE' ? 'برايفت' : 'شامل مجمع'}
                                                                </Badge>
                                                            </div>
                                                            <div className="flex items-center justify-between text-xs text-gray-500">
                                                                <span>{tx.description || (tx.centerTeacherId ? `مدرس: ${tx.centerTeacherId.name}` : '—')}</span>
                                                                <span className="font-mono text-[11px] text-gray-400">
                                                                    {formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}
                                                                </span>
                                                            </div>
                                                            <div className="grid grid-cols-3 gap-2 bg-gray-50/80 p-2 rounded-lg text-center text-xs">
                                                                <div>
                                                                    <span className="text-[10px] text-gray-400 block">المطلوب</span>
                                                                    <span className="font-bold text-gray-700 font-mono">{tx.originalAmount} ج</span>
                                                                </div>
                                                                <div>
                                                                    <span className="text-[10px] text-gray-400 block">المدفوع</span>
                                                                    <span className="font-black text-emerald-600 font-mono">{tx.paidAmount} ج</span>
                                                                </div>
                                                                <div>
                                                                    <span className="text-[10px] text-gray-400 block">المتبقي</span>
                                                                    <span className={cn("font-bold font-mono", tx.remainingAmount > 0 ? "text-rose-600" : "text-gray-400")}>
                                                                        {tx.remainingAmount > 0 ? `${tx.remainingAmount} ج` : '0'}
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                                                                <span className="text-[10px] text-gray-400">المسؤول: {tx.createdBy?.name || 'الخزينة'}</span>
                                                                <div className="flex items-center gap-1">
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => printReceipt(centerName, tx)}
                                                                        className="h-7 px-2 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg gap-1"
                                                                    >
                                                                        <Printer className="h-3.5 w-3.5" />
                                                                        <span>إيصال</span>
                                                                    </Button>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => handleOpenEditTx(tx)}
                                                                        className="h-7 px-2 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-lg gap-1"
                                                                    >
                                                                        <Edit2 className="h-3.5 w-3.5" />
                                                                        <span>تعديل</span>
                                                                    </Button>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => handleDeleteSingleTx(tx)}
                                                                        className="h-7 px-2 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-lg"
                                                                    >
                                                                        <Trash2 className="h-3.5 w-3.5" />
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>

                                            {/* Desktop Table View */}
                                            <div className="hidden sm:block overflow-x-auto rounded-xl border border-gray-100">
                                                <table className="w-full text-right text-xs">
                                                    <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100">
                                                        <tr>
                                                            <th className="py-3 px-3 text-center w-9">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={
                                                                        (dailyTally?.transactions?.length || 0) > 0 &&
                                                                        (dailyTally?.transactions || []).every((t) => selectedTxIds.includes(t._id))
                                                                    }
                                                                    onChange={() => toggleSelectAllTxList(dailyTally?.transactions || [])}
                                                                    className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
                                                                    title="تحديد الكل"
                                                                />
                                                            </th>
                                                            <th className="py-3 px-3 text-center">#</th>
                                                            <th className="py-3 px-3">الوقت</th>
                                                            <th className="py-3 px-3">الطالب</th>
                                                            <th className="py-3 px-3">نوع الاشتراك</th>
                                                            <th className="py-3 px-3">البيان / المدرس</th>
                                                            <th className="py-3 px-3 text-center">المطلوب</th>
                                                            <th className="py-3 px-3 text-center">الخصم</th>
                                                            <th className="py-3 px-3 text-center">المدفوع نقداً</th>
                                                            <th className="py-3 px-3 text-center">المتبقي</th>
                                                            <th className="py-3 px-3">المسؤول</th>
                                                            <th className="py-3 px-3 text-center">إجراءات</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-gray-100">
                                                        {dailyTally?.transactions?.map((tx, idx) => {
                                                            const isSelected = selectedTxIds.includes(tx._id);
                                                            return (
                                                                <tr
                                                                    key={tx._id}
                                                                    className={cn(
                                                                        "hover:bg-gray-50/60 transition-colors",
                                                                        isSelected && "bg-primary/5"
                                                                    )}
                                                                >
                                                                    <td className="py-3 px-3 text-center">
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={isSelected}
                                                                            onChange={() => toggleSelectTx(tx._id)}
                                                                            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
                                                                        />
                                                                    </td>
                                                                    <td className="py-3 px-3 text-center font-mono text-gray-400 font-bold">
                                                                        {idx + 1}
                                                                    </td>
                                                                    <td className="py-3 px-3 font-mono text-[11px] text-gray-500">
                                                                        {formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}
                                                                    </td>
                                                                    <td className="py-3 px-3">
                                                                        <div className="font-bold text-gray-900">{tx.studentName || 'طالب'}</div>
                                                                        <div className="text-[10px] text-gray-400 font-mono flex items-center gap-1.5 mt-0.5">
                                                                            {tx.studentCode && <span>كود: {tx.studentCode}</span>}
                                                                            {tx.gradeLevel && <span>• {tx.gradeLevel}</span>}
                                                                        </div>
                                                                    </td>
                                                                    <td className="py-3 px-3">
                                                                        <Badge
                                                                            variant="outline"
                                                                            className={
                                                                                tx.category === 'CENTER_PACKAGE'
                                                                                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                                                                                    : tx.category === 'CENTER_PRIVATE'
                                                                                    ? 'bg-purple-50 text-purple-700 border-purple-200'
                                                                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                            }
                                                                        >
                                                                            {tx.category === 'CENTER_PACKAGE' ? 'باقة سنتر' : tx.category === 'CENTER_PRIVATE' ? 'برايفت' : 'شامل مجمع'}
                                                                        </Badge>
                                                                    </td>
                                                                    <td className="py-3 px-3 text-gray-600 font-medium">
                                                                        {tx.description || (tx.centerTeacherId ? `مدرس: ${tx.centerTeacherId.name}` : '—')}
                                                                    </td>
                                                                    <td className="py-3 px-3 text-center font-mono font-bold text-gray-700">
                                                                        {tx.originalAmount} ج.م
                                                                    </td>
                                                                    <td className="py-3 px-3 text-center font-mono font-bold text-emerald-600">
                                                                        {tx.discountAmount > 0 ? `-${tx.discountAmount} ج.م` : '—'}
                                                                    </td>
                                                                    <td className="py-3 px-3 text-center font-mono font-black text-emerald-700 bg-emerald-50/40">
                                                                        {tx.paidAmount} ج.م
                                                                    </td>
                                                                    <td className="py-3 px-3 text-center font-mono font-bold">
                                                                        {tx.remainingAmount > 0 ? (
                                                                            <span className="text-rose-600">{tx.remainingAmount} ج.م</span>
                                                                        ) : (
                                                                            <span className="text-gray-400">0</span>
                                                                        )}
                                                                    </td>
                                                                    <td className="py-3 px-3 text-gray-500 text-[11px]">
                                                                        {tx.createdBy?.name || 'السيستم'}
                                                                    </td>
                                                                    <td className="py-3 px-3 text-center">
                                                                        <div className="flex items-center justify-center gap-1">
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                onClick={() => printReceipt(centerName, tx)}
                                                                                className="h-7 px-2 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg gap-1"
                                                                                title="طباعة إيصال السداد"
                                                                            >
                                                                                <Printer className="h-3.5 w-3.5" />
                                                                                <span>إيصال</span>
                                                                            </Button>
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                onClick={() => handleOpenEditTx(tx)}
                                                                                className="h-7 px-2 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-lg gap-1"
                                                                                title="تعديل المعاملة"
                                                                            >
                                                                                <Edit2 className="h-3.5 w-3.5" />
                                                                                <span>تعديل</span>
                                                                            </Button>
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                onClick={() => handleDeleteSingleTx(tx)}
                                                                                className="h-7 px-2 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-lg"
                                                                                title="حذف المعاملة"
                                                                            >
                                                                                <Trash2 className="h-3.5 w-3.5" />
                                                                            </Button>
                                                                        </div>
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </TabsContent>

                {/* ══════════════════════════════════════════════════════════════════
                    TAB 2: الجرد الشهري (Monthly Tally & Audit)
                ══════════════════════════════════════════════════════════════════ */}
                <TabsContent value="monthly" className="space-y-6 mt-0">
                    <div className="bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-sm space-y-6">
                        {/* Monthly Controls Header */}
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-gray-100">
                            <div>
                                <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
                                    <FileText className="h-5 w-5 text-blue-600" />
                                    الجرد والتقفيل المالي الشهري للسنتر
                                </h2>
                                <p className="text-xs text-gray-500 mt-1">
                                    تجميع إيرادات الشهر، كشف حركة التحصيل اليومية، وتفصيل المقبوضات الشهرية.
                                </p>
                            </div>

                            {/* Month & Year Selectors + Print */}
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                                <div className="flex items-center gap-2 bg-gray-50 p-1 rounded-xl border border-gray-200 justify-between">
                                    <select
                                        value={selectedMonth}
                                        onChange={(e) => setSelectedMonth(Number(e.target.value))}
                                        className="h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-bold text-gray-800 flex-1 sm:flex-initial"
                                    >
                                        {MONTHS_AR.map((m, idx) => (
                                            <option key={idx + 1} value={idx + 1}>
                                                شهر {m} ({idx + 1})
                                            </option>
                                        ))}
                                    </select>

                                    <select
                                        value={selectedYear}
                                        onChange={(e) => setSelectedYear(Number(e.target.value))}
                                        className="h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-bold text-gray-800 flex-1 sm:flex-initial"
                                    >
                                        {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                                            <option key={y} value={y}>
                                                {y}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => refetchMonthly()}
                                        className="rounded-xl h-9 text-xs shrink-0"
                                    >
                                        <RefreshCw className="h-3.5 w-3.5" />
                                    </Button>

                                    <Button
                                        onClick={handlePrintMonthlyTally}
                                        disabled={!monthlyTally || monthlyTally.transactionCount === 0}
                                        className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold gap-1.5 h-9 flex-1 sm:flex-initial"
                                    >
                                        <Printer className="h-4 w-4" />
                                        طباعة تقرير الجرد الشهري المعتمد
                                    </Button>
                                </div>
                            </div>
                        </div>

                        {loadingMonthly ? (
                            <div className="py-12 text-center text-gray-400">
                                <Loader2 className="h-7 w-7 animate-spin mx-auto mb-2 text-primary" />
                                جاري استخراج تقرير الجرد الشهري...
                            </div>
                        ) : (
                            <>
                                {/* Monthly Summary Cards */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                                    <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-100">
                                        <span className="text-[11px] font-bold text-blue-800 block">إجمالي محصل الشهر</span>
                                        <div className="text-xl font-black text-blue-700 font-mono mt-1">
                                            {(monthlyTally?.totalPaid || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-blue-600 mt-0.5 block">
                                            {monthlyTally?.transactionCount || 0} معاملة في {MONTHS_AR[selectedMonth - 1]}
                                        </span>
                                    </div>

                                    <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-100">
                                        <span className="text-[11px] font-bold text-emerald-800 block">إجمالي باقات الشهر</span>
                                        <div className="text-xl font-black text-emerald-700 font-mono mt-1">
                                            {(monthlyTally?.packageRevenue || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-emerald-600 mt-0.5 block">إيرادات باقات السنتر</span>
                                    </div>

                                    <div className="p-4 rounded-xl bg-purple-50/70 border border-purple-100">
                                        <span className="text-[11px] font-bold text-purple-800 block">إجمالي برايفت الشهر</span>
                                        <div className="text-xl font-black text-purple-700 font-mono mt-1">
                                            {(monthlyTally?.privateRevenue || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-purple-600 mt-0.5 block">حصص المدرسين البرايفت</span>
                                    </div>

                                    <div className="p-4 rounded-xl bg-rose-50/70 border border-rose-100">
                                        <span className="text-[11px] font-bold text-rose-800 block">مستحقات آجلة لشهر {selectedMonth}</span>
                                        <div className="text-xl font-black text-rose-700 font-mono mt-1">
                                            {(monthlyTally?.totalDebt || 0).toLocaleString()} ج.م
                                        </div>
                                        <span className="text-[10px] text-rose-600 mt-0.5 block">ديون غير مسددة</span>
                                    </div>
                                </div>

                                {/* Daily Breakdown of the Month */}
                                <div className="space-y-3">
                                    <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                                        <BarChart3 className="h-4 w-4 text-blue-600" />
                                        <span>حركة التحصيل اليومية خلال شهر {MONTHS_AR[selectedMonth - 1]} {selectedYear}</span>
                                    </h3>

                                    {monthlyTally?.dailyBreakdown?.length === 0 ? (
                                        <div className="p-8 text-center text-gray-400 bg-gray-50/50 rounded-xl border border-dashed border-gray-200 text-xs">
                                            لا توجد معاملات مسجلة في هذا الشهر
                                        </div>
                                    ) : (
                                        <>
                                            {/* Mobile Cards for Daily Breakdown */}
                                            <div className="sm:hidden space-y-2.5">
                                                {monthlyTally?.dailyBreakdown?.map((d) => (
                                                    <div key={d.day} className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-xs space-y-2">
                                                        <div className="flex items-center justify-between">
                                                            <span className="font-bold text-gray-900 text-sm">يوم {d.day} {MONTHS_AR[selectedMonth - 1]}</span>
                                                            <Badge variant="outline" className="text-[11px] bg-blue-50 text-blue-700 border-blue-200 font-mono">
                                                                {d.count} عملية
                                                            </Badge>
                                                        </div>
                                                        <div className="grid grid-cols-2 gap-2 text-xs bg-gray-50/70 p-2 rounded-lg">
                                                            <div>
                                                                <span className="text-[10px] text-gray-400 block">إيراد باقات:</span>
                                                                <span className="font-bold font-mono text-blue-600">{d.packageRevenue.toLocaleString()} ج.م</span>
                                                            </div>
                                                            <div>
                                                                <span className="text-[10px] text-gray-400 block">إيراد برايفت:</span>
                                                                <span className="font-bold font-mono text-purple-600">{d.privateRevenue.toLocaleString()} ج.م</span>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center justify-between pt-1 border-t border-gray-100/80 text-xs">
                                                            <div>
                                                                <span className="text-[10px] text-gray-400 block">المحصل لليوم</span>
                                                                <span className="font-black font-mono text-emerald-700 text-sm">{d.totalPaid.toLocaleString()} ج.م</span>
                                                            </div>
                                                            <div className="text-left">
                                                                <span className="text-[10px] text-gray-400 block">المتبقيات (ديون)</span>
                                                                <span className={cn("font-bold font-mono text-xs", d.totalDebt > 0 ? "text-rose-600" : "text-gray-400")}>
                                                                    {d.totalDebt.toLocaleString()} ج.م
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>

                                            {/* Desktop Table */}
                                            <div className="hidden sm:block overflow-x-auto rounded-xl border border-gray-100">
                                                <table className="w-full text-right text-xs">
                                                    <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100">
                                                        <tr>
                                                            <th className="py-2.5 px-3">اليوم</th>
                                                            <th className="py-2.5 px-3 text-center">عدد العمليات</th>
                                                            <th className="py-2.5 px-3 text-center">إيراد الباقات</th>
                                                            <th className="py-2.5 px-3 text-center">إيراد البرايفت</th>
                                                            <th className="py-2.5 px-3 text-center">إيراد المجمع</th>
                                                            <th className="py-2.5 px-3 text-center">المحصل لليوم</th>
                                                            <th className="py-2.5 px-3 text-center">المتبقيات (الديون)</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-gray-100">
                                                        {monthlyTally?.dailyBreakdown?.map((d) => (
                                                            <tr key={d.day} className="hover:bg-gray-50/60">
                                                                <td className="py-2.5 px-3 font-bold text-gray-900">
                                                                    يوم {d.day} {MONTHS_AR[selectedMonth - 1]}
                                                                </td>
                                                                <td className="py-2.5 px-3 text-center font-mono font-bold text-gray-700">
                                                                    {d.count}
                                                                </td>
                                                                <td className="py-2.5 px-3 text-center font-mono text-blue-600 font-bold">
                                                                    {d.packageRevenue.toLocaleString()} ج.م
                                                                </td>
                                                                <td className="py-2.5 px-3 text-center font-mono text-purple-600 font-bold">
                                                                    {d.privateRevenue.toLocaleString()} ج.م
                                                                </td>
                                                                <td className="py-2.5 px-3 text-center font-mono text-amber-600 font-bold">
                                                                    {(d.combinedRevenue || 0).toLocaleString()} ج.م
                                                                </td>
                                                                <td className="py-2.5 px-3 text-center font-mono font-black text-emerald-700 bg-emerald-50/30">
                                                                    {d.totalPaid.toLocaleString()} ج.م
                                                                </td>
                                                                <td className="py-2.5 px-3 text-center font-mono text-rose-600 font-bold">
                                                                    {d.totalDebt.toLocaleString()} ج.م
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </TabsContent>

                {/* ══════════════════════════════════════════════════════════════════
                    TAB 3: سجل كافة المعاملات (Full Transactions Ledger)
                ══════════════════════════════════════════════════════════════════ */}
                <TabsContent value="transactions" className="space-y-6 mt-0">
                    <div className="bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-sm space-y-5">
                        {/* Filters Bar */}
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-gray-100">
                            <div>
                                <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
                                    <History className="h-5 w-5 text-primary" />
                                    سجل المعاملات والمدفوعات الشامل
                                </h2>
                                <p className="text-xs text-gray-500 mt-0.5">
                                    البحث والفلترة في كل مدفوعات السنتر مع إمكانية إعادة طباعة أي إيصال.
                                </p>
                            </div>

                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
                                <div className="relative w-full sm:w-56">
                                    <Search className="h-4 w-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                                    <Input
                                        value={txSearch}
                                        onChange={(e) => {
                                            setTxSearch(e.target.value);
                                            setTxPage(1);
                                        }}
                                        placeholder="بحث باسم الطالب أو البيان..."
                                        className="h-9 pr-9 text-xs rounded-xl w-full"
                                    />
                                </div>

                                <div className="flex items-center gap-2 w-full sm:w-auto">
                                    <select
                                        value={txCategory}
                                        onChange={(e) => {
                                            setTxCategory(e.target.value);
                                            setTxPage(1);
                                        }}
                                        className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 flex-1 sm:flex-initial"
                                    >
                                        <option value="">كل أنواع المعاملات</option>
                                        <option value="CENTER_PACKAGE">اشتراكات باقة</option>
                                        <option value="CENTER_PRIVATE">اشتراكات برايفت</option>
                                        <option value="CENTER_COMBINED">اشتراكات مجمعة</option>
                                    </select>

                                    <select
                                        value={txTeacherId}
                                        onChange={(e) => {
                                            setTxTeacherId(e.target.value);
                                            setTxPage(1);
                                        }}
                                        className="h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 flex-1 sm:flex-initial"
                                    >
                                        <option value="">كل المدرسين</option>
                                        {teachers.map((t) => (
                                            <option key={t._id} value={t._id}>
                                                {t.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>
                        </div>

                        {/* Transactions Table */}
                        {loadingTx ? (
                            <div className="py-12 text-center text-gray-400">
                                <Loader2 className="h-7 w-7 animate-spin mx-auto mb-2 text-primary" />
                                جاري تحميل سجل المعاملات...
                            </div>
                        ) : txData?.transactions?.length === 0 ? (
                            <div className="p-12 text-center text-gray-400 bg-gray-50/50 rounded-xl border border-dashed border-gray-200 text-xs">
                                لا توجد معاملات مطابقة للبحث المحدد
                            </div>
                        ) : (
                                <div className="space-y-4">
                                    {/* Bulk Selection Toolbar */}
                                    <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50/80 p-2.5 rounded-xl border border-gray-100">
                                        <div className="flex items-center gap-2">
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => toggleSelectAllTxList(txData?.transactions || [])}
                                                className="h-8 px-2.5 text-xs font-bold rounded-lg gap-1.5 bg-white"
                                            >
                                                <CheckSquare className="h-3.5 w-3.5 text-primary" />
                                                <span>
                                                    {(txData?.transactions || []).every((t: any) => selectedTxIds.includes(t._id))
                                                        ? 'إلغاء تحديد الكل'
                                                        : 'تحديد الكل في الصفحة'}
                                                </span>
                                            </Button>

                                            {selectedTxIds.length > 0 && (
                                                <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20 text-xs font-bold">
                                                    تم تحديد {selectedTxIds.length} معاملة
                                                </Badge>
                                            )}
                                        </div>

                                        {selectedTxIds.length > 0 && (
                                            <div className="flex items-center gap-2">
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => setSelectedTxIds([])}
                                                    className="h-8 px-2.5 text-xs text-gray-500"
                                                >
                                                    إلغاء التحديد
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="destructive"
                                                    size="sm"
                                                    disabled={batchDeleteTxMutation.isPending}
                                                    onClick={handleBatchDeleteSelected}
                                                    className="h-8 px-3 text-xs font-bold rounded-lg gap-1.5 bg-rose-600 hover:bg-rose-700 text-white"
                                                >
                                                    {batchDeleteTxMutation.isPending ? (
                                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    ) : (
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    )}
                                                    <span>حذف المحدد ({selectedTxIds.length})</span>
                                                </Button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Mobile Cards for Transactions */}
                                    <div className="sm:hidden space-y-2.5">
                                        {txData?.transactions?.map((tx: any) => {
                                            const isSelected = selectedTxIds.includes(tx._id);
                                            const isOffline = Boolean(tx.offlinePending || tx.isOfflineCreated);
                                            return (
                                                <div
                                                    key={tx._id}
                                                    className={cn(
                                                        "bg-white p-3.5 rounded-xl border shadow-xs space-y-2 transition-colors",
                                                        isSelected ? "border-primary bg-primary/5" : "border-gray-100"
                                                    )}
                                                >
                                                    <div className="flex items-center justify-between">
                                                        <div className="flex items-start gap-2.5">
                                                            {!isOffline && (
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isSelected}
                                                                    onChange={() => toggleSelectTx(tx._id)}
                                                                    className="h-4 w-4 mt-1 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
                                                                />
                                                            )}
                                                            <div>
                                                                <div className="flex items-center gap-2">
                                                                    <div className="font-bold text-gray-900 text-sm">{tx.studentName || 'طالب'}</div>
                                                                    {isOffline && (
                                                                        <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-300 text-[9px] font-bold">
                                                                            معلق للرفع
                                                                        </Badge>
                                                                    )}
                                                                </div>
                                                                <div className="text-[10px] text-gray-400 font-mono">
                                                                    {formatArabicDate(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)} • {formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <Badge
                                                            variant="outline"
                                                            className={
                                                                tx.category === 'CENTER_PACKAGE'
                                                                    ? 'bg-blue-50 text-blue-700 border-blue-200 text-[10px]'
                                                                    : tx.category === 'CENTER_PRIVATE'
                                                                    ? 'bg-purple-50 text-purple-700 border-purple-200 text-[10px]'
                                                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]'
                                                            }
                                                        >
                                                            {tx.category === 'CENTER_PACKAGE' ? 'باقة سنتر' : tx.category === 'CENTER_PRIVATE' ? 'برايفت' : 'شامل مجمع'}
                                                        </Badge>
                                                    </div>
                                                    {tx.description && (
                                                        <p className="text-xs text-gray-500 bg-gray-50/70 p-1.5 rounded-lg">{tx.description}</p>
                                                    )}
                                                    <div className="grid grid-cols-3 gap-2 bg-gray-50/80 p-2 rounded-lg text-center text-xs">
                                                        <div>
                                                            <span className="text-[10px] text-gray-400 block">المطلوب</span>
                                                            <span className="font-bold text-gray-700 font-mono">{tx.originalAmount} ج</span>
                                                        </div>
                                                        <div>
                                                            <span className="text-[10px] text-gray-400 block">المدفوع</span>
                                                            <span className="font-black text-emerald-600 font-mono">{tx.paidAmount} ج</span>
                                                        </div>
                                                        <div>
                                                            <span className="text-[10px] text-gray-400 block">المتبقي</span>
                                                            <span className={cn("font-bold font-mono", tx.remainingAmount > 0 ? "text-rose-600" : "text-gray-400")}>
                                                                {tx.remainingAmount > 0 ? `${tx.remainingAmount} ج` : '0'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                                                        <span className="text-[10px] text-gray-400">المسؤول: {tx.createdBy?.name || 'السيستم'}</span>
                                                        <div className="flex items-center gap-1">
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                onClick={() => printReceipt(centerName, tx)}
                                                                className="h-7 px-2 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg gap-1"
                                                            >
                                                                <Printer className="h-3.5 w-3.5" />
                                                                <span>طباعة</span>
                                                            </Button>
                                                            {!isOffline && (
                                                                <>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => handleOpenEditTx(tx)}
                                                                        className="h-7 px-2 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-lg gap-1"
                                                                    >
                                                                        <Edit2 className="h-3.5 w-3.5" />
                                                                        <span>تعديل</span>
                                                                    </Button>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => handleDeleteSingleTx(tx)}
                                                                        className="h-7 px-2 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-lg"
                                                                    >
                                                                        <Trash2 className="h-3.5 w-3.5" />
                                                                    </Button>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    {/* Desktop Table */}
                                    <div className="hidden sm:block overflow-x-auto rounded-xl border border-gray-100">
                                        <table className="w-full text-right text-xs">
                                            <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100">
                                                <tr>
                                                    <th className="py-3 px-3 text-center w-9">
                                                        <input
                                                            type="checkbox"
                                                            checked={
                                                                (txData?.transactions?.length || 0) > 0 &&
                                                                (txData?.transactions || []).every((t: any) => selectedTxIds.includes(t._id))
                                                            }
                                                            onChange={() => toggleSelectAllTxList(txData?.transactions || [])}
                                                            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
                                                            title="تحديد الكل"
                                                        />
                                                    </th>
                                                    <th className="py-3 px-3">التاريخ والوقت</th>
                                                    <th className="py-3 px-3">الطالب</th>
                                                    <th className="py-3 px-3">النوع</th>
                                                    <th className="py-3 px-3">البيان</th>
                                                    <th className="py-3 px-3 text-center">المطلوب</th>
                                                    <th className="py-3 px-3 text-center">الخصم</th>
                                                    <th className="py-3 px-3 text-center">المدفوع</th>
                                                    <th className="py-3 px-3 text-center">المتبقي</th>
                                                    <th className="py-3 px-3">المسؤول</th>
                                                    <th className="py-3 px-3 text-center">إجراءات</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {txData?.transactions?.map((tx: any) => {
                                                    const isSelected = selectedTxIds.includes(tx._id);
                                                    const isOffline = Boolean(tx.offlinePending || tx.isOfflineCreated);
                                                    return (
                                                        <tr
                                                            key={tx._id}
                                                            className={cn(
                                                                "hover:bg-gray-50/60 transition-colors",
                                                                isSelected && "bg-primary/5"
                                                            )}
                                                        >
                                                            <td className="py-3 px-3 text-center">
                                                                {!isOffline && (
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={isSelected}
                                                                        onChange={() => toggleSelectTx(tx._id)}
                                                                        className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer"
                                                                    />
                                                                )}
                                                            </td>
                                                            <td className="py-3 px-3 font-mono text-[11px] text-gray-500">
                                                                <div>{formatArabicDate(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</div>
                                                                <div className="text-[10px] text-gray-400">{formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</div>
                                                            </td>
                                                            <td className="py-3 px-3">
                                                                <div className="flex items-center gap-2">
                                                                    <span className="font-bold text-gray-900">{tx.studentName || 'طالب'}</span>
                                                                    {isOffline && (
                                                                        <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-300 text-[10px] font-bold">
                                                                            معلق للرفع
                                                                        </Badge>
                                                                    )}
                                                                </div>
                                                                <div className="text-[10px] text-gray-400 font-mono mt-0.5">
                                                                    {tx.studentCode && <span>كود: {tx.studentCode}</span>}
                                                                    {tx.gradeLevel && <span> • {tx.gradeLevel}</span>}
                                                                </div>
                                                            </td>
                                                            <td className="py-3 px-3">
                                                                <Badge
                                                                    variant="outline"
                                                                    className={
                                                                        tx.category === 'CENTER_PACKAGE'
                                                                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                                                                            : tx.category === 'CENTER_PRIVATE'
                                                                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                                                                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                    }
                                                                >
                                                                    {tx.category === 'CENTER_PACKAGE' ? 'باقة سنتر' : tx.category === 'CENTER_PRIVATE' ? 'برايفت' : 'شامل مجمع'}
                                                                </Badge>
                                                            </td>
                                                            <td className="py-3 px-3 text-gray-600 font-medium max-w-xs truncate">
                                                                {tx.description || (tx.centerTeacherId ? `مدرس: ${tx.centerTeacherId.name}` : '—')}
                                                            </td>
                                                            <td className="py-3 px-3 text-center font-mono font-bold text-gray-700">
                                                                {tx.originalAmount} ج.م
                                                            </td>
                                                            <td className="py-3 px-3 text-center font-mono font-bold text-emerald-600">
                                                                {tx.discountAmount > 0 ? `-${tx.discountAmount} ج.م` : '—'}
                                                            </td>
                                                            <td className="py-3 px-3 text-center font-mono font-black text-emerald-700 bg-emerald-50/40">
                                                                {tx.paidAmount} ج.م
                                                            </td>
                                                            <td className="py-3 px-3 text-center font-mono font-bold">
                                                                {tx.remainingAmount > 0 ? (
                                                                    <span className="text-rose-600">{tx.remainingAmount} ج.م</span>
                                                                ) : (
                                                                    <span className="text-gray-400">0</span>
                                                                )}
                                                            </td>
                                                            <td className="py-3 px-3 text-gray-500 text-[11px]">
                                                                {tx.createdBy?.name || 'السيستم'}
                                                            </td>
                                                            <td className="py-3 px-3 text-center">
                                                                <div className="flex items-center justify-center gap-1">
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => printReceipt(centerName, tx)}
                                                                        className="h-7 px-2 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg gap-1"
                                                                    >
                                                                        <Printer className="h-3.5 w-3.5" />
                                                                        <span>طباعة</span>
                                                                    </Button>
                                                                    {!isOffline && (
                                                                        <>
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                onClick={() => handleOpenEditTx(tx)}
                                                                                className="h-7 px-2 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-lg gap-1"
                                                                            >
                                                                                <Edit2 className="h-3.5 w-3.5" />
                                                                                <span>تعديل</span>
                                                                            </Button>
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                onClick={() => handleDeleteSingleTx(tx)}
                                                                                className="h-7 px-2 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-lg"
                                                                            >
                                                                                <Trash2 className="h-3.5 w-3.5" />
                                                                            </Button>
                                                                        </>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>

                                {/* Pagination */}
                                {Boolean(txData && txData.totalPages > 1) && (
                                    <div className="flex items-center justify-between pt-2">
                                        <span className="text-xs text-gray-500">
                                            صفحة {txPage} من {txData?.totalPages || 1} (إجمالي {txData?.total || 0} معاملة)
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={txPage <= 1}
                                                onClick={() => setTxPage(p => Math.max(1, p - 1))}
                                                className="h-8 px-2.5 text-xs rounded-lg"
                                            >
                                                السابق
                                            </Button>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={txPage >= (txData?.totalPages || 1)}
                                                onClick={() => setTxPage(p => p + 1)}
                                                className="h-8 px-2.5 text-xs rounded-lg"
                                            >
                                                التالي
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </TabsContent>

                {/* ══════════════════════════════════════════════════════════════════
                    TAB 4: كشف حساب المدرسين (Teacher Accounts)
                ══════════════════════════════════════════════════════════════════ */}
                <TabsContent value="teachers" className="space-y-6 mt-0">
                    <div className="bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-sm space-y-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-100">
                            <div>
                                <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                                    <GraduationCap className="h-5 w-5 text-primary" />
                                    كشف حساب المدرسين داخل السنتر
                                </h3>
                                <p className="text-xs text-gray-500 mt-0.5">
                                    اختر مدرساً لعرض إجمالي ما تم تحصيله لمجموعاته الخاصة وسجل المعاملات
                                </p>
                            </div>

                            <div className="w-full sm:w-64">
                                <select
                                    value={selectedTeacherId}
                                    onChange={(e) => setSelectedTeacherId(e.target.value)}
                                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-800"
                                >
                                    <option value="ALL">اختر مدرساً لعرض كشف حسابه</option>
                                    {teachers.map((t) => (
                                        <option key={t._id} value={t._id}>
                                            {t.name} ({t.subject})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {selectedTeacherId === 'ALL' ? (
                            <div className="py-12 text-center text-gray-400">
                                <GraduationCap className="h-10 w-10 text-gray-300 mx-auto mb-2" />
                                <p className="text-sm font-bold text-gray-600">اختر مدرساً من القائمة أعلاه لعرض كشف حسابه المالي</p>
                            </div>
                        ) : loadingTeacherReport ? (
                            <div className="flex items-center justify-center py-12">
                                <Loader2 className="h-8 w-8 text-primary animate-spin" />
                            </div>
                        ) : (
                            <div>
                                {/* Teacher Summary bar */}
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-gray-50 p-4 rounded-xl mb-4 text-center">
                                    <div>
                                        <span className="text-xs text-gray-400 font-bold block">إجمالي المحصل للمدرس</span>
                                        <span className="text-xl font-black text-emerald-600 font-mono">
                                            {(teacherReport?.totalPaid || 0).toLocaleString()} ج.م
                                        </span>
                                    </div>
                                    <div>
                                        <span className="text-xs text-gray-400 font-bold block">المتبقي على طلابه</span>
                                        <span className="text-xl font-black text-rose-600 font-mono">
                                            {(teacherReport?.totalRemaining || 0).toLocaleString()} ج.م
                                        </span>
                                    </div>
                                    <div>
                                        <span className="text-xs text-gray-400 font-bold block">عدد المعاملات</span>
                                        <span className="text-xl font-black text-gray-800 font-mono">
                                            {teacherReport?.transactionCount || 0}
                                        </span>
                                    </div>
                                </div>

                                {/* Transactions Table */}
                                {teacherReport?.transactions?.length === 0 ? (
                                    <p className="text-center text-xs text-gray-400 py-6">لا توجد معاملات مسجلة لهذا المدرس حتى الآن</p>
                                ) : (
                                    <>
                                        {/* Mobile Cards for Teacher Transactions */}
                                        <div className="sm:hidden space-y-2.5">
                                            {teacherReport?.transactions?.map((tx: any) => (
                                                <div key={tx._id} className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-xs space-y-2">
                                                    <div className="flex items-center justify-between">
                                                        <span className="font-bold text-gray-900 text-sm">{tx.studentName || 'طالب'}</span>
                                                        <span className="text-[11px] text-gray-400 font-mono">{formatArabicDate(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)} • {formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</span>
                                                    </div>
                                                    <div className="grid grid-cols-3 gap-2 bg-gray-50/80 p-2 rounded-lg text-center text-xs">
                                                        <div>
                                                            <span className="text-[10px] text-gray-400 block">الأصلي</span>
                                                            <span className="font-bold text-gray-700 font-mono">{tx.originalAmount} ج</span>
                                                        </div>
                                                        <div>
                                                            <span className="text-[10px] text-gray-400 block">المدفوع</span>
                                                            <span className="font-black text-emerald-600 font-mono">{tx.paidAmount} ج</span>
                                                        </div>
                                                        <div>
                                                            <span className="text-[10px] text-gray-400 block">المتبقي</span>
                                                            <span className={cn("font-bold font-mono", tx.remainingAmount > 0 ? "text-rose-600" : "text-gray-400")}>
                                                                {tx.remainingAmount > 0 ? `${tx.remainingAmount} ج` : '0'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="flex justify-end pt-1">
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={() => printReceipt(centerName, tx)}
                                                            className="h-7 px-2.5 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg gap-1"
                                                        >
                                                            <Printer className="h-3.5 w-3.5" />
                                                            <span>إيصال</span>
                                                        </Button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>

                                        {/* Desktop Table */}
                                        <div className="hidden sm:block overflow-x-auto rounded-xl border border-gray-100">
                                            <table className="w-full text-right text-xs">
                                                <thead className="bg-gray-50/80 border-b border-gray-100 text-gray-400 font-bold">
                                                    <tr>
                                                        <th className="py-3 px-4">الطالب</th>
                                                        <th className="py-3 px-4">المبلغ الأصلي</th>
                                                        <th className="py-3 px-4">المدفوع</th>
                                                        <th className="py-3 px-4">المتبقي</th>
                                                        <th className="py-3 px-4">التاريخ</th>
                                                        <th className="py-3 px-4 text-center">إيصال</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-gray-100">
                                                    {teacherReport?.transactions?.map((tx: any) => (
                                                        <tr key={tx._id} className="hover:bg-gray-50/50">
                                                            <td className="py-3 px-4 font-bold text-gray-900">
                                                                {tx.studentName || 'طالب'}
                                                            </td>
                                                            <td className="py-3 px-4 font-bold text-gray-600 font-mono">
                                                                {tx.originalAmount} ج.م
                                                            </td>
                                                            <td className="py-3 px-4 font-bold text-emerald-600 font-mono">
                                                                {tx.paidAmount} ج.م
                                                            </td>
                                                            <td className="py-3 px-4 font-bold text-rose-600 font-mono">
                                                                {tx.remainingAmount} ج.م
                                                            </td>
                                                            <td className="py-3 px-4 text-gray-400 font-medium">
                                                                <div>{formatArabicDate(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</div>
                                                                <div className="text-[10px] text-gray-400 font-mono">{formatArabicTime(getTransactionDisplayDate(tx) || tx.date || tx.createdAt)}</div>
                                                            </td>
                                                            <td className="py-3 px-4 text-center">
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    onClick={() => printReceipt(centerName, tx)}
                                                                    className="h-7 px-2 text-xs font-bold text-primary hover:bg-primary/10 rounded-lg gap-1"
                                                                >
                                                                    <Printer className="h-3.5 w-3.5" />
                                                                    <span>إيصال</span>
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
                        )}
                    </div>
                </TabsContent>

                {/* ══════════════════════════════════════════════════════════════════
                    TAB 5: خزن المساعدين والعُهد (Assistant Treasuries & Settlements)
                ══════════════════════════════════════════════════════════════════ */}
                <TabsContent value="treasuries" className="space-y-6 mt-0">
                    <div className="bg-white rounded-2xl border border-gray-100 p-5 sm:p-6 shadow-sm space-y-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-100">
                            <div>
                                <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
                                    <Wallet className="h-5 w-5 text-primary" />
                                    {treasuriesData?.isScopedToOwnOnly
                                        ? 'خزنتي الشخصية وسجل تسليم العهدة'
                                        : 'خزن المساعدين والمحاسبة على العُهد'}
                                </h2>
                                <p className="text-xs text-gray-500 mt-1">
                                    {treasuriesData?.isScopedToOwnOnly
                                        ? 'متابعة إجمالي ما حصّلته وما صرفته والرصيد المتبقي في عهدتك وسجل توريداتك السابقة.'
                                        : 'لكل مساعد خزنة مستقلة — راجع ما حصّله وما صرفه كل مساعد واستلم منه العهدة بتوثيق كامل.'}
                                </p>
                            </div>
                        </div>

                        {loadingTreasuries ? (
                            <div className="py-14 text-center text-gray-400">
                                <Loader2 className="h-7 w-7 animate-spin mx-auto mb-2 text-primary" />
                                جاري تحميل خزن المساعدين...
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {(treasuriesData?.treasuries || []).map((t) => (
                                    <div
                                        key={t.userId}
                                        className={`rounded-2xl border-2 p-5 flex flex-col justify-between gap-4 transition-all ${
                                            t.isOwner
                                                ? 'bg-primary/5 border-primary/25'
                                                : t.currentBalance > 0
                                                ? 'bg-amber-50/40 border-amber-300'
                                                : 'bg-white border-gray-100'
                                        }`}
                                    >
                                        <div className="space-y-3">
                                            <div className="flex items-start justify-between gap-2">
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <h3 className="text-base font-black text-gray-900">{t.name}</h3>
                                                        <Badge
                                                            variant="outline"
                                                            className={
                                                                t.isOwner
                                                                    ? 'bg-primary text-white border-primary text-[10px]'
                                                                    : 'bg-white text-gray-700 text-[10px]'
                                                            }
                                                        >
                                                            {t.isOwner ? 'صاحب السنتر' : 'خزنة مساعد'}
                                                        </Badge>
                                                    </div>
                                                    {t.phone && (
                                                        <p className="text-xs text-gray-400 font-mono mt-0.5">{t.phone}</p>
                                                    )}
                                                </div>

                                                <Badge
                                                    variant="outline"
                                                    className="bg-white text-gray-600 border-gray-200 text-[10px] font-bold"
                                                >
                                                    {t.transactionCount} حركة
                                                </Badge>
                                            </div>

                                            {/* Current Drawer Balance Box */}
                                            <div
                                                className={`p-3.5 rounded-xl border ${
                                                    t.isOwner
                                                        ? 'bg-white border-primary/20'
                                                        : t.currentBalance > 0
                                                        ? 'bg-amber-100/80 border-amber-300'
                                                        : 'bg-emerald-50 border-emerald-200'
                                                }`}
                                            >
                                                <span className="text-[11px] font-bold text-gray-600 block">
                                                    {t.isOwner
                                                        ? 'صافي التحصيل المباشر لصاحب السنتر'
                                                        : 'الرصيد الحالي في عهدة المساعد (غير مسلّم)'}
                                                </span>
                                                <div className="text-2xl font-black text-gray-900 font-mono mt-1">
                                                    {t.currentBalance.toLocaleString()} ج.م
                                                </div>
                                            </div>

                                            {/* Breakdown Numbers */}
                                            <div className="grid grid-cols-3 gap-2 text-center text-xs bg-white p-2.5 rounded-xl border border-gray-100">
                                                <div>
                                                    <span className="text-[10px] text-gray-400 block">إجمالي المحصّل</span>
                                                    <span className="font-black text-emerald-700 font-mono">
                                                        {t.totalIncome.toLocaleString()} ج
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-gray-400 block">المصروفات</span>
                                                    <span className="font-bold text-rose-600 font-mono">
                                                        {t.totalExpenses.toLocaleString()} ج
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-gray-400 block">تم توريده</span>
                                                    <span className="font-bold text-blue-700 font-mono">
                                                        {t.totalSettled.toLocaleString()} ج
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between text-[11px] text-gray-500 px-1">
                                                <span>تحصيل اليوم: <strong className="text-emerald-700">{t.todayIncome} ج</strong></span>
                                                {t.lastSettledAt && (
                                                    <span>
                                                        آخر تصفية:{' '}
                                                        {new Date(t.lastSettledAt).toLocaleDateString('ar-EG')}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Actions */}
                                        <div className="pt-3 border-t border-gray-200/60 flex flex-wrap items-center gap-2">
                                            {canViewAllFinancials ? (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        setTxCreatedBy(t.userId);
                                                        setTxPage(1);
                                                        setActiveTab('transactions');
                                                    }}
                                                    className="flex-1 h-9 rounded-xl text-xs font-bold bg-white"
                                                >
                                                    معاينة المعاملات
                                                </Button>
                                            ) : (
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => setActiveTab('daily')}
                                                    className="flex-1 h-9 rounded-xl text-xs font-bold bg-white"
                                                >
                                                    عرض جردي اليومي
                                                </Button>
                                            )}

                                            {isOwner && !t.isOwner && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={() => handleOpenSettleModal(t)}
                                                    className="flex-1 h-9 rounded-xl text-xs font-black bg-amber-600 hover:bg-amber-700 text-white"
                                                >
                                                    استلام وتصفية الخزنة
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Settlements Audit Log */}
                        <div className="pt-6 border-t border-gray-100 space-y-3">
                            <h3 className="text-base font-black text-gray-900">
                                سجل استلام وتصفية خزن المساعدين ({treasuriesData?.settlements?.length || 0})
                            </h3>

                            {!treasuriesData?.settlements || treasuriesData.settlements.length === 0 ? (
                                <div className="p-8 text-center text-xs text-gray-400 bg-gray-50/50 rounded-xl border border-dashed border-gray-200">
                                    لا توجد عمليات تصفية أو استلام خزن مسجلة حتى الآن.
                                </div>
                            ) : (
                                <div className="overflow-x-auto rounded-xl border border-gray-100">
                                    <table className="w-full text-right text-xs">
                                        <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100">
                                            <tr>
                                                <th className="py-3 px-4">التاريخ والوقت</th>
                                                <th className="py-3 px-4">المساعد</th>
                                                <th className="py-3 px-4">المستلم</th>
                                                <th className="py-3 px-4 text-center">المتوقع بالخزنة</th>
                                                <th className="py-3 px-4 text-center">المبلغ المستلم فعلياً</th>
                                                <th className="py-3 px-4 text-center">المتبقي / الفرق</th>
                                                <th className="py-3 px-4">ملاحظات</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-100">
                                            {treasuriesData.settlements.map((s) => {
                                                const assistantName =
                                                    typeof s.assistantId === 'object'
                                                        ? s.assistantId?.name
                                                        : 'مساعد';
                                                const receiverName =
                                                    typeof s.receivedBy === 'object'
                                                        ? s.receivedBy?.name
                                                        : 'الإدارة';
                                                return (
                                                    <tr key={s._id} className="hover:bg-gray-50/60">
                                                        <td className="py-3 px-4 font-mono text-gray-600">
                                                            {new Date(s.settledAt).toLocaleString('ar-EG', {
                                                                dateStyle: 'short',
                                                                timeStyle: 'short',
                                                            })}
                                                        </td>
                                                        <td className="py-3 px-4 font-black text-gray-900">
                                                            {assistantName}
                                                        </td>
                                                        <td className="py-3 px-4 font-bold text-gray-600">
                                                            {receiverName}
                                                        </td>
                                                        <td className="py-3 px-4 text-center font-mono font-bold text-gray-700">
                                                            {s.expectedAmount.toLocaleString()} ج.م
                                                        </td>
                                                        <td className="py-3 px-4 text-center font-mono font-black text-emerald-700">
                                                            {s.deliveredAmount.toLocaleString()} ج.م
                                                        </td>
                                                        <td className="py-3 px-4 text-center font-mono font-bold">
                                                            {s.differenceAmount > 0 ? (
                                                                <span className="text-amber-700">
                                                                    متبقي في عهدته {s.differenceAmount} ج
                                                                </span>
                                                            ) : s.differenceAmount < 0 ? (
                                                                <span className="text-blue-700">
                                                                    زيادة {Math.abs(s.differenceAmount)} ج
                                                                </span>
                                                            ) : (
                                                                <span className="text-emerald-700">تصفية كاملة ✓</span>
                                                            )}
                                                        </td>
                                                        <td className="py-3 px-4 text-gray-500">
                                                            {s.notes || '—'}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </div>
                </TabsContent>
            </Tabs>

            {/* ── Settle Assistant Treasury Dialog ────────────────────────────── */}
            <Dialog open={!!settleModalAssistant} onOpenChange={(open) => !open && setSettleModalAssistant(null)}>
                <DialogContent className="sm:max-w-md text-right font-sans" dir="rtl">
                    <DialogHeader>
                        <DialogTitle className="text-base sm:text-lg font-black text-gray-900">
                            استلام وتصفية خزنة المساعد: {settleModalAssistant?.name}
                        </DialogTitle>
                    </DialogHeader>

                    {settleModalAssistant && (
                        <form onSubmit={handleSubmitSettle} className="space-y-4 py-2">
                            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1 text-xs">
                                <div className="flex items-center justify-between">
                                    <span className="text-gray-600 font-bold">الرصيد المحسوب في عهدته الآن:</span>
                                    <span className="text-base font-black text-amber-900 font-mono">
                                        {settleModalAssistant.currentBalance.toLocaleString()} ج.م
                                    </span>
                                </div>
                                <div className="text-[11px] text-gray-500">
                                    إجمالي المحصّل ({settleModalAssistant.totalIncome} ج) — المصروفات ({settleModalAssistant.totalExpenses} ج) — المورّد سابقاً ({settleModalAssistant.totalSettled} ج)
                                </div>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">
                                    المبلغ المستلم فعلياً من المساعد (ج.م) *
                                </label>
                                <Input
                                    type="number"
                                    min="1"
                                    step="any"
                                    value={settleDeliveredAmount}
                                    onChange={(e) => setSettleDeliveredAmount(e.target.value)}
                                    placeholder="أدخل المبلغ المستلم..."
                                    className="rounded-xl font-bold"
                                    required
                                    autoFocus
                                />
                                {Number(settleDeliveredAmount) > 0 && (
                                    <p className="text-[11px] font-bold text-gray-500 mt-1">
                                        الرصيد المتبقي في عهدة المساعد بعد هذا الاستلام:{' '}
                                        <strong className="text-amber-700">
                                            {settleModalAssistant.currentBalance - Number(settleDeliveredAmount)} ج.م
                                        </strong>
                                    </p>
                                )}
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">طريقة الاستلام</label>
                                <select
                                    value={settlePaymentMethod}
                                    onChange={(e) => setSettlePaymentMethod(e.target.value as any)}
                                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold"
                                >
                                    <option value="CASH">نقدي (كاش)</option>
                                    <option value="INSTAPAY">إنستا باي (InstaPay)</option>
                                    <option value="VODAFONE_CASH">فودافون كاش / محفظة</option>
                                    <option value="BANK_TRANSFER">تحويل بنكي</option>
                                    <option value="MIXED">مختلط (كاش + تحويل)</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">ملاحظات التسليم (اختياري)</label>
                                <Input
                                    value={settleNotes}
                                    onChange={(e) => setSettleNotes(e.target.value)}
                                    placeholder="مثال: تقفيل وردية المساء..."
                                    className="rounded-xl text-xs"
                                />
                            </div>

                            <DialogFooter className="gap-2 sm:justify-start pt-2">
                                <Button
                                    type="submit"
                                    disabled={settleTreasuryMutation.isPending}
                                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl gap-2"
                                >
                                    {settleTreasuryMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                                    <span>تأكيد استلام المبلغ</span>
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => setSettleModalAssistant(null)}
                                    className="rounded-xl"
                                >
                                    إلغاء
                                </Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>

            {/* ── Record Expense Dialog ───────────────────────────────────────── */}
            <Dialog open={isExpenseOpen} onOpenChange={setIsExpenseOpen}>
                <DialogContent className="sm:max-w-md text-right font-sans" dir="rtl">
                    <DialogHeader>
                        <DialogTitle className="text-base sm:text-lg font-black text-gray-900">
                            تسجيل مصروف يومي من الخزنة
                        </DialogTitle>
                    </DialogHeader>

                    <form onSubmit={handleSubmitExpense} className="space-y-4 py-2">
                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">قيمة المصروف (ج.م) *</label>
                            <Input
                                type="number"
                                min="1"
                                step="any"
                                value={expenseAmount}
                                onChange={(e) => setExpenseAmount(e.target.value)}
                                placeholder="أدخل المبلغ..."
                                className="rounded-xl font-bold"
                                required
                                autoFocus
                            />
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">بيان / سبب المصروف *</label>
                            <Input
                                value={expenseDescription}
                                onChange={(e) => setExpenseDescription(e.target.value)}
                                placeholder="مثال: تصوير ورق، أدوات مكتبية، ضيافة..."
                                className="rounded-xl text-xs"
                                required
                            />
                        </div>

                        <DialogFooter className="gap-2 sm:justify-start pt-2">
                            <Button
                                type="submit"
                                disabled={recordExpenseMutation.isPending}
                                className="bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl gap-2"
                            >
                                {recordExpenseMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                                <span>حفظ المصروف</span>
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setIsExpenseOpen(false)}
                                className="rounded-xl"
                            >
                                إلغاء
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* ══════════════════════════════════════════════════════════════════
                Record Payment Dialog
            ══════════════════════════════════════════════════════════════════ */}
            <Dialog open={isPaymentOpen} onOpenChange={setIsPaymentOpen}>
                <DialogContent className="sm:max-w-md text-right font-sans p-0 overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]" dir="rtl">
                    <DialogHeader className="px-5 sm:px-6 pt-4 sm:pt-5 pb-3 border-b border-gray-100 shrink-0">
                        <DialogTitle className="text-base sm:text-lg font-black text-gray-900">
                            تسجيل دفعة نقدية بالسنتر
                        </DialogTitle>
                    </DialogHeader>

                    <form onSubmit={handleSubmitPayment} className="flex flex-col flex-1 overflow-hidden">
                        <div className="px-5 sm:px-6 py-4 space-y-4 overflow-y-auto flex-1">
                        {/* Student Search */}
                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">
                                البحث عن الطالب *
                            </label>
                            <div className="relative">
                                <Input
                                    value={studentSearch}
                                    onChange={(e) => {
                                        setStudentSearch(e.target.value);
                                        if (selectedStudentId) {
                                            setSelectedStudentId('');
                                        }
                                    }}
                                    placeholder="اكتب حرفاً أو أكثر من اسم الطالب أو الكود..."
                                    className="rounded-xl border-gray-200"
                                />
                                {isSearchingStudents && !selectedStudentId && trimmedStudentSearch.length >= 1 && (
                                    <Loader2 className="h-4 w-4 animate-spin text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                )}
                            </div>
                            {!selectedStudentId && trimmedStudentSearch.length >= 1 && (
                                studentOptions.length > 0 ? (
                                    <div className="mt-1 border border-gray-200 rounded-xl p-1.5 bg-gray-50/50 max-h-40 overflow-y-auto space-y-1">
                                        {studentOptions.map((st: any) => (
                                            <div
                                                key={st._id}
                                                onClick={() => {
                                                    setSelectedStudentId(st._id);
                                                    setStudentSearch(`${st.studentName} (${st.studentCode})`);
                                                }}
                                                className="p-2 rounded-lg text-xs font-bold cursor-pointer transition-colors bg-white hover:bg-gray-100 text-gray-800"
                                            >
                                                {st.studentName} — كود: {st.studentCode} ({st.gradeLevel})
                                            </div>
                                        ))}
                                    </div>
                                ) : !isSearchingStudents ? (
                                    <p className="mt-1.5 text-[11px] font-medium text-gray-500 px-1">
                                        لا يوجد طلاب مطابقون للبحث
                                    </p>
                                ) : null
                            )}
                        </div>

                        {/* Active Enrollment Info Banner */}
                        {studentEnrollment ? (
                            <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl space-y-1 text-xs">
                                <div className="flex items-center justify-between font-bold text-blue-900">
                                    <span className="flex items-center gap-1.5">
                                        <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                                        اشتراك الطالب المسجل بالسنتر (تسعير آلي):
                                    </span>
                                    <Badge className="bg-blue-600 text-white text-[10px]">
                                        {studentEnrollment.type === 'PACKAGE' ? 'باقة سنتر' : studentEnrollment.type === 'PRIVATE' ? 'مجموعات خصوصي' : 'باقة + خصوصي'}
                                    </Badge>
                                </div>
                                <div className="text-[11px] text-blue-800 space-y-1 pt-1 border-t border-blue-200/60">
                                    {studentEnrollment.packageId && (
                                        <div className="flex items-center justify-between">
                                            <span>📦 الباقة: <strong>{studentEnrollment.packageId.name}</strong></span>
                                            <span className="font-bold font-mono">{studentEnrollment.packageMonthlyPrice || studentEnrollment.packageId.monthlyPrice} ج.م</span>
                                        </div>
                                    )}
                                    {studentEnrollment.privateTeachers && studentEnrollment.privateTeachers.length > 0 && (
                                        <div>
                                            <span>👨‍🏫 مجموعات البرايفت: </span>
                                            <span className="font-medium">
                                                {studentEnrollment.privateTeachers.map((pt: any) => `${pt.groupId?.name || 'مجموعة'} (${pt.monthlyPrice || 0} ج.م)`).join(' + ')}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : selectedStudentId ? (
                            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                                ℹ️ الطالب غير مسجل في اشتراك رسمي بعد. اختر الباقة أو المجموعة بالأسفل ليتم وضع السعر تلقائياً.
                            </div>
                        ) : null}

                        {/* Category */}
                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">نوع المعاملة *</label>
                            <select
                                value={category}
                                onChange={(e) => {
                                    const newCat = e.target.value as any;
                                    setCategory(newCat);
                                    if (newCat === 'CENTER_PACKAGE') {
                                        const p = packages.find(pkg => pkg._id === selectedManualPkgId) || (studentEnrollment?.packageId ? packages.find(pkg => pkg._id === (studentEnrollment.packageId as any)._id) : packages[0]);
                                        if (p) {
                                            setSelectedManualPkgId(p._id);
                                            setOriginalAmount(p.monthlyPrice.toString());
                                            const disc = Number(discountAmount) || 0;
                                            setPaidAmount(Math.max(0, p.monthlyPrice - disc).toString());
                                        }
                                    } else if (newCat === 'CENTER_PRIVATE') {
                                        const grp = groups.find(g => g._id === selectedManualGroupId) || groups.find(g => g.groupType === 'PRIVATE' || g.groupType === 'MIXED');
                                        if (grp) {
                                            setSelectedManualGroupId(grp._id);
                                            const tId = typeof grp.centerTeacherId === 'object' ? (grp.centerTeacherId as any)._id : grp.centerTeacherId;
                                            setCenterTeacherId(tId || '');
                                            setOriginalAmount((grp.privateMonthlyPrice || 0).toString());
                                            const disc = Number(discountAmount) || 0;
                                            setPaidAmount(Math.max(0, (grp.privateMonthlyPrice || 0) - disc).toString());
                                        }
                                    } else if (newCat === 'CENTER_COMBINED') {
                                        const p = packages.find(pkg => pkg._id === selectedManualPkgId) || packages[0];
                                        const grp = groups.find(g => g._id === selectedManualGroupId) || groups.find(g => g.groupType === 'PRIVATE' || g.groupType === 'MIXED');
                                        const total = (p?.monthlyPrice || 0) + (grp?.privateMonthlyPrice || 0);
                                        setOriginalAmount(total.toString());
                                        const disc = Number(discountAmount) || 0;
                                        setPaidAmount(Math.max(0, total - disc).toString());
                                    }
                                }}
                                className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold"
                            >
                                <option value="CENTER_PACKAGE">اشتراك باقة سنتر (Package)</option>
                                <option value="CENTER_PRIVATE">اشتراك برايفت مدرس (Private)</option>
                                <option value="CENTER_COMBINED">اشتراك مجمع (Combined)</option>
                            </select>
                        </div>

                        {/* Package Selection Helper */}
                        {(category === 'CENTER_PACKAGE' || category === 'CENTER_COMBINED') && (
                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">
                                    {category === 'CENTER_COMBINED' ? 'باقة السنتر المشمولة بالاشتراك المجمع *' : 'اختيار الباقة (لتحديد السعر تلقائياً) *'}
                                </label>
                                <select
                                    value={selectedManualPkgId}
                                    onChange={(e) => {
                                        const pId = e.target.value;
                                        setSelectedManualPkgId(pId);
                                        const p = packages.find(pkg => pkg._id === pId);
                                        const grp = groups.find(g => g._id === selectedManualGroupId);
                                        const pkgPrice = p?.monthlyPrice || 0;
                                        const grpPrice = category === 'CENTER_COMBINED' ? (grp?.privateMonthlyPrice || 0) : 0;
                                        const total = pkgPrice + grpPrice;
                                        setOriginalAmount(total.toString());
                                        const disc = Number(discountAmount) || 0;
                                        setPaidAmount(Math.max(0, total - disc).toString());
                                        if (p && category === 'CENTER_PACKAGE') {
                                            setDescription(`سداد اشتراك باقة: ${p.name}`);
                                        }
                                    }}
                                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold"
                                >
                                    <option value="" disabled>اختر الباقة</option>
                                    {packages.map((p) => (
                                        <option key={p._id} value={p._id}>
                                            {p.name} ({p.gradeLevel}) — {p.monthlyPrice} ج.م
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {/* Private Group Selection Helper */}
                        {(category === 'CENTER_PRIVATE' || category === 'CENTER_COMBINED') && (
                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">
                                    {category === 'CENTER_COMBINED' ? 'مجموعة البرايفت المشمولة بالاشتراك المجمع *' : 'اختيار مجموعة البرايفت (لتحديد السعر والمدرس تلقائياً) *'}
                                </label>
                                <select
                                    value={selectedManualGroupId}
                                    onChange={(e) => {
                                        const gId = e.target.value;
                                        setSelectedManualGroupId(gId);
                                        const grp = groups.find(g => g._id === gId);
                                        const p = packages.find(pkg => pkg._id === selectedManualPkgId);
                                        if (grp) {
                                            const teacherId = typeof grp.centerTeacherId === 'object' ? (grp.centerTeacherId as any)._id : grp.centerTeacherId;
                                            setCenterTeacherId(teacherId || '');
                                            const grpPrice = grp.privateMonthlyPrice || 0;
                                            const pkgPrice = category === 'CENTER_COMBINED' ? (p?.monthlyPrice || 0) : 0;
                                            const total = pkgPrice + grpPrice;
                                            setOriginalAmount(total.toString());
                                            const disc = Number(discountAmount) || 0;
                                            setPaidAmount(Math.max(0, total - disc).toString());
                                            if (category === 'CENTER_PRIVATE') {
                                                setDescription(`سداد اشتراك مجموعة: ${grp.name}`);
                                            }
                                        }
                                    }}
                                    className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold"
                                    required={category === 'CENTER_PRIVATE'}
                                >
                                    <option value="" disabled>اختر مجموعة البرايفت</option>
                                    {groups.filter(g => g.groupType === 'PRIVATE' || g.groupType === 'MIXED').map((g) => {
                                        const tName = typeof g.centerTeacherId === 'object' ? (g.centerTeacherId as any)?.name : teachers.find(t => t._id === g.centerTeacherId)?.name || 'مدرس';
                                        return (
                                            <option key={g._id} value={g._id}>
                                                {g.name} — {tName} ({g.privateMonthlyPrice || 0} ج.م)
                                            </option>
                                        );
                                    })}
                                </select>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">المبلغ المطلوب (ج.م) *</label>
                                <Input
                                    type="number"
                                    min="1"
                                    value={originalAmount}
                                    onChange={(e) => handleOriginalAmountChange(e.target.value)}
                                    placeholder="مثال: 500"
                                    className="rounded-xl border-gray-200"
                                    required
                                />
                            </div>

                            <div>
                                <label className="text-xs font-bold text-gray-700 block mb-1">الخصم (إن وجد)</label>
                                <Input
                                    type="number"
                                    min="0"
                                    value={discountAmount}
                                    onChange={(e) => handleDiscountChange(e.target.value)}
                                    className="rounded-xl border-gray-200"
                                />
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">المبلغ المدفوع فعلياً (ج.م) *</label>
                            <Input
                                type="number"
                                min="0"
                                value={paidAmount}
                                onChange={(e) => setPaidAmount(e.target.value)}
                                className="rounded-xl border-gray-200 font-bold text-emerald-700"
                                required
                            />
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">ملاحظات أو بيان</label>
                            <Input
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="مثال: سداد شهر أكتوبر"
                                className="rounded-xl border-gray-200 text-xs"
                            />
                        </div>

                        {/* Live Calculation Summary Banner */}
                        {Number(originalAmount) > 0 && (
                            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1 text-xs">
                                <div className="flex items-center justify-between text-emerald-950 font-bold">
                                    <span className="flex items-center gap-1.5">
                                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                        ملخص الحساب المطلوب:
                                    </span>
                                    <span className="font-mono text-sm font-black text-emerald-700">
                                        {originalAmount} ج.م
                                    </span>
                                </div>
                                <div className="flex items-center justify-between text-[11px] text-emerald-800">
                                    <span>المسدد نقداً بالخزينة:</span>
                                    <span className="font-mono font-bold">{paidAmount || 0} ج.م</span>
                                </div>
                                {Number(originalAmount) - Number(discountAmount || 0) - Number(paidAmount || 0) > 0 && (
                                    <div className="flex items-center justify-between text-[11px] text-red-600 font-bold pt-1 border-t border-emerald-200/60">
                                        <span>المتبقي دين / مستحق لاحقاً:</span>
                                        <span className="font-mono">
                                            {Math.max(0, Number(originalAmount) - Number(discountAmount || 0) - Number(paidAmount || 0))} ج.م
                                        </span>
                                    </div>
                                )}
                            </div>
                        )}

                        </div>

                        <DialogFooter className="px-5 sm:px-6 py-3.5 border-t border-gray-100 flex flex-col-reverse sm:flex-row gap-2 shrink-0 sm:justify-start">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={handleClosePayment}
                                className="w-full sm:w-auto rounded-xl h-10"
                            >
                                إلغاء
                            </Button>
                            <Button
                                type="submit"
                                disabled={paymentMutation.isPending}
                                className="w-full sm:flex-1 bg-primary hover:bg-primary/95 text-white font-bold rounded-xl h-10"
                            >
                                {paymentMutation.isPending && (
                                    <Loader2 className="h-4 w-4 animate-spin ml-2" />
                                )}
                                {isMobile ? 'حفظ المعاملة' : 'حفظ المعاملة وطباعة الإيصال'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* ── Edit Financial Transaction Modal ── */}
            <Dialog open={!!editingTx} onOpenChange={(open) => !open && setEditingTx(null)}>
                <DialogContent className="w-[95vw] sm:max-w-[460px] rounded-2xl p-0 max-h-[90vh] flex flex-col overflow-hidden" dir="rtl">
                    <DialogHeader className="px-5 sm:px-6 pt-5 pb-3 border-b border-gray-100 shrink-0">
                        <DialogTitle className="font-bold text-gray-900 flex items-center gap-2">
                            <Edit2 className="h-5 w-5 text-blue-600" />
                            <span>تعديل معاملة مالية — {editingTx?.studentName || 'طالب'}</span>
                        </DialogTitle>
                        <DialogDescription className="text-xs text-gray-500">
                            تعديل قيم المعاملة أو تاريخها أو بيانها، وسيتم تحديث المتبقي وحساب الخزينة تلقائياً.
                        </DialogDescription>
                    </DialogHeader>

                    {editingTx && (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                updateTxMutation.mutate({
                                    id: editingTx._id,
                                    payload: {
                                        category: editCategory,
                                        originalAmount: Number(editOriginalAmount || 0),
                                        discountAmount: Number(editDiscountAmount || 0),
                                        paidAmount: Number(editPaidAmount || 0),
                                        description: editDescription.trim() || undefined,
                                        date: editDate && editDate !== initialEditDate ? editDate : undefined,
                                    },
                                });
                            }}
                            className="flex flex-col flex-1 min-h-0 overflow-hidden"
                        >
                            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-3.5">
                                <div>
                                    <label className="text-xs font-bold text-gray-700 block mb-1">نوع الاشتراك</label>
                                    <select
                                        value={editCategory}
                                        onChange={(e) => setEditCategory(e.target.value as any)}
                                        className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-900"
                                    >
                                        <option value="CENTER_PACKAGE">باقة سنتر</option>
                                        <option value="CENTER_PRIVATE">حصة برايفت</option>
                                        <option value="CENTER_COMBINED">اشتراك مجمع (باقة + برايفت)</option>
                                    </select>
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className="text-xs font-bold text-gray-700 block mb-1">المبلغ المطلوب (ج.م)</label>
                                        <Input
                                            type="number"
                                            min="0"
                                            value={editOriginalAmount}
                                            onChange={(e) => setEditOriginalAmount(e.target.value)}
                                            className="rounded-xl font-mono font-bold"
                                            required
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-gray-700 block mb-1">الخصم (ج.م)</label>
                                        <Input
                                            type="number"
                                            min="0"
                                            value={editDiscountAmount}
                                            onChange={(e) => setEditDiscountAmount(e.target.value)}
                                            className="rounded-xl font-mono"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className="text-xs font-bold text-gray-700 block mb-1">المسدد الفعلي (ج.م)</label>
                                        <Input
                                            type="number"
                                            min="0"
                                            value={editPaidAmount}
                                            onChange={(e) => setEditPaidAmount(e.target.value)}
                                            className="rounded-xl font-mono font-black text-emerald-700"
                                            required
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-gray-700 block mb-1">تاريخ المعاملة</label>
                                        <Input
                                            type="date"
                                            value={editDate}
                                            onChange={(e) => setEditDate(e.target.value)}
                                            className="rounded-xl font-mono text-xs"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-xs font-bold text-gray-700 block mb-1">البيان / الملاحظات</label>
                                    <Input
                                        value={editDescription}
                                        onChange={(e) => setEditDescription(e.target.value)}
                                        placeholder="وصف المعاملة..."
                                        className="rounded-xl text-xs"
                                    />
                                </div>

                                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 flex items-center justify-between text-xs">
                                    <span className="font-bold text-gray-600">المتبقي المحسوب بعد التعديل:</span>
                                    <span className="font-mono font-black text-rose-600 text-sm">
                                        {Math.max(0, Number(editOriginalAmount || 0) - Number(editDiscountAmount || 0) - Number(editPaidAmount || 0))} ج.م
                                    </span>
                                </div>
                            </div>

                            <DialogFooter className="px-5 sm:px-6 py-3.5 border-t border-gray-100 flex flex-col-reverse sm:flex-row gap-2 shrink-0 sm:justify-start">
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => setEditingTx(null)}
                                    className="w-full sm:w-auto rounded-xl h-10"
                                >
                                    إلغاء
                                </Button>
                                <Button
                                    type="submit"
                                    disabled={updateTxMutation.isPending}
                                    className="w-full sm:flex-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl h-10"
                                >
                                    {updateTxMutation.isPending && <Loader2 className="h-4 w-4 animate-spin ml-2" />}
                                    حفظ التعديلات
                                </Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}

'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
    ArrowRight,
    ClipboardList,
    Sparkles,
    Loader2,
    CheckCircle2,
    Clock,
    BookOpen,
    Trash2,
    Send,
    ListChecks,
    BarChart2,
    AlertTriangle,
    MessageCircle,
    Printer,
    Pencil,
    RotateCcw,
} from 'lucide-react';
import { ReportCardSkeleton } from '@/components/layout/skeletons/ReportCardSkeleton';
import { TableSkeleton } from '@/components/layout/skeletons/TableSkeleton';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { fetchExamById, getExamResults, publishExam, deleteExam, fetchExamPrintHtml, sendExamResultsWhatsApp } from '@/lib/api/exams';
import type { IExam, ExamStatus, IQuestion } from '@/lib/api/exams';
import dynamic from 'next/dynamic';
const BatchResultsModal = dynamic(
    () => import('@/components/exams/BatchResultsModal').then(m => m.BatchResultsModal),
    { ssr: false }
);
import { EditExamModal } from '@/components/exams/EditExamModal';
import { EditGradeModal } from '@/components/exams/EditGradeModal';
import { useAuthStore } from '@/lib/store/auth.store';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { OfflineStorageService } from '@/lib/offline/storage.service';

// ── Status helpers ─────────────────────────────────────────────────
const STATUS_MAP: Record<ExamStatus, { label: string; className: string; icon: React.ElementType }> = {
    DRAFT:     { label: 'مسودة', className: 'bg-amber-100 text-amber-700',  icon: Clock },
    PUBLISHED: { label: 'منشور', className: 'bg-blue-100 text-blue-700',    icon: BookOpen },
    COMPLETED: { label: 'مكتمل', className: 'bg-green-100 text-green-700',  icon: CheckCircle2 },
};

function StatusBadge({ status }: { status: ExamStatus }) {
    const s = STATUS_MAP[status] ?? STATUS_MAP.DRAFT;
    const Icon = s.icon;
    return (
        <span className={cn('inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full', s.className)}>
            <Icon className="h-3.5 w-3.5" />
            {s.label}
        </span>
    );
}

// ── Grade badge ────────────────────────────────────────────────────
const GRADE_COLORS: Record<string, string> = {
    'A+': 'bg-green-100 text-green-700',
    'A':  'bg-green-100 text-green-600',
    'B':  'bg-blue-100 text-blue-700',
    'C':  'bg-yellow-100 text-yellow-700',
    'D':  'bg-orange-100 text-orange-700',
    'F':  'bg-red-100 text-red-700',
};

// ── Question type label ────────────────────────────────────────────
const TYPE_LABELS: Record<string, string> = {
    MCQ:        'اختيار من متعدد',
    TRUE_FALSE: 'صح أم خطأ',
    ESSAY:      'مقالي',
};

type Tab = 'questions' | 'results';

const formatWhatsAppNumber = (phone: string) => {
    let clean = phone.replace(/[^0-9]/g, '');
    if (clean.startsWith('01') && clean.length === 11) {
        return '2' + clean;
    }
    return clean;
};

const buildExamWhatsAppMessage = (
    studentName: string,
    examTitle: string,
    score: number,
    totalMarks: number,
    teacherName: string,
    subject?: string
) => {
    let cleanTeacher = (teacherName || '').trim();
    let cleanSubject = (subject || '').trim();

    const match = cleanTeacher.match(/^(.*?)\s*\((.*?)\)$/);
    if (match) {
        cleanTeacher = match[1].trim();
        if (!cleanSubject) cleanSubject = match[2].trim();
    }
    cleanTeacher = cleanTeacher.replace(/^(أ\/|أ\.|الأستاذ\/|الأستاذ\s+)/, '').trim();

    const teacherSig = cleanTeacher
        ? (cleanSubject ? `أ/ ${cleanTeacher} (${cleanSubject})` : `أ/ ${cleanTeacher}`)
        : '';
    const signature = teacherSig ? `\nمع تحيات: ${teacherSig}` : '';
    const templates = [
        `السلام عليكم ورحمة الله،\nتقرير نتيجة اختبار [**${examTitle}**] للطالب/ة: **${studentName}**\n📊 الدرجة: **${score} من ${totalMarks}**\n\n📌 **الرجاء الرد بـ (تم) لتأكيد الاطلاع على النتيجة.**${signature}`,
        `أهلاً بحضرتك يا فندم،\nتم رصد درجات اختبار **${examTitle}**، وحصل **${studentName}** على: **${score} من ${totalMarks}**.\nشاكرين لكم حرصكم ومتابعتكم المستمرة لمستوى الطالب.\n\n📌 **يرجى الرد بكلمة (تم) لتأكيد الاستلام.**${signature}`,
        `📈 **إشعار نتيجة اختبار**:\nالطالب/ة: **${studentName}** | الاختبار: **${examTitle}**\n🎯 النتيجة المحققة: **${score} من ${totalMarks}**\n\n📌 **الرجاء الرد بـ (تم) للتأكيد.**${signature}`,
        `تحية طيبة،\nنود إحاطتكم علمًا بنتيجة **${studentName}** في اختبار **${examTitle}**:\n📊 الدرجة: **${score} من ${totalMarks}**.\nمع تمنياتنا للطالب بدوام التوفيق والتقدم.\n\n📌 **الرجاء الرد بـ (تم) للاطلاع.**${signature}`,
    ];

    const hash = studentName.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
    const selected = templates[hash % templates.length] || templates[0];
    return encodeURIComponent(selected!);
};

export default function ExamDetailPage() {
    const rawParams = useParams<{ examId: string }>();
    const examId = (() => {
        const fromParams = rawParams?.examId;
        if (fromParams && fromParams !== '__offline_id__') return fromParams;
        if (typeof window !== 'undefined') {
            const m = window.location.pathname.match(/^\/exams\/([^/]+)/);
            if (m && m[1] && m[1] !== '__offline_id__') return decodeURIComponent(m[1]);
        }
        return fromParams || '';
    })();
    const isValidExamId = Boolean(examId && examId !== '__offline_id__');
    const router     = useRouter();
    const user       = useAuthStore((s) => s.user);
    const isTeacher =
        user?.role === 'teacher' ||
        user?.role === 'assistant' ||
        user?.role === 'centerOwner' ||
        (user?.role === 'centerSupervisor' && (user as any)?.permissions?.canCreateExams !== false);
    const queryClient = useQueryClient();

    const [activeTab,       setActiveTab]       = useState<Tab>('questions');
    const [showBatchModal,  setShowBatchModal]  = useState(false);
    const [showEditModal,   setShowEditModal]   = useState(false);
    const [editingResult,   setEditingResult]   = useState<any | null>(null);
    const [confirmDelete,   setConfirmDelete]   = useState(false);

    const { data: exam, isLoading: examLoading, isError: examError } = useQuery({
        queryKey: ['exam', examId],
        queryFn:  () => fetchExamById(examId),
        enabled:  isValidExamId,
    });

    useEffect(() => {
        if (exam && (!exam.questions || exam.questions.length === 0)) {
            setActiveTab('results');
        }
    }, [exam]);

    const { data: resultsData, isLoading: resultsLoading } = useQuery({
        queryKey: ['exam-results', examId],
        queryFn:  () => getExamResults(examId),
        enabled:  activeTab === 'results' && isValidExamId,
    });

    const publishMutation = useMutation({
        mutationFn: () => publishExam(examId),
        onSuccess:  () => {
            toast.success('تم نشر الامتحان بنجاح');
            queryClient.invalidateQueries({ queryKey: ['exam', examId] });
            queryClient.invalidateQueries({ queryKey: ['exams'] });
        },
        
    });

    const deleteMutation = useMutation({
        mutationFn: () => deleteExam(examId),
        onSuccess:  (res: any) => {
            toast.success(res?.message || 'تم حذف الامتحان وكافة نتائجه بنجاح');
            queryClient.invalidateQueries({ queryKey: ['exams'] });
            router.push('/exams');
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'حدث خطأ أثناء حذف الامتحان');
        }
    });

    const printMutation = useMutation({
        mutationFn: () => fetchExamPrintHtml(examId),
        onSuccess: (html) => {
            const printWindow = window.open('', '_blank');
            if (printWindow) {
                printWindow.document.open();
                printWindow.document.write(html);
                printWindow.document.close();
            } else {
                toast.error('يرجى السماح بالنوافذ المنبثقة (Pop-ups) لطباعة الامتحان');
            }
        },
        onError: () => {
            toast.error('حدث خطأ أثناء تجهيز ورقة الامتحان');
        }
    });

    const sendWhatsAppMutation = useMutation({
        mutationFn: () => sendExamResultsWhatsApp(examId),
        onSuccess: (res) => {
            toast.success(`تم بدء إرسال ${res.sentCount} رسالة واتساب بنجاح`);
        },
    });

    const handleBack = () => {
        if (typeof window !== 'undefined' && window.history.length > 1) {
            router.back();
        } else {
            router.push('/exams');
        }
    };

    if (examLoading) {
        return <div className="p-6"><ReportCardSkeleton /></div>;
    }

    if (examError || !exam) {
        return (
            <div className="p-8 text-center" dir="rtl">
                <AlertTriangle className="h-12 w-12 text-red-300 mx-auto mb-3" />
                <p className="text-red-500 font-bold">لم يتم العثور على الامتحان.</p>
                <Button variant="outline" className="mt-4" onClick={handleBack}>عودة</Button>
            </div>
        );
    }

    const examData = (exam as any).data ?? exam as IExam;
    const questions: IQuestion[] = examData.questions ?? [];
    const results   = (resultsData as any)?.results ?? [];
    const summary   = resultsData as any;

    return (
        <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-500" dir="rtl">
            {/* Header */}
            <div className="flex items-start gap-2">
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleBack}
                    className="shrink-0 mt-0.5 h-8 w-8 p-0"
                >
                    <ArrowRight className="h-4 w-4" />
                </Button>
                <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <StatusBadge status={examData.status} />
                        {examData.source === 'AI_GENERATED' && (
                            <span className="inline-flex items-center gap-1 text-xs text-purple-500 bg-purple-50 border border-purple-100 px-2 py-0.5 rounded-full">
                                <Sparkles className="h-3 w-3" /> AI
                            </span>
                        )}
                    </div>
                    <h1 className="text-lg sm:text-2xl font-bold text-gray-900 leading-snug break-words">{examData.title}</h1>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-xs sm:text-sm text-gray-500">
                        {examData.gradeLevel && <span className="bg-gray-100 px-2 py-0.5 rounded-full text-xs">{examData.gradeLevel}</span>}
                        <span>{new Date(examData.date).toLocaleDateString('ar-EG')}</span>
                        <span>الدرجة: <strong className="text-gray-700">{examData.totalMarks}</strong></span>
                        <span>النجاح: <strong className="text-gray-700">{examData.passingMarks}</strong></span>
                        <span>{questions.length} سؤال</span>
                    </div>
                </div>
            </div>

            {/* Teacher action buttons */}
            {isTeacher && (
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="outline"
                        onClick={() => setShowEditModal(true)}
                        className="gap-2 flex-1 sm:flex-none border-gray-300 text-gray-700 hover:bg-gray-50"
                    >
                        <Pencil className="h-4 w-4" />
                        تعديل الامتحان
                    </Button>
                    <Button
                        variant="outline"
                        onClick={() => printMutation.mutate()}
                        disabled={printMutation.isPending}
                        className="gap-2 flex-1 sm:flex-none border-gray-300 text-gray-700 hover:bg-gray-50"
                    >
                        {printMutation.isPending
                            ? <Loader2 className="h-4 w-4 animate-spin" />
                            : <Printer className="h-4 w-4" />
                        }
                        طباعة الامتحان
                    </Button>
                    {examData.status === 'DRAFT' && (
                        <Button
                            onClick={() => publishMutation.mutate()}
                            disabled={publishMutation.isPending}
                            className="gap-2 flex-1 sm:flex-none"
                        >
                            {publishMutation.isPending
                                ? <Loader2 className="h-4 w-4 animate-spin" />
                                : <Send className="h-4 w-4" />
                            }
                            نشر الامتحان
                        </Button>
                    )}
                    {examData.status === 'PUBLISHED' && (
                        <>
                            <Button
                                onClick={() => setShowBatchModal(true)}
                                className="gap-2 w-full sm:w-auto"
                            >
                                <ListChecks className="h-4 w-4" />
                                إدخال النتائج دفعة واحدة
                            </Button>
                            <Button
                                onClick={() => sendWhatsAppMutation.mutate()}
                                disabled={sendWhatsAppMutation.isPending || results.length === 0}
                                variant="outline"
                                className="gap-2 w-full sm:w-auto text-green-600 border-green-200 hover:bg-green-50"
                            >
                                {sendWhatsAppMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
                                إرسال النتائج عبر واتساب
                            </Button>
                        </>
                    )}
                    <Button
                        variant="destructive"
                        onClick={() => setConfirmDelete(true)}
                        disabled={deleteMutation.isPending}
                        className="gap-2 flex-1 sm:flex-none"
                    >
                        {deleteMutation.isPending
                            ? <Loader2 className="h-4 w-4 animate-spin" />
                            : <Trash2 className="h-4 w-4" />
                        }
                        حذف الامتحان
                    </Button>
                </div>
            )}

            {/* Tabs */}
            <div className="flex border-b border-gray-200 gap-1">
                {([
                    { key: 'questions', label: 'الأسئلة',   icon: ClipboardList },
                    { key: 'results',   label: 'النتائج',   icon: BarChart2 },
                ] as const).map((tab) => {
                    const Icon = tab.icon;
                    return (
                        <button
                            key={tab.key}
                            onClick={() => setActiveTab(tab.key)}
                            className={cn(
                                'flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors',
                                activeTab === tab.key
                                    ? 'border-primary text-primary'
                                    : 'border-transparent text-gray-500 hover:text-gray-700'
                            )}
                        >
                            <Icon className="h-4 w-4" />
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            {/* ── Questions Tab ── */}
            {activeTab === 'questions' && (
                <div className="space-y-3">
                    {questions.length === 0 ? (
                        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-12 text-center">
                            <ClipboardList className="h-12 w-12 text-gray-200 mx-auto mb-3" />
                            <p className="text-gray-400">لا توجد أسئلة في هذا الامتحان بعد.</p>
                        </div>
                    ) : (
                        questions.map((q, idx) => (
                            <div key={idx} className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
                                <div className="flex items-start gap-3">
                                    <span className="flex-none h-7 w-7 rounded-lg bg-primary/10 flex items-center justify-center text-xs font-bold text-primary">
                                        {idx + 1}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2 mb-2">
                                            <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                                                {TYPE_LABELS[q.type] ?? q.type}
                                            </span>
                                            <span className="text-xs text-gray-500 font-medium">
                                                {q.marks} {q.marks === 1 ? 'درجة' : 'درجات'}
                                            </span>
                                        </div>
                                        <p className="text-gray-900 font-medium leading-relaxed">{q.text}</p>

                                        {/* MCQ options */}
                                        {q.type === 'MCQ' && q.options && q.options.length > 0 && (() => {
                                            const correctIndex = q.options.findIndex(
                                                (opt) => opt.trim().toLowerCase() === String(q.correctAnswer || '').trim().toLowerCase()
                                            );
                                            return (
                                                <div className="mt-3 space-y-1.5">
                                                    {q.options.map((opt, oi) => {
                                                        const isCorrect = oi === correctIndex;
                                                        return (
                                                            <div
                                                                key={oi}
                                                                className={cn(
                                                                    'flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm',
                                                                    isCorrect
                                                                        ? 'bg-green-50 text-green-800 font-medium'
                                                                        : 'bg-gray-50 text-gray-600'
                                                                )}
                                                            >
                                                                <span className="w-5 h-5 rounded-full border border-current flex items-center justify-center text-xs font-bold shrink-0">
                                                                    {String.fromCharCode(65 + oi)}
                                                                </span>
                                                                {opt}
                                                                {isCorrect && (
                                                                    <CheckCircle2 className="h-4 w-4 mr-auto text-green-600" />
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            );
                                        })()}

                                        {/* TRUE/FALSE */}
                                        {q.type === 'TRUE_FALSE' && q.correctAnswer && (
                                            <div className="mt-2">
                                                <span className="text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded-full">
                                                    الإجابة: {q.correctAnswer}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            )}

            {/* ── Results Tab ── */}
            {activeTab === 'results' && (
                <div className="space-y-4">
                    {resultsLoading ? (
                        <div className="p-5 bg-white rounded-2xl border border-gray-100 shadow-sm">
                            <TableSkeleton rows={10} columns={5} />
                        </div>
                    ) : (
                        <>
                            {/* Summary cards */}
                            {summary?.totalStudents > 0 && (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                    {[
                                        { label: 'الطلاب',         value: summary.totalStudents, color: 'text-gray-700' },
                                        { label: 'نسبة النجاح',    value: summary.passRate,       color: 'text-green-600' },
                                        { label: 'ناجحون',         value: summary.passingCount,   color: 'text-green-600' },
                                        { label: 'راسبون',         value: summary.failingCount,   color: 'text-red-600'   },
                                    ].map((c) => (
                                        <div key={c.label} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 text-center">
                                            <p className={cn('text-2xl font-bold', c.color)}>{c.value}</p>
                                            <p className="text-xs text-gray-500 mt-1">{c.label}</p>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Results table */}
                            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                                {results.length === 0 ? (
                                    <div className="p-12 text-center">
                                        <BarChart2 className="h-12 w-12 text-gray-200 mx-auto mb-3" />
                                        <p className="text-gray-400">لا توجد نتائج بعد.</p>
                                        {isTeacher && examData.status === 'PUBLISHED' && (
                                            <Button
                                                className="mt-4 gap-2"
                                                onClick={() => setShowBatchModal(true)}
                                            >
                                                <ListChecks className="h-4 w-4" />
                                                إدخال النتائج
                                            </Button>
                                        )}
                                    </div>
                                ) : (
                                    <>
                                        {/* Desktop */}
                                        <div className="hidden sm:block overflow-x-auto">
                                            <table className="w-full text-sm">
                                                <thead>
                                                    <tr className="border-b border-gray-50 bg-gray-50/50">
                                                        <th className="text-right font-semibold text-gray-500 px-6 py-3">الطالب</th>
                                                        <th className="text-center font-semibold text-gray-500 px-4 py-3">الدرجة</th>
                                                        <th className="text-center font-semibold text-gray-500 px-4 py-3">التقدير</th>
                                                        <th className="text-center font-semibold text-gray-500 px-4 py-3">الحالة</th>
                                                        <th className="text-center font-semibold text-gray-500 px-4 py-3 w-12">واتساب</th>
                                                        {isTeacher && (
                                                            <th className="text-center font-semibold text-gray-500 px-4 py-3 w-12">تعديل</th>
                                                        )}
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-gray-50">
                                                    {(() => {
                                                        const effectiveTeacherName =
                                                            (resultsData as any)?.teacherName ||
                                                            user?.teacherName ||
                                                            (user?.role === 'teacher' ? user?.name : '') ||
                                                            '';
                                                        const effectiveSubject =
                                                            (resultsData as any)?.subject ||
                                                            (examData as any)?.subject ||
                                                            (user as any)?.subject ||
                                                            '';

                                                        return results.map((r: any) => {
                                                            const name = r.studentName ?? '—';
                                                            const waMsg = buildExamWhatsAppMessage(
                                                                name,
                                                                examData.title,
                                                                r.score,
                                                                examData.totalMarks,
                                                                effectiveTeacherName,
                                                                effectiveSubject
                                                            );
                                                            return (
                                                                <tr key={r._id} className={cn('hover:bg-gray-50/50 transition-colors', r.isPendingDelete && 'bg-red-50/70 border-r-4 border-r-red-500 opacity-90')}>
                                                                    <td className="px-6 py-3 font-medium text-gray-900">
                                                                        <div className="flex flex-wrap items-center gap-2">
                                                                            <span>{name}</span>
                                                                            {r.isPendingDelete && (
                                                                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300">
                                                                                    <Clock className="w-3 h-3 text-red-600 animate-pulse" />
                                                                                    معلق للحذف من السيرفر
                                                                                </span>
                                                                            )}
                                                                            {r.isPendingSync && !r.isPendingDelete && (
                                                                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                                                                                    غير مرفوع للسيرفر (محلي)
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    </td>
                                                                    <td className="px-4 py-3 text-center font-bold text-gray-800">
                                                                        {r.isPendingDelete ? (
                                                                            <del className="text-red-500 font-semibold">{r.score} / {examData.totalMarks}</del>
                                                                        ) : (
                                                                            `${r.score} / ${examData.totalMarks}`
                                                                        )}
                                                                    </td>
                                                                    <td className="px-4 py-3 text-center">
                                                                        <span className={cn(
                                                                            'inline-block w-10 text-center text-sm font-bold px-1.5 py-0.5 rounded',
                                                                            GRADE_COLORS[r.grade] ?? 'bg-gray-100 text-gray-700'
                                                                        )}>
                                                                            {r.grade}
                                                                        </span>
                                                                    </td>
                                                                    <td className="px-4 py-3 text-center">
                                                                        <span className={cn(
                                                                            'text-xs font-medium px-2 py-0.5 rounded-full',
                                                                            r.passed ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                                                                        )}>
                                                                            {r.passed ? 'ناجح' : 'راسب'}
                                                                        </span>
                                                                    </td>
                                                                    <td className="px-4 py-3 text-center">
                                                                        <a
                                                                            href={r.parentPhone ? `https://wa.me/${formatWhatsAppNumber(r.parentPhone)}?text=${waMsg}` : `https://wa.me/?text=${waMsg}`}
                                                                            target="_blank"
                                                                            rel="noopener noreferrer"
                                                                            className="inline-flex items-center justify-center h-7 w-7 rounded-full bg-green-50 hover:bg-green-100 text-green-600 transition-colors"
                                                                            title={r.parentPhone ? `إرسال لـ ${r.parentPhone}` : 'إرسال النتيجة'}
                                                                        >
                                                                            <MessageCircle className="h-3.5 w-3.5" />
                                                                        </a>
                                                                    </td>
                                                                    {isTeacher && (
                                                                        <td className="px-4 py-3 text-center">
                                                                            {r.isPendingDelete ? (
                                                                                <Button
                                                                                    variant="outline"
                                                                                    size="sm"
                                                                                    className="h-7 px-2 text-xs border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800 gap-1 rounded-lg"
                                                                                    onClick={async () => {
                                                                                        await OfflineStorageService.undoExamResultPendingDelete(examId, r._id);
                                                                                        queryClient.invalidateQueries({ queryKey: ['exam-results', examId] });
                                                                                        toast.success(`تم التراجع عن حذف درجة ${name}`);
                                                                                    }}
                                                                                >
                                                                                    <RotateCcw className="h-3 w-3" />
                                                                                    تراجع عن الحذف
                                                                                </Button>
                                                                            ) : (
                                                                                <Button
                                                                                    variant="ghost"
                                                                                    size="sm"
                                                                                    className="h-8 w-8 p-0 text-gray-400 hover:text-primary hover:bg-primary/5 rounded-full"
                                                                                    onClick={() => setEditingResult(r)}
                                                                                    title="تعديل الدرجة"
                                                                                >
                                                                                    <Pencil className="h-3.5 w-3.5" />
                                                                                </Button>
                                                                            )}
                                                                        </td>
                                                                    )}
                                                                </tr>
                                                            );
                                                        });
                                                    })()}
                                                </tbody>
                                            </table>
                                        </div>

                                        {/* Mobile cards */}
                                        <div className="sm:hidden divide-y divide-gray-50">
                                            {(() => {
                                                const effectiveTeacherName =
                                                    (resultsData as any)?.teacherName ||
                                                    user?.teacherName ||
                                                    (user?.role === 'teacher' ? user?.name : '') ||
                                                    '';
                                                const effectiveSubject =
                                                    (resultsData as any)?.subject ||
                                                    (examData as any)?.subject ||
                                                    (user as any)?.subject ||
                                                    '';

                                                return results.map((r: any) => {
                                                    const name = r.studentName ?? '—';
                                                    const waMsg = buildExamWhatsAppMessage(
                                                        name,
                                                        examData.title,
                                                        r.score,
                                                        examData.totalMarks,
                                                        effectiveTeacherName,
                                                        effectiveSubject
                                                    );
                                                    return (
                                                        <div key={r._id} className={cn('p-4 transition-colors', r.isPendingDelete && 'bg-red-50/70 border-r-4 border-r-red-500 opacity-90')}>
                                                            <div className="flex items-center justify-between">
                                                                <div className="flex flex-col gap-1">
                                                                    <span className="font-medium text-gray-900">{name}</span>
                                                                    {r.isPendingDelete && (
                                                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300 w-fit">
                                                                            <Clock className="w-3 h-3 text-red-600 animate-pulse" />
                                                                            معلق للحذف من السيرفر
                                                                        </span>
                                                                    )}
                                                                    {r.isPendingSync && !r.isPendingDelete && (
                                                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 w-fit">
                                                                            غير مرفوع للسيرفر (محلي)
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className={cn(
                                                                        'text-xs font-medium px-2 py-0.5 rounded-full',
                                                                        r.passed ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                                                                    )}>
                                                                        {r.passed ? 'ناجح' : 'راسب'}
                                                                    </span>
                                                                    <a
                                                                        href={r.parentPhone ? `https://wa.me/${formatWhatsAppNumber(r.parentPhone)}?text=${waMsg}` : `https://wa.me/?text=${waMsg}`}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        className="inline-flex items-center justify-center h-7 w-7 rounded-full bg-green-50 hover:bg-green-100 text-green-600 transition-colors"
                                                                    >
                                                                        <MessageCircle className="h-3.5 w-3.5" />
                                                                    </a>
                                                                    {isTeacher && (
                                                                        r.isPendingDelete ? (
                                                                            <Button
                                                                                variant="outline"
                                                                                size="sm"
                                                                                className="h-7 px-2 text-xs border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800 gap-1 rounded-lg"
                                                                                onClick={async () => {
                                                                                    await OfflineStorageService.undoExamResultPendingDelete(examId, r._id);
                                                                                    queryClient.invalidateQueries({ queryKey: ['exam-results', examId] });
                                                                                    toast.success(`تم التراجع عن حذف درجة ${name}`);
                                                                                }}
                                                                            >
                                                                                <RotateCcw className="h-3 w-3" />
                                                                                تراجع
                                                                            </Button>
                                                                        ) : (
                                                                            <Button
                                                                                variant="ghost"
                                                                                size="sm"
                                                                                className="h-7 w-7 p-0 text-gray-400 hover:text-primary rounded-full"
                                                                                onClick={() => setEditingResult(r)}
                                                                                title="تعديل الدرجة"
                                                                            >
                                                                                <Pencil className="h-3.5 w-3.5" />
                                                                            </Button>
                                                                        )
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-sm text-gray-500">
                                                                <span>
                                                                    الدرجة: {r.isPendingDelete ? (
                                                                        <del className="text-red-500 font-bold">{r.score} / {examData.totalMarks}</del>
                                                                    ) : (
                                                                        <strong className="text-gray-800">{r.score} / {examData.totalMarks}</strong>
                                                                    )}
                                                                </span>
                                                                <span>التقدير: <strong className={GRADE_COLORS[r.grade] ? 'font-bold' : ''}>{r.grade}</strong></span>
                                                            </div>
                                                        </div>
                                                    );
                                                });
                                            })()}
                                        </div>
                                    </>
                                )}
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* Batch Results Modal */}
            {showBatchModal && (
                <BatchResultsModal
                    exam={examData}
                    open={showBatchModal}
                    onOpenChange={setShowBatchModal}
                    onSuccess={() => {
                        queryClient.invalidateQueries({ queryKey: ['exam-results', examId] });
                    }}
                />
            )}

            {/* Edit Exam Modal */}
            {showEditModal && (
                <EditExamModal
                    exam={examData}
                    open={showEditModal}
                    onOpenChange={setShowEditModal}
                />
            )}

            {/* Edit Grade Modal */}
            {editingResult && (
                <EditGradeModal
                    open={editingResult !== null}
                    onOpenChange={(v) => { if (!v) setEditingResult(null); }}
                    examId={examId}
                    examTitle={examData?.title}
                    resultId={editingResult._id}
                    studentName={editingResult.studentName}
                    studentId={typeof editingResult.studentId === 'string' ? editingResult.studentId : editingResult.studentId?._id}
                    totalMarks={examData?.totalMarks ?? 20}
                    passingMarks={examData?.passingMarks ?? 10}
                    initialScore={editingResult.score}
                />
            )}

            <ConfirmDialog
                open={confirmDelete}
                onOpenChange={setConfirmDelete}
                title={`حذف "${examData?.title}"؟`}
                description={
                    examData?.status === 'DRAFT'
                        ? "هل أنت متأكد من حذف هذه المسودة نهائياً؟"
                        : `تحذير هام: هذا الامتحان ${results.length > 0 ? `يحتوي على ${results.length} درجة مسجلة، و` : ''}حذفه سيؤدي لمسح جميع درجاته من سجلات الطلاب والتقارير وتطبيق ولي الأمر نهائياً.`
                }
                confirmLabel="حذف نهائي"
                variant="danger"
                onConfirm={() => deleteMutation.mutate()}
            />
        </div>
    );
}

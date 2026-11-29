'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2, RotateCcw, Search, Loader2, Users, Phone } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { fetchDeletedStudents, restoreStudent, permanentDeleteStudent } from '@/lib/api/students';
import { useDebounce } from '@/lib/hooks/use-debounce';
import { QK } from '@/lib/query-keys';

interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    canWrite: boolean;
}

function formatDeletedAt(dateStr?: string | null): string {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString('ar-EG-u-nu-latn', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function DeletedStudentsModal({ open, onOpenChange, canWrite }: Props) {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [pendingPermDelete, setPendingPermDelete] = useState<{ id: string; name: string } | null>(null);
    const debouncedSearch = useDebounce(search, 300);

    const { data, isLoading, isError } = useQuery({
        queryKey: ['students', 'deleted', { page, search: debouncedSearch }],
        queryFn: () => fetchDeletedStudents({ page, limit: 20, search: debouncedSearch || undefined }),
        enabled: open,
    });

    const restoreMutation = useMutation({
        mutationFn: restoreStudent,
        onSuccess: (_data, _id) => {
            toast.success('تم استرجاع الطالب بنجاح بكامل بياناته');
            queryClient.invalidateQueries({ queryKey: ['students', 'deleted'] });
            queryClient.invalidateQueries({ queryKey: QK.students.all });
            queryClient.invalidateQueries({ queryKey: QK.groups.all });
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'حدث خطأ أثناء استرجاع الطالب');
        },
    });

    const permDeleteMutation = useMutation({
        mutationFn: permanentDeleteStudent,
        onSuccess: () => {
            toast.success('تم حذف الطالب نهائياً');
            queryClient.invalidateQueries({ queryKey: ['students', 'deleted'] });
            queryClient.invalidateQueries({ queryKey: QK.students.all });
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'حدث خطأ أثناء الحذف النهائي');
        },
    });

    const students = data?.data ?? [];
    const pagination = data?.pagination;

    return (
        <>
            <Dialog open={open} onOpenChange={onOpenChange}>
                <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col" dir="rtl">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-lg">
                            <Trash2 className="h-5 w-5 text-red-500" />
                            سلة المحذوفات
                            {pagination && (
                                <span className="text-xs font-normal text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                                    {pagination.total} طالب
                                </span>
                            )}
                        </DialogTitle>
                    </DialogHeader>

                    <div className="relative my-2">
                        <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-gray-400">
                            <Search className="h-4 w-4" />
                        </div>
                        <Input
                            type="text"
                            placeholder="ابحث بالاسم أو الكود أو رقم الهاتف..."
                            value={search}
                            onChange={(e) => {
                                setSearch(e.target.value);
                                setPage(1);
                            }}
                            className="pr-9 text-sm"
                        />
                    </div>

                    <div className="flex-1 overflow-y-auto space-y-2.5 py-1 min-h-[200px]">
                        {isLoading ? (
                            <div className="flex items-center justify-center py-12 text-gray-400">
                                <Loader2 className="h-6 w-6 animate-spin ml-2" />
                                جاري التحميل...
                            </div>
                        ) : isError ? (
                            <div className="text-center py-10 text-red-500 text-sm">
                                حدث خطأ أثناء تحميل سلة المحذوفات.
                            </div>
                        ) : students.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-12 text-gray-400">
                                <Trash2 className="h-10 w-10 mb-2 opacity-30" />
                                <p className="text-sm font-medium text-gray-500">سلة المحذوفات فارغة</p>
                                <p className="text-xs text-gray-400 mt-1">
                                    أي طالب يتم حذفه سيظهر هنا ويمكنك استرجاعه في أي وقت
                                </p>
                            </div>
                        ) : (
                            students.map((student) => {
                                const groupName =
                                    typeof student.groupId === 'object' && student.groupId !== null
                                        ? student.groupId.name
                                        : '';
                                const isRestoring =
                                    restoreMutation.isPending && restoreMutation.variables === student._id;
                                const isDeleting =
                                    permDeleteMutation.isPending && permDeleteMutation.variables === student._id;

                                return (
                                    <div
                                        key={student._id}
                                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-gray-200 bg-gray-50/70 hover:bg-white transition-colors"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-semibold text-gray-900 text-sm">
                                                    {student.studentName}
                                                </span>
                                                {student.studentCode && (
                                                    <span className="text-xs font-mono bg-gray-200 text-gray-700 px-1.5 py-0.5 rounded">
                                                        {student.studentCode}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-3 flex-wrap text-xs text-gray-500">
                                                {groupName && (
                                                    <span className="inline-flex items-center gap-1">
                                                        <Users className="h-3.5 w-3.5" />
                                                        {groupName}
                                                    </span>
                                                )}
                                                {(student.studentPhone || student.parentPhone) && (
                                                    <span className="inline-flex items-center gap-1" dir="ltr">
                                                        <Phone className="h-3.5 w-3.5" />
                                                        {student.studentPhone || student.parentPhone}
                                                    </span>
                                                )}
                                                {student.deletedAt && (
                                                    <span className="text-red-500/80">
                                                        حُذف: {formatDeletedAt(student.deletedAt)}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {canWrite && (
                                            <div className="flex items-center gap-2 shrink-0">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="gap-1.5 text-xs border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                                                    disabled={isRestoring || isDeleting}
                                                    onClick={() => restoreMutation.mutate(student._id)}
                                                >
                                                    {isRestoring ? (
                                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    ) : (
                                                        <RotateCcw className="h-3.5 w-3.5" />
                                                    )}
                                                    استرجاع
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="gap-1.5 text-xs border-red-200 text-red-600 hover:bg-red-50"
                                                    disabled={isRestoring || isDeleting}
                                                    onClick={() =>
                                                        setPendingPermDelete({
                                                            id: student._id,
                                                            name: student.studentName,
                                                        })
                                                    }
                                                >
                                                    {isDeleting ? (
                                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    ) : (
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    )}
                                                    حذف نهائي
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>

                    {pagination && pagination.totalPages > 1 && (
                        <div className="flex items-center justify-between pt-2 border-t text-xs text-gray-500">
                            <span>
                                صفحة {pagination.page} من {pagination.totalPages}
                            </span>
                            <div className="flex gap-2">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={page <= 1}
                                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                                >
                                    السابق
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={page >= pagination.totalPages}
                                    onClick={() => setPage((p) => p + 1)}
                                >
                                    التالي
                                </Button>
                            </div>
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            <ConfirmDialog
                open={!!pendingPermDelete}
                onOpenChange={(v) => {
                    if (!v) setPendingPermDelete(null);
                }}
                title={`حذف "${pendingPermDelete?.name}" نهائياً؟`}
                description="سيتم حذف الطالب وجميع سجلات حضوره وامتحاناته واشتراكاته نهائياً ولا يمكن التراجع عن هذا الإجراء."
                confirmLabel="حذف نهائي"
                variant="danger"
                onConfirm={() => {
                    if (pendingPermDelete) {
                        permDeleteMutation.mutate(pendingPermDelete.id);
                    }
                    setPendingPermDelete(null);
                }}
            />
        </>
    );
}

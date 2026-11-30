'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchStorageUsage, toggleTeacherStudentFilesAccess } from '@/lib/api/admin';
import { HardDrive, FileText, Image as ImageIcon, Mic, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(2)} MB`;
}

export default function StorageUsageSettings() {
  const queryClient = useQueryClient();
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['admin-storage-usage'],
    queryFn: fetchStorageUsage,
  });

  const toggleMutation = useMutation({
    mutationFn: ({ teacherId, enabled }: { teacherId: string; enabled: boolean }) =>
      toggleTeacherStudentFilesAccess(teacherId, enabled),
    onSuccess: (_res, vars) => {
      toast.success(vars.enabled ? 'تم تفعيل رفع الملفات للمعلم' : 'تم إيقاف رفع الملفات للمعلم');
      queryClient.invalidateQueries({ queryKey: ['admin-storage-usage'] });
    },
    onError: () => toast.error('فشل تحديث الصلاحية'),
  });

  const summary = data?.summary;
  const teachers = data?.teachers || [];

  return (
    <div className="space-y-5" dir="rtl">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium mb-1">
            <span>إجمالي التخزين (R2)</span>
            <HardDrive className="h-4 w-4 text-primary" />
          </div>
          <p className="text-xl font-extrabold text-gray-900">
            {summary ? formatBytes(summary.totalBytes) : '—'}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">
            {summary?.teachersWithFiles ?? 0} مدرس رفعوا ملفات
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium mb-1">
            <span>ملفات PDF</span>
            <FileText className="h-4 w-4 text-red-500" />
          </div>
          <p className="text-xl font-extrabold text-gray-900">{summary?.totalPdfs ?? 0}</p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium mb-1">
            <span>الصور</span>
            <ImageIcon className="h-4 w-4 text-blue-500" />
          </div>
          <p className="text-xl font-extrabold text-gray-900">{summary?.totalImages ?? 0}</p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
          <div className="flex items-center justify-between text-gray-500 text-xs font-medium mb-1">
            <span>التسجيلات الصوتية</span>
            <Mic className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="text-xl font-extrabold text-gray-900">{summary?.totalAudios ?? 0}</p>
        </div>
      </div>

      {/* Per-teacher Table */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-gray-800">استهلاك التخزين لكل مدرس</h3>
            <p className="text-xs text-gray-500">التخزين مفتوح للمدرسين بدون حد، ويُعرض هنا للمتابعة (مرتب من الأعلى للأقل)</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-4 w-4 ml-1.5 ${isFetching ? 'animate-spin' : ''}`} />
            تحديث
          </Button>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-7 w-7 animate-spin text-primary/50" />
          </div>
        ) : teachers.length === 0 ? (
          <div className="p-8 text-center text-sm text-gray-400">لا يوجد مدرسين مسجلين</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-gray-50 text-gray-600 text-xs">
                <tr>
                  <th className="py-3 px-4 font-semibold">المدرس</th>
                  <th className="py-3 px-4 font-semibold">المادة</th>
                  <th className="py-3 px-4 font-semibold">صلاحية رفع الملفات</th>
                  <th className="py-3 px-4 font-semibold">المساحة المستخدمة</th>
                  <th className="py-3 px-4 font-semibold">PDF</th>
                  <th className="py-3 px-4 font-semibold">صور</th>
                  <th className="py-3 px-4 font-semibold">فويس</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {teachers.map((t) => (
                  <tr key={t.teacherId} className="hover:bg-gray-50/60">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-gray-900">{t.name}</div>
                      <div className="text-xs text-gray-400" dir="ltr">{t.phone}</div>
                    </td>
                    <td className="py-3 px-4 text-gray-600">{t.subject || '—'}</td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={toggleMutation.isPending}
                        onClick={() =>
                          toggleMutation.mutate({
                            teacherId: t.teacherId,
                            enabled: !t.studentFilesEnabled,
                          })
                        }
                        className={`px-3 py-1 rounded-full text-xs font-bold border transition ${
                          t.studentFilesEnabled
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-gray-100 text-gray-500 border-gray-200 hover:bg-gray-200'
                        }`}
                      >
                        {t.studentFilesEnabled ? 'مفعّل ✓' : 'مغلق'}
                      </button>
                    </td>
                    <td className="py-3 px-4 font-bold text-primary">{formatBytes(t.totalBytes)}</td>
                    <td className="py-3 px-4 text-gray-700">{t.pdfCount}</td>
                    <td className="py-3 px-4 text-gray-700">{t.imageCount}</td>
                    <td className="py-3 px-4 text-gray-700">{t.audioCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchMobileAppConfig, updateMobileAppConfig, type MobileAppConfig } from '@/lib/api/admin';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Save, Loader2, Smartphone, ShieldAlert } from 'lucide-react';

export default function MobileAppSettings() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<MobileAppConfig>({
    latestVersion: '1.0.0',
    minVersion: '1.0.0',
    forceUpdate: true,
    updateTitle: 'تحديث إجباري للتطبيق',
    updateMessage:
      'يرجى تحديث التطبيق الآن للاستفادة من التحديثات والمميزات الجديدة (وضع الطالب، الملفات، والصوتيات) وضمان عمل التطبيق بشكل سليم.',
    androidUpdateUrl: '',
    iosUpdateUrl: '',
  });

  const { data, isLoading } = useQuery({
    queryKey: ['admin-mobile-app-config'],
    queryFn: fetchMobileAppConfig,
  });

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  const mutation = useMutation({
    mutationFn: updateMobileAppConfig,
    onSuccess: () => {
      toast.success('تم حفظ إعدادات إصدار التطبيق والتحديث الإجباري بنجاح');
      queryClient.invalidateQueries({ queryKey: ['admin-mobile-app-config'] });
    },
    onError: () => {
      toast.error('فشل حفظ إعدادات التطبيق');
    },
  });

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden" dir="rtl">
      <div className="p-5 border-b border-gray-100 bg-gray-50/50">
        <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-primary" />
          إصدار تطبيق الموبايل والتحديث الإجباري
        </h2>
        <p className="text-sm text-gray-500 mt-1 flex items-center gap-1.5">
          <ShieldAlert className="h-4 w-4 text-amber-500" />
          أي مستخدم على إصدار أقدم من «الحد الأدنى للإصدار» ستظهر له شاشة تحديث إجباري لا يمكن تخطيها.
        </p>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-8 w-8 animate-spin text-primary/50" />
        </div>
      ) : (
        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-gray-700">أحدث إصدار (Latest Version)</label>
              <Input
                value={form.latestVersion}
                onChange={(e) => setForm((f) => ({ ...f, latestVersion: e.target.value }))}
                placeholder="1.1.0"
                dir="ltr"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-gray-700">الحد الأدنى الإجباري (Min Version)</label>
              <Input
                value={form.minVersion}
                onChange={(e) => setForm((f) => ({ ...f, minVersion: e.target.value }))}
                placeholder="1.1.0"
                dir="ltr"
              />
            </div>
          </div>

          <label className="flex items-center gap-3 p-3 rounded-xl border border-amber-200 bg-amber-50/60 cursor-pointer">
            <input
              type="checkbox"
              checked={form.forceUpdate}
              onChange={(e) => setForm((f) => ({ ...f, forceUpdate: e.target.checked }))}
              className="h-4 w-4 accent-primary"
            />
            <div>
              <span className="text-sm font-bold text-gray-800 block">تفعيل التحديث الإجباري من البداية</span>
              <span className="text-xs text-gray-600">
                يمنع الدخول للتطبيق حتى يقوم المستخدم بالتحديث عبر الرابط المحدد بالأسفل
              </span>
            </div>
          </label>

          <div className="space-y-1.5">
            <label className="text-sm font-semibold text-gray-700">عنوان رسالة التحديث</label>
            <Input
              value={form.updateTitle}
              onChange={(e) => setForm((f) => ({ ...f, updateTitle: e.target.value }))}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-semibold text-gray-700">نص رسالة التحديث للمستخدمين</label>
            <Textarea
              rows={3}
              value={form.updateMessage}
              onChange={(e) => setForm((f) => ({ ...f, updateMessage: e.target.value }))}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-gray-700">رابط التحديث (Android / Play Store / APK)</label>
              <Input
                value={form.androidUpdateUrl}
                onChange={(e) => setForm((f) => ({ ...f, androidUpdateUrl: e.target.value }))}
                placeholder="https://play.google.com/store/apps/details?id=app.monazem.parent"
                dir="ltr"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-gray-700">رابط التحديث (iOS / App Store)</label>
              <Input
                value={form.iosUpdateUrl}
                onChange={(e) => setForm((f) => ({ ...f, iosUpdateUrl: e.target.value }))}
                placeholder="https://apps.apple.com/app/id..."
                dir="ltr"
              />
            </div>
          </div>
        </div>
      )}

      <div className="p-5 border-t border-gray-100 bg-gray-50/50 flex justify-end">
        <Button
          onClick={() => mutation.mutate(form)}
          disabled={isLoading || mutation.isPending}
          className="min-w-[140px]"
        >
          {mutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin ml-2" />
          ) : (
            <Save className="h-4 w-4 ml-2" />
          )}
          حفظ الإعدادات
        </Button>
      </div>
    </div>
  );
}

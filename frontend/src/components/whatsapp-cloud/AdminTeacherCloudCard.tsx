'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, CheckCircle2, XCircle, Loader2, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
    fetchAdminCloudConfigs,
    toggleTeacherCloudAccess,
    type WhatsAppCloudConfig,
} from '@/lib/api/whatsapp-cloud';

interface Props {
    teacherId: string;
}

export function AdminTeacherCloudCard({ teacherId }: Props) {
    const queryClient = useQueryClient();

    const { data: configs = [], isLoading } = useQuery({
        queryKey: ['admin-wa-cloud-configs'],
        queryFn: fetchAdminCloudConfigs,
    });

    const config: WhatsAppCloudConfig | undefined = configs.find((c) => {
        const id = typeof c.teacherId === 'string' ? c.teacherId : c.teacherId?._id;
        return id === teacherId;
    });

    const enabled = Boolean(config?.enabledByAdmin);

    const toggleMutation = useMutation({
        mutationFn: (nextEnabled: boolean) => toggleTeacherCloudAccess(teacherId, nextEnabled),
        onSuccess: (_data, nextEnabled) => {
            toast.success(
                nextEnabled
                    ? 'تم تفعيل WhatsApp Cloud API الرسمي للمعلم ✅'
                    : 'تم إيقاف WhatsApp Cloud API الرسمي للمعلم',
            );
            queryClient.invalidateQueries({ queryKey: ['admin-wa-cloud-configs'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'حدث خطأ أثناء تحديث الصلاحية');
        },
    });

    return (
        <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                    <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                        enabled
                            ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                            : 'bg-slate-50 text-slate-400 border-slate-200'
                    }`}>
                        <Cloud className="w-5 h-5" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="text-sm sm:text-base font-bold text-slate-800">
                                WhatsApp Business Cloud API (الرسمي)
                            </h2>
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                                enabled
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-50 text-slate-500 border-slate-200'
                            }`}>
                                {enabled ? 'مفعّل للمعلم' : 'غير مفعّل'}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                            عند التفعيل، يظهر للمعلم قسم منفصل لربط رقم WhatsApp Cloud API الرسمي الخاص به من ميتا.
                        </p>
                    </div>
                </div>

                <Button
                    size="sm"
                    variant={enabled ? 'outline' : 'default'}
                    disabled={isLoading || toggleMutation.isPending}
                    onClick={() => toggleMutation.mutate(!enabled)}
                    className={`rounded-xl h-9 px-4 text-xs font-bold shrink-0 gap-1.5 ${
                        enabled
                            ? 'border-rose-200 text-rose-600 hover:bg-rose-50'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                >
                    {toggleMutation.isPending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : enabled ? (
                        <XCircle className="w-3.5 h-3.5" />
                    ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    {enabled ? 'إيقاف Cloud API' : 'تفعيل Cloud API'}
                </Button>
            </div>

            {enabled && (
                <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="bg-slate-50 rounded-2xl p-3">
                        <span className="text-slate-400 block mb-1">حالة الربط</span>
                        <span className={`font-bold flex items-center gap-1.5 ${
                            config?.isConfigured ? 'text-emerald-700' : 'text-amber-600'
                        }`}>
                            <Phone className="w-3.5 h-3.5" />
                            {config?.isConfigured
                                ? (config.displayPhoneNumber || 'مربوط بنجاح')
                                : 'بانتظار إدخال المعلم للبيانات'}
                        </span>
                    </div>
                    <div className="bg-slate-50 rounded-2xl p-3">
                        <span className="text-slate-400 block mb-1">الرسائل المرسلة</span>
                        <span className="font-black text-slate-800 text-sm">
                            {(config?.stats?.totalSent ?? 0).toLocaleString('en-US')}
                        </span>
                    </div>
                    <div className="bg-slate-50 rounded-2xl p-3">
                        <span className="text-slate-400 block mb-1">الرسائل الفاشلة</span>
                        <span className="font-black text-rose-600 text-sm">
                            {(config?.stats?.totalFailed ?? 0).toLocaleString('en-US')}
                        </span>
                    </div>
                </div>
            )}
        </div>
    );
}

'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, Send, CheckCircle2, XCircle, Loader2, Search, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { fetchTenants } from '@/lib/api/admin';
import {
    fetchAdminCloudConfigs,
    toggleTeacherCloudAccess,
    adminTestSendCloudMessage,
    type WhatsAppCloudConfig,
} from '@/lib/api/whatsapp-cloud';

export default function AdminWhatsAppCloudPage() {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState('');
    const [testPhone, setTestPhone] = useState('');
    const [testTemplate, setTestTemplate] = useState('hello_world');
    const [testLang, setTestLang] = useState('en_US');

    const { data: tenantsData, isLoading: tenantsLoading } = useQuery({
        queryKey: ['admin-tenants-wa-cloud', search],
        queryFn: () => fetchTenants({ limit: 100, role: 'teacher', search: search.trim() || undefined }),
    });

    const { data: configs = [], isLoading: configsLoading } = useQuery({
        queryKey: ['admin-wa-cloud-configs'],
        queryFn: fetchAdminCloudConfigs,
    });

    const configByTeacherId = new Map<string, WhatsAppCloudConfig>();
    for (const c of configs) {
        const id = typeof c.teacherId === 'string' ? c.teacherId : c.teacherId?._id;
        if (id) configByTeacherId.set(id, c);
    }

    const toggleMutation = useMutation({
        mutationFn: ({ teacherId, enabled }: { teacherId: string; enabled: boolean }) =>
            toggleTeacherCloudAccess(teacherId, enabled),
        onSuccess: (_data, vars) => {
            toast.success(
                vars.enabled
                    ? 'تم تفعيل WhatsApp Cloud API للمعلم ✅'
                    : 'تم إيقاف WhatsApp Cloud API للمعلم',
            );
            queryClient.invalidateQueries({ queryKey: ['admin-wa-cloud-configs'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'حدث خطأ أثناء التحديث');
        },
    });

    const testSendMutation = useMutation({
        mutationFn: () =>
            adminTestSendCloudMessage({
                to: testPhone.trim(),
                templateName: testTemplate.trim() || 'hello_world',
                languageCode: testLang.trim() || 'en_US',
            }),
        onSuccess: (res) => {
            toast.success(`تم إرسال الرسالة التجريبية بنجاح ✅ (${res?.messageId || 'OK'})`);
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'فشل إرسال الرسالة التجريبية');
        },
    });

    const teachers = tenantsData?.data ?? [];
    const enabledCount = configs.filter((c) => c.enabledByAdmin).length;
    const configuredCount = configs.filter((c) => c.enabledByAdmin && c.isConfigured).length;

    return (
        <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6" dir="rtl">
            {/* Header */}
            <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
                        <Cloud className="w-6 h-6" />
                    </div>
                    <div>
                        <h1 className="text-lg sm:text-xl font-black text-slate-900">
                            إدارة WhatsApp Business Cloud API (الرسمي)
                        </h1>
                        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                            تحكم منفصل تماماً في المعلمين المسموح لهم باستخدام واتساب ميتا الرسمي (BYOK).
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-3 text-xs font-bold">
                    <div className="px-3.5 py-2 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200">
                        مفعّل: {enabledCount}
                    </div>
                    <div className="px-3.5 py-2 rounded-2xl bg-blue-50 text-blue-700 border border-blue-200">
                        مربوط برقم: {configuredCount}
                    </div>
                </div>
            </div>

            {/* Quick Test Send Card (uses .env default Meta credentials) */}
            <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6 space-y-4">
                <h2 className="text-sm sm:text-base font-bold text-slate-800 flex items-center gap-2">
                    <Send className="w-4 h-4 text-emerald-600" />
                    اختبار سريع للإرسال من إعدادات السيرفر (Meta Cloud API)
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <Input
                        placeholder="رقم المستلم (مثال: 01012345678)"
                        value={testPhone}
                        onChange={(e) => setTestPhone(e.target.value)}
                        className="rounded-xl"
                    />
                    <Input
                        placeholder="اسم القالب (hello_world)"
                        value={testTemplate}
                        onChange={(e) => setTestTemplate(e.target.value)}
                        className="rounded-xl"
                    />
                    <Input
                        placeholder="اللغة (en_US أو ar)"
                        value={testLang}
                        onChange={(e) => setTestLang(e.target.value)}
                        className="rounded-xl"
                    />
                    <Button
                        onClick={() => testSendMutation.mutate()}
                        disabled={!testPhone.trim() || testSendMutation.isPending}
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-2"
                    >
                        {testSendMutation.isPending ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                            <Send className="w-4 h-4" />
                        )}
                        إرسال تجربة
                    </Button>
                </div>
            </div>

            {/* Teachers Access Table */}
            <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h2 className="text-sm sm:text-base font-bold text-slate-800">
                        صلاحيات المعلمين
                    </h2>
                    <div className="relative w-full sm:w-72">
                        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                        <Input
                            placeholder="بحث باسم المعلم أو الهاتف..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="pr-9 rounded-xl"
                        />
                    </div>
                </div>

                {tenantsLoading || configsLoading ? (
                    <div className="py-12 flex justify-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin" />
                    </div>
                ) : teachers.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-400">
                        لا يوجد معلمون مطابقون للبحث
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-right text-xs sm:text-sm">
                            <thead>
                                <tr className="border-b border-slate-100 text-slate-400 text-xs">
                                    <th className="py-3 px-3 font-semibold">المعلم</th>
                                    <th className="py-3 px-3 font-semibold">حالة التفعيل</th>
                                    <th className="py-3 px-3 font-semibold">الرقم المربوط</th>
                                    <th className="py-3 px-3 font-semibold">المرسل / الفاشل</th>
                                    <th className="py-3 px-3 font-semibold text-left">إجراء</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                                {teachers.map((teacher) => {
                                    const cfg = configByTeacherId.get(teacher._id);
                                    const enabled = Boolean(cfg?.enabledByAdmin);
                                    const isToggling =
                                        toggleMutation.isPending &&
                                        toggleMutation.variables?.teacherId === teacher._id;

                                    return (
                                        <tr key={teacher._id} className="hover:bg-slate-50/60">
                                            <td className="py-3 px-3">
                                                <p className="font-bold text-slate-800">{teacher.name}</p>
                                                <p className="text-xs text-slate-400">{teacher.phone || teacher.email}</p>
                                            </td>
                                            <td className="py-3 px-3">
                                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                                                    enabled
                                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                        : 'bg-slate-50 text-slate-500 border-slate-200'
                                                }`}>
                                                    {enabled ? 'مفعّل' : 'معطّل'}
                                                </span>
                                            </td>
                                            <td className="py-3 px-3 text-xs text-slate-600">
                                                {cfg?.isConfigured ? (
                                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                                        <Phone className="w-3.5 h-3.5" />
                                                        {cfg.displayPhoneNumber || cfg.phoneNumberId}
                                                    </span>
                                                ) : (
                                                    <span className="text-slate-400">—</span>
                                                )}
                                            </td>
                                            <td className="py-3 px-3 text-xs font-bold">
                                                <span className="text-emerald-700">{cfg?.stats?.totalSent ?? 0}</span>
                                                {' / '}
                                                <span className="text-rose-500">{cfg?.stats?.totalFailed ?? 0}</span>
                                            </td>
                                            <td className="py-3 px-3 text-left">
                                                <Button
                                                    size="sm"
                                                    variant={enabled ? 'outline' : 'default'}
                                                    disabled={isToggling}
                                                    onClick={() =>
                                                        toggleMutation.mutate({
                                                            teacherId: teacher._id,
                                                            enabled: !enabled,
                                                        })
                                                    }
                                                    className={`rounded-xl h-8 px-3 text-xs font-bold gap-1 ${
                                                        enabled
                                                            ? 'border-rose-200 text-rose-600 hover:bg-rose-50'
                                                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                                    }`}
                                                >
                                                    {isToggling ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : enabled ? (
                                                        <XCircle className="w-3.5 h-3.5" />
                                                    ) : (
                                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                                    )}
                                                    {enabled ? 'إيقاف' : 'تفعيل'}
                                                </Button>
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
    );
}

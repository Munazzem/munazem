'use client';

import { useState, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    Cloud,
    Lock,
    CheckCircle2,
    Send,
    Unlink,
    Loader2,
    ShieldCheck,
    KeyRound,
    Phone,
    AlertCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    fetchTeacherCloudConfig,
    saveTeacherCloudConfig,
    disconnectTeacherCloudConfig,
    sendTeacherCloudTemplate,
} from '@/lib/api/whatsapp-cloud';

export default function TeacherWhatsAppCloudPage() {
    const queryClient = useQueryClient();

    const [phoneNumberId, setPhoneNumberId] = useState('');
    const [wabaId, setWabaId] = useState('');
    const [accessToken, setAccessToken] = useState('');
    const [defaultLang, setDefaultLang] = useState('ar');

    const [testPhone, setTestPhone] = useState('');
    const [testTemplate, setTestTemplate] = useState('hello_world');
    const [testLang, setTestLang] = useState('en_US');

    const { data: config, isLoading } = useQuery({
        queryKey: ['teacher-wa-cloud-config'],
        queryFn: fetchTeacherCloudConfig,
    });

    useEffect(() => {
        if (config) {
            if (config.phoneNumberId) setPhoneNumberId(config.phoneNumberId);
            if (config.wabaId) setWabaId(config.wabaId);
            if (config.defaultTemplateLanguage) setDefaultLang(config.defaultTemplateLanguage);
        }
    }, [config]);

    const saveMutation = useMutation({
        mutationFn: () =>
            saveTeacherCloudConfig({
                phoneNumberId: phoneNumberId.trim(),
                wabaId: wabaId.trim() || undefined,
                accessToken: accessToken.trim(),
                defaultTemplateLanguage: defaultLang.trim() || 'ar',
            }),
        onSuccess: () => {
            toast.success('تم التحقق من بيانات ميتا وربط رقم WhatsApp Cloud API بنجاح ✅');
            setAccessToken('');
            queryClient.invalidateQueries({ queryKey: ['teacher-wa-cloud-config'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'فشل التحقق من البيانات، تأكد من Phone Number ID و Access Token');
        },
    });

    const disconnectMutation = useMutation({
        mutationFn: disconnectTeacherCloudConfig,
        onSuccess: () => {
            toast.success('تم فصل بيانات WhatsApp Cloud API');
            setPhoneNumberId('');
            setWabaId('');
            setAccessToken('');
            queryClient.invalidateQueries({ queryKey: ['teacher-wa-cloud-config'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'حدث خطأ أثناء الفصل');
        },
    });

    const testMutation = useMutation({
        mutationFn: () =>
            sendTeacherCloudTemplate({
                to: testPhone.trim(),
                templateName: testTemplate.trim() || 'hello_world',
                languageCode: testLang.trim() || 'en_US',
            }),
        onSuccess: (res) => {
            if (res.skipped) {
                toast.warning('تم تخطي الإرسال لأن هذا الرقم ألغى الاشتراك');
            } else {
                toast.success('تم إرسال الرسالة التجريبية بنجاح ✅');
            }
            queryClient.invalidateQueries({ queryKey: ['teacher-wa-cloud-config'] });
        },
        onError: (err: any) => {
            toast.error(err?.response?.data?.message || 'فشل إرسال الرسالة التجريبية');
        },
    });

    if (isLoading) {
        return (
            <div className="p-6 flex justify-center items-center min-h-[300px] text-slate-400">
                <Loader2 className="w-7 h-7 animate-spin" />
            </div>
        );
    }

    // Locked screen when Super Admin has NOT enabled official Cloud API for this teacher
    if (!config?.enabledByAdmin) {
        return (
            <div className="p-4 sm:p-6 max-w-3xl mx-auto" dir="rtl">
                <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-8 text-center space-y-4">
                    <div className="w-16 h-16 rounded-3xl bg-slate-50 border border-slate-200 text-slate-400 flex items-center justify-center mx-auto">
                        <Lock className="w-8 h-8" />
                    </div>
                    <h1 className="text-xl font-black text-slate-900">
                        WhatsApp Business Cloud API (الرسمي)
                    </h1>
                    <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                        هذه الميزة تتيح لك ربط رقم واتساب الرسمي من ميتا مباشرة بدون مسح QR وبثبات كامل بدون حظر.
                        الميزة غير مفعّلة لحسابك حالياً — يرجى التواصل مع إدارة المنصة لتفعيلها.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-6" dir="rtl">
            {/* Header */}
            <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
                        <Cloud className="w-6 h-6" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <h1 className="text-lg sm:text-xl font-black text-slate-900">
                                WhatsApp Business Cloud API
                            </h1>
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                                config.isConfigured
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                                {config.isConfigured ? 'متصل رسمياً ✅' : 'بانتظار الربط'}
                            </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                            اربط رقمك الرسمي من Meta for Developers (منفصل تماماً عن ربط QR العادي).
                        </p>
                    </div>
                </div>

                {config.isConfigured && (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={disconnectMutation.isPending}
                        onClick={() => disconnectMutation.mutate()}
                        className="rounded-xl border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-bold gap-1.5"
                    >
                        {disconnectMutation.isPending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                            <Unlink className="w-3.5 h-3.5" />
                        )}
                        فصل الرقم
                    </Button>
                )}
            </div>

            {/* Connection Status & Stats */}
            {config.isConfigured && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-2xs">
                        <span className="text-xs text-slate-400 block mb-1">الرقم المربوط</span>
                        <p className="text-sm font-black text-emerald-700 flex items-center gap-1.5">
                            <Phone className="w-4 h-4" />
                            {config.displayPhoneNumber || config.phoneNumberId}
                        </p>
                        {config.verifiedName && (
                            <p className="text-xs text-slate-500 mt-1">{config.verifiedName}</p>
                        )}
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-2xs">
                        <span className="text-xs text-slate-400 block mb-1">إجمالي الرسائل المرسلة</span>
                        <p className="text-2xl font-black text-slate-900">
                            {(config.stats?.totalSent ?? 0).toLocaleString('en-US')}
                        </p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-2xs">
                        <span className="text-xs text-slate-400 block mb-1">الرسائل الفاشلة</span>
                        <p className="text-2xl font-black text-rose-600">
                            {(config.stats?.totalFailed ?? 0).toLocaleString('en-US')}
                        </p>
                    </div>
                </div>
            )}

            {config.lastError && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-2.5 text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                        <span className="font-bold block">آخر خطأ مسجّل:</span>
                        <span>{config.lastError}</span>
                    </div>
                </div>
            )}

            {/* Credentials Form */}
            <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <h2 className="text-sm sm:text-base font-bold text-slate-800 flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-emerald-600" />
                        بيانات Meta Cloud API
                    </h2>
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                        يتم تشفير التوكن بـ AES-256
                    </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-700">
                            Phone Number ID <span className="text-rose-500">*</span>
                        </label>
                        <Input
                            placeholder="مثال: 1499263106597844"
                            value={phoneNumberId}
                            onChange={(e) => setPhoneNumberId(e.target.value)}
                            className="rounded-xl"
                            dir="ltr"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-700">
                            WhatsApp Business Account ID (اختياري)
                        </label>
                        <Input
                            placeholder="مثال: 2413404062397590"
                            value={wabaId}
                            onChange={(e) => setWabaId(e.target.value)}
                            className="rounded-xl"
                            dir="ltr"
                        />
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2 space-y-1.5">
                        <label className="text-xs font-bold text-slate-700">
                            Permanent Access Token <span className="text-rose-500">*</span>
                        </label>
                        <Input
                            type="password"
                            placeholder={
                                config.isConfigured
                                    ? 'أدخل توكن جديد فقط إذا أردت تحديثه...'
                                    : 'EAAZ...'
                            }
                            value={accessToken}
                            onChange={(e) => setAccessToken(e.target.value)}
                            className="rounded-xl"
                            dir="ltr"
                        />
                    </div>
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-slate-700">
                            لغة القوالب الافتراضية
                        </label>
                        <Input
                            placeholder="ar أو en_US"
                            value={defaultLang}
                            onChange={(e) => setDefaultLang(e.target.value)}
                            className="rounded-xl"
                            dir="ltr"
                        />
                    </div>
                </div>

                <div className="pt-2 flex justify-end">
                    <Button
                        onClick={() => saveMutation.mutate()}
                        disabled={!phoneNumberId.trim() || !accessToken.trim() || saveMutation.isPending}
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-6 gap-2"
                    >
                        {saveMutation.isPending ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                            <CheckCircle2 className="w-4 h-4" />
                        )}
                        تحقق وحفظ البيانات
                    </Button>
                </div>
            </div>

            {/* Test Send Section */}
            {config.isConfigured && (
                <div className="bg-white rounded-3xl border border-slate-100 shadow-xs p-5 sm:p-6 space-y-4">
                    <h2 className="text-sm sm:text-base font-bold text-slate-800 flex items-center gap-2">
                        <Send className="w-4 h-4 text-emerald-600" />
                        إرسال رسالة تجريبية (Template)
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <Input
                            placeholder="رقم المستلم (010...)"
                            value={testPhone}
                            onChange={(e) => setTestPhone(e.target.value)}
                            className="rounded-xl"
                        />
                        <Input
                            placeholder="اسم القالب (hello_world)"
                            value={testTemplate}
                            onChange={(e) => setTestTemplate(e.target.value)}
                            className="rounded-xl"
                            dir="ltr"
                        />
                        <Input
                            placeholder="اللغة (en_US / ar)"
                            value={testLang}
                            onChange={(e) => setTestLang(e.target.value)}
                            className="rounded-xl"
                            dir="ltr"
                        />
                        <Button
                            onClick={() => testMutation.mutate()}
                            disabled={!testPhone.trim() || testMutation.isPending}
                            className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold gap-2"
                        >
                            {testMutation.isPending ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                                <Send className="w-4 h-4" />
                            )}
                            إرسال تجربة
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}

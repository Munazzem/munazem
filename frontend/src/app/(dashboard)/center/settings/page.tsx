'use client';

import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
    Settings,
    Building2,
    Plus,
    Edit2,
    MapPin,
    Phone,
    GitBranch,
    Loader2,
    Lock,
    UploadCloud,
    Trash2,
    Image as ImageIcon,
    User,
    Mail,
    Save,
    Eye,
    EyeOff,
    ShieldCheck,
} from 'lucide-react';
import {
    fetchMyCenters,
    createBranch,
    updateCenter,
} from '@/lib/api/centers';
import { fetchMe, updateMe, changePassword } from '@/lib/api/auth';
import { useAuthStore } from '@/lib/store/auth.store';
import { ICenter } from '@/types/center.types';
import { BranchSwitcher } from '@/components/center/BranchSwitcher';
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

function compressLogoFile(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target?.result as string;
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const MAX = 400;
                let width = img.width;
                let height = img.height;
                if (width > height) {
                    if (width > MAX) {
                        height = Math.round((height * MAX) / width);
                        width = MAX;
                    }
                } else {
                    if (height > MAX) {
                        width = Math.round((width * MAX) / height);
                        height = MAX;
                    }
                }
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) return reject(new Error('تعذر معالجة الصورة'));
                ctx.clearRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                // Preserve transparency for PNG/WebP logos
                const mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
                resolve(canvas.toDataURL(mime, 0.88));
            };
            img.onerror = () => reject(new Error('ملف الصورة غير صالح'));
        };
        reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    });
}

export default function CenterSettingsPage() {
    const queryClient = useQueryClient();
    const { user: storeUser, token, login: loginStore } = useAuthStore();
    const isOwner = storeUser?.role === 'centerOwner' || storeUser?.role === 'superAdmin';

    // ── Branch / Center Edit Modal State ────────────────────────────────────
    const [isAddBranchOpen, setIsAddBranchOpen] = useState(false);
    const [editingCenter, setEditingCenter] = useState<ICenter | null>(null);
    const [branchName, setBranchName] = useState('');
    const [branchPhone, setBranchPhone] = useState('');
    const [branchAddress, setBranchAddress] = useState('');

    // ── Logo Upload State ───────────────────────────────────────────────────
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [logoPreview, setLogoPreview] = useState<string | null>(null);
    const [logoDirty, setLogoDirty] = useState(false);

    // ── Profile Form State ──────────────────────────────────────────────────
    const [profileName, setProfileName] = useState('');
    const [profilePhone, setProfilePhone] = useState('');
    const [profileEmail, setProfileEmail] = useState('');

    // ── Password Form State ─────────────────────────────────────────────────
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showCurrentPw, setShowCurrentPw] = useState(false);
    const [showNewPw, setShowNewPw] = useState(false);

    const { data: centers = [], isLoading } = useQuery<ICenter[]>({
        queryKey: ['center', 'my-centers'],
        queryFn: fetchMyCenters,
    });

    const { data: meData } = useQuery({
        queryKey: ['me', storeUser?.id],
        queryFn: fetchMe,
        enabled: !!storeUser?.id,
    });

    const mainCenter = centers.find((c) => !c.parentCenterId) || centers[0];
    const branches = centers.filter((c) => c.parentCenterId);

    useEffect(() => {
        if (mainCenter && !logoDirty) {
            setLogoPreview(mainCenter.logoUrl || null);
        }
    }, [mainCenter, logoDirty]);

    useEffect(() => {
        if (meData) {
            setProfileName(meData.name || '');
            setProfilePhone(meData.phone || '');
            setProfileEmail(meData.email || '');
        }
    }, [meData]);

    // ── Mutations ───────────────────────────────────────────────────────────
    const createBranchMutation = useMutation({
        mutationFn: createBranch,
        onSuccess: () => {
            toast.success('تم إنشاء الفرع الجديد بنجاح');
            queryClient.invalidateQueries({ queryKey: ['center', 'my-centers'] });
            handleCloseModal();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء إنشاء الفرع');
        },
    });

    const updateCenterMutation = useMutation({
        mutationFn: ({ id, data }: { id: string; data: any }) => updateCenter(id, data),
        onSuccess: (updated: any, variables) => {
            toast.success('تم تحديث بيانات السنتر بنجاح');
            queryClient.invalidateQueries({ queryKey: ['center', 'my-centers'] });
            if (mainCenter && variables.id === mainCenter._id && storeUser && token) {
                loginStore(
                    {
                        ...storeUser,
                        ...(variables.data.logoUrl !== undefined ? { logoUrl: variables.data.logoUrl } : {}),
                        ...(variables.data.name !== undefined ? { centerName: variables.data.name } : {}),
                    },
                    token
                );
            }
            setLogoDirty(false);
            handleCloseModal();
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء التحديث');
        },
    });

    const profileMutation = useMutation({
        mutationFn: updateMe,
        onSuccess: (updatedUser: any) => {
            toast.success('تم تحديث بيانات الحساب الشخصي بنجاح');
            if (storeUser && token && updatedUser) {
                loginStore({ ...storeUser, name: updatedUser.name || profileName }, token);
            }
            queryClient.invalidateQueries({ queryKey: ['me', storeUser?.id] });
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'حدث خطأ أثناء تحديث بيانات الحساب');
        },
    });

    const passwordMutation = useMutation({
        mutationFn: changePassword,
        onSuccess: () => {
            toast.success('تم تغيير كلمة المرور بنجاح');
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
        },
        onError: (err: any) => {
            toast.error(err.response?.data?.message || 'كلمة المرور الحالية غير صحيحة أو حدث خطأ');
        },
    });

    // ── Handlers ────────────────────────────────────────────────────────────
    const handleOpenAddBranch = () => {
        setEditingCenter(null);
        setBranchName('');
        setBranchPhone('');
        setBranchAddress('');
        setIsAddBranchOpen(true);
    };

    const handleOpenEdit = (center: ICenter) => {
        setEditingCenter(center);
        setBranchName(center.name);
        setBranchPhone(center.phone || '');
        setBranchAddress(center.address || '');
        setIsAddBranchOpen(true);
    };

    const handleCloseModal = () => {
        setIsAddBranchOpen(false);
        setEditingCenter(null);
    };

    const handleBranchSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!branchName.trim()) {
            toast.error('اسم السنتر أو الفرع مطلوب');
            return;
        }
        const payload = {
            name: branchName.trim(),
            phone: branchPhone.trim() || null,
            address: branchAddress.trim() || null,
        };
        if (editingCenter) {
            updateCenterMutation.mutate({ id: editingCenter._id, data: payload });
        } else {
            createBranchMutation.mutate(payload);
        }
    };

    const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            toast.error('يرجى اختيار ملف صورة صالح (PNG / JPG / WebP)');
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            toast.error('حجم الصورة يجب ألا يتجاوز 5 ميجابايت');
            return;
        }
        try {
            const compressed = await compressLogoFile(file);
            setLogoPreview(compressed);
            setLogoDirty(true);
        } catch (err: any) {
            toast.error(err?.message || 'تعذر قراءة الصورة');
        } finally {
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleSaveLogo = () => {
        if (!mainCenter) return;
        updateCenterMutation.mutate({
            id: mainCenter._id,
            data: { logoUrl: logoPreview },
        });
    };

    const handleRemoveLogo = () => {
        if (!mainCenter) return;
        setLogoPreview(null);
        setLogoDirty(false);
        updateCenterMutation.mutate({
            id: mainCenter._id,
            data: { logoUrl: null },
        });
    };

    const handleProfileSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (profileName.trim().length < 3) {
            toast.error('الاسم يجب أن يكون 3 أحرف على الأقل');
            return;
        }
        if (profilePhone.trim().length < 10) {
            toast.error('يرجى إدخال رقم هاتف صحيح');
            return;
        }
        profileMutation.mutate({
            name: profileName.trim(),
            phone: profilePhone.trim(),
            email: profileEmail.trim() || undefined,
        });
    };

    const handlePasswordSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!currentPassword) {
            toast.error('يرجى إدخال كلمة المرور الحالية');
            return;
        }
        if (newPassword.length < 6) {
            toast.error('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل');
            return;
        }
        if (newPassword !== confirmPassword) {
            toast.error('كلمة المرور الجديدة وتأكيدها غير متطابقتين');
            return;
        }
        passwordMutation.mutate({
            currentPassword,
            newPassword,
        });
    };

    return (
        <div className="space-y-6 pb-12" dir="rtl">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white/70 backdrop-blur-md p-4 sm:p-6 rounded-2xl border border-gray-100 shadow-sm">
                <div>
                    <h1 className="text-xl sm:text-2xl font-black text-gray-900 flex items-center gap-2">
                        <Settings className="h-6 w-6 text-primary shrink-0" />
                        <span>{isOwner ? 'إعدادات السنتر والحساب' : 'إعدادات الحساب والأمان'}</span>
                    </h1>
                    <p className="text-xs sm:text-sm text-gray-500 mt-1">
                        {isOwner
                            ? 'إدارة هوية ولوجو السنتر، الفروع، بيانات الحساب، وتعيين كلمة مرور جديدة.'
                            : 'تحديث بياناتك الشخصية وتغيير كلمة المرور الخاصة بحسابك.'}
                    </p>
                </div>
                {isOwner && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto shrink-0">
                        <BranchSwitcher />
                        <Button
                            onClick={handleOpenAddBranch}
                            className="bg-primary hover:bg-primary/95 text-white gap-2 rounded-xl shadow-md shadow-primary/20 font-bold text-xs sm:text-sm h-10 w-full sm:w-auto"
                        >
                            <Plus className="h-4 w-4 shrink-0" />
                            <span>إضافة فرع جديد</span>
                        </Button>
                    </div>
                )}
            </div>

            {/* 1. Main Center Profile + Logo Upload Card (Owner Only) */}
            {isOwner && mainCenter && (
                <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm space-y-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-4">
                            <div className="h-20 w-20 rounded-2xl bg-primary/5 text-primary font-black text-2xl flex items-center justify-center shrink-0 border-2 border-dashed border-primary/25 overflow-hidden">
                                {logoPreview ? (
                                    <img
                                        src={logoPreview}
                                        alt={mainCenter.name}
                                        className="w-full h-full object-contain p-1.5"
                                    />
                                ) : (
                                    <span>{mainCenter.name.charAt(0)}</span>
                                )}
                            </div>
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-xl font-black text-gray-900">{mainCenter.name}</h2>
                                    <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20 font-bold text-xs">
                                        السنتر الرئيسي
                                    </Badge>
                                </div>
                                <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500 mt-1.5">
                                    {mainCenter.phone && (
                                        <span className="flex items-center gap-1">
                                            <Phone className="h-3.5 w-3.5 text-primary" />
                                            {mainCenter.phone}
                                        </span>
                                    )}
                                    {mainCenter.address && (
                                        <span className="flex items-center gap-1">
                                            <MapPin className="h-3.5 w-3.5 text-primary" />
                                            {mainCenter.address}
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>

                        <Button
                            variant="outline"
                            onClick={() => handleOpenEdit(mainCenter)}
                            className="rounded-xl text-xs font-bold gap-1.5 self-start sm:self-auto"
                        >
                            <Edit2 className="h-3.5 w-3.5" />
                            تعديل بيانات السنتر
                        </Button>
                    </div>

                    {/* Logo Upload Bar */}
                    <div className="pt-5 border-t border-gray-100 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gray-50/70 p-4 rounded-xl border">
                        <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                <ImageIcon className="w-5 h-5" />
                            </div>
                            <div>
                                <h3 className="text-sm font-black text-gray-900">شعار (لوجو) السنتر</h3>
                                <p className="text-xs text-gray-500 mt-0.5">
                                    يظهر تلقائياً في القائمة الجانبية، كروت الطلاب الذكية، الفواتير، والتقارير المطبوعة.
                                </p>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={handleLogoFileChange}
                            />
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => fileInputRef.current?.click()}
                                className="rounded-xl text-xs font-bold gap-1.5 bg-white"
                            >
                                <UploadCloud className="w-4 h-4 text-primary" />
                                <span>{logoPreview ? 'تغيير اللوجو' : 'رفع لوجو'}</span>
                            </Button>

                            {logoDirty && (
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={handleSaveLogo}
                                    disabled={updateCenterMutation.isPending}
                                    className="rounded-xl text-xs font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                                >
                                    {updateCenterMutation.isPending ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                        <Save className="w-3.5 h-3.5" />
                                    )}
                                    <span>حفظ اللوجو</span>
                                </Button>
                            )}

                            {mainCenter.logoUrl && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={handleRemoveLogo}
                                    disabled={updateCenterMutation.isPending}
                                    className="rounded-xl text-xs font-bold gap-1 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>حذف</span>
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 2. Account Profile & Change Password Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Account Profile Card */}
                <form
                    onSubmit={handleProfileSubmit}
                    className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm space-y-4 flex flex-col justify-between"
                >
                    <div className="space-y-4">
                        <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100">
                            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                                <User className="w-4 h-4" />
                            </div>
                            <div>
                                <h3 className="text-base font-black text-gray-900">بيانات الحساب الشخصي</h3>
                                <p className="text-xs text-gray-500">الاسم ورقم الهاتف والبريد الإلكتروني لصاحب الحساب</p>
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1.5">الاسم الكامل</label>
                            <div className="relative">
                                <User className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    value={profileName}
                                    onChange={(e) => setProfileName(e.target.value)}
                                    placeholder="الاسم الكامل"
                                    className="pr-9 rounded-xl border-gray-200"
                                    required
                                />
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1.5">رقم الهاتف (لتسجيل الدخول)</label>
                            <div className="relative">
                                <Phone className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    value={profilePhone}
                                    onChange={(e) => setProfilePhone(e.target.value)}
                                    placeholder="01XXXXXXXXX"
                                    className="pr-9 rounded-xl border-gray-200 dir-ltr text-right"
                                    required
                                />
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1.5">البريد الإلكتروني (اختياري)</label>
                            <div className="relative">
                                <Mail className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    type="email"
                                    value={profileEmail}
                                    onChange={(e) => setProfileEmail(e.target.value)}
                                    placeholder="name@example.com"
                                    className="pr-9 rounded-xl border-gray-200 dir-ltr text-right"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="pt-2">
                        <Button
                            type="submit"
                            disabled={profileMutation.isPending}
                            className="w-full sm:w-auto bg-primary hover:bg-primary/95 text-white font-bold rounded-xl gap-2"
                        >
                            {profileMutation.isPending ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                                <Save className="w-4 h-4" />
                            )}
                            <span>حفظ بيانات الحساب</span>
                        </Button>
                    </div>
                </form>

                {/* Change Password Card */}
                <form
                    onSubmit={handlePasswordSubmit}
                    className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm space-y-4 flex flex-col justify-between"
                >
                    <div className="space-y-4">
                        <div className="flex items-center gap-2.5 pb-3 border-b border-gray-100">
                            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                                <Lock className="w-4 h-4" />
                            </div>
                            <div>
                                <h3 className="text-base font-black text-gray-900">الأمان وتعيين كلمة مرور جديدة</h3>
                                <p className="text-xs text-gray-500">قم بتحديث كلمة المرور بشكل دوري لحماية حساب السنتر</p>
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1.5">كلمة المرور الحالية *</label>
                            <div className="relative">
                                <Input
                                    type={showCurrentPw ? 'text' : 'password'}
                                    value={currentPassword}
                                    onChange={(e) => setCurrentPassword(e.target.value)}
                                    placeholder="أدخل كلمة المرور الحالية"
                                    className="pl-10 rounded-xl border-gray-200"
                                    required
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowCurrentPw(!showCurrentPw)}
                                    className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                >
                                    {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1.5">كلمة المرور الجديدة *</label>
                            <div className="relative">
                                <Input
                                    type={showNewPw ? 'text' : 'password'}
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                    placeholder="6 أحرف على الأقل"
                                    className="pl-10 rounded-xl border-gray-200"
                                    required
                                    minLength={6}
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowNewPw(!showNewPw)}
                                    className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                >
                                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                            </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1.5">تأكيد كلمة المرور الجديدة *</label>
                            <Input
                                type={showNewPw ? 'text' : 'password'}
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                placeholder="أعد كتابة كلمة المرور الجديدة"
                                className="rounded-xl border-gray-200"
                                required
                                minLength={6}
                            />
                        </div>
                    </div>

                    <div className="pt-2">
                        <Button
                            type="submit"
                            disabled={passwordMutation.isPending}
                            className="w-full sm:w-auto bg-gray-900 hover:bg-gray-800 text-white font-bold rounded-xl gap-2"
                        >
                            {passwordMutation.isPending ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                                <ShieldCheck className="w-4 h-4" />
                            )}
                            <span>تعيين كلمة المرور الجديدة</span>
                        </Button>
                    </div>
                </form>
            </div>

            {/* 3. Branches List (Owner Only) */}
            {isOwner && (
                <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm">
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                                <GitBranch className="h-5 w-5 text-primary" />
                                فروع السنتر ({branches.length})
                            </h3>
                            <p className="text-xs text-gray-500 mt-0.5">
                                كل فرع له طلابه ومشرفوه المستقلون مع إمكانية التبديل بينها من الشريط العلوي
                            </p>
                        </div>
                    </div>

                    {isLoading ? (
                        <div className="flex items-center justify-center py-12">
                            <Loader2 className="h-8 w-8 text-primary animate-spin" />
                        </div>
                    ) : branches.length === 0 ? (
                        <div className="py-12 text-center text-gray-400">
                            <Building2 className="h-10 w-10 text-gray-300 mx-auto mb-2" />
                            <p className="text-sm font-bold text-gray-600">لا توجد فروع مسجلة إضافية</p>
                            <p className="text-xs text-gray-400 mt-1">
                                إذا كان للسنتر فروع في مناطق أخرى يمكنك إضافتها هنا
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {branches.map((branch) => (
                                <div
                                    key={branch._id}
                                    className="bg-gray-50/60 p-4 rounded-xl border border-gray-200/80 flex items-center justify-between"
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="h-10 w-10 rounded-xl bg-white text-gray-700 font-bold flex items-center justify-center border border-gray-200 shadow-sm text-sm">
                                            <Building2 className="h-5 w-5 text-primary" />
                                        </div>
                                        <div>
                                            <h4 className="text-sm font-bold text-gray-900">{branch.name}</h4>
                                            <p className="text-xs text-gray-400 mt-0.5">{branch.address || 'بدون عنوان محدد'}</p>
                                        </div>
                                    </div>

                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => handleOpenEdit(branch)}
                                        className="h-8 px-2 text-xs font-bold text-gray-600 hover:text-primary rounded-lg"
                                    >
                                        <Edit2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Add / Edit Branch Dialog */}
            <Dialog open={isAddBranchOpen} onOpenChange={setIsAddBranchOpen}>
                <DialogContent className="sm:max-w-md text-right font-sans" dir="rtl">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-black text-gray-900">
                            {editingCenter ? 'تعديل بيانات السنتر / الفرع' : 'إضافة فرع جديد للسنتر'}
                        </DialogTitle>
                    </DialogHeader>

                    <form onSubmit={handleBranchSubmit} className="space-y-4 py-2">
                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">اسم الفرع / السنتر *</label>
                            <Input
                                value={branchName}
                                onChange={(e) => setBranchName(e.target.value)}
                                placeholder="مثال: فرع مدينة نصر، فرع الدقي..."
                                className="rounded-xl border-gray-200"
                                required
                            />
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">رقم الهاتف للفرع</label>
                            <Input
                                value={branchPhone}
                                onChange={(e) => setBranchPhone(e.target.value)}
                                placeholder="01XXXXXXXXX"
                                className="rounded-xl border-gray-200"
                            />
                        </div>

                        <div>
                            <label className="text-xs font-bold text-gray-700 block mb-1">العنوان أو المكان</label>
                            <Input
                                value={branchAddress}
                                onChange={(e) => setBranchAddress(e.target.value)}
                                placeholder="مثال: شارع مصطفى النحاس - عمارة 12"
                                className="rounded-xl border-gray-200"
                            />
                        </div>

                        <DialogFooter className="gap-2 pt-2 sm:justify-start">
                            <Button
                                type="submit"
                                disabled={createBranchMutation.isPending || updateCenterMutation.isPending}
                                className="bg-primary hover:bg-primary/95 text-white font-bold rounded-xl"
                            >
                                {(createBranchMutation.isPending || updateCenterMutation.isPending) && (
                                    <Loader2 className="h-4 w-4 animate-spin ml-2" />
                                )}
                                {editingCenter ? 'حفظ التعديلات' : 'إضافة الفرع'}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={handleCloseModal}
                                className="rounded-xl"
                            >
                                إلغاء
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}

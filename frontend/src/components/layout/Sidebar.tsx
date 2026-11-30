'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { 
    LayoutDashboard, 
    Users, 
    CalendarCheck, 
    BookOpen, 
    Wallet, 
    Settings,
    LogOut,
    GraduationCap,
    ClipboardList,
    FileText,
    ShieldCheck,
    AlertTriangle,
    Building2,
    BarChart3,
    Activity,
    Bot,
    CreditCard,
    UserCheck,
    MessageSquare,
    Cloud,
    Inbox,
    FolderUp,
    HelpCircle,
    Smartphone,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/lib/store/auth.store';
import { useUIStore } from '@/lib/store/ui.store';
import { QK } from '@/lib/query-keys';
import { fetchInquiryCounts } from '@/lib/api/inquiries';
import { fetchTeacherCloudConfig } from '@/lib/api/whatsapp-cloud';

const getNavItems = (role?: string, permissions?: any, whatsappCloudEnabled = false, studentFilesEnabled = false) => {
    if (role === 'superAdmin') {
        return [
            { name: 'لوحة التحكم',   href: '/admin',          icon: LayoutDashboard },
            { name: 'المعلمون',       href: '/admin/tenants',  icon: Building2       },
            { name: 'سجل الأخطاء',   href: '/admin/errors',   icon: AlertTriangle   },
            { name: 'سجل النشاط',    href: '/admin/activity', icon: Activity        },
            { name: 'مراقبة الرسائل', href: '/admin/monitoring', icon: Bot      },
            { name: 'الاشتراكات',    href: '/dashboard/subscriptions', icon: BarChart3 },
            { name: 'إدارة المستخدمين', href: '/dashboard/users', icon: Users       },
            { name: 'قوالب الواتساب', href: '/admin/settings/templates', icon: FileText },
            { name: 'واتساب الرسمي (Cloud)', href: '/admin/whatsapp-cloud', icon: Cloud },
            { name: 'رفع ملفات الطلاب (R2)', href: '/admin/student-files', icon: FolderUp },
            { name: 'إصدار التطبيق', href: '/admin/mobile-app', icon: Smartphone },
            { name: 'الإعدادات',     href: '/dashboard/settings', icon: Settings    },
        ];
    }

    if (role === 'centerOwner') {
        return [
            { name: 'لوحة تحكم السنتر',   href: '/center',                  icon: LayoutDashboard },
            { name: 'المعلمون',           href: '/center/teachers',         icon: GraduationCap   },
            { name: 'الباكيدجات',         href: '/center/packages',         icon: BookOpen        },
            { name: 'الحصص الدراسية',     href: '/center/groups',           icon: Users           },
            { name: 'دليل الطلاب',        href: '/center/students',         icon: UserCheck       },
            { name: 'شئون الطلاب',        href: '/center/students/affairs', icon: AlertTriangle   },
            { name: 'الكارت الذكي',        href: '/center/cards',            icon: CreditCard      },
            { name: 'الامتحانات',         href: '/exams',                   icon: FileText        },
            { name: 'الحضور والغياب',     href: '/center/attendance',       icon: CalendarCheck   },
            { name: 'رسائل أولياء الأمور', href: '/center/messages',         icon: MessageSquare   },
            { name: 'التقارير الشاملة',   href: '/center/reports',          icon: BarChart3       },
            { name: 'المشرفين',           href: '/center/supervisors',      icon: ShieldCheck     },
            { name: 'الماليات والحسابات',  href: '/center/financials',       icon: Wallet          },
            { name: 'إعدادات السنتر',     href: '/center/settings',         icon: Settings        },
        ];
    }

    if (role === 'centerSupervisor') {
        const items: any[] = [
            { name: 'لوحة تحكم السنتر',   href: '/center',          icon: LayoutDashboard },
        ];
        if (permissions?.canManageTeachers) {
            items.push({ name: 'المعلمون', href: '/center/teachers', icon: GraduationCap });
        }
        if (permissions?.canManagePackages) {
            items.push({ name: 'الباكيدجات', href: '/center/packages', icon: BookOpen });
        }
        items.push({ name: 'الحصص الدراسية', href: '/center/groups', icon: Users });
        items.push({ name: 'دليل الطلاب', href: '/center/students', icon: UserCheck });
        if (permissions?.canManageAffairs || permissions?.canManageStudents) {
            items.push({ name: 'شئون الطلاب', href: '/center/students/affairs', icon: AlertTriangle });
        }
        if (permissions?.canManageStudents) {
            items.push({ name: 'الكارت الذكي', href: '/center/cards', icon: CreditCard });
        }
        if (permissions?.canCreateExams) {
            items.push({ name: 'الامتحانات', href: '/exams', icon: FileText });
        }
        if (permissions?.canViewAttendance || permissions?.canTakeAttendance) {
            items.push({ name: 'الحضور والغياب', href: '/center/attendance', icon: CalendarCheck });
        }
        if (permissions?.canSendNotifications !== false) {
            items.push({ name: 'رسائل أولياء الأمور', href: '/center/messages', icon: MessageSquare });
        }
        if (permissions?.canViewFinancials || permissions?.canViewAttendance || permissions?.canViewReports) {
            items.push({ name: 'التقارير', href: '/center/reports', icon: BarChart3 });
        }
        if (
            permissions?.canViewFinancials ||
            permissions?.canViewOwnTreasury ||
            permissions?.canViewAllFinancials ||
            permissions?.canRecordPayments
        ) {
            items.push({ name: 'الماليات والخزنة', href: '/center/financials', icon: Wallet });
        }
        items.push({ name: 'إعدادات الحساب', href: '/center/settings', icon: Settings });
        return items;
    }

    const base = [
        { name: 'لوحة التحكم',       href: '/dashboard',           icon: LayoutDashboard },
        { name: 'المجموعات الدراسية', href: '/groups',              icon: GraduationCap   },
        { name: 'إدارة الطلاب',      href: '/students',            icon: Users           },
        { name: 'شئون الطلاب',       href: '/students/affairs', icon: AlertTriangle },
        { name: 'الحصص والغياب',     href: '/sessions',            icon: CalendarCheck   },
        { name: 'الكارت الذكي',      href: '/smart-card',          icon: CreditCard      },
        { name: 'الامتحانات',        href: '/exams',               icon: ClipboardList   },
        { name: 'الماليات',          href: '/dashboard/payments',  icon: Wallet          },
        { name: 'المتجر والمذكرات',  href: '/dashboard/notebooks', icon: BookOpen        },
        { name: 'التقارير',          href: '/reports',             icon: FileText        },
        { name: 'الإعدادات',         href: '/dashboard/settings',  icon: Settings        },
    ];

    // Teacher gets extra links: Student Files, Student Inquiries, Parent Messages, Parent Inquiries, WhatsApp Cloud (ONLY if enabled by SuperAdmin), and Assistants Management
    if (role === 'teacher') {
        const teacherExtras = [
            ...(studentFilesEnabled
                ? [{ name: 'ملفات ورسائل الطلاب', href: '/student-files', icon: FolderUp }]
                : []),
            { name: 'استفسارات الطلاب',        href: '/student-inquiries', icon: HelpCircle    },
            { name: 'رسائل أولياء الأمور',     href: '/messages',          icon: MessageSquare },
            { name: 'استفسارات أولياء الأمور', href: '/inquiries',         icon: Inbox         },
            ...(whatsappCloudEnabled
                ? [{ name: 'واتساب الرسمي (Cloud)', href: '/whatsapp-cloud', icon: Cloud }]
                : []),
            { name: 'المساعدين',               href: '/assistants',        icon: ShieldCheck   },
        ];
        base.splice(8, 0, ...teacherExtras);
    }

    // Assistant gets Parent & Student Inquiries only when canManageInquiries === true
    if (role === 'assistant' && permissions?.canManageInquiries === true) {
        base.splice(8, 0,
            { name: 'استفسارات الطلاب',        href: '/student-inquiries', icon: HelpCircle },
            { name: 'استفسارات أولياء الأمور', href: '/inquiries',         icon: Inbox      }
        );
    }

    // Assistant permissions filter
    if (role === 'assistant' && permissions) {
        return base.filter((item) => {
            if ((item.href === '/inquiries' || item.href === '/student-inquiries') && permissions.canManageInquiries !== true) return false;
            if (item.href === '/dashboard/payments' && permissions.canViewFinancials === false && permissions.canRecordPayments === false) return false;
            if (item.href === '/reports' && permissions.canViewFinancials === false) return false;
            if (item.href === '/groups' && permissions.canManageGroups === false) return false;
            if (item.href === '/dashboard/notebooks' && permissions.canManageNotebooks === false) return false;
            if (item.href === '/exams' && permissions.canCreateExams === false && permissions.canGradeExams === false) return false;
            if (item.href === '/sessions' && permissions.canTakeAttendance === false && permissions.canViewAttendance === false && permissions.canManageSessions === false) return false;
            if (item.href === '/students' && permissions.canManageStudents === false) return false;
            if (item.href === '/smart-card' && permissions.canManageStudents === false) return false;
            return true;
        });
    }

    return base;
};

export function Sidebar() {
    const pathname = usePathname();
    const user = useAuthStore((state) => state.user);
    const logout = useAuthStore((state) => state.logout);
    const { isSidebarOpen, setSidebarOpen } = useUIStore();
    const [isMounted, setIsMounted] = useState(false);

    useEffect(() => {
        // eslint-disable-next-line
        setIsMounted(true);
    }, []);

    const activePermissions =
        user?.role === 'centerSupervisor' ? user?.supervisorPermissions : user?.assistantPermissions;

    // Only check WhatsApp Cloud access for teachers so the link stays hidden unless enabled by SuperAdmin
    const { data: teacherCloudConfig } = useQuery({
        queryKey: ['whatsapp-cloud', 'teacher-config', user?.id],
        queryFn: fetchTeacherCloudConfig,
        enabled: isMounted && user?.role === 'teacher' && Boolean(user?.id),
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: false,
    });

    const navItems = getNavItems(
        user?.role,
        activePermissions,
        teacherCloudConfig?.enabledByAdmin === true,
        Boolean((user as any)?.features?.studentFilesEnabled)
    );

    // Fetch open inquiry counts only in standalone Teacher / permitted Assistant mode (never in Center mode)
    const canAccessInquiries =
        isMounted &&
        (user?.role === 'teacher' ||
            (user?.role === 'assistant' && user?.assistantPermissions?.canManageInquiries === true));

    const { data: inquiryCounts } = useQuery({
        queryKey: QK.inquiries.counts,
        queryFn: () => fetchInquiryCounts(),
        enabled: canAccessInquiries,
        staleTime: 60_000,
        refetchOnWindowFocus: false,
    });

    const openParentInquiriesBadge = inquiryCounts?.parentOpen ?? (
        user?.role === 'assistant'
            ? (inquiryCounts?.assistantOpen ?? 0)
            : (inquiryCounts?.totalOpen ?? 0)
    );
    const openStudentInquiriesBadge = inquiryCounts?.studentOpen ?? 0;

    const handleLogout = () => {
        logout();
        window.location.href = '/login'; // Force full reload to clear all states
    };

    if (!isMounted) {
        return (
            <aside className="hidden sm:flex fixed right-0 top-0 z-40 h-[100dvh] w-64 glass-panel flex-col">
                <div className="flex h-16 items-center justify-center border-b border-gray-100 px-6">
                    <div className="flex items-center gap-2">
                        <div className="w-8 h-8 bg-gray-200 rounded-lg animate-pulse" />
                        <div className="h-6 w-16 bg-gray-200 rounded animate-pulse" />
                    </div>
                </div>
                <div className="flex-1 py-4 px-3 space-y-2 mt-2">
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                        <div key={i} className="h-10 w-full bg-gray-50 rounded-lg animate-pulse" />
                    ))}
                </div>
            </aside>
        );
    }

    return (
        <>
            {/* Mobile Overlay */}
            {isSidebarOpen && (
                <div 
                    className="fixed inset-0 z-30 bg-black/20 backdrop-blur-sm sm:hidden"
                    onClick={() => setSidebarOpen(false)}
                />
            )}
            
            <aside 
                className={cn(
                    "fixed right-0 top-0 z-40 h-[100dvh] w-64 glass-panel flex flex-col overflow-hidden transition-transform duration-300 ease-in-out sm:translate-x-0",
                    isSidebarOpen ? "translate-x-0" : "translate-x-full"
                )}
            >
                {/* Logo Area */}
            <div className="flex h-16 items-center justify-center border-b border-gray-100 px-6">
                <Link href={user?.role === 'centerOwner' || user?.role === 'centerSupervisor' ? '/center' : user?.role === 'superAdmin' ? '/admin' : '/dashboard'} className="flex items-center gap-2 max-w-full overflow-hidden">
                    {user?.logoUrl ? (
                        <div className="w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center bg-white border border-gray-100 shrink-0 shadow-sm">
                             <img src={user.logoUrl} alt="Center Logo" className="w-full h-full object-contain" />
                        </div>
                    ) : (
                        <div className="w-9 h-9 rounded-lg overflow-hidden flex items-center justify-center bg-white border border-gray-100 shrink-0 shadow-sm">
                            <img src="/logo.png" alt="Monazem Logo" className="w-full h-full object-contain" />
                        </div>
                    )}
                    <span className="text-lg font-extrabold text-primary tracking-tight truncate">
                         {user?.centerName || 'مُنظِّم'}
                    </span>
                </Link>
            </div>

            {/* Navigation Links */}
            <div className="flex-1 overflow-y-auto min-h-0 py-4 px-3 space-y-1">
                {navItems.map((item) => {
                    const isActive =
                        item.href === '/students'
                            ? pathname === '/students' ||
                              (pathname.startsWith('/students/') && !pathname.startsWith('/students/affairs'))
                            : item.href === '/center/students'
                            ? pathname === '/center/students' ||
                              (pathname.startsWith('/center/students/') &&
                                  !pathname.startsWith('/center/students/affairs'))
                            : pathname === item.href || pathname.startsWith(`${item.href}/`);
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            className={cn(
                                "flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold transition-all duration-300 relative group overflow-hidden",
                                isActive 
                                    ? "text-primary shadow-sm" 
                                    : "text-gray-500 hover:bg-gray-50/50 hover:text-gray-900"
                            )}
                            onClick={() => setSidebarOpen(false)}
                        >
                            {isActive && (
                                <div className="absolute inset-0 bg-gradient-to-l from-primary/10 to-transparent -z-10 rounded-xl"></div>
                            )}
                            <div className={cn(
                                "absolute right-0 top-1/2 -translate-y-1/2 w-1 h-0 bg-primary rounded-l-full transition-all duration-300",
                                isActive ? "h-3/5" : "group-hover:h-2"
                            )}></div>
                            <item.icon className={cn("h-5 w-5 shrink-0", isActive ? "text-primary" : "text-gray-400")} />
                            <span className="truncate">{item.name}</span>
                            {item.href === '/inquiries' && openParentInquiriesBadge > 0 && (
                                <span className="mr-auto inline-flex items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[11px] font-bold text-white min-w-[20px]">
                                    {openParentInquiriesBadge > 99 ? '99+' : openParentInquiriesBadge}
                                </span>
                            )}
                            {item.href === '/student-inquiries' && openStudentInquiriesBadge > 0 && (
                                <span className="mr-auto inline-flex items-center justify-center rounded-full bg-sky-500 px-1.5 py-0.5 text-[11px] font-bold text-white min-w-[20px]">
                                    {openStudentInquiriesBadge > 99 ? '99+' : openStudentInquiriesBadge}
                                </span>
                            )}
                        </Link>
                    );
                })}
            </div>

            {/* Bottom Actions */}
            <div className="border-t border-gray-100 p-4">
                <button 
                    onClick={handleLogout}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 transition-colors"
                >
                    <LogOut className="h-5 w-5" />
                    تسجيل الخروج
                </button>
            </div>
            </aside>
        </>
    );
}

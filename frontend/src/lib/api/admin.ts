import { apiClient } from './axios';
import type {
    AdminStats,
    GrowthDataPoint,
    AdminTenant,
    TenantDetail,
    AdminErrorLog,
    Paginated,
    ServerHealth,
    ActivityLogEntry,
} from '@/types/admin.types';

export type {
    AdminStats,
    GrowthDataPoint,
    AdminTenant,
    TenantDetail,
    AdminErrorLog,
    Paginated,
    ServerHealth,
    ActivityLogEntry,
};

// ── API Functions ──────────────────────────────────────────────────

export const fetchAdminStats = async (): Promise<AdminStats> => {
    const res = await apiClient.get('/admin/stats');
    return (res as any).data;
};

export const fetchGrowthData = async (): Promise<GrowthDataPoint[]> => {
    const res = await apiClient.get('/admin/growth');
    return (res as any).data;
};

export const fetchTenants = async (params?: {
    page?: number; limit?: number; search?: string; status?: string; role?: string;
}): Promise<Paginated<AdminTenant>> => {
    const q = new URLSearchParams();
    if (params?.page)   q.set('page',   String(params.page));
    if (params?.limit)  q.set('limit',  String(params.limit));
    if (params?.search) q.set('search', params.search);
    if (params?.status) q.set('status', params.status);
    if (params?.role)   q.set('role',   params.role);
    const res = await apiClient.get(`/admin/tenants?${q.toString()}`);
    return (res as any).data;
};

export const fetchTenantDetail = async (id: string): Promise<TenantDetail> => {
    const res = await apiClient.get(`/admin/tenants/${id}`);
    return (res as any).data;
};

export const addSubscription = async (id: string, data: { planTier: string; durationMonths: number; paymentMethod?: string; promoCode?: string }): Promise<any> => {
    const res = await apiClient.post(`/admin/tenants/${id}/subscription`, data);
    return (res as any).data;
};

export const suspendTenant = async (id: string): Promise<void> => {
    await apiClient.post(`/admin/tenants/${id}/suspend`);
};

export const activateTenant = async (id: string): Promise<void> => {
    await apiClient.post(`/admin/tenants/${id}/activate`);
};

export const updateTenant = async (tenantId: string, payload: {
    name?: string;
    phone?: string;
    stages?: string[];
    subject?: string;
    centerName?: string;
    features?: { homeworkTracking?: boolean };
}) => {
    const res = await apiClient.patch(`/admin/tenants/${tenantId}`, payload);
    return (res as any).data;
};

export const fetchAdminErrors = async (params?: {
    page?: number; limit?: number; level?: string;
}): Promise<Paginated<AdminErrorLog>> => {
    const q = new URLSearchParams();
    if (params?.page)  q.set('page',  String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.level) q.set('level', params.level);
    const res = await apiClient.get(`/admin/errors?${q.toString()}`);
    return (res as any).data;
};

export const fetchAdminHealth = async (): Promise<ServerHealth> => {
    const res = await apiClient.get('/admin/health');
    return (res as any).data;
};

// ── Activity Feed ──────────────────────────────────────────────────

export const fetchActivityFeed = async (params?: {
    page?: number; limit?: number; event?: string; tenantId?: string;
}): Promise<Paginated<ActivityLogEntry>> => {
    const q = new URLSearchParams();
    if (params?.page)     q.set('page',     String(params.page));
    if (params?.limit)    q.set('limit',    String(params.limit));
    if (params?.event)    q.set('event',    params.event);
    if (params?.tenantId) q.set('tenantId', params.tenantId);
    const res = await apiClient.get(`/admin/activity?${q.toString()}`);
    return (res as any).data;
};

// ── Platform Settings (Dynamic Pricing) ───────────────────────────

export const fetchPlatformSettings = async (): Promise<Record<string, number>> => {
    const res = await apiClient.get('/admin/platform-settings');
    return (res as any).data;
};

export const updatePlanPrices = async (prices: Record<string, number>): Promise<Record<string, number>> => {
    const res = await apiClient.patch('/admin/platform-settings/plan-prices', { prices });
    return (res as any).data;
};

// ── PROMO CODES ───────────────────────────────────────────────────────

export interface PromoCode {
    _id: string;
    code: string;
    discountPercentage: number;
    maxUses?: number;
    usedCount: number;
    expiresAt?: string;
    isActive: boolean;
    createdAt: string;
}

export const fetchPromoCodes = async (): Promise<PromoCode[]> => {
    const res = await apiClient.get('/admin/promo-codes');
    return (res as any).data;
};

export const createPromoCode = async (data: { code: string; discountPercentage: number; maxUses?: number; expiresAt?: string }): Promise<PromoCode> => {
    const res = await apiClient.post('/admin/promo-codes', data);
    return (res as any).data;
};

export const togglePromoCode = async (id: string): Promise<PromoCode> => {
    const res = await apiClient.patch(`/admin/promo-codes/${id}/toggle`);
    return (res as any).data;
};

export const deletePromoCode = async (id: string): Promise<void> => {
    await apiClient.delete(`/admin/promo-codes/${id}`);
};

// ── ANNOUNCEMENTS ─────────────────────────────────────────────────────

export interface Announcement {
    _id: string;
    title: string;
    content: string;
    type: 'info' | 'warning' | 'success';
    isActive: boolean;
    expiresAt?: string;
    createdAt: string;
}

export const fetchAnnouncements = async (): Promise<Announcement[]> => {
    const res = await apiClient.get('/admin/announcements');
    return (res as any).data;
};

export const fetchActiveAnnouncements = async (): Promise<Announcement[]> => {
    const res = await apiClient.get('/admin/announcements/active');
    return (res as any).data;
};

export const createAnnouncement = async (data: { title: string; content: string; type: 'info' | 'warning' | 'success'; expiresAt?: string }): Promise<Announcement> => {
    const res = await apiClient.post('/admin/announcements', data);
    return (res as any).data;
};

export const toggleAnnouncement = async (id: string): Promise<Announcement> => {
    const res = await apiClient.patch(`/admin/announcements/${id}/toggle`);
    return (res as any).data;
};

export const deleteAnnouncement = async (id: string): Promise<void> => {
    await apiClient.delete(`/admin/announcements/${id}`);
};

// ── QUEUES DIAGNOSIS ────────────────────────────────────

// ── MONITORING & WHATSAPP ────────────────────────────────────

export const fetchMonitoringStats = async (): Promise<any> => {
    const res = await apiClient.get('/admin/monitoring/stats');
    return (res as any).data;
};

export const fetchMonitoringMessages = async (params?: {
    page?: number; limit?: number; teacherId?: string; status?: string; search?: string;
}): Promise<any> => {
    const q = new URLSearchParams();
    if (params?.page)      q.set('page',      String(params.page));
    if (params?.limit)     q.set('limit',     String(params.limit));
    if (params?.teacherId) q.set('teacherId', params.teacherId);
    if (params?.status)    q.set('status',    params.status);
    if (params?.search)    q.set('search',    params.search);
    const qs = q.toString();
    const res = await apiClient.get(`/admin/monitoring/messages${qs ? `?${qs}` : ''}`);
    return (res as any).data;
};

export const fetchMonitoringConnections = async (): Promise<any> => {
    const res = await apiClient.get('/admin/monitoring/whatsapp-connections');
    return (res as any).data;
};

export const fetchMonitoringTeacherStats = async (month?: string): Promise<any> => {
    const q = new URLSearchParams();
    if (month) q.set('month', month);
    const qs = q.toString();
    const res = await apiClient.get(`/admin/monitoring/teacher-stats${qs ? `?${qs}` : ''}`);
    return (res as any).data;
};

export const triggerWeeklyReport = async (teacherId?: string): Promise<any> => {
    const res = await apiClient.post('/admin/test-automation', { type: 'weekly_report', teacherId });
    return (res as any).data;
};

export const fetchWhatsAppQueueStatus = async (filters?: { phone?: string; teacherId?: string }): Promise<any> => {
    const q = new URLSearchParams();
    if (filters?.phone)     q.set('phone',     filters.phone);
    if (filters?.teacherId) q.set('teacherId', filters.teacherId);
    const qs = q.toString();
    const res = await apiClient.get(`/admin/queues/whatsapp${qs ? `?${qs}` : ''}`);
    return (res as any).data;
};



export const retryAllFailedWhatsAppJobs = async (): Promise<{ retried: number }> => {
    const res = await apiClient.post('/admin/queues/whatsapp/retry-all');
    return (res as any).data;
};

export const clearAllFailedWhatsAppJobs = async (): Promise<{ cleared: number }> => {
    const res = await apiClient.delete('/admin/queues/whatsapp/failed');
    return (res as any).data;
};

// ── MOBILE APP VERSION & FORCE UPDATE ────────────────────────────────────────

export interface MobileAppConfig {
    latestVersion: string;
    minVersion: string;
    forceUpdate: boolean;
    updateTitle: string;
    updateMessage: string;
    androidUpdateUrl: string;
    iosUpdateUrl: string;
}

export const fetchMobileAppConfig = async (): Promise<MobileAppConfig> => {
    const res = await apiClient.get('/admin/platform-settings/mobile-app');
    return (res as any).data;
};

export const updateMobileAppConfig = async (data: Partial<MobileAppConfig>): Promise<MobileAppConfig> => {
    const res = await apiClient.patch('/admin/platform-settings/mobile-app', data);
    return (res as any).data;
};

// ── R2 STORAGE USAGE ANALYTICS ───────────────────────────────────────────────

export interface TeacherStorageItem {
    teacherId: string;
    name: string;
    phone: string;
    subject: string;
    studentFilesEnabled: boolean;
    totalBytes: number;
    totalMB: number;
    pdfCount: number;
    imageCount: number;
    audioCount: number;
}

export interface StorageUsageResponse {
    summary: {
        totalBytes: number;
        totalMB: number;
        totalGB: number;
        totalPdfs: number;
        totalImages: number;
        totalAudios: number;
        teachersWithFiles: number;
    };
    teachers: TeacherStorageItem[];
}

export const fetchStorageUsage = async (): Promise<StorageUsageResponse> => {
    const res = await apiClient.get('/admin/storage-usage');
    return (res as any).data;
};

export const toggleTeacherStudentFilesAccess = async (
    teacherId: string,
    enabled: boolean
): Promise<{ teacherId: string; studentFilesEnabled: boolean }> => {
    const res = await apiClient.patch(`/admin/tenants/${teacherId}/student-files-access`, {
        enabled,
    });
    return (res as any).data;
};

// ── SETTINGS ──────────────────────────────────────────

export const fetchWhatsAppTemplates = async (): Promise<{ session_absent: string[]; exam_result: string[] }> => {
    const res = await apiClient.get('/admin/settings/whatsapp-templates');
    return (res as any).data;
};

export const updateWhatsAppTemplates = async (templates: { session_absent: string[]; exam_result: string[] }): Promise<any> => {
    const res = await apiClient.patch('/admin/settings/whatsapp-templates', templates);
    return (res as any).data;
};

// ── PRESENCE & LIVE MONITORING ────────────────────────

export interface ActiveUserSession {
    userId: string;
    name: string;
    role: string;
    phone?: string;
    teacherId?: string | null;
    teacherName?: string | null;
    centerName?: string | null;
    currentRoute?: string;
    ip?: string;
    userAgent?: string;
    lastActiveAt: string;
}

export const fetchActiveUsers = async (): Promise<{ activeUsers: ActiveUserSession[]; totalActive: number }> => {
    const res = await apiClient.get('/admin/presence/active-users');
    return (res as any).data;
};

export const sendPresenceHeartbeat = async (data?: { currentRoute?: string }): Promise<{ status: string }> => {
    const res = await apiClient.post('/auth/heartbeat', data || {});
    return (res as any).data;
};

// ── TENANT SEPARATE LOGS & DELETION ───────────────────

export const fetchTenantActivity = async (tenantId: string, params?: {
    page?: number; limit?: number; event?: string;
}): Promise<Paginated<ActivityLogEntry> & { teacher?: { id: string; name: string; centerName?: string } }> => {
    const q = new URLSearchParams();
    if (params?.page)  q.set('page',  String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.event) q.set('event', params.event);
    const qs = q.toString();
    const res = await apiClient.get(`/admin/tenants/${tenantId}/activity${qs ? `?${qs}` : ''}`);
    return (res as any).data;
};

export interface TenantDeletionImpact {
    teacher: {
        id: string;
        name: string;
        phone: string;
        role: string;
        centerName?: string;
        createdAt: string;
    };
    counts: {
        studentsCount: number;
        assistantsCount: number;
        groupsCount: number;
        sessionsCount: number;
        attendancesCount: number;
        transactionsCount: number;
        examsCount: number;
        cardsCount: number;
        subscriptionsCount: number;
    };
}

export const fetchTenantDeletionImpact = async (tenantId: string): Promise<TenantDeletionImpact> => {
    const res = await apiClient.get(`/admin/tenants/${tenantId}/deletion-impact`);
    return (res as any).data;
};

export const deleteTenant = async (tenantId: string, options: { permanent?: boolean }): Promise<{ success: boolean; mode: string; message: string }> => {
    const q = new URLSearchParams();
    if (options.permanent) q.set('permanent', 'true');
    const qs = q.toString();
    const res = await apiClient.delete(`/admin/tenants/${tenantId}${qs ? `?${qs}` : ''}`);
    return (res as any).data;
};


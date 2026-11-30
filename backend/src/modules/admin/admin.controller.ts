import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { AdminService }    from './admin.service.js';
import { authenticate }    from '../../middlewares/auth.middleware.js';
import { authorizeRoles }  from '../../middlewares/roles.middleware.js';
import { SuccessResponse }  from '../../common/utils/response/success.responce.js';
import { NotFoundException } from '../../common/utils/response/error.responce.js';
import { UserRole } from '../../common/enums/enum.service.js';
import { ErrorLogModel } from '../../database/models/error-log.model.js';
import { SubscriptionService } from '../subscriptions/subscriptions.service.js';

import { generateWeeklyReports } from './../automation/automation.service.js';

import { validate } from '../../middlewares/validate.middleware.js';
import { updateTenantSchema } from '../../validation/user.validation.js';

const adminRouter = Router();

// All admin routes require authentication
adminRouter.use(authenticate);

// ── Public (any authenticated user) ────────────────────────────────
// Active announcements are displayed to ALL users (teachers, assistants, superAdmin)
adminRouter.get('/announcements/active', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getActiveAnnouncements();
        return SuccessResponse({ res, data, message: 'تم استرجاع الإشعارات النشطة' });
    } catch (error) { next(error); }
});

// Everything below requires superAdmin role
adminRouter.use(authorizeRoles(UserRole.superAdmin));

// ── POST /admin/test-automation ──────────────────────────────────────
// Trigger automation manually — requires superAdmin authentication.
adminRouter.post('/test-automation', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { type, teacherId } = req.body;
        if (type === 'weekly_report') await generateWeeklyReports(teacherId, true);
        else return next(new Error('Invalid type. Use "weekly_report"'));
        
        return SuccessResponse({ res, data: null, message: `Automation ${type} triggered successfully` });
    } catch (error) { next(error); }
});

// ── GET /admin/stats ─────────────────────────────────────────────────
adminRouter.get('/stats', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getOverviewStats();
        return SuccessResponse({ res, data, message: 'Platform stats fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/growth ────────────────────────────────────────────────
adminRouter.get('/growth', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getGrowthData();
        return SuccessResponse({ res, data, message: 'Growth data fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/tenants ───────────────────────────────────────────────
adminRouter.get('/tenants', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { page, limit, search, status, role } = req.query as Record<string, string>;
        const data = await AdminService.getAllTenants({
            page:  page  ? parseInt(page)  : 1,
            limit: limit ? parseInt(limit) : 20,
            ...(search ? { search } : {}),
            ...(status ? { status } : {}),
            ...(role   ? { role }   : {}),
        });
        return SuccessResponse({ res, data, message: 'Tenants fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/tenants/:id ───────────────────────────────────────────
adminRouter.get('/tenants/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getTenantDetail(req.params['id'] as string);
        if (!data) throw NotFoundException({ message: 'Teacher not found' });
        return SuccessResponse({ res, data, message: 'Tenant detail fetched successfully' });
    } catch (error) { next(error); }
});

// ── PATCH /admin/tenants/:id ─────────────────────────────────────────
adminRouter.patch('/tenants/:id', validate(updateTenantSchema), async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.updateTenant(req.params['id'] as string, req.body);
        return SuccessResponse({ res, data, message: 'Teacher updated successfully' });
    } catch (error) { next(error); }
});

// ── POST /admin/tenants/:id/suspend ─────────────────────────────────
adminRouter.post('/tenants/:id/suspend', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.setTenantStatus(req.params['id'] as string, false);
        if (!data) throw NotFoundException({ message: 'Teacher not found' });
        return SuccessResponse({ res, data, message: 'Account suspended successfully' });
    } catch (error) { next(error); }
});

// ── POST /admin/tenants/:id/activate ────────────────────────────────
adminRouter.post('/tenants/:id/activate', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.setTenantStatus(req.params['id'] as string, true);
        if (!data) throw NotFoundException({ message: 'Teacher not found' });
        return SuccessResponse({ res, data, message: 'Account activated successfully' });
    } catch (error) { next(error); }
});

// ── POST /admin/tenants/:id/subscription ────────────────────────────
adminRouter.post('/tenants/:id/subscription', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { planTier, durationMonths, isFreeTrial, studentsCount, paymentMethod, promoCode } = req.body;
        const data = await SubscriptionService.createSubscription(req.params['id'] as string, { planTier, durationMonths, isFreeTrial, studentsCount, paymentMethod, promoCode });
        return SuccessResponse({ res, data, message: 'تم إضافة الاشتراك بنجاح' });
    } catch (error) { next(error); }
});

// ── GET /admin/tenants/:id/activity ──────────────────────────────────
adminRouter.get('/tenants/:id/activity', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { page, limit, event } = req.query as Record<string, string>;
        const data = await AdminService.getTenantActivity(req.params['id'] as string, {
            page:  page  ? parseInt(page)  : 1,
            limit: limit ? parseInt(limit) : 25,
            ...(event ? { event } : {}),
        });
        return SuccessResponse({ res, data, message: 'Teacher activity logs fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/tenants/:id/deletion-impact ───────────────────────────
adminRouter.get('/tenants/:id/deletion-impact', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getTenantDeletionImpact(req.params['id'] as string);
        return SuccessResponse({ res, data, message: 'Tenant deletion impact analysis fetched' });
    } catch (error) { next(error); }
});

// ── DELETE /admin/tenants/:id ────────────────────────────────────────
adminRouter.delete('/tenants/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const superAdmin = (req as any).user;
        const permanent = req.query['permanent'] === 'true' || req.body?.permanent === true;
        const data = await AdminService.deleteTenant(req.params['id'] as string, {
            permanent,
            superAdminId: superAdmin?.userId || superAdmin?.id,
        });
        return SuccessResponse({ res, data, message: data.message });
    } catch (error) { next(error); }
});

// ── GET /admin/presence/active-users ─────────────────────────────────
adminRouter.get('/presence/active-users', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getActiveUsers();
        return SuccessResponse({ res, data, message: 'Active users fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/errors ────────────────────────────────────────────────
adminRouter.get('/errors', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { page, limit, level } = req.query as Record<string, string>;
        const data = await AdminService.getRecentErrors({
            page:  page  ? parseInt(page)  : 1,
            limit: limit ? parseInt(limit) : 50,
            ...(level ? { level } : {}),
        });
        return SuccessResponse({ res, data, message: 'Error logs fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/activity ─────────────────────────────────────────────
adminRouter.get('/activity', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { page, limit, event, tenantId } = req.query as Record<string, string>;
        const data = await AdminService.getActivityFeed({
            page:  page  ? parseInt(page)  : 1,
            limit: limit ? parseInt(limit) : 20,
            ...(event    ? { event }    : {}),
            ...(tenantId ? { tenantId } : {}),
        });
        return SuccessResponse({ res, data, message: 'Activity feed fetched successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/health ─────────────────────────────────────────────
 adminRouter.get('/health', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const mem    = process.memoryUsage();
        const uptime = Math.floor(process.uptime());

        // Error rate: last hour
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const recentErrors = await ErrorLogModel.countDocuments({ createdAt: { $gte: hourAgo } });

        // Total errors last 24h
        const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const last24hErrors = await ErrorLogModel.countDocuments({ createdAt: { $gte: dayAgo } });

        return SuccessResponse({
            res,
            data: {
                status:   'ok',
                uptime,
                uptimeHuman: formatUptime(uptime),
                memory: {
                    heapUsedMB:  Math.round(mem.heapUsed  / 1024 / 1024),
                    heapTotalMB: Math.round(mem.heapTotal / 1024 / 1024),
                    rssMB:       Math.round(mem.rss       / 1024 / 1024),
                    heapPct:     Math.round((mem.heapUsed / mem.heapTotal) * 100),
                },
                errors: {
                    lastHour: recentErrors,
                    last24h:  last24hErrors,
                },
                timestamp: new Date().toISOString(),
            },
            message: 'Server health OK',
        });
    } catch (error) { next(error); }
});

function formatUptime(seconds: number): string {
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (d > 0) return `${d} يوم ${h} ساعة`;
    if (h > 0) return `${h} ساعة ${m} دقيقة`;
    return `${m} دقيقة`;
}

// ── GET /admin/platform-settings ──────────────────────────────────────
adminRouter.get('/platform-settings', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getPlatformSettings();
        return SuccessResponse({ res, data, message: 'Platform settings fetched successfully' });
    } catch (error) { next(error); }
});

// ── PATCH /admin/platform-settings/plan-prices ──────────────────────
adminRouter.patch('/platform-settings/plan-prices', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { prices } = req.body;
        const data = await AdminService.updatePlanPrices(prices);
        return SuccessResponse({ res, data, message: 'Plan prices updated successfully' });
    } catch (error) { next(error); }
});

// ── GET /admin/platform-settings/mobile-app ─────────────────────────
adminRouter.get('/platform-settings/mobile-app', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const { MobileAppVersionService } = await import('../student-app/mobile-app-version.service.js');
        const data = await MobileAppVersionService.getConfig();
        return SuccessResponse({ res, data, message: 'Mobile app config fetched successfully' });
    } catch (error) { next(error); }
});

// ── PATCH /admin/platform-settings/mobile-app ───────────────────────
adminRouter.patch('/platform-settings/mobile-app', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { MobileAppVersionService } = await import('../student-app/mobile-app-version.service.js');
        const data = await MobileAppVersionService.updateConfig(req.body || {});
        return SuccessResponse({ res, data, message: 'تم تحديث إعدادات إصدار التطبيق بنجاح' });
    } catch (error) { next(error); }
});

// ── GET /admin/storage-usage — R2 media storage analytics per teacher ──
adminRouter.get('/storage-usage', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const { UserModel } = await import('../../database/models/user.model.js');
        const { UserRole } = await import('../../common/enums/enum.service.js');
        const teachers = await UserModel.find({ role: UserRole.teacher })
            .select('name phone subject storageUsage features')
            .sort({ 'storageUsage.totalBytes': -1 })
            .lean() as any[];

        let totalBytes = 0;
        let totalPdfs = 0;
        let totalImages = 0;
        let totalAudios = 0;

        const breakdown = teachers.map((t) => {
            const u = t.storageUsage || { totalBytes: 0, pdfCount: 0, imageCount: 0, audioCount: 0 };
            totalBytes += u.totalBytes || 0;
            totalPdfs += u.pdfCount || 0;
            totalImages += u.imageCount || 0;
            totalAudios += u.audioCount || 0;
            return {
                teacherId: t._id.toString(),
                name: t.name,
                phone: t.phone,
                subject: t.subject || '',
                studentFilesEnabled: Boolean(t.features?.studentFilesEnabled),
                totalBytes: u.totalBytes || 0,
                totalMB: Math.round(((u.totalBytes || 0) / (1024 * 1024)) * 100) / 100,
                pdfCount: u.pdfCount || 0,
                imageCount: u.imageCount || 0,
                audioCount: u.audioCount || 0,
            };
        });

        return SuccessResponse({
            res,
            data: {
                summary: {
                    totalBytes,
                    totalMB: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
                    totalGB: Math.round((totalBytes / (1024 * 1024 * 1024)) * 1000) / 1000,
                    totalPdfs,
                    totalImages,
                    totalAudios,
                    teachersWithFiles: breakdown.filter((b) => b.totalBytes > 0).length,
                },
                teachers: breakdown,
            },
            message: 'تم جلب إحصائيات استهلاك التخزين بنجاح',
        });
    } catch (error) { next(error); }
});

// ── PATCH /admin/tenants/:id/student-files-access — Toggle R2 file uploads per teacher ──
adminRouter.patch('/tenants/:id/student-files-access', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { UserModel } = await import('../../database/models/user.model.js');
        const enabled = Boolean(req.body?.enabled);
        const updated = await UserModel.findByIdAndUpdate(
            req.params.id,
            { $set: { 'features.studentFilesEnabled': enabled } },
            { new: true }
        ).select('_id name features').lean() as any;

        if (!updated) {
            return res.status(404).json({ message: 'المعلم غير موجود' });
        }

        return SuccessResponse({
            res,
            data: {
                teacherId: updated._id.toString(),
                name: updated.name,
                studentFilesEnabled: Boolean(updated.features?.studentFilesEnabled),
            },
            message: enabled
                ? 'تم تفعيل ميزة رفع الملفات والصور والصوتيات للمعلم'
                : 'تم إيقاف ميزة رفع الملفات والصور والصوتيات للمعلم',
        });
    } catch (error) { next(error); }
});

// ── GET /admin/settings/whatsapp-templates ─────────────────────────
adminRouter.get('/settings/whatsapp-templates', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getWhatsAppTemplates();
        return SuccessResponse({ res, data, message: 'Templates fetched successfully' });
    } catch (error) { next(error); }
});

// ── PATCH /admin/settings/whatsapp-templates ───────────────────────
adminRouter.patch('/settings/whatsapp-templates', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.updateWhatsAppTemplates(req.body);
        return SuccessResponse({ res, data, message: 'تم تحديث القوالب بنجاح' });
    } catch (error) { next(error); }
});


// ── GET /admin/promo-codes ──────────────────────────────────────────
adminRouter.get('/promo-codes', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getPromoCodes();
        return SuccessResponse({ res, data, message: 'تم استرجاع أكواد الخصم' });
    } catch (error) { next(error); }
});

// ── POST /admin/promo-codes ─────────────────────────────────────────
adminRouter.post('/promo-codes', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.createPromoCode(req.body);
        return SuccessResponse({ res, data, message: 'تم إنشاء كود الخصم بنجاح' });
    } catch (error) { next(error); }
});

// ── PATCH /admin/promo-codes/:id/toggle ─────────────────────────────
adminRouter.patch('/promo-codes/:id/toggle', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.togglePromoCode(req.params['id'] as string);
        return SuccessResponse({ res, data, message: 'تم تغيير حالة كود الخصم' });
    } catch (error) { next(error); }
});

// ── DELETE /admin/promo-codes/:id ───────────────────────────────────
adminRouter.delete('/promo-codes/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
        await AdminService.deletePromoCode(req.params['id'] as string);
        return SuccessResponse({ res, message: 'تم حذف كود الخصم بنجاح' });
    } catch (error) { next(error); }
});

// ── Announcements ──────────────────────────────────────────────────────

adminRouter.get('/announcements', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getAnnouncements();
        return SuccessResponse({ res, data, message: 'تم استرجاع الإشعارات' });
    } catch (error) { next(error); }
});


adminRouter.post('/announcements', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.createAnnouncement(req.body);
        return SuccessResponse({ res, data, message: 'تم إنشاء الإشعار بنجاح' });
    } catch (error) { next(error); }
});

adminRouter.patch('/announcements/:id/toggle', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.toggleAnnouncement(req.params['id'] as string);
        return SuccessResponse({ res, data, message: 'تم تحديث حالة الإشعار' });
    } catch (error) { next(error); }
});

adminRouter.delete('/announcements/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
        await AdminService.deleteAnnouncement(req.params['id'] as string);
        return SuccessResponse({ res, message: 'تم حذف الإشعار بنجاح' });
    } catch (error) { next(error); }
});

// ── Queues Diagnosis ───────────────────────────────────────────────────

adminRouter.get('/queues/whatsapp', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const phone     = req.query['phone']     as string | undefined;
        const teacherId = req.query['teacherId'] as string | undefined;
        const filters: { phone?: string; teacherId?: string } = {};
        if (phone)     filters.phone     = phone;
        if (teacherId) filters.teacherId = teacherId;
        const data = await AdminService.getWhatsAppQueueStatus(filters);
        return SuccessResponse({ res, data, message: 'Queue status fetched' });
    } catch (error) { next(error); }
});

// ── Queue Management — Retry & Clear Failed Jobs ─────────────────────────────

// POST /admin/queues/whatsapp/retry-all — Retry all failed WhatsApp jobs
adminRouter.post('/queues/whatsapp/retry-all', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.retryAllFailedWhatsAppJobs();
        return SuccessResponse({ res, data, message: `تم إعادة محاولة ${data.retried} رسالة فاشلة` });
    } catch (error) { next(error); }
});

// DELETE /admin/queues/whatsapp/failed — Clear all failed WhatsApp jobs
adminRouter.delete('/queues/whatsapp/failed', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.clearAllFailedWhatsAppJobs();
        return SuccessResponse({ res, data, message: `تم مسح ${data.cleared} رسالة فاشلة` });
    } catch (error) { next(error); }
});

// ── Monitoring Dashboard ───────────────────────────────────────────────────

// GET /admin/monitoring/messages — paginated message history from MessageLog
adminRouter.get('/monitoring/messages', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { page, limit, kind, status, teacherId, phone, search } = req.query as Record<string, string>;
        const data = await AdminService.getMessageHistory({
            page:      page      ? parseInt(page)  : 1,
            limit:     limit     ? parseInt(limit) : 30,
            ...(kind      ? { kind }      : {}),
            ...(status    ? { status }    : {}),
            ...(teacherId ? { teacherId } : {}),
            ...(phone     ? { phone }     : {}),
            ...(search    ? { search }    : {}),
        });
        return SuccessResponse({ res, data, message: 'Message history fetched' });
    } catch (error) { next(error); }
});

// GET /admin/monitoring/stats — comprehensive message statistics
adminRouter.get('/monitoring/stats', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getMessageStatistics();
        return SuccessResponse({ res, data, message: 'Message statistics fetched' });
    } catch (error) { next(error); }
});

// GET /admin/monitoring/whatsapp-connections — all teachers' WA connection status
adminRouter.get('/monitoring/whatsapp-connections', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getWhatsAppConnections();
        return SuccessResponse({ res, data, message: 'WhatsApp connections fetched' });
    } catch (error) { next(error); }
});

// GET /admin/monitoring/teacher-stats — per-teacher message breakdown
adminRouter.get('/monitoring/teacher-stats', async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await AdminService.getTeacherMessageStats();
        return SuccessResponse({ res, data, message: 'Teacher stats fetched' });
    } catch (error) { next(error); }
});

export default adminRouter;

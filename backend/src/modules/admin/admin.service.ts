import { UserModel }         from '../../database/models/user.model.js';
import { StudentModel }      from '../../database/models/student.model.js';
import { GroupModel }        from '../../database/models/group.model.js';
import { SessionModel }      from '../../database/models/session.model.js';
import { SubscriptionModel } from '../../database/models/subscription.model.js';
import { ErrorLogModel }     from '../../database/models/error-log.model.js';
import { ActivityLogModel }   from '../../database/models/activity-log.model.js';
import { PlatformSettingsModel } from '../../database/models/platform-settings.model.js';
import { PromoCodeModel } from '../../database/models/promo-code.model.js';
import { AnnouncementModel } from '../../database/models/announcement.model.js';
import { MessageLogModel } from '../../database/models/message-log.model.js';
import { CenterModel } from '../../database/models/center.model.js';
import { CenterStudentModel } from '../../database/models/center-student.model.js';
import { CenterGroupModel } from '../../database/models/center-group.model.js';
import { CenterSessionModel } from '../../database/models/center-session.model.js';
import { UserRole, SubscriptionStatus, SubscriptionPlan, PLAN_PRICES } from '../../common/enums/enum.service.js';
import { NotFoundException, BadRequestException } from '../../common/utils/response/error.responce.js';

export class AdminService {

    // ── Platform-wide overview KPIs ──────────────────────────────────
    static async getOverviewStats() {
        const now       = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

        const [
            totalTeachers,
            activeTeachers,
            totalCenters,
            activeCenters,
            totalTeacherStudents,
            totalCenterStudents,
            activeSubscriptions,
            expiredSubscriptions,
            newTeachersThisMonth,
            newCentersThisMonth,
            recentErrors,
        ] = await Promise.all([
            UserModel.countDocuments({ role: UserRole.teacher }),
            UserModel.countDocuments({ role: UserRole.teacher, isActive: true }),
            UserModel.countDocuments({ role: UserRole.centerOwner }),
            UserModel.countDocuments({ role: UserRole.centerOwner, isActive: true }),
            StudentModel.countDocuments({}),
            CenterStudentModel.countDocuments({}),
            SubscriptionModel.countDocuments({ status: SubscriptionStatus.ACTIVE }),
            SubscriptionModel.countDocuments({ status: SubscriptionStatus.EXPIRED }),
            UserModel.countDocuments({ role: UserRole.teacher, createdAt: { $gte: monthStart } }),
            UserModel.countDocuments({ role: UserRole.centerOwner, createdAt: { $gte: monthStart } }),
            ErrorLogModel.countDocuments({ level: { $in: ['error', 'critical'] }, createdAt: { $gte: monthStart } }),
        ]);

        const totalTenants = totalTeachers + totalCenters;
        const activeTenants = activeTeachers + activeCenters;
        const inactiveTenants = totalTenants - activeTenants;
        const newTenantsThisMonth = newTeachersThisMonth + newCentersThisMonth;
        const totalStudents = totalTeacherStudents + totalCenterStudents;

        // MRR (Monthly Recurring Revenue) Calculation
        // Sum of (amount / durationMonths) for all currently ACTIVE subscriptions
        const mrrAgg = await SubscriptionModel.aggregate([
            { $match: { status: SubscriptionStatus.ACTIVE } },
            { 
                $group: { 
                    _id: null, 
                    mrr: { 
                        $sum: { 
                            $cond: [
                                { $eq: [{ $ifNull: ['$durationMonths', 0] }, 0] }, 
                                0, 
                                { $divide: ['$amount', '$durationMonths'] }
                            ]
                        } 
                    } 
                } 
            }
        ]);
        const mrr = Math.round(mrrAgg[0]?.mrr ?? 0);

        // Monthly revenue (cash collected this month)
        const revenueAgg = await SubscriptionModel.aggregate([
            { $match: { createdAt: { $gte: monthStart } } },
            { $group: { _id: null, total: { $sum: '$amount' } } },
        ]);
        const monthlyRevenue = Math.round(revenueAgg[0]?.total ?? 0);

        // Churn Rate: percentage of teachers whose subscriptions expired in the last 30 days and didn't renew
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        const recentlyExpired = await SubscriptionModel.distinct('teacherId', { 
            status: SubscriptionStatus.EXPIRED,
            endDate: { $gte: thirtyDaysAgo }
        });
        const activeNow = await SubscriptionModel.distinct('teacherId', { status: SubscriptionStatus.ACTIVE });
        const churnedTeachers = recentlyExpired.filter(id => !activeNow.some(aId => aId.toString() === id.toString())).length;
        const totalEligible = recentlyExpired.length;
        const churnRate = totalEligible > 0 ? Math.round((churnedTeachers / totalEligible) * 100) : 0;

        // Top 5 Tenants (Teachers & Centers) by Student Count
        const [topTeachersAgg, topCentersAgg] = await Promise.all([
            StudentModel.aggregate([
                { $group: { _id: '$teacherId', studentCount: { $sum: 1 } } },
                { $sort: { studentCount: -1 } },
                { $limit: 5 },
                { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'teacher' } },
                { $unwind: '$teacher' },
                { $project: { _id: 1, studentCount: 1, name: '$teacher.name', phone: '$teacher.phone', role: '$teacher.role' } }
            ]),
            CenterStudentModel.aggregate([
                { $group: { _id: '$centerId', studentCount: { $sum: 1 } } },
                { $lookup: { from: 'centers', localField: '_id', foreignField: '_id', as: 'center' } },
                { $unwind: '$center' },
                { $group: { _id: '$center.ownerId', studentCount: { $sum: '$studentCount' }, centerName: { $first: '$center.name' } } },
                { $sort: { studentCount: -1 } },
                { $limit: 5 },
                { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'owner' } },
                { $unwind: '$owner' },
                { $project: { _id: 1, studentCount: 1, name: { $ifNull: ['$centerName', '$owner.name'] }, phone: '$owner.phone', role: '$owner.role' } }
            ]),
        ]);

        const topTenants = [...topTeachersAgg, ...topCentersAgg]
            .sort((a, b) => b.studentCount - a.studentCount)
            .slice(0, 5);

        // Expiring Soon Subscriptions (Next 15 days)
        const fifteenDaysFromNow = new Date();
        fifteenDaysFromNow.setDate(fifteenDaysFromNow.getDate() + 15);
        const expiringSoon = await SubscriptionModel.find({
            status: SubscriptionStatus.ACTIVE,
            endDate: { $gte: now, $lte: fifteenDaysFromNow }
        }).populate('teacherId', 'name phone role').sort({ endDate: 1 }).lean();

        return {
            totalTeachers,
            activeTeachers,
            inactiveTeachers:     totalTeachers - activeTeachers,
            totalCenters,
            activeCenters,
            inactiveCenters:      totalCenters - activeCenters,
            totalTenants,
            activeTenants,
            inactiveTenants,
            totalTeacherStudents,
            totalCenterStudents,
            totalStudents,
            activeSubscriptions,
            expiredSubscriptions,
            newTeachersThisMonth,
            newCentersThisMonth,
            newTenantsThisMonth,
            monthlyRevenue,
            mrr,
            churnRate,
            recentErrorsThisMonth: recentErrors,
            topTeachers: topTenants,
            expiringSoon: expiringSoon.map(sub => ({
                _id: sub._id,
                planTier: sub.planTier,
                endDate: sub.endDate,
                teacher: sub.teacherId
            })),
        };
    }

    // ── Monthly growth: new teachers & centers per month (last 6 months) ───────
    static async getGrowthData() {
        const sixMonthsAgo = new Date();
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

        const data = await UserModel.aggregate([
            { $match: { role: { $in: [UserRole.teacher, UserRole.centerOwner] }, createdAt: { $gte: sixMonthsAgo } } },
            {
                $group: {
                    _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } },
                    count: { $sum: 1 },
                },
            },
            { $sort: { '_id.year': 1, '_id.month': 1 } },
        ]);

        return data.map(d => ({
            label: `${d._id.year}-${String(d._id.month).padStart(2, '0')}`,
            count: d.count,
        }));
    }

    // ── List all tenants (teachers & centers) with their key stats ─────────────
    static async getAllTenants(query: {
        page?: number; limit?: number; search?: string; status?: string; role?: string;
    }) {
        const page  = Math.max(1, query.page ?? 1);
        const limit = Math.min(100, query.limit ?? 20);
        const skip  = (page - 1) * limit;

        const filter: any = {};
        if (query.role) {
            filter.role = query.role;
        } else {
            filter.role = { $in: [UserRole.teacher, UserRole.centerOwner] };
        }

        if (query.search) {
            filter.$or = [
                { name:  { $regex: query.search, $options: 'i' } },
                { email: { $regex: query.search, $options: 'i' } },
                { phone: { $regex: query.search, $options: 'i' } },
                { centerName: { $regex: query.search, $options: 'i' } },
            ];
        }
        if (query.status === 'active')   filter.isActive = true;
        if (query.status === 'inactive') filter.isActive = false;

        const [tenants, total] = await Promise.all([
            UserModel.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
            UserModel.countDocuments(filter),
        ]);

        const tenantIds = tenants.map(t => t._id);
        const centerOwnerIds = tenants.filter(t => t.role === UserRole.centerOwner).map(t => t._id);
        const teacherIds = tenants.filter(t => t.role === UserRole.teacher).map(t => t._id);

        // Fetch all centers (main + branches) for center owners
        const allOwnerCenters = centerOwnerIds.length > 0 ? await CenterModel.find({
            ownerId: { $in: centerOwnerIds },
        }).lean() : [];
        const mainCenterMap = new Map<string, any>();
        const centerIdToOwnerMap = new Map<string, string>();
        for (const c of allOwnerCenters) {
            const ownerKey = c.ownerId.toString();
            centerIdToOwnerMap.set(c._id.toString(), ownerKey);
            if (!c.parentCenterId || !mainCenterMap.has(ownerKey)) {
                mainCenterMap.set(ownerKey, c);
            }
        }
        const centerIds = allOwnerCenters.map(c => c._id);

        // Batch-fetch student counts + subscriptions
        const [teacherStudentCounts, centerStudentCounts, subscriptions] = await Promise.all([
            teacherIds.length > 0 ? StudentModel.aggregate([
                { $match: { teacherId: { $in: teacherIds } } },
                { $group: { _id: '$teacherId', count: { $sum: 1 } } },
            ]) : [],
            centerIds.length > 0 ? CenterStudentModel.aggregate([
                { $match: { centerId: { $in: centerIds } } },
                { $group: { _id: '$centerId', count: { $sum: 1 } } },
            ]) : [],
            SubscriptionModel.find({ teacherId: { $in: tenantIds } })
                .sort({ endDate: -1 })
                .lean(),
        ]);

        const studentMap = new Map(teacherStudentCounts.map(s => [s._id.toString(), s.count]));
        const ownerCenterStudentMap = new Map<string, number>();
        for (const row of centerStudentCounts) {
            const ownerKey = centerIdToOwnerMap.get(row._id.toString());
            if (ownerKey) {
                ownerCenterStudentMap.set(ownerKey, (ownerCenterStudentMap.get(ownerKey) ?? 0) + row.count);
            }
        }
        const subMap     = new Map<string, any>();
        for (const sub of subscriptions) {
            const key = sub.teacherId.toString();
            if (!subMap.has(key)) subMap.set(key, sub); // keep latest
        }

        const enriched = tenants.map(t => {
            const isCenter = t.role === UserRole.centerOwner;
            const center = isCenter ? mainCenterMap.get(t._id.toString()) : null;
            const studentCount = isCenter
                ? (ownerCenterStudentMap.get(t._id.toString()) ?? 0)
                : (studentMap.get(t._id.toString()) ?? 0);

            return {
                ...t,
                centerName: isCenter ? (center?.name || t.centerName) : t.centerName,
                studentCount,
                subscription: subMap.get(t._id.toString()) ?? null,
            };
        });

        return { data: enriched, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
    }

    // ── Single tenant (teacher or centerOwner) full detail ────────────
    static async getTenantDetail(teacherId: string) {
        const now        = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

        const tenant = await UserModel.findOne({
            _id: teacherId,
            role: { $in: [UserRole.teacher, UserRole.centerOwner] },
        }).select('-password').lean();

        if (!tenant) return null;

        if (tenant.role === UserRole.centerOwner) {
            const centers = await CenterModel.find({ ownerId: tenant._id }).lean();
            const centerIds = centers.map(c => c._id);
            const mainCenter = centers.find(c => !c.parentCenterId) ?? centers[0];

            const [studentCount, groupCount, sessionsThisMonth, subscription] = await Promise.all([
                centerIds.length > 0 ? CenterStudentModel.countDocuments({ centerId: { $in: centerIds } }) : 0,
                centerIds.length > 0 ? CenterGroupModel.countDocuments({ centerId: { $in: centerIds } }) : 0,
                centerIds.length > 0 ? CenterSessionModel.countDocuments({ centerId: { $in: centerIds }, date: { $gte: monthStart } }) : 0,
                SubscriptionModel.findOne({ teacherId: tenant._id }).sort({ endDate: -1 }).lean(),
            ]);

            return {
                teacher: {
                    ...tenant,
                    centerName: mainCenter?.name || tenant.centerName,
                },
                studentCount,
                groupCount,
                sessionsThisMonth,
                subscription,
            };
        }

        const [studentCount, groupCount, sessionsThisMonth, subscription] = await Promise.all([
            StudentModel.countDocuments({ teacherId }),
            GroupModel.countDocuments({ teacherId }),
            SessionModel.countDocuments({ teacherId, date: { $gte: monthStart } }),
            SubscriptionModel.findOne({ teacherId }).sort({ endDate: -1 }).lean(),
        ]);

        return { teacher: tenant, studentCount, groupCount, sessionsThisMonth, subscription };
    }

    // ── Update Tenant Profile ─────────────────────────────────────────
    static async updateTenant(id: string, updateData: {
        name?: string;
        phone?: string;
        stages?: string[];
        subject?: string;
        centerName?: string;
        features?: { homeworkTracking?: boolean };
    }) {
        const updateDoc: any = {};
        if (updateData.name !== undefined) updateDoc.name = updateData.name;
        if (updateData.phone !== undefined) updateDoc.phone = updateData.phone;
        if (updateData.stages !== undefined) updateDoc.stages = updateData.stages;
        if (updateData.subject !== undefined) updateDoc.subject = updateData.subject;
        if (updateData.centerName !== undefined) updateDoc.centerName = updateData.centerName;
        if (updateData.features?.homeworkTracking !== undefined) {
            updateDoc['features.homeworkTracking'] = updateData.features.homeworkTracking;
        }

        const teacher = await UserModel.findByIdAndUpdate(
            id,
            { $set: updateDoc },
            { new: true, runValidators: true }
        ).select('-password').lean();
        
        if (!teacher) throw NotFoundException({ message: 'Teacher not found' });
        return teacher;
    }

    // ── Get recent error logs ─────────────────────────────────────────
    static async getRecentErrors(query: {
        limit?: number; level?: string; page?: number;
    }) {
        const page  = Math.max(1, query.page ?? 1);
        const limit = Math.min(200, query.limit ?? 50);
        const skip  = (page - 1) * limit;

        const filter: any = {};
        if (query.level && ['warn', 'error', 'critical'].includes(query.level)) {
            filter.level = query.level;
        }

        const [logs, total] = await Promise.all([
            ErrorLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
            ErrorLogModel.countDocuments(filter),
        ]);

        return { data: logs, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
    }

    // ── Suspend / Reactivate a tenant (teacher or centerOwner) ───────
    static async setTenantStatus(tenantId: string, isActive: boolean) {
        const user = await UserModel.findOneAndUpdate(
            { _id: tenantId, role: { $in: [UserRole.teacher, UserRole.centerOwner] } },
            { isActive },
            { returnDocument: 'after' }
        ).select('-password').lean();

        if (user && user.role === UserRole.centerOwner) {
            await CenterModel.updateMany({ ownerId: tenantId }, { isActive });
        }

        return user;
    }

    // ── Get activity feed (business event log) ────────────────────────
    static async getActivityFeed(query: {
        page?: number; limit?: number; event?: string; tenantId?: string;
    }) {
        const page  = Math.max(1, query.page ?? 1);
        const limit = Math.min(100, query.limit ?? 20);
        const skip  = (page - 1) * limit;

        const filter: any = {};
        if (query.event)    filter.event    = query.event;
        if (query.tenantId) filter.tenantId = query.tenantId;

        const [logs, total] = await Promise.all([
            ActivityLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
            ActivityLogModel.countDocuments(filter),
        ]);

        // Enrich with teacher names for display
        const tenantIds = [...new Set(logs.map(l => l.tenantId.toString()))];
        const teachers = await UserModel.find(
            { _id: { $in: tenantIds } },
            { name: 1, centerName: 1 }
        ).lean();
        const teacherMap = new Map(teachers.map(t => [t._id.toString(), t]));

        const enriched = logs.map(log => ({
            ...log,
            teacherName: (teacherMap.get(log.tenantId.toString()) as any)?.name ?? null,
        }));

        return { data: enriched, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
    }

    // ── Platform Settings (Dynamic Pricing) ───────────────────────────
    static async getPlatformSettings() {
        let settings = await PlatformSettingsModel.findOne({ key: 'PLAN_PRICES' }).lean();
        if (!settings) {
            // Seed with defaults if not exists
            settings = await PlatformSettingsModel.create({
                key: 'PLAN_PRICES',
                value: PLAN_PRICES
            });
        }
        return settings.value;
    }

    static async updatePlanPrices(newPrices: Record<string, number>) {
        const settings = await PlatformSettingsModel.findOneAndUpdate(
            { key: 'PLAN_PRICES' },
            { value: newPrices },
            { new: true, upsert: true }
        ).lean();
        return settings.value;
    }

    // ── Promo Codes ────────────────────────────────────────────────────────

    static async getPromoCodes() {
        return PromoCodeModel.find().sort({ createdAt: -1 }).lean();
    }

    static async createPromoCode(data: { code: string; discountPercentage: number; maxUses?: number; expiresAt?: Date }) {
        const existing = await PromoCodeModel.findOne({ code: data.code.toUpperCase() });
        if (existing) throw BadRequestException({ message: 'كود الخصم موجود بالفعل' });
        
        return PromoCodeModel.create({
            ...data,
            code: data.code.toUpperCase()
        });
    }

    static async togglePromoCode(id: string) {
        const promo = await PromoCodeModel.findById(id);
        if (!promo) throw NotFoundException({ message: 'كود الخصم غير موجود' });
        
        promo.isActive = !promo.isActive;
        await promo.save();
        return promo;
    }

    static async deletePromoCode(id: string) {
        const result = await PromoCodeModel.findByIdAndDelete(id);
        if (!result) throw NotFoundException({ message: 'كود الخصم غير موجود' });
        return true;
    }

    static async validatePromoCode(code: string) {
        const promo = await PromoCodeModel.findOne({ code: code.toUpperCase() });
        if (!promo) throw BadRequestException({ message: 'كود الخصم غير صحيح' });
        if (!promo.isActive) throw BadRequestException({ message: 'كود الخصم غير مفعل' });
        if (promo.expiresAt && promo.expiresAt < new Date()) throw BadRequestException({ message: 'كود الخصم منتهي الصلاحية' });
        if (promo.maxUses && promo.usedCount >= promo.maxUses) throw BadRequestException({ message: 'تم تجاوز الحد الأقصى لاستخدام كود الخصم' });
        
        return promo;
    }

    // ── Announcements ──────────────────────────────────────────────────────

    static async getAnnouncements() {
        return AnnouncementModel.find().sort({ createdAt: -1 }).lean();
    }

    static async getActiveAnnouncements() {
        return AnnouncementModel.find({ 
            isActive: true,
            $or: [
                { expiresAt: null },
                { expiresAt: { $gt: new Date() } }
            ]
        }).sort({ createdAt: -1 }).lean();
    }

    static async createAnnouncement(data: { title: string; content: string; type: 'info' | 'warning' | 'success'; expiresAt?: Date }) {
        return AnnouncementModel.create(data);
    }

    static async toggleAnnouncement(id: string) {
        const ann = await AnnouncementModel.findById(id);
        if (!ann) throw NotFoundException({ message: 'الإشعار غير موجود' });
        
        ann.isActive = !ann.isActive;
        await ann.save();
        return ann;
    }

    static async deleteAnnouncement(id: string) {
        const result = await AnnouncementModel.findByIdAndDelete(id);
        if (!result) throw NotFoundException({ message: 'الإشعار غير موجود' });
        return true;
    }

    // ── Queues (WhatsApp) ────────────────────────────────────────────
    static async getWhatsAppQueueStatus(filters?: { phone?: string; teacherId?: string }) {
        try {
            const { whatsAppQueue } = await import('../../infrastructure/queues/whatsapp.queue.js');
            const [waiting, active, completed, failed, delayed] = await Promise.all([
                whatsAppQueue.getWaitingCount(),
                whatsAppQueue.getActiveCount(),
                whatsAppQueue.getCompletedCount(),
                whatsAppQueue.getFailedCount(),
                whatsAppQueue.getDelayedCount(),
            ]);

            let recentFailed = await whatsAppQueue.getFailed(0, 50);
            let recentCompleted = await whatsAppQueue.getCompleted(0, 50);

            if (filters?.phone) {
                const phone = filters.phone.replace(/\D/g, '');
                recentFailed = recentFailed.filter(job => {
                    const d = job?.data as any;
                    const jobPhone = String(d?.parentPhone || d?.phone || '').replace(/\D/g, '');
                    return jobPhone.includes(phone);
                });
                recentCompleted = recentCompleted.filter(job => {
                    const d = job?.data as any;
                    const jobPhone = String(d?.parentPhone || d?.phone || '').replace(/\D/g, '');
                    return jobPhone.includes(phone);
                });
            }
            if (filters?.teacherId) {
                recentFailed = recentFailed.filter(job => {
                    const d = job?.data as any;
                    return String(d?.teacherId) === filters.teacherId;
                });
                recentCompleted = recentCompleted.filter(job => {
                    const d = job?.data as any;
                    return String(d?.teacherId) === filters.teacherId;
                });
            }

            return {
                counts: { waiting, active, completed, failed, delayed },
                recentFailed: recentFailed.slice(0, 20).map(job => ({
                    id: job?.id,
                    name: job?.name,
                    data: job?.data,
                    failedReason: job?.failedReason,
                    timestamp: job?.timestamp
                })),
                recentCompleted: recentCompleted.slice(0, 20).map(job => ({
                    id: job?.id,
                    name: job?.name,
                    data: job?.data,
                    timestamp: job?.timestamp,
                    finishedOn: job?.finishedOn
                }))
            };
        } catch {
            return {
                counts: { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 },
                recentFailed: [],
                recentCompleted: []
            };
        }
    }

    static async retryAllFailedWhatsAppJobs() {
        try {
            const { whatsAppQueue } = await import('../../infrastructure/queues/whatsapp.queue.js');
            let retried = 0;
            const failedJobs = await whatsAppQueue.getFailed(0, 500);
            for (const job of failedJobs) {
                try { 
                    await job.retry(); 
                    retried++; 
                } catch { /* skip */ }
            }
            return { retried };
        } catch {
            return { retried: 0 };
        }
    }

    static async clearAllFailedWhatsAppJobs() {
        try {
            const { whatsAppQueue } = await import('../../infrastructure/queues/whatsapp.queue.js');
            const failedJobs = await whatsAppQueue.getFailed(0, 500);
            let cleared = 0;
            for (const job of failedJobs) {
                try { await job.remove(); cleared++; } catch { /* skip */ }
            }
            return { cleared };
        } catch {
            return { cleared: 0 };
        }
    }

    // ── Monitoring: Message History (paginated from MongoDB) ──────────
    static async getMessageHistory(params: {
        page?: number; limit?: number; kind?: string; status?: string;
        teacherId?: string; phone?: string; search?: string;
    }) {
        const page  = Math.max(1, params.page  ?? 1);
        const limit = Math.min(100, Math.max(1, params.limit ?? 30));
        const skip  = (page - 1) * limit;

        const filter: any = {};
        if (params.kind)      filter.kind      = params.kind;
        if (params.status)    filter.status     = params.status;
        if (params.teacherId) filter.teacherId  = params.teacherId;
        if (params.phone)     filter.parentPhone = { $regex: params.phone, $options: 'i' };

        const [data, total] = await Promise.all([
            MessageLogModel.find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .populate('teacherId', 'name phone subject')
                .lean(),
            MessageLogModel.countDocuments(filter),
        ]);

        return {
            data,
            pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
        };
    }

    // ── Monitoring: Comprehensive Message Statistics ──────────────────
    static async getMessageStatistics() {
        const now        = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const weekStart  = new Date(todayStart);
        weekStart.setDate(weekStart.getDate() - 7);
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

        // Get BullMQ queue counts (graceful fallback if Redis is down)
        let waiting = 0, active = 0, delayed = 0, failed = 0;
        try {
            const { whatsAppQueue } = await import('../../infrastructure/queues/whatsapp.queue.js');
            const [w, a, d, f] = await Promise.all([
                whatsAppQueue.getWaitingCount(),
                whatsAppQueue.getActiveCount(),
                whatsAppQueue.getDelayedCount(),
                whatsAppQueue.getFailedCount(),
            ]);
            waiting = w; active = a; delayed = d; failed = f;
        } catch {
            // Redis offline — queue counts default to 0
        }

        // MessageLog-based stats
        const [todayTotal, weekTotal, monthTotal, todaySent, todayFailed, monthSent, monthFailed] = await Promise.all([
            MessageLogModel.countDocuments({ createdAt: { $gte: todayStart } }),
            MessageLogModel.countDocuments({ createdAt: { $gte: weekStart } }),
            MessageLogModel.countDocuments({ createdAt: { $gte: monthStart } }),
            MessageLogModel.countDocuments({ createdAt: { $gte: todayStart }, status: 'sent' }),
            MessageLogModel.countDocuments({ createdAt: { $gte: todayStart }, status: 'failed' }),
            MessageLogModel.countDocuments({ createdAt: { $gte: monthStart }, status: 'sent' }),
            MessageLogModel.countDocuments({ createdAt: { $gte: monthStart }, status: 'failed' }),
        ]);

        // Kind breakdown this month
        const kindBreakdown = await MessageLogModel.aggregate([
            { $match: { createdAt: { $gte: monthStart } } },
            { $group: { _id: '$kind', count: { $sum: 1 } } },
        ]);

        const successRate = monthTotal > 0
            ? Math.round((monthSent / monthTotal) * 100)
            : 0;

        // System health
        const mem    = process.memoryUsage();
        const uptime = Math.floor(process.uptime());

        return {
            queue: { waiting, active, delayed, failed },
            messages: {
                today:      todayTotal,
                thisWeek:   weekTotal,
                thisMonth:  monthTotal,
                todaySent,
                todayFailed,
                monthSent,
                monthFailed,
                successRate,
            },
            kindBreakdown: Object.fromEntries(kindBreakdown.map(k => [k._id, k.count])),
            system: {
                uptime,
                memoryMB: Math.round(mem.rss / 1024 / 1024),
                heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
                heapTotalMB: Math.round(mem.heapTotal / 1024 / 1024),
                nodeVersion: process.version,
            },
        };
    }

    // ── Monitoring: WhatsApp Connections ──────────────────────────────
    static async getWhatsAppConnections() {
        const teachers = await UserModel.find(
            { role: UserRole.teacher, isActive: true },
            { name: 1, phone: 1, whatsappStatus: 1, subject: 1, updatedAt: 1 },
        ).sort({ whatsappStatus: -1, name: 1 }).lean();

        // Get active subscription info for each teacher
        const teacherIds = teachers.map(t => t._id);
        const subs = await SubscriptionModel.find({
            teacherId: { $in: teacherIds },
            status: SubscriptionStatus.ACTIVE,
            endDate: { $gt: new Date() },
        }, { teacherId: 1, planTier: 1, endDate: 1 }).lean();

        const subMap = new Map(subs.map(s => [s.teacherId.toString(), s]));

        const connected    = teachers.filter(t => t.whatsappStatus === 'connected').length;
        const disconnected = teachers.filter(t => t.whatsappStatus === 'disconnected').length;
        const pending      = teachers.filter(t => t.whatsappStatus === 'pending').length;

        return {
            summary: { connected, disconnected, pending, total: teachers.length },
            teachers: teachers.map(t => {
                const sub = subMap.get(t._id.toString());
                return {
                    _id:            t._id,
                    name:           t.name,
                    phone:          t.phone,
                    subject:        (t as any).subject,
                    whatsappStatus: t.whatsappStatus,
                    planTier:       sub?.planTier ?? null,
                    isPremium:      sub?.planTier === SubscriptionPlan.PREMIUM,
                    subExpiresAt:   sub?.endDate ?? null,
                    lastUpdate:     t.updatedAt,
                };
            }),
        };
    }

    // ── Monitoring: Per-Teacher Message Stats ─────────────────────────
    static async getTeacherMessageStats() {
        const monthStart = new Date();
        monthStart.setDate(1);
        monthStart.setHours(0, 0, 0, 0);

        const stats = await MessageLogModel.aggregate([
            { $match: { createdAt: { $gte: monthStart } } },
            {
                $group: {
                    _id: '$teacherId',
                    total:  { $sum: 1 },
                    sent:   { $sum: { $cond: [{ $eq: ['$status', 'sent'] }, 1, 0] } },
                    failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
                    queued: { $sum: { $cond: [{ $eq: ['$status', 'queued'] }, 1, 0] } },
                    lastMessage: { $max: '$createdAt' },
                },
            },
            { $sort: { total: -1 } },
        ]);

        // Enrich with teacher info
        const teacherIds = stats.map(s => s._id);
        const teachers = await UserModel.find(
            { _id: { $in: teacherIds } },
            { name: 1, phone: 1, whatsappStatus: 1, subject: 1 },
        ).lean();
        const teacherMap = new Map(teachers.map(t => [t._id.toString(), t]));

        return stats.map(s => {
            const teacher = teacherMap.get(s._id.toString());
            return {
                teacherId: s._id,
                teacherName: teacher?.name ?? 'Unknown',
                teacherPhone: teacher?.phone,
                subject: (teacher as any)?.subject,
                whatsappStatus: teacher?.whatsappStatus,
                total:   s.total,
                sent:    s.sent,
                failed:  s.failed,
                queued:  s.queued,
                successRate: s.total > 0 ? Math.round((s.sent / s.total) * 100) : 0,
                lastMessage: s.lastMessage,
            };
        });
    }

    // ── WhatsApp Templates Management ────────────────────────────────────────────────────────
    
    static async getWhatsAppTemplates(): Promise<any> {
        const doc = await PlatformSettingsModel.findOne({ key: 'whatsapp_templates' }).lean();
        if (doc && doc.value) return doc.value;
        
        // Return defaults if none exist
        const { DEFAULT_SESSION_ABSENT_TEMPLATES, DEFAULT_EXAM_RESULT_TEMPLATES } = await import('../../infrastructure/queues/whatsapp.templates.js');
        return {
            session_absent: DEFAULT_SESSION_ABSENT_TEMPLATES,
            exam_result: DEFAULT_EXAM_RESULT_TEMPLATES,
        };
    }

    static async updateWhatsAppTemplates(templates: { session_absent: string[]; exam_result: string[] }): Promise<any> {
        if (!templates.session_absent || templates.session_absent.length < 3) {
            throw new Error('يجب إدخال 3 صيغ على الأقل لرسائل الغياب لتجنب الحظر');
        }
        if (!templates.exam_result || templates.exam_result.length < 3) {
            throw new Error('يجب إدخال 3 صيغ على الأقل لرسائل الامتحانات لتجنب الحظر');
        }

        // Clean out empty strings
        templates.session_absent = templates.session_absent.filter(t => t.trim().length > 0);
        templates.exam_result = templates.exam_result.filter(t => t.trim().length > 0);

        if (templates.session_absent.length < 3 || templates.exam_result.length < 3) {
            throw new Error('يجب إدخال 3 صيغ صحيحة على الأقل لكل قالب');
        }

        await PlatformSettingsModel.updateOne(
            { key: 'whatsapp_templates' },
            { $set: { value: templates } },
            { upsert: true }
        );

        // Clear cache so changes take effect immediately
        const { cache } = await import('../../infrastructure/cache/cache.service.js');
        await cache.del('whatsapp_dynamic_templates');

        return templates;
    }

    // ── Get Active Presence Users ─────────────────────────────────────
    static async getActiveUsers() {
        const { PresenceService } = await import('../../infrastructure/presence/presence.service.js');
        return await PresenceService.getActiveUsers();
    }

    // ── Get Specific Tenant Activity Logs ────────────────────────────
    static async getTenantActivity(tenantId: string, query: {
        page?: number; limit?: number; event?: string;
    }) {
        const page  = Math.max(1, query.page ?? 1);
        const limit = Math.min(100, query.limit ?? 25);
        const skip  = (page - 1) * limit;

        const filter: any = { tenantId };
        if (query.event) filter.event = query.event;

        const [logs, total, assistants, teacher] = await Promise.all([
            ActivityLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
            ActivityLogModel.countDocuments(filter),
            UserModel.find({ teacherId: tenantId }, { name: 1, role: 1 }).lean(),
            UserModel.findById(tenantId, { name: 1, centerName: 1 }).lean(),
        ]);

        if (!teacher) throw NotFoundException({ message: 'Teacher not found' });

        const actorMap = new Map<string, string>();
        actorMap.set(teacher._id.toString(), teacher.name);
        for (const a of assistants) {
            actorMap.set(a._id.toString(), `${a.name} (مساعد)`);
        }

        const enriched = logs.map(log => ({
            ...log,
            actorName: actorMap.get(log.userId?.toString()) || 'مستخدم',
            teacherName: teacher.name,
        }));

        return {
            data: enriched,
            teacher: { id: teacher._id, name: teacher.name, centerName: teacher.centerName },
            pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
        };
    }

    // ── Get Tenant Deletion Impact Analysis ───────────────────────────
    static async getTenantDeletionImpact(tenantId: string) {
        const teacher = await UserModel.findById(tenantId).lean();
        if (!teacher) throw NotFoundException({ message: 'Teacher not found' });

        const { AttendanceModel } = await import('../../database/models/attendance.model.js');
        const { TransactionModel } = await import('../../database/models/transaction.model.js');
        const { ExamModel } = await import('../../database/models/exam.model.js');
        const { CardModel } = await import('../../database/models/card.model.js');

        const [
            studentsCount,
            assistantsCount,
            groupsCount,
            sessionsCount,
            attendancesCount,
            transactionsCount,
            examsCount,
            cardsCount,
            subscriptionsCount,
        ] = await Promise.all([
            StudentModel.countDocuments({ teacherId: tenantId }),
            UserModel.countDocuments({ teacherId: tenantId, role: UserRole.assistant }),
            GroupModel.countDocuments({ teacherId: tenantId }),
            SessionModel.countDocuments({ teacherId: tenantId }),
            AttendanceModel.countDocuments({ teacherId: tenantId }),
            TransactionModel.countDocuments({ teacherId: tenantId }),
            ExamModel.countDocuments({ teacherId: tenantId }),
            CardModel.countDocuments({ teacherId: tenantId }),
            SubscriptionModel.countDocuments({ teacherId: tenantId }),
        ]);

        return {
            teacher: {
                id: teacher._id,
                name: teacher.name,
                phone: teacher.phone,
                role: teacher.role,
                centerName: teacher.centerName,
                createdAt: teacher.createdAt,
            },
            counts: {
                studentsCount,
                assistantsCount,
                groupsCount,
                sessionsCount,
                attendancesCount,
                transactionsCount,
                examsCount,
                cardsCount,
                subscriptionsCount,
            }
        };
    }

    // ── Safe Cascade or Soft Delete Tenant ────────────────────────────
    static async deleteTenant(tenantId: string, options: { permanent?: boolean; superAdminId?: string }) {
        const teacher = await UserModel.findById(tenantId);
        if (!teacher) throw NotFoundException({ message: 'Teacher not found' });

        const { cache, CacheKeys } = await import('../../infrastructure/cache/cache.service.js');

        if (!options.permanent) {
            // Soft delete: Disable teacher, disable assistants, mark as inactive
            await UserModel.updateOne(
                { _id: tenantId },
                { $set: { isActive: false, 'meta.softDeleted': true, 'meta.softDeletedAt': new Date() } }
            );
            await UserModel.updateMany(
                { teacherId: tenantId },
                { $set: { isActive: false } }
            );

            // Invalidate cache
            await cache.invalidate(CacheKeys.teacherAll(tenantId));

            // Log activity
            await ActivityLogModel.create({
                event: 'tenant_soft_deleted',
                tenantId: teacher._id,
                userId: options.superAdminId || teacher._id,
                meta: { teacherName: teacher.name, permanent: false }
            });

            return { success: true, mode: 'soft_delete', message: `تم تعطيل وأرشفة حساب المعلم ${teacher.name} بنجاح` };
        }

        // Permanent Hard Delete: Cascade delete all resources
        const { AttendanceModel } = await import('../../database/models/attendance.model.js');
        const { AttendanceSnapshotModel } = await import('../../database/models/attendance-snapshot.model.js');
        const { ArchiveAttendanceModel } = await import('../../database/models/archive-attendance.model.js');
        const { TransactionModel } = await import('../../database/models/transaction.model.js');
        const { DailyLedgerModel, MonthlyLedgerModel } = await import('../../database/models/ledger.model.js');
        const { ExamModel } = await import('../../database/models/exam.model.js');
        const { ExamResultModel } = await import('../../database/models/exam-result.model.js');
        const { CardModel } = await import('../../database/models/card.model.js');
        const { CycleEnrollmentModel } = await import('../../database/models/cycle-enrollment.model.js');
        const { NotebookModel } = await import('../../database/models/notebook.model.js');
        const { NotebookReservationModel } = await import('../../database/models/notebook-reservation.model.js');
        const { CenterTeacherModel } = await import('../../database/models/center-teacher.model.js');
        const { CenterEnrollmentModel } = await import('../../database/models/center-enrollment.model.js');

        await Promise.all([
            StudentModel.deleteMany({ teacherId: tenantId }),
            GroupModel.deleteMany({ teacherId: tenantId }),
            SessionModel.deleteMany({ teacherId: tenantId }),
            AttendanceModel.deleteMany({ teacherId: tenantId }),
            AttendanceSnapshotModel.deleteMany({ teacherId: tenantId }),
            ArchiveAttendanceModel.deleteMany({ teacherId: tenantId }),
            TransactionModel.deleteMany({ teacherId: tenantId }),
            DailyLedgerModel.deleteMany({ teacherId: tenantId }),
            MonthlyLedgerModel.deleteMany({ teacherId: tenantId }),
            SubscriptionModel.deleteMany({ teacherId: tenantId }),
            ExamModel.deleteMany({ teacherId: tenantId }),
            ExamResultModel.deleteMany({ teacherId: tenantId }),
            CardModel.deleteMany({ teacherId: tenantId }),
            CycleEnrollmentModel.deleteMany({ teacherId: tenantId }),
            NotebookModel.deleteMany({ teacherId: tenantId }),
            NotebookReservationModel.deleteMany({ teacherId: tenantId }),
            CenterTeacherModel.deleteMany({ teacherId: tenantId }),
            CenterEnrollmentModel.deleteMany({ teacherId: tenantId }),
            MessageLogModel.deleteMany({ teacherId: tenantId }),
            UserModel.deleteMany({ teacherId: tenantId }), // Delete all assistants
            UserModel.findByIdAndDelete(tenantId),         // Delete teacher
        ]);

        // Invalidate cache
        await cache.invalidate(CacheKeys.teacherAll(tenantId));

        return { success: true, mode: 'permanent', message: `تم حذف حساب المعلم ${teacher.name} وكافة بياناته نهائياً` };
    }
}



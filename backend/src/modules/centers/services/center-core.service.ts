import crypto from 'crypto';
import { Types } from 'mongoose';
import { CenterModel } from '../../../database/models/center.model.js';
import { CardModel } from '../../../database/models/card.model.js';
import { CenterTeacherModel } from '../../../database/models/center-teacher.model.js';
import { CenterPackageModel } from '../../../database/models/center-package.model.js';
import { CenterGroupModel } from '../../../database/models/center-group.model.js';
import { CenterSessionModel } from '../../../database/models/center-session.model.js';
import { CenterAttendanceModel } from '../../../database/models/center-attendance.model.js';
import { CenterCheckInModel } from '../../../database/models/center-checkin.model.js';
import { CenterEnrollmentModel } from '../../../database/models/center-enrollment.model.js';
import { CenterStudentModel } from '../../../database/models/center-student.model.js';
import { TeacherMessageModel } from '../../../database/models/teacher-message.model.js';
import { ParentStudentModel } from '../../../database/models/parent-student.model.js';
import { nextSequence, nextSequenceBulk } from '../../../database/models/counter.model.js';
import { UserModel } from '../../../database/models/user.model.js';
import { StudentModel } from '../../../database/models/student.model.js';
import { TransactionModel } from '../../../database/models/transaction.model.js';
import { CenterTreasurySettlementModel } from '../../../database/models/center-treasury-settlement.model.js';
import { SubscriptionModel } from '../../../database/models/subscription.model.js';
import { cache } from '../../../infrastructure/cache/cache.service.js';
import { UserRole, CenterSupervisorType, TransactionType, TransactionCategory, SubscriptionStatus, SubscriptionPlan, GradeLevel, GRADE_LETTER, CenterEnrollmentType, CenterGroupType, AttendanceStatus } from '../../../common/enums/enum.service.js';
import { ConflictException, NotFoundException, ForbiddenException, BadRequestException } from '../../../common/utils/response/error.responce.js';
import { PasswordUtil } from '../../../common/utils/password.util.js';
import { ParentPushService } from '../../parent/parent-push.service.js';
import {
    todayEgypt,
    getEgyptYearMonth,
    getEgyptParts,
    resolveTransactionDate,
    cairoWallTimeToUtc,
    cairoDateStrBounds,
    cairoMonthBounds,
    cairoDateRangeBounds,
} from '../../../common/utils/date.util.js';
import type { ISupervisorPermissions } from '../../../types/center.types.js';

import { CenterService } from '../centers.service.js';

export class CenterCoreService {
    // ── Helper: Resolve Center ID & Verify Ownership ──────────────────────────
    static async resolveCenter(user: any, requestedCenterId?: string) {
        if (user.role === UserRole.centerSupervisor) {
            if (!user.centerId) {
                throw ForbiddenException({ message: 'حساب المشرف غير مرتبط بفرع' });
            }
            return user.centerId.toString();
        }

        if (user.role === UserRole.centerOwner) {
            // If requested branch specified and valid, verify owner owns it;
            // otherwise fall back to the owner's main/active branch (prevents stale cookie 404s)
            if (requestedCenterId && Types.ObjectId.isValid(requestedCenterId)) {
                const center = await CenterModel.findOne({
                    _id: requestedCenterId,
                    ownerId: user.userId,
                    isActive: true,
                }).lean();
                if (center) {
                    return requestedCenterId;
                }
            }

            // Fallback to main center (parentCenterId: null) or user.centerId
            const mainCenter = await CenterModel.findOne({
                ownerId: user.userId,
                parentCenterId: null,
                isActive: true,
            }).lean();

            if (mainCenter) return mainCenter._id.toString();

            // Any active center for this owner
            const anyCenter = await CenterModel.findOne({
                ownerId: user.userId,
                isActive: true,
            }).lean();

            if (anyCenter) return anyCenter._id.toString();

            throw NotFoundException({ message: 'لم يتم العثور على أي سنتر مسجل لهذا الحساب' });
        }

        if (user.role === UserRole.superAdmin) {
            if (!requestedCenterId) {
                throw BadRequestException({ message: 'معرف السنتر مطلوب للأدمن' });
            }
            return requestedCenterId;
        }

        throw ForbiddenException({ message: 'غير مصرح لك بإدارة هذا السنتر' });
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 1. Centers & Branches
    // ══════════════════════════════════════════════════════════════════════════

    static async onboardCenterByAdmin(data: {
        centerName: string;
        ownerName: string;
        phone: string;
        password: string;
        email?: string;
        address?: string | null;
        centerPhone?: string | null;
        planTier?: string;
    }) {
        const existingUser = await UserModel.findOne({ phone: data.phone.trim() }).lean();
        if (existingUser) {
            throw BadRequestException({ message: 'رقم الهاتف مسجل بالفعل في النظام' });
        }

        const hashedPassword = await PasswordUtil.hashPassword(data.password);
        const userEmail = data.email && data.email.trim()
            ? data.email.trim()
            : `center-owner-${Date.now()}-${Math.floor(Math.random() * 10000)}@system.local`;

        const [owner] = await UserModel.create([{
            name: data.ownerName.trim(),
            phone: data.phone.trim(),
            password: hashedPassword,
            email: userEmail,
            role: UserRole.centerOwner,
            isActive: true,
        }]);

        if (!owner) {
            throw BadRequestException({ message: 'فشل في إنشاء حساب المالك' });
        }

        const center = await CenterModel.create({
            name: data.centerName.trim(),
            ownerId: owner._id,
            phone: data.centerPhone?.trim() || data.phone.trim(),
            address: data.address?.trim() || null,
            parentCenterId: null,
            isActive: true,
        });

        // Link centerId to owner
        await UserModel.findByIdAndUpdate(owner._id, { centerId: center._id });

        // Default 7-day free trial subscription (matching teacher trial)
        const sevenDaysFromNow = new Date();
        sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);
        await SubscriptionModel.create({
            teacherId: owner._id,
            planTier: data.planTier || SubscriptionPlan.CENTER,
            status: SubscriptionStatus.ACTIVE,
            startDate: new Date(),
            endDate: sevenDaysFromNow,
            amount: 0,
            durationMonths: 0,
            studentsCount: 1000,
            isFreeTrial: true,
        });

        return {
            center,
            owner: {
                id: owner._id,
                name: owner.name,
                phone: owner.phone,
                role: owner.role,
                centerId: center._id,
            },
        };
    }

    static async createCenter(ownerId: string, data: any) {
        const existingMain = await CenterModel.findOne({
            ownerId,
            parentCenterId: null,
            isActive: true,
        }).lean();

        if (existingMain) {
            throw ConflictException({ message: 'لديك سنتر رئيسي بالفعل. يمكنك إضافة فروع جديدة.' });
        }

        const center = await CenterModel.create({
            name: data.name,
            ownerId,
            phone: data.phone || null,
            address: data.address || null,
            logoUrl: data.logoUrl || null,
            parentCenterId: null,
            isActive: true,
        });

        // Link centerId to user
        await UserModel.findByIdAndUpdate(ownerId, { centerId: center._id });

        return center;
    }

    static async createBranch(ownerId: string, data: any) {
        const mainCenter = await CenterModel.findOne({
            ownerId,
            parentCenterId: null,
            isActive: true,
        }).lean();

        if (!mainCenter) {
            throw BadRequestException({ message: 'يجب إنشاء السنتر الرئيسي أولاً قبل إنشاء الفروع' });
        }

        const branch = await CenterModel.create({
            name: data.name,
            ownerId,
            phone: data.phone || null,
            address: data.address || null,
            parentCenterId: mainCenter._id,
            isActive: true,
        });

        return branch;
    }

    static async getMyCenters(ownerId: string, role: UserRole, userCenterId?: string) {
        if (role === UserRole.centerSupervisor) {
            const center = await CenterModel.findById(userCenterId).lean();
            return center ? [center] : [];
        }

        // Return main center and all branches for owner
        return await CenterModel.find({
            ownerId,
            isActive: true,
        }).sort({ parentCenterId: 1, createdAt: 1 }).lean();
    }

    static async getCenterById(centerId: string) {
        const center = await CenterModel.findById(centerId).lean();
        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });
        return center;
    }

    static async updateCenter(centerId: string, ownerId: string, data: any) {
        const center = await CenterModel.findOneAndUpdate(
            { _id: centerId, ownerId },
            { $set: data },
            { new: true }
        ).lean();

        if (!center) throw NotFoundException({ message: 'السنتر غير موجود أو غير مصرح بتعديله' });

        // Sync logoUrl and centerName to the owner (if main center) and supervisors linked to this center
        const userSyncPatch: Record<string, any> = {};
        if (data.logoUrl !== undefined) userSyncPatch.logoUrl = data.logoUrl;
        if (data.name !== undefined) userSyncPatch.centerName = data.name;

        if (Object.keys(userSyncPatch).length > 0) {
            if (!center.parentCenterId) {
                await UserModel.updateMany(
                    { $or: [{ _id: new Types.ObjectId(ownerId) }, { centerId: center._id }] },
                    { $set: userSyncPatch }
                );
            } else {
                await UserModel.updateMany(
                    { centerId: center._id, role: UserRole.centerSupervisor },
                    { $set: userSyncPatch }
                );
            }
        }

        return center;
    }


    // ══════════════════════════════════════════════════════════════════════════
    // 5. Center Supervisors
    // ══════════════════════════════════════════════════════════════════════════

    static getDefaultPermissionsForType(type: CenterSupervisorType): ISupervisorPermissions {
        switch (type) {
            case CenterSupervisorType.FINANCIAL:
                return {
                    canViewFinancials: true,
                    canViewOwnTreasury: true,
                    canViewAllFinancials: false,
                    canRecordPayments: true,
                    canManageExpenses: true,
                    canEditDeleteTransactions: false,
                    canApplyDiscounts: true,
                    canViewReports: true,
                    canTakeAttendance: false,
                    canEditAttendance: false,
                    canViewAttendance: true,
                    canCloseSession: false,
                    canManageStudents: true,
                    canManageAffairs: true,
                    canWaiveDebt: false,
                    canManageTeachers: false,
                    canManagePackages: false,
                    canCreateExams: false,
                    canSendNotifications: false,
                };
            case CenterSupervisorType.ATTENDANCE:
                return {
                    canViewFinancials: false,
                    canViewOwnTreasury: true,
                    canViewAllFinancials: false,
                    canRecordPayments: false,
                    canManageExpenses: false,
                    canEditDeleteTransactions: false,
                    canApplyDiscounts: false,
                    canViewReports: false,
                    canTakeAttendance: true,
                    canEditAttendance: true,
                    canViewAttendance: true,
                    canCloseSession: true,
                    canManageStudents: true,
                    canManageAffairs: true,
                    canWaiveDebt: false,
                    canManageTeachers: false,
                    canManagePackages: false,
                    canCreateExams: false,
                    canSendNotifications: true,
                };
            case CenterSupervisorType.CUSTOM:
            default:
                return {
                    canViewFinancials: false,
                    canViewOwnTreasury: true,
                    canViewAllFinancials: false,
                    canRecordPayments: false,
                    canManageExpenses: false,
                    canEditDeleteTransactions: false,
                    canApplyDiscounts: false,
                    canViewReports: false,
                    canTakeAttendance: false,
                    canEditAttendance: false,
                    canViewAttendance: false,
                    canCloseSession: false,
                    canManageStudents: false,
                    canManageAffairs: false,
                    canWaiveDebt: false,
                    canManageTeachers: false,
                    canManagePackages: false,
                    canCreateExams: false,
                    canSendNotifications: false,
                };
        }
    }

    static async createSupervisor(ownerId: string, defaultCenterId: string, data: any) {
        const existingPhone = await UserModel.findOne({ phone: data.phone }).lean();
        if (existingPhone) {
            throw ConflictException({ message: 'رقم الهاتف مسجل بالفعل في النظام' });
        }

        const targetCenterId = data.branchId || defaultCenterId;
        const center = await CenterModel.findOne({ _id: targetCenterId, ownerId, isActive: true }).lean();
        if (!center) {
            throw NotFoundException({ message: 'الفرع المحدد غير موجود أو غير تابع لك' });
        }

        const hashedPassword = await PasswordUtil.hashPassword(data.password);
        const defaults = CenterService.getDefaultPermissionsForType(data.supervisorType);
        const permissions: ISupervisorPermissions = {
            ...defaults,
            ...(data.supervisorPermissions || {}),
        };

        const supervisor = await UserModel.create({
            name: data.name,
            phone: data.phone,
            password: hashedPassword,
            role: UserRole.centerSupervisor,
            teacherId: new Types.ObjectId(ownerId), // tenantId scoping
            centerId: new Types.ObjectId(targetCenterId),
            supervisorType: data.supervisorType,
            supervisorPermissions: permissions,
            isActive: true,
            stages: [],
            salary: null,
        });

        const supervisorObj: any = supervisor.toObject();
        delete supervisorObj.password;
        return supervisorObj;
    }

    static async getSupervisors(ownerId: string, centerId?: string) {
        const filter: any = {
            role: UserRole.centerSupervisor,
            teacherId: ownerId,
        };
        if (centerId) filter.centerId = centerId;

        return await UserModel.find(filter)
            .select('-password')
            .populate('centerId', 'name address')
            .sort({ createdAt: -1 })
            .lean();
    }

    static async updateSupervisor(supervisorId: string, ownerId: string, data: any) {
        const updateData: any = {};
        if (data.name) updateData.name = data.name;
        if (data.phone) updateData.phone = data.phone;
        if (data.password) {
            updateData.password = await PasswordUtil.hashPassword(data.password);
        }
        if (data.supervisorType) updateData.supervisorType = data.supervisorType;
        if (data.branchId && Types.ObjectId.isValid(data.branchId)) {
            updateData.centerId = new Types.ObjectId(data.branchId);
        }
        if (data.isActive !== undefined) updateData.isActive = data.isActive;
        if (data.supervisorPermissions) {
            updateData.supervisorPermissions = data.supervisorPermissions;
        }

        const supervisor = await UserModel.findOneAndUpdate(
            { _id: supervisorId, teacherId: ownerId, role: UserRole.centerSupervisor },
            { $set: updateData },
            { new: true }
        ).select('-password').lean();

        if (!supervisor) throw NotFoundException({ message: 'المشرف غير موجود' });
        await cache.del(`center:perms:${supervisorId}`);
        return supervisor;
    }

    static async deleteSupervisor(supervisorId: string, ownerId: string, permanent = false) {
        if (permanent) {
            const deleted = await UserModel.findOneAndDelete({
                _id: supervisorId,
                teacherId: ownerId,
                role: UserRole.centerSupervisor,
            })
                .select('-password')
                .lean();

            if (!deleted) throw NotFoundException({ message: 'المشرف غير موجود' });
            await cache.del(`center:perms:${supervisorId}`);
            return deleted;
        }

        const supervisor = await UserModel.findOneAndUpdate(
            { _id: supervisorId, teacherId: ownerId, role: UserRole.centerSupervisor },
            { $set: { isActive: false } },
            { new: true }
        ).select('-password').lean();

        if (!supervisor) throw NotFoundException({ message: 'المشرف غير موجود' });
        await cache.del(`center:perms:${supervisorId}`);
        return supervisor;
    }

}

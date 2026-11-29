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

export class CenterAcademicService {
    // ══════════════════════════════════════════════════════════════════════════
    // 2. Center Teachers (Entities, NOT user accounts)
    // ══════════════════════════════════════════════════════════════════════════

    static async createTeacher(centerId: string, data: any) {
        return await CenterTeacherModel.create({
            centerId,
            name: data.name,
            subject: data.subject,
            isActive: true,
        });
    }

    static async getTeachers(centerId: string, query: any = {}) {
        const filter: any = { centerId };
        if (query.isActive !== undefined) {
            filter.isActive = query.isActive === 'true' || query.isActive === true;
        } else {
            filter.isActive = true;
        }
        if (query.search) {
            filter.name = { $regex: query.search, $options: 'i' };
        }
        if (query.subject) {
            filter.subject = { $regex: query.subject, $options: 'i' };
        }

        return await CenterTeacherModel.find(filter).sort({ name: 1 }).lean();
    }

    static async getTeacherById(teacherId: string, centerId: string) {
        const teacher = await CenterTeacherModel.findOne({ _id: teacherId, centerId }).lean();
        if (!teacher) throw NotFoundException({ message: 'المدرس غير موجود بالسنتر' });
        return teacher;
    }

    static async updateTeacher(teacherId: string, centerId: string, data: any) {
        const teacher = await CenterTeacherModel.findOneAndUpdate(
            { _id: teacherId, centerId },
            { $set: data },
            { new: true }
        ).lean();

        if (!teacher) throw NotFoundException({ message: 'المدرس غير موجود بالسنتر' });
        return teacher;
    }

    static async deleteTeacher(teacherId: string, centerId: string) {
        const teacher = await CenterTeacherModel.findOneAndUpdate(
            { _id: teacherId, centerId },
            { $set: { isActive: false } },
            { new: true }
        ).lean();

        if (!teacher) throw NotFoundException({ message: 'المدرس غير موجود بالسنتر' });
        return teacher;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 3. Center Packages (with Auto-Synced Subject Classes / حصص الباكيدج)
    // ══════════════════════════════════════════════════════════════════════════

    static async syncPackageClasses(
        centerId: string,
        gradeLevel: GradeLevel,
        _packageName?: string,
        teachersInput: any[] = [],
        _extra?: any
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const resolvedTeachers: any[] = [];

        for (const item of teachersInput || []) {
            const rawTeacherId = typeof item.teacherId === 'object' ? item.teacherId?._id : item.teacherId;
            if (!rawTeacherId) continue;

            const teacher = await CenterTeacherModel.findOne({
                _id: rawTeacherId,
                centerId: centerObjId,
            }).lean();

            const subject = (item.subject || teacher?.subject || 'مادة').trim();
            const explicitSchedule = Array.isArray(item.schedule)
                ? item.schedule.filter((s: any) => s?.day && s?.time)
                : [];

            let groupDoc: any = null;
            if (item.groupId && Types.ObjectId.isValid(String(item.groupId))) {
                groupDoc = await CenterGroupModel.findOne({
                    _id: item.groupId,
                    centerId: centerObjId,
                    isActive: true,
                }).lean();
            }

            if (!groupDoc) {
                groupDoc = await CenterGroupModel.findOne({
                    centerId: centerObjId,
                    centerTeacherId: new Types.ObjectId(String(rawTeacherId)),
                    gradeLevel,
                    groupType: { $in: [CenterGroupType.PACKAGE, CenterGroupType.MIXED] },
                    isActive: true,
                }).lean();
            }

            if (groupDoc && explicitSchedule.length > 0) {
                groupDoc = await CenterGroupModel.findByIdAndUpdate(
                    groupDoc._id,
                    { $set: { schedule: explicitSchedule } },
                    { new: true }
                ).lean();
            }

            resolvedTeachers.push({
                teacherId: new Types.ObjectId(String(rawTeacherId)),
                subject,
                ...(explicitSchedule.length > 0
                    ? { schedule: explicitSchedule }
                    : groupDoc?.schedule?.length
                        ? { schedule: groupDoc.schedule }
                        : {}),
                ...(groupDoc?._id ? { groupId: groupDoc._id } : {}),
            });
        }

        return resolvedTeachers;
    }

    /**
     * Build a forgiving regex for Arabic student search (normalizes Alef/Ya/Ta-Marbuta/Gaf forms,
     * removes diacritics/tatweel, and matches flexible whitespace).
     */
    static buildArabicSearchRegex(term: string, anchorStart = false): RegExp {
        const cleaned = term
            .trim()
            .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
            .replace(/\s+/g, ' ');

        const charMap: Record<string, string> = {
            'ا': '[اأإآٱ]',
            'أ': '[اأإآٱ]',
            'إ': '[اأإآٱ]',
            'آ': '[اأإآٱ]',
            'ٱ': '[اأإآٱ]',
            'ى': '[ىيئ]',
            'ي': '[ىيئ]',
            'ئ': '[ىيئ]',
            'ة': '[ةه]',
            'ه': '[ةه]',
            'ؤ': '[ؤو]',
            'و': '[ؤو]',
            'ج': '[جچ]',
            'چ': '[جچ]',
        };

        const optionalDiacritics = '[\u064B-\u065F\u0670\u0640]*';
        let pattern = '';
        for (const ch of cleaned) {
            if (ch === ' ') {
                pattern += '\\s+';
            } else if (charMap[ch]) {
                pattern += `${charMap[ch]}${optionalDiacritics}`;
            } else {
                pattern += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            }
        }
        return new RegExp(anchorStart ? `^${pattern}` : pattern, 'i');
    }

    static async resolvePackageClassGroupIds(centerId: string, pkg: any): Promise<Types.ObjectId[]> {
        if (!pkg) return [];
        const centerObjId = new Types.ObjectId(centerId);
        const explicitGroupIds: Types.ObjectId[] = [];
        const teacherIds: Types.ObjectId[] = [];

        for (const t of pkg.teachers || []) {
            const gid = typeof t.groupId === 'object' ? t.groupId?._id : t.groupId;
            if (gid && Types.ObjectId.isValid(String(gid))) {
                explicitGroupIds.push(new Types.ObjectId(String(gid)));
            }
            const tid = typeof t.teacherId === 'object' ? t.teacherId?._id : t.teacherId;
            if (tid && Types.ObjectId.isValid(String(tid))) {
                teacherIds.push(new Types.ObjectId(String(tid)));
            }
        }

        if (explicitGroupIds.length > 0) {
            return Array.from(new Map(explicitGroupIds.map((id) => [id.toString(), id])).values());
        }

        if (teacherIds.length > 0) {
            const groups = await CenterGroupModel.find({
                centerId: centerObjId,
                centerTeacherId: { $in: teacherIds },
                gradeLevel: pkg.gradeLevel,
                groupType: { $in: [CenterGroupType.PACKAGE, CenterGroupType.MIXED] },
                isActive: true,
            })
                .select('_id centerTeacherId')
                .populate('centerTeacherId', 'subject')
                .lean();

            // Only auto-assign subjects that resolve unambiguously to 1 matching class
            // so students are not automatically enrolled in multiple teachers for the same subject.
            const bySubject = new Map<string, Types.ObjectId[]>();
            for (const g of groups) {
                const subj = ((g.centerTeacherId as any)?.subject || '').trim().toLowerCase();
                const key = subj || `__group_${String(g._id)}`;
                const list = bySubject.get(key) || [];
                list.push(g._id as Types.ObjectId);
                bySubject.set(key, list);
            }
            const resolved: Types.ObjectId[] = [];
            for (const ids of bySubject.values()) {
                if (ids.length === 1) {
                    resolved.push(ids[0]!);
                }
            }
            return resolved;
        }

        return [];
    }

    static async createPackage(centerId: string, data: any) {
        const trimmedName = String(data.name || '').trim();
        const existing = await CenterPackageModel.findOne({
            centerId,
            gradeLevel: data.gradeLevel,
            name: trimmedName,
            isActive: true,
        }).lean();

        if (existing) {
            throw ConflictException({ message: 'يوجد باكيدج بنفس الاسم مسجل بالفعل لهذا الصف الدراسي في هذا السنتر' });
        }

        // Verify all teacher IDs exist in this center
        const uniqueTeacherIds: string[] = Array.from(new Set(data.teachers.map((t: any) => String(t.teacherId))));
        const count = await CenterTeacherModel.countDocuments({
            _id: { $in: uniqueTeacherIds },
            centerId,
            isActive: true,
        });

        if (count !== uniqueTeacherIds.length) {
            throw BadRequestException({ message: 'بعض المدرسين المحددين غير موجودين أو غير نشطين في هذا السنتر' });
        }

        const syncedTeachers = await CenterService.syncPackageClasses(
            centerId,
            data.gradeLevel,
            data.name,
            data.teachers
        );

        const created = await CenterPackageModel.create({
            centerId,
            name: data.name,
            gradeLevel: data.gradeLevel,
            teachers: syncedTeachers,
            monthlyPrice: data.monthlyPrice,
            isActive: true,
        });

        return await CenterPackageModel.findById(created._id)
            .populate('teachers.teacherId', 'name subject')
            .populate('teachers.groupId', 'name schedule gradeLevel groupType')
            .lean();
    }

    static async getPackages(centerId: string, query: any = {}) {
        const filter: any = { centerId };
        if (query.gradeLevel) filter.gradeLevel = query.gradeLevel;
        if (query.isActive !== undefined) {
            filter.isActive = query.isActive === 'true' || query.isActive === true;
        } else {
            filter.isActive = true;
        }

        return await CenterPackageModel.find(filter)
            .populate('teachers.teacherId', 'name subject')
            .populate('teachers.groupId', 'name schedule gradeLevel groupType')
            .sort({ gradeLevel: 1 })
            .lean();
    }

    static async getPackageById(packageId: string, centerId: string) {
        const pkg = await CenterPackageModel.findOne({ _id: packageId, centerId })
            .populate('teachers.teacherId', 'name subject')
            .populate('teachers.groupId', 'name schedule gradeLevel groupType')
            .lean();
        if (!pkg) throw NotFoundException({ message: 'الباكيدج غير موجود' });
        return pkg;
    }

    static async updatePackage(packageId: string, centerId: string, data: any) {
        const existingPkg = await CenterPackageModel.findOne({ _id: packageId, centerId }).lean();
        if (!existingPkg) throw NotFoundException({ message: 'الباكيدج غير موجود' });

        const targetGrade = (data.gradeLevel || existingPkg.gradeLevel) as GradeLevel;
        const targetName = data.name || existingPkg.name;

        const updatePayload: any = { ...data };
        if (Array.isArray(data.teachers)) {
            updatePayload.teachers = await CenterService.syncPackageClasses(
                centerId,
                targetGrade,
                targetName,
                data.teachers
            );
        }

        const pkg = await CenterPackageModel.findOneAndUpdate(
            { _id: packageId, centerId },
            { $set: updatePayload },
            { new: true }
        )
            .populate('teachers.teacherId', 'name subject')
            .populate('teachers.groupId', 'name schedule gradeLevel groupType')
            .lean();

        if (!pkg) throw NotFoundException({ message: 'الباكيدج غير موجود' });

        return pkg;
    }

    static async deletePackage(packageId: string, centerId: string) {
        const pkg = await CenterPackageModel.findOneAndUpdate(
            { _id: packageId, centerId },
            { $set: { isActive: false } },
            { new: true }
        ).lean();

        if (!pkg) throw NotFoundException({ message: 'الباكيدج غير موجود' });
        return pkg;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 4. Center Groups
    // ══════════════════════════════════════════════════════════════════════════

    static async createGroup(centerId: string, data: any) {
        // Validate teacher belongs to center
        const teacher = await CenterTeacherModel.findOne({
            _id: data.centerTeacherId,
            centerId,
            isActive: true,
        }).lean();

        if (!teacher) {
            throw NotFoundException({ message: 'المدرس غير موجود بالسنتر' });
        }

        // Price comes from the request — required for PRIVATE/MIXED groups
        return await CenterGroupModel.create({
            centerId,
            centerTeacherId: data.centerTeacherId,
            name: data.name,
            gradeLevel: data.gradeLevel,
            groupType: data.groupType,
            schedule: data.schedule,
            capacity: data.capacity || 50,
            privateMonthlyPrice: data.privateMonthlyPrice ?? null,
            isActive: true,
        });
    }

    static async getGroups(centerId: string, query: any = {}) {
        const filter: any = { centerId };
        if (query.centerTeacherId) filter.centerTeacherId = query.centerTeacherId;
        if (query.gradeLevel) filter.gradeLevel = query.gradeLevel;
        if (query.groupType) filter.groupType = query.groupType;
        if (query.isActive !== undefined) {
            filter.isActive = query.isActive === 'true' || query.isActive === true;
        } else {
            filter.isActive = true;
        }

        return await CenterGroupModel.find(filter)
            .populate('centerTeacherId', 'name subject')
            .sort({ gradeLevel: 1, name: 1 })
            .lean();
    }

    static async getGroupById(groupId: string, centerId: string) {
        const group = await CenterGroupModel.findOne({ _id: groupId, centerId })
            .populate('centerTeacherId', 'name subject privateMonthlyPrice')
            .lean();
        if (!group) throw NotFoundException({ message: 'المجموعة غير موجودة' });
        return group;
    }

    static async updateGroup(groupId: string, centerId: string, data: any) {
        const group = await CenterGroupModel.findOneAndUpdate(
            { _id: groupId, centerId },
            { $set: data },
            { new: true }
        ).populate('centerTeacherId', 'name subject').lean();

        if (!group) throw NotFoundException({ message: 'المجموعة غير موجودة' });
        return group;
    }

    static async deleteGroup(groupId: string, centerId: string) {
        const group = await CenterGroupModel.findOneAndUpdate(
            { _id: groupId, centerId },
            { $set: { isActive: false } },
            { new: true }
        ).lean();

        if (!group) throw NotFoundException({ message: 'المجموعة غير موجودة' });
        return group;
    }

}

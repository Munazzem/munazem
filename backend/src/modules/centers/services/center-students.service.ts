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

export class CenterStudentsService {
    // ══════════════════════════════════════════════════════════════════════════
    // 5.5 Center Students (Directory & Management)
    // ══════════════════════════════════════════════════════════════════════════

    static async createStudent(centerId: string, data: any) {
        const centerObjId = new Types.ObjectId(centerId);
        const letter = GRADE_LETTER[data.gradeLevel as GradeLevel] || 'A';
        const count = await nextSequence(`${centerId}_${data.gradeLevel}`);
        const studentCode = `${count}${letter}`;

        const barcode = data.barcode?.trim() || `${studentCode}-${Date.now().toString(36).toUpperCase()}`;

        const studentName = data.studentName.trim();
        let parentName = data.parentName?.trim();
        if (!parentName) {
            const parts = studentName.split(/\s+/);
            parentName = parts.length > 1 ? parts.slice(1).join(' ') : `ولي أمر ${studentName}`;
        }

        const finalStudentType = data.studentType || (data.packageId ? 'PACKAGE' : 'PRIVATE');
        let matchedPkg: any = null;
        if (data.packageId && (finalStudentType === 'PACKAGE' || finalStudentType === 'BOTH')) {
            matchedPkg = await CenterPackageModel.findOne({ _id: data.packageId, centerId: centerObjId, isActive: true }).lean();
            if (!matchedPkg) throw NotFoundException({ message: 'الباكيدج المحدد غير موجود' });
            if (matchedPkg.gradeLevel !== data.gradeLevel) {
                throw BadRequestException({ message: `الباكيدج المحدد (${matchedPkg.gradeLevel}) لا يطابق الصف الدراسي للطالب (${data.gradeLevel})` });
            }
        }

        const student = await CenterStudentModel.create({
            centerId: centerObjId,
            studentName,
            parentName,
            studentPhone: data.studentPhone?.trim() || null,
            parentPhone: data.parentPhone?.trim() || null,
            gradeLevel: data.gradeLevel,
            studentType: finalStudentType,
            studentCode,
            barcode,
            notes: data.notes?.trim() || null,
            isActive: true,
        });

        // Auto-enroll if packageId or private classes provided
        const isPkgIncluded = finalStudentType === 'PACKAGE' || finalStudentType === 'BOTH';
        const isPrivIncluded = finalStudentType === 'PRIVATE' || finalStudentType === 'BOTH';

        if ((isPkgIncluded && matchedPkg) || isPrivIncluded) {
            const pkgGroupIds = isPkgIncluded && matchedPkg
                ? (Array.isArray(data.packageGroups)
                    ? data.packageGroups.map((id: string) => new Types.ObjectId(id))
                    : await CenterService.resolvePackageClassGroupIds(centerId, matchedPkg))
                : [];

            let resolvedPrivate: any[] = [];
            if (isPrivIncluded) {
                let pts = data.privateTeachers || [];
                if ((!pts || pts.length === 0) && Array.isArray(data.groupIds) && data.groupIds.length > 0) {
                    pts = data.groupIds.map((gid: string) => ({ groupId: gid }));
                } else if ((!pts || pts.length === 0) && data.groupId) {
                    pts = [{ groupId: data.groupId }];
                }
                if (pts.length > 0) {
                    resolvedPrivate = await Promise.all(
                        pts.map(async (pt: any) => {
                            const group = await CenterGroupModel.findOne({ _id: pt.groupId, centerId: centerObjId }).lean();
                            if (!group) throw NotFoundException({ message: 'الحصة المحددة غير موجودة' });
                            return {
                                centerTeacherId: pt.centerTeacherId || group.centerTeacherId,
                                groupId: group._id,
                                subject: pt.subject || null,
                                monthlyPrice: pt.monthlyPrice ?? group.privateMonthlyPrice ?? 0,
                                sessionsPerWeek: pt.sessionsPerWeek || (group.schedule?.length || 1),
                            };
                        })
                    );
                }
            }

            if ((isPkgIncluded && matchedPkg) || resolvedPrivate.length > 0) {
                await CenterEnrollmentModel.create({
                    centerId: centerObjId,
                    studentId: student._id,
                    type: finalStudentType === 'BOTH'
                        ? CenterEnrollmentType.BOTH
                        : finalStudentType === 'PACKAGE'
                            ? CenterEnrollmentType.PACKAGE
                            : CenterEnrollmentType.PRIVATE,
                    packageId: isPkgIncluded && matchedPkg ? matchedPkg._id : null,
                    packageMonthlyPrice: isPkgIncluded && matchedPkg ? (matchedPkg.monthlyPrice ?? null) : null,
                    packageGroups: pkgGroupIds,
                    privateTeachers: resolvedPrivate,
                    startDate: new Date(),
                    isActive: true,
                });
            }
        }

        return student;
    }

    static async bulkCreateStudents(centerId: string, data: { students: any[] }) {
        if (!data.students || data.students.length === 0) {
            throw BadRequestException({ message: 'قائمة الطلاب فارغة' });
        }

        const byGrade: Record<string, any[]> = {};
        for (const s of data.students) {
            const g = s.gradeLevel;
            if (!byGrade[g]) byGrade[g] = [];
            byGrade[g].push(s);
        }

        const docsToInsert: any[] = [];
        const cid = new Types.ObjectId(centerId);

        for (const [grade, list] of Object.entries(byGrade)) {
            const letter = GRADE_LETTER[grade as GradeLevel] || 'A';
            const startSeq = await nextSequenceBulk(`${centerId}_${grade}`, list.length);

            list.forEach((s, idx) => {
                const count = startSeq + idx;
                const studentCode = `${count}${letter}`;
                const barcode = s.barcode?.trim() || `${studentCode}-${Date.now().toString(36).toUpperCase()}`;

                const studentName = s.studentName.trim();
                let parentName = s.parentName?.trim();
                if (!parentName) {
                    const parts = studentName.split(/\s+/);
                    parentName = parts.length > 1 ? parts.slice(1).join(' ') : `ولي أمر ${studentName}`;
                }

                docsToInsert.push({
                    centerId: cid,
                    studentName,
                    parentName,
                    studentPhone: s.studentPhone?.trim() || null,
                    parentPhone: s.parentPhone?.trim() || null,
                    gradeLevel: s.gradeLevel,
                    studentCode,
                    barcode,
                    notes: s.notes?.trim() || null,
                    isActive: true,
                });
            });
        }

        const created = await CenterStudentModel.insertMany(docsToInsert);
        return {
            count: created.length,
            students: created,
        };
    }

    static async getStudents(centerId: string, query: any = {}) {
        const centerObjId = new Types.ObjectId(centerId);
        const filter: any = { centerId: centerObjId };

        const secondaryGrades: string[] = [
            GradeLevel.SEC_1, GradeLevel.SEC_2, GradeLevel.SEC_3,
            'الصف الأول الثانوي', 'الصف الثاني الثانوي', 'الصف الثالث الثانوي',
            'SEC_1', 'SEC_2', 'SEC_3',
        ];
        const prepGrades: string[] = [
            GradeLevel.PREP_1, GradeLevel.PREP_2, GradeLevel.PREP_3,
            'الصف الأول الإعدادي', 'الصف الثاني الإعدادي', 'الصف الثالث الإعدادي',
            'PREP_1', 'PREP_2', 'PREP_3',
        ];
        const primaryGrades: string[] = [
            GradeLevel.PRIM_1, GradeLevel.PRIM_2, GradeLevel.PRIM_3, GradeLevel.PRIM_4, GradeLevel.PRIM_5, GradeLevel.PRIM_6,
            'الصف الأول الابتدائي', 'الصف الثاني الابتدائي', 'الصف الثالث الابتدائي',
            'الصف الرابع الابتدائي', 'الصف الخامس الابتدائي', 'الصف السادس الابتدائي',
            'PRIM_1', 'PRIM_2', 'PRIM_3', 'PRIM_4', 'PRIM_5', 'PRIM_6',
        ];

        if (query.gradeLevel && query.gradeLevel !== 'ALL') {
            filter.gradeLevel = query.gradeLevel;
        } else if (query.stage && query.stage !== 'ALL') {
            if (query.stage === 'SECONDARY') {
                filter.gradeLevel = { $in: secondaryGrades };
            } else if (query.stage === 'PREPARATORY') {
                filter.gradeLevel = { $in: prepGrades };
            } else if (query.stage === 'PRIMARY') {
                filter.gradeLevel = { $in: primaryGrades };
            } else if (query.stage === 'OTHER') {
                filter.gradeLevel = { $nin: [...secondaryGrades, ...prepGrades, ...primaryGrades] };
            }
        }

        if (query.groupId) {
            try {
                const groupObjId = new Types.ObjectId(query.groupId);
                const enrollments = await CenterEnrollmentModel.find({
                    centerId: centerObjId,
                    isActive: true,
                    $or: [
                        { packageGroups: groupObjId },
                        { 'privateTeachers.groupId': groupObjId },
                    ],
                }).select('studentId').lean();
                const studentIds = enrollments.map(e => e.studentId);
                filter.$and = filter.$and || [];
                filter.$and.push({ _id: { $in: studentIds } });
            } catch (e) {
                // Ignore invalid ObjectId
            }
        }

        if (query.centerTeacherId && query.centerTeacherId !== 'ALL') {
            try {
                const teacherObjId = new Types.ObjectId(String(query.centerTeacherId));
                const teacherGroups = await CenterGroupModel.find({
                    centerId: centerObjId,
                    centerTeacherId: teacherObjId,
                    isActive: true,
                }).select('_id').lean();
                const teacherGroupIds = teacherGroups.map((g: any) => g._id);

                const teacherEnrollments = await CenterEnrollmentModel.find({
                    centerId: centerObjId,
                    isActive: true,
                    $or: [
                        { 'privateTeachers.centerTeacherId': teacherObjId },
                        ...(teacherGroupIds.length > 0
                            ? [
                                  { packageGroups: { $in: teacherGroupIds } },
                                  { 'privateTeachers.groupId': { $in: teacherGroupIds } },
                              ]
                            : []),
                    ],
                }).select('studentId').lean();

                const teacherStudentIds = Array.from(
                    new Map(teacherEnrollments.map((e: any) => [String(e.studentId), e.studentId])).values()
                );
                filter.$and = filter.$and || [];
                filter.$and.push({ _id: { $in: teacherStudentIds } });
            } catch (e) {
                // Ignore invalid ObjectId
            }
        }

        if (query.isActive !== undefined) {
            filter.isActive = query.isActive === 'true' || query.isActive === true;
        }

        // Snapshot filter before studentType so we can return live typeCounts (باكيدج / برايفت / الاتنين)
        const filterBeforeType: any = {
            ...filter,
            ...(filter.$and ? { $and: [...filter.$and] } : {}),
        };

        const allActiveEnrollments = await CenterEnrollmentModel.find({
            centerId: centerObjId,
            isActive: true,
        }).select('studentId type').lean();
        const enrollmentTypeByStudent = new Map<string, string>();
        for (const e of allActiveEnrollments) {
            enrollmentTypeByStudent.set(String((e as any).studentId), (e as any).type);
        }

        if (query.studentType && ['PACKAGE', 'PRIVATE', 'BOTH'].includes(query.studentType)) {
            const matchingEnrolledIds = allActiveEnrollments
                .filter((e: any) => e.type === query.studentType)
                .map((e: any) => e.studentId);
            const allEnrolledIds = allActiveEnrollments.map((e: any) => e.studentId);
            filter.$and = filter.$and || [];
            filter.$and.push({
                $or: [
                    { _id: { $in: matchingEnrolledIds } },
                    { _id: { $nin: allEnrolledIds }, studentType: query.studentType },
                ],
            });
        }

        let searchPrefixRegex: RegExp | null = null;
        if (query.search && String(query.search).trim()) {
            const s = String(query.search).trim();
            const anywhereRegex = CenterService.buildArabicSearchRegex(s, false);
            const prefixRegex = CenterService.buildArabicSearchRegex(s, true);
            searchPrefixRegex = prefixRegex;
            filter.$or = [
                { studentName: anywhereRegex },
                { parentName: anywhereRegex },
                { studentCode: prefixRegex },
                { studentPhone: prefixRegex },
                { parentPhone: prefixRegex },
                { barcode: prefixRegex },
            ];
        }

        const page = Math.max(1, parseInt(query.page || '1', 10));
        const limit = Math.max(1, Math.min(100, parseInt(query.limit || '50', 10)));
        const skip = (page - 1) * limit;

        const needStageCounts =
            query.includeCounts === 'true' ||
            query.includeCounts === true ||
            (!query.stage && !query.gradeLevel && !query.search && page === 1);

        const fetchStudentsPromise = (async () => {
            if (searchPrefixRegex && page === 1) {
                const { $or: _ignoredOr, ...baseFilter } = filter;
                const prefixFilter = {
                    ...baseFilter,
                    $or: [
                        { studentName: searchPrefixRegex },
                        { studentCode: searchPrefixRegex },
                        { studentPhone: searchPrefixRegex },
                        { parentPhone: searchPrefixRegex },
                        { barcode: searchPrefixRegex },
                    ],
                };
                const prefixDocs = await CenterStudentModel.find(prefixFilter)
                    .collation({ locale: 'ar', strength: 1 })
                    .sort({ studentName: 1, _id: 1 })
                    .limit(limit)
                    .lean();
                if (prefixDocs.length >= limit) {
                    return prefixDocs;
                }
                const prefixIds = prefixDocs.map((d: any) => d._id);
                const otherDocs = await CenterStudentModel.find({
                    ...filter,
                    ...(prefixIds.length > 0 ? { _id: { $nin: prefixIds } } : {}),
                })
                    .collation({ locale: 'ar', strength: 1 })
                    .sort({ studentName: 1, _id: 1 })
                    .limit(limit - prefixDocs.length)
                    .lean();
                return [...prefixDocs, ...otherDocs];
            }

            if (query.sortBy === 'newest') {
                return CenterStudentModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean();
            }

            return CenterStudentModel.find(filter)
                .collation({ locale: 'ar', strength: 1 })
                .sort({ studentName: 1, _id: 1 })
                .skip(skip)
                .limit(limit)
                .lean();
        })();

        const [students, total, matchingBaseStudents, totalCenter, secCount, prepCount, primCount, gradeAgg] = await Promise.all([
            fetchStudentsPromise,
            CenterStudentModel.countDocuments(filter),
            CenterStudentModel.find(filterBeforeType).select('_id studentType').lean(),
            ...(needStageCounts
                ? [
                      CenterStudentModel.countDocuments({ centerId: centerObjId }),
                      CenterStudentModel.countDocuments({ centerId: centerObjId, gradeLevel: { $in: secondaryGrades } }),
                      CenterStudentModel.countDocuments({ centerId: centerObjId, gradeLevel: { $in: prepGrades } }),
                      CenterStudentModel.countDocuments({ centerId: centerObjId, gradeLevel: { $in: primaryGrades } }),
                      CenterStudentModel.aggregate([
                          { $match: { centerId: centerObjId } },
                          { $group: { _id: '$gradeLevel', count: { $sum: 1 } } },
                      ]),
                  ]
                : []),
        ]);

        const typeCounts = { total: 0, package: 0, private: 0, both: 0 };
        if (Array.isArray(matchingBaseStudents)) {
            for (const st of matchingBaseStudents) {
                const effType = enrollmentTypeByStudent.get(String((st as any)._id)) || (st as any).studentType || 'PACKAGE';
                typeCounts.total++;
                if (effType === 'PACKAGE') typeCounts.package++;
                else if (effType === 'PRIVATE') typeCounts.private++;
                else if (effType === 'BOTH') typeCounts.both++;
            }
        }

        const enrichedStudents = Array.isArray(students)
            ? students.map((st: any) => ({
                  ...st,
                  studentType: enrollmentTypeByStudent.get(String(st._id)) || st.studentType || 'PACKAGE',
              }))
            : students;

        const gradeCounts: Record<string, number> = {};
        if (Array.isArray(gradeAgg)) {
            for (const g of gradeAgg) {
                if (g._id) gradeCounts[String(g._id)] = g.count || 0;
            }
        }

        return {
            data: enrichedStudents,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
            typeCounts,
            stageCounts: needStageCounts
                ? {
                    total: totalCenter || 0,
                    secondary: secCount || 0,
                    preparatory: prepCount || 0,
                    primary: primCount || 0,
                }
                : undefined,
            gradeCounts: needStageCounts ? gradeCounts : undefined,
        };
    }

    static async getStudentById(centerId: string, studentId: string) {
        const student = await CenterStudentModel.findOne({ _id: studentId, centerId }).lean();
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });
        return student;
    }

    static calculateEnrollmentNetPrice(enrollment: any): number {
        if (!enrollment || !enrollment.isActive) return 0;

        const applyDisc = (base: number, disc?: { type?: string | null; value?: number } | null) => {
            if (!disc || !disc.type || !disc.value || disc.value <= 0) return base;
            if (disc.type === 'PERCENTAGE') {
                return Math.max(0, Math.round(base * (1 - Math.min(100, disc.value) / 100)));
            }
            return Math.max(0, base - disc.value);
        };

        let pkgNet = 0;
        if (enrollment.type === 'PACKAGE' || enrollment.type === 'BOTH') {
            const rawPkg = enrollment.packageMonthlyPrice ?? (enrollment.packageId as any)?.monthlyPrice ?? 0;
            pkgNet = applyDisc(Number(rawPkg) || 0, enrollment.packageDiscount);
        }

        let privNet = 0;
        if (enrollment.type === 'PRIVATE' || enrollment.type === 'BOTH') {
            const rawPriv = (enrollment.privateTeachers || []).reduce(
                (acc: number, pt: any) => acc + (Number(pt.monthlyPrice ?? (pt.groupId as any)?.privateMonthlyPrice ?? 0) || 0),
                0
            );
            privNet = applyDisc(rawPriv, enrollment.privateDiscount);
        }

        const combined = pkgNet + privNet;
        if (enrollment.type === 'BOTH' && enrollment.combinedDiscount) {
            return applyDisc(combined, enrollment.combinedDiscount);
        }
        return combined;
    }

    static computeStudentDebtSummary(enrollment: any, transactions: any[]) {
        const expectedAmount = CenterService.calculateEnrollmentNetPrice(enrollment);
        const totalPaid = (transactions || []).reduce((acc, t) => acc + (Number(t.paidAmount) || 0), 0);
        const totalWaived = (transactions || []).reduce(
            (acc, t) =>
                String(t.description || '').startsWith('[إعفاء/إسقاط مديونية]')
                    ? acc + (Number(t.discountAmount) || 0)
                    : acc,
            0
        );
        const txRemaining = (transactions || []).reduce((acc, t) => acc + (Number(t.remainingAmount) || 0), 0);
        const totalOriginal = (transactions || []).reduce((acc, t) => acc + (Number(t.originalAmount) || 0), 0);

        const unpaidFromEnrollment =
            expectedAmount > 0 ? Math.max(0, expectedAmount - totalPaid - totalWaived) : 0;
        const totalRemainingDebt =
            transactions && transactions.length > 0
                ? Math.max(txRemaining, unpaidFromEnrollment)
                : expectedAmount;

        return {
            expectedAmount,
            totalOriginal: totalOriginal || expectedAmount,
            totalPaid,
            totalWaived,
            txRemaining,
            totalRemaining: totalRemainingDebt,
            totalRemainingDebt,
            hasDebt: totalRemainingDebt > 0,
            hasActiveEnrollment: !!enrollment,
            enrollmentType: enrollment?.type || null,
        };
    }

    static async getStudentFullProfile(centerId: string, studentId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const student = await CenterStudentModel.findOne({ _id: studentId, centerId: centerObjId }).lean();
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });

        const [enrollment, classAttendance, checkIns, transactions] = await Promise.all([
            CenterEnrollmentModel.findOne({ centerId: centerObjId, studentId: student._id })
                .populate({
                    path: 'packageId',
                    select: 'name gradeLevel monthlyPrice teachers',
                    populate: [
                        { path: 'teachers.teacherId', select: 'name subject' },
                        { path: 'teachers.groupId', select: 'name schedule gradeLevel groupType' },
                    ],
                })
                .populate({
                    path: 'packageGroups',
                    select: 'name schedule gradeLevel centerTeacherId groupType privateMonthlyPrice',
                    populate: { path: 'centerTeacherId', select: 'name subject' },
                })
                .populate('privateTeachers.centerTeacherId', 'name subject')
                .populate({
                    path: 'privateTeachers.groupId',
                    select: 'name schedule gradeLevel centerTeacherId groupType privateMonthlyPrice',
                    populate: { path: 'centerTeacherId', select: 'name subject' },
                })
                .lean(),
            CenterAttendanceModel.find({ centerId: centerObjId, studentId: student._id })
                .populate({
                    path: 'groupId',
                    select: 'name gradeLevel groupType schedule centerTeacherId',
                    populate: { path: 'centerTeacherId', select: 'name subject' },
                })
                .populate('recordedBy', 'name role')
                .sort({ date: -1, scannedAt: -1 })
                .limit(200)
                .lean(),
            CenterCheckInModel.find({ centerId: centerObjId, studentId: student._id })
                .populate({
                    path: 'attendedGroups',
                    select: 'name gradeLevel groupType schedule centerTeacherId',
                    populate: { path: 'centerTeacherId', select: 'name subject' },
                })
                .populate('recordedBy', 'name')
                .sort({ date: -1, checkInTime: -1 })
                .limit(100)
                .lean(),
            TransactionModel.find({ centerId: centerObjId, studentId: student._id })
                .populate('centerTeacherId', 'name subject')
                .populate('createdBy', 'name role')
                .sort({ date: -1, createdAt: -1 })
                .lean(),
        ]);

        // Build unified enrolled classes list
        const enrolledClassesMap = new Map<string, any>();
        if (enrollment && (enrollment.type === 'PACKAGE' || enrollment.type === 'BOTH')) {
            for (const g of (enrollment.packageGroups || []) as any[]) {
                if (g && g._id) {
                    const tch = g.centerTeacherId;
                    enrolledClassesMap.set(String(g._id), {
                        _id: g._id,
                        name: g.name,
                        gradeLevel: g.gradeLevel,
                        groupType: g.groupType || 'PACKAGE',
                        enrollmentSource: 'PACKAGE',
                        teacherName: tch?.name || 'غير محدد',
                        subject: tch?.subject || 'عام',
                        schedule: g.schedule || [],
                    });
                }
            }
        }
        if (enrollment && (enrollment.type === 'PRIVATE' || enrollment.type === 'BOTH')) {
            for (const pt of (enrollment.privateTeachers || []) as any[]) {
                const g = pt.groupId;
                const tch = pt.centerTeacherId || g?.centerTeacherId;
                if (g && g._id) {
                    enrolledClassesMap.set(String(g._id), {
                        _id: g._id,
                        name: g.name,
                        gradeLevel: g.gradeLevel || student.gradeLevel,
                        groupType: g.groupType || 'PRIVATE',
                        enrollmentSource: 'PRIVATE',
                        teacherName: tch?.name || 'غير محدد',
                        subject: pt.subject || tch?.subject || 'عام',
                        schedule: g.schedule || [],
                        monthlyPrice: pt.monthlyPrice ?? g.privateMonthlyPrice ?? 0,
                    });
                }
            }
        }

        const enrolledClasses = Array.from(enrolledClassesMap.values());

        // Attendance stats
        let presentCount = 0;
        let absentCount = 0;
        let lateCount = 0;
        let excusedCount = 0;
        for (const a of classAttendance) {
            if (a.status === 'PRESENT') presentCount++;
            else if (a.status === 'ABSENT') absentCount++;
            else if (a.status === 'LATE') lateCount++;
            else if (a.status === 'EXCUSED') excusedCount++;
        }
        const totalClassSessions = classAttendance.length;
        const attendedCount = presentCount + lateCount;
        const attendanceRate = totalClassSessions > 0 ? Math.round((attendedCount / totalClassSessions) * 100) : 100;

        const debtSummary = CenterService.computeStudentDebtSummary(enrollment, transactions);

        const financialsObj = {
            ...debtSummary,
            totalExpected: debtSummary.expectedAmount,
            transactions,
            transactionCount: transactions.length,
        };

        return {
            student,
            enrollment,
            enrolledClasses,
            classAttendance,
            checkIns,
            quickCheckIns: checkIns,
            attendanceStats: {
                totalClassSessions,
                presentCount,
                absentCount,
                lateCount,
                excusedCount,
                attendanceRate,
                totalCheckIns: checkIns.length,
            },
            financials: financialsObj,
            financialSummary: financialsObj,
        };
    }

    static async updateStudent(centerId: string, studentId: string, data: any) {
        const {
            packageId,
            packageGroups,
            privateTeachers,
            packageDiscount,
            privateDiscount,
            ...studentFields
        } = data;

        const student = await CenterStudentModel.findOneAndUpdate(
            { _id: studentId, centerId },
            { $set: studentFields },
            { new: true }
        ).lean();
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });

        // If any enrollment fields were provided, sync CenterEnrollmentModel as well
        const hasEnrollmentUpdate =
            data.studentType !== undefined ||
            packageId !== undefined ||
            packageGroups !== undefined ||
            privateTeachers !== undefined;

        if (hasEnrollmentUpdate) {
            const centerObjId = new Types.ObjectId(centerId);
            const studentObjId = new Types.ObjectId(studentId);
            const targetTypeStr = data.studentType || student.studentType || 'PACKAGE';
            const enrType =
                targetTypeStr === 'BOTH'
                    ? CenterEnrollmentType.BOTH
                    : targetTypeStr === 'PRIVATE'
                        ? CenterEnrollmentType.PRIVATE
                        : CenterEnrollmentType.PACKAGE;

            const isPkgIncluded = enrType === CenterEnrollmentType.PACKAGE || enrType === CenterEnrollmentType.BOTH;
            const isPrivIncluded = enrType === CenterEnrollmentType.PRIVATE || enrType === CenterEnrollmentType.BOTH;

            let resolvedPkgId: Types.ObjectId | null = null;
            let pkgMonthlyPrice: number | null = null;
            let resolvedPkgGroups: Types.ObjectId[] = [];

            if (isPkgIncluded) {
                const existingEnr = await CenterEnrollmentModel.findOne({ centerId: centerObjId, studentId: studentObjId }).lean();
                const targetPkgId = packageId !== undefined ? packageId : existingEnr?.packageId;
                if (targetPkgId) {
                    const pkg = await CenterPackageModel.findOne({ _id: targetPkgId, centerId: centerObjId, isActive: true }).lean();
                    if (!pkg) throw NotFoundException({ message: 'الباكيدج المحدد غير موجود' });
                    if (pkg.gradeLevel !== student.gradeLevel) {
                        throw BadRequestException({
                            message: `الباكيدج المحدد (${pkg.gradeLevel}) لا يطابق الصف الدراسي للطالب (${student.gradeLevel})`,
                        });
                    }
                    resolvedPkgId = pkg._id as Types.ObjectId;
                    pkgMonthlyPrice = pkg.monthlyPrice ?? null;
                    if (Array.isArray(packageGroups)) {
                        resolvedPkgGroups = packageGroups.map((id: string) => new Types.ObjectId(id));
                    } else if (existingEnr && Array.isArray(existingEnr.packageGroups) && String(existingEnr.packageId) === String(pkg._id)) {
                        resolvedPkgGroups = existingEnr.packageGroups as Types.ObjectId[];
                    } else {
                        resolvedPkgGroups = await CenterService.resolvePackageClassGroupIds(centerId, pkg);
                    }
                } else if (Array.isArray(packageGroups)) {
                    resolvedPkgGroups = packageGroups.map((id: string) => new Types.ObjectId(id));
                }
            }

            let resolvedPrivTeachers: any[] = [];
            if (isPrivIncluded) {
                if (Array.isArray(privateTeachers)) {
                    resolvedPrivTeachers = await Promise.all(
                        privateTeachers.map(async (pt: any) => {
                            const group = await CenterGroupModel.findOne({ _id: pt.groupId, centerId: centerObjId }).lean();
                            if (!group) throw NotFoundException({ message: `الحصة ${pt.groupId} غير موجودة` });
                            return {
                                centerTeacherId: pt.centerTeacherId || group.centerTeacherId,
                                groupId: group._id,
                                subject: pt.subject || null,
                                monthlyPrice: pt.monthlyPrice ?? group.privateMonthlyPrice ?? 0,
                                sessionsPerWeek: pt.sessionsPerWeek || (group.schedule?.length || 1),
                            };
                        })
                    );
                } else {
                    const existingEnr = await CenterEnrollmentModel.findOne({ centerId: centerObjId, studentId: studentObjId }).lean();
                    resolvedPrivTeachers = existingEnr?.privateTeachers || [];
                }
            }

            const enrUpdate: any = {
                type: enrType,
                packageId: isPkgIncluded ? resolvedPkgId : null,
                packageMonthlyPrice: isPkgIncluded ? pkgMonthlyPrice : null,
                packageGroups: isPkgIncluded ? resolvedPkgGroups : [],
                privateTeachers: isPrivIncluded ? resolvedPrivTeachers : [],
                isActive: true,
            };
            if (packageDiscount !== undefined) enrUpdate.packageDiscount = packageDiscount || { type: null, value: 0 };
            if (privateDiscount !== undefined) enrUpdate.privateDiscount = privateDiscount || { type: null, value: 0 };

            await CenterEnrollmentModel.findOneAndUpdate(
                { centerId: centerObjId, studentId: studentObjId },
                {
                    $set: enrUpdate,
                    $setOnInsert: { centerId: centerObjId, studentId: studentObjId, startDate: new Date() },
                },
                { upsert: true, new: true }
            );
        }

        return student;
    }

    static async deleteStudent(centerId: string, studentId: string) {
        const student = await CenterStudentModel.findOneAndDelete({ _id: studentId, centerId }).lean();
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });

        // Clean up student's enrollments and attendance records
        await Promise.all([
            CenterEnrollmentModel.deleteMany({ studentId, centerId }),
            CenterAttendanceModel.deleteMany({ studentId, centerId }),
        ]);

        return student;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 6. Center Enrollments (Package, Private, or Both)
    // ══════════════════════════════════════════════════════════════════════════

    static async enrollStudent(centerId: string, ownerId: string, data: any) {
        // Find student in CenterStudentModel (or fallback to StudentModel)
        let student = await CenterStudentModel.findOne({ _id: data.studentId, centerId });
        if (!student) {
            const fallbackStudent = await StudentModel.findById(data.studentId);
            if (!fallbackStudent) {
                throw NotFoundException({ message: 'الطالب غير موجود' });
            }
            if (!fallbackStudent.centerId) {
                fallbackStudent.centerId = new Types.ObjectId(centerId);
                fallbackStudent.teacherId = new Types.ObjectId(ownerId);
                await fallbackStudent.save();
            }
        }

        // Check if student already enrolled in this center
        const existingEnrollment = await CenterEnrollmentModel.findOne({
            centerId,
            studentId: data.studentId,
        });

        let packageMonthlyPrice: number | null = null;
        let autoPackageGroups: Types.ObjectId[] = [];
        const isPackageIncluded = data.type === CenterEnrollmentType.PACKAGE || data.type === CenterEnrollmentType.BOTH;
        const isPrivateIncluded = data.type === CenterEnrollmentType.PRIVATE || data.type === CenterEnrollmentType.BOTH;

        if (isPackageIncluded && data.packageId) {
            const pkg = await CenterPackageModel.findOne({ _id: data.packageId, centerId, isActive: true }).lean();
            if (!pkg) throw NotFoundException({ message: 'الباكيدج المحدد غير موجود' });
            const studentDoc = await CenterStudentModel.findById(data.studentId).lean();
            if (studentDoc && pkg.gradeLevel !== studentDoc.gradeLevel) {
                throw BadRequestException({ message: `الباكيدج المحدد (${pkg.gradeLevel}) لا يطابق الصف الدراسي للطالب (${studentDoc.gradeLevel})` });
            }
            packageMonthlyPrice = pkg.monthlyPrice;
            autoPackageGroups = await CenterService.resolvePackageClassGroupIds(centerId, pkg);
        }

        const resolvedPackageGroups = isPackageIncluded
            ? (Array.isArray(data.packageGroups)
                ? data.packageGroups.map((id: string) => new Types.ObjectId(id))
                : autoPackageGroups)
            : [];

        // ── Private: snapshot price from each class/group (only for PRIVATE or BOTH) ──
        let resolvedPrivateTeachers: any[] = [];
        if (isPrivateIncluded && Array.isArray(data.privateTeachers) && data.privateTeachers.length > 0) {
            resolvedPrivateTeachers = await Promise.all(
                data.privateTeachers.map(async (pt: any) => {
                    if (!pt.groupId) throw NotFoundException({ message: 'يجب تحديد الحصة لكل مادة برايفت' });
                    const group = await CenterGroupModel.findOne({ _id: pt.groupId, centerId }).lean();
                    if (!group) throw NotFoundException({ message: `الحصة ${pt.groupId} غير موجودة` });
                    return {
                        centerTeacherId: pt.centerTeacherId || group.centerTeacherId,
                        groupId: group._id,
                        subject: pt.subject || null,
                        monthlyPrice: group.privateMonthlyPrice ?? 0,
                        sessionsPerWeek: pt.sessionsPerWeek || (group.schedule?.length || 1),
                    };
                })
            );
        }

        const derivedType = data.type === CenterEnrollmentType.PACKAGE ? 'PACKAGE' : (data.type === CenterEnrollmentType.BOTH ? 'BOTH' : 'PRIVATE');

        if (existingEnrollment) {
            existingEnrollment.type = data.type;
            existingEnrollment.packageId = isPackageIncluded && data.packageId ? new Types.ObjectId(data.packageId) : null;
            existingEnrollment.packageMonthlyPrice = isPackageIncluded ? packageMonthlyPrice : null;
            if (data.packageDiscount) existingEnrollment.packageDiscount = data.packageDiscount;
            existingEnrollment.packageGroups = resolvedPackageGroups;
            existingEnrollment.privateTeachers = isPrivateIncluded ? resolvedPrivateTeachers : [];
            if (data.privateDiscount) existingEnrollment.privateDiscount = data.privateDiscount;
            if (data.combinedDiscount) existingEnrollment.combinedDiscount = data.combinedDiscount;
            existingEnrollment.isActive = true;
            await existingEnrollment.save();
            await CenterStudentModel.findByIdAndUpdate(data.studentId, { studentType: derivedType });
            return existingEnrollment;
        }

        const newEnrollment = await CenterEnrollmentModel.create({
            centerId,
            studentId: data.studentId,
            type: data.type,
            packageId: isPackageIncluded && data.packageId ? data.packageId : null,
            packageMonthlyPrice: isPackageIncluded ? packageMonthlyPrice : null,
            packageDiscount: data.packageDiscount || { type: null, value: 0 },
            packageGroups: resolvedPackageGroups,
            privateTeachers: isPrivateIncluded ? resolvedPrivateTeachers : [],
            privateDiscount: data.privateDiscount || { type: null, value: 0 },
            combinedDiscount: data.combinedDiscount || { type: null, value: 0 },
            isActive: true,
            startDate: new Date(),
        });
        await CenterStudentModel.findByIdAndUpdate(data.studentId, { studentType: derivedType });
        return newEnrollment;
    }

    static async getEnrollments(centerId: string, query: any = {}) {
        const filter: any = { centerId };
        if (query.type) filter.type = query.type;
        if (query.packageId) filter.packageId = query.packageId;
        if (query.isActive !== undefined) {
            filter.isActive = query.isActive === 'true' || query.isActive === true;
        } else {
            filter.isActive = true;
        }

        return await CenterEnrollmentModel.find(filter)
            .populate('studentId', 'studentName studentCode studentPhone gradeLevel parentPhone barcode')
            .populate('packageId', 'name gradeLevel monthlyPrice')
            .populate({
                path: 'packageGroups',
                select: 'name schedule gradeLevel centerTeacherId groupType',
                populate: { path: 'centerTeacherId', select: 'name subject' },
            })
            .populate('privateTeachers.centerTeacherId', 'name subject')
            .populate('privateTeachers.groupId', 'name schedule')
            .sort({ createdAt: -1 })
            .lean();
    }

    static async getStudentEnrollment(centerId: string, studentId: string) {
        const enrollment = await CenterEnrollmentModel.findOne({ centerId, studentId })
            .populate('studentId', 'studentName studentCode studentPhone gradeLevel parentPhone barcode')
            .populate('packageId', 'name gradeLevel monthlyPrice teachers')
            .populate({
                path: 'packageGroups',
                select: 'name schedule gradeLevel centerTeacherId groupType',
                populate: { path: 'centerTeacherId', select: 'name subject' },
            })
            .populate('privateTeachers.centerTeacherId', 'name subject')
            .populate('privateTeachers.groupId', 'name schedule')
            .lean();

        if (!enrollment) {
            const student = await CenterStudentModel.findOne({ _id: studentId, centerId }).lean();
            if (!student) return null;
            return {
                _id: null,
                centerId,
                studentId: student,
                type: student.studentType || 'PACKAGE',
                packageId: (student as any).packageId || null,
                packageGroups: (student as any).groupIds || [],
                privateTeachers: (student as any).privateTeachers || [],
                isActive: student.isActive,
                isVirtualFallback: true,
            };
        }
        return enrollment;
    }

    static async updateEnrollment(enrollmentId: string, centerId: string, data: any) {
        const existing = await CenterEnrollmentModel.findOne({ _id: enrollmentId, centerId }).lean();
        if (!existing) throw NotFoundException({ message: 'الاشتراك غير موجود' });

        const targetType = data.type || existing.type;
        const isPackageIncluded = targetType === CenterEnrollmentType.PACKAGE || targetType === CenterEnrollmentType.BOTH;
        const isPrivateIncluded = targetType === CenterEnrollmentType.PRIVATE || targetType === CenterEnrollmentType.BOTH;

        const updatePayload: any = { ...data };

        if (!isPackageIncluded) {
            updatePayload.packageId = null;
            updatePayload.packageMonthlyPrice = null;
            updatePayload.packageGroups = [];
        } else if (data.packageId) {
            const pkg = await CenterPackageModel.findOne({ _id: data.packageId, centerId, isActive: true }).lean();
            if (pkg) {
                updatePayload.packageMonthlyPrice = pkg.monthlyPrice;
                if (!Array.isArray(data.packageGroups) || data.packageGroups.length === 0) {
                    updatePayload.packageGroups = await CenterService.resolvePackageClassGroupIds(centerId, pkg);
                }
            }
        }

        if (!isPrivateIncluded) {
            updatePayload.privateTeachers = [];
        } else if (Array.isArray(data.privateTeachers)) {
            updatePayload.privateTeachers = await Promise.all(
                data.privateTeachers.map(async (pt: any) => {
                    const group = await CenterGroupModel.findOne({ _id: pt.groupId, centerId }).lean();
                    if (!group) throw NotFoundException({ message: `الحصة ${pt.groupId} غير موجودة` });
                    return {
                        centerTeacherId: pt.centerTeacherId || group.centerTeacherId,
                        groupId: group._id,
                        subject: pt.subject || null,
                        monthlyPrice: group.privateMonthlyPrice ?? 0,
                        sessionsPerWeek: pt.sessionsPerWeek || (group.schedule?.length || 1),
                    };
                })
            );
        }

        const enrollment = await CenterEnrollmentModel.findOneAndUpdate(
            { _id: enrollmentId, centerId },
            { $set: updatePayload },
            { new: true }
        )
            .populate('studentId packageId packageGroups privateTeachers.centerTeacherId privateTeachers.groupId')
            .lean();

        if (!enrollment) throw NotFoundException({ message: 'الاشتراك غير موجود' });
        return enrollment;
    }


    // ══════════════════════════════════════════════════════════════════════════
    // 11. Center Student Affairs (شئون طلاب السنتر — متأخرات، مديونيات، منقطعين)
    // ══════════════════════════════════════════════════════════════════════════

    static async getCenterStudentAffairs(
        centerId: string,
        query: {
            gradeLevel?: string | undefined;
            studentType?: string | undefined;
            search?: string | undefined;
            minConsecutiveAbsences?: number | undefined;
            forceRefresh?: boolean | string | undefined;
        } = {}
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const minAbsences = Math.max(1, Number(query.minConsecutiveAbsences) || 2);
        const cacheKey = `center:affairs:v1:${centerId}`;

        // 1. Check Server Cache first (TTL = 180s) unless forceRefresh is requested
        const isForceRefresh = query.forceRefresh === true || query.forceRefresh === 'true';
        let baseStudentsList: any[] | null = null;
        if (!isForceRefresh) {
            baseStudentsList = await cache.get<any[]>(cacheKey);
        }

        if (!baseStudentsList) {
            // Fetch active students first
            const students = await CenterStudentModel.find({ centerId: centerObjId, isActive: true })
                .select('studentName studentCode studentPhone parentPhone gradeLevel studentType barcode')
                .sort({ gradeLevel: 1, studentName: 1 })
                .lean();

            const studentIds = students.map((s) => s._id);
            const thirtyDaysAgo = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000);

            // Use lightweight MongoDB Aggregations instead of pulling raw historical collections into RAM
            const [enrollments, txStats, attStats, activeCards] = await Promise.all([
                CenterEnrollmentModel.find({
                    centerId: centerObjId,
                    studentId: { $in: studentIds },
                    isActive: true,
                })
                    .populate('packageId', 'name monthlyPrice')
                    .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                    .populate('privateTeachers.centerTeacherId', 'name subject')
                    .lean(),
                TransactionModel.aggregate([
                    {
                        $match: {
                            centerId: centerObjId,
                            type: TransactionType.INCOME,
                            studentId: { $in: studentIds },
                        },
                    },
                    {
                        $group: {
                            _id: '$studentId',
                            totalPaid: { $sum: { $ifNull: ['$paidAmount', 0] } },
                            txRemaining: { $sum: { $ifNull: ['$remainingAmount', 0] } },
                            totalOriginal: { $sum: { $ifNull: ['$originalAmount', 0] } },
                            totalWaived: {
                                $sum: {
                                    $cond: [
                                        {
                                            $regexMatch: {
                                                input: { $ifNull: ['$description', ''] },
                                                regex: /^\[إعفاء\/إسقاط مديونية\]/,
                                            },
                                        },
                                        { $ifNull: ['$discountAmount', 0] },
                                        0,
                                    ],
                                },
                            },
                            txCount: { $sum: 1 },
                        },
                    },
                ]),
                CenterAttendanceModel.aggregate([
                    {
                        $match: {
                            centerId: centerObjId,
                            studentId: { $in: studentIds },
                            date: { $gte: thirtyDaysAgo },
                        },
                    },
                    { $sort: { date: -1 } },
                    {
                        $group: {
                            _id: '$studentId',
                            recentRecords: {
                                $push: { status: '$status', date: '$date' },
                            },
                        },
                    },
                    {
                        $project: {
                            recentRecords: { $slice: ['$recentRecords', 6] },
                        },
                    },
                ]),
                CardModel.find({
                    centerId: centerObjId,
                    centerStudentId: { $in: studentIds },
                    status: 'ACTIVE',
                })
                    .select('centerStudentId cardNumber')
                    .lean(),
            ]);

            const enrollmentByStudent = new Map<string, any>();
            for (const enr of enrollments) {
                enrollmentByStudent.set(String(enr.studentId), enr);
            }

            const txStatsByStudent = new Map<string, any>();
            for (const row of txStats) {
                if (row._id) txStatsByStudent.set(String(row._id), row);
            }

            const attByStudent = new Map<string, any[]>();
            for (const row of attStats) {
                if (row._id) attByStudent.set(String(row._id), row.recentRecords || []);
            }

            const cardByStudent = new Map<string, string>();
            for (const c of activeCards) {
                if (c.centerStudentId) {
                    cardByStudent.set(String(c.centerStudentId), c.cardNumber);
                }
            }

            baseStudentsList = students.map((st) => {
                const sid = String(st._id);
                const enr = enrollmentByStudent.get(sid) || null;
                const effectiveType = enr?.type || st.studentType || 'PACKAGE';

                const expectedAmount = CenterService.calculateEnrollmentNetPrice(enr);
                const txStat = txStatsByStudent.get(sid);
                const totalPaid = Number(txStat?.totalPaid || 0);
                const totalWaived = Number(txStat?.totalWaived || 0);
                const txRemaining = Number(txStat?.txRemaining || 0);
                const txCount = Number(txStat?.txCount || 0);

                const unpaidFromEnrollment =
                    expectedAmount > 0 ? Math.max(0, expectedAmount - totalPaid - totalWaived) : 0;
                const totalRemainingDebt =
                    txCount > 0 ? Math.max(txRemaining, unpaidFromEnrollment) : expectedAmount;

                let groupName = 'بدون باقة أو مجموعة محددة';
                if (enr) {
                    const pkgName = (enr.packageId as any)?.name;
                    const privNames = (enr.privateTeachers || [])
                        .map((pt: any) => pt.groupId?.name || pt.centerTeacherId?.name)
                        .filter(Boolean);
                    if (pkgName && privNames.length > 0) {
                        groupName = `${pkgName} + برايفت (${privNames.join('، ')})`;
                    } else if (pkgName) {
                        groupName = pkgName;
                    } else if (privNames.length > 0) {
                        groupName = `برايفت: ${privNames.join('، ')}`;
                    }
                }

                const stAtt = attByStudent.get(sid) || [];
                let consecutiveAbsences = 0;
                let totalAbsences = 0;
                let lastPresentDate: Date | null = null;
                let countingStreak = true;

                for (const rec of stAtt) {
                    if (rec.status === 'ABSENT') {
                        totalAbsences++;
                        if (countingStreak) consecutiveAbsences++;
                    } else if (rec.status === 'PRESENT' || rec.status === 'LATE' || rec.status === 'EXCUSED') {
                        countingStreak = false;
                        if (!lastPresentDate) lastPresentDate = rec.date;
                    }
                }

                const hasSmartCard = cardByStudent.has(sid) || Boolean(st.barcode);
                const hasParentPhone = Boolean(st.parentPhone && st.parentPhone.trim().length >= 8);

                return {
                    _id: st._id,
                    studentName: st.studentName,
                    studentCode: st.studentCode,
                    studentPhone: st.studentPhone || null,
                    parentPhone: st.parentPhone || null,
                    gradeLevel: st.gradeLevel,
                    studentType: effectiveType,
                    groupName,
                    expectedAmount,
                    totalPaid,
                    totalRemainingDebt,
                    hasDebt: totalRemainingDebt > 0,
                    hasActiveEnrollment: Boolean(enr),
                    consecutiveAbsences,
                    totalAbsences,
                    lastPresentDate,
                    hasSmartCard,
                    cardNumber: cardByStudent.get(sid) || null,
                    hasParentPhone,
                };
            });

            // Cache for 3 minutes (180 seconds)
            await cache.set(cacheKey, baseStudentsList, 180);
        }

        const lateSubscriptions: any[] = [];
        const pastCycleDebts: any[] = [];
        const dropouts: any[] = [];
        const incompleteData: any[] = [];

        const qSearch = query.search?.trim().toLowerCase() || '';

        for (const item of baseStudentsList) {
            if (query.gradeLevel && query.gradeLevel !== 'ALL' && item.gradeLevel !== query.gradeLevel) {
                continue;
            }
            if (query.studentType && query.studentType !== 'ALL' && item.studentType !== query.studentType) {
                continue;
            }
            if (qSearch) {
                const match =
                    (item.studentName || '').toLowerCase().includes(qSearch) ||
                    (item.studentCode || '').toLowerCase().includes(qSearch) ||
                    (item.studentPhone || '').includes(qSearch) ||
                    (item.parentPhone || '').includes(qSearch);
                if (!match) continue;
            }

            if (item.expectedAmount > 0 && item.totalPaid === 0 && item.totalRemainingDebt > 0) {
                lateSubscriptions.push(item);
            }
            if (item.totalRemainingDebt > 0) {
                pastCycleDebts.push(item);
            }
            if (item.consecutiveAbsences >= minAbsences) {
                dropouts.push(item);
            }
            if (!item.hasSmartCard || !item.hasParentPhone) {
                incompleteData.push(item);
            }
        }

        return {
            lateSubscriptions,
            pastCycleDebts,
            dropouts,
            incompleteData,
            counts: {
                lateSubscriptions: lateSubscriptions.length,
                pastCycleDebts: pastCycleDebts.length,
                dropouts: dropouts.length,
                incompleteData: incompleteData.length,
            },
        };
    }

    static async waiveCenterStudentDebt(
        centerId: string,
        ownerId: string,
        recordedBy: string,
        data: { studentId: string; reason?: string }
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const student = await CenterStudentModel.findOne({
            _id: data.studentId,
            centerId: centerObjId,
        }).lean();

        if (!student) throw NotFoundException({ message: 'الطالب غير موجود بالسنتر' });

        const [enrollment, transactions] = await Promise.all([
            CenterEnrollmentModel.findOne({
                centerId: centerObjId,
                studentId: student._id,
                isActive: true,
            })
                .populate('packageId', 'name monthlyPrice')
                .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                .lean(),
            TransactionModel.find({
                centerId: centerObjId,
                studentId: student._id,
                type: TransactionType.INCOME,
            }).lean(),
        ]);

        const fin = CenterService.computeStudentDebtSummary(enrollment, transactions);
        if (fin.totalRemainingDebt <= 0) {
            throw BadRequestException({ message: 'لا توجد مديونية مسجلة على هذا الطالب لإسقاطها' });
        }

        // 1. Zero out remainingAmount on any existing transactions for this student
        await TransactionModel.updateMany(
            {
                centerId: centerObjId,
                studentId: student._id,
                remainingAmount: { $gt: 0 },
            },
            {
                $set: { remainingAmount: 0 },
            }
        );

        // 2. If there is still an unpaid enrollment delta, record a 0-cash waiver transaction
        const unpaidEnrollmentDelta = Math.max(0, fin.expectedAmount - fin.totalPaid - (fin.totalWaived || 0));
        if (unpaidEnrollmentDelta > 0) {
            await TransactionModel.create({
                teacherId: new Types.ObjectId(ownerId),
                createdBy: new Types.ObjectId(recordedBy),
                centerId: centerObjId,
                studentId: student._id,
                studentName: student.studentName,
                gradeLevel: student.gradeLevel,
                type: TransactionType.INCOME,
                category:
                    enrollment?.type === CenterEnrollmentType.PRIVATE
                        ? TransactionCategory.CENTER_PRIVATE
                        : TransactionCategory.CENTER_PACKAGE,
                originalAmount: unpaidEnrollmentDelta,
                discountAmount: unpaidEnrollmentDelta,
                paidAmount: 0,
                remainingAmount: 0,
                description: `[إعفاء/إسقاط مديونية] ${data.reason?.trim() || 'إسقاط مديونية من شئون الطلاب'}`,
                date: new Date(),
            });
        }

        await cache.del(`center:affairs:v1:${centerId}`);

        return {
            studentId: student._id,
            studentName: student.studentName,
            waivedAmount: fin.totalRemainingDebt,
            message: `تم حذف وإسقاط مديونية الطالب (${student.studentName}) بقيمة ${fin.totalRemainingDebt} ج.م بنجاح`,
        };
    }
}

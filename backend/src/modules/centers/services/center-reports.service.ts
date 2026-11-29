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

export class CenterReportsService {
    // ══════════════════════════════════════════════════════════════════════════
    // 9. Comprehensive Reports (Financials, Teachers, Groups)
    // ══════════════════════════════════════════════════════════════════════════

    static async getReportsOverview(centerId: string, startDate?: string, endDate?: string) {
        const centerObjId = new Types.ObjectId(centerId);

        const dateFilter: any = { centerId: centerObjId };
        if (startDate && endDate) {
            const { start, end } = cairoDateRangeBounds(startDate, endDate);
            dateFilter.date = { $gte: start, $lte: end };
        }

        const { dayStart: todayStart, dayEnd: todayEnd } = cairoDateStrBounds(todayEgypt());

        const [stats, transactions, totalStudents, activeStudents, secCount, prepCount, primCount, checkInsToday] = await Promise.all([
            TransactionModel.aggregate([
                { $match: dateFilter },
                {
                    $group: {
                        _id: '$category',
                        totalPaid: { $sum: '$paidAmount' },
                        totalRemaining: { $sum: '$remainingAmount' },
                        totalOriginal: { $sum: '$originalAmount' },
                        count: { $sum: 1 },
                    },
                },
            ]),
            TransactionModel.find(dateFilter)
                .populate('centerTeacherId', 'name subject')
                .populate('createdBy', 'name')
                .sort({ date: -1 })
                .limit(50)
                .lean(),
            CenterStudentModel.countDocuments({ centerId: centerObjId }),
            CenterStudentModel.countDocuments({ centerId: centerObjId, isActive: true }),
            CenterStudentModel.countDocuments({ centerId: centerObjId, gradeLevel: { $regex: /ثانوي|SEC/i } }),
            CenterStudentModel.countDocuments({ centerId: centerObjId, gradeLevel: { $regex: /إعدادي|PREP/i } }),
            CenterStudentModel.countDocuments({ centerId: centerObjId, gradeLevel: { $regex: /ابتدائي|PRIM/i } }),
            CenterCheckInModel.countDocuments({
                centerId: centerObjId,
                date: {
                    $gte: todayStart,
                    $lte: todayEnd,
                },
            }),
        ]);

        const studentIds = transactions
            .map((t: any) => t.studentId)
            .filter(Boolean);

        const [centerStudents, legacyStudents] = studentIds.length > 0
            ? await Promise.all([
                CenterStudentModel.find({ _id: { $in: studentIds } }).select('studentName studentCode gradeLevel').lean(),
                StudentModel.find({ _id: { $in: studentIds } }).select('studentName studentCode gradeLevel').lean(),
            ])
            : [[], []];

        const studentInfoMap = new Map<string, any>();
        for (const s of legacyStudents) studentInfoMap.set(String(s._id), s);
        for (const s of centerStudents) studentInfoMap.set(String(s._id), s);

        const enrichedTransactions = transactions.map((tx: any) => {
            const stInfo = tx.studentId ? studentInfoMap.get(String(tx.studentId)) : null;
            const resolvedName = stInfo?.studentName || (tx as any).studentName || null;
            return {
                ...tx,
                studentId: stInfo
                    ? { _id: stInfo._id, studentName: stInfo.studentName, studentCode: stInfo.studentCode, gradeLevel: stInfo.gradeLevel }
                    : resolvedName
                        ? { _id: tx.studentId, studentName: resolvedName }
                        : null,
                centerStudentId: stInfo
                    ? { _id: stInfo._id, name: stInfo.studentName, studentCode: stInfo.studentCode }
                    : resolvedName
                        ? { _id: tx.studentId, name: resolvedName }
                        : null,
                paymentMethod: (tx as any).paymentMethod || 'CASH',
            };
        });

        let packageRevenue = 0;
        let privateRevenue = 0;
        let combinedRevenue = 0;
        let totalRevenue = 0;
        let totalDebt = 0;

        for (const s of stats) {
            if (s._id === TransactionCategory.CENTER_PACKAGE) packageRevenue += s.totalPaid;
            if (s._id === TransactionCategory.CENTER_PRIVATE) privateRevenue += s.totalPaid;
            if (s._id === TransactionCategory.CENTER_COMBINED) combinedRevenue += s.totalPaid;
            totalRevenue += s.totalPaid;
            totalDebt += s.totalRemaining;
        }

        const revenueSummary = {
            totalRevenue,
            packageRevenue,
            privateRevenue,
            combinedRevenue,
            totalDebt,
            transactionsCount: enrichedTransactions.length,
            breakdown: stats,
        };

        return {
            financials: revenueSummary,
            revenue: revenueSummary,
            students: {
                total: totalStudents,
                active: activeStudents,
                secondary: secCount,
                preparatory: prepCount,
                primary: primCount,
                stages: {
                    secondary: secCount,
                    preparatory: prepCount,
                    primary: primCount,
                },
            },
            todayCheckIns: checkInsToday,
            attendance: {
                checkInsToday,
            },
            recentTransactions: enrichedTransactions,
        };
    }

    static async getTeachersReport(centerId: string, startDate?: string, endDate?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const teachers = await CenterTeacherModel.find({ centerId: centerObjId }).sort({ name: 1 }).lean();

        const dateFilter: any = { centerId: centerObjId };
        if (startDate && endDate) {
            const { start, end } = cairoDateRangeBounds(startDate, endDate);
            dateFilter.date = { $gte: start, $lte: end };
        }

        const teacherReports = await Promise.all(
            teachers.map(async (teacher) => {
                const teacherObjId = teacher._id;

                const groups = await CenterGroupModel.find({
                    centerId: centerObjId,
                    centerTeacherId: teacherObjId,
                    isActive: true,
                }).lean();
                const groupIds = groups.map((g) => g._id);

                const [teacherTx, attendanceRecords, groupRosters] = await Promise.all([
                    TransactionModel.find({ ...dateFilter, centerTeacherId: teacherObjId }).lean(),
                    groupIds.length > 0
                        ? CenterAttendanceModel.find({ centerId: centerObjId, groupId: { $in: groupIds } }).lean()
                        : Promise.resolve([]),
                    Promise.all(groups.map((g) => CenterService.getEnrolledStudentsForClass(centerId, g))),
                ]);

                const uniqueStudentIds = new Set<string>();
                for (const roster of groupRosters) {
                    for (const st of roster.students) {
                        uniqueStudentIds.add(String(st._id));
                    }
                }

                const totalPaid = teacherTx.reduce((sum, tx) => sum + (tx.paidAmount || 0), 0);
                const totalRemaining = teacherTx.reduce((sum, tx) => sum + (tx.remainingAmount || 0), 0);

                let totalPresent = 0;
                let totalAbsent = 0;
                for (const att of attendanceRecords) {
                    if (att.status === 'PRESENT' || att.status === 'LATE') totalPresent++;
                    else if (att.status === 'ABSENT') totalAbsent++;
                }

                return {
                    teacher: {
                        _id: teacher._id,
                        name: teacher.name,
                        subject: teacher.subject,
                        phone: (teacher as any).phone || '',
                        commissionRate: (teacher as any).commissionRate ?? (teacher as any).commissionPercent ?? 0,
                        isActive: teacher.isActive,
                    },
                    groupsCount: groups.length,
                    studentsCount: uniqueStudentIds.size,
                    enrolledStudentsCount: uniqueStudentIds.size,
                    revenue: totalPaid,
                    remainingDebt: totalRemaining,
                    transactionsCount: teacherTx.length,
                    attendanceCount: attendanceRecords.length,
                    attendance: {
                        totalSessions: attendanceRecords.length,
                        present: totalPresent,
                        absent: totalAbsent,
                        attendanceRate: attendanceRecords.length > 0 ? Math.round((totalPresent / attendanceRecords.length) * 100) : 100,
                    },
                };
            })
        );

        return teacherReports;
    }

    static async getGroupsReport(centerId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const groups = await CenterGroupModel.find({ centerId: centerObjId, isActive: true })
            .populate('centerTeacherId', 'name subject')
            .sort({ gradeLevel: 1, name: 1 })
            .lean();

        const groupReports = await Promise.all(
            groups.map(async (group) => {
                const groupObjId = group._id;
                const escapedName = String(group.name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

                const [{ students: enrolledStudents }, attendanceRecords, transactions] = await Promise.all([
                    CenterService.getEnrolledStudentsForClass(centerId, group),
                    CenterAttendanceModel.find({ centerId: centerObjId, groupId: groupObjId }).lean(),
                    TransactionModel.find({
                        centerId: centerObjId,
                        $or: [
                            { groupId: groupObjId },
                            ...(escapedName ? [{ description: { $regex: new RegExp(escapedName, 'i') } }] : []),
                        ],
                    }).lean(),
                ]);

                const activeEnrollments = enrolledStudents.length;
                let totalPresent = 0;
                let totalAbsent = 0;
                for (const att of attendanceRecords) {
                    if (att.status === 'PRESENT' || att.status === 'LATE') totalPresent++;
                    else if (att.status === 'ABSENT') totalAbsent++;
                }

                const totalPaid = transactions.reduce((sum, tx) => sum + (tx.paidAmount || 0), 0);
                const fillRate = group.capacity ? Math.round((activeEnrollments / group.capacity) * 100) : null;

                return {
                    group: {
                        _id: group._id,
                        name: group.name,
                        teacher: (group.centerTeacherId as any)?.name || 'غير محدد',
                        subject: (group.centerTeacherId as any)?.subject || 'عام',
                        gradeLevel: group.gradeLevel,
                        groupType: group.groupType,
                        capacity: group.capacity,
                        schedule: group.schedule || [],
                        privateMonthlyPrice: group.privateMonthlyPrice,
                    },
                    enrolledCount: activeEnrollments,
                    fillRate,
                    revenue: totalPaid,
                    attendance: {
                        totalRecords: attendanceRecords.length,
                        present: totalPresent,
                        absent: totalAbsent,
                        attendanceRate: attendanceRecords.length > 0 ? Math.round((totalPresent / attendanceRecords.length) * 100) : 100,
                    },
                };
            })
        );

        return groupReports;
    }


    // ══════════════════════════════════════════════════════════════════════════
    // 11. Center Custom Broadcast Messages (رسائل مخصصة لأولياء الأمور)
    // ══════════════════════════════════════════════════════════════════════════

    static async resolveCenterMessageStudentIds(
        centerId: string,
        input: { targetType: 'GROUP' | 'GRADE'; groupId?: string | null; gradeLevel?: GradeLevel | null }
    ): Promise<{ studentIds: Types.ObjectId[]; groupName?: string; gradeLevel: GradeLevel }> {
        const centerObjId = new Types.ObjectId(centerId);

        if (input.targetType === 'GROUP') {
            if (!input.groupId || !Types.ObjectId.isValid(input.groupId)) {
                throw BadRequestException({ message: 'معرف الحصة مطلوب' });
            }
            const group = await CenterGroupModel.findOne({
                _id: input.groupId,
                centerId: centerObjId,
                isActive: true,
            }).lean();

            if (!group) {
                throw NotFoundException({ message: 'الحصة غير موجودة بالسنتر' });
            }

            const { students } = await CenterService.getEnrolledStudentsForClass(centerId, group);
            return {
                studentIds: students.map((s: any) => new Types.ObjectId(String(s._id))),
                groupName: group.name,
                gradeLevel: group.gradeLevel as GradeLevel,
            };
        }

        if (!input.gradeLevel) {
            throw BadRequestException({ message: 'الصف الدراسي مطلوب' });
        }

        const students = await CenterStudentModel.find({
            centerId: centerObjId,
            gradeLevel: input.gradeLevel,
            isActive: true,
        })
            .select('_id')
            .lean();

        return {
            studentIds: students.map((s) => s._id as Types.ObjectId),
            gradeLevel: input.gradeLevel,
        };
    }

    static async getCenterMessageAudience(
        centerId: string,
        query: { targetType: 'GROUP' | 'GRADE'; groupId?: string; gradeLevel?: GradeLevel }
    ) {
        const { studentIds } = await CenterService.resolveCenterMessageStudentIds(centerId, query);
        const targetStudentCount = studentIds.length;

        if (targetStudentCount === 0) {
            return {
                targetStudentCount: 0,
                reachedParentCount: 0,
                studentsWithoutParentCount: 0,
            };
        }

        const activeLinks = await ParentStudentModel.find({
            studentId: { $in: studentIds },
            status: 'ACTIVE',
        })
            .select('studentId parentId')
            .lean();

        const reachedParentCount = new Set(activeLinks.map((l) => l.parentId.toString())).size;
        const studentsWithParentCount = new Set(activeLinks.map((l) => l.studentId.toString())).size;
        const studentsWithoutParentCount = Math.max(0, targetStudentCount - studentsWithParentCount);

        return {
            targetStudentCount,
            reachedParentCount,
            studentsWithoutParentCount,
        };
    }

    static async createCenterMessage(
        centerId: string,
        sentBy: string,
        input: {
            targetType: 'GROUP' | 'GRADE';
            groupId?: string | null;
            gradeLevel?: GradeLevel | null;
            title?: string | null;
            body: string;
            clientRequestId: string;
        }
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const cleanRequestId = input.clientRequestId.trim();

        const existing = await TeacherMessageModel.findOne({
            centerId: centerObjId,
            clientRequestId: cleanRequestId,
        });

        if (existing) {
            const createdAtMs = existing.createdAt ? new Date(existing.createdAt).getTime() : 0;
            if (existing.status === 'SENDING' && createdAtMs > 0 && Date.now() - createdAtMs > 5 * 60 * 1000) {
                existing.status = 'FAILED';
                await existing.save();
            }
            return existing;
        }

        const { studentIds, groupName, gradeLevel } = await CenterService.resolveCenterMessageStudentIds(centerId, input);
        const targetStudentCount = studentIds.length;

        if (targetStudentCount === 0) {
            throw BadRequestException({ message: 'لا يوجد طلاب نشطين في نطاق الاستهداف المحدد' });
        }

        if (targetStudentCount > 2000) {
            throw BadRequestException({ message: 'الحد الأقصى للطلاب المستهدفين في الرسالة الواحدة هو 2000 طالب' });
        }

        const activeLinks = await ParentStudentModel.find({
            studentId: { $in: studentIds },
            status: 'ACTIVE',
        })
            .select('parentId')
            .lean();

        const reachedParentCount = new Set(activeLinks.map((l) => l.parentId.toString())).size;
        if (reachedParentCount === 0) {
            throw BadRequestException({
                message: 'لا يمكن إرسال الرسالة: لا يوجد أولياء أمور مربوطين بالطلاب المستهدفين على التطبيق',
            });
        }

        const docData: any = {
            teacherId: null,
            centerId: centerObjId,
            sentBy: new Types.ObjectId(sentBy),
            targetType: input.targetType,
            gradeLevel,
            body: input.body.trim(),
            clientRequestId: cleanRequestId,
            status: 'SENDING',
            targetStudentCount,
            reachedParentCount,
            pushSentCount: 0,
        };

        if (input.groupId && Types.ObjectId.isValid(input.groupId)) {
            docData.groupId = new Types.ObjectId(input.groupId);
        }
        if (groupName) {
            docData.groupName = groupName;
        }
        if (input.title?.trim()) {
            docData.title = input.title.trim();
        }

        const [message, centerDoc] = await Promise.all([
            TeacherMessageModel.create(docData),
            CenterModel.findById(centerId).select('name').lean(),
        ]);
        ParentPushService.notifyCenterMessage(
            String((message as any)._id),
            centerDoc?.name || 'السنتر',
            studentIds.map((id) => String(id))
        );
        return message;
    }

    static async getCenterMessages(centerId: string, query: { page?: number; limit?: number } = {}) {
        const centerObjId = new Types.ObjectId(centerId);
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

        await TeacherMessageModel.updateMany(
            {
                centerId: centerObjId,
                status: 'SENDING',
                createdAt: { $lt: fiveMinutesAgo },
            },
            { $set: { status: 'FAILED' } }
        );

        const page = Math.max(1, Number(query.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
        const skip = (page - 1) * limit;

        const [messages, total] = await Promise.all([
            TeacherMessageModel.find({ centerId: centerObjId })
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            TeacherMessageModel.countDocuments({ centerId: centerObjId }),
        ]);

        return {
            messages,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        };
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 12. Weekly Attendance Sheet Report & Printable HTML (كشف الحضور الأسبوعي)
    // ══════════════════════════════════════════════════════════════════════════

    static async getWeeklyAttendanceReport(
        centerId: string,
        query: {
            mode?: 'CLASSES' | 'QUICK_CHECKIN';
            stage?: string;
            gradeLevel?: string;
            groupId?: string;
            weekStart?: string;
            weekStartDate?: string;
        } = {}
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const mode = query.mode === 'QUICK_CHECKIN' ? 'QUICK_CHECKIN' : 'CLASSES';

        // Determine week start (default to most recent Saturday)
        const rawWeekStart = query.weekStart || query.weekStartDate;
        let startDate: Date;
        if (rawWeekStart) {
            startDate = new Date(rawWeekStart);
            startDate.setUTCHours(0, 0, 0, 0);
        } else {
            const now = new Date();
            const day = now.getUTCDay(); // 0=Sun .. 6=Sat
            const diffToSat = day === 6 ? 0 : day + 1;
            startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diffToSat, 0, 0, 0, 0));
        }

        const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
        const weekDays: { dateStr: string; dateObj: Date; dayName: string }[] = [];
        for (let i = 0; i < 7; i++) {
            const d = new Date(startDate.getTime() + i * 24 * 60 * 60 * 1000);
            const dateStr = d.toISOString().split('T')[0] || '';
            const dayName = ARABIC_DAYS[d.getUTCDay()] || '';
            weekDays.push({ dateStr, dateObj: d, dayName });
        }

        const endDate = new Date(startDate.getTime() + 7 * 24 * 60 * 60 * 1000 - 1);

        // Filter students / groups by gradeLevel or stage
        const gradeFilter: any = {};
        if (query.gradeLevel && query.gradeLevel !== 'ALL') {
            gradeFilter.gradeLevel = query.gradeLevel;
        } else if (query.stage && query.stage !== 'ALL') {
            if (query.stage === 'SECONDARY') {
                gradeFilter.gradeLevel = { $in: [GradeLevel.SEC_1, GradeLevel.SEC_2, GradeLevel.SEC_3] };
            } else if (query.stage === 'PREPARATORY') {
                gradeFilter.gradeLevel = { $in: [GradeLevel.PREP_1, GradeLevel.PREP_2, GradeLevel.PREP_3] };
            } else if (query.stage === 'PRIMARY') {
                gradeFilter.gradeLevel = {
                    $in: [
                        GradeLevel.PRIM_1,
                        GradeLevel.PRIM_2,
                        GradeLevel.PRIM_3,
                        GradeLevel.PRIM_4,
                        GradeLevel.PRIM_5,
                        GradeLevel.PRIM_6,
                    ],
                };
            }
        }

        const [center, groups, allStudents, enrollments, transactions] = await Promise.all([
            CenterModel.findById(centerId).select('name phone address').lean(),
            CenterGroupModel.find({
                centerId: centerObjId,
                isActive: true,
                ...(query.groupId && query.groupId !== 'ALL' ? { _id: new Types.ObjectId(query.groupId) } : {}),
                ...gradeFilter,
            })
                .populate('centerTeacherId', 'name subject')
                .sort({ gradeLevel: 1, name: 1 })
                .lean(),
            CenterStudentModel.find({
                centerId: centerObjId,
                isActive: true,
                ...gradeFilter,
            })
                .sort({ gradeLevel: 1, studentName: 1 })
                .lean(),
            CenterEnrollmentModel.find({
                centerId: centerObjId,
                isActive: true,
            })
                .populate('packageId', 'name monthlyPrice')
                .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                .lean(),
            TransactionModel.find({ centerId: centerObjId }).lean(),
        ]);

        const enrollmentMap = new Map<string, any>();
        for (const e of enrollments) {
            enrollmentMap.set(String(e.studentId), e);
        }

        const txMap = new Map<string, any[]>();
        for (const t of transactions) {
            if (!t.studentId) continue;
            const sid = String(t.studentId);
            const arr = txMap.get(sid) || [];
            arr.push(t);
            txMap.set(sid, arr);
        }

        // If groupId is specified, restrict students to those enrolled in that class
        let targetStudents = allStudents;
        if (query.groupId && query.groupId !== 'ALL' && groups.length > 0) {
            const { students: classStudents } = await CenterService.getEnrolledStudentsForClass(centerId, groups[0]);
            targetStudents = classStudents;
        }

        const dayEndByDate = new Map<string, Date>(
            weekDays.map((wd: any) => [wd.dateStr, cairoDateStrBounds(wd.dateStr).dayEnd])
        );

        if (mode === 'QUICK_CHECKIN') {
            const checkIns = await CenterCheckInModel.find({
                centerId: centerObjId,
                date: { $gte: startDate, $lte: endDate },
            }).lean();

            const checkInMap = new Map<string, any>();
            for (const ci of checkIns) {
                const dStr = new Date(ci.date).toISOString().split('T')[0];
                checkInMap.set(`${String(ci.studentId)}_${dStr}`, ci);
            }

            const rows = targetStudents.map((st: any) => {
                const sid = String(st._id);
                const enr = enrollmentMap.get(sid);
                const txs = txMap.get(sid) || [];
                const fin = CenterService.computeStudentDebtSummary(enr, txs);

                let presentDays = 0;
                let absentDays = 0;

                const days = weekDays.map((wd) => {
                    const ci = checkInMap.get(`${sid}_${wd.dateStr}`);
                    if (ci) {
                        presentDays++;
                        return {
                            date: wd.dateStr,
                            dayName: wd.dayName,
                            status: 'PRESENT',
                            time: ci.checkInTime
                                ? new Date(ci.checkInTime).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
                                : null,
                        };
                    }
                    const dayEnd = dayEndByDate.get(wd.dateStr);
                    if (st.createdAt && dayEnd && new Date(st.createdAt) > dayEnd) {
                        return {
                            date: wd.dateStr,
                            dayName: wd.dayName,
                            status: 'NONE',
                            time: null,
                        };
                    }
                    absentDays++;
                    return {
                        date: wd.dateStr,
                        dayName: wd.dayName,
                        status: 'ABSENT',
                        time: null,
                    };
                });

                return {
                    student: {
                        _id: st._id,
                        studentName: st.studentName,
                        studentCode: st.studentCode,
                        studentPhone: st.studentPhone,
                        parentPhone: st.parentPhone,
                        gradeLevel: st.gradeLevel,
                        studentType: enr?.type || st.studentType || 'PACKAGE',
                    },
                    days,
                    presentCount: presentDays,
                    absentCount: absentDays,
                    totalRemainingDebt: fin.totalRemainingDebt,
                    hasDebt: fin.hasDebt,
                };
            });

            return {
                centerName: center?.name || 'السنتر',
                mode,
                weekStart: weekDays[0]?.dateStr,
                weekEnd: weekDays[6]?.dateStr,
                weekDays: weekDays.map((w) => ({ date: w.dateStr, dayName: w.dayName })),
                groups,
                rows,
            };
        }

        // CLASSES Mode
        const attendanceRecords = await CenterAttendanceModel.find({
            centerId: centerObjId,
            date: { $gte: startDate, $lte: endDate },
            ...(query.groupId && query.groupId !== 'ALL' ? { groupId: new Types.ObjectId(query.groupId) } : {}),
        })
            .populate('groupId', 'name')
            .lean();

        const attByStudentDateGroup = new Map<string, any>();
        const extraAttByStudentDate = new Map<string, any[]>();
        for (const rec of attendanceRecords) {
            const dStr = new Date(rec.date).toISOString().split('T')[0];
            const gid = String((rec.groupId as any)?._id || rec.groupId);
            attByStudentDateGroup.set(`${String(rec.studentId)}_${dStr}_${gid}`, rec);

            const key = `${String(rec.studentId)}_${dStr}`;
            const list = extraAttByStudentDate.get(key) || [];
            list.push(rec);
            extraAttByStudentDate.set(key, list);
        }

        // Pre-index scheduled groups by normalized Arabic day name
        const groupsByDay = new Map<string, any[]>();
        for (const wd of weekDays) {
            const normDay = CenterService.normalizeArabicDay(wd.dayName);
            if (!groupsByDay.has(normDay)) {
                const dayGroups = groups.filter((g: any) =>
                    (g.schedule || []).some((s: any) => CenterService.normalizeArabicDay(s.day) === normDay)
                );
                groupsByDay.set(normDay, dayGroups);
            }
        }

        const isStudentEnrolledInGroup = (st: any, enr: any, group: any): boolean => {
            const gidStr = String(group._id);

            if (!enr) return false;
            const hasPkg =
                (enr.type === CenterEnrollmentType.PACKAGE || enr.type === CenterEnrollmentType.BOTH) &&
                (enr.packageGroups || []).some((gid: any) => String(gid) === gidStr);
            const hasPriv =
                (enr.type === CenterEnrollmentType.PRIVATE || enr.type === CenterEnrollmentType.BOTH) &&
                (enr.privateTeachers || []).some(
                    (pt: any) => String(pt.groupId?._id || pt.groupId) === gidStr
                );
            return Boolean(hasPkg || hasPriv);
        };

        const rows = targetStudents.map((st: any) => {
            const sid = String(st._id);
            const enr = enrollmentMap.get(sid);
            const txs = txMap.get(sid) || [];
            const fin = CenterService.computeStudentDebtSummary(enr, txs);

            let presentCount = 0;
            let absentCount = 0;

            const days = weekDays.map((wd) => {
                const dayEnd = dayEndByDate.get(wd.dateStr);
                const recordedList = extraAttByStudentDate.get(`${sid}_${wd.dateStr}`) || [];

                if (st.createdAt && dayEnd && new Date(st.createdAt) > dayEnd && recordedList.length === 0) {
                    return {
                        date: wd.dateStr,
                        dayName: wd.dayName,
                        status: 'NONE',
                        classes: [],
                    };
                }

                const normDay = CenterService.normalizeArabicDay(wd.dayName);
                const dayScheduledGroups = (groupsByDay.get(normDay) || []).filter((g: any) =>
                    isStudentEnrolledInGroup(st, enr, g)
                );

                const classes: Array<{ groupId: any; groupName: string; status: string }> = [];
                const seenGroupIds = new Set<string>();

                // 1. Add every scheduled class for this student on this day
                for (const grp of dayScheduledGroups) {
                    const gidStr = String(grp._id);
                    seenGroupIds.add(gidStr);
                    const rec = attByStudentDateGroup.get(`${sid}_${wd.dateStr}_${gidStr}`);
                    const status = rec ? rec.status : 'PENDING';
                    if (status === 'PRESENT' || status === 'LATE') presentCount++;
                    else if (status === 'ABSENT') absentCount++;

                    classes.push({
                        groupId: grp._id,
                        groupName: grp.name || 'حصة',
                        status,
                    });
                }

                // 2. Also include any attendance records recorded on this day for non-scheduled classes
                for (const r of recordedList) {
                    const gidStr = String((r.groupId as any)?._id || r.groupId);
                    if (seenGroupIds.has(gidStr)) continue;
                    seenGroupIds.add(gidStr);
                    if (r.status === 'PRESENT' || r.status === 'LATE') presentCount++;
                    else if (r.status === 'ABSENT') absentCount++;

                    classes.push({
                        groupId: (r.groupId as any)?._id || r.groupId,
                        groupName: (r.groupId as any)?.name || 'حصة',
                        status: r.status,
                    });
                }

                if (classes.length === 0) {
                    return {
                        date: wd.dateStr,
                        dayName: wd.dayName,
                        status: 'NONE',
                        classes: [],
                    };
                }

                const hasPresent = classes.some((c) => c.status === 'PRESENT' || c.status === 'LATE');
                const allAbsent = classes.every((c) => c.status === 'ABSENT');
                const allPending = classes.every((c) => c.status === 'PENDING');

                return {
                    date: wd.dateStr,
                    dayName: wd.dayName,
                    status: allPending ? 'PENDING' : hasPresent ? 'PRESENT' : allAbsent ? 'ABSENT' : 'MIXED',
                    classes,
                };
            });

            return {
                student: {
                    _id: st._id,
                    studentName: st.studentName,
                    studentCode: st.studentCode,
                    studentPhone: st.studentPhone,
                    parentPhone: st.parentPhone,
                    gradeLevel: st.gradeLevel,
                    studentType: enr?.type || st.studentType || 'PACKAGE',
                },
                days,
                presentCount,
                absentCount,
                totalRemainingDebt: fin.totalRemainingDebt,
                hasDebt: fin.hasDebt,
            };
        });

        return {
            centerName: center?.name || 'السنتر',
            mode,
            weekStart: weekDays[0]?.dateStr,
            weekEnd: weekDays[6]?.dateStr,
            weekDays: weekDays.map((w) => ({ date: w.dateStr, dayName: w.dayName })),
            groups,
            rows,
        };
    }

    static async generateWeeklyAttendancePrintHtml(centerId: string, query: any = {}) {
        const report = await CenterService.getWeeklyAttendanceReport(centerId, query);
        const modeTitle = report.mode === 'QUICK_CHECKIN' ? 'التحضير السريع (بوابة السنتر)' : 'تحضير الحصص الدراسية';
        const selectedGroup = query.groupId && query.groupId !== 'ALL'
            ? report.groups.find((g: any) => String(g._id) === String(query.groupId))
            : null;
        const subtitle = selectedGroup
            ? `${selectedGroup.name} - ${selectedGroup.gradeLevel}`
            : query.gradeLevel && query.gradeLevel !== 'ALL'
                ? `الصف الدراسي: ${query.gradeLevel}`
                : 'جميع الصفوف الدراسية';

        // Group rows by gradeLevel so each Grade prints cleanly under its header
        const rowsByGrade = new Map<string, any[]>();
        for (const r of report.rows) {
            const g = r.student.gradeLevel || 'غير محدد';
            const list = rowsByGrade.get(g) || [];
            list.push(r);
            rowsByGrade.set(g, list);
        }

        const dayHeadersHtml = report.weekDays
            .map(
                (wd) => `<th style="text-align:center;min-width:85px;">
                    <div>${wd.dayName}</div>
                    <div style="font-size:10px;font-weight:normal;color:#475569;">${wd.date}</div>
                </th>`
            )
            .join('');

        let sectionsHtml = '';
        if (rowsByGrade.size === 0) {
            sectionsHtml = `<div style="padding:30px;text-align:center;color:#64748b;border:1px dashed #cbd5e1;border-radius:8px;">لا توجد بيانات طلاب في هذا النطاق</div>`;
        } else {
            for (const [grade, gradeRows] of rowsByGrade.entries()) {
                const bodyRowsHtml = gradeRows
                    .map((row, idx) => {
                        const cellsHtml = row.days
                            .map((d: any) => {
                                if (report.mode === 'QUICK_CHECKIN') {
                                    if (d.status === 'PRESENT') {
                                        return `<td style="text-align:center;color:#15803d;font-weight:bold;background:#f0fdf4;">✓ حاضر${d.time ? `<div style="font-size:9px;color:#166534;">${d.time}</div>` : ''}</td>`;
                                    }
                                    return `<td style="text-align:center;color:#b91c1c;background:#fef2f2;">✗ غائب</td>`;
                                }
                                // CLASSES mode
                                if (!d.classes || d.classes.length === 0) {
                                    return `<td style="text-align:center;color:#94a3b8;">—</td>`;
                                }
                                const badges = d.classes
                                    .map((c: any) => {
                                        const isP = c.status === 'PRESENT' || c.status === 'LATE';
                                        const isPending = c.status === 'PENDING';
                                        const color = isPending ? '#475569' : isP ? '#15803d' : '#b91c1c';
                                        const bg = isPending ? '#f1f5f9' : isP ? '#dcfce7' : '#fee2e2';
                                        const mark = isPending ? '○' : isP ? '✓' : '✗';
                                        const shortName = String(c.groupName || '').replace(/^حصة\s+/, '').split('(')[0]?.trim();
                                        return `<div style="font-size:10px;margin:2px 0;padding:1px 4px;border-radius:4px;background:${bg};color:${color};font-weight:600;">${mark} ${shortName}</div>`;
                                    })
                                    .join('');
                                return `<td style="text-align:center;vertical-align:middle;">${badges}</td>`;
                            })
                            .join('');

                        const typeLabel = row.student.studentType === 'PACKAGE' ? 'باكيدج' : row.student.studentType === 'BOTH' ? 'باكيدج + برايفت' : 'برايفت';
                        const debtHtml = row.hasDebt
                            ? `<span style="color:#b91c1c;font-weight:bold;">${row.totalRemainingDebt} ج.م</span>`
                            : `<span style="color:#15803d;">خالص</span>`;

                        return `<tr>
                            <td style="text-align:center;font-weight:bold;">${idx + 1}</td>
                            <td style="font-weight:bold;">${row.student.studentName}</td>
                            <td style="text-align:center;font-family:monospace;">${row.student.studentCode}</td>
                            <td style="text-align:center;font-size:11px;">${typeLabel}</td>
                            <td style="text-align:center;font-size:11px;direction:ltr;">${row.student.parentPhone || row.student.studentPhone || '—'}</td>
                            ${cellsHtml}
                            <td style="text-align:center;color:#15803d;font-weight:bold;">${row.presentCount}</td>
                            <td style="text-align:center;color:#b91c1c;font-weight:bold;">${row.absentCount}</td>
                            <td style="text-align:center;">${debtHtml}</td>
                        </tr>`;
                    })
                    .join('');

                sectionsHtml += `
                <div class="grade-section">
                    <div class="grade-title">الصف الدراسي: ${grade} (${gradeRows.length} طالب)</div>
                    <table>
                        <thead>
                            <tr>
                                <th style="width:36px;">#</th>
                                <th style="min-width:150px;">اسم الطالب</th>
                                <th style="width:70px;">الكود</th>
                                <th style="width:70px;">الاشتراك</th>
                                <th style="width:95px;">هاتف ولي الأمر</th>
                                ${dayHeadersHtml}
                                <th style="width:55px;">حضور</th>
                                <th style="width:55px;">غياب</th>
                                <th style="width:80px;">المتبقي</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${bodyRowsHtml}
                        </tbody>
                    </table>
                </div>`;
            }
        }

        return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
    <meta charset="UTF-8" />
    <title>كشف الحضور والغياب الأسبوعي - ${report.centerName}</title>
    <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
    <style>
        @page { size: A4 landscape; margin: 10mm; }
        * { box-sizing: border-box; font-family: 'Cairo', sans-serif; }
        body { margin: 0; padding: 16px; color: #0f172a; background: #fff; font-size: 12px; }
        .no-print { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; padding: 12px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; }
        .btn-print { background: #2563eb; color: #fff; border: none; padding: 8px 20px; border-radius: 8px; font-weight: 700; cursor: pointer; font-size: 13px; }
        .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
        .header h1 { margin: 0 0 4px 0; font-size: 20px; font-weight: 800; }
        .header p { margin: 0; color: #475569; font-size: 12px; }
        .grade-section { margin-bottom: 24px; page-break-inside: avoid; }
        .grade-title { background: #1e293b; color: #fff; padding: 6px 12px; border-radius: 6px 6px 0 0; font-weight: 700; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; }
        th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: right; }
        th { background: #f1f5f9; font-weight: 700; font-size: 11px; }
        @media print {
            .no-print { display: none !important; }
            body { padding: 0; }
        }
    </style>
</head>
<body>
    <div class="no-print">
        <div><strong>معاينة طباعة كشف الحضور والغياب الأسبوعي</strong> — ${subtitle}</div>
        <button class="btn-print" onclick="window.print()">طباعة الكشف الآن</button>
    </div>
    <div class="header">
        <div>
            <h1>${report.centerName} — كشف الحضور والغياب الأسبوعي</h1>
            <p>النظام: ${modeTitle} | ${subtitle}</p>
        </div>
        <div style="text-align:left;">
            <div><strong>الفترة:</strong> من ${report.weekStart} إلى ${report.weekEnd}</div>
            <div style="font-size:11px;color:#64748b;">تاريخ الطباعة: ${new Date().toLocaleDateString('ar-EG')}</div>
        </div>
    </div>
    ${sectionsHtml}
</body>
</html>`;
    }

}

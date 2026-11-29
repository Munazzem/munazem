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

export class CenterAttendanceService {
    /**
     * Safely resolves an offline client-provided scannedAt timestamp.
     * Clamps to within [now - 30d, now + 5m] so tampered clocks cannot corrupt records.
     */
    static resolveClientScannedAt(raw?: string | Date | null): Date {
        if (!raw) return new Date();
        const parsed = new Date(raw);
        if (Number.isNaN(parsed.getTime())) return new Date();
        const now = Date.now();
        const minAllowed = now - 30 * 24 * 60 * 60 * 1000;
        const maxAllowed = now + 5 * 60 * 1000;
        if (parsed.getTime() < minAllowed || parsed.getTime() > maxAllowed) {
            return new Date();
        }
        return parsed;
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 7. Center Attendance (Quick Attendance — no sessions)
    // ══════════════════════════════════════════════════════════════════════════

    static async recordAttendance(centerId: string, recordedBy: string, data: any) {
        // Normalize date to start of day UTC
        const recordDate = new Date(data.date);
        recordDate.setUTCHours(0, 0, 0, 0);
        const scannedAt = CenterAttendanceService.resolveClientScannedAt(data.scannedAt);

        // Verify group belongs to center
        const group = await CenterGroupModel.findOne({ _id: data.groupId, centerId, isActive: true }).lean();
        if (!group) throw NotFoundException({ message: 'المجموعة غير موجودة بالسنتر' });

        return await CenterAttendanceModel.findOneAndUpdate(
            {
                groupId: data.groupId,
                studentId: data.studentId,
                date: recordDate,
            },
            {
                $set: {
                    centerId,
                    groupId: data.groupId,
                    studentId: data.studentId,
                    date: recordDate,
                    status: data.status,
                    source: data.source || 'MANUAL',
                    notes: data.notes || '',
                    scannedAt,
                    recordedBy,
                },
            },
            { upsert: true, new: true }
        ).lean();
    }

    static async bulkRecordAttendance(centerId: string, recordedBy: string, data: any) {
        const recordDate = new Date(data.date);
        recordDate.setUTCHours(0, 0, 0, 0);

        const group = await CenterGroupModel.findOne({ _id: data.groupId, centerId, isActive: true }).lean();
        if (!group) throw NotFoundException({ message: 'المجموعة غير موجودة بالسنتر' });

        const operations = data.records.map((r: any) => ({
            updateOne: {
                filter: {
                    groupId: data.groupId,
                    studentId: r.studentId,
                    date: recordDate,
                },
                update: {
                    $set: {
                        centerId,
                        groupId: data.groupId,
                        studentId: r.studentId,
                        date: recordDate,
                        status: r.status,
                        source: r.source || 'MANUAL',
                        notes: r.notes || '',
                        scannedAt: CenterAttendanceService.resolveClientScannedAt(r.scannedAt),
                        recordedBy,
                    },
                },
                upsert: true,
            },
        }));

        await CenterAttendanceModel.bulkWrite(operations);
        return { success: true, count: operations.length };
    }

    static async getGroupAttendance(centerId: string, groupId: string, dateStr: string) {
        const recordDate = new Date(dateStr);
        recordDate.setUTCHours(0, 0, 0, 0);

        return await CenterAttendanceModel.find({
            centerId,
            groupId,
            date: recordDate,
        })
            .populate('studentId', 'studentName studentCode barcode')
            .populate('recordedBy', 'name role')
            .lean();
    }

    static async getStudentAttendance(centerId: string, studentId: string, query: any = {}) {
        const filter: any = { centerId, studentId };
        if (query.groupId) filter.groupId = query.groupId;
        if (query.startDate && query.endDate) {
            const start = new Date(query.startDate);
            start.setUTCHours(0, 0, 0, 0);
            const end = new Date(query.endDate);
            end.setUTCHours(23, 59, 59, 999);
            filter.date = { $gte: start, $lte: end };
        }

        return await CenterAttendanceModel.find(filter)
            .populate('groupId', 'name gradeLevel groupType')
            .sort({ date: -1 })
            .lean();
    }

    // ── Helper: Resolve Student by ID, Card, Barcode, Code, or Phone ─────────
    static async resolveCenterStudentByCode(centerId: string, rawInput: string) {
        let rawCode = String(rawInput || '').trim();
        if (!rawCode) throw BadRequestException({ message: 'كود أو باركود أو هاتف الطالب مطلوب' });

        if (rawCode.includes('/card/')) {
            rawCode = rawCode.split('/card/').pop()?.split(/[?#]/)[0]?.trim() || rawCode;
        }

        let student: any = null;
        if (Types.ObjectId.isValid(rawCode)) {
            student = await CenterStudentModel.findOne({ _id: rawCode, centerId }).lean();
        }

        if (!student) {
            const matchedCard = await CardModel.findOne({
                centerId,
                $or: [{ cardNumber: rawCode }, { cardNumber: rawCode.toUpperCase() }, { cardToken: rawCode }],
            }).lean();
            if (matchedCard?.centerStudentId) {
                student = await CenterStudentModel.findOne({ _id: matchedCard.centerStudentId, centerId }).lean();
            }
        }

        if (!student) {
            const escaped = rawCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            student = await CenterStudentModel.findOne({
                centerId,
                $or: [
                    { barcode: rawCode },
                    { barcode: rawCode.toUpperCase() },
                    { studentCode: { $regex: new RegExp(`^${escaped}$`, 'i') } },
                    { studentPhone: rawCode },
                    { parentPhone: rawCode },
                ],
            }).lean();
        }

        if (!student) {
            const escaped = rawCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            student = await StudentModel.findOne({
                centerId,
                $or: [
                    { barcode: rawCode },
                    { studentCode: { $regex: new RegExp(`^${escaped}$`, 'i') } },
                    { phone: rawCode },
                ],
            }).lean();
        }

        if (!student) {
            throw NotFoundException({ message: `لم يتم العثور على طالب بالكود أو الباركود: "${rawCode}"` });
        }

        return student;
    }

    // ── Helper: Normalize Arabic Day Name ────────────────────────────────────
    static normalizeArabicDay(day?: string | null): string {
        if (!day) return '';
        return day
            .trim()
            .replace(/[إأآ]/g, 'ا')
            .replace(/ة/g, 'ه');
    }

    static getCairoArabicDay(dateInput?: string | Date): string {
        const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
        const d = dateInput ? new Date(dateInput) : new Date();
        const dayIndex = new Date(d.toLocaleString('en-US', { timeZone: 'Africa/Cairo' })).getDay();
        return ARABIC_DAYS[dayIndex] || 'السبت';
    }

    // ── Helper: Get Enrolled Students for a Specific Class (Group) ───────────
    static async getEnrolledStudentsForClass(centerId: string, group: any) {
        const centerObjId = new Types.ObjectId(centerId);
        const groupObjId = new Types.ObjectId(String(group._id));

        // Only return students explicitly enrolled in this group via packageGroups or privateTeachers.groupId.
        // Un-enrolled students or students who excluded this group are never implicitly pulled into every class of their grade.
        const orConditions: any[] = [
            {
                type: { $in: [CenterEnrollmentType.PACKAGE, CenterEnrollmentType.BOTH] },
                packageGroups: groupObjId,
            },
            {
                type: { $in: [CenterEnrollmentType.PRIVATE, CenterEnrollmentType.BOTH] },
                'privateTeachers.groupId': groupObjId,
            },
        ];

        const enrollments = await CenterEnrollmentModel.find({
            centerId: centerObjId,
            isActive: true,
            $or: orConditions,
        })
            .populate('packageId', 'name gradeLevel monthlyPrice')
            .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
            .lean();

        const enrollmentMap = new Map<string, any>();
        const explicitStudentIds: Types.ObjectId[] = [];

        for (const e of enrollments) {
            const sid = String(e.studentId);
            enrollmentMap.set(sid, e);
            explicitStudentIds.push(new Types.ObjectId(sid));
        }

        if (explicitStudentIds.length === 0) {
            return { students: [], enrollmentMap };
        }

        const students = await CenterStudentModel.find({
            centerId: centerObjId,
            isActive: true,
            _id: { $in: explicitStudentIds },
        })
            .sort({ studentName: 1 })
            .lean();

        return { students, enrollmentMap };
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 7A. Center Scheduled Classes / Sessions (حصص اليوم والتحضير بالسناب شوت)
    // ══════════════════════════════════════════════════════════════════════════

    static async getTodayCenterSessions(centerId: string, query: any = {}) {
        const centerObjId = new Types.ObjectId(centerId);
        const dateStr = query.date || new Date().toISOString().split('T')[0];
        const sessionDate = new Date(dateStr);
        sessionDate.setUTCHours(0, 0, 0, 0);

        const arabicDay = CenterService.getCairoArabicDay(dateStr);
        const normalizedTargetDay = CenterService.normalizeArabicDay(arabicDay);

        // Fetch active groups (classes) in this center
        const groupFilter: any = { centerId: centerObjId, isActive: true };
        if (query.gradeLevel && query.gradeLevel !== 'ALL') {
            groupFilter.gradeLevel = query.gradeLevel;
        } else if (query.stage && query.stage !== 'ALL') {
            if (query.stage === 'SECONDARY') {
                groupFilter.gradeLevel = { $in: [GradeLevel.SEC_1, GradeLevel.SEC_2, GradeLevel.SEC_3] };
            } else if (query.stage === 'PREPARATORY') {
                groupFilter.gradeLevel = { $in: [GradeLevel.PREP_1, GradeLevel.PREP_2, GradeLevel.PREP_3] };
            } else if (query.stage === 'PRIMARY') {
                groupFilter.gradeLevel = {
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

        const [groups, existingSessions] = await Promise.all([
            CenterGroupModel.find(groupFilter)
                .populate('centerTeacherId', 'name subject')
                .sort({ gradeLevel: 1, name: 1 })
                .lean(),
            CenterSessionModel.find({
                centerId: centerObjId,
                sessionDate,
            }).lean(),
        ]);

        const existingByGroupId = new Map<string, any>();
        for (const s of existingSessions) {
            existingByGroupId.set(String(s.groupId), s);
        }

        // Auto-create SCHEDULED sessions ONLY for groups scheduled on arabicDay.
        // Never persist DB sessions for unscheduled groups when includeAllClasses is true.
        const includeAll = query.includeAllClasses === 'true' || query.includeAllClasses === true;
        for (const group of groups) {
            const gidStr = String(group._id);
            if (existingByGroupId.has(gidStr)) continue;

            const matchingSlot = (group.schedule || []).find(
                (slot: any) => CenterService.normalizeArabicDay(slot.day) === normalizedTargetDay
            );

            if (matchingSlot) {
                const tch = group.centerTeacherId as any;
                const teacherObjId = tch?._id || group.centerTeacherId;

                const upserted = await CenterSessionModel.findOneAndUpdate(
                    {
                        centerId: centerObjId,
                        groupId: group._id,
                        sessionDate,
                    },
                    {
                        $setOnInsert: {
                            centerId: centerObjId,
                            groupId: group._id,
                            centerTeacherId: teacherObjId,
                            gradeLevel: group.gradeLevel,
                            subject: tch?.subject || group.name,
                            sessionDate,
                            scheduledDay: matchingSlot.day || arabicDay,
                            scheduledTime: matchingSlot.time || '04:00 م',
                            status: 'SCHEDULED',
                            presentStudents: [],
                            absentStudents: [],
                            totalEnrolled: 0,
                            presentCount: 0,
                            absentCount: 0,
                        },
                    },
                    { upsert: true, new: true }
                ).lean();

                existingByGroupId.set(gidStr, upserted);
            }
        }

        // Now enrich all sessions for groups in groupFilter
        const targetGroupIds = groups.map((g) => g._id);
        const sessions = await CenterSessionModel.find({
            centerId: centerObjId,
            sessionDate,
            groupId: { $in: targetGroupIds },
        })
            .populate({
                path: 'groupId',
                select: 'name gradeLevel groupType schedule capacity privateMonthlyPrice centerTeacherId',
                populate: { path: 'centerTeacherId', select: 'name subject' },
            })
            .populate('centerTeacherId', 'name subject')
            .sort({ gradeLevel: 1, scheduledTime: 1 })
            .lean();

        // Live attendance counts for non-completed sessions
        const attendanceAgg = await CenterAttendanceModel.aggregate([
            {
                $match: {
                    centerId: centerObjId,
                    date: sessionDate,
                    groupId: { $in: targetGroupIds },
                },
            },
            {
                $group: {
                    _id: { groupId: '$groupId', status: '$status' },
                    count: { $sum: 1 },
                },
            },
        ]);

        const liveCountsMap = new Map<string, { present: number; absent: number }>();
        for (const item of attendanceAgg) {
            const gid = String(item._id.groupId);
            const current = liveCountsMap.get(gid) || { present: 0, absent: 0 };
            if (item._id.status === 'PRESENT' || item._id.status === 'LATE') {
                current.present += item.count;
            } else if (item._id.status === 'ABSENT') {
                current.absent += item.count;
            }
            liveCountsMap.set(gid, current);
        }

        const staleUnscheduledIds: Types.ObjectId[] = [];
        const sessionByGroupId = new Map<string, any>();
        for (const session of sessions) {
            const gid = String((session.groupId as any)?._id || session.groupId);
            sessionByGroupId.set(gid, session);
        }

        const enrichedFromDb = await Promise.all(
            sessions.map(async (session: any) => {
                const group = session.groupId;
                const gid = String(group?._id || session.groupId);
                const live = liveCountsMap.get(gid) || { present: 0, absent: 0 };

                let totalEnrolled = session.totalEnrolled || 0;
                if (session.status !== 'COMPLETED' && group) {
                    const { students } = await CenterService.getEnrolledStudentsForClass(centerId, group);
                    totalEnrolled = students.length;
                }

                const presentVal = session.status === 'COMPLETED' ? session.presentCount : live.present;
                const absentVal = session.status === 'COMPLETED' ? session.absentCount : live.absent;
                const matchingSlot = (group?.schedule || []).find(
                    (slot: any) => CenterService.normalizeArabicDay(slot.day) === normalizedTargetDay
                );
                const isScheduledToday = Boolean(matchingSlot);
                if (!isScheduledToday) {
                    if (session.status === 'SCHEDULED' && presentVal === 0 && absentVal === 0) {
                        staleUnscheduledIds.push(session._id);
                    }
                    if (!includeAll) {
                        return null;
                    }
                }

                return {
                    ...session,
                    sessionStatus: session.status,
                    subject: session.subject || (session.centerTeacherId as any)?.subject || (group?.centerTeacherId as any)?.subject || group?.name || '',
                    scheduledTime: session.scheduledTime || matchingSlot?.time || group?.schedule?.[0]?.time || '',
                    group: group || null,
                    teacher: session.centerTeacherId || group?.centerTeacherId || null,
                    session,
                    scheduledSlots: matchingSlot ? [matchingSlot] : group?.schedule || [],
                    isScheduledToday,
                    enrolledCount: totalEnrolled,
                    totalEnrolled,
                    presentCount: presentVal,
                    absentCount: absentVal,
                    lateCount: 0,
                    excusedCount: 0,
                };
            })
        );

        // Clean up any stale empty SCHEDULED docs that were previously auto-created for unscheduled days
        if (staleUnscheduledIds.length > 0) {
            await CenterSessionModel.deleteMany({
                _id: { $in: staleUnscheduledIds },
                status: 'SCHEDULED',
                presentStudents: { $size: 0 },
                absentStudents: { $size: 0 },
            });
        }

        let enrichedSessions = enrichedFromDb.filter((item): item is NonNullable<typeof item> => item !== null);

        // When includeAllClasses is true, include all remaining active groups in-memory without persisting DB sessions
        if (includeAll) {
            const unpersistedGroups = groups.filter((g) => !sessionByGroupId.has(String(g._id)));
            const virtualSessions = await Promise.all(
                unpersistedGroups.map(async (group: any) => {
                    const gid = String(group._id);
                    const live = liveCountsMap.get(gid) || { present: 0, absent: 0 };
                    const { students } = await CenterService.getEnrolledStudentsForClass(centerId, group);
                    const totalEnrolled = students.length;
                    const tch = group.centerTeacherId as any;
                    const firstSlot = group.schedule?.[0];

                    return {
                        _id: gid,
                        centerId: centerObjId,
                        groupId: group,
                        centerTeacherId: tch || null,
                        gradeLevel: group.gradeLevel,
                        subject: tch?.subject || group.name || '',
                        sessionDate,
                        scheduledDay: firstSlot?.day || arabicDay,
                        scheduledTime: firstSlot?.time || '',
                        status: 'SCHEDULED',
                        sessionStatus: 'SCHEDULED',
                        group,
                        teacher: tch || null,
                        session: null,
                        scheduledSlots: group.schedule || [],
                        isScheduledToday: false,
                        enrolledCount: totalEnrolled,
                        totalEnrolled,
                        presentCount: live.present,
                        absentCount: live.absent,
                        lateCount: 0,
                        excusedCount: 0,
                    };
                })
            );

            enrichedSessions = [...enrichedSessions, ...virtualSessions];
        }

        const gradeOrderList = Object.values(GradeLevel);
        enrichedSessions.sort((a, b) => {
            const gradeA = a.group?.gradeLevel || a.gradeLevel || '';
            const gradeB = b.group?.gradeLevel || b.gradeLevel || '';
            const idxA = gradeOrderList.indexOf(gradeA as any);
            const idxB = gradeOrderList.indexOf(gradeB as any);
            const ordA = idxA !== -1 ? idxA : 999;
            const ordB = idxB !== -1 ? idxB : 999;
            if (ordA !== ordB) return ordA - ordB;
            return String(a.scheduledTime || '').localeCompare(String(b.scheduledTime || ''));
        });

        return {
            date: dateStr,
            arabicDay,
            sessions: enrichedSessions,
            classes: enrichedSessions,
            totalSessions: enrichedSessions.length,
        };
    }

    static async resolveCenterSessionDoc(centerId: string, sessionIdOrGroupId: string, dateStr?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        let session = await CenterSessionModel.findOne({
            _id: sessionIdOrGroupId,
            centerId: centerObjId,
        })
            .populate({
                path: 'groupId',
                select: 'name gradeLevel groupType schedule capacity privateMonthlyPrice centerTeacherId',
                populate: { path: 'centerTeacherId', select: 'name subject' },
            })
            .populate('centerTeacherId', 'name subject')
            .populate('completedBy', 'name');

        if (!session) {
            // Treat sessionIdOrGroupId as a groupId and find or create session for dateStr
            const group = await CenterGroupModel.findOne({
                _id: sessionIdOrGroupId,
                centerId: centerObjId,
            })
                .populate('centerTeacherId', 'name subject')
                .lean();

            if (!group) throw NotFoundException({ message: 'الحصة غير موجودة' });

            const targetDateStr: string = dateStr || new Date().toISOString().split('T')[0] || '';
            const sessionDate = new Date(targetDateStr);
            sessionDate.setUTCHours(0, 0, 0, 0);
            const arabicDay = CenterService.getCairoArabicDay(targetDateStr);
            const normalizedTargetDay = CenterService.normalizeArabicDay(arabicDay);
            const matchingSlot =
                (group.schedule || []).find(
                    (slot: any) => CenterService.normalizeArabicDay(slot.day) === normalizedTargetDay
                ) || (group.schedule && group.schedule[0]) || { day: arabicDay, time: '04:00 م' };
            const tch = group.centerTeacherId as any;

            session = await CenterSessionModel.findOneAndUpdate(
                {
                    centerId: centerObjId,
                    groupId: group._id,
                    sessionDate,
                },
                {
                    $setOnInsert: {
                        centerId: centerObjId,
                        groupId: group._id,
                        centerTeacherId: tch?._id || group.centerTeacherId,
                        gradeLevel: group.gradeLevel,
                        subject: tch?.subject || group.name,
                        sessionDate,
                        scheduledDay: matchingSlot.day || arabicDay,
                        scheduledTime: matchingSlot.time || '04:00 م',
                        status: 'SCHEDULED',
                        presentStudents: [],
                        absentStudents: [],
                        totalEnrolled: 0,
                        presentCount: 0,
                        absentCount: 0,
                    },
                },
                { upsert: true, new: true }
            )
                .populate({
                    path: 'groupId',
                    select: 'name gradeLevel groupType schedule capacity privateMonthlyPrice centerTeacherId',
                    populate: { path: 'centerTeacherId', select: 'name subject' },
                })
                .populate('centerTeacherId', 'name subject')
                .populate('completedBy', 'name');
        }

        return session;
    }

    static async getCenterSessionById(centerId: string, sessionId: string, dateStr?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const sessionDoc = await CenterService.resolveCenterSessionDoc(centerId, sessionId, dateStr);
        if (!sessionDoc) throw NotFoundException({ message: 'الحصة غير موجودة' });
        const session = sessionDoc.toObject();

        const group = session.groupId as any;
        if (!group) throw NotFoundException({ message: 'بيانات الحصة غير مكتملة' });

        const attendanceRecords = await CenterAttendanceModel.find({
            centerId: centerObjId,
            groupId: group._id,
            date: session.sessionDate,
        }).lean();

        const attendanceByStudentId = new Map<string, any>();
        for (const rec of attendanceRecords) {
            attendanceByStudentId.set(String(rec.studentId), rec);
        }

        const sessionCairoDate = todayEgypt(new Date(session.sessionDate));
        const { dayEnd: sessionDayEnd } = cairoDateStrBounds(sessionCairoDate);

        // 1. COMPLETED sessions strictly preserve their frozen attendance snapshot.
        // Adding/editing students or package groups later NEVER alters past completed sessions.
        if (session.status === 'COMPLETED') {
            const rawSnap = [
                ...(Array.isArray(session.presentStudents) ? session.presentStudents : []),
                ...(Array.isArray(session.absentStudents) ? session.absentStudents : []),
            ];

            const snapshotMap = new Map<string, any>();
            for (const item of rawSnap) {
                const sid = String(item.studentId);
                if (!snapshotMap.has(sid)) {
                    snapshotMap.set(sid, item);
                }
            }
            if (snapshotMap.size === 0 && attendanceRecords.length > 0) {
                for (const rec of attendanceRecords) {
                    const sid = String(rec.studentId);
                    snapshotMap.set(sid, {
                        studentId: rec.studentId,
                        status: rec.status,
                        scannedAt: rec.scannedAt || null,
                    });
                }
            }

            const snapStudentIds = Array.from(snapshotMap.values()).map(
                (s: any) => new Types.ObjectId(String(s.studentId))
            );

            const [studentDocs, enrollmentDocs, allTransactions] =
                snapStudentIds.length > 0
                    ? await Promise.all([
                          CenterStudentModel.find({ _id: { $in: snapStudentIds }, centerId: centerObjId }).lean(),
                          CenterEnrollmentModel.find({
                              centerId: centerObjId,
                              studentId: { $in: snapStudentIds },
                              isActive: true,
                          })
                              .populate('packageId', 'name gradeLevel monthlyPrice')
                              .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                              .lean(),
                          TransactionModel.find({
                              centerId: centerObjId,
                              studentId: { $in: snapStudentIds },
                          }).lean(),
                      ])
                    : [[], [], []];

            const studentDocMap = new Map<string, any>();
            for (const st of studentDocs) studentDocMap.set(String(st._id), st);

            const enrollmentMap = new Map<string, any>();
            for (const enr of enrollmentDocs) enrollmentMap.set(String(enr.studentId), enr);

            const txByStudentId = new Map<string, any[]>();
            for (const tx of allTransactions) {
                if (!tx.studentId) continue;
                const sid = String(tx.studentId);
                const arr = txByStudentId.get(sid) || [];
                arr.push(tx);
                txByStudentId.set(sid, arr);
            }

            let presentCount = 0;
            let absentCount = 0;
            let lateCount = 0;
            let debtCount = 0;

            const studentsWithStatus = Array.from(snapshotMap.values())
                .map((snap: any) => {
                    const sid = String(snap.studentId);
                    const st = studentDocMap.get(sid);
                    const att = attendanceByStudentId.get(sid);
                    const enr = enrollmentMap.get(sid);
                    const txs = txByStudentId.get(sid) || [];
                    const financialStatus = CenterService.computeStudentDebtSummary(enr, txs);

                    if (financialStatus.hasDebt) debtCount++;

                    const status = snap.status || att?.status || 'ABSENT';
                    if (status === 'PRESENT' || status === 'EXCUSED') presentCount++;
                    else if (status === 'LATE') {
                        presentCount++;
                        lateCount++;
                    } else {
                        absentCount++;
                    }

                    const enrollmentType = enr?.type || st?.studentType || 'PACKAGE';
                    const packageName = (enr?.packageId as any)?.name || null;

                    return {
                        _id: snap.studentId,
                        studentName: st?.studentName || snap.studentName || 'طالب',
                        studentCode: st?.studentCode || snap.studentCode || '',
                        studentPhone: st?.studentPhone ?? snap.studentPhone ?? null,
                        parentPhone: st?.parentPhone ?? snap.parentPhone ?? null,
                        gradeLevel: st?.gradeLevel || group.gradeLevel,
                        barcode: st?.barcode || null,
                        studentType: enrollmentType,
                        enrollmentType,
                        packageName,
                        attendanceStatus: status,
                        status,
                        scannedAt: snap.scannedAt || att?.scannedAt || null,
                        source: att?.source || null,
                        notes: att?.notes || '',
                        financialStatus,
                    };
                })
                .sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', 'ar'));

            return {
                session: {
                    ...session,
                    totalEnrolled: studentsWithStatus.length,
                    presentCount,
                    absentCount,
                },
                group,
                teacher: (session.centerTeacherId as any) || (group.centerTeacherId as any) || null,
                students: studentsWithStatus,
                stats: {
                    totalEnrolled: studentsWithStatus.length,
                    presentCount,
                    absentCount,
                    lateCount,
                    pendingCount: 0,
                    debtCount,
                },
            };
        }

        // 2. Non-completed session: only include currently enrolled students created on or before sessionDate
        const { students: rawEnrolledStudents, enrollmentMap } = await CenterService.getEnrolledStudentsForClass(centerId, group);
        const enrolledStudents = rawEnrolledStudents.filter(
            (st: any) => !st.createdAt || new Date(st.createdAt) <= sessionDayEnd
        );

        // Also include make-up students ONLY if they attended / were excused (ignore stale ABSENT records from removed groups)
        const extraStudentIds: Types.ObjectId[] = [];
        const enrolledSet = new Set(enrolledStudents.map((s: any) => String(s._id)));

        for (const rec of attendanceRecords) {
            const sid = String(rec.studentId);
            if (
                !enrolledSet.has(sid) &&
                (rec.status === AttendanceStatus.PRESENT ||
                    rec.status === AttendanceStatus.LATE ||
                    rec.status === AttendanceStatus.EXCUSED)
            ) {
                extraStudentIds.push(new Types.ObjectId(sid));
            }
        }

        let allStudents = [...enrolledStudents];
        if (extraStudentIds.length > 0) {
            const extraDocs = await CenterStudentModel.find({ _id: { $in: extraStudentIds }, centerId: centerObjId }).lean();
            allStudents.push(...extraDocs);
        }

        const allStudentIds = allStudents.map((s: any) => s._id);
        const allTransactions = await TransactionModel.find({
            centerId: centerObjId,
            studentId: { $in: allStudentIds },
        }).lean();

        const txByStudentId = new Map<string, any[]>();
        for (const tx of allTransactions) {
            if (!tx.studentId) continue;
            const sid = String(tx.studentId);
            const arr = txByStudentId.get(sid) || [];
            arr.push(tx);
            txByStudentId.set(sid, arr);
        }

        // Ensure enrollmentMap has enrollments for extra students too
        if (extraStudentIds.length > 0) {
            const extraEnrollments = await CenterEnrollmentModel.find({
                centerId: centerObjId,
                studentId: { $in: extraStudentIds },
                isActive: true,
            })
                .populate('packageId', 'name gradeLevel monthlyPrice')
                .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                .lean();
            for (const e of extraEnrollments) {
                enrollmentMap.set(String(e.studentId), e);
            }
        }

        let presentCount = 0;
        let absentCount = 0;
        let lateCount = 0;
        let pendingCount = 0;
        let debtCount = 0;

        const studentsWithStatus = allStudents.map((st: any) => {
            const sid = String(st._id);
            const att = attendanceByStudentId.get(sid);
            const enr = enrollmentMap.get(sid);
            const txs = txByStudentId.get(sid) || [];
            const financialStatus = CenterService.computeStudentDebtSummary(enr, txs);

            if (financialStatus.hasDebt) debtCount++;

            const status = att?.status || (session.status === 'COMPLETED' ? 'ABSENT' : 'PENDING');
            if (status === 'PRESENT') presentCount++;
            else if (status === 'LATE') {
                presentCount++;
                lateCount++;
            } else if (status === 'ABSENT') absentCount++;
            else pendingCount++;

            const enrollmentType = enr?.type || st.studentType || 'PACKAGE';
            const packageName = (enr?.packageId as any)?.name || null;

            return {
                _id: st._id,
                studentName: st.studentName,
                studentCode: st.studentCode,
                studentPhone: st.studentPhone,
                parentPhone: st.parentPhone,
                gradeLevel: st.gradeLevel,
                barcode: st.barcode,
                studentType: enrollmentType,
                enrollmentType,
                packageName,
                attendanceStatus: status,
                status: status === 'PENDING' ? null : status,
                scannedAt: att?.scannedAt || null,
                source: att?.source || null,
                notes: att?.notes || '',
                financialStatus,
            };
        });

        return {
            session: {
                ...session,
                totalEnrolled: allStudents.length,
                presentCount,
                absentCount,
            },
            group,
            teacher: (session.centerTeacherId as any) || (group.centerTeacherId as any) || null,
            students: studentsWithStatus,
            stats: {
                totalEnrolled: allStudents.length,
                presentCount,
                absentCount,
                lateCount,
                pendingCount,
                debtCount,
            },
        };
    }

    static async recordCenterSessionAttendance(
        centerId: string,
        sessionId: string,
        recordedBy: string,
        data: { studentIdOrCode: string; status?: string; source?: string; notes?: string | null; date?: string; scannedAt?: string | Date }
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const session = await CenterService.resolveCenterSessionDoc(centerId, sessionId, data.date);

        if (!session) throw NotFoundException({ message: 'الحصة غير موجودة' });

        const group = session.groupId as any;
        if (!group) throw NotFoundException({ message: 'بيانات الحصة غير مكتملة' });

        // Resolve student by ID, Card, Barcode, Code, or Phone
        const student = await CenterService.resolveCenterStudentByCode(centerId, data.studentIdOrCode);

        // Check enrollment to verify if Private student is enrolled in this class
        const enrollment = await CenterEnrollmentModel.findOne({
            centerId: centerObjId,
            studentId: student._id,
            isActive: true,
        })
            .populate('packageId', 'name gradeLevel monthlyPrice')
            .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
            .lean();

        const isPkgOrMixedGroup =
            group.groupType === CenterGroupType.PACKAGE || group.groupType === CenterGroupType.MIXED;

        if (enrollment) {
            const hasPkgGroup =
                (enrollment.type === CenterEnrollmentType.PACKAGE || enrollment.type === CenterEnrollmentType.BOTH) &&
                (enrollment.packageGroups || []).some((gid: any) => String(gid) === String(group._id));
            const hasPrivGroup =
                (enrollment.type === CenterEnrollmentType.PRIVATE || enrollment.type === CenterEnrollmentType.BOTH) &&
                (enrollment.privateTeachers || []).some(
                    (pt: any) => String(pt.groupId?._id || pt.groupId) === String(group._id)
                );
            const isLegacyUnscopedPackage =
                (enrollment.type === CenterEnrollmentType.PACKAGE || enrollment.type === CenterEnrollmentType.BOTH) &&
                enrollment.packageGroups === undefined &&
                isPkgOrMixedGroup &&
                student.gradeLevel === group.gradeLevel;

            if (!hasPkgGroup && !hasPrivGroup && !isLegacyUnscopedPackage) {
                throw BadRequestException({
                    message: `الطالب "${student.studentName}" غير مسجل في هذه الحصة (${group.name})`,
                });
            }
        } else {
            if (
                student.studentType === 'PRIVATE' ||
                !isPkgOrMixedGroup ||
                student.gradeLevel !== group.gradeLevel
            ) {
                throw BadRequestException({
                    message: `الطالب "${student.studentName}" غير مسجل في هذه الحصة (${group.name})`,
                });
            }
        }

        const newStatus = (data.status || AttendanceStatus.PRESENT) as AttendanceStatus;

        // Check previous status before update
        const previousAttendance = await CenterAttendanceModel.findOne({
            centerId: centerObjId,
            groupId: group._id,
            studentId: student._id,
            date: session.sessionDate,
        }).lean();

        const resolvedScannedAt = CenterAttendanceService.resolveClientScannedAt(data.scannedAt);
        const updatedAttendance = await CenterAttendanceModel.findOneAndUpdate(
            {
                centerId: centerObjId,
                groupId: group._id,
                studentId: student._id,
                date: session.sessionDate,
            },
            {
                $set: {
                    centerId: centerObjId,
                    groupId: group._id,
                    studentId: student._id,
                    date: session.sessionDate,
                    status: newStatus,
                    source: data.source || 'MANUAL',
                    notes: data.notes || '',
                    scannedAt: resolvedScannedAt,
                    recordedBy: new Types.ObjectId(recordedBy),
                },
            },
            { upsert: true, new: true }
        ).lean();

        // Also sync with CenterCheckInModel if marked PRESENT or LATE
        if (newStatus === AttendanceStatus.PRESENT || newStatus === AttendanceStatus.LATE) {
            await CenterCheckInModel.findOneAndUpdate(
                {
                    centerId: centerObjId,
                    studentId: student._id,
                    date: session.sessionDate,
                },
                {
                    $setOnInsert: {
                        checkInTime: resolvedScannedAt,
                        source: data.source === 'QR_SCAN' ? 'QR_SCAN' : 'MANUAL',
                        recordedBy: new Types.ObjectId(recordedBy),
                    },
                    $addToSet: {
                        attendedGroups: group._id,
                    },
                },
                { upsert: true }
            );
        }

        const wasCompleted = session.status === 'COMPLETED';
        if (session.status === 'SCHEDULED') {
            session.status = 'IN_PROGRESS';
            await session.save();
        } else if (wasCompleted) {
            // Rebuild session snapshot and send correction notification if status changed
            const allAtt = await CenterAttendanceModel.find({
                centerId: centerObjId,
                groupId: group._id,
                date: session.sessionDate,
            })
                .populate('studentId', 'studentName studentCode studentPhone parentPhone')
                .lean();

            const presentSnap: any[] = [];
            const absentSnap: any[] = [];
            for (const rec of allAtt) {
                const st = rec.studentId as any;
                if (!st) continue;
                const snapItem = {
                    studentId: st._id,
                    studentName: st.studentName,
                    studentCode: st.studentCode,
                    studentPhone: st.studentPhone || null,
                    parentPhone: st.parentPhone || null,
                    status: rec.status,
                    scannedAt: rec.scannedAt || null,
                };
                if (rec.status === 'PRESENT' || rec.status === 'LATE' || rec.status === 'EXCUSED') {
                    presentSnap.push(snapItem);
                } else {
                    absentSnap.push(snapItem);
                }
            }

            session.presentStudents = presentSnap;
            session.absentStudents = absentSnap;
            session.presentCount = presentSnap.length;
            session.absentCount = absentSnap.length;
            session.totalEnrolled = presentSnap.length + absentSnap.length;
            await session.save();

            // Send [تصحيح] notification to parent app if status changed after session completion
            if (!previousAttendance || previousAttendance.status !== newStatus) {
                const centerDoc = await CenterModel.findById(centerId).select('name').lean();
                const tch = (session.centerTeacherId as any) || (group.centerTeacherId as any);
                ParentPushService.notifyCenterAttendanceCorrection({
                    sessionId: String(session._id),
                    centerId,
                    centerName: centerDoc?.name || 'السنتر',
                    studentId: String(student._id),
                    studentName: student.studentName,
                    groupName: group.name,
                    subject: session.subject || tch?.subject || group.name,
                    teacherName: tch?.name || '',
                    sessionDate: session.sessionDate,
                    oldStatus: previousAttendance?.status || 'ABSENT',
                    newStatus: newStatus === AttendanceStatus.ABSENT ? 'ABSENT' : 'PRESENT',
                });
            }
        }

        // Send IMMEDIATE attendance notification to parent on Scan / Present before session completion
        if (
            !wasCompleted &&
            (newStatus === AttendanceStatus.PRESENT || newStatus === AttendanceStatus.LATE)
        ) {
            const centerDoc = await CenterModel.findById(centerId).select('name').lean();
            const tch = (session.centerTeacherId as any) || (group.centerTeacherId as any);
            ParentPushService.notifyCenterSessionInstantAttendance({
                sessionId: String(session._id),
                centerId,
                centerName: centerDoc?.name || 'السنتر',
                studentId: String(student._id),
                studentName: student.studentName,
                groupName: group.name,
                subject: session.subject || tch?.subject || group.name,
                teacherName: tch?.name || '',
                sessionDate: session.sessionDate,
                status: newStatus === AttendanceStatus.LATE ? 'LATE' : 'PRESENT',
                scannedAt: updatedAttendance?.scannedAt || new Date(),
            });
        }

        // Query previous session attendance for this student in this group (last time only)
        const prevSessionRec = await CenterAttendanceModel.findOne({
            centerId: centerObjId,
            groupId: group._id,
            studentId: student._id,
            date: { $lt: session.sessionDate },
        })
            .sort({ date: -1 })
            .select('status date')
            .lean();

        let previousSessionAttendance: {
            hasHistory: boolean;
            lastStatus: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED' | null;
            lastDate: string | null;
            label: string;
        };

        if (!prevSessionRec) {
            previousSessionAttendance = {
                hasHistory: false,
                lastStatus: null,
                lastDate: null,
                label: 'أول حصة مسجّلة للطالب في هذه المجموعة',
            };
        } else {
            const prevDateFormatted = new Date(prevSessionRec.date).toLocaleDateString('ar-EG', {
                weekday: 'long',
                day: 'numeric',
                month: 'numeric',
            });
            const st = prevSessionRec.status as 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
            const statusText =
                st === 'ABSENT'
                    ? 'كان غائب الحصة اللي فاتت'
                    : st === 'LATE'
                    ? 'حضر متأخر الحصة اللي فاتت'
                    : st === 'EXCUSED'
                    ? 'كان مستأذن الحصة اللي فاتت'
                    : 'حضر الحصة اللي فاتت';
            previousSessionAttendance = {
                hasHistory: true,
                lastStatus: st,
                lastDate: new Date(prevSessionRec.date).toISOString(),
                label: `${statusText} (${prevDateFormatted})`,
            };
        }

        // Compute student's financial debt status for immediate UI feedback on scan
        const transactions = await TransactionModel.find({
            centerId: centerObjId,
            studentId: student._id,
        }).lean();

        const financialStatus = CenterService.computeStudentDebtSummary(enrollment, transactions);

        return {
            attendance: updatedAttendance,
            student: {
                _id: student._id,
                studentName: student.studentName,
                studentCode: student.studentCode,
                studentPhone: student.studentPhone,
                parentPhone: student.parentPhone,
                gradeLevel: student.gradeLevel,
                barcode: student.barcode,
                studentType: enrollment?.type || student.studentType || 'PACKAGE',
            },
            financialStatus,
            previousAttendance: previousSessionAttendance,
            sessionStatus: session.status,
            isCorrection: wasCompleted,
            isPostCompletionEdit: wasCompleted,
        };
    }

    static async completeCenterSession(centerId: string, sessionId: string, completedBy: string, dateStr?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const session = await CenterService.resolveCenterSessionDoc(centerId, sessionId, dateStr);

        if (!session) throw NotFoundException({ message: 'الحصة غير موجودة' });

        const group = session.groupId as any;
        if (!group) throw NotFoundException({ message: 'بيانات الحصة غير مكتملة' });

        const { students: rawEnrolledStudents } = await CenterService.getEnrolledStudentsForClass(centerId, group);
        const sessionCairoDate = todayEgypt(new Date(session.sessionDate));
        const { dayEnd: sessionDayEnd } = cairoDateStrBounds(sessionCairoDate);
        const enrolledStudents = rawEnrolledStudents.filter(
            (st: any) => !st.createdAt || new Date(st.createdAt) <= sessionDayEnd
        );

        const existingAttendance = await CenterAttendanceModel.find({
            centerId: centerObjId,
            groupId: group._id,
            date: session.sessionDate,
        }).lean();

        const attMap = new Map<string, any>();
        for (const rec of existingAttendance) {
            attMap.set(String(rec.studentId), rec);
        }

        // Mark all enrolled students without an attendance record as ABSENT
        const bulkAbsentOps: any[] = [];
        for (const st of enrolledStudents) {
            const sid = String(st._id);
            if (!attMap.has(sid)) {
                bulkAbsentOps.push({
                    updateOne: {
                        filter: {
                            centerId: centerObjId,
                            groupId: group._id,
                            studentId: st._id,
                            date: session.sessionDate,
                        },
                        update: {
                            $set: {
                                centerId: centerObjId,
                                groupId: group._id,
                                studentId: st._id,
                                date: session.sessionDate,
                                status: AttendanceStatus.ABSENT,
                                source: 'MANUAL',
                                notes: 'غياب تلقائي عند إنهاء الحصة',
                                scannedAt: new Date(),
                                recordedBy: new Types.ObjectId(completedBy),
                            },
                        },
                        upsert: true,
                    },
                });
            }
        }

        if (bulkAbsentOps.length > 0) {
            await CenterAttendanceModel.bulkWrite(bulkAbsentOps);
        }

        // Fetch final attendance records to build snapshot
        const finalAttendance = await CenterAttendanceModel.find({
            centerId: centerObjId,
            groupId: group._id,
            date: session.sessionDate,
        })
            .populate('studentId', 'studentName studentCode studentPhone parentPhone')
            .lean();

        const presentStudents: any[] = [];
        const absentStudents: any[] = [];

        for (const rec of finalAttendance) {
            const st = rec.studentId as any;
            if (!st) continue;
            const snap = {
                studentId: st._id,
                studentName: st.studentName,
                studentCode: st.studentCode,
                studentPhone: st.studentPhone || null,
                parentPhone: st.parentPhone || null,
                status: rec.status,
                scannedAt: rec.scannedAt || null,
            };
            if (rec.status === 'PRESENT' || rec.status === 'LATE' || rec.status === 'EXCUSED') {
                presentStudents.push(snap);
            } else {
                absentStudents.push(snap);
            }
        }

        session.status = 'COMPLETED';
        session.completedAt = new Date();
        session.completedBy = new Types.ObjectId(completedBy);
        session.presentStudents = presentStudents;
        session.absentStudents = absentStudents;
        session.presentCount = presentStudents.length;
        session.absentCount = absentStudents.length;
        session.totalEnrolled = presentStudents.length + absentStudents.length;
        session.notificationsSentAt = new Date();
        await session.save();

        // Dispatch batch parent app notifications for both present and absent students
        const centerDoc = await CenterModel.findById(centerId).select('name').lean();
        const tch = (session.centerTeacherId as any) || (group.centerTeacherId as any);

        ParentPushService.notifyCenterSessionAttendanceBatch({
            sessionId: String(session._id),
            centerId,
            centerName: centerDoc?.name || 'السنتر',
            groupName: group.name,
            subject: session.subject || tch?.subject || group.name,
            teacherName: tch?.name || '',
            sessionDate: session.sessionDate,
            startTime: session.scheduledTime || '',
            completedAt: session.completedAt,
            items: [...presentStudents, ...absentStudents].map((s) => ({
                studentId: String(s.studentId),
                studentName: s.studentName,
                status: s.status,
                scannedAt: s.scannedAt,
            })),
        });

        return {
            session: session.toObject(),
            stats: {
                totalEnrolled: session.totalEnrolled,
                presentCount: session.presentCount,
                absentCount: session.absentCount,
            },
            notifications: {
                sentCount: presentStudents.length + absentStudents.length,
            },
        };
    }

    // ── Gate / Reception Daily Check-In ──────────────────────────────────────

    static async checkInStudent(centerId: string, recordedBy: string, data: any) {
        const student = await CenterService.resolveCenterStudentByCode(centerId, data.studentIdOrCode);

        // 2. Normalize date to start of day UTC
        const checkDate = data.date ? new Date(data.date) : new Date();
        checkDate.setUTCHours(0, 0, 0, 0);

        // 3. Determine today's day name in Arabic (Cairo timezone)
        const todayArabicDay = CenterService.getCairoArabicDay(data.date);
        const normalizedToday = CenterService.normalizeArabicDay(todayArabicDay);

        // 4. Find active enrollment in this center
        const enrollment = await CenterEnrollmentModel.findOne({
            centerId,
            studentId: student._id,
            isActive: true,
        })
            .populate('packageId', 'name gradeLevel monthlyPrice teachers')
            .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
            .lean();

        // 5. Gather enrolled group IDs (strictly respecting PACKAGE vs PRIVATE & grade-level fallback)
        const candidateGroupIds: Types.ObjectId[] = [];
        let needsGradePackageFallback = false;

        if (enrollment) {
            if (enrollment.type === 'PACKAGE' || enrollment.type === 'BOTH') {
                if (enrollment.packageGroups && enrollment.packageGroups.length > 0) {
                    candidateGroupIds.push(...enrollment.packageGroups);
                } else if (
                    (enrollment.packageId as any)?.teachers &&
                    Array.isArray((enrollment.packageId as any).teachers)
                ) {
                    const pkgGroupIds = (enrollment.packageId as any).teachers
                        .map((t: any) => t.groupId)
                        .filter(Boolean);
                    if (pkgGroupIds.length > 0) {
                        candidateGroupIds.push(...pkgGroupIds.map((id: any) => new Types.ObjectId(String(id))));
                    } else {
                        needsGradePackageFallback = true;
                    }
                } else {
                    needsGradePackageFallback = true;
                }
            }
            if ((enrollment.type === 'PRIVATE' || enrollment.type === 'BOTH') && enrollment.privateTeachers && enrollment.privateTeachers.length > 0) {
                for (const pt of enrollment.privateTeachers) {
                    const gid = (pt.groupId as any)?._id || pt.groupId;
                    if (gid) candidateGroupIds.push(new Types.ObjectId(String(gid)));
                }
            }
        } else if (student.studentType !== 'PRIVATE') {
            needsGradePackageFallback = true;
        }

        const groupQueryOr: any[] = [];
        if (candidateGroupIds.length > 0) {
            groupQueryOr.push({ _id: { $in: candidateGroupIds } });
        }
        if (needsGradePackageFallback) {
            groupQueryOr.push({
                gradeLevel: student.gradeLevel,
                groupType: { $in: [CenterGroupType.PACKAGE, CenterGroupType.MIXED] },
            });
        }

        let allEnrolledGroups: any[] = [];
        if (groupQueryOr.length > 0) {
            allEnrolledGroups = await CenterGroupModel.find({
                centerId,
                isActive: true,
                $or: groupQueryOr,
            })
                .populate('centerTeacherId', 'name subject')
                .lean();
        }

        // 6. Partition groups into scheduled today vs other days
        const scheduledTodayGroups: any[] = [];
        const otherEnrolledGroups: any[] = [];

        for (const group of allEnrolledGroups) {
            const scheduleEntry = group.schedule?.find(
                (s: any) => CenterService.normalizeArabicDay(s.day) === normalizedToday
            );
            const tch = group.centerTeacherId;
            const groupInfo = {
                _id: group._id,
                name: group.name,
                gradeLevel: group.gradeLevel,
                groupType: group.groupType,
                centerTeacher: tch ? { _id: tch._id, name: tch.name, subject: tch.subject } : null,
                scheduleTime: scheduleEntry?.time || null,
                schedule: group.schedule,
                isAttended: false,
            };

            if (scheduleEntry) {
                scheduledTodayGroups.push(groupInfo);
            } else {
                otherEnrolledGroups.push(groupInfo);
            }
        }

        // 7. Check if student already checked in today
        const existingCheckIn = await CenterCheckInModel.findOne({
            centerId,
            studentId: student._id,
            date: checkDate,
        }).lean();

        const isNewCheckIn = !existingCheckIn;

        // 8. Get attendances already recorded in CenterAttendanceModel for today (restricted to today's scheduled groups)
        const scheduledTodayIdSet = new Set<string>(scheduledTodayGroups.map((g) => String(g._id)));

        const existingAttendances = await CenterAttendanceModel.find({
            centerId,
            studentId: student._id,
            date: checkDate,
        }).lean();

        const attendedGroupSet = new Set<string>(
            existingAttendances
                .filter(
                    (a) =>
                        (a.status === 'PRESENT' || a.status === 'LATE') &&
                        scheduledTodayIdSet.has(a.groupId.toString())
                )
                .map((a) => a.groupId.toString())
        );

        if (existingCheckIn?.attendedGroups) {
            for (const gid of existingCheckIn.attendedGroups) {
                if (scheduledTodayIdSet.has(gid.toString())) {
                    attendedGroupSet.add(gid.toString());
                }
            }
        }

        // 9. Determine target groupIds to mark PRESENT on this check-in (strictly restricted to today's scheduled classes):
        const rawTargetGroupIds: string[] =
            Array.isArray(data.groupIds) && data.groupIds.length > 0
                ? data.groupIds.map((id: any) => String(id)).filter((id: string) => scheduledTodayIdSet.has(id))
                : data.autoAttendScheduledToday && attendedGroupSet.size === 0
                ? scheduledTodayGroups.map((g) => String(g._id))
                : [];
        const targetGroupIds = rawTargetGroupIds;

        const clientCheckInTime = CenterAttendanceService.resolveClientScannedAt(data.scannedAt || data.checkInTime);
        if (targetGroupIds.length > 0) {
            for (const gid of targetGroupIds) {
                attendedGroupSet.add(gid.toString());
                await CenterAttendanceModel.findOneAndUpdate(
                    { centerId, groupId: gid, studentId: student._id, date: checkDate },
                    {
                        $set: {
                            status: 'PRESENT',
                            source: data.source || 'GATE_CHECKIN',
                            scannedAt: clientCheckInTime,
                            recordedBy,
                        },
                    },
                    { upsert: true, new: true }
                );
                await CenterSessionModel.updateOne(
                    { centerId, groupId: gid, sessionDate: checkDate, status: 'SCHEDULED' },
                    { $set: { status: 'IN_PROGRESS' } }
                );
            }
        }

        // 10. Upsert CenterCheckIn
        const attendedGroupIdsArray = Array.from(attendedGroupSet).map((id) => new Types.ObjectId(id));
        const checkIn = await CenterCheckInModel.findOneAndUpdate(
            {
                centerId,
                studentId: student._id,
                date: checkDate,
            },
            {
                $set: {
                    checkInTime: existingCheckIn ? existingCheckIn.checkInTime : clientCheckInTime,
                    source: data.source || 'QR_SCAN',
                    attendedGroups: attendedGroupIdsArray,
                    recordedBy,
                    notes: data.notes || existingCheckIn?.notes || null,
                },
            },
            { upsert: true, new: true }
        ).lean();

        // 10.1 Notify parents via push & in-app notification on new check-in
        if (!existingCheckIn) {
            const attendedNames = allEnrolledGroups
                .filter((g) => attendedGroupSet.has(g._id.toString()))
                .map((g) => g.centerTeacherId?.subject || g.name)
                .filter(Boolean);

            CenterModel.findById(centerId).select('name').lean().then((centerDoc) => {
                ParentPushService.notifyCenterCheckIn({
                    studentId: student._id.toString(),
                    studentName: student.studentName,
                    centerId: centerId.toString(),
                    centerName: centerDoc?.name || 'السنتر',
                    checkInTime: checkIn?.checkInTime || new Date(),
                    source: data.source || 'QR_SCAN',
                    groupNames: attendedNames,
                });
            }).catch(() => { });
        }

        // 10.2 Fetch previous day attendance for this student (last recorded day before today)
        const [prevDayAtt, prevDayCheckIn] = await Promise.all([
            CenterAttendanceModel.findOne({
                centerId: new Types.ObjectId(centerId),
                studentId: student._id,
                date: { $lt: checkDate },
            })
                .sort({ date: -1 })
                .select('status date')
                .lean(),
            CenterCheckInModel.findOne({
                centerId: new Types.ObjectId(centerId),
                studentId: student._id,
                date: { $lt: checkDate },
            })
                .sort({ date: -1 })
                .select('date')
                .lean(),
        ]);

        let previousDayAttendance: {
            hasHistory: boolean;
            lastStatus: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED' | null;
            lastDate: string | null;
            label: string;
        };

        const prevAttTime = prevDayAtt ? new Date(prevDayAtt.date).getTime() : 0;
        const prevCiTime = prevDayCheckIn ? new Date(prevDayCheckIn.date).getTime() : 0;

        if (!prevAttTime && !prevCiTime) {
            previousDayAttendance = {
                hasHistory: false,
                lastStatus: null,
                lastDate: null,
                label: 'أول يوم حضور مسجّل للطالب بالسنتر',
            };
        } else if (prevAttTime >= prevCiTime && prevDayAtt) {
            const dStr = new Date(prevDayAtt.date).toLocaleDateString('ar-EG', {
                weekday: 'long',
                day: 'numeric',
                month: 'numeric',
            });
            const st = prevDayAtt.status as 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
            previousDayAttendance = {
                hasHistory: true,
                lastStatus: st,
                lastDate: new Date(prevDayAtt.date).toISOString(),
                label:
                    st === 'ABSENT'
                        ? `كان غائب اليوم اللي فات (${dStr})`
                        : `حضر اليوم اللي فات (${dStr})`,
            };
        } else {
            const dStr = new Date(prevDayCheckIn!.date).toLocaleDateString('ar-EG', {
                weekday: 'long',
                day: 'numeric',
                month: 'numeric',
            });
            previousDayAttendance = {
                hasHistory: true,
                lastStatus: 'PRESENT',
                lastDate: new Date(prevDayCheckIn!.date).toISOString(),
                label: `حضر اليوم اللي فات (${dStr})`,
            };
        }

        // 11. Annotate isAttended on groups
        for (const g of scheduledTodayGroups) {
            g.isAttended = attendedGroupSet.has(g._id.toString());
        }
        for (const g of otherEnrolledGroups) {
            g.isAttended = attendedGroupSet.has(g._id.toString());
        }

        // 12. True Financial calculation (considering enrollment net price & transactions)
        const transactions = await TransactionModel.find({
            centerId: new Types.ObjectId(centerId),
            studentId: student._id,
        }).lean();

        const financialStatus = CenterService.computeStudentDebtSummary(enrollment, transactions);

        let packageName: string | null = null;
        if (enrollment?.packageId) {
            packageName = (enrollment.packageId as any)?.name || null;
        }

        const privateTeachersSummary: string[] = [];
        if (enrollment?.privateTeachers && enrollment.privateTeachers.length > 0) {
            for (const pt of enrollment.privateTeachers) {
                const gidStr = String((pt.groupId as any)?._id || pt.groupId);
                const tch = allEnrolledGroups.find((g) => g._id.toString() === gidStr)?.centerTeacherId
                    || (pt.centerTeacherId ? await CenterTeacherModel.findById(pt.centerTeacherId).select('name subject').lean() : null);
                if (tch) {
                    privateTeachersSummary.push(`${tch.name}${tch.subject ? ` (${tch.subject})` : ''}`);
                }
            }
        }

        return {
            student,
            checkIn,
            isNewCheckIn,
            todayArabicDay,
            scheduledTodayGroups,
            otherEnrolledGroups,
            attendedGroupIds: Array.from(attendedGroupSet),
            financialStatus,
            previousAttendance: previousDayAttendance,
            enrollmentSummary: {
                type: enrollment?.type || null,
                packageName,
                privateTeachersSummary,
            },
        };
    }

    static async updateCheckInGroups(centerId: string, recordedBy: string, data: any) {
        const studentId = data.studentId;
        const checkDate = data.date ? new Date(data.date) : new Date();
        checkDate.setUTCHours(0, 0, 0, 0);

        const todayArabicDay = CenterService.getCairoArabicDay(data.date);
        const normalizedToday = CenterService.normalizeArabicDay(todayArabicDay);

        const rawGroupIds: string[] = data.groupIds || [];
        const rawObjectIds = rawGroupIds
            .filter((id) => Types.ObjectId.isValid(id))
            .map((id) => new Types.ObjectId(id));

        // Filter strictly to groups scheduled on today
        const candidateGroups = rawObjectIds.length > 0
            ? await CenterGroupModel.find({
                  _id: { $in: rawObjectIds },
                  centerId,
                  isActive: true,
              })
                  .select('_id schedule')
                  .lean()
            : [];

        const validTodayGroupIds = candidateGroups
            .filter((g: any) =>
                (g.schedule || []).some(
                    (s: any) => CenterService.normalizeArabicDay(s.day) === normalizedToday
                )
            )
            .map((g: any) => String(g._id));

        const groupIds: string[] = validTodayGroupIds;
        const groupObjectIds = groupIds.map((id) => new Types.ObjectId(id));

        // 1. Update check-in record
        const checkIn = await CenterCheckInModel.findOneAndUpdate(
            { centerId, studentId, date: checkDate },
            { $set: { attendedGroups: groupObjectIds, recordedBy } },
            { upsert: true, new: true }
        ).lean();

        // 2. Mark PRESENT in CenterAttendance for selected groups & transition sessions to IN_PROGRESS
        for (const gid of groupIds) {
            await CenterAttendanceModel.findOneAndUpdate(
                { centerId, groupId: gid, studentId, date: checkDate },
                {
                    $set: {
                        status: 'PRESENT',
                        source: 'GATE_CHECKIN',
                        scannedAt: new Date(),
                        recordedBy,
                    },
                },
                { upsert: true }
            );
            await CenterSessionModel.updateOne(
                { centerId, groupId: gid, sessionDate: checkDate, status: 'SCHEDULED' },
                { $set: { status: 'IN_PROGRESS' } }
            );
        }

        // 3. Remove GATE_CHECKIN attendances for groups that were deselected
        await CenterAttendanceModel.deleteMany({
            centerId,
            studentId,
            date: checkDate,
            groupId: { $nin: groupObjectIds },
            source: 'GATE_CHECKIN',
        });

        return { success: true, checkIn };
    }

    static async getDailyCheckIns(centerId: string, query: any = {}) {
        const centerObjId = new Types.ObjectId(centerId);
        const checkDate = query.date ? new Date(query.date) : new Date();
        checkDate.setUTCHours(0, 0, 0, 0);

        const filter: any = {
            centerId: centerObjId,
            date: checkDate,
        };

        const checkIns = await CenterCheckInModel.find(filter)
            .populate('studentId', 'studentName studentCode studentPhone parentPhone gradeLevel barcode studentType')
            .populate({
                path: 'attendedGroups',
                select: 'name gradeLevel centerTeacherId groupType schedule',
                populate: { path: 'centerTeacherId', select: 'name subject' },
            })
            .populate('recordedBy', 'name')
            .sort({ checkInTime: -1 })
            .lean();

        // In-memory search filter if search term provided
        let filtered = checkIns;
        if (query.search && query.search.trim()) {
            const s = query.search.trim().toLowerCase();
            filtered = checkIns.filter((ci: any) => {
                const st = ci.studentId;
                if (!st) return false;
                return (
                    st.studentName?.toLowerCase().includes(s) ||
                    st.studentCode?.toLowerCase().includes(s) ||
                    st.studentPhone?.includes(s) ||
                    st.parentPhone?.includes(s) ||
                    st.barcode?.includes(s)
                );
            });
        }

        const totalCheckedIn = filtered.length;
        const totalWithAttendedClasses = filtered.filter(
            (ci: any) => ci.attendedGroups && ci.attendedGroups.length > 0
        ).length;

        // Enrich with active enrollment details and true debt status for each student
        const studentIds = filtered.map((ci: any) => ci.studentId?._id).filter(Boolean);
        const [enrollments, transactions] = await Promise.all([
            CenterEnrollmentModel.find({
                centerId: centerObjId,
                studentId: { $in: studentIds },
                isActive: true,
            })
                .populate('packageId', 'name monthlyPrice')
                .populate('privateTeachers.centerTeacherId', 'name subject')
                .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                .populate('packageGroups', 'name')
                .lean(),
            TransactionModel.find({
                centerId: centerObjId,
                studentId: { $in: studentIds },
            }).lean(),
        ]);

        const enrollmentMap = new Map<string, any>();
        for (const e of enrollments) {
            enrollmentMap.set(e.studentId.toString(), e);
        }

        const txMap = new Map<string, any[]>();
        for (const t of transactions) {
            if (!t.studentId) continue;
            const sid = t.studentId.toString();
            const list = txMap.get(sid) || [];
            list.push(t);
            txMap.set(sid, list);
        }

        const todayArabicDay = CenterService.getCairoArabicDay(query.date);
        const normalizedToday = CenterService.normalizeArabicDay(todayArabicDay);

        const enrichedCheckIns = filtered.map((ci: any) => {
            const sid = ci.studentId?._id?.toString();
            const enr = sid ? enrollmentMap.get(sid) || null : null;
            const txs = sid ? txMap.get(sid) || [] : [];
            const debtSummary = CenterService.computeStudentDebtSummary(enr, txs);
            const todayOnlyAttendedGroups = (ci.attendedGroups || []).filter((g: any) =>
                (g?.schedule || []).some(
                    (s: any) => CenterService.normalizeArabicDay(s.day) === normalizedToday
                )
            );
            return {
                ...ci,
                attendedGroups: todayOnlyAttendedGroups,
                enrollment: enr,
                totalRemainingDebt: debtSummary.totalRemainingDebt,
                financialStatus: debtSummary,
            };
        });

        return {
            checkIns: enrichedCheckIns,
            total: totalCheckedIn,
            stats: {
                totalCheckedIn,
                totalWithAttendedClasses,
                totalGeneralOnly: totalCheckedIn - totalWithAttendedClasses,
            },
        };
    }

    static async notifyQuickCheckInAbsentees(
        centerId: string,
        data: { date?: string; stage?: string; gradeLevel?: string; studentIds?: string[] }
    ) {
        const centerObjId = new Types.ObjectId(centerId);
        const checkDate = data.date ? new Date(data.date) : new Date();
        checkDate.setUTCHours(0, 0, 0, 0);
        const targetDateStr = data.date ? data.date.split('T')[0]! : todayEgypt();
        const { dayEnd: targetDayEnd } = cairoDateStrBounds(targetDateStr);

        const studentFilter: any = {
            centerId: centerObjId,
            isActive: true,
        };

        if (Array.isArray(data.studentIds) && data.studentIds.length > 0) {
            studentFilter._id = { $in: data.studentIds.map((id) => new Types.ObjectId(id)) };
        } else if (data.gradeLevel && data.gradeLevel !== 'ALL') {
            studentFilter.gradeLevel = data.gradeLevel;
        } else if (data.stage && data.stage !== 'ALL') {
            if (data.stage === 'SECONDARY') {
                studentFilter.gradeLevel = { $in: [GradeLevel.SEC_1, GradeLevel.SEC_2, GradeLevel.SEC_3] };
            } else if (data.stage === 'PREPARATORY') {
                studentFilter.gradeLevel = { $in: [GradeLevel.PREP_1, GradeLevel.PREP_2, GradeLevel.PREP_3] };
            } else if (data.stage === 'PRIMARY') {
                studentFilter.gradeLevel = {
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

        const [allTargetStudents, checkInsToday, centerDoc] = await Promise.all([
            CenterStudentModel.find(studentFilter).select('_id studentName gradeLevel createdAt').lean(),
            CenterCheckInModel.find({
                centerId: centerObjId,
                date: checkDate,
            })
                .select('studentId')
                .lean(),
            CenterModel.findById(centerId).select('name').lean(),
        ]);

        const checkedInIds = new Set(checkInsToday.map((c) => String(c.studentId)));
        const absentStudents = allTargetStudents
            .filter(
                (s: any) =>
                    !checkedInIds.has(String(s._id)) &&
                    (!s.createdAt || new Date(s.createdAt) <= targetDayEnd)
            )
            .map((s) => ({
                studentId: String(s._id),
                studentName: s.studentName,
            }));

        if (absentStudents.length === 0) {
            return {
                absentCount: 0,
                notifiedStudentsCount: 0,
                pushSentCount: 0,
            };
        }

        const pushResult = await ParentPushService.sendCenterCheckInAbsentees({
            centerId,
            centerName: centerDoc?.name || 'السنتر',
            date: checkDate,
            students: absentStudents,
        });

        return {
            absentCount: absentStudents.length,
            notifiedStudentsCount: pushResult.notifiedStudentsCount,
            pushSentCount: pushResult.pushCount,
            sent: pushResult.notifiedStudentsCount,
        };
    }

    /**
     * Offline Outbox Batch Sync for Center Attendance (Gate Check-In + Class Session Scans + Quick Attendance)
     * Processes up to 100 offline records in a single HTTP request while preserving true client scannedAt timestamps.
     */
    static async syncBatchAttendance(
        centerId: string,
        recordedBy: string,
        data: {
            records: Array<{
                clientMutationId: string;
                kind: 'SESSION_SCAN' | 'GATE_CHECKIN' | 'GROUP_ATTENDANCE';
                sessionId?: string;
                groupId?: string;
                groupIds?: string[];
                studentIdOrCode?: string;
                studentId?: string;
                status?: string;
                source?: string;
                notes?: string | null;
                date?: string;
                scannedAt?: string;
                autoAttendScheduledToday?: boolean;
            }>;
        }
    ) {
        const records = Array.isArray(data?.records) ? data.records.slice(0, 100) : [];
        let synced = 0;
        let failed = 0;
        const results: Array<{ clientMutationId: string; ok: boolean; error?: string }> = [];

        for (const rec of records) {
            const cid = rec.clientMutationId || `batch_${Date.now()}`;
            try {
                if (rec.kind === 'SESSION_SCAN' && (rec.sessionId || rec.groupId)) {
                    const targetSession = rec.sessionId || rec.groupId!;
                    const targetStudent = rec.studentIdOrCode || rec.studentId || '';
                    if (!targetStudent) throw BadRequestException({ message: 'بيانات الطالب مفقودة' });
                    await CenterAttendanceService.recordCenterSessionAttendance(centerId, targetSession, recordedBy, {
                        studentIdOrCode: targetStudent,
                        status: rec.status || AttendanceStatus.PRESENT,
                        source: rec.source || 'QR_SCAN',
                        notes: rec.notes ?? null,
                        ...(rec.date ? { date: rec.date } : {}),
                        ...(rec.scannedAt ? { scannedAt: rec.scannedAt } : {}),
                    });
                } else if (rec.kind === 'GATE_CHECKIN') {
                    const targetStudent = rec.studentIdOrCode || rec.studentId || '';
                    if (!targetStudent) throw BadRequestException({ message: 'بيانات الطالب مفقودة' });
                    await CenterAttendanceService.checkInStudent(centerId, recordedBy, {
                        studentIdOrCode: targetStudent,
                        groupIds: rec.groupIds,
                        autoAttendScheduledToday: rec.autoAttendScheduledToday,
                        source: rec.source || 'QR_SCAN',
                        notes: rec.notes ?? undefined,
                        date: rec.date,
                        scannedAt: rec.scannedAt,
                    });
                } else if (rec.kind === 'GROUP_ATTENDANCE' && rec.groupId && rec.studentId) {
                    await CenterAttendanceService.recordAttendance(centerId, recordedBy, {
                        groupId: rec.groupId,
                        studentId: rec.studentId,
                        status: rec.status || AttendanceStatus.PRESENT,
                        source: rec.source || 'MANUAL',
                        notes: rec.notes || '',
                        date: rec.date || todayEgypt(),
                        scannedAt: rec.scannedAt,
                    });
                } else {
                    throw BadRequestException({ message: 'نوع سجل المزامنة غير مدعوم أو ناقص' });
                }

                synced++;
                results.push({ clientMutationId: cid, ok: true });
            } catch (err: any) {
                failed++;
                results.push({
                    clientMutationId: cid,
                    ok: false,
                    error: err?.message || 'تعذر مزامنة السجل',
                });
            }
        }

        return {
            success: synced > 0 || records.length === 0,
            synced,
            failed,
            total: records.length,
            results,
        };
    }

}

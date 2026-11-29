import mongoose from 'mongoose';
import { StudentModel } from '../../database/models/student.model.js';
import { GroupModel } from '../../database/models/group.model.js';
import { TransactionModel } from '../../database/models/transaction.model.js';
import { CycleEnrollmentModel } from '../../database/models/cycle-enrollment.model.js';
import { AttendanceModel } from '../../database/models/attendance.model.js';
import { ExamResultModel } from '../../database/models/exam-result.model.js';
import { NotebookReservationModel } from '../../database/models/notebook-reservation.model.js';
import { ParentStudentModel } from '../../database/models/parent-student.model.js';
import { CardModel } from '../../database/models/card.model.js';
import { PriceSettingsModel } from '../../database/models/price-settings.model.js';
import { SessionModel } from '../../database/models/session.model.js';
import { NotFoundException, BadRequestException, ConflictException } from '../../common/utils/response/error.responce.js';
import type { CreateStudentDTO, UpdateStudentDTO } from '../../types/dto.types.js';
import { GRADE_LETTER, GradeLevel, TransactionType, TransactionCategory, CycleEnrollmentStatus, SessionStatus, AttendanceStatus } from '../../common/enums/enum.service.js';
import { nextSequence, nextSequenceBulk } from '../../database/models/counter.model.js';
import { trackEvent } from '../../common/utils/activity.service.js';
import { withTransaction } from '../../common/utils/transaction.util.js';
import { cache, CacheKeys } from '../../infrastructure/cache/cache.service.js';
import { Types } from 'mongoose';
import crypto from 'crypto';

export function normalizeArabic(text: string): string {
    if (!text) return '';
    return text
        .trim()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[\u064B-\u065F]/g, '')
        .replace(/\s+/g, ' ');
}

export class StudentService {
    
    // Core logic for splitting the full name
    private static parseFullName(fullName: string): { studentName: string; parentName: string } {
        const parts = fullName.trim().split(/\s+/);
        if (parts.length < 2) {
            throw BadRequestException({ message: 'الرجاء إدخال الاسم الثنائي على الأقل (اسم الطالب واسم الأب)' });
        }
        // studentName = full name as entered (so "محمد أحمد علي" is stored and displayed in full)
        // parentName  = everything after the first word (used for parent contact reference)
        const studentName = parts.join(' ');
        const parentName  = parts.slice(1).join(' ');
        return { studentName, parentName };
    }

    static async checkDuplicateStudent(
        teacherId: string,
        data: {
            fullName: string;
            studentPhone?: string | undefined;
            parentPhone?: string | undefined;
            gradeLevel?: string;
            excludeStudentId?: string;
        }
    ) {
        if (!data.fullName || data.fullName.trim().length < 2) {
            return { isDuplicate: false, isSibling: false };
        }

        const { studentName } = this.parseFullName(data.fullName);
        const normName = normalizeArabic(studentName);
        const studentPhone = data.studentPhone?.trim();
        const parentPhone = data.parentPhone?.trim();

        // Fetch students for this teacher to check name & phone matches
        const query: any = { teacherId };
        if (data.excludeStudentId) query._id = { $ne: new Types.ObjectId(data.excludeStudentId) };
        const allStudents = await StudentModel.find(query, {
            studentName: 1,
            studentPhone: 1,
            parentPhone: 1,
            gradeLevel: 1,
            groupId: 1,
            studentCode: 1
        }).populate('groupId', 'name').lean();

        // 1. Check for Duplicate: SAME NAME AND (SAME studentPhone OR SAME parentPhone)
        const sameNameAndPhoneStudent = allStudents.find(s => {
            const sameName = normalizeArabic(s.studentName) === normName;
            if (!sameName) return false;

            const sameStudentPhone = studentPhone && (s.studentPhone === studentPhone || s.parentPhone === studentPhone);
            const sameParentPhone = parentPhone && (s.parentPhone === parentPhone || s.studentPhone === parentPhone);

            return sameStudentPhone || sameParentPhone;
        });

        if (sameNameAndPhoneStudent) {
            const matchedPhone = (studentPhone && (sameNameAndPhoneStudent.studentPhone === studentPhone || sameNameAndPhoneStudent.parentPhone === studentPhone))
                ? studentPhone
                : (parentPhone && (sameNameAndPhoneStudent.parentPhone === parentPhone || sameNameAndPhoneStudent.studentPhone === parentPhone) ? parentPhone : '');

            return {
                isDuplicate: true,
                isSibling: false,
                reason: 'SAME_NAME_AND_PHONE',
                message: `الطالب "${sameNameAndPhoneStudent.studentName}" مسجل مسبقاً بنفس رقم الهاتف (${matchedPhone}) في مجموعة (${(sameNameAndPhoneStudent.groupId as any)?.name || 'بدون مجموعة'})`,
                existingStudent: {
                    _id: sameNameAndPhoneStudent._id,
                    studentName: sameNameAndPhoneStudent.studentName,
                    studentCode: sameNameAndPhoneStudent.studentCode,
                    groupName: (sameNameAndPhoneStudent.groupId as any)?.name || 'بدون مجموعة',
                    gradeLevel: sameNameAndPhoneStudent.gradeLevel,
                }
            };
        }

        // 2. Check for Duplicate: SAME NAME AND SAME GRADE LEVEL
        const sameNameSameGrade = allStudents.find(s => 
            normalizeArabic(s.studentName) === normName && 
            data.gradeLevel && 
            s.gradeLevel === data.gradeLevel
        );

        if (sameNameSameGrade) {
            return {
                isDuplicate: true,
                isSibling: false,
                reason: 'NAME_AND_GRADE',
                message: `يوجد طالب مسجل بالفعل بنفس الاسم "${sameNameSameGrade.studentName}" في مرحلة (${data.gradeLevel}) بمجموعة (${(sameNameSameGrade.groupId as any)?.name || 'بدون مجموعة'})`,
                existingStudent: {
                    _id: sameNameSameGrade._id,
                    studentName: sameNameSameGrade.studentName,
                    studentCode: sameNameSameGrade.studentCode,
                    groupName: (sameNameSameGrade.groupId as any)?.name || 'بدون مجموعة',
                    gradeLevel: sameNameSameGrade.gradeLevel,
                }
            };
        }

        // 3. Check for Siblings / Shared Phone: SAME parentPhone or studentPhone, but DIFFERENT studentName (Allowed!)
        const sibling = allStudents.find(s => 
            normalizeArabic(s.studentName) !== normName && 
            ((parentPhone && s.parentPhone === parentPhone) || (studentPhone && s.studentPhone === studentPhone))
        );

        if (sibling) {
            return {
                isDuplicate: false,
                isSibling: true,
                message: `رقم الهاتف مسجل مسبقاً لأخ/أخت الطالب: "${sibling.studentName}" (${sibling.gradeLevel})`,
                siblingStudent: {
                    _id: sibling._id,
                    studentName: sibling.studentName,
                    studentCode: sibling.studentCode,
                    groupName: (sibling.groupId as any)?.name || 'بدون مجموعة',
                    gradeLevel: sibling.gradeLevel,
                }
            };
        }

        return { isDuplicate: false, isSibling: false };
    }

    static async createStudent(teacherId: string, data: CreateStudentDTO) {
        // 1. Check duplicate student
        const duplicateCheck = await StudentService.checkDuplicateStudent(teacherId, {
            fullName: data.fullName,
            studentPhone: data.studentPhone,
            parentPhone: data.parentPhone,
            gradeLevel: data.gradeLevel,
        });

        if (duplicateCheck.isDuplicate) {
            throw ConflictException({ message: duplicateCheck.message });
        }

        // 2. Verify group exists and belongs to this teacher
        const group = await GroupModel.findOne({ _id: data.groupId, teacherId }).lean();
        if (!group) {
            throw NotFoundException({ message: 'المجموعة غير موجودة أو لا صلاحية لك عليها' });
        }

        // 3. Enforce grade-level match
        if (group.gradeLevel !== data.gradeLevel) {
            throw BadRequestException({ message: 'عفواً، هذه المجموعة لمرحلة دراسية مختلفة' });
        }

        // 4. Enforce capacity limit
        const capacity = group.capacity ?? 50;
        const currentCount = await StudentModel.countDocuments({ groupId: data.groupId, teacherId });
        if (currentCount >= capacity) {
            throw BadRequestException({ message: `عفواً، وصلت المجموعة إلى أقصى عدد متاح (الطاقة: ${capacity} طالب)` });
        }

        // 5. Parse the name
        const { studentName, parentName } = this.parseFullName(data.fullName);

        // 6. Generate sequential code per grade level per teacher
        const letter = GRADE_LETTER[data.gradeLevel as GradeLevel];
        const count  = await nextSequence(`${teacherId}_${data.gradeLevel}`);
        const studentCode = `${count}${letter}`;  // e.g. 1A, 25C

        // 7. Create — explicit fields only (no spread of DTO to avoid fullName leaking into model)
        try {
            const student = await StudentModel.create({
                studentName,
                parentName,
                ...(data.studentPhone ? { studentPhone: data.studentPhone } : {}),
                ...(data.parentPhone  ? { parentPhone:  data.parentPhone }  : {}),
                gradeLevel:   data.gradeLevel,
                groupId:      data.groupId,
                teacherId,
                studentCode,
                barcode: data.barcode || crypto.randomUUID(),
                monthlySessionsQuota: (group.schedule?.length ?? 2) * 4, // Dynamic from schedule
            });

            // ── Auto-link Smart Card if barcode was provided ─────────────────────
            if (data.barcode) {
                let cardIdentifier = data.barcode.trim();
                cardIdentifier = cardIdentifier.replace(/^\*+|\*+$/g, '').trim();

                if (cardIdentifier.includes('/card/')) {
                    const token = cardIdentifier.split('/card/').pop()?.split('?')[0]?.trim();
                    if (token) {
                        cardIdentifier = token;
                    }
                }

                const card = await CardModel.findOne({
                    $or: [{ cardNumber: cardIdentifier }, { cardToken: cardIdentifier }],
                    teacherId: new mongoose.Types.ObjectId(teacherId),
                });

                if (card) {
                    if (card.status === 'DISABLED') {
                        throw BadRequestException({ message: 'هذا الكارت الذكي معطل ولا يمكن ربطه' });
                    }
                    if (card.status === 'LINKED' && card.studentId && card.studentId.toString() !== student._id.toString()) {
                        throw ConflictException({ message: 'هذا الكارت الذكي مربوط بالفعل بطالب آخر' });
                    }

                    await CardModel.findByIdAndUpdate(card._id, {
                        studentId:  student._id,
                        status:     'LINKED',
                        linkedAt:   new Date(),
                        linkedBy:   new mongoose.Types.ObjectId(teacherId),
                    });

                    if (student.barcode !== card.cardNumber) {
                        await StudentModel.findByIdAndUpdate(student._id, { barcode: card.cardNumber });
                        student.barcode = card.cardNumber;
                    }

                    await cache.del(CacheKeys.card(card.cardNumber));
                    await cache.del(CacheKeys.cardToken(card.cardToken));
                } else {
                    const newCard = await CardModel.create({
                        cardNumber: cardIdentifier,
                        cardToken:  crypto.randomUUID(),
                        teacherId:  new mongoose.Types.ObjectId(teacherId),
                        studentId:  student._id,
                        status:     'LINKED',
                        linkedAt:   new Date(),
                        linkedBy:   new mongoose.Types.ObjectId(teacherId),
                    });

                    if (student.barcode !== newCard.cardNumber) {
                        await StudentModel.findByIdAndUpdate(student._id, { barcode: newCard.cardNumber });
                        student.barcode = newCard.cardNumber;
                    }

                    await cache.del(CacheKeys.card(newCard.cardNumber));
                    await cache.del(CacheKeys.cardToken(newCard.cardToken));
                }
            }

            trackEvent('student_created', {
                tenantId: teacherId,
                userId:   teacherId,
                targetId: student._id.toString(),
                meta:     { studentName, studentCode, groupName: group.name },
            });

            // Ensure initial cycle enrollment exists
            await StudentService.ensureStudentCycleEnrollments(student._id, teacherId);

            // Invalidate teacher cache (dashboard stats, student counts)
            await cache.invalidate(CacheKeys.teacherAll(teacherId));

            return student;
        } catch (error: any) {
            if (error.code === 11000) {
                if (error.keyPattern?.barcode) {
                    throw ConflictException({ message: 'رقم الباركود هذا مستخدم بالفعل لطالب آخر' });
                }
            }
            throw error;
        }
    }

    static async bulkCreateStudents(teacherId: string, students: CreateStudentDTO[]) {
        const result = await withTransaction(async (dbSession) => {
            // ── Phase 1: جلب كل المجموعات الفريدة دفعة واحدة (1 query) ──────────────
            const uniqueGroupIds = [...new Set(students.map(s => s.groupId))];
            const groups = await GroupModel.find(
                { _id: { $in: uniqueGroupIds }, teacherId },
            ).session(dbSession).lean();
            const groupMap = new Map(groups.map(g => [g._id.toString(), g]));

            // ── Phase 2: حساب عدد الطلاب الحاليين لكل مجموعة (1 query) ─────────────
            const countAgg = await StudentModel.aggregate([
                { $match: { groupId: { $in: uniqueGroupIds.map(id => new Types.ObjectId(id)) }, teacherId } },
                { $group: { _id: '$groupId', count: { $sum: 1 } } },
            ]).session(dbSession);
            const countMap = new Map(countAgg.map(c => [c._id.toString(), c.count]));

            // ── Phase 3: التحقق من كل طالب على حدة ────────────────────────────────
            const pendingPerGroup = new Map<string, number>();

            for (let i = 0; i < students.length; i++) {
                const s = students[i]!;
                const rowNum = i + 1;

                // التحقق من الاسم
                this.parseFullName(s.fullName);

                // التحقق من تكرار الطالب
                const duplicateCheck = await StudentService.checkDuplicateStudent(teacherId, {
                    fullName: s.fullName,
                    studentPhone: s.studentPhone,
                    parentPhone: s.parentPhone,
                    gradeLevel: s.gradeLevel,
                });

                if (duplicateCheck.isDuplicate) {
                    throw ConflictException({
                        message: `السطر ${rowNum}: ${duplicateCheck.message}`
                    });
                }

                // التحقق من المجموعة
                const group = groupMap.get(s.groupId);
                if (!group) {
                    throw NotFoundException({ message: `المجموعة غير موجودة في السطر ${rowNum}` });
                }

                // التحقق من مطابقة المرحلة
                if (group.gradeLevel !== s.gradeLevel) {
                    throw BadRequestException({ message: `المرحلة غير مطابقة للمجموعة للطالب ${s.fullName} في السطر ${rowNum}` });
                }

                // التحقق من سعة المجموعة
                const currentCount = countMap.get(s.groupId) ?? 0;
                const pendingCount = pendingPerGroup.get(s.groupId) ?? 0;
                const capacity = group.capacity ?? 50;

                if (currentCount + pendingCount >= capacity) {
                    throw BadRequestException({
                        message: `المجموعة "${group.name}" وصلت للحد الأقصى (${capacity} طالب) عند السطر ${rowNum}`
                    });
                }

                pendingPerGroup.set(s.groupId, pendingCount + 1);
            }

            // ── Phase 4: توليد الأكواد التسلسلية دفعة واحدة لكل مرحلة ──────────────
            const studentsByGrade = new Map<GradeLevel, CreateStudentDTO[]>();
            for (const s of students) {
                const list = studentsByGrade.get(s.gradeLevel as GradeLevel) ?? [];
                list.push(s);
                studentsByGrade.set(s.gradeLevel as GradeLevel, list);
            }

            const codeMap = new Map<CreateStudentDTO, string>();

            for (const [grade, gradeStudents] of studentsByGrade.entries()) {
                const letter = GRADE_LETTER[grade];
                const startSeq = await nextSequenceBulk(`${teacherId}_${grade}`, gradeStudents.length);
                gradeStudents.forEach((s, idx) => {
                    codeMap.set(s, `${startSeq + idx}${letter}`);
                });
            }

            // ── Phase 5: تجهيز المستندات للإدخال ────────────────────────────────────
            const preparedDocs = students.map(data => {
                const { studentName, parentName } = this.parseFullName(data.fullName);
                const group = groupMap.get(data.groupId)!;
                return {
                    studentName,
                    parentName,
                    ...(data.studentPhone ? { studentPhone: data.studentPhone } : {}),
                    ...(data.parentPhone  ? { parentPhone:  data.parentPhone }  : {}),
                    gradeLevel:   data.gradeLevel,
                    groupId:      data.groupId,
                    teacherId,
                    studentCode:  codeMap.get(data)!,
                    barcode:      data.barcode || crypto.randomUUID(),
                    monthlySessionsQuota: (group.schedule?.length ?? 2) * 4,
                };
            });

            // ── Phase 6: الإدخال دفعة واحدة (1 query) ───────────────────────────────
            try {
                const created = await StudentModel.insertMany(preparedDocs, { session: dbSession });

                return {
                    results: created.map((s, idx) => ({ index: idx, success: true, studentName: s.studentName, studentCode: s.studentCode })),
                    successCount: created.length,
                    failCount:    0,
                    total:        students.length,
                };
            } catch (error: any) {
                // استخراج رقم السطر الدقيق من BulkWriteError
                let message = 'حدث خطأ أثناء الإضافة';
                if (error.code === 11000) {
                    const failedIndex: number = error.writeErrors?.[0]?.index ?? 0;
                    const failedStudent = students[failedIndex]!;
                    const rowNum = failedIndex + 1;
                    if (error.writeErrors?.[0]?.err?.keyPattern?.barcode) {
                        message = `الباركود مستخدم مسبقاً للطالب ${failedStudent.fullName} في السطر ${rowNum}`;
                    } else if (error.writeErrors?.[0]?.err?.keyPattern?.studentCode) {
                        message = `كود الطالب مستخدم مسبقاً في السطر ${rowNum}`;
                    } else {
                        message = `رقم الهاتف مسجل مسبقاً للطالب ${failedStudent.fullName} في السطر ${rowNum}`;
                    }
                }
                throw BadRequestException({ message });
            }
        });

        // Invalidate teacher cache
        await cache.invalidate(CacheKeys.teacherAll(teacherId));

        return result;
    }

    static async getPaidStudentIds(teacherId: string): Promise<string[]> {
        // Fetch all groups to know their current cycle number
        const groups = await GroupModel.find({ teacherId }, { 'cycle.currentCycleNumber': 1 }).lean();
        const paidIds = new Set<string>();

        const orConditions = groups.map(g => ({
            groupId: g._id,
            cycleNumber: g.cycle?.currentCycleNumber || 1,
            $or: [
                { status: CycleEnrollmentStatus.PAID },
                { remainingAmount: { $lte: 0 }, cycleCharge: { $gt: 0 }, status: { $ne: CycleEnrollmentStatus.UNPAID } }
            ]
        }));

        if (orConditions.length > 0) {
            const enrollments = await CycleEnrollmentModel.find({
                teacherId,
                $or: orConditions
            }, { studentId: 1 }).lean();

            for (const e of enrollments) {
                paidIds.add(e.studentId.toString());
            }
        }

        return Array.from(paidIds);
    }

    static async getUnpaidStudentIds(teacherId: string): Promise<string[]> {
        const paidIds = await StudentService.getPaidStudentIds(teacherId);
        const activeStudents = await StudentModel.find({ teacherId, isActive: true }, { _id: 1 }).lean();
        
        const paidSet = new Set(paidIds);
        const unpaidIds = activeStudents
            .map(s => s._id.toString())
            .filter(id => !paidSet.has(id));
            
        return unpaidIds;
    }

    static async getStudentsWithPastCycleDebtIds(teacherId: string): Promise<string[]> {
        const students = await StudentModel.find({ teacherId, isActive: true }, { _id: 1, groupId: 1 }).lean();
        if (students.length === 0) return [];

        const groups = await GroupModel.find({ teacherId }, { 'cycle.currentCycleNumber': 1 }).lean();
        const groupCycleMap = new Map<string, number>();
        groups.forEach(g => {
            groupCycleMap.set(g._id.toString(), g.cycle?.currentCycleNumber || 1);
        });

        const unpaidEnrollments = await CycleEnrollmentModel.find({
            teacherId,
            status: { $in: [CycleEnrollmentStatus.UNPAID, CycleEnrollmentStatus.PARTIALLY_PAID] },
            remainingAmount: { $gt: 0 },
            isWaived: { $ne: true }
        }, { studentId: 1, groupId: 1, cycleNumber: 1, remainingAmount: 1 }).lean();

        const studentGroupMap = new Map<string, string>();
        students.forEach(s => {
            if (s.groupId) studentGroupMap.set(s._id.toString(), s.groupId.toString());
        });

        const studentIds = new Set<string>();
        for (const e of unpaidEnrollments) {
            const sId = e.studentId.toString();
            const currentGroupId = studentGroupMap.get(sId);
            if (!currentGroupId) continue;

            const enrollmentGroupId = e.groupId?.toString();
            const currentGroupCycle = groupCycleMap.get(currentGroupId) || 1;

            if (enrollmentGroupId !== currentGroupId || e.cycleNumber < currentGroupCycle) {
                studentIds.add(sId);
            }
        }

        return Array.from(studentIds);
    }

    static async getStudentsByTeacherId(teacherId: string, queryFilters: any) {
        // Build robust filter query dynamically
        const filter: any = { teacherId };
        
        if (queryFilters.groupId) filter.groupId = queryFilters.groupId;
        if (queryFilters.gradeLevel) filter.gradeLevel = queryFilters.gradeLevel;
        if (queryFilters.isActive !== undefined) filter.isActive = queryFilters.isActive === 'true';

        // Student Affairs Filters
        if (queryFilters.hasPastCycleDebt === 'true') {
            const pastDebtIds = await StudentService.getStudentsWithPastCycleDebtIds(teacherId);
            filter._id = { $in: pastDebtIds.map((id: string) => new mongoose.Types.ObjectId(id)) };
        } else if (queryFilters.hasDebt === 'true') {
            filter.totalDebt = { $gt: 0 };
        }
        if (queryFilters.hasNoActiveSubscription === 'true') {
            const paidIds = await StudentService.getPaidStudentIds(teacherId);
            filter._id = { $nin: paidIds.map((id: string) => new mongoose.Types.ObjectId(id)) };
        }
        if (queryFilters.isDroppedOut === 'true') {
            filter.consecutiveAbsences = { $gte: 3 };
        }
        
        if (queryFilters.search) {
            // Check if search term is possibly a studentCode (e.g., "1A", "12C")
            // Or just a general string. We'll use regex for all to be safe and flexible.
            const searchTerm = queryFilters.search.trim();
            const escaped = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const prefixRegex = new RegExp(`^${escaped}`, 'i');
            const anywhereRegex = new RegExp(escaped, 'i');

            filter.$or = [
                { studentCode:  prefixRegex },
                { studentPhone: prefixRegex },
                { parentPhone:  prefixRegex },
                { barcode:      prefixRegex },
                { studentName:  anywhereRegex }, // Allow searching ANY part of the name
            ];
        }

        // Pagination
        const page  = Math.max(1, parseInt(queryFilters.page)  || 1);
        const limit = Math.min(1000, Math.max(1, parseInt(queryFilters.limit) || 20));
        const skip  = (page - 1) * limit;

        // Run queries in parallel for efficiency
        const [students, total] = await Promise.all([
            StudentModel.find(filter)
                .populate('groupId', 'name schedule')
                .sort({ studentName: 1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            StudentModel.countDocuments(filter)
        ]);

        // Determine active subscription status and reconcile debt dynamically
        const studentIds = students.map((s: any) => s._id.toString());
        let paidIdsList: string[] = [];
        let trueDebtMap = new Map<string, number>();
        if (studentIds.length > 0) {
            [paidIdsList, trueDebtMap] = await Promise.all([
                StudentService.getPaidStudentIds(teacherId),
                StudentService.reconcileStudentsDebt(studentIds, teacherId)
            ]);
        }
        const paidSet = new Set(paidIdsList);

        const data = students.map((s: any) => ({
            ...s,
            hasActiveSubscription: paidSet.has(s._id.toString()),
            totalDebt: trueDebtMap.has(s._id.toString()) ? trueDebtMap.get(s._id.toString())! : (s.totalDebt || 0),
        }));

        return {
            data,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        };
    }

    static async getCyclePriceForStudent(teacherId: any, group: any, gradeLevel: string): Promise<number> {
        if (group?.customPrice != null && group.customPrice > 0) {
            return group.customPrice;
        }
        const snapshot = group?.cycle?.priceSnapshot;
        if (snapshot) {
            const price = snapshot instanceof Map ? snapshot.get(gradeLevel) : (snapshot as any)?.[gradeLevel];
            if (price != null && price > 0) return price;
        }
        const priceSettings = await PriceSettingsModel.findOne({ teacherId }).lean();
        const found = priceSettings?.prices?.find((p: any) => p.gradeLevel === gradeLevel);
        if (found?.amount != null && found.amount > 0) return found.amount;
        return 110;
    }

    static async ensureStudentCycleEnrollments(studentId: string | Types.ObjectId, teacherId: string | Types.ObjectId): Promise<void> {
        const student = await StudentModel.findOne({ _id: studentId, teacherId }, { groupId: 1, gradeLevel: 1 }).lean();
        if (!student || !student.groupId) return;

        const group = await GroupModel.findOne({ _id: student.groupId, teacherId }).lean();
        if (!group) return;

        const currentCycleNumber = (group as any)?.cycle?.currentCycleNumber || 1;
        const capacity = (group as any)?.cycle?.capacity || (group?.schedule?.length ? group.schedule.length * 4 : 8);
        const fullCyclePrice = await StudentService.getCyclePriceForStudent(teacherId, group, student.gradeLevel);
        const pricePerSession = capacity > 0 ? fullCyclePrice / capacity : 0;

        // Fetch existing cycle numbers for this student
        const existingEnrollments = await CycleEnrollmentModel.find(
            { studentId: student._id, teacherId },
            { cycleNumber: 1, status: 1 }
        ).lean();
        const existingCycleNumbers = new Set(existingEnrollments.map(e => e.cycleNumber));

        // 1. Ensure active/current cycle enrollment
        if (!existingCycleNumbers.has(currentCycleNumber)) {
            const subTxs = await TransactionModel.find({
                teacherId,
                studentId: student._id,
                category: TransactionCategory.SUBSCRIPTION,
                cycleNumber: currentCycleNumber
            }).lean();

            const paid = subTxs.reduce((sum, t) => sum + (t.paidAmount || 0), 0);
            const disc = subTxs.reduce((sum, t) => sum + (t.discountAmount || 0), 0);
            const settled = paid + disc;
            const status = settled >= fullCyclePrice
                ? CycleEnrollmentStatus.PAID
                : settled > 0
                    ? CycleEnrollmentStatus.PARTIALLY_PAID
                    : CycleEnrollmentStatus.UNPAID;
            const remainingAmount = status === CycleEnrollmentStatus.PAID ? 0 : Math.max(0, fullCyclePrice - settled);

            await CycleEnrollmentModel.findOneAndUpdate(
                { studentId: student._id, groupId: student.groupId, cycleNumber: currentCycleNumber },
                {
                    $setOnInsert: {
                        studentId: student._id,
                        groupId: student.groupId,
                        teacherId: new Types.ObjectId(teacherId),
                        cycleNumber: currentCycleNumber,
                        cycleCapacity: capacity,
                        pricePerSession,
                        fullCyclePrice,
                        startSession: 1,
                        chargeableSessions: capacity,
                        cycleCharge: fullCyclePrice,
                        totalPaid: paid,
                        totalDiscount: disc,
                        remainingAmount,
                        status
                    }
                },
                { upsert: true, returnDocument: 'after' }
            );
            existingCycleNumbers.add(currentCycleNumber);
        }

        // 2. Ensure past cycles that the student attended
        const attendances = await AttendanceModel.find(
            {
                studentId: student._id,
                sessionId: { $exists: true, $ne: null },
                status: { $in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.EXCUSED] }
            },
            { sessionId: 1 }
        ).lean();

        if (attendances.length > 0) {
            const rawSessionIds = attendances.map(a => a.sessionId?.toString()).filter(Boolean);
            const sessionIds = [...new Set(rawSessionIds)].map(id => new Types.ObjectId(id));

            const sessions = await SessionModel.find(
                { _id: { $in: sessionIds }, status: { $ne: SessionStatus.CANCELLED } },
                { cycleContext: 1, groupId: 1, date: 1 }
            ).lean();

            const missingPastCycles = new Set<number>();
            const pastCycleGroups = new Map<number, any>();
            const cycleStartedAt = (group as any)?.cycle?.startedAt ? new Date((group as any).cycle.startedAt) : null;

            for (const s of sessions) {
                let cNum = s.cycleContext?.cycleNumber;
                if (!cNum && cycleStartedAt && s.date && new Date(s.date) < cycleStartedAt) {
                    cNum = currentCycleNumber > 1 ? currentCycleNumber - 1 : 1;
                }
                if (cNum && cNum < currentCycleNumber && !existingCycleNumbers.has(cNum)) {
                    missingPastCycles.add(cNum);
                    if (!pastCycleGroups.has(cNum) && s.groupId) {
                        pastCycleGroups.set(cNum, s.groupId);
                    }
                }
            }

            for (const pastCNum of missingPastCycles) {
                const targetGroupId = pastCycleGroups.get(pastCNum) || student.groupId;
                const subTxs = await TransactionModel.find({
                    teacherId,
                    studentId: student._id,
                    category: TransactionCategory.SUBSCRIPTION,
                    cycleNumber: pastCNum
                }).lean();

                const paid = subTxs.reduce((sum, t) => sum + (t.paidAmount || 0), 0);
                const disc = subTxs.reduce((sum, t) => sum + (t.discountAmount || 0), 0);
                const settled = paid + disc;
                const status = settled >= fullCyclePrice
                    ? CycleEnrollmentStatus.PAID
                    : settled > 0
                        ? CycleEnrollmentStatus.PARTIALLY_PAID
                        : CycleEnrollmentStatus.UNPAID;
                const remainingAmount = status === CycleEnrollmentStatus.PAID ? 0 : Math.max(0, fullCyclePrice - settled);

                await CycleEnrollmentModel.findOneAndUpdate(
                    { studentId: student._id, groupId: targetGroupId, cycleNumber: pastCNum },
                    {
                        $setOnInsert: {
                            studentId: student._id,
                            groupId: targetGroupId,
                            teacherId: new Types.ObjectId(teacherId),
                            cycleNumber: pastCNum,
                            cycleCapacity: capacity,
                            pricePerSession,
                            fullCyclePrice,
                            startSession: 1,
                            chargeableSessions: capacity,
                            cycleCharge: fullCyclePrice,
                            totalPaid: paid,
                            totalDiscount: disc,
                            remainingAmount,
                            status
                        }
                    },
                    { upsert: true, returnDocument: 'after' }
                );
                existingCycleNumbers.add(pastCNum);
            }
        }
    }

    /**
     * Auto-reconcile a student's totalDebt with true enrollment debts across all cycles (both past and current)
     * and unpaid notebook sales. Updates database and returns true debt.
     */
    static async reconcileStudentDebt(studentId: string | Types.ObjectId, teacherId: string | Types.ObjectId): Promise<number> {
        const student = await StudentModel.findOne({ _id: studentId, teacherId }, { totalDebt: 1 }).lean();
        if (!student) return 0;

        const unpaidEnrollments = await CycleEnrollmentModel.find({
            studentId: student._id,
            status: { $in: [CycleEnrollmentStatus.UNPAID, CycleEnrollmentStatus.PARTIALLY_PAID] },
            remainingAmount: { $gt: 0 },
            isWaived: { $ne: true }
        }).lean();

        let trueDebt = 0;
        if (unpaidEnrollments.length > 0) {
            const subTxs = await TransactionModel.find({
                teacherId,
                studentId: student._id,
                category: TransactionCategory.SUBSCRIPTION
            }, { cycleNumber: 1, paidAmount: 1, discountAmount: 1, date: 1 }).sort({ date: 1 }).lean();

            const subTxsByCycle = new Map<number, any[]>();
            const unassignedSubs: any[] = [];
            for (const p of subTxs) {
                if (p.cycleNumber != null) {
                    const list = subTxsByCycle.get(p.cycleNumber) || [];
                    list.push(p);
                    subTxsByCycle.set(p.cycleNumber, list);
                } else {
                    unassignedSubs.push(p);
                }
            }

            if (unassignedSubs.length > 0) {
                const allStudentEnrollments = await CycleEnrollmentModel.find({
                    studentId: student._id,
                    teacherId
                }, { cycleNumber: 1 }).sort({ cycleNumber: 1 }).lean();
                unassignedSubs.forEach((sub, idx) => {
                    const targetCycle = allStudentEnrollments[idx]?.cycleNumber ?? (idx + 1);
                    const list = subTxsByCycle.get(targetCycle) || [];
                    list.push(sub);
                    subTxsByCycle.set(targetCycle, list);
                });
            }

            for (const e of unpaidEnrollments) {
                const currentDiscount = (e as any).totalDiscount || 0;
                const matchingTxs = subTxsByCycle.get(e.cycleNumber) || [];
                const txPaid = matchingTxs.reduce((s, t) => s + (t.paidAmount || 0), 0);
                const txDiscount = matchingTxs.reduce((s, t) => s + (t.discountAmount || 0), 0);
                const totalDisc = Math.max(currentDiscount, txDiscount);
                const settled = (txPaid > 0 ? txPaid : (e.totalPaid || 0)) + totalDisc;

                if (settled >= e.cycleCharge) {
                    await CycleEnrollmentModel.updateOne(
                        { _id: e._id },
                        { $set: { remainingAmount: 0, status: CycleEnrollmentStatus.PAID, totalDiscount: totalDisc, totalPaid: txPaid || e.totalPaid } }
                    );
                } else {
                    trueDebt += Math.max(0, e.cycleCharge - settled);
                }
            }
        }

        // Include any unpaid notebook transactions if applicable
        const notebookTxs = await TransactionModel.find({
            teacherId,
            studentId: student._id,
            category: TransactionCategory.NOTEBOOK_SALE,
            remainingAmount: { $gt: 0 }
        }, { remainingAmount: 1 }).lean();
        for (const nb of notebookTxs) {
            trueDebt += nb.remainingAmount || 0;
        }

        if (student.totalDebt !== trueDebt) {
            await StudentModel.updateOne({ _id: student._id }, { $set: { totalDebt: trueDebt } });
        }

        return trueDebt;
    }

    /**
     * Batch reconcile debt for a list of students
     */
    static async reconcileStudentsDebt(studentIds: (string | Types.ObjectId)[], teacherId: string | Types.ObjectId): Promise<Map<string, number>> {
        const resultMap = new Map<string, number>();
        if (!studentIds || studentIds.length === 0) return resultMap;

        const uniqueIds = [...new Set(studentIds.map(id => id.toString()))];
        await Promise.all(
            uniqueIds.map(async (sid) => {
                const debt = await StudentService.reconcileStudentDebt(sid, teacherId);
                resultMap.set(sid, debt);
            })
        );

        return resultMap;
    }

    static async getStudentById(studentId: string, teacherId: string) {
        await StudentService.ensureStudentCycleEnrollments(studentId, teacherId);

        const student = await StudentModel.findOne({ _id: studentId, teacherId })
                        .populate('groupId', 'name schedule')
                        .lean();
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });

        const trueDebt = await StudentService.reconcileStudentDebt(student._id, teacherId);
        student.totalDebt = trueDebt;

        return student;
    }

    static async updateStudent(studentId: string, teacherId: string, data: UpdateStudentDTO) {
        // Build a typed update payload — extend with parsed name fields if needed
        type UpdatePayload = Omit<UpdateStudentDTO, 'fullName'> & {
            studentName?: string;
            parentName?: string;
        };
        const updatePayload: UpdatePayload = { ...data };
        delete (updatePayload as any).fullName;

        let isGroupChanged = false;
        let oldGroupId: any = null;
        let newGroupDoc: any = null;

        // If groupId is being changed, verify new group exists and sync student gradeLevel with the new group
        if (data.groupId) {
            newGroupDoc = await GroupModel.findOne({ _id: data.groupId, teacherId }).lean();
            if (!newGroupDoc) {
                throw NotFoundException({ message: 'المجموعة الجديدة غير موجودة أو لا صلاحية لك عليها' });
            }
            if (!data.gradeLevel) {
                updatePayload.gradeLevel = newGroupDoc.gradeLevel;
            }

            const currentStudent = await StudentModel.findOne({ _id: studentId, teacherId }, { groupId: 1 }).lean();
            if (currentStudent && currentStudent.groupId?.toString() !== data.groupId.toString()) {
                oldGroupId = currentStudent.groupId;
                (updatePayload as any).groupAssignedAt = new Date();
                (updatePayload as any).consecutiveAbsences = 0;
                isGroupChanged = true;

                // Sync default quota and capacity with new group if not explicitly provided
                if (data.monthlySessionsQuota === undefined) {
                    const newGroupCapacity = (newGroupDoc.schedule?.length || 2) * 4;
                    (updatePayload as any).monthlySessionsQuota = newGroupCapacity;
                    (updatePayload as any).cycleCapacity = newGroupCapacity;
                }
            }
        }

        if (data.monthlySessionsQuota !== undefined && data.monthlySessionsQuota > 0) {
            (updatePayload as any).cycleCapacity = data.monthlySessionsQuota;
        }

        if (data.fullName) {
            const { studentName, parentName } = this.parseFullName(data.fullName);
            updatePayload.studentName = studentName;
            updatePayload.parentName = parentName;
        }

        // ── Handle explicit phone clearing (null = user wants to remove the field) ──
        const unsetFields: Record<string, 1> = {};
        if (data.studentPhone === null) {
            delete (updatePayload as any).studentPhone;
            unsetFields.studentPhone = 1;
        } else if (data.studentPhone === undefined || data.studentPhone === '') {
            delete (updatePayload as any).studentPhone;
        }
        if (data.parentPhone === null) {
            delete (updatePayload as any).parentPhone;
            unsetFields.parentPhone = 1;
        } else if (data.parentPhone === undefined || data.parentPhone === '') {
            delete (updatePayload as any).parentPhone;
        }

        const updateOp: any = {};
        if (Object.keys(updatePayload).length > 0) {
            updateOp.$set = updatePayload;
        }
        if (Object.keys(unsetFields).length > 0) {
            updateOp.$unset = unsetFields;
        }

        try {
            if (Object.keys(updateOp).length === 0) {
                const existing = await StudentModel.findOne({ _id: studentId, teacherId }).lean();
                if (!existing) throw NotFoundException({ message: 'الطالب غير موجود' });
                return existing;
            }

            const updatedStudent = await StudentModel.findOneAndUpdate(
                { _id: studentId, teacherId },
                updateOp,
                { new: true, runValidators: true }
            ).lean();

            if (!updatedStudent) throw NotFoundException({ message: 'الطالب غير موجود' });

            // If barcode was updated, also link/sync matching CardModel
            if (data.barcode) {
                let cardIdentifier = data.barcode.trim();
                cardIdentifier = cardIdentifier.replace(/^\*+|\*+$/g, '').trim();

                if (cardIdentifier.includes('/card/')) {
                    const token = cardIdentifier.split('/card/').pop()?.split('?')[0]?.trim();
                    if (token) {
                        cardIdentifier = token;
                    }
                }

                const card = await CardModel.findOne({
                    $or: [{ cardNumber: cardIdentifier }, { cardToken: cardIdentifier }],
                    teacherId: new mongoose.Types.ObjectId(teacherId),
                });

                if (card) {
                    if (card.status === 'DISABLED') {
                        throw BadRequestException({ message: 'هذا الكارت الذكي معطل ولا يمكن ربطه' });
                    }
                    if (card.status === 'LINKED' && card.studentId && card.studentId.toString() !== studentId.toString()) {
                        throw ConflictException({ message: 'هذا الكارت الذكي مربوط بالفعل بطالب آخر' });
                    }

                    // Unlink any prior card this student had
                    await CardModel.updateMany(
                        { studentId: new mongoose.Types.ObjectId(studentId), _id: { $ne: card._id }, teacherId: new mongoose.Types.ObjectId(teacherId) },
                        { $set: { status: 'NEW', studentId: null, linkedAt: null, linkedBy: null } }
                    );

                    await CardModel.findByIdAndUpdate(card._id, {
                        studentId:  new mongoose.Types.ObjectId(studentId),
                        status:     'LINKED',
                        linkedAt:   new Date(),
                        linkedBy:   new mongoose.Types.ObjectId(teacherId),
                    });

                    if (updatedStudent.barcode !== card.cardNumber) {
                        await StudentModel.findByIdAndUpdate(studentId, { barcode: card.cardNumber });
                        (updatedStudent as any).barcode = card.cardNumber;
                    }

                    await cache.del(CacheKeys.card(card.cardNumber));
                    await cache.del(CacheKeys.cardToken(card.cardToken));
                } else {
                    // Unlink any prior card this student had
                    await CardModel.updateMany(
                        { studentId: new mongoose.Types.ObjectId(studentId), teacherId: new mongoose.Types.ObjectId(teacherId) },
                        { $set: { status: 'NEW', studentId: null, linkedAt: null, linkedBy: null } }
                    );

                    const newCard = await CardModel.create({
                        cardNumber: cardIdentifier,
                        cardToken:  crypto.randomUUID(),
                        teacherId:  new mongoose.Types.ObjectId(teacherId),
                        studentId:  new mongoose.Types.ObjectId(studentId),
                        status:     'LINKED',
                        linkedAt:   new Date(),
                        linkedBy:   new mongoose.Types.ObjectId(teacherId),
                    });

                    if (updatedStudent.barcode !== newCard.cardNumber) {
                        await StudentModel.findByIdAndUpdate(studentId, { barcode: newCard.cardNumber });
                        (updatedStudent as any).barcode = newCard.cardNumber;
                    }

                    await cache.del(CacheKeys.card(newCard.cardNumber));
                    await cache.del(CacheKeys.cardToken(newCard.cardToken));
                }
            }

            // If monthlySessionsQuota was updated without changing group, sync active ongoing cycle enrollment
            if (!isGroupChanged && data.monthlySessionsQuota !== undefined && data.monthlySessionsQuota > 0 && updatedStudent.groupId) {
                const group = await GroupModel.findById(updatedStudent.groupId).lean();
                const currentCycleNum = (group as any)?.cycle?.currentCycleNumber || 1;
                await CycleEnrollmentModel.updateMany(
                    { studentId, groupId: updatedStudent.groupId, cycleNumber: currentCycleNum },
                    {
                        $set: {
                            cycleCapacity: data.monthlySessionsQuota,
                            chargeableSessions: data.monthlySessionsQuota,
                        }
                    }
                );
            }

            // If groupId was changed, seamlessly transition ongoing active cycle enrollment to new group
            if (isGroupChanged && data.groupId && oldGroupId) {
                const oldGroup = await GroupModel.findById(oldGroupId).lean();
                const oldCycleNum = (oldGroup as any)?.cycle?.currentCycleNumber || 1;
                const newCycleNum = (newGroupDoc as any)?.cycle?.currentCycleNumber || 1;

                // Find ongoing cycle enrollment in old group
                const oldActiveEnrollment = await CycleEnrollmentModel.findOne({
                    studentId,
                    groupId: oldGroupId,
                    cycleNumber: oldCycleNum
                });

                if (oldActiveEnrollment) {
                    // Check if enrollment already exists in target group for newCycleNum
                    const targetExistingEnrollment = await CycleEnrollmentModel.findOne({
                        studentId,
                        groupId: data.groupId,
                        cycleNumber: newCycleNum
                    });

                    const isOldPaid = oldActiveEnrollment.status === CycleEnrollmentStatus.PAID;

                    if (targetExistingEnrollment) {
                        // Merge them to prevent duplicate key error and retain payment progress
                        const mergedPaid = Math.max(
                            targetExistingEnrollment.totalPaid || 0,
                            oldActiveEnrollment.totalPaid || 0
                        );
                        const finalStatus = (isOldPaid || targetExistingEnrollment.status === CycleEnrollmentStatus.PAID)
                            ? CycleEnrollmentStatus.PAID
                            : mergedPaid >= targetExistingEnrollment.cycleCharge
                                ? CycleEnrollmentStatus.PAID
                                : mergedPaid > 0
                                    ? CycleEnrollmentStatus.PARTIALLY_PAID
                                    : CycleEnrollmentStatus.UNPAID;

                        const finalRemaining = finalStatus === CycleEnrollmentStatus.PAID
                            ? 0
                            : Math.max(0, targetExistingEnrollment.cycleCharge - mergedPaid);

                        await CycleEnrollmentModel.updateOne(
                            { _id: targetExistingEnrollment._id },
                            {
                                $set: {
                                    totalPaid: finalStatus === CycleEnrollmentStatus.PAID ? targetExistingEnrollment.cycleCharge : mergedPaid,
                                    remainingAmount: finalRemaining,
                                    status: finalStatus
                                }
                            }
                        );

                        // Remove the old group's ongoing enrollment document
                        await CycleEnrollmentModel.deleteOne({ _id: oldActiveEnrollment._id });
                    } else {
                        // Re-point the active enrollment to the new group's active cycle
                        const newCapacity = (newGroupDoc.schedule?.length || 2) * 4;
                        await CycleEnrollmentModel.updateOne(
                            { _id: oldActiveEnrollment._id },
                            {
                                $set: {
                                    groupId: data.groupId,
                                    cycleNumber: newCycleNum,
                                    ...(isOldPaid
                                        ? { status: CycleEnrollmentStatus.PAID, remainingAmount: 0 }
                                        : { cycleCapacity: newCapacity, chargeableSessions: newCapacity }
                                    )
                                }
                            }
                        );
                    }
                }
            }

            if (isGroupChanged) {
                await StudentService.ensureStudentCycleEnrollments(studentId, teacherId);
            }

            // Invalidate teacher cache
            await cache.invalidate(CacheKeys.teacherAll(teacherId));

            return updatedStudent;
            
        } catch (error: any) {
             if (error.code === 11000) {
                 if (error.keyPattern?.barcode) throw ConflictException({ message: 'الباركود مستخدم لطالب آخر' });
             }
             throw error;
        }
    }

    static async deleteStudent(studentId: string, teacherId: string, deletedBy?: string) {
        const deletedStudent = await StudentModel.findOneAndUpdate(
            { _id: studentId, teacherId, deletedAt: null },
            {
                $set: {
                    deletedAt: new Date(),
                    deletedBy: new mongoose.Types.ObjectId(deletedBy || teacherId),
                    isActive: false,
                },
            },
            { new: true }
        ).lean();

        if (!deletedStudent) throw NotFoundException({ message: 'الطالب غير موجود' });

        trackEvent('student_deleted', {
            tenantId: teacherId,
            userId:   deletedBy || teacherId,
            targetId: studentId,
            meta:     {
                studentName: deletedStudent.studentName,
                studentCode: deletedStudent.studentCode,
                softDelete:  true,
            },
        });

        // Invalidate teacher cache
        await cache.invalidate(CacheKeys.teacherAll(teacherId));

        return deletedStudent;
    }

    static async getDeletedStudents(teacherId: string, queryFilters: any = {}) {
        const page  = Math.max(1, Number(queryFilters.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(queryFilters.limit) || 20));
        const skip  = (page - 1) * limit;

        const filter: Record<string, any> = {
            teacherId,
            deletedAt: { $ne: null },
        };

        if (queryFilters.search && typeof queryFilters.search === 'string' && queryFilters.search.trim()) {
            const searchTerm  = queryFilters.search.trim();
            const escaped     = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const prefixRegex = new RegExp(`^${escaped}`, 'i');
            const anywhereRegex = new RegExp(escaped, 'i');
            filter.$or = [
                { studentCode:  prefixRegex },
                { studentPhone: prefixRegex },
                { parentPhone:  prefixRegex },
                { studentName:  anywhereRegex },
            ];
        }

        const [students, total] = await Promise.all([
            StudentModel.find(filter)
                .populate('groupId', 'name gradeLevel')
                .sort({ deletedAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            StudentModel.countDocuments(filter),
        ]);

        return {
            data: students,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }

    static async restoreStudent(studentId: string, teacherId: string, restoredBy?: string) {
        const restoredStudent = await StudentModel.findOneAndUpdate(
            { _id: studentId, teacherId, deletedAt: { $ne: null } },
            {
                $set: {
                    deletedAt: null,
                    deletedBy: null,
                    isActive: true,
                },
            },
            { new: true }
        ).populate('groupId', 'name gradeLevel').lean();

        if (!restoredStudent) {
            throw NotFoundException({ message: 'الطالب غير موجود في سلة المحذوفات' });
        }

        trackEvent('student_restored', {
            tenantId: teacherId,
            userId:   restoredBy || teacherId,
            targetId: studentId,
            meta:     {
                studentName: restoredStudent.studentName,
                studentCode: restoredStudent.studentCode,
            },
        });

        await cache.invalidate(CacheKeys.teacherAll(teacherId));

        return restoredStudent;
    }

    static async permanentDeleteStudent(studentId: string, teacherId: string, deletedBy?: string) {
        const deletedStudent = await withTransaction(async (session) => {
            const student = await StudentModel.findOneAndDelete(
                { _id: studentId, teacherId, deletedAt: { $ne: null } },
                { session }
            ).lean();
            if (!student) throw NotFoundException({ message: 'الطالب غير موجود في سلة المحذوفات' });

            await Promise.all([
                AttendanceModel.deleteMany({ studentId }, { session }),
                CycleEnrollmentModel.deleteMany({ studentId, teacherId }, { session }),
                ExamResultModel.deleteMany({ studentId, teacherId }, { session }),
                NotebookReservationModel.deleteMany({ studentId, teacherId }, { session }),
                ParentStudentModel.deleteMany({ studentId }, { session }),
                CardModel.updateMany(
                    { studentId: new mongoose.Types.ObjectId(studentId), teacherId: new mongoose.Types.ObjectId(teacherId) },
                    { $set: { status: 'NEW', studentId: null, linkedAt: null, linkedBy: null } },
                    { session }
                ),
            ]);

            return student;
        });

        trackEvent('student_permanently_deleted', {
            tenantId: teacherId,
            userId:   deletedBy || teacherId,
            targetId: studentId,
            meta:     {
                studentName: deletedStudent.studentName,
                studentCode: deletedStudent.studentCode,
            },
        });

        await cache.invalidate(CacheKeys.teacherAll(teacherId));

        return deletedStudent;
    }
}

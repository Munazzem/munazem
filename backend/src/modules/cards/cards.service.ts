import crypto from 'crypto';
import mongoose from 'mongoose';
import { CardModel }    from '../../database/models/card.model.js';
import { StudentAuthService } from '../student-app/student-auth.service.js';
import { StudentModel } from '../../database/models/student.model.js';
import { GroupModel }   from '../../database/models/group.model.js';
import { AttendanceSnapshotModel } from '../../database/models/attendance-snapshot.model.js';
import { TransactionModel } from '../../database/models/transaction.model.js';
import { CycleEnrollmentModel } from '../../database/models/cycle-enrollment.model.js';
import { CenterStudentModel } from '../../database/models/center-student.model.js';
import { CenterModel } from '../../database/models/center.model.js';
import { CenterEnrollmentModel } from '../../database/models/center-enrollment.model.js';
import { CenterPackageModel } from '../../database/models/center-package.model.js';
import { CenterCheckInModel } from '../../database/models/center-checkin.model.js';
import { nextSequenceBulk } from '../../database/models/counter.model.js';
import { TransactionType, CycleEnrollmentStatus } from '../../common/enums/enum.service.js';
import {
    NotFoundException,
    BadRequestException,
    ConflictException,
} from '../../common/utils/response/error.responce.js';
import { cache, CacheKeys, CacheTTL } from '../../infrastructure/cache/cache.service.js';
import type {
    GenerateBatchDTO,
    LinkCardDTO,
    DisableCardDTO,
    ReplaceCardDTO,
    CardResolveResult,
    StudentQuickSummary,
    BatchGenerateResult,
} from '../../types/card.types.js';

export class CardsService {

    // ─── Generate a batch of blank cards ──────────────────────────────────────
    static async generateBatch(teacherId: string, dto: GenerateBatchDTO): Promise<BatchGenerateResult> {
        const { count } = dto;

        // Generate a unique batchId for this print run
        const batchId = crypto.randomUUID();

        // Build the teacher's short identifier (first 4 hex chars of their Mongo ObjectId)
        const teacherShort = teacherId.slice(-4).toUpperCase();
        const counterKey   = `cards:${teacherId}`;

        // Reserve a sequential range atomically (1 query)
        const firstSeq = await nextSequenceBulk(counterKey, count);

        // Build all card documents in memory
        const docs = Array.from({ length: count }, (_, i) => {
            const seq        = firstSeq + i;
            const cardNumber = `MNZ-${teacherShort}-${String(seq).padStart(5, '0')}`;
            const cardToken  = crypto.randomUUID();
            return { cardNumber, cardToken, teacherId: new mongoose.Types.ObjectId(teacherId), batchId, status: 'NEW' as const };
        });

        const created = await CardModel.insertMany(docs);

        return {
            batchId,
            count: created.length,
            cards: created.map(c => ({ cardNumber: c.cardNumber, cardToken: c.cardToken })),
        };
    }

    // ─── Import pre-printed card range for a teacher ──────────────────────────
    static async importCardRange(teacherId: string, dto: {
        startNumber: number;
        endNumber: number;
        prefix?: string;
        padding?: number;
    }) {
        const { startNumber, endNumber, prefix = '', padding } = dto;
        const count = endNumber - startNumber + 1;
        const batchId = `import-${Date.now()}`;

        const padLen = padding !== undefined ? padding : (String(startNumber).length > 1 ? String(startNumber).length : 0);

        const candidateNumbers: string[] = [];
        for (let i = startNumber; i <= endNumber; i++) {
            const numStr = padLen > 0 ? String(i).padStart(padLen, '0') : String(i);
            candidateNumbers.push(`${prefix}${numStr}`);
        }

        // Check already existing cards for this teacher
        const existingCards = await CardModel.find({
            cardNumber: { $in: candidateNumbers },
            teacherId: new mongoose.Types.ObjectId(teacherId),
        }, { cardNumber: 1 }).lean();

        const existingSet = new Set(existingCards.map(c => c.cardNumber));
        const newNumbers = candidateNumbers.filter(n => !existingSet.has(n));

        if (newNumbers.length === 0) {
            return {
                batchId,
                totalRequested: count,
                createdCount: 0,
                skippedCount: candidateNumbers.length,
                cards: [],
            };
        }

        const docs = newNumbers.map(cardNumber => ({
            cardNumber,
            cardToken:  crypto.randomUUID(),
            teacherId:  new mongoose.Types.ObjectId(teacherId),
            batchId,
            status:     'NEW' as const,
        }));

        const created = await CardModel.insertMany(docs, { ordered: false });

        return {
            batchId,
            totalRequested: count,
            createdCount: created.length,
            skippedCount: existingSet.size,
            sampleCards: created.slice(0, 10).map(c => c.cardNumber),
        };
    }

    // ─── Unified resolution: card token → student summary ─────────────────────
    // Used by the parent portal (no auth — public access via cardToken)
    static async resolveByToken(cardToken: string): Promise<StudentQuickSummary> {
        const card = await CardModel.findOne({ cardToken, status: 'LINKED' }).lean();
        if (!card || (!card.studentId && !card.centerStudentId)) {
            throw NotFoundException({ message: 'الكارت غير موجود أو غير مربوط بطالب' });
        }
        if (card.centerStudentId) {
            return CardsService._buildCenterStudentSummary(card.centerStudentId.toString());
        }
        return CardsService._buildStudentSummary(card.studentId!.toString());
    }

    // ─── Unified resolution: any scan input → card + student summary ───────────
    // Accepts: cardToken (from QR URL), cardNumber, student.barcode, student.studentCode
    // Used by the Smart Card page scanner (authenticated — scoped to teacherId)
    static async resolveCard(rawInput: string, teacherId: string): Promise<CardResolveResult> {
        // Strip full URL prefix if scanning a QR that contains the app URL
        // e.g. "https://monazem.app/card/uuid-here" → "uuid-here"
        const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
        const uuidMatch = rawInput.match(uuidRegex);
        const looksLikeToken = !!uuidMatch;
        let resolvedInput  = looksLikeToken ? uuidMatch![0]! : rawInput.trim();
        if (!looksLikeToken) {
            resolvedInput = resolvedInput.replace(/^\*+|\*+$/g, '').trim();
        }

        // ── Priority 1: Card Collection — by cardToken (from QR URL) ────────────
        if (looksLikeToken) {
            const card = await CardModel.findOne({ cardToken: resolvedInput, teacherId: new mongoose.Types.ObjectId(teacherId) }).lean();
            if (card) {
                if (card.status === 'DISABLED') {
                    throw BadRequestException({ message: 'هذا الكارت معطل — يرجى استبداله أو التواصل مع إدارة المنصة' });
                }
                if (card.status === 'NEW') {
                    // Self-healing: check if a student was created with this card's cardNumber or token as barcode
                    const matchedStudent = await StudentModel.findOne({
                        $or: [{ barcode: card.cardNumber }, { barcode: card.cardToken }],
                        teacherId: new mongoose.Types.ObjectId(teacherId),
                    }).lean();

                    if (matchedStudent) {
                        await CardModel.findByIdAndUpdate(card._id, {
                            studentId: matchedStudent._id,
                            status:    'LINKED',
                            linkedAt:  new Date(),
                            linkedBy:  new mongoose.Types.ObjectId(teacherId),
                        });
                        const student = await CardsService._buildStudentSummary(matchedStudent._id.toString(), teacherId);
                        return { source: 'card', cardStatus: 'LINKED', cardNumber: card.cardNumber, student };
                    }

                    // Return minimal info to trigger the linking flow on the frontend
                    return {
                        source:     'card',
                        cardStatus: 'NEW',
                        cardNumber: card.cardNumber,
                        student:    null as any, // frontend checks cardStatus=NEW and shows link modal
                    };
                }
                // LINKED
                const student = await CardsService._buildStudentSummary(card.studentId!.toString(), teacherId);
                return { source: 'card', cardStatus: 'LINKED', cardNumber: card.cardNumber, student };
            }
        }

        // ── Priority 2: Card Collection — by cardNumber (manual entry fallback) ─
        const cardByNumber = await CardModel.findOne({ cardNumber: resolvedInput, teacherId: new mongoose.Types.ObjectId(teacherId) }).lean();
        if (cardByNumber) {
            if (cardByNumber.status === 'DISABLED') {
                throw BadRequestException({ message: 'هذا الكارت معطل' });
            }
            if (cardByNumber.status === 'NEW') {
                const matchedStudent = await StudentModel.findOne({
                    $or: [{ barcode: cardByNumber.cardNumber }, { barcode: cardByNumber.cardToken }],
                    teacherId: new mongoose.Types.ObjectId(teacherId),
                }).lean();

                if (matchedStudent) {
                    await CardModel.findByIdAndUpdate(cardByNumber._id, {
                        studentId: matchedStudent._id,
                        status:    'LINKED',
                        linkedAt:  new Date(),
                        linkedBy:  new mongoose.Types.ObjectId(teacherId),
                    });
                    const student = await CardsService._buildStudentSummary(matchedStudent._id.toString(), teacherId);
                    return { source: 'card', cardStatus: 'LINKED', cardNumber: cardByNumber.cardNumber, student };
                }

                return { source: 'card', cardStatus: 'NEW', cardNumber: cardByNumber.cardNumber, student: null as any };
            }
            const student = await CardsService._buildStudentSummary(cardByNumber.studentId!.toString(), teacherId);
            return { source: 'card', cardStatus: 'LINKED', cardNumber: cardByNumber.cardNumber, student };
        }

        // ── Priority 3: Student.barcode (existing QR codes from before this feature) ─
        const studentByBarcode = await StudentModel.findOne({ barcode: resolvedInput, teacherId }).lean();
        if (studentByBarcode) {
            const barcode = studentByBarcode.barcode || resolvedInput;
            const matchingCard = await CardModel.findOne({
                $or: [{ cardNumber: barcode }, { cardToken: barcode }],
                teacherId: new mongoose.Types.ObjectId(teacherId),
            });
            if (matchingCard && matchingCard.status === 'NEW') {
                await CardModel.findByIdAndUpdate(matchingCard._id, {
                    studentId: studentByBarcode._id,
                    status:    'LINKED',
                    linkedAt:  new Date(),
                    linkedBy:  new mongoose.Types.ObjectId(teacherId),
                });
            }
            const student = await CardsService._buildStudentSummary(studentByBarcode._id.toString(), teacherId);
            return { source: 'barcode', cardStatus: 'LINKED', cardNumber: matchingCard?.cardNumber || null, student };
        }

        // ── Priority 4: Student.studentCode (manual code input fallback) ──────────
        const studentByCode = await StudentModel.findOne({ studentCode: resolvedInput, teacherId }).lean();
        if (studentByCode) {
            const student = await CardsService._buildStudentSummary(studentByCode._id.toString(), teacherId);
            return { source: 'studentCode', cardStatus: null, cardNumber: null, student };
        }

        throw NotFoundException({ message: 'لم يتم التعرف على هذا الكارت أو الكود — تأكد من أن الكارت مضاف للنظام' });
    }

    // ─── Link a card to a student ──────────────────────────────────────────────
    static async linkCard(dto: LinkCardDTO, teacherId: string, linkedBy: string) {
        const { cardNumber, studentId } = dto;

        const [card, student] = await Promise.all([
            CardModel.findOne({ cardNumber, teacherId }).lean(),
            StudentModel.findOne({ _id: studentId, teacherId }).lean(),
        ]);

        if (!card)    throw NotFoundException({ message: 'الكارت غير موجود أو لا صلاحية لك عليه' });
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });
        if (card.status === 'DISABLED') throw BadRequestException({ message: 'هذا الكارت معطل ولا يمكن ربطه' });
        if (card.status === 'LINKED')   throw ConflictException({ message: `الكارت مربوط بالفعل بالطالب: ${(card as any).studentName || ''}` });

        // Check student doesn't already have an active card
        const existingCard = await CardModel.findOne({ studentId: new mongoose.Types.ObjectId(studentId), status: 'LINKED', teacherId }).lean();
        if (existingCard) {
            throw ConflictException({ message: `هذا الطالب مربوط بالفعل بكارت: ${existingCard.cardNumber}` });
        }

        const updated = await CardModel.findOneAndUpdate(
            { cardNumber, teacherId },
            {
                studentId:  new mongoose.Types.ObjectId(studentId),
                status:     'LINKED',
                linkedAt:   new Date(),
                linkedBy:   new mongoose.Types.ObjectId(linkedBy),
            },
            { new: true }
        ).lean();

        // Invalidate cache if any
        await cache.del(CacheKeys.card(cardNumber));

        return updated;
    }

    // ─── Unlink a card from its student ───────────────────────────────────────
    static async unlinkCard(cardNumber: string, teacherId: string) {
        const card = await CardModel.findOne({ cardNumber, teacherId }).lean();
        if (!card) throw NotFoundException({ message: 'الكارت غير موجود' });
        if (card.status !== 'LINKED') throw BadRequestException({ message: 'الكارت غير مربوط بأي طالب' });

        const updated = await CardModel.findOneAndUpdate(
            { cardNumber, teacherId },
            { studentId: null, status: 'NEW', linkedAt: null, linkedBy: null },
            { new: true }
        ).lean();

        await cache.del(CacheKeys.card(cardNumber));
        if (card.studentId) {
            StudentAuthService.revokeDevicesForStudent(card.studentId.toString(), 'CARD_DISABLED').catch(() => {});
        }
        return updated;
    }

    // ─── Disable a card (LOST / DAMAGED / MANUAL) ─────────────────────────────
    static async disableCard(dto: DisableCardDTO, teacherId: string, disabledBy: string) {
        const { cardNumber, reason } = dto;
        const card = await CardModel.findOne({ cardNumber, teacherId }).lean();
        if (!card)                       throw NotFoundException({ message: 'الكارت غير موجود' });
        if (card.status === 'DISABLED')  throw BadRequestException({ message: 'الكارت معطل بالفعل' });

        const updated = await CardModel.findOneAndUpdate(
            { cardNumber, teacherId },
            {
                status:         'DISABLED',
                disabledAt:     new Date(),
                disabledReason: reason,
                disabledBy:     new mongoose.Types.ObjectId(disabledBy),
            },
            { new: true }
        ).lean();

        await cache.del(CacheKeys.card(cardNumber));
        if (card.studentId) {
            StudentAuthService.revokeDevicesForStudent(card.studentId.toString(), 'CARD_DISABLED').catch(() => {});
        }
        return updated;
    }

    // ─── Replace a card: disable old → link new to same student ───────────────
    static async replaceCard(dto: ReplaceCardDTO, teacherId: string, replacedBy: string) {
        const { oldCardNumber, newCardNumber } = dto;

        const [oldCard, newCard] = await Promise.all([
            CardModel.findOne({ cardNumber: oldCardNumber, teacherId }).lean(),
            CardModel.findOne({ cardNumber: newCardNumber, teacherId }).lean(),
        ]);

        if (!oldCard) throw NotFoundException({ message: 'الكارت القديم غير موجود' });
        if (!newCard) throw NotFoundException({ message: 'الكارت الجديد غير موجود' });
        if (oldCard.status !== 'LINKED') throw BadRequestException({ message: 'الكارت القديم غير مربوط بطالب' });
        if (newCard.status !== 'NEW')    throw BadRequestException({ message: 'الكارت الجديد يجب أن يكون جديداً (NEW)' });

        const studentId = oldCard.studentId;
        const now = new Date();

        // Disable old + link new in parallel
        await Promise.all([
            CardModel.findOneAndUpdate(
                { cardNumber: oldCardNumber, teacherId },
                { status: 'DISABLED', disabledAt: now, disabledReason: 'MANUAL', disabledBy: new mongoose.Types.ObjectId(replacedBy) }
            ),
            CardModel.findOneAndUpdate(
                { cardNumber: newCardNumber, teacherId },
                { studentId, status: 'LINKED', linkedAt: now, linkedBy: new mongoose.Types.ObjectId(replacedBy) }
            ),
        ]);

        await Promise.all([
            cache.del(CacheKeys.card(oldCardNumber)),
            cache.del(CacheKeys.card(newCardNumber)),
        ]);

        if (studentId) {
            StudentAuthService.revokeDevicesForStudent(studentId.toString(), 'CARD_REPLACED').catch(() => {});
        }

        return { message: `تم نقل الكارت من ${oldCardNumber} إلى ${newCardNumber} بنجاح` };
    }

    // ─── Get cards list for teacher ────────────────────────────────────────────
    static async getCards(teacherId: string, query: any) {
        const filter: any = { teacherId: new mongoose.Types.ObjectId(teacherId) };
        if (query.status)  filter.status  = query.status;
        if (query.batchId) filter.batchId = query.batchId;

        const page  = Math.max(1, parseInt(query.page)  || 1);
        const limit = Math.min(100, Math.max(1, parseInt(query.limit) || 20));
        const skip  = (page - 1) * limit;

        const [cards, total] = await Promise.all([
            CardModel.find(filter)
                .populate('studentId', 'studentName studentCode gradeLevel')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            CardModel.countDocuments(filter),
        ]);

        return {
            data: cards,
            pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
        };
    }

    // ─── Get batch history for teacher ───────────────────────────────────
    static async getBatches(teacherId: string) {
        const batches = await CardModel.aggregate([
            { $match: { teacherId: new mongoose.Types.ObjectId(teacherId), batchId: { $ne: null } } },
            {
                $group: {
                    _id: '$batchId',
                    count: { $sum: 1 },
                    createdAt: { $first: '$createdAt' },
                },
            },
            { $sort: { createdAt: -1 } },
            { $limit: 30 },
        ]);

        return batches.map((b) => ({
            batchId: b._id,
            count: b.count,
            createdAt: b.createdAt,
        }));
    }

    // ─── Get all cards in a batch (for Excel export / printing) ───────────
    static async getCardsByBatch(batchId: string, teacherId: string) {
        return CardModel.find({ batchId, teacherId: new mongoose.Types.ObjectId(teacherId) })
            .populate('studentId', 'studentName studentCode gradeLevel')
            .sort({ cardNumber: 1 })
            .lean();
    }

    // ─── Get quick stats ───────────────────────────────────────────────────────
    static async getCardStats(teacherId: string) {
        const stats = await CardModel.aggregate([
            { $match: { teacherId: new mongoose.Types.ObjectId(teacherId) } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
        ]);

        const result = { NEW: 0, LINKED: 0, DISABLED: 0, total: 0 };
        for (const s of stats) {
            if (s._id === 'NEW')      result.NEW      = s.count;
            if (s._id === 'LINKED')   result.LINKED   = s.count;
            if (s._id === 'DISABLED') result.DISABLED = s.count;
            result.total += s.count;
        }
        return result;
    }

    // ─── Get linked cards for students in a specific group (for offline scanning cache) ─
    static async getLinkedCardsByGroup(groupId: string, teacherId: string) {
        if (!groupId || !mongoose.Types.ObjectId.isValid(groupId)) return [];

        // 1. Fetch group's active students
        const students = await StudentModel.find(
            { groupId: new mongoose.Types.ObjectId(groupId), teacherId: new mongoose.Types.ObjectId(teacherId), isActive: true },
            { _id: 1, barcode: 1, studentCode: 1, studentName: 1, studentPhone: 1, groupId: 1 }
        ).lean();

        if (students.length === 0) return [];

        const studentIds = students.map(s => s._id);
        const studentMap = new Map(students.map(s => [s._id.toString(), s]));

        // 2. Fetch linked cards for these students
        const cards = await CardModel.find({
            teacherId: new mongoose.Types.ObjectId(teacherId),
            studentId: { $in: studentIds },
            status: 'LINKED',
        }, { cardToken: 1, cardNumber: 1, studentId: 1 }).lean();

        // 3. Merge results
        return cards.map(c => {
            const student = studentMap.get(c.studentId!.toString());
            return {
                cardToken:    c.cardToken,
                cardNumber:   c.cardNumber,
                studentId:    c.studentId!.toString(),
                studentName:  student?.studentName ?? '',
                studentCode:  student?.studentCode ?? '',
                studentPhone: student?.studentPhone ?? '',
                barcode:      student?.barcode ?? null,
                groupId:      student?.groupId?.toString() ?? '',
            };
        });
    }

    // ─── Private: Build student quick summary ──────────────────────────────────
    private static async _buildStudentSummary(studentId: string, teacherId?: string): Promise<StudentQuickSummary> {
        const filter: any = { _id: studentId };
        if (teacherId) filter.teacherId = teacherId;

        const student = await StudentModel.findOne(filter, {
            studentName: 1, studentCode: 1, gradeLevel: 1, teacherId: 1,
            groupId: 1, totalDebt: 1, isActive: 1
        }).lean();

        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });

        // Group name and cycle
        const group = await GroupModel.findById(student.groupId, { name: 1, cycle: 1 }).lean();

        // Last attendance (from snapshot model — fast read)
        const lastSnapshot = await AttendanceSnapshotModel.findOne({
            teacherId: student.teacherId ?? (teacherId ? new mongoose.Types.ObjectId(teacherId) : undefined),
            $or: [
                { 'presentStudents.studentId': student._id },
                { 'absentStudents.studentId':  student._id },
                { 'guestStudents.studentId':   student._id },
            ],
        }).sort({ date: -1 }).lean() as any;

        let lastAttendanceDate:   string | null = null;
        let lastAttendanceStatus: string | null = null;

        if (lastSnapshot) {
            const sid = student._id.toString();
            const isPresent = lastSnapshot.presentStudents?.some((s: any) => s.studentId.toString() === sid);
            const isGuest   = lastSnapshot.guestStudents?.some((s: any) => s.studentId.toString() === sid);
            lastAttendanceDate   = lastSnapshot.date?.toISOString() ?? null;
            lastAttendanceStatus = isPresent ? 'PRESENT' : isGuest ? 'GUEST' : 'ABSENT';
        }

        // Last payment
        const lastTx = await TransactionModel.findOne(
            { studentId: student._id, type: TransactionType.INCOME },
            { paidAmount: 1, date: 1 }
        ).sort({ date: -1 }).lean();

        // Payment status based on group cycle
        const currentCycleNumber = (group as any)?.cycle?.currentCycleNumber || 1;
        const currentEnrollment = await CycleEnrollmentModel.findOne({
            studentId: student._id,
            groupId: student.groupId,
            cycleNumber: currentCycleNumber,
        }).lean();

        const cycleStartedAt = (group as any)?.cycle?.startedAt || new Date('2099-01-01');
        const hasActiveSubscription = (currentEnrollment && currentEnrollment.status === CycleEnrollmentStatus.PAID)
            || !!(await TransactionModel.exists({
                studentId: student._id,
                category: 'SUBSCRIPTION',
                type: 'INCOME',
                date: { $gte: cycleStartedAt }
            }));

        return {
            studentId:             student._id.toString(),
            studentName:           student.studentName,
            studentCode:           student.studentCode,
            gradeLevel:            student.gradeLevel,
            groupId:               student.groupId?.toString() ?? '',
            groupName:             (group as any)?.name ?? '—',
            remainingSessions:     0, // Deprecated
            cycleCapacity:         (group as any)?.cycle?.capacity ?? 8,
            cycleNumber:           (group as any)?.cycle?.currentCycleNumber ?? 0,
            totalDebt:             student.totalDebt ?? 0,
            hasActiveSubscription: !!hasActiveSubscription,
            lastAttendanceDate,
            lastAttendanceStatus,
            lastPaymentDate:   lastTx ? (lastTx as any).date?.toISOString() : null,
            lastPaymentAmount: lastTx ? (lastTx as any).paidAmount : null,
            isActive:          student.isActive ?? true,
        };
    }

    // ─── Private: Build center student quick summary ───────────────────────────
    private static async _buildCenterStudentSummary(centerStudentId: string): Promise<StudentQuickSummary> {
        const student = await CenterStudentModel.findById(centerStudentId).lean();
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود' });

        const center = await CenterModel.findById(student.centerId).select('name').lean();
        const centerName = center?.name ? (center.name.trim().startsWith('سنتر') ? center.name.trim() : `سنتر ${center.name.trim()}`) : 'السنتر';

        const enrollment = await CenterEnrollmentModel.findOne({
            centerId: student.centerId,
            studentId: student._id,
            isActive: true,
        }).lean();

        let groupName: string = student.gradeLevel || 'السنتر';
        if (enrollment?.packageId) {
            const pkg = await CenterPackageModel.findById(enrollment.packageId).select('name').lean();
            if (pkg?.name) groupName = pkg.name;
        }

        const lastCheckIn = await CenterCheckInModel.findOne({
            centerId: student.centerId,
            studentId: student._id,
        }).sort({ date: -1, checkInTime: -1 }).lean();

        const lastTx = await TransactionModel.findOne({
            centerId: student.centerId,
            studentId: student._id,
            type: TransactionType.INCOME,
        }).sort({ date: -1 }).lean();

        const transactions = await TransactionModel.find({
            centerId: student.centerId,
            studentId: student._id,
        }).lean();

        const totalDebt = transactions.reduce((sum, t: any) => sum + (t.remainingAmount || 0), 0);

        return {
            studentId:             student._id.toString(),
            studentName:           student.studentName,
            studentCode:           student.studentCode,
            gradeLevel:            student.gradeLevel as any,
            groupId:               enrollment?.packageGroups?.[0]?.toString() || '',
            groupName:             `${groupName} (${centerName})`,
            remainingSessions:     0,
            cycleCapacity:         1,
            cycleNumber:           1,
            totalDebt,
            hasActiveSubscription: totalDebt === 0,
            lastAttendanceDate:    lastCheckIn ? (lastCheckIn.checkInTime || lastCheckIn.date)?.toISOString() : null,
            lastAttendanceStatus:  lastCheckIn ? 'PRESENT' : null,
            lastPaymentDate:       lastTx ? (lastTx as any).date?.toISOString() : null,
            lastPaymentAmount:     lastTx ? (lastTx as any).paidAmount : null,
            isActive:              student.isActive ?? true,
        };
    }
}

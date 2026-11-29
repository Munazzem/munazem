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

export class CenterCardsService {
    // ══════════════════════════════════════════════════════════════════════════
    // 10. Center Smart Cards Management & Batch PVC Generation
    // ══════════════════════════════════════════════════════════════════════════

    static async generateCards(centerId: string, count: number, createdBy: string) {
        if (!count || count < 1 || count > 1000) {
            throw BadRequestException({ message: 'عدد الكروت يجب أن يكون بين 1 و 1000' });
        }

        const centerObjId = new Types.ObjectId(centerId);
        const center = await CenterModel.findById(centerId).lean();
        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });

        const batchId = crypto.randomUUID();
        const counterKey = `cards:center:${centerId}`;

        const firstSeq = await nextSequenceBulk(counterKey, count);

        const docs = Array.from({ length: count }, (_, i) => {
            const seq = firstSeq + i;
            const cardNumber = `CTR-${String(seq).padStart(5, '0')}`;
            const cardToken = crypto.randomUUID();
            return {
                cardNumber,
                cardToken,
                centerId: centerObjId,
                batchId,
                status: 'NEW' as const,
                linkedBy: new Types.ObjectId(createdBy),
            };
        });

        const created = await CardModel.insertMany(docs);

        return {
            batchId,
            count: created.length,
            cards: created.map((c) => ({ cardNumber: c.cardNumber, cardToken: c.cardToken })),
        };
    }

    static async getCardsStats(centerId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const [counts, total] = await Promise.all([
            CardModel.aggregate([
                { $match: { centerId: centerObjId } },
                { $group: { _id: '$status', count: { $sum: 1 } } },
            ]),
            CardModel.countDocuments({ centerId: centerObjId }),
        ]);

        const stats: Record<string, number> = { NEW: 0, LINKED: 0, DISABLED: 0, total };
        for (const item of counts) {
            stats[item._id] = item.count;
        }

        return stats;
    }

    static async getCards(centerId: string, query: any = {}) {
        const centerObjId = new Types.ObjectId(centerId);
        const filter: any = { centerId: centerObjId };

        if (query.status && query.status !== 'ALL') {
            filter.status = query.status;
        }
        if (query.batchId) {
            filter.batchId = query.batchId;
        }
        if (query.search) {
            const s = query.search.trim();
            filter.$or = [
                { cardNumber: { $regex: s, $options: 'i' } },
                { cardToken: { $regex: s, $options: 'i' } },
            ];
        }

        const page = Math.max(1, parseInt(query.page || '1', 10));
        const limit = Math.max(1, Math.min(100, parseInt(query.limit || '20', 10)));
        const skip = (page - 1) * limit;

        const [cards, total] = await Promise.all([
            CardModel.find(filter)
                .populate('centerStudentId', 'studentName studentCode gradeLevel studentPhone parentName barcode')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            CardModel.countDocuments(filter),
        ]);

        return {
            data: cards,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit),
            },
        };
    }

    static async resolveCard(centerId: string, rawInput: string) {
        const centerObjId = new Types.ObjectId(centerId);

        let clean = String(rawInput || '').trim();
        if (clean.includes('/card/')) {
            clean = clean.split('/card/').pop()?.split(/[?#]/)[0]?.trim() || clean;
        }

        const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
        const uuidMatch = clean.match(uuidRegex);
        const looksLikeToken = uuidMatch !== null;
        const resolvedInput = looksLikeToken ? uuidMatch![0]! : clean;

        let card: any = null;

        if (looksLikeToken) {
            card = await CardModel.findOne({ cardToken: resolvedInput, centerId: centerObjId }).lean();
        }
        if (!card) {
            card = await CardModel.findOne({
                centerId: centerObjId,
                $or: [
                    { cardNumber: resolvedInput },
                    { cardNumber: resolvedInput.toUpperCase() },
                    { cardToken: resolvedInput }
                ],
            }).lean();
        }

        if (card) {
            let studentData: any = null;
            let enrolledGroups: any[] = [];
            if (card.centerStudentId) {
                studentData = await CenterStudentModel.findOne({ _id: card.centerStudentId, centerId: centerObjId }).lean();
            } else if (card.status === 'NEW') {
                const matched = await CenterStudentModel.findOne({
                    centerId: centerObjId,
                    $or: [
                        { barcode: card.cardNumber },
                        { barcode: card.cardNumber.toUpperCase() },
                        { barcode: card.cardToken }
                    ],
                }).lean();
                if (matched) {
                    await CardModel.findByIdAndUpdate(card._id, {
                        centerStudentId: matched._id,
                        status: 'LINKED',
                        linkedAt: new Date(),
                    });
                    card.status = 'LINKED';
                    card.centerStudentId = matched._id;
                    studentData = matched;
                }
            }

            let activeEnrollment: any = null;
            if (studentData) {
                const [groups, enrollment] = await Promise.all([
                    CenterGroupModel.find({
                        centerId: centerObjId,
                        'students.studentId': studentData._id,
                        isActive: true,
                    }).select('name gradeLevel groupType').lean(),
                    CenterEnrollmentModel.findOne({
                        centerId: centerObjId,
                        studentId: studentData._id,
                        isActive: true,
                    }).populate('packageId', 'name gradeLevel monthlyPrice').lean(),
                ]);
                enrolledGroups = groups;
                activeEnrollment = enrollment;
                studentData = {
                    ...studentData,
                    studentType: activeEnrollment?.type || studentData.studentType || (activeEnrollment ? 'PACKAGE' : 'PRIVATE'),
                };
            }

            return {
                source: looksLikeToken ? 'cardToken' : 'cardNumber',
                isLinked: !!(studentData),
                card: {
                    _id: card._id,
                    cardNumber: card.cardNumber,
                    cardToken: card.cardToken,
                    status: card.status,
                    centerId: card.centerId,
                },
                student: studentData,
                enrollment: activeEnrollment,
                enrolledGroups,
            };
        }

        const directStudent = await CenterStudentModel.findOne({
            centerId: centerObjId,
            $or: [
                { barcode: resolvedInput },
                { barcode: resolvedInput.toUpperCase() },
                { studentCode: resolvedInput },
                { studentCode: resolvedInput.toUpperCase() }
            ],
        }).lean();

        if (directStudent) {
            const [existingCard, groups, enrollment] = await Promise.all([
                CardModel.findOne({ centerStudentId: directStudent._id, centerId: centerObjId }).lean(),
                CenterGroupModel.find({
                    centerId: centerObjId,
                    'students.studentId': directStudent._id,
                    isActive: true,
                }).select('name gradeLevel groupType').lean(),
                CenterEnrollmentModel.findOne({
                    centerId: centerObjId,
                    studentId: directStudent._id,
                    isActive: true,
                }).populate('packageId', 'name gradeLevel monthlyPrice').lean(),
            ]);

            const enrichedDirectStudent = {
                ...directStudent,
                studentType: enrollment?.type || directStudent.studentType || (enrollment ? 'PACKAGE' : 'PRIVATE'),
            };

            return {
                source: directStudent.barcode === resolvedInput ? 'barcode' : 'studentCode',
                isLinked: !!(existingCard && existingCard.status === 'LINKED'),
                card: existingCard ? {
                    _id: existingCard._id,
                    cardNumber: existingCard.cardNumber,
                    cardToken: existingCard.cardToken,
                    status: existingCard.status,
                    centerId: existingCard.centerId,
                } : null,
                student: enrichedDirectStudent,
                enrollment,
                enrolledGroups: groups,
            };
        }

        throw NotFoundException({ message: 'لم يتم العثور على أي كارت أو طالب يطابق هذه البيانات في السنتر' });
    }

    static async linkCard(centerId: string, cardNumber: string, centerStudentId: string, linkedBy: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const [card, student] = await Promise.all([
            CardModel.findOne({
                centerId: centerObjId,
                $or: [{ cardNumber }, { cardNumber: cardNumber.toUpperCase() }],
            }),
            CenterStudentModel.findOne({ _id: centerStudentId, centerId: centerObjId }),
        ]);

        if (!card) throw NotFoundException({ message: 'الكارت غير موجود بالسنتر' });
        if (!student) throw NotFoundException({ message: 'الطالب غير موجود بالسنتر' });
        if (card.status === 'DISABLED') throw BadRequestException({ message: 'لا يمكن ربط كارت معطل' });

        // Unlink any old card previously bound to this student
        await CardModel.updateMany(
            { centerStudentId: student._id, _id: { $ne: card._id } },
            { $set: { status: 'NEW', centerStudentId: null, linkedAt: null, linkedBy: null } }
        );

        card.centerStudentId = student._id;
        card.status = 'LINKED';
        card.linkedAt = new Date();
        card.linkedBy = new Types.ObjectId(linkedBy);
        await card.save();

        student.barcode = card.cardNumber;
        await student.save();

        return { card, student };
    }

    static async createStudentAndLinkCard(centerId: string, studentData: any, linkedBy: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const { cardNumber, ...rest } = studentData;

        const card = await CardModel.findOne({
            centerId: centerObjId,
            $or: [{ cardNumber }, { cardNumber: cardNumber?.toUpperCase() }],
        });
        if (!card) throw NotFoundException({ message: 'الكارت غير موجود بالسنتر' });
        if (card.status === 'DISABLED') throw BadRequestException({ message: 'الكارت معطل' });

        const letter = (GRADE_LETTER as any)[rest.gradeLevel] || 'A';
        const count = await nextSequence(`${centerId}_${rest.gradeLevel}`);
        const studentCode = `${count}${letter}`;

        const studentName = (rest.studentName || rest.name || '').trim();
        if (!studentName) throw BadRequestException({ message: 'اسم الطالب مطلوب' });

        const studentPhone = (rest.studentPhone || rest.phone || '').trim();
        const parentPhone = (rest.parentPhone || '').trim();

        let parentName = rest.parentName?.trim();
        if (!parentName && studentName) {
            const parts = studentName.split(/\s+/);
            parentName = parts.length > 1 ? parts.slice(1).join(' ') : `ولي أمر ${studentName}`;
        }

        const finalStudentType = rest.studentType || (rest.packageId ? 'PACKAGE' : 'PRIVATE');
        let matchedPkg: any = null;
        if (rest.packageId && finalStudentType === 'PACKAGE') {
            matchedPkg = await CenterPackageModel.findOne({ _id: rest.packageId, centerId: centerObjId, isActive: true }).lean();
            if (!matchedPkg) throw NotFoundException({ message: 'الباكيدج المحدد غير موجود' });
            if (matchedPkg.gradeLevel !== rest.gradeLevel) {
                throw BadRequestException({ message: `الباكيدج المحدد (${matchedPkg.gradeLevel}) لا يطابق المرحلة الدراسية للطالب (${rest.gradeLevel})` });
            }
        }

        const student = await CenterStudentModel.create({
            ...rest,
            studentType: finalStudentType,
            studentName,
            parentName,
            studentPhone: studentPhone || undefined,
            parentPhone: parentPhone || undefined,
            centerId: centerObjId,
            studentCode,
            barcode: card.cardNumber,
            isActive: true,
        });

        // Unlink any old card previously bound to this student (if any)
        await CardModel.updateMany(
            { centerStudentId: student._id, _id: { $ne: card._id } },
            { $set: { status: 'NEW', centerStudentId: null, linkedAt: null, linkedBy: null } }
        );

        card.centerStudentId = student._id;
        card.status = 'LINKED';
        card.linkedAt = new Date();
        card.linkedBy = new Types.ObjectId(linkedBy);
        await card.save();

        // If packageId provided and studentType is PACKAGE, create enrollment
        if (rest.packageId && finalStudentType === 'PACKAGE') {
            const pkgTeacherIds = (matchedPkg?.teachers || []).map((t: any) =>
                typeof t.teacherId === 'object' ? t.teacherId?._id : t.teacherId
            ).filter(Boolean);

            const autoGroups = await CenterGroupModel.find({
                centerId: centerObjId,
                centerTeacherId: { $in: pkgTeacherIds },
                gradeLevel: rest.gradeLevel,
                groupType: { $in: ['PACKAGE', 'MIXED'] },
                isActive: true,
            }).select('_id').lean();

            await CenterEnrollmentModel.create({
                centerId: centerObjId,
                studentId: student._id,
                type: CenterEnrollmentType.PACKAGE,
                packageId: new Types.ObjectId(rest.packageId),
                packageMonthlyPrice: matchedPkg?.monthlyPrice ?? null,
                packageGroups: autoGroups.map((g) => g._id),
                startDate: new Date(),
                isActive: true,
            });
        } else if (finalStudentType === 'PRIVATE') {
            let pts = rest.privateTeachers || [];
            if ((!pts || pts.length === 0) && rest.groupIds && rest.groupIds.length > 0) {
                pts = rest.groupIds.map((gid: string) => ({ groupId: gid }));
            } else if ((!pts || pts.length === 0) && rest.groupId) {
                pts = [{ groupId: rest.groupId }];
            }

            if (pts.length > 0) {
                const resolvedPrivate = await Promise.all(
                    pts.map(async (pt: any) => {
                        const group = await CenterGroupModel.findOne({ _id: pt.groupId, centerId: centerObjId }).lean();
                        if (!group) throw NotFoundException({ message: 'المجموعة المحددة غير موجودة' });
                        return {
                            centerTeacherId: pt.centerTeacherId || group.centerTeacherId,
                            groupId: group._id,
                            subject: pt.subject || null,
                            monthlyPrice: pt.monthlyPrice ?? group.privateMonthlyPrice ?? 0,
                            sessionsPerWeek: pt.sessionsPerWeek || 1,
                        };
                    })
                );

                await CenterEnrollmentModel.create({
                    centerId: centerObjId,
                    studentId: student._id,
                    type: CenterEnrollmentType.PRIVATE,
                    privateTeachers: resolvedPrivate,
                    startDate: new Date(),
                    isActive: true,
                });
            }
        }

        return { card, student };
    }

    static async unlinkCard(centerId: string, cardNumber: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const card = await CardModel.findOne({ cardNumber, centerId: centerObjId });
        if (!card) throw NotFoundException({ message: 'الكارت غير موجود' });

        if (card.centerStudentId) {
            await CenterStudentModel.updateOne(
                { _id: card.centerStudentId, centerId: centerObjId, barcode: cardNumber },
                { $set: { barcode: null } }
            );
        }

        card.centerStudentId = null;
        card.status = 'NEW';
        card.linkedAt = null;
        card.linkedBy = null;
        await card.save();

        return card;
    }

    static async disableCard(centerId: string, cardNumber: string, reason: string, disabledBy: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const card = await CardModel.findOne({ cardNumber, centerId: centerObjId });
        if (!card) throw NotFoundException({ message: 'الكارت غير موجود' });

        card.status = 'DISABLED';
        card.disabledAt = new Date();
        card.disabledReason = reason || 'MANUAL';
        card.disabledBy = new Types.ObjectId(disabledBy);
        await card.save();

        return card;
    }

    static async getCardTemplate(centerId: string) {
        const center = await CenterModel.findById(centerId).select('cardTemplate name logoUrl').lean();
        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });

        return {
            centerName: center.name,
            logoUrl: center.logoUrl,
            template: (center as any).cardTemplate || {
                frontDesignUrl: null,
                backDesignUrl: null,
                themePreset: 'modern_dark',
                showCenterName: true,
                showStudentPhoto: true,
                showBarcode: true,
                showQrCode: true,
                primaryColor: '#6366f1',
            },
        };
    }

    static async updateCardTemplate(centerId: string, templateData: any) {
        const center = await CenterModel.findById(centerId);
        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });

        (center as any).cardTemplate = {
            ...((center as any).cardTemplate || {}),
            ...templateData,
        };
        await center.save();

        return (center as any).cardTemplate;
    }

    static async getBatches(centerId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const batches = await CardModel.aggregate([
            { $match: { centerId: centerObjId, batchId: { $ne: null } } },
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

    static async getBatchPrintCards(centerId: string, batchId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const [center, cards] = await Promise.all([
            CenterModel.findById(centerId).lean(),
            CardModel.find({ centerId: centerObjId, batchId })
                .populate('centerStudentId', 'studentName studentCode gradeLevel')
                .lean(),
        ]);

        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });

        return {
            center: {
                _id: center._id,
                name: center.name,
                logoUrl: center.logoUrl,
                template: (center as any).cardTemplate,
            },
            batchId,
            cards,
        };
    }

}

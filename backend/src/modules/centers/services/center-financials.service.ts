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

export class CenterFinancialsService {
    // ══════════════════════════════════════════════════════════════════════════
    // 8. Financials & Reports
    // ══════════════════════════════════════════════════════════════════════════

    static async recordPayment(centerId: string, ownerId: string, recordedBy: string, data: any) {
        const center = await CenterModel.findById(centerId).lean();
        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });

        const student = (await CenterStudentModel.findOne({ _id: data.studentId, centerId }).lean())
            || (await StudentModel.findById(data.studentId).lean());

        const transactionData: any = {
            teacherId: new Types.ObjectId(ownerId),
            createdBy: new Types.ObjectId(recordedBy),
            centerId: new Types.ObjectId(centerId),
            centerTeacherId: data.centerTeacherId ? new Types.ObjectId(data.centerTeacherId) : null,
            type: TransactionType.INCOME,
            category: data.category, // CENTER_PACKAGE, CENTER_PRIVATE, or CENTER_COMBINED
            originalAmount: data.originalAmount,
            discountAmount: data.discountAmount || 0,
            paidAmount: data.paidAmount,
            remainingAmount: data.remainingAmount || 0,
            description: data.description || '',
            date: resolveTransactionDate(data.date),
        };

        if (student) {
            transactionData.studentId = student._id;
            transactionData.studentName = student.studentName;
            transactionData.gradeLevel = student.gradeLevel;
        }

        const transaction = await TransactionModel.create(transactionData);
        await cache.del(`center:affairs:v1:${centerId}`);
        return transaction;
    }

    static async updateTransaction(centerId: string, transactionId: string, data: any) {
        const centerObjId = new Types.ObjectId(centerId);
        const existing = await TransactionModel.findOne({ _id: transactionId, centerId: centerObjId });
        if (!existing) throw NotFoundException({ message: 'المعاملة المالية غير موجودة بالسنتر' });

        if (data.category !== undefined) existing.category = data.category;
        if (data.centerTeacherId !== undefined) {
            existing.centerTeacherId = data.centerTeacherId ? new Types.ObjectId(data.centerTeacherId) : null;
        }
        if (data.originalAmount !== undefined) existing.originalAmount = Number(data.originalAmount);
        if (data.discountAmount !== undefined) existing.discountAmount = Number(data.discountAmount);
        if (data.paidAmount !== undefined) existing.paidAmount = Number(data.paidAmount);

        if (data.remainingAmount !== undefined) {
            existing.remainingAmount = Number(data.remainingAmount);
        } else if (data.originalAmount !== undefined || data.discountAmount !== undefined || data.paidAmount !== undefined) {
            const net = Math.max(0, (existing.originalAmount || 0) - (existing.discountAmount || 0));
            existing.remainingAmount = Math.max(0, net - (existing.paidAmount || 0));
        }

        if (data.description !== undefined) existing.description = data.description || '';
        if (data.date) {
            const rawDate = String(data.date);
            if (rawDate.includes('T')) {
                existing.date = new Date(rawDate);
            } else {
                const [y, m, d] = rawDate.split('-').map(Number);
                const prevInstant = existing.date || (existing as any).createdAt || new Date();
                const prevCairo = getEgyptParts(prevInstant);
                const prevDateStr = `${prevCairo.year}-${String(prevCairo.month).padStart(2, '0')}-${String(prevCairo.day).padStart(2, '0')}`;
                if (prevDateStr !== rawDate && y && m && d) {
                    const hasNonMidnightTime = prevCairo.hour !== 0 || prevCairo.minute !== 0 || prevCairo.second !== 0;
                    const timeSource = hasNonMidnightTime ? prevCairo : getEgyptParts(new Date());
                    existing.date = cairoWallTimeToUtc(y, m, d, timeSource.hour, timeSource.minute, timeSource.second, 0);
                }
            }
        }

        await existing.save();

        return await TransactionModel.findById(existing._id)
            .populate('centerTeacherId', 'name subject')
            .populate('createdBy', 'name role')
            .lean();
    }

    static async deleteTransaction(centerId: string, transactionId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const deleted = await TransactionModel.findOneAndDelete({
            _id: transactionId,
            centerId: centerObjId,
        }).lean();

        if (!deleted) throw NotFoundException({ message: 'المعاملة المالية غير موجودة بالسنتر' });
        return deleted;
    }

    static async batchDeleteTransactions(centerId: string, transactionIds: string[]) {
        const centerObjId = new Types.ObjectId(centerId);
        const validIds = (transactionIds || [])
            .filter((id) => Types.ObjectId.isValid(id))
            .map((id) => new Types.ObjectId(id));

        if (validIds.length === 0) {
            throw BadRequestException({ message: 'لم يتم تحديد معاملات صالحة للحذف' });
        }

        const result = await TransactionModel.deleteMany({
            _id: { $in: validIds },
            centerId: centerObjId,
        });

        return {
            deletedCount: result.deletedCount || 0,
        };
    }

    /**
     * Resolves whether financial queries should be scoped to a single user (assistant's own treasury)
     * or the entire center (owner or supervisor with canViewAllFinancials = true).
     */
    static async resolveFinancialScopeUserId(user: any, requestedCreatedBy?: string): Promise<string | undefined> {
        if (user.role === UserRole.centerOwner || user.role === UserRole.superAdmin) {
            return requestedCreatedBy && Types.ObjectId.isValid(requestedCreatedBy)
                ? requestedCreatedBy
                : undefined;
        }
        if (user.role === UserRole.centerSupervisor) {
            const sup = await UserModel.findById(user.userId).select('supervisorPermissions').lean();
            const perms = sup?.supervisorPermissions;
            if (perms?.canViewAllFinancials === true) {
                return requestedCreatedBy && Types.ObjectId.isValid(requestedCreatedBy)
                    ? requestedCreatedBy
                    : undefined;
            }
            // Default: assistant only sees their own treasury
            return String(user.userId);
        }
        return String(user.userId);
    }

    static async recordCenterExpense(centerId: string, ownerId: string, recordedBy: string, data: any) {
        const center = await CenterModel.findById(centerId).lean();
        if (!center) throw NotFoundException({ message: 'السنتر غير موجود' });

        const amount = Number(data.amount || data.paidAmount || 0);
        if (!amount || amount <= 0) {
            throw BadRequestException({ message: 'قيمة المصروف يجب أن تكون أكبر من صفر' });
        }

        const transaction = await TransactionModel.create({
            teacherId: new Types.ObjectId(ownerId),
            createdBy: new Types.ObjectId(recordedBy),
            centerId: new Types.ObjectId(centerId),
            type: TransactionType.EXPENSE,
            category: data.category || TransactionCategory.OTHER_EXPENSE,
            originalAmount: amount,
            discountAmount: 0,
            paidAmount: amount,
            remainingAmount: 0,
            description: data.description || 'مصروف سنتر',
            date: resolveTransactionDate(data.date),
        });

        return await TransactionModel.findById(transaction._id)
            .populate('createdBy', 'name role')
            .lean();
    }

    static async getAssistantTreasuries(centerId: string, ownerId: string, currentUser: any) {
        const centerObjId = new Types.ObjectId(centerId);
        const todayStr = todayEgypt();
        const { dayStart: todayStart, dayEnd: todayEnd } = cairoDateStrBounds(todayStr);

        // Always resolve the true Center owner from CenterModel so supervisors calling this endpoint
        // are NEVER misidentified as the centerOwner (which would skip settlement deductions).
        const centerDoc = await CenterModel.findById(centerObjId).select('ownerId').lean();
        const realOwnerId = centerDoc?.ownerId ? String(centerDoc.ownerId) : ownerId;

        // Fetch all supervisors for this owner/center + the true owner user
        const [supervisors, ownerDoc, txAgg, todayTxAgg, settlementAgg, recentSettlements] = await Promise.all([
            UserModel.find({
                role: UserRole.centerSupervisor,
                teacherId: new Types.ObjectId(realOwnerId),
                $or: [{ centerId: centerObjId }, { isActive: true }],
            })
                .select('name phone role supervisorType supervisorPermissions centerId isActive')
                .lean(),
            UserModel.findById(realOwnerId).select('name phone role').lean(),
            TransactionModel.aggregate([
                { $match: { centerId: centerObjId } },
                {
                    $group: {
                        _id: { createdBy: '$createdBy', type: '$type' },
                        totalPaid: { $sum: '$paidAmount' },
                        count: { $sum: 1 },
                    },
                },
            ]),
            TransactionModel.aggregate([
                {
                    $match: {
                        centerId: centerObjId,
                        date: { $gte: todayStart, $lte: todayEnd },
                    },
                },
                {
                    $group: {
                        _id: { createdBy: '$createdBy', type: '$type' },
                        totalPaid: { $sum: '$paidAmount' },
                        count: { $sum: 1 },
                    },
                },
            ]),
            CenterTreasurySettlementModel.aggregate([
                { $match: { centerId: centerObjId } },
                {
                    $group: {
                        _id: '$assistantId',
                        totalDelivered: { $sum: '$deliveredAmount' },
                        settlementCount: { $sum: 1 },
                        lastSettledAt: { $max: '$settledAt' },
                    },
                },
            ]),
            CenterTreasurySettlementModel.find({ centerId: centerObjId })
                .populate('assistantId', 'name phone supervisorType')
                .populate('receivedBy', 'name')
                .sort({ settledAt: -1 })
                .limit(60)
                .lean(),
        ]);

        const incomeMap = new Map<string, { amount: number; count: number }>();
        const expenseMap = new Map<string, { amount: number; count: number }>();
        for (const row of txAgg) {
            const uid = String(row._id?.createdBy || '');
            if (!uid) continue;
            if (row._id?.type === TransactionType.EXPENSE) {
                expenseMap.set(uid, { amount: row.totalPaid || 0, count: row.count || 0 });
            } else {
                incomeMap.set(uid, { amount: row.totalPaid || 0, count: row.count || 0 });
            }
        }

        const todayIncomeMap = new Map<string, number>();
        const todayExpenseMap = new Map<string, number>();
        for (const row of todayTxAgg) {
            const uid = String(row._id?.createdBy || '');
            if (!uid) continue;
            if (row._id?.type === TransactionType.EXPENSE) {
                todayExpenseMap.set(uid, row.totalPaid || 0);
            } else {
                todayIncomeMap.set(uid, row.totalPaid || 0);
            }
        }

        const settlementMap = new Map<
            string,
            { totalDelivered: number; settlementCount: number; lastSettledAt: Date | null }
        >();
        for (const s of settlementAgg) {
            settlementMap.set(String(s._id), {
                totalDelivered: s.totalDelivered || 0,
                settlementCount: s.settlementCount || 0,
                lastSettledAt: s.lastSettledAt || null,
            });
        }

        const allCollectors: any[] = [];
        if (ownerDoc) {
            allCollectors.push({
                ...ownerDoc,
                supervisorType: 'OWNER',
                isOwner: true,
            });
        }
        for (const sup of supervisors) {
            allCollectors.push({
                ...sup,
                isOwner: false,
            });
        }

        const treasuries = allCollectors.map((u) => {
            const uid = String(u._id);
            const inc = incomeMap.get(uid) || { amount: 0, count: 0 };
            const exp = expenseMap.get(uid) || { amount: 0, count: 0 };
            const stl = settlementMap.get(uid) || {
                totalDelivered: 0,
                settlementCount: 0,
                lastSettledAt: null,
            };
            const netCollected = inc.amount - exp.amount;
            const currentBalance = u.isOwner ? netCollected : netCollected - stl.totalDelivered;

            return {
                userId: uid,
                name: u.name,
                phone: u.phone,
                role: u.role,
                supervisorType: u.supervisorType || 'CUSTOM',
                isOwner: Boolean(u.isOwner),
                isActive: u.isActive !== false,
                totalIncome: inc.amount,
                totalExpenses: exp.amount,
                netCollected,
                totalSettled: stl.totalDelivered,
                currentBalance,
                todayIncome: todayIncomeMap.get(uid) || 0,
                todayExpenses: todayExpenseMap.get(uid) || 0,
                transactionCount: inc.count + exp.count,
                settlementCount: stl.settlementCount,
                lastSettledAt: stl.lastSettledAt,
            };
        });

        const scopedUid = await CenterService.resolveFinancialScopeUserId(currentUser);
        const isScopedToOwnOnly = Boolean(scopedUid);

        const myTreasury =
            treasuries.find((t) => t.userId === String(currentUser.userId)) || {
                userId: String(currentUser.userId),
                name: currentUser.name || 'المشرف',
                phone: '',
                role: currentUser.role,
                supervisorType: 'CUSTOM',
                isOwner: currentUser.role === UserRole.centerOwner,
                isActive: true,
                totalIncome: 0,
                totalExpenses: 0,
                netCollected: 0,
                totalSettled: 0,
                currentBalance: 0,
                todayIncome: 0,
                todayExpenses: 0,
                transactionCount: 0,
                settlementCount: 0,
                lastSettledAt: null,
            };

        return {
            isScopedToOwnOnly,
            myTreasury,
            treasuries: isScopedToOwnOnly
                ? treasuries.filter((t) => t.userId === String(currentUser.userId))
                : treasuries,
            settlements: isScopedToOwnOnly
                ? recentSettlements.filter(
                      (s: any) => String(s.assistantId?._id || s.assistantId) === String(currentUser.userId)
                  )
                : recentSettlements,
        };
    }

    static async settleAssistantTreasury(
        centerId: string,
        ownerId: string,
        receivedBy: string,
        data: {
            assistantId: string;
            deliveredAmount: number;
            paymentMethod?: 'CASH' | 'INSTAPAY' | 'VODAFONE_CASH' | 'BANK_TRANSFER' | 'MIXED';
            notes?: string;
        }
    ) {
        if (!data.assistantId || !Types.ObjectId.isValid(data.assistantId)) {
            throw BadRequestException({ message: 'يرجى تحديد المساعد المراد تصفية خزنته' });
        }
        const delivered = Number(data.deliveredAmount);
        if (isNaN(delivered) || delivered <= 0) {
            throw BadRequestException({ message: 'المبلغ المستلم يجب أن يكون أكبر من صفر' });
        }

        const state = await CenterService.getAssistantTreasuries(centerId, ownerId, {
            userId: receivedBy,
            role: UserRole.centerOwner,
        });
        const assistantTreasury = state.treasuries.find((t) => t.userId === String(data.assistantId));
        const expectedAmount = assistantTreasury ? assistantTreasury.currentBalance : delivered;
        const differenceAmount = expectedAmount - delivered;

        const settlement = await CenterTreasurySettlementModel.create({
            centerId: new Types.ObjectId(centerId),
            assistantId: new Types.ObjectId(data.assistantId),
            receivedBy: new Types.ObjectId(receivedBy),
            expectedAmount,
            deliveredAmount: delivered,
            differenceAmount,
            paymentMethod: data.paymentMethod || 'CASH',
            notes: data.notes?.trim() || '',
            settledAt: new Date(),
        });

        return await CenterTreasurySettlementModel.findById(settlement._id)
            .populate('assistantId', 'name phone supervisorType')
            .populate('receivedBy', 'name')
            .lean();
    }

    static async getFinancialSummary(centerId: string, startDate?: string, endDate?: string, createdById?: string) {
        const filter: any = {
            centerId: new Types.ObjectId(centerId),
        };
        if (createdById && Types.ObjectId.isValid(createdById)) {
            filter.createdBy = new Types.ObjectId(createdById);
        }

        if (startDate && endDate) {
            const { start, end } = cairoDateRangeBounds(startDate, endDate);
            filter.date = { $gte: start, $lte: end };
        }

        const stats = await TransactionModel.aggregate([
            { $match: filter },
            {
                $group: {
                    _id: '$category',
                    totalPaid: { $sum: '$paidAmount' },
                    totalRemaining: { $sum: '$remainingAmount' },
                    totalOriginal: { $sum: '$originalAmount' },
                    count: { $sum: 1 },
                },
            },
        ]);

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

        return {
            packageRevenue,
            privateRevenue,
            combinedRevenue,
            totalRevenue,
            totalDebt,
            breakdown: stats,
        };
    }

    static async getTeacherFinancialReport(centerId: string, teacherId: string, startDate?: string, endDate?: string) {
        const filter: any = {
            centerId: new Types.ObjectId(centerId),
            centerTeacherId: new Types.ObjectId(teacherId),
        };

        if (startDate && endDate) {
            const { start, end } = cairoDateRangeBounds(startDate, endDate);
            filter.date = { $gte: start, $lte: end };
        }

        const transactions = await TransactionModel.find(filter)
            .populate('studentId', 'studentName studentCode')
            .sort({ date: -1 })
            .lean();

        const totalPaid = transactions.reduce((acc, t) => acc + (t.paidAmount || 0), 0);
        const totalRemaining = transactions.reduce((acc, t) => acc + (t.remainingAmount || 0), 0);

        return {
            teacherId,
            transactions,
            totalPaid,
            totalRemaining,
            transactionCount: transactions.length,
        };
    }

    static async getStudentFinancialReport(centerId: string, studentId: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const filter: any = {
            centerId: centerObjId,
            studentId: new Types.ObjectId(studentId),
        };

        const [transactions, enrollment] = await Promise.all([
            TransactionModel.find(filter)
                .populate('centerTeacherId', 'name subject')
                .populate('createdBy', 'name')
                .sort({ date: -1 })
                .lean(),
            CenterEnrollmentModel.findOne({ centerId: centerObjId, studentId: new Types.ObjectId(studentId), isActive: true })
                .populate('packageId', 'name monthlyPrice')
                .populate('privateTeachers.groupId', 'name privateMonthlyPrice')
                .lean(),
        ]);

        const debtSummary = CenterService.computeStudentDebtSummary(enrollment, transactions);

        return {
            studentId,
            transactions,
            expectedAmount: debtSummary.expectedAmount,
            totalPaid: debtSummary.totalPaid,
            totalRemaining: debtSummary.totalRemainingDebt,
            totalRemainingDebt: debtSummary.totalRemainingDebt,
            totalOriginal: debtSummary.totalOriginal,
            hasDebt: debtSummary.hasDebt,
            transactionCount: transactions.length,
        };
    }

    static async getDailyTally(centerId: string, dateStr?: string, createdById?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const resolvedDateStr = dateStr || todayEgypt();
        const { dayStart: startOfDay, dayEnd: endOfDay } = cairoDateStrBounds(resolvedDateStr);

        const dateFilter: any = {
            centerId: centerObjId,
            date: { $gte: startOfDay, $lte: endOfDay },
        };
        if (createdById && Types.ObjectId.isValid(createdById)) {
            dateFilter.createdBy = new Types.ObjectId(createdById);
        }

        const [stats, transactions] = await Promise.all([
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
                .populate('createdBy', 'name role')
                .sort({ date: -1, createdAt: -1 })
                .lean(),
        ]);

        const studentIds = transactions.map((t: any) => t.studentId).filter(Boolean);
        const centerStudents = await CenterStudentModel.find({ _id: { $in: studentIds } } as any)
            .select('studentName studentCode gradeLevel studentPhone parentPhone')
            .lean();
        const studentMap = new Map(centerStudents.map((s) => [s._id.toString(), s]));

        const enrichedTransactions = transactions.map((t: any) => {
            const st = t.studentId ? studentMap.get(t.studentId.toString()) : null;
            return {
                ...t,
                studentCode: st?.studentCode || '',
                studentPhone: st?.studentPhone || '',
                parentPhone: st?.parentPhone || '',
                studentName: t.studentName || st?.studentName || 'طالب',
                gradeLevel: t.gradeLevel || st?.gradeLevel || '',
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

        return {
            date: resolvedDateStr,
            totalPaid: totalRevenue,
            packageRevenue,
            privateRevenue,
            combinedRevenue,
            totalDebt,
            transactionCount: enrichedTransactions.length,
            transactions: enrichedTransactions,
        };
    }

    static async getMonthlyTally(centerId: string, year?: number, month?: number, createdById?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const current = getEgyptYearMonth();
        const y = Number(year) || current.year;
        const m = Number(month) || current.month;

        const { monthStart: startOfMonth, monthEnd: endOfMonth } = cairoMonthBounds(y, m);

        const dateFilter: any = {
            centerId: centerObjId,
            date: { $gte: startOfMonth, $lte: endOfMonth },
        };
        if (createdById && Types.ObjectId.isValid(createdById)) {
            dateFilter.createdBy = new Types.ObjectId(createdById);
        }

        const [overallStats, dailyStats, transactions] = await Promise.all([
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
            TransactionModel.aggregate([
                { $match: dateFilter },
                {
                    $group: {
                        _id: {
                            $dayOfMonth: {
                                date: '$date',
                                timezone: 'Africa/Cairo',
                            },
                        },
                        dayDate: { $first: '$date' },
                        totalPaid: { $sum: '$paidAmount' },
                        packageRevenue: {
                            $sum: { $cond: [{ $eq: ['$category', TransactionCategory.CENTER_PACKAGE] }, '$paidAmount', 0] },
                        },
                        privateRevenue: {
                            $sum: { $cond: [{ $eq: ['$category', TransactionCategory.CENTER_PRIVATE] }, '$paidAmount', 0] },
                        },
                        combinedRevenue: {
                            $sum: { $cond: [{ $eq: ['$category', TransactionCategory.CENTER_COMBINED] }, '$paidAmount', 0] },
                        },
                        totalDebt: { $sum: '$remainingAmount' },
                        count: { $sum: 1 },
                    },
                },
                { $sort: { '_id': 1 } },
            ]),
            TransactionModel.find(dateFilter)
                .populate('centerTeacherId', 'name subject')
                .populate('createdBy', 'name role')
                .sort({ date: -1, createdAt: -1 })
                .limit(300)
                .lean(),
        ]);

        const studentIds = transactions.map((t: any) => t.studentId).filter(Boolean);
        const centerStudents = await CenterStudentModel.find({ _id: { $in: studentIds } } as any)
            .select('studentName studentCode gradeLevel studentPhone parentPhone')
            .lean();
        const studentMap = new Map(centerStudents.map((s) => [s._id.toString(), s]));

        const enrichedTransactions = transactions.map((t: any) => {
            const st = t.studentId ? studentMap.get(t.studentId.toString()) : null;
            return {
                ...t,
                studentCode: st?.studentCode || '',
                studentPhone: st?.studentPhone || '',
                parentPhone: st?.parentPhone || '',
                studentName: t.studentName || st?.studentName || 'طالب',
                gradeLevel: t.gradeLevel || st?.gradeLevel || '',
            };
        });

        let packageRevenue = 0;
        let privateRevenue = 0;
        let combinedRevenue = 0;
        let totalRevenue = 0;
        let totalDebt = 0;
        let transactionCount = 0;

        for (const s of overallStats) {
            if (s._id === TransactionCategory.CENTER_PACKAGE) packageRevenue += s.totalPaid;
            if (s._id === TransactionCategory.CENTER_PRIVATE) privateRevenue += s.totalPaid;
            if (s._id === TransactionCategory.CENTER_COMBINED) combinedRevenue += s.totalPaid;
            totalRevenue += s.totalPaid;
            totalDebt += s.totalRemaining;
            transactionCount += s.count;
        }

        const dailyBreakdown = dailyStats.map((d) => ({
            day: d._id,
            date: d.dayDate,
            totalPaid: d.totalPaid,
            packageRevenue: d.packageRevenue,
            privateRevenue: d.privateRevenue,
            combinedRevenue: d.combinedRevenue,
            totalDebt: d.totalDebt,
            count: d.count,
        }));

        return {
            year: y,
            month: m,
            totalPaid: totalRevenue,
            packageRevenue,
            privateRevenue,
            combinedRevenue,
            totalDebt,
            transactionCount,
            dailyBreakdown,
            transactions: enrichedTransactions,
        };
    }

    static async getCenterTransactions(centerId: string, query: any = {}, createdById?: string) {
        const centerObjId = new Types.ObjectId(centerId);
        const filter: any = { centerId: centerObjId };
        const effectiveCreatedBy = createdById || query.createdBy;
        if (effectiveCreatedBy && Types.ObjectId.isValid(effectiveCreatedBy)) {
            filter.createdBy = new Types.ObjectId(effectiveCreatedBy);
        }

        if (query.startDate && query.endDate) {
            const { start, end } = cairoDateRangeBounds(query.startDate, query.endDate);
            filter.date = { $gte: start, $lte: end };
        } else if (query.date) {
            const { dayStart: start, dayEnd: end } = cairoDateStrBounds(query.date);
            filter.date = { $gte: start, $lte: end };
        }

        if (query.category) {
            filter.category = query.category;
        }
        if (query.centerTeacherId) {
            filter.centerTeacherId = new Types.ObjectId(query.centerTeacherId);
        }
        if (query.search) {
            filter.$or = [
                { studentName: { $regex: query.search.trim(), $options: 'i' } },
                { description: { $regex: query.search.trim(), $options: 'i' } },
            ];
        }

        const page = Math.max(1, Number(query.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
        const skip = (page - 1) * limit;

        const [total, transactions] = await Promise.all([
            TransactionModel.countDocuments(filter),
            TransactionModel.find(filter)
                .populate('centerTeacherId', 'name subject')
                .populate('createdBy', 'name role')
                .sort({ date: -1, createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
        ]);

        const studentIds = transactions.map((t: any) => t.studentId).filter(Boolean);
        const centerStudents = await CenterStudentModel.find({ _id: { $in: studentIds } } as any)
            .select('studentName studentCode gradeLevel studentPhone parentPhone')
            .lean();
        const studentMap = new Map(centerStudents.map((s) => [s._id.toString(), s]));

        const enrichedTransactions = transactions.map((t: any) => {
            const st = t.studentId ? studentMap.get(t.studentId.toString()) : null;
            return {
                ...t,
                studentCode: st?.studentCode || '',
                studentPhone: st?.studentPhone || '',
                parentPhone: st?.parentPhone || '',
                studentName: t.studentName || st?.studentName || 'طالب',
                gradeLevel: t.gradeLevel || st?.gradeLevel || '',
            };
        });

        return {
            transactions: enrichedTransactions,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        };
    }

}

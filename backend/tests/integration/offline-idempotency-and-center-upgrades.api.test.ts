import { describe, it, expect, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { getTestApp } from '../helpers/app.helper.js';
import { makeSuperAdminToken, bearerHeader } from '../helpers/auth.helper.js';
import { seedSuperAdmin } from '../helpers/db.helper.js';
import { TransactionModel } from '../../src/database/models/transaction.model.js';
import { CenterAttendanceModel } from '../../src/database/models/center-attendance.model.js';
import { CenterCheckInModel } from '../../src/database/models/center-checkin.model.js';
import { UserModel } from '../../src/database/models/user.model.js';
import {
    UserRole,
    CenterSupervisorType,
    GradeLevel,
    CenterGroupType,
    CenterEnrollmentType,
    AttendanceStatus,
    TransactionCategory,
} from '../../src/common/enums/enum.service.js';

let app: ReturnType<typeof getTestApp>;
beforeEach(() => {
    app = getTestApp();
});

const JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';

function makeToken(payload: Record<string, any>): string {
    return jwt.sign({ isActive: true, ...payload }, JWT_SECRET, { expiresIn: '1h' });
}

async function setupCenterFixture(phoneSuffix: string) {
    await seedSuperAdmin();

    const onboardRes = await app
        .post('/centers/onboard')
        .set('Authorization', bearerHeader(makeSuperAdminToken()))
        .send({
            centerName: `سنتر الاختبار ${phoneSuffix}`,
            ownerName: `مدير ${phoneSuffix}`,
            phone: `0109900${phoneSuffix}`,
            password: 'password123',
        });
    expect(onboardRes.status).toBe(201);

    const centerId = onboardRes.body.data.center._id;
    const ownerId = onboardRes.body.data.owner.id || onboardRes.body.data.owner._id;
    const ownerToken = makeToken({ userId: ownerId, role: UserRole.centerOwner, centerId });

    // Create teacher
    const teacherRes = await app
        .post('/centers/teachers')
        .set('Authorization', bearerHeader(ownerToken))
        .send({
            name: 'أ/ محمد فيزياء',
            subject: 'فيزياء',
        });
    expect(teacherRes.status).toBe(201);
    const teacherId = teacherRes.body.data._id;

    // Create group scheduled every day so today always matches
    const allDays = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
    const grpRes = await app
        .post('/centers/groups')
        .set('Authorization', bearerHeader(ownerToken))
        .send({
            name: 'مجموعة الفيزياء',
            centerTeacherId: teacherId,
            gradeLevel: GradeLevel.PREP_1,
            groupType: CenterGroupType.PACKAGE,
            schedule: allDays.map((day) => ({ day, time: '14:00' })),
        });
    expect(grpRes.status).toBe(201);
    const groupId = grpRes.body.data._id;

    // Create package linked to group
    const pkgRes = await app
        .post('/centers/packages')
        .set('Authorization', bearerHeader(ownerToken))
        .send({
            name: 'باقة الصف الأول',
            gradeLevel: GradeLevel.PREP_1,
            monthlyPrice: 500,
            teachers: [{ teacherId, subject: 'فيزياء', groupId }],
        });
    expect(pkgRes.status).toBe(201);
    const packageId = pkgRes.body.data._id;

    // Create student & enroll in package
    const stuRes = await app
        .post('/centers/students')
        .set('Authorization', bearerHeader(ownerToken))
        .send({
            studentName: 'طالب اختبار 1',
            parentName: 'ولي أمر 1',
            studentPhone: `0129900${phoneSuffix}`,
            parentPhone: `0159900${phoneSuffix}`,
            gradeLevel: GradeLevel.PREP_1,
        });
    expect(stuRes.status).toBe(201);
    const student = stuRes.body.data;

    const enrRes = await app
        .post('/centers/enrollments')
        .set('Authorization', bearerHeader(ownerToken))
        .send({
            studentId: student._id,
            type: CenterEnrollmentType.PACKAGE,
            packageId,
            packageGroups: [groupId],
        });
    expect(enrRes.status).toBe(201);

    return { centerId, ownerId, ownerToken, teacherId, packageId, groupId, student };
}

describe('Integration: Global X-Idempotency-Key Middleware (Offline & Lie-Fi Safety)', () => {
    it('prevents duplicate payments when the same X-Idempotency-Key is sent twice sequentially', async () => {
        const { centerId, ownerToken, student } = await setupCenterFixture('1001');
        const idemKey = 'idem-payment-unique-key-1001';

        const firstRes = await app
            .post('/centers/financials/payment')
            .set('Authorization', bearerHeader(ownerToken))
            .set('X-Idempotency-Key', idemKey)
            .send({
                studentId: student._id,
                category: TransactionCategory.CENTER_PACKAGE,
                originalAmount: 200,
                paidAmount: 200,
                notes: 'دفعة أولى',
            });
        expect([200, 201]).toContain(firstRes.status);

        // Retry with same idempotency key (simulates Lie-Fi timeout retry)
        const secondRes = await app
            .post('/centers/financials/payment')
            .set('Authorization', bearerHeader(ownerToken))
            .set('X-Idempotency-Key', idemKey)
            .send({
                studentId: student._id,
                category: TransactionCategory.CENTER_PACKAGE,
                originalAmount: 200,
                paidAmount: 200,
                notes: 'دفعة أولى',
            });
        expect(secondRes.status).toBe(firstRes.status);
        expect(secondRes.headers['x-idempotency-replayed']).toBe('true');

        // Verify ONLY 1 transaction was created in MongoDB
        const txCount = await TransactionModel.countDocuments({ centerId, studentId: student._id });
        expect(txCount).toBe(1);

        // Sending a NEW key creates a second distinct payment
        const thirdRes = await app
            .post('/centers/financials/payment')
            .set('Authorization', bearerHeader(ownerToken))
            .set('X-Idempotency-Key', 'idem-payment-unique-key-1002')
            .send({
                studentId: student._id,
                category: TransactionCategory.CENTER_PACKAGE,
                originalAmount: 100,
                paidAmount: 100,
                notes: 'دفعة ثانية',
            });
        expect([200, 201]).toContain(thirdRes.status);

        const txCountAfter = await TransactionModel.countDocuments({ centerId, studentId: student._id });
        expect(txCountAfter).toBe(2);
    });

    it('deduplicates concurrent simultaneous retries with the same X-Idempotency-Key', async () => {
        const { centerId, ownerToken, student } = await setupCenterFixture('1002');
        const idemKey = 'idem-concurrent-key-1002';

        const payPayload = {
            studentId: student._id,
            category: TransactionCategory.CENTER_PACKAGE,
            originalAmount: 150,
            paidAmount: 150,
        };
        const [r1, r2, r3] = await Promise.all([
            app
                .post('/centers/financials/payment')
                .set('Authorization', bearerHeader(ownerToken))
                .set('X-Idempotency-Key', idemKey)
                .send(payPayload),
            app
                .post('/centers/financials/payment')
                .set('Authorization', bearerHeader(ownerToken))
                .set('X-Idempotency-Key', idemKey)
                .send(payPayload),
            app
                .post('/centers/financials/payment')
                .set('Authorization', bearerHeader(ownerToken))
                .set('X-Idempotency-Key', idemKey)
                .send(payPayload),
        ]);

        // All 3 responses succeed (1 original + 2 replayed) or 409 in-progress, never 500
        for (const r of [r1, r2, r3]) {
            expect([200, 201, 409]).toContain(r.status);
        }

        // Critically: EXACTLY ONE payment in MongoDB
        const txCount = await TransactionModel.countDocuments({ centerId, studentId: student._id });
        expect(txCount).toBe(1);
    });
});

describe('Integration: Center Offline Attendance Batch-Sync & Client scannedAt Preservation', () => {
    it('syncs mixed GATE_CHECKIN and SESSION_SCAN records in one batch and preserves true client scannedAt', async () => {
        const { centerId, ownerToken, groupId, student } = await setupCenterFixture('2001');
        const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);

        const batchRes = await app
            .post('/centers/attendance/batch-sync')
            .set('Authorization', bearerHeader(ownerToken))
            .send({
                records: [
                    {
                        clientMutationId: 'mut-gate-1',
                        kind: 'GATE_CHECKIN',
                        studentIdOrCode: student.studentCode,
                        groupIds: [groupId],
                        source: 'QR_SCAN',
                        scannedAt: threeHoursAgo.toISOString(),
                    },
                    {
                        clientMutationId: 'mut-sess-1',
                        kind: 'SESSION_SCAN',
                        sessionId: groupId,
                        studentIdOrCode: student.studentCode,
                        status: AttendanceStatus.PRESENT,
                        source: 'QR_SCAN',
                        scannedAt: twoHoursAgo.toISOString(),
                    },
                    {
                        clientMutationId: 'mut-bad-1',
                        kind: 'GATE_CHECKIN',
                        studentIdOrCode: 'NON-EXISTENT-CODE-9999',
                        scannedAt: twoHoursAgo.toISOString(),
                    },
                ],
            });

        expect(batchRes.status).toBe(200);
        expect(batchRes.body.data.synced).toBe(2);
        expect(batchRes.body.data.failed).toBe(1);

        // Verify check-in preserved the earlier gate scannedAt (~3h ago)
        const checkInDoc = await CenterCheckInModel.findOne({ centerId, studentId: student._id }).lean();
        expect(checkInDoc).toBeTruthy();
        expect(Math.abs(new Date(checkInDoc!.checkInTime).getTime() - threeHoursAgo.getTime())).toBeLessThan(5000);

        // Verify class attendance preserved the session scannedAt (~2h ago)
        const attDoc = await CenterAttendanceModel.findOne({ centerId, groupId, studentId: student._id }).lean();
        expect(attDoc).toBeTruthy();
        expect(attDoc!.status).toBe(AttendanceStatus.PRESENT);
        expect(Math.abs(new Date(attDoc!.scannedAt).getTime() - twoHoursAgo.getTime())).toBeLessThan(5000);
    });
});

describe('Integration: Assistant Treasury Isolation, Supervisor Lifecycle & Student Affairs', () => {
    it('isolates financial supervisor to own treasury & daily tally, and allows owner to settle', async () => {
        const { centerId, ownerToken, student } = await setupCenterFixture('3001');

        // Create financial supervisor (default: canViewFinancials=true, canViewAllFinancials=false)
        const supRes = await app
            .post('/centers/supervisors')
            .set('Authorization', bearerHeader(ownerToken))
            .send({
                name: 'مساعد مالي 1',
                phone: '01077773001',
                password: 'password123',
                supervisorType: CenterSupervisorType.FINANCIAL,
            });
        expect(supRes.status).toBe(201);
        const supId = supRes.body.data._id;
        const supToken = makeToken({ userId: supId, role: UserRole.centerSupervisor, centerId });

        // Supervisor records a 250 EGP payment
        const payRes = await app
            .post('/centers/financials/payment')
            .set('Authorization', bearerHeader(supToken))
            .send({
                studentId: student._id,
                category: TransactionCategory.CENTER_PACKAGE,
                originalAmount: 250,
                paidAmount: 250,
            });
        expect([200, 201]).toContain(payRes.status);

        // Supervisor is BLOCKED (403) from full center summary & monthly tally
        const sumRes = await app
            .get('/centers/financials/summary')
            .set('Authorization', bearerHeader(supToken));
        expect(sumRes.status).toBe(403);

        const monthlyRes = await app
            .get('/centers/financials/monthly-tally')
            .set('Authorization', bearerHeader(supToken));
        expect(monthlyRes.status).toBe(403);

        // Supervisor CAN view own treasury and sees 250 EGP balance
        const supTreasuryRes = await app
            .get('/centers/financials/treasuries')
            .set('Authorization', bearerHeader(supToken));
        expect(supTreasuryRes.status).toBe(200);
        const supTreasuries = supTreasuryRes.body.data.treasuries || [];
        expect(supTreasuries.length).toBe(1);
        expect(String(supTreasuries[0].userId)).toBe(String(supId));
        expect(supTreasuries[0].currentBalance).toBe(250);

        // Owner settles the 250 EGP treasury
        const settleRes = await app
            .post('/centers/financials/treasuries/settle')
            .set('Authorization', bearerHeader(ownerToken))
            .send({ assistantId: supId, deliveredAmount: 250, notes: 'توريد نهاية اليوم' });
        expect([200, 201]).toContain(settleRes.status);

        // Verify balance is now 0
        const afterSettleRes = await app
            .get('/centers/financials/treasuries')
            .set('Authorization', bearerHeader(supToken));
        expect(afterSettleRes.status).toBe(200);
        expect(afterSettleRes.body.data.treasuries[0].currentBalance).toBe(0);
    });

    it('supports full supervisor lifecycle: disable -> reactivate -> permanent delete', async () => {
        const { ownerToken } = await setupCenterFixture('3002');

        const createRes = await app
            .post('/centers/supervisors')
            .set('Authorization', bearerHeader(ownerToken))
            .send({
                name: 'مشرف مؤقت',
                phone: '01077773002',
                password: 'password123',
                supervisorType: CenterSupervisorType.ATTENDANCE,
            });
        expect(createRes.status).toBe(201);
        const supId = createRes.body.data._id;

        // 1. Soft-disable
        const disableRes = await app
            .delete(`/centers/supervisors/${supId}`)
            .set('Authorization', bearerHeader(ownerToken));
        expect(disableRes.status).toBe(200);
        let doc = await UserModel.findById(supId).lean();
        expect(doc?.isActive).toBe(false);

        // 2. Reactivate
        const reactivateRes = await app
            .put(`/centers/supervisors/${supId}`)
            .set('Authorization', bearerHeader(ownerToken))
            .send({ isActive: true });
        expect(reactivateRes.status).toBe(200);
        doc = await UserModel.findById(supId).lean();
        expect(doc?.isActive).toBe(true);

        // 3. Permanent delete
        const permDelRes = await app
            .delete(`/centers/supervisors/${supId}?permanent=true`)
            .set('Authorization', bearerHeader(ownerToken));
        expect(permDelRes.status).toBe(200);
        doc = await UserModel.findById(supId).lean();
        expect(doc).toBeNull();
    });

    it('returns Center Student Affairs (debts & missing cards) and enforces canWaiveDebt permission', async () => {
        const { centerId, ownerToken, student } = await setupCenterFixture('3003');

        const affairsRes = await app
            .get('/centers/students-affairs')
            .set('Authorization', bearerHeader(ownerToken));
        expect(affairsRes.status).toBe(200);
        const affairs = affairsRes.body.data;
        expect(affairs).toHaveProperty('counts');
        expect(
            affairs.pastCycleDebts.some((s: any) => String(s._id) === String(student._id)) ||
                affairs.lateSubscriptions.some((s: any) => String(s._id) === String(student._id))
        ).toBe(true);

        // Create supervisor with canManageAffairs=true but canWaiveDebt=false
        const supRes = await app
            .post('/centers/supervisors')
            .set('Authorization', bearerHeader(ownerToken))
            .send({
                name: 'مشرف شئون طلاب',
                phone: '01077773003',
                password: 'password123',
                supervisorType: CenterSupervisorType.FINANCIAL,
                supervisorPermissions: { canManageAffairs: true, canWaiveDebt: false },
            });
        expect(supRes.status).toBe(201);
        const supToken = makeToken({ userId: supRes.body.data._id, role: UserRole.centerSupervisor, centerId });

        // Supervisor without canWaiveDebt is forbidden (403)
        const forbWaiveRes = await app
            .post('/centers/students-affairs/waive-debt')
            .set('Authorization', bearerHeader(supToken))
            .send({ studentId: student._id, reason: 'إعفاء تجريبي' });
        expect(forbWaiveRes.status).toBe(403);
    });
});

import { describe, it, expect } from 'vitest';
import { CenterService } from '../../src/modules/centers/centers.service.js';
import { CenterAttendanceService } from '../../src/modules/centers/services/center-attendance.service.js';
import { CenterCoreService } from '../../src/modules/centers/services/center-core.service.js';
import { CenterAcademicService } from '../../src/modules/centers/services/center-academic.service.js';
import { CenterStudentsService } from '../../src/modules/centers/services/center-students.service.js';
import { CenterFinancialsService } from '../../src/modules/centers/services/center-financials.service.js';
import { CenterCardsService } from '../../src/modules/centers/services/center-cards.service.js';
import { CenterReportsService } from '../../src/modules/centers/services/center-reports.service.js';
import { CenterSupervisorType } from '../../src/common/enums/enum.service.js';

describe('Unit: Offline Timestamps (resolveClientScannedAt)', () => {
    it('preserves a valid recent client scannedAt ISO timestamp', () => {
        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
        const resolved = CenterAttendanceService.resolveClientScannedAt(twoHoursAgo.toISOString());
        expect(Math.abs(resolved.getTime() - twoHoursAgo.getTime())).toBeLessThan(1000);
    });

    it('falls back to current time when raw input is null, undefined, or invalid', () => {
        const before = Date.now();
        const r1 = CenterAttendanceService.resolveClientScannedAt(null);
        const r2 = CenterAttendanceService.resolveClientScannedAt(undefined);
        const r3 = CenterAttendanceService.resolveClientScannedAt('not-a-date');
        const after = Date.now();

        for (const r of [r1, r2, r3]) {
            expect(r.getTime()).toBeGreaterThanOrEqual(before - 50);
            expect(r.getTime()).toBeLessThanOrEqual(after + 50);
        }
    });

    it('clamps future tampered timestamps (> 5 min ahead) to now', () => {
        const oneHourFuture = new Date(Date.now() + 60 * 60 * 1000);
        const before = Date.now();
        const resolved = CenterAttendanceService.resolveClientScannedAt(oneHourFuture.toISOString());
        const after = Date.now();

        expect(resolved.getTime()).toBeGreaterThanOrEqual(before - 50);
        expect(resolved.getTime()).toBeLessThanOrEqual(after + 50);
    });

    it('clamps ancient timestamps (> 30 days old) to now', () => {
        const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
        const before = Date.now();
        const resolved = CenterAttendanceService.resolveClientScannedAt(fortyDaysAgo.toISOString());
        const after = Date.now();

        expect(resolved.getTime()).toBeGreaterThanOrEqual(before - 50);
        expect(resolved.getTime()).toBeLessThanOrEqual(after + 50);
    });
});

describe('Unit: CenterService Modular Facade Integrity', () => {
    it('delegates all 7 domain sub-services without missing bindings', () => {
        // Core
        expect(CenterService.onboardCenter).toBe(CenterCoreService.onboardCenter);
        expect(CenterService.resolveCenter).toBe(CenterCoreService.resolveCenter);
        expect(CenterService.createSupervisor).toBe(CenterCoreService.createSupervisor);
        expect(CenterService.deleteSupervisor).toBe(CenterCoreService.deleteSupervisor);
        // Academic
        expect(CenterService.createTeacher).toBe(CenterAcademicService.createTeacher);
        expect(CenterService.createPackage).toBe(CenterAcademicService.createPackage);
        expect(CenterService.createGroup).toBe(CenterAcademicService.createGroup);
        // Students & Affairs
        expect(CenterService.createStudent).toBe(CenterStudentsService.createStudent);
        expect(CenterService.getCenterStudentAffairs).toBe(CenterStudentsService.getCenterStudentAffairs);
        expect(CenterService.waiveCenterStudentDebt).toBe(CenterStudentsService.waiveCenterStudentDebt);
        // Attendance & Offline Batch-Sync
        expect(CenterService.checkInStudent).toBe(CenterAttendanceService.checkInStudent);
        expect(CenterService.recordCenterSessionAttendance).toBe(CenterAttendanceService.recordCenterSessionAttendance);
        expect(CenterService.completeCenterSession).toBe(CenterAttendanceService.completeCenterSession);
        expect(CenterService.syncBatchAttendance).toBe(CenterAttendanceService.syncBatchAttendance);
        // Financials & Treasuries
        expect(CenterService.recordPayment).toBe(CenterFinancialsService.recordPayment);
        expect(CenterService.getAssistantTreasuries).toBe(CenterFinancialsService.getAssistantTreasuries);
        expect(CenterService.settleAssistantTreasury).toBe(CenterFinancialsService.settleAssistantTreasury);
        // Cards & Reports
        expect(CenterService.generateCards).toBe(CenterCardsService.generateCards);
        expect(CenterService.getReportsOverview).toBe(CenterReportsService.getReportsOverview);
    });
});

describe('Unit: Center Supervisor Default Permissions Isolation', () => {
    it('denies canViewAllFinancials and canWaiveDebt by default for all supervisor types', () => {
        const types = [
            CenterSupervisorType.ATTENDANCE,
            CenterSupervisorType.FINANCIAL,
            CenterSupervisorType.GENERAL,
        ];
        for (const t of types) {
            const perms = CenterCoreService.getDefaultPermissionsForType(t);
            expect(perms.canViewAllFinancials).toBe(false);
            expect(perms.canWaiveDebt).toBe(false);
        }
    });

    it('grants canViewFinancials to FINANCIAL and GENERAL supervisors while keeping them scoped to own treasury', () => {
        const finPerms = CenterCoreService.getDefaultPermissionsForType(CenterSupervisorType.FINANCIAL);
        expect(finPerms.canViewFinancials).toBe(true);
        expect(finPerms.canRecordPayments).toBe(true);
        expect(finPerms.canViewAllFinancials).toBe(false);

        const attPerms = CenterCoreService.getDefaultPermissionsForType(CenterSupervisorType.ATTENDANCE);
        expect(attPerms.canTakeAttendance).toBe(true);
        expect(attPerms.canViewFinancials).toBe(false);
        expect(attPerms.canViewAllFinancials).toBe(false);
    });
});

describe('Unit: Arabic Day Normalization for Scheduled Classes', () => {
    it('normalizes Arabic day variants with/without hamza and spaces consistently', () => {
        expect(CenterAttendanceService.normalizeArabicDay('الأحد')).toBe(
            CenterAttendanceService.normalizeArabicDay('الاحد')
        );
        expect(CenterAttendanceService.normalizeArabicDay('الأربعاء')).toBe(
            CenterAttendanceService.normalizeArabicDay('الاربعاء')
        );
        expect(CenterAttendanceService.normalizeArabicDay('  الإثنين  ')).toBe(
            CenterAttendanceService.normalizeArabicDay('الاثنين')
        );
    });
});

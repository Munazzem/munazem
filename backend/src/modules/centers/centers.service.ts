import { CenterCoreService } from './services/center-core.service.js';
import { CenterAcademicService } from './services/center-academic.service.js';
import { CenterStudentsService } from './services/center-students.service.js';
import { CenterAttendanceService } from './services/center-attendance.service.js';
import { CenterFinancialsService } from './services/center-financials.service.js';
import { CenterCardsService } from './services/center-cards.service.js';
import { CenterReportsService } from './services/center-reports.service.js';

/**
 * CenterService Facade
 * Delegates domain logic to 7 focused, modular sub-services under `./services/`:
 * - `center-core.service.ts`: Centers, Branches, Supervisors & Permissions
 * - `center-academic.service.ts`: Teachers, Packages & Groups
 * - `center-students.service.ts`: Students Directory, Enrollments & Student Affairs
 * - `center-attendance.service.ts`: Class Sessions, Snapshots & Quick Gate Check-In
 * - `center-financials.service.ts`: Payments, Expenses, Tallies & Assistant Treasuries
 * - `center-cards.service.ts`: Smart Cards & PVC Batches
 * - `center-reports.service.ts`: Comprehensive Reports, Broadcast Messages & Print HTML
 */
export class CenterService {
    // ── 1. Core: Centers, Branches & Supervisors ──────────────────────────────
    static resolveCenter = CenterCoreService.resolveCenter;
    static onboardCenterByAdmin = CenterCoreService.onboardCenterByAdmin;
    static createCenter = CenterCoreService.createCenter;
    static createBranch = CenterCoreService.createBranch;
    static getMyCenters = CenterCoreService.getMyCenters;
    static getCenterById = CenterCoreService.getCenterById;
    static updateCenter = CenterCoreService.updateCenter;

    static getDefaultPermissionsForType = CenterCoreService.getDefaultPermissionsForType;
    static createSupervisor = CenterCoreService.createSupervisor;
    static getSupervisors = CenterCoreService.getSupervisors;
    static updateSupervisor = CenterCoreService.updateSupervisor;
    static deleteSupervisor = CenterCoreService.deleteSupervisor;

    // ── 2. Academic: Teachers, Packages & Groups ──────────────────────────────
    static createTeacher = CenterAcademicService.createTeacher;
    static getTeachers = CenterAcademicService.getTeachers;
    static getTeacherById = CenterAcademicService.getTeacherById;
    static updateTeacher = CenterAcademicService.updateTeacher;
    static deleteTeacher = CenterAcademicService.deleteTeacher;

    static syncPackageClasses = CenterAcademicService.syncPackageClasses;
    static buildArabicSearchRegex = CenterAcademicService.buildArabicSearchRegex;
    static resolvePackageClassGroupIds = CenterAcademicService.resolvePackageClassGroupIds;
    static createPackage = CenterAcademicService.createPackage;
    static getPackages = CenterAcademicService.getPackages;
    static getPackageById = CenterAcademicService.getPackageById;
    static updatePackage = CenterAcademicService.updatePackage;
    static deletePackage = CenterAcademicService.deletePackage;

    static createGroup = CenterAcademicService.createGroup;
    static getGroups = CenterAcademicService.getGroups;
    static getGroupById = CenterAcademicService.getGroupById;
    static updateGroup = CenterAcademicService.updateGroup;
    static deleteGroup = CenterAcademicService.deleteGroup;

    // ── 3. Students, Enrollments & Student Affairs ────────────────────────────
    static createStudent = CenterStudentsService.createStudent;
    static bulkCreateStudents = CenterStudentsService.bulkCreateStudents;
    static getStudents = CenterStudentsService.getStudents;
    static getStudentById = CenterStudentsService.getStudentById;
    static calculateEnrollmentNetPrice = CenterStudentsService.calculateEnrollmentNetPrice;
    static computeStudentDebtSummary = CenterStudentsService.computeStudentDebtSummary;
    static getStudentFullProfile = CenterStudentsService.getStudentFullProfile;
    static updateStudent = CenterStudentsService.updateStudent;
    static deleteStudent = CenterStudentsService.deleteStudent;

    static enrollStudent = CenterStudentsService.enrollStudent;
    static getEnrollments = CenterStudentsService.getEnrollments;
    static getStudentEnrollment = CenterStudentsService.getStudentEnrollment;
    static updateEnrollment = CenterStudentsService.updateEnrollment;

    static getCenterStudentAffairs = CenterStudentsService.getCenterStudentAffairs;
    static waiveCenterStudentDebt = CenterStudentsService.waiveCenterStudentDebt;

    // ── 4. Attendance, Class Sessions & Quick Gate Check-In ───────────────────
    static recordAttendance = CenterAttendanceService.recordAttendance;
    static bulkRecordAttendance = CenterAttendanceService.bulkRecordAttendance;
    static getGroupAttendance = CenterAttendanceService.getGroupAttendance;
    static getStudentAttendance = CenterAttendanceService.getStudentAttendance;
    static resolveCenterStudentByCode = CenterAttendanceService.resolveCenterStudentByCode;
    static normalizeArabicDay = CenterAttendanceService.normalizeArabicDay;
    static getCairoArabicDay = CenterAttendanceService.getCairoArabicDay;
    static getEnrolledStudentsForClass = CenterAttendanceService.getEnrolledStudentsForClass;

    static getTodayCenterSessions = CenterAttendanceService.getTodayCenterSessions;
    static resolveCenterSessionDoc = CenterAttendanceService.resolveCenterSessionDoc;
    static getCenterSessionById = CenterAttendanceService.getCenterSessionById;
    static recordCenterSessionAttendance = CenterAttendanceService.recordCenterSessionAttendance;
    static completeCenterSession = CenterAttendanceService.completeCenterSession;

    static checkInStudent = CenterAttendanceService.checkInStudent;
    static updateCheckInGroups = CenterAttendanceService.updateCheckInGroups;
    static getDailyCheckIns = CenterAttendanceService.getDailyCheckIns;
    static notifyQuickCheckInAbsentees = CenterAttendanceService.notifyQuickCheckInAbsentees;
    static syncBatchAttendance = CenterAttendanceService.syncBatchAttendance;

    // ── 5. Financials, Tallies & Assistant Treasuries ─────────────────────────
    static recordPayment = CenterFinancialsService.recordPayment;
    static updateTransaction = CenterFinancialsService.updateTransaction;
    static deleteTransaction = CenterFinancialsService.deleteTransaction;
    static batchDeleteTransactions = CenterFinancialsService.batchDeleteTransactions;
    static resolveFinancialScopeUserId = CenterFinancialsService.resolveFinancialScopeUserId;
    static recordCenterExpense = CenterFinancialsService.recordCenterExpense;
    static getAssistantTreasuries = CenterFinancialsService.getAssistantTreasuries;
    static settleAssistantTreasury = CenterFinancialsService.settleAssistantTreasury;
    static getFinancialSummary = CenterFinancialsService.getFinancialSummary;
    static getTeacherFinancialReport = CenterFinancialsService.getTeacherFinancialReport;
    static getStudentFinancialReport = CenterFinancialsService.getStudentFinancialReport;
    static getDailyTally = CenterFinancialsService.getDailyTally;
    static getMonthlyTally = CenterFinancialsService.getMonthlyTally;
    static getCenterTransactions = CenterFinancialsService.getCenterTransactions;

    // ── 6. Smart Cards & PVC Batches ──────────────────────────────────────────
    static generateCards = CenterCardsService.generateCards;
    static getCardsStats = CenterCardsService.getCardsStats;
    static getCards = CenterCardsService.getCards;
    static resolveCard = CenterCardsService.resolveCard;
    static linkCard = CenterCardsService.linkCard;
    static createStudentAndLinkCard = CenterCardsService.createStudentAndLinkCard;
    static unlinkCard = CenterCardsService.unlinkCard;
    static disableCard = CenterCardsService.disableCard;
    static getCardTemplate = CenterCardsService.getCardTemplate;
    static updateCardTemplate = CenterCardsService.updateCardTemplate;
    static getBatches = CenterCardsService.getBatches;
    static getBatchPrintCards = CenterCardsService.getBatchPrintCards;

    // ── 7. Reports, Broadcast Messages & Print HTML ───────────────────────────
    static getReportsOverview = CenterReportsService.getReportsOverview;
    static getTeachersReport = CenterReportsService.getTeachersReport;
    static getGroupsReport = CenterReportsService.getGroupsReport;

    static resolveCenterMessageStudentIds = CenterReportsService.resolveCenterMessageStudentIds;
    static getCenterMessageAudience = CenterReportsService.getCenterMessageAudience;
    static createCenterMessage = CenterReportsService.createCenterMessage;
    static getCenterMessages = CenterReportsService.getCenterMessages;

    static getWeeklyAttendanceReport = CenterReportsService.getWeeklyAttendanceReport;
    static generateWeeklyAttendancePrintHtml = CenterReportsService.generateWeeklyAttendancePrintHtml;
}

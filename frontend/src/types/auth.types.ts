/**
 * Authentication Types
 */

export interface IAssistantPermissions {
    canTakeAttendance?:    boolean;
    canEditAttendance?:    boolean;
    canViewAttendance?:    boolean;
    canManageSessions?:    boolean;
    canRecordPayments?:    boolean;
    canViewFinancials?:    boolean;
    canManageStudents?:    boolean;
    canManageGroups?:      boolean;
    canCreateExams?:       boolean;
    canGradeExams?:        boolean;
    canManageNotebooks?:   boolean;
    canSendNotifications?: boolean;
    canManageInquiries?:   boolean;
}

export type AssistantType = 'ATTENDANCE' | 'FINANCIAL' | 'ACADEMIC' | 'FULL' | 'CUSTOM';

export interface User {
    id: string;
    name: string;
    role: 'superAdmin' | 'teacher' | 'assistant' | 'centerOwner' | 'centerSupervisor';
    stages?: ('PRIMARY' | 'PREPARATORY' | 'SECONDARY')[];
    teacherId?: string | null;
    teacherName?: string | null;
    centerName?: string;
    logoUrl?: string;
    assistantsAccessEnabled?: boolean;
    assistantType?: AssistantType | null;
    assistantPermissions?: IAssistantPermissions;
    planTier?: 'MINI' | 'BASIC' | 'PREMIUM' | 'CENTER' | null;
    centerId?: string | null;
    supervisorType?: 'FINANCIAL' | 'ATTENDANCE' | 'CUSTOM' | null;
    supervisorPermissions?: {
        canViewFinancials?: boolean;
        canViewOwnTreasury?: boolean;
        canViewAllFinancials?: boolean;
        canRecordPayments?: boolean;
        canManageExpenses?: boolean;
        canEditDeleteTransactions?: boolean;
        canApplyDiscounts?: boolean;
        canViewReports?: boolean;
        canTakeAttendance?: boolean;
        canEditAttendance?: boolean;
        canViewAttendance?: boolean;
        canCloseSession?: boolean;
        canManageStudents?: boolean;
        canManageAffairs?: boolean;
        canWaiveDebt?: boolean;
        canManageTeachers?: boolean;
        canManagePackages?: boolean;
        canCreateExams?: boolean;
        canSendNotifications?: boolean;
    };
    features?: {
        homeworkTracking?: boolean;
        studentFilesEnabled?: boolean;
    };
}

export interface AuthState {
    user: User | null;
    token: string | null;
    isAuthenticated: boolean;
    login: (user: User, token: string) => void;
    logout: () => void;
}

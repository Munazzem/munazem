import { NavigatorScreenParams } from '@react-navigation/native';
import { DiscoveredStudent } from '../types/auth.types';
import { ChildCardSummary } from '../types/child.types';

export type BarcodeScanMode = 'parent' | 'student' | 'student_add_card';

// Auth Stack Navigation
export type AuthStackParamList = {
  Welcome: undefined;
  LoginChoice: undefined;
  PhoneEntry: undefined;
  BarcodeScanner: { parentPhone?: string; mode?: BarcodeScanMode } | undefined;
  ManualBarcode: { parentPhone?: string; mode?: BarcodeScanMode } | undefined;
  AutoDiscoveryConfirm: {
    discoveredStudents: DiscoveredStudent[];
  };
};

// Parent Bottom Tabs Navigation (5 tabs — untouched)
export type AppTabsParamList = {
  HomeTab: undefined;
  NotificationsTab: undefined;
  AttendanceTab: undefined;
  GradesTab: undefined;
  SettingsTab: undefined;
};

// Student Bottom Tabs Navigation (5 tabs starting with Home)
export type StudentTabsParamList = {
  StudentHomeTab: undefined;
  StudentAttendanceTab: undefined;
  StudentGradesTab: undefined;
  StudentFilesTab: undefined;
  StudentSettingsTab: undefined;
};

// Root Stack Navigation
export type RootStackParamList = {
  Auth: NavigatorScreenParams<AuthStackParamList>;
  MainTabs: NavigatorScreenParams<AppTabsParamList>;
  StudentTabs: NavigatorScreenParams<StudentTabsParamList>;
  StudentMessages: undefined;

  // Per-student detail screens (stack-pushed — Parent only for FinanceDetail/SelectChild)
  SelectChild: {
    children: ChildCardSummary[];
    mode?: 'onboarding' | 'switch';
  };
  ChildDetails: {
    studentId: string;
    studentName: string;
    initialTab?: 'attendance' | 'exams' | 'financial';
  };
  FinanceDetail: {
    studentId: string;
    studentName: string;
  };

  // Parent Inquiries & Requests (Teacher-mode students only)
  Inquiries:
    | {
        studentId?: string;
        studentName?: string;
      }
    | undefined;
  InquiryDetail: {
    inquiryId: string;
  };
  InquiryCompose: {
    mode: 'create' | 'edit';
    studentId?: string;
    studentName?: string;
    inquiryId?: string;
    initialBody?: string;
    initialCategory?: string;
    editCount?: number;
  };

  // Barcode scanner (accessible from authenticated context too)
  BarcodeScanner: { parentPhone?: string; mode?: BarcodeScanMode } | undefined;
  ManualBarcode: { parentPhone?: string; mode?: BarcodeScanMode } | undefined;
};

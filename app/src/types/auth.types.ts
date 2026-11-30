export type AppRole = 'parent' | 'student';

export interface ParentUser {
  id: string;
  phone: string;
  name?: string;
  isActive: boolean;
  lastLoginAt?: string;
}

export interface StudentUser {
  id: string;
  name: string;
  studentCode?: string;
  gradeLevel?: string;
  studentIds: string[];
}

export interface DiscoveredStudent {
  studentId: string;
  studentName: string;
  gradeLevel: string;
  teacherName: string;
  subject: string;
  groupName: string;
}

export interface VerifyBarcodeResponse {
  parent: ParentUser;
  token: string;
  refreshToken: string;
  discoveredStudents: DiscoveredStudent[];
}

export interface StudentLoginResponse {
  role: 'student';
  student: StudentUser;
  token: string;
  refreshToken: string;
}

export interface StudentAddCardResponse {
  addedStudentId: string;
  studentName: string;
  studentIds: string[];
  token: string;
}

export interface MobileAppVersionConfig {
  latestVersion: string;
  minVersion: string;
  forceUpdate: boolean;
  updateTitle: string;
  updateMessage: string;
  androidUpdateUrl: string;
  iosUpdateUrl: string;
}

export interface RefreshTokenResponse {
  token: string;
  refreshToken: string;
}

export interface DeviceSession {
  deviceId: string;
  platform: 'ios' | 'android';
  fcmToken?: string;
  appVersion?: string;
}

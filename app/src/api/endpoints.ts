import Constants from 'expo-constants';
import { Platform } from 'react-native';

const PRODUCTION_API_URL = 'https://munazzem.tech';

function resolveApiBaseUrl(): string {
  // 1. If running inside web browser
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname;
      // If developing locally on localhost or local LAN IP, use local backend on port 5000
      if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith('192.168.')) {
        return `http://${hostname}:5000`;
      }
    }
    const explicitUrl = process.env.EXPO_PUBLIC_API_URL;
    return (explicitUrl || PRODUCTION_API_URL).replace(/\/+$/, '');
  }

  // 3. In local dev mode with Metro bundler: dynamically use Metro host IP
  if (__DEV__) {
    const hostUri =
      Constants.expoConfig?.hostUri ||
      (Constants as any).manifest2?.extra?.expoGo?.debuggerHost ||
      (Constants as any).manifest?.debuggerHost;

    if (hostUri) {
      const hostIp = hostUri.split(':')[0];
      if (hostIp && hostIp !== 'localhost' && hostIp !== '127.0.0.1') {
        return `http://${hostIp}:5000`;
      }
    }
  }

  // 4. Default fallback for standalone APK / Production
  return PRODUCTION_API_URL;
}

export const API_BASE_URL = resolveApiBaseUrl();

export const ENDPOINTS = {
  // App Version (Mandatory Force Update)
  APP_VERSION: '/app/version',

  // Parent Auth
  VERIFY_BARCODE: '/parent/auth/verify-barcode',
  LOGIN_PHONE: '/parent/auth/login-phone',
  REFRESH: '/parent/auth/refresh',
  CONFIRM_DISCOVERED: '/parent/auth/confirm-discovered',
  LOGOUT: '/parent/auth/logout',

  // Student Auth & Messages/Files
  STUDENT_LOGIN: '/student/auth/login',
  STUDENT_ADD_CARD: '/student/auth/add-card',
  STUDENT_REFRESH: '/student/auth/refresh',
  STUDENT_LOGOUT: '/student/auth/logout',
  STUDENT_DEVICE_TOKEN: '/student/device/token',
  STUDENT_MESSAGES: '/student/messages',
  STUDENT_MESSAGE_READ: (id: string) => `/student/messages/${id}/read`,
  STUDENT_INQUIRIES: '/student/inquiries',

  // Home & Children
  HOME: '/parent/home',
  STUDENT_DETAILS: (studentId: string) => `/parent/students/${studentId}`,
  STUDENT_CARD: (studentId: string) => `/parent/students/${studentId}/card`,
  STUDENT_ATTENDANCE: (studentId: string) => `/parent/students/${studentId}/attendance`,
  STUDENT_EXAMS: (studentId: string) => `/parent/students/${studentId}/exams`,
  STUDENT_FINANCIAL: (studentId: string) => `/parent/students/${studentId}/financial`,

  // Notifications
  NOTIFICATIONS: '/parent/notifications',
  MARK_NOTIFICATION_READ: (id: string) => `/parent/notifications/${id}/read`,
  REGISTER_DEVICE_TOKEN: '/parent/device/token',

  // Parent Inquiries & Requests
  INQUIRIES: '/parent/inquiries',
  INQUIRY_DETAILS: (id: string) => `/parent/inquiries/${id}`,
  CANCEL_INQUIRY: (id: string) => `/parent/inquiries/${id}/cancel`,
} as const;

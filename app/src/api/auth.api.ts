import { apiClient } from './client';
import { ENDPOINTS } from './endpoints';
import { ApiResponse } from '../types/api.types';
import {
  VerifyBarcodeResponse,
  StudentLoginResponse,
  StudentAddCardResponse,
  MobileAppVersionConfig,
} from '../types/auth.types';
import { StorageService } from '../services/storage.service';
import { Platform } from 'react-native';

export const AuthApi = {
  /**
   * Public mobile app version config for Mandatory Force Update
   */
  async getAppVersionConfig(): Promise<MobileAppVersionConfig> {
    const response = await apiClient.get<ApiResponse<MobileAppVersionConfig>>(
      ENDPOINTS.APP_VERSION
    );
    return response.data.data;
  },

  /**
   * Primary verification via QR/Barcode or Phone + Barcode (Parent)
   */
  async verifyBarcode(params: {
    barcode: string;
    parentPhone?: string;
  }): Promise<VerifyBarcodeResponse> {
    const deviceId = await StorageService.getOrCreateDeviceId();
    const response = await apiClient.post<ApiResponse<VerifyBarcodeResponse>>(
      ENDPOINTS.VERIFY_BARCODE,
      {
        ...params,
        deviceId,
        platform: Platform.OS,
      }
    );
    return response.data.data;
  },

  /**
   * Direct Login via Parent Phone Number
   */
  async loginByPhone(params: { parentPhone: string }): Promise<VerifyBarcodeResponse> {
    const deviceId = await StorageService.getOrCreateDeviceId();
    const response = await apiClient.post<ApiResponse<VerifyBarcodeResponse>>(
      ENDPOINTS.LOGIN_PHONE,
      {
        parentPhone: params.parentPhone,
        deviceId,
        platform: Platform.OS,
      }
    );
    return response.data.data;
  },

  /**
   * Student Scan-Only Login via Card / Barcode
   */
  async studentLoginByBarcode(barcode: string): Promise<StudentLoginResponse> {
    const deviceId = await StorageService.getOrCreateDeviceId();
    const response = await apiClient.post<ApiResponse<StudentLoginResponse>>(
      ENDPOINTS.STUDENT_LOGIN,
      {
        barcode,
        deviceId,
        platform: Platform.OS,
      }
    );
    return response.data.data;
  },

  /**
   * Link another teacher's card to existing student session ("مدرسيني")
   */
  async studentAddCard(barcode: string): Promise<StudentAddCardResponse> {
    const response = await apiClient.post<ApiResponse<StudentAddCardResponse>>(
      ENDPOINTS.STUDENT_ADD_CARD,
      { barcode }
    );
    return response.data.data;
  },

  /**
   * Confirm linking of auto-discovered children
   */
  async confirmDiscovered(studentIds: string[]): Promise<void> {
    await apiClient.post(ENDPOINTS.CONFIRM_DISCOVERED, { studentIds });
  },

  /**
   * Device logout (role-aware)
   */
  async logout(role: 'parent' | 'student' = 'parent'): Promise<void> {
    try {
      const deviceId = await StorageService.getOrCreateDeviceId();
      const endpoint = role === 'student' ? ENDPOINTS.STUDENT_LOGOUT : ENDPOINTS.LOGOUT;
      await apiClient.post(endpoint, { deviceId });
    } catch (e) {
      console.warn('[AuthApi] Logout request failed (ignoring for local cleanup):', e);
    }
  },

  /**
   * Register or update device push notification token (role-aware)
   */
  async registerDeviceToken(
    fcmToken: string,
    role: 'parent' | 'student' = 'parent'
  ): Promise<void> {
    const deviceId = await StorageService.getOrCreateDeviceId();
    const endpoint =
      role === 'student' ? ENDPOINTS.STUDENT_DEVICE_TOKEN : ENDPOINTS.REGISTER_DEVICE_TOKEN;
    await apiClient.post(endpoint, {
      deviceId,
      fcmToken,
      platform: Platform.OS,
    });
  },

  /**
   * Unregister device push notification token (role-aware)
   */
  async unregisterDeviceToken(role: 'parent' | 'student' = 'parent'): Promise<void> {
    const deviceId = await StorageService.getOrCreateDeviceId();
    const endpoint =
      role === 'student' ? ENDPOINTS.STUDENT_DEVICE_TOKEN : ENDPOINTS.REGISTER_DEVICE_TOKEN;
    await apiClient.delete(endpoint, {
      data: { deviceId },
      params: { deviceId },
    });
  },
};

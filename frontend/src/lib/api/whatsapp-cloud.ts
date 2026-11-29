import { apiClient } from './axios';

export interface WhatsAppCloudStats {
    totalSent: number;
    totalFailed: number;
    lastSentAt?: string | null;
}

export interface WhatsAppCloudConfig {
    _id?: string;
    teacherId: string | { _id: string; name: string; email?: string; phone?: string; role?: string };
    enabledByAdmin: boolean;
    enabledAt?: string | null;
    isConfigured: boolean;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    displayPhoneNumber?: string | null;
    verifiedName?: string | null;
    defaultTemplateLanguage: string;
    lastVerifiedAt?: string | null;
    lastError?: string | null;
    stats: WhatsAppCloudStats;
    updatedAt?: string;
}

// ─── Super Admin APIs ────────────────────────────────────────────────────────

export const fetchAdminCloudConfigs = async (): Promise<WhatsAppCloudConfig[]> => {
    const res = await apiClient.get('/whatsapp-cloud/admin/configs');
    return (res as any).data ?? [];
};

export const toggleTeacherCloudAccess = async (
    teacherId: string,
    enabled: boolean,
): Promise<WhatsAppCloudConfig> => {
    const res = await apiClient.patch(`/whatsapp-cloud/admin/teachers/${teacherId}/toggle`, { enabled });
    return (res as any).data;
};

export const adminTestSendCloudMessage = async (payload: {
    to: string;
    templateName?: string;
    languageCode?: string;
    bodyParams?: string[];
}): Promise<{ messageId: string | null }> => {
    const res = await apiClient.post('/whatsapp-cloud/admin/test-send', payload);
    return (res as any).data;
};

// ─── Teacher APIs ────────────────────────────────────────────────────────────

export const fetchTeacherCloudConfig = async (): Promise<WhatsAppCloudConfig> => {
    const res = await apiClient.get('/whatsapp-cloud/config');
    return (res as any).data;
};

export const saveTeacherCloudConfig = async (payload: {
    phoneNumberId: string;
    wabaId?: string;
    accessToken: string;
    defaultTemplateLanguage?: string;
}): Promise<WhatsAppCloudConfig> => {
    const res = await apiClient.put('/whatsapp-cloud/config', payload);
    return (res as any).data;
};

export const disconnectTeacherCloudConfig = async (): Promise<WhatsAppCloudConfig> => {
    const res = await apiClient.delete('/whatsapp-cloud/config');
    return (res as any).data;
};

export const sendTeacherCloudTemplate = async (payload: {
    to: string;
    templateName: string;
    languageCode?: string;
    bodyParams?: string[];
}): Promise<{ skipped?: boolean; messageId: string | null }> => {
    const res = await apiClient.post('/whatsapp-cloud/send-template', payload);
    return (res as any).data;
};

export const sendTeacherCloudText = async (payload: {
    to: string;
    text: string;
}): Promise<{ messageId: string | null }> => {
    const res = await apiClient.post('/whatsapp-cloud/send-text', payload);
    return (res as any).data;
};

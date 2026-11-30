import { apiClient } from './axios';
import type {
  CreateTeacherMessageDTO,
  TeacherMessage,
  TeacherMessageAudience,
  TeacherMessageAudienceType,
  PaginatedTeacherMessagesResponse,
  TeacherMessageTargetType,
  MessageAttachmentKind,
} from '@/types/teacher-message.types';

export const fetchTeacherMessages = async (
  filters: { page?: number; limit?: number; audience?: TeacherMessageAudienceType } = {}
): Promise<PaginatedTeacherMessagesResponse> => {
  const res = await apiClient.get('/teacher-messages', { params: filters });
  return (res as any).data;
};

export const fetchTeacherMessageAudience = async (params: {
  targetType: TeacherMessageTargetType;
  groupId?: string;
  gradeLevel?: string;
  audience?: TeacherMessageAudienceType;
}): Promise<TeacherMessageAudience> => {
  const res = await apiClient.get('/teacher-messages/audience', { params });
  return (res as any).data;
};

export const createTeacherMessage = async (
  data: CreateTeacherMessageDTO
): Promise<TeacherMessage> => {
  const res = await apiClient.post('/teacher-messages', data);
  return (res as any).data;
};

export const deleteTeacherMessage = async (id: string): Promise<{ deleted: boolean }> => {
  const res = await apiClient.delete(`/teacher-messages/${id}`);
  return (res as any).data;
};

export const presignTeacherUpload = async (params: {
  kind: MessageAttachmentKind;
  mime: string;
  sizeBytes: number;
  fileName?: string;
}): Promise<{ uploadUrl: string; key: string; mime: string; expiresInSeconds: number }> => {
  const res = await apiClient.post('/teacher-messages/uploads/presign', params);
  return (res as any).data;
};

/**
 * Direct-to-R2 PUT upload with progress callback (file never passes through VPS)
 */
export const uploadFileDirectToR2 = (
  uploadUrl: string,
  file: Blob,
  contentType: string,
  onProgress?: (percent: number) => void
): Promise<void> => {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`فشل رفع الملف (كود ${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('تعذر الاتصال بخدمة التخزين أثناء رفع الملف'));
    xhr.send(file);
  });
};

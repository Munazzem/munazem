import { apiClient } from './client';
import { ENDPOINTS } from './endpoints';
import { ApiResponse } from '../types/api.types';

export interface StudentMessageAttachment {
  kind: 'PDF' | 'IMAGE' | 'AUDIO';
  mime: string;
  sizeBytes: number;
  fileName?: string;
  durationSec?: number;
  transcodingStatus?: 'READY' | 'PROCESSING' | 'FAILED';
  url: string | null;
}

export interface StudentMessageItem {
  id: string;
  title: string | null;
  body: string;
  hasAttachments: boolean;
  attachments: StudentMessageAttachment[];
  targetType: 'ALL' | 'GROUP' | 'GRADE';
  groupName: string | null;
  gradeLevel: string | null;
  teacherId: string;
  teacherName: string;
  subject: string;
  isRead: boolean;
  createdAt: string;
}

export interface StudentMessagesFeedResponse {
  messages: StudentMessageItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface StudentInquiryItem {
  _id: string;
  studentId: string;
  teacherId: string;
  category: 'ABSENCE_EXCUSE' | 'ACADEMIC_LEVEL' | 'GROUP_CHANGE' | 'GENERAL';
  body: string;
  status: 'PENDING' | 'ESCALATED' | 'REPLIED' | 'CANCELLED';
  isOpen: boolean;
  reply?: {
    body: string;
    repliedByName: string;
    repliedAt: string;
  } | null;
  createdAt: string;
}

export interface StudentInquiriesResponse {
  inquiries: StudentInquiryItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export const StudentMessagesApi = {
  async getFeed(params: {
    studentId?: string;
    type?: 'TEXT' | 'FILES';
    kind?: 'PDF' | 'IMAGE' | 'AUDIO';
    page?: number;
    limit?: number;
  }): Promise<StudentMessagesFeedResponse> {
    const response = await apiClient.get<ApiResponse<StudentMessagesFeedResponse>>(
      ENDPOINTS.STUDENT_MESSAGES,
      { params }
    );
    return response.data.data;
  },

  async markRead(messageId: string): Promise<void> {
    await apiClient.post(ENDPOINTS.STUDENT_MESSAGE_READ(messageId));
  },

  async getInquiries(params: {
    studentId?: string;
    page?: number;
    limit?: number;
  }): Promise<StudentInquiriesResponse> {
    const response = await apiClient.get<ApiResponse<StudentInquiriesResponse>>(
      ENDPOINTS.STUDENT_INQUIRIES,
      { params }
    );
    return response.data.data;
  },

  async createInquiry(params: {
    studentId: string;
    category: 'ABSENCE_EXCUSE' | 'ACADEMIC_LEVEL' | 'GROUP_CHANGE' | 'GENERAL';
    body: string;
    clientRequestId: string;
  }): Promise<StudentInquiryItem> {
    const response = await apiClient.post<ApiResponse<StudentInquiryItem>>(
      ENDPOINTS.STUDENT_INQUIRIES,
      params
    );
    return response.data.data;
  },
};

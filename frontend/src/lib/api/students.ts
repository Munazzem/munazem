import { apiClient } from './axios';
import type { 
    PaginatedStudentsResponse, 
    StudentWithGroup, 
    CreateStudentDTO, 
    UpdateStudentDTO,
    BulkStudentInput,
    BulkStudentResult,
    BulkCreateResponse,
} from '@/types/student.types';

export type {
    BulkStudentInput,
    BulkStudentResult,
    BulkCreateResponse,
};

/**
 * Fetch a paginated list of students with optional filters.
 */
export const fetchStudents = async (params: {
    page?: number;
    limit?: number;
    groupId?: string;
    isActive?: boolean | string;
    search?: string;
    hasDebt?: boolean;
    hasNoActiveSubscription?: boolean;
    hasPastCycleDebt?: boolean;
    isDroppedOut?: boolean;
}): Promise<PaginatedStudentsResponse> => {
    // Construct query string, ignoring undefined/empty values
    const query = new URLSearchParams();
    
    if (params.page) query.append('page', params.page.toString());
    if (params.limit) query.append('limit', params.limit.toString());
    if (params.groupId) query.append('groupId', params.groupId);
    if (params.isActive !== undefined && params.isActive !== '') {
        query.append('isActive', params.isActive.toString());
    }
    if (params.search) query.append('search', params.search);
    if (params.hasDebt) query.append('hasDebt', 'true');
    if (params.hasPastCycleDebt) query.append('hasPastCycleDebt', 'true');
    if (params.hasNoActiveSubscription) query.append('hasNoActiveSubscription', 'true');
    if (params.isDroppedOut) query.append('isDroppedOut', 'true');

    // apiClient interceptor returns response.data directly → shape: { status, message, data }
    const res = await apiClient.get(`/students?${query.toString()}`);
    return (res as any).data;
};

/**
 * Fetch a single student by ID
 */
export const fetchStudentById = async (id: string): Promise<StudentWithGroup> => {
    const res = await apiClient.get(`/students/${id}`);
    return (res as any).data;
};

export interface DuplicateCheckResult {
    isDuplicate: boolean;
    isSibling?: boolean;
    reason?: 'STUDENT_PHONE' | 'NAME_AND_PARENT_PHONE' | 'NAME_AND_GRADE';
    message?: string;
    existingStudent?: {
        _id: string;
        studentName: string;
        studentCode: string;
        groupName: string;
        gradeLevel: string;
    };
    siblingStudent?: {
        _id: string;
        studentName: string;
        studentCode: string;
        groupName: string;
        gradeLevel: string;
    };
}

/**
 * Check if a student is already registered or has siblings
 */
export const checkDuplicateStudent = async (data: {
    fullName: string;
    studentPhone?: string;
    parentPhone?: string;
    gradeLevel?: string;
    excludeStudentId?: string;
}): Promise<DuplicateCheckResult> => {
    const res = await apiClient.post('/students/check-duplicate', data);
    return (res as any).data;
};

/**
 * Create a new student
 */
export const createStudent = async (data: CreateStudentDTO): Promise<StudentWithGroup> => {
    const res = await apiClient.post('/students', data);
    return (res as any).data;
};

/**
 * Update an existing student
 */
export const updateStudent = async (id: string, data: UpdateStudentDTO): Promise<StudentWithGroup> => {
    const res = await apiClient.put(`/students/${id}`, data);
    return (res as any).data;
};

/**
 * Soft-delete a student (moves to trash)
 */
export const deleteStudent = async (id: string): Promise<void> => {
    await apiClient.delete(`/students/${id}`);
};

/**
 * Fetch soft-deleted students (trash)
 */
export const fetchDeletedStudents = async (params?: {
    page?: number;
    limit?: number;
    search?: string;
}): Promise<PaginatedStudentsResponse> => {
    const query = new URLSearchParams();
    if (params?.page) query.append('page', params.page.toString());
    if (params?.limit) query.append('limit', params.limit.toString());
    if (params?.search) query.append('search', params.search);
    const res = await apiClient.get(`/students/deleted?${query.toString()}`);
    return (res as any).data;
};

/**
 * Restore a soft-deleted student from trash
 */
export const restoreStudent = async (id: string): Promise<StudentWithGroup> => {
    const res = await apiClient.post(`/students/${id}/restore`);
    return (res as any).data;
};

/**
 * Permanently delete a student from trash
 */
export const permanentDeleteStudent = async (id: string): Promise<void> => {
    await apiClient.delete(`/students/${id}/permanent`);
};

/**
 * Bulk create multiple students at once
 */
export const bulkCreateStudents = async (students: BulkStudentInput[]): Promise<BulkCreateResponse> => {
    const res = await apiClient.post('/students/bulk', { students });
    return (res as any).data;
};

/**
 * Fetch group cards HTML for printing
 */
export const fetchGroupCardsHtml = async (groupId: string): Promise<string> => {
    const res = await apiClient.get(`/students/group/${groupId}/cards`, { responseType: 'text' });
    return res as unknown as string;
};

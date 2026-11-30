export type TeacherMessageTargetType = 'ALL' | 'GROUP' | 'GRADE';
export type TeacherMessageAudienceType = 'PARENTS' | 'STUDENTS';
export type TeacherMessageStatus = 'SENDING' | 'SENT' | 'FAILED';
export type MessageAttachmentKind = 'PDF' | 'IMAGE' | 'AUDIO';

export interface MessageAttachment {
  kind: MessageAttachmentKind;
  key: string;
  mime: string;
  sizeBytes: number;
  fileName?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  transcodingStatus?: 'READY' | 'PROCESSING' | 'FAILED';
}

export interface TeacherMessage {
  _id: string;
  teacherId: string;
  sentBy: string;
  audience?: TeacherMessageAudienceType;
  targetType: TeacherMessageTargetType;
  groupId?: string;
  groupName?: string;
  gradeLevel?: string | null;
  title?: string;
  body: string;
  attachments?: MessageAttachment[];
  hasAttachments?: boolean;
  clientRequestId: string;
  status: TeacherMessageStatus;
  targetStudentCount: number;
  reachedParentCount: number;
  pushSentCount: number;
  readCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherMessageAudience {
  targetStudentCount: number;
  reachedParentCount: number;
  studentsWithoutParentCount: number;
  reachedStudentAppCount?: number;
}

export interface CreateTeacherMessageDTO {
  audience?: TeacherMessageAudienceType;
  targetType: TeacherMessageTargetType;
  groupId?: string;
  gradeLevel?: string;
  title?: string;
  body?: string;
  attachments?: MessageAttachment[];
  clientRequestId: string;
}

export interface PaginatedTeacherMessagesResponse {
  messages: TeacherMessage[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

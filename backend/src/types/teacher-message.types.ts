import { Document, Types } from 'mongoose';
import { GradeLevel } from '../common/enums/enum.service.js';

export type TeacherMessageTargetType = 'ALL' | 'GROUP' | 'GRADE';
export type TeacherMessageAudience = 'PARENTS' | 'STUDENTS';
export type TeacherMessageStatus = 'SENDING' | 'SENT' | 'FAILED';
export type MessageAttachmentKind = 'PDF' | 'IMAGE' | 'AUDIO';

export interface IMessageAttachment {
  kind: MessageAttachmentKind;
  key: string;
  mime: string;
  sizeBytes: number;
  fileName?: string | undefined;
  durationSec?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  transcodingStatus?: 'READY' | 'PROCESSING' | 'FAILED' | undefined;
}

export interface ITeacherMessage {
  teacherId?: Types.ObjectId | null | undefined;
  centerId?: Types.ObjectId | null | undefined;
  sentBy: Types.ObjectId;
  audience: TeacherMessageAudience;
  targetType: TeacherMessageTargetType;
  groupId?: Types.ObjectId | null | undefined;
  groupName?: string | null | undefined;
  gradeLevel?: GradeLevel | null | undefined;
  title?: string | null | undefined;
  body: string;
  attachments?: IMessageAttachment[] | undefined;
  hasAttachments?: boolean | undefined;
  clientRequestId: string;
  status: TeacherMessageStatus;
  targetStudentCount: number;
  reachedParentCount: number;
  pushSentCount: number;
  createdAt?: Date | undefined;
  updatedAt?: Date | undefined;
}

export interface ITeacherMessageDocument extends ITeacherMessage, Document {}

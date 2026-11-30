import { z } from 'zod';
import { GradeLevel } from '../common/enums/enum.service.js';

const gradeLevelEnum = z.nativeEnum(GradeLevel, {
  error: () => ({
    message: `المرحلة الدراسية غير صحيحة. القيم المسموح بها: ${Object.values(GradeLevel).join(', ')}`,
  }),
});

const mongoIdRegex = /^[0-9a-fA-F]{24}$/;
const audienceEnum = z.enum(['PARENTS', 'STUDENTS']).optional().default('PARENTS');

const attachmentSchema = z.object({
  kind: z.enum(['PDF', 'IMAGE', 'AUDIO']),
  key: z.string().trim().min(1, 'مفتاح الملف مطلوب'),
  mime: z.string().trim().min(1, 'نوع الملف مطلوب'),
  sizeBytes: z.number().int().positive('حجم الملف غير صالح'),
  fileName: z.string().trim().max(255).optional(),
  durationSec: z.number().min(0).max(360).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

const commonFields = {
  audience: audienceEnum,
  title: z
    .string()
    .trim()
    .max(80, 'عنوان الرسالة يجب ألا يتجاوز 80 حرفاً')
    .optional(),
  body: z
    .string()
    .trim()
    .max(1000, 'نص الرسالة يجب ألا يتجاوز 1000 حرف')
    .optional()
    .default(''),
  attachments: z.array(attachmentSchema).max(12, 'الحد الأقصى 12 مرفقاً').optional().default([]),
  clientRequestId: z.string().trim().min(1, 'معرف الطلب clientRequestId مطلوب'),
};

// ── Create Teacher Message Schemas (Discriminated Union) ──────────────────────
const createAllTargetSchema = z.object({
  targetType: z.literal('ALL'),
  groupId: z.string().optional(),
  gradeLevel: gradeLevelEnum.optional(),
  ...commonFields,
});

const createGroupTargetSchema = z.object({
  targetType: z.literal('GROUP'),
  groupId: z.string().regex(mongoIdRegex, 'معرف المجموعة غير صالح'),
  gradeLevel: gradeLevelEnum.optional(),
  ...commonFields,
});

const createGradeTargetSchema = z.object({
  targetType: z.literal('GRADE'),
  groupId: z.string().optional(),
  gradeLevel: gradeLevelEnum,
  ...commonFields,
});

export const createTeacherMessageSchema = z.object({
  body: z
    .discriminatedUnion('targetType', [
      createAllTargetSchema,
      createGroupTargetSchema,
      createGradeTargetSchema,
    ])
    .refine(
      (data) => (data.body && data.body.trim().length > 0) || (data.attachments && data.attachments.length > 0),
      {
        message: 'يجب إدخال نص للرسالة أو إرفاق ملف واحد على الأقل',
        path: ['body'],
      }
    ),
});

// ── Presign Upload Schema ─────────────────────────────────────────────────────
export const presignUploadSchema = z.object({
  body: z.object({
    kind: z.enum(['PDF', 'IMAGE', 'AUDIO']),
    mime: z.string().trim().min(1, 'نوع الملف مطلوب'),
    sizeBytes: z.number().int().positive('حجم الملف غير صالح'),
    fileName: z.string().trim().max(255).optional(),
  }),
});

// ── Audience Query Schemas (Discriminated Union) ──────────────────────────────
const allAudienceQuery = z.object({
  targetType: z.literal('ALL'),
  groupId: z.string().optional(),
  gradeLevel: z.string().optional(),
  audience: audienceEnum,
});

const groupAudienceQuery = z.object({
  targetType: z.literal('GROUP'),
  groupId: z.string().regex(mongoIdRegex, 'معرف المجموعة غير صالح'),
  gradeLevel: z.string().optional(),
  audience: audienceEnum,
});

const gradeAudienceQuery = z.object({
  targetType: z.literal('GRADE'),
  groupId: z.string().optional(),
  gradeLevel: gradeLevelEnum,
  audience: audienceEnum,
});

export const teacherMessageAudienceSchema = z.object({
  query: z.discriminatedUnion('targetType', [
    allAudienceQuery,
    groupAudienceQuery,
    gradeAudienceQuery,
  ]),
});

// ── History Query Schema ──────────────────────────────────────────────────────
export const getTeacherMessagesSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
    audience: z.enum(['PARENTS', 'STUDENTS']).optional(),
  }),
});

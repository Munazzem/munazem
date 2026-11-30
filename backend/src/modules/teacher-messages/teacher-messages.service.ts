import mongoose from 'mongoose';
import { TeacherMessageModel } from '../../database/models/teacher-message.model.js';
import { MessageReadModel } from '../../database/models/message-read.model.js';
import { StudentModel } from '../../database/models/student.model.js';
import { GroupModel } from '../../database/models/group.model.js';
import { UserModel } from '../../database/models/user.model.js';
import { ParentStudentModel } from '../../database/models/parent-student.model.js';
import { StudentAppDeviceModel } from '../../database/models/student-app-device.model.js';
import { ParentPushService } from '../parent/parent-push.service.js';
import {
  R2StorageService,
  ATTACHMENT_LIMITS,
} from '../../infrastructure/storage/r2-storage.service.js';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '../../common/utils/response/error.responce.js';
import { GradeLevel } from '../../common/enums/enum.service.js';
import type {
  TeacherMessageTargetType,
  TeacherMessageAudience,
  IMessageAttachment,
} from '../../types/teacher-message.types.js';

export interface CreateTeacherMessageInput {
  audience?: TeacherMessageAudience;
  targetType: TeacherMessageTargetType;
  groupId?: string;
  gradeLevel?: GradeLevel;
  title?: string;
  body?: string;
  attachments?: IMessageAttachment[];
  clientRequestId: string;
}

export interface GetAudienceInput {
  audience?: TeacherMessageAudience;
  targetType: TeacherMessageTargetType;
  groupId?: string;
  gradeLevel?: GradeLevel;
}

export interface GetTeacherMessagesQuery {
  page?: number;
  limit?: number;
  audience?: TeacherMessageAudience;
}

export interface GetStudentFeedQuery {
  studentId?: string;
  type?: 'TEXT' | 'FILES';
  kind?: 'PDF' | 'IMAGE' | 'AUDIO';
  page?: number;
  limit?: number;
}

function summarizeAttachments(attachments: IMessageAttachment[]) {
  let totalBytes = 0;
  let pdfCount = 0;
  let imageCount = 0;
  let audioCount = 0;

  for (const att of attachments) {
    totalBytes += att.sizeBytes || 0;
    if (att.kind === 'PDF') pdfCount += 1;
    else if (att.kind === 'IMAGE') imageCount += 1;
    else if (att.kind === 'AUDIO') audioCount += 1;
  }

  return { totalBytes, pdfCount, imageCount, audioCount };
}

export class TeacherMessagesService {
  /**
   * Ensure Super Admin explicitly enabled student file uploads for this teacher
   */
  private static async assertStudentFilesEnabled(teacherId: string) {
    const teacher = await UserModel.findById(teacherId).select('features').lean() as any;
    if (teacher?.features?.studentFilesEnabled !== true) {
      throw ForbiddenException({
        message: 'ميزة رفع الملفات والصور والصوتيات غير مفعّلة لحسابك حالياً. يرجى التواصل مع إدارة المنصة لتفعيلها.',
      });
    }
  }

  /**
   * Presign a direct-to-R2 upload URL for PDF, Image, or Audio
   */
  static async presignUpload(
    teacherId: string,
    input: { kind: 'PDF' | 'IMAGE' | 'AUDIO'; mime: string; sizeBytes: number; fileName?: string }
  ) {
    await TeacherMessagesService.assertStudentFilesEnabled(teacherId);
    return R2StorageService.createPresignedUploadUrl({
      teacherId,
      kind: input.kind,
      mime: input.mime,
      sizeBytes: input.sizeBytes,
      ...(input.fileName ? { fileName: input.fileName } : {}),
    });
  }

  /**
   * Preview audience numbers before sending
   */
  static async getAudience(teacherId: string, input: GetAudienceInput) {
    const audience: TeacherMessageAudience = input.audience || 'PARENTS';
    const studentQuery: any = {
      teacherId: new mongoose.Types.ObjectId(teacherId),
      isActive: true,
      centerId: null,
    };

    if (input.targetType === 'GROUP') {
      if (!input.groupId) {
        throw BadRequestException({ message: 'معرف المجموعة مطلوب' });
      }
      const group = await GroupModel.findOne({
        _id: input.groupId,
        teacherId,
        isActive: true,
      }).lean();

      if (!group) {
        throw NotFoundException({ message: 'المجموعة غير موجودة أو غير تابعة للمدرس' });
      }
      studentQuery.groupId = group._id;
    } else if (input.targetType === 'GRADE') {
      if (!input.gradeLevel) {
        throw BadRequestException({ message: 'المرحلة الدراسية مطلوبة' });
      }
      studentQuery.gradeLevel = input.gradeLevel;
    }
    // targetType === 'ALL' -> all active students of this teacher

    const students = await StudentModel.find(studentQuery).select('_id').lean();
    const targetStudentCount = students.length;

    if (targetStudentCount === 0) {
      return {
        targetStudentCount: 0,
        reachedParentCount: 0,
        studentsWithoutParentCount: 0,
        reachedStudentAppCount: 0,
      };
    }

    const studentIds = students.map((s) => s._id);

    if (audience === 'STUDENTS') {
      const activeStudentDevices = await StudentAppDeviceModel.find({
        studentIds: { $in: studentIds },
        isActive: true,
      })
        .select('studentIds')
        .lean();

      const targetIdSet = new Set(studentIds.map((id) => id.toString()));
      const reachedStudentSet = new Set<string>();
      for (const dev of activeStudentDevices) {
        for (const sid of dev.studentIds) {
          const s = sid.toString();
          if (targetIdSet.has(s)) reachedStudentSet.add(s);
        }
      }

      return {
        targetStudentCount,
        reachedParentCount: 0,
        studentsWithoutParentCount: 0,
        reachedStudentAppCount: reachedStudentSet.size,
      };
    }

    const activeLinks = await ParentStudentModel.find({
      studentId: { $in: studentIds },
      status: 'ACTIVE',
      studentModelType: 'Student',
    })
      .select('studentId parentId')
      .lean();

    const reachedParentCount = new Set(activeLinks.map((l) => l.parentId.toString())).size;
    const studentsWithParentCount = new Set(activeLinks.map((l) => l.studentId.toString())).size;
    const studentsWithoutParentCount = Math.max(0, targetStudentCount - studentsWithParentCount);

    return {
      targetStudentCount,
      reachedParentCount,
      studentsWithoutParentCount,
      reachedStudentAppCount: 0,
    };
  }

  /**
   * Create and trigger broadcast message to parents OR students (with optional R2 attachments)
   */
  static async createTeacherMessage(
    teacherId: string,
    sentBy: string,
    input: CreateTeacherMessageInput
  ) {
    const cleanRequestId = input.clientRequestId.trim();
    const audience: TeacherMessageAudience = input.audience || 'PARENTS';
    const attachments: IMessageAttachment[] = Array.isArray(input.attachments) ? input.attachments : [];

    // 1. Idempotency Check: return existing message if already submitted
    const existing = await TeacherMessageModel.findOne({
      teacherId,
      clientRequestId: cleanRequestId,
    });

    if (existing) {
      const createdAtMs = existing.createdAt ? new Date(existing.createdAt).getTime() : 0;
      if (
        existing.status === 'SENDING' &&
        createdAtMs > 0 &&
        Date.now() - createdAtMs > 5 * 60 * 1000
      ) {
        existing.status = 'FAILED';
        await existing.save();
      }
      return existing;
    }

    // 2. Validate feature flag + attachments count, mime, size, and R2 ownership
    if (attachments.length > 0) {
      await TeacherMessagesService.assertStudentFilesEnabled(teacherId);
      const counts = summarizeAttachments(attachments);
      if (counts.pdfCount > ATTACHMENT_LIMITS.PDF.maxCount) {
        throw BadRequestException({ message: 'يُسمح بملف PDF واحد فقط في الرسالة الواحدة' });
      }
      if (counts.imageCount > ATTACHMENT_LIMITS.IMAGE.maxCount) {
        throw BadRequestException({ message: 'الحد الأقصى 10 صور في الرسالة الواحدة' });
      }
      if (counts.audioCount > ATTACHMENT_LIMITS.AUDIO.maxCount) {
        throw BadRequestException({ message: 'يُسمح بتسجيل صوتي واحد فقط في الرسالة الواحدة' });
      }

      for (const att of attachments) {
        R2StorageService.validateAttachmentMeta({
          kind: att.kind,
          mime: att.mime,
          sizeBytes: att.sizeBytes,
        });
        const head = await R2StorageService.verifyUploadedObject(att.key, teacherId);
        if (!head.exists) {
          throw BadRequestException({
            message: 'أحد الملفات المرفقة لم يكتمل رفعه بعد، يرجى إعادة المحاولة',
          });
        }
        if (head.contentLength && head.contentLength > 0) {
          att.sizeBytes = head.contentLength;
        }
        att.transcodingStatus = 'READY';
      }
    }

    // 3. Validate Scope & Snapshot Group/Grade Data
    let groupName: string | undefined;
    let gradeLevel: GradeLevel | undefined;
    const studentQuery: any = {
      teacherId: new mongoose.Types.ObjectId(teacherId),
      isActive: true,
      centerId: null,
    };

    if (input.targetType === 'GROUP') {
      if (!input.groupId) {
        throw BadRequestException({ message: 'معرف المجموعة مطلوب' });
      }
      const group = await GroupModel.findOne({
        _id: input.groupId,
        teacherId,
        isActive: true,
      });

      if (!group) {
        throw NotFoundException({ message: 'المجموعة غير موجودة أو غير تابعة للمدرس' });
      }

      groupName = group.name;
      gradeLevel = group.gradeLevel;
      studentQuery.groupId = group._id;
    } else if (input.targetType === 'GRADE') {
      if (!input.gradeLevel) {
        throw BadRequestException({ message: 'المرحلة الدراسية مطلوبة' });
      }
      gradeLevel = input.gradeLevel;
      studentQuery.gradeLevel = gradeLevel;

      const hasStudents = await StudentModel.exists(studentQuery);
      if (!hasStudents) {
        throw BadRequestException({
          message: 'لا يوجد طلاب نشطين للمدرس في هذه المرحلة الدراسية',
        });
      }
    }

    // 4. Count target students & enforce 2000 max limit
    const students = await StudentModel.find(studentQuery).select('_id').lean();
    const targetStudentCount = students.length;

    if (targetStudentCount === 0) {
      throw BadRequestException({
        message: 'لا يوجد طلاب نشطين في نطاق الاستهداف المحدد',
      });
    }

    if (targetStudentCount > 2000) {
      throw BadRequestException({
        message: 'الحد الأقصى للطلاب المستهدفين في الرسالة الواحدة هو 2000 طالب',
      });
    }

    // 5. Parent audience check (preserved for PARENTS; STUDENTS can always send even before students scan cards)
    let reachedParentCount = 0;
    if (audience === 'PARENTS') {
      const studentIds = students.map((s) => s._id);
      const activeLinks = await ParentStudentModel.find({
        studentId: { $in: studentIds },
        status: 'ACTIVE',
        studentModelType: 'Student',
      })
        .select('parentId')
        .lean();

      reachedParentCount = new Set(activeLinks.map((l) => l.parentId.toString())).size;

      if (reachedParentCount === 0) {
        throw BadRequestException({
          message: 'لا يمكن إرسال الرسالة: لا يوجد أولياء أمور مربوطين بالطلاب المستهدفين',
        });
      }
    }

    // 6. Create TeacherMessage document
    try {
      const docData: any = {
        teacherId: new mongoose.Types.ObjectId(teacherId),
        sentBy: new mongoose.Types.ObjectId(sentBy),
        audience,
        targetType: input.targetType,
        gradeLevel: gradeLevel || null,
        body: (input.body || '').trim(),
        attachments,
        hasAttachments: attachments.length > 0,
        clientRequestId: cleanRequestId,
        status: 'SENDING',
        targetStudentCount,
        reachedParentCount,
        pushSentCount: 0,
      };

      if (input.groupId) {
        docData.groupId = new mongoose.Types.ObjectId(input.groupId);
      }
      if (groupName) {
        docData.groupName = groupName;
      }
      if (input.title?.trim()) {
        docData.title = input.title.trim();
      }

      const message = await TeacherMessageModel.create(docData);

      // Update teacher storage usage stats (open limit, tracked for Super Admin)
      if (attachments.length > 0) {
        const stats = summarizeAttachments(attachments);
        await UserModel.updateOne(
          { _id: new mongoose.Types.ObjectId(teacherId) },
          {
            $inc: {
              'storageUsage.totalBytes': stats.totalBytes,
              'storageUsage.pdfCount': stats.pdfCount,
              'storageUsage.imageCount': stats.imageCount,
              'storageUsage.audioCount': stats.audioCount,
            },
          }
        );
      }

      // Trigger background async dispatch (fire-and-forget)
      ParentPushService.notifyTeacherMessage(String((message as any)._id));

      return message;
    } catch (err: any) {
      if (err.code === 11000) {
        const raceExisting = await TeacherMessageModel.findOne({
          teacherId,
          clientRequestId: cleanRequestId,
        });
        if (raceExisting) return raceExisting;
      }
      throw err;
    }
  }

  /**
   * Fetch paginated teacher message history (optionally filtered by audience: PARENTS | STUDENTS)
   */
  static async getTeacherMessages(
    teacherId: string,
    query: GetTeacherMessagesQuery
  ) {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    await TeacherMessageModel.updateMany(
      {
        teacherId: new mongoose.Types.ObjectId(teacherId),
        status: 'SENDING',
        createdAt: { $lt: fiveMinutesAgo },
      },
      {
        $set: { status: 'FAILED' },
      }
    );

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(50, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const filter: any = {
      teacherId: new mongoose.Types.ObjectId(teacherId),
    };
    if (query.audience === 'STUDENTS') {
      filter.audience = 'STUDENTS';
    } else if (query.audience === 'PARENTS') {
      // Backward compatible: legacy docs without audience field belong to PARENTS
      filter.$or = [{ audience: 'PARENTS' }, { audience: { $exists: false } }];
    }

    const [messages, total] = await Promise.all([
      TeacherMessageModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      TeacherMessageModel.countDocuments(filter),
    ]);

    // Attach read counts from MessageReadModel
    const msgIds = messages.map((m) => m._id);
    const readAgg =
      msgIds.length > 0
        ? await MessageReadModel.aggregate([
            { $match: { messageId: { $in: msgIds } } },
            { $group: { _id: '$messageId', count: { $sum: 1 } } },
          ])
        : [];
    const readMap = new Map<string, number>(
      readAgg.map((r: any) => [r._id.toString(), r.count])
    );

    const enriched = messages.map((m) => ({
      ...m,
      readCount: readMap.get(m._id.toString()) || 0,
    }));

    return {
      messages: enriched,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Delete a teacher message, purge its R2 attachments, and decrement storageUsage
   */
  static async deleteTeacherMessage(teacherId: string, messageId: string) {
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      throw BadRequestException({ message: 'معرف الرسالة غير صالح' });
    }

    const msg = await TeacherMessageModel.findOne({
      _id: new mongoose.Types.ObjectId(messageId),
      teacherId: new mongoose.Types.ObjectId(teacherId),
    });

    if (!msg) {
      throw NotFoundException({ message: 'الرسالة غير موجودة' });
    }

    const attachments = msg.attachments || [];
    if (attachments.length > 0) {
      const keys = attachments.map((a) => a.key).filter(Boolean);
      try {
        await R2StorageService.deleteObjects(keys);
      } catch (e) {
        console.warn('[TeacherMessagesService] Failed to delete R2 objects (continuing DB cleanup):', e);
      }

      const stats = summarizeAttachments(attachments);
      // Decrement safely without going below zero
      const teacher = await UserModel.findById(teacherId).select('storageUsage').lean() as any;
      const current = teacher?.storageUsage || { totalBytes: 0, pdfCount: 0, imageCount: 0, audioCount: 0 };
      await UserModel.updateOne(
        { _id: new mongoose.Types.ObjectId(teacherId) },
        {
          $set: {
            'storageUsage.totalBytes': Math.max(0, (current.totalBytes || 0) - stats.totalBytes),
            'storageUsage.pdfCount': Math.max(0, (current.pdfCount || 0) - stats.pdfCount),
            'storageUsage.imageCount': Math.max(0, (current.imageCount || 0) - stats.imageCount),
            'storageUsage.audioCount': Math.max(0, (current.audioCount || 0) - stats.audioCount),
          },
        }
      );
    }

    await Promise.all([
      TeacherMessageModel.deleteOne({ _id: msg._id }),
      MessageReadModel.deleteMany({ messageId: msg._id }),
    ]);

    return { deleted: true, messageId };
  }

  /**
   * Student Feed: fetch teacher messages/files targeted to the student's teacher/group/grade
   * (includes older messages sent before the student joined — per product decision)
   */
  static async getStudentFeed(studentIds: string[], query: GetStudentFeedQuery) {
    const validIds = (query.studentId && studentIds.includes(query.studentId)
      ? [query.studentId]
      : studentIds
    )
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    if (validIds.length === 0) {
      return { messages: [], total: 0, page: 1, limit: 20, totalPages: 0 };
    }

    const students = await StudentModel.find({
      _id: { $in: validIds },
      isActive: { $ne: false },
      centerId: null,
    })
      .select('_id teacherId groupId gradeLevel')
      .lean();

    if (students.length === 0) {
      return { messages: [], total: 0, page: 1, limit: 20, totalPages: 0 };
    }

    const scopeClauses: any[] = [];
    for (const st of students) {
      scopeClauses.push({ teacherId: st.teacherId, targetType: 'ALL' });
      if (st.gradeLevel) {
        scopeClauses.push({
          teacherId: st.teacherId,
          targetType: 'GRADE',
          gradeLevel: st.gradeLevel,
        });
      }
      if (st.groupId) {
        scopeClauses.push({
          teacherId: st.teacherId,
          targetType: 'GROUP',
          groupId: st.groupId,
        });
      }
    }

    const filter: any = {
      audience: 'STUDENTS',
      centerId: null,
      $or: scopeClauses,
    };

    if (query.type === 'FILES') {
      filter.hasAttachments = true;
      if (query.kind) {
        filter['attachments.kind'] = query.kind;
      }
    } else if (query.type === 'TEXT') {
      filter.hasAttachments = { $ne: true };
    }

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(50, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      TeacherMessageModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('teacherId', 'name subject')
        .lean(),
      TeacherMessageModel.countDocuments(filter),
    ]);

    // Check which messages are already read by this student
    const msgIds = messages.map((m) => m._id);
    const readDocs =
      msgIds.length > 0
        ? await MessageReadModel.find({
            messageId: { $in: msgIds },
            readerType: 'STUDENT',
            readerId: { $in: validIds },
          })
            .select('messageId')
            .lean()
        : [];
    const readSet = new Set(readDocs.map((r) => r.messageId.toString()));

    const signedMessages = await Promise.all(
      messages.map(async (m: any) => {
        const attachmentsWithUrls = await Promise.all(
          (m.attachments || []).map(async (att: any) => ({
            kind: att.kind,
            mime: att.mime,
            sizeBytes: att.sizeBytes,
            fileName: att.fileName,
            durationSec: att.durationSec,
            transcodingStatus: att.transcodingStatus || 'READY',
            url: await R2StorageService.createSignedDownloadUrl(att.key, {
              fileName: att.fileName,
            }),
          }))
        );

        return {
          id: m._id.toString(),
          title: m.title || null,
          body: m.body || '',
          hasAttachments: Boolean(m.hasAttachments),
          attachments: attachmentsWithUrls,
          targetType: m.targetType,
          groupName: m.groupName || null,
          gradeLevel: m.gradeLevel || null,
          teacherId: m.teacherId?._id?.toString() || '',
          teacherName: m.teacherId?.name || 'المعلم',
          subject: m.teacherId?.subject || '',
          isRead: readSet.has(m._id.toString()),
          createdAt: m.createdAt?.toISOString?.() || m.createdAt,
        };
      })
    );

    return {
      messages: signedMessages,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Mark a student message as read (idempotent)
   */
  static async markStudentMessageRead(primaryStudentId: string, messageId: string) {
    if (!mongoose.Types.ObjectId.isValid(messageId) || !mongoose.Types.ObjectId.isValid(primaryStudentId)) {
      return;
    }
    await MessageReadModel.updateOne(
      {
        messageId: new mongoose.Types.ObjectId(messageId),
        readerType: 'STUDENT',
        readerId: new mongoose.Types.ObjectId(primaryStudentId),
      },
      { $setOnInsert: { readAt: new Date() } },
      { upsert: true }
    );
  }
}

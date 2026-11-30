import mongoose, { Schema, Model } from 'mongoose';
import { GradeLevel } from '../../common/enums/enum.service.js';
import type { ITeacherMessageDocument } from '../../types/teacher-message.types.js';

const teacherMessageSchema = new Schema<ITeacherMessageDocument>(
  {
    teacherId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: function (this: ITeacherMessageDocument) {
        return !this.centerId;
      },
      default: null,
      index: true,
    },
    centerId: {
      type: Schema.Types.ObjectId,
      ref: 'Center',
      required: false,
      default: null,
      index: true,
    },
    sentBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    audience: {
      type: String,
      enum: ['PARENTS', 'STUDENTS'],
      default: 'PARENTS',
      index: true,
    },
    targetType: {
      type: String,
      enum: ['ALL', 'GROUP', 'GRADE'],
      required: true,
    },
    groupId: {
      type: Schema.Types.ObjectId,
      ref: 'Group',
      default: undefined,
    },
    groupName: {
      type: String,
      trim: true,
      default: undefined,
    },
    gradeLevel: {
      type: String,
      enum: [...Object.values(GradeLevel), null],
      required: false,
      default: null,
    },
    title: {
      type: String,
      trim: true,
      default: undefined,
    },
    body: {
      type: String,
      required: false,
      default: '',
      trim: true,
    },
    attachments: {
      type: [
        {
          kind: { type: String, enum: ['PDF', 'IMAGE', 'AUDIO'], required: true },
          key: { type: String, required: true },
          mime: { type: String, required: true },
          sizeBytes: { type: Number, required: true, min: 0 },
          fileName: { type: String, trim: true },
          durationSec: { type: Number, min: 0 },
          width: { type: Number, min: 0 },
          height: { type: Number, min: 0 },
          transcodingStatus: {
            type: String,
            enum: ['READY', 'PROCESSING', 'FAILED'],
            default: 'READY',
          },
        },
      ],
      default: [],
    },
    hasAttachments: {
      type: Boolean,
      default: false,
      index: true,
    },
    clientRequestId: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['SENDING', 'SENT', 'FAILED'],
      default: 'SENDING',
      required: true,
    },
    targetStudentCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    reachedParentCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    pushSentCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

// Index 1: Fast retrieval of teacher's or center's message history sorted by date
teacherMessageSchema.index({ teacherId: 1, createdAt: -1 });
teacherMessageSchema.index({ centerId: 1, createdAt: -1 });

// Index 2: Idempotency guarantee per teacher / center
teacherMessageSchema.index({ teacherId: 1, centerId: 1, clientRequestId: 1 }, { unique: true });

export const TeacherMessageModel: Model<ITeacherMessageDocument> =
  mongoose.model<ITeacherMessageDocument>('TeacherMessage', teacherMessageSchema);

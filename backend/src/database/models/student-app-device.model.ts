import mongoose, { Schema, Model, Document } from 'mongoose';

export interface IStudentAppDeviceDocument extends Document {
  primaryStudentId: mongoose.Types.ObjectId;
  studentIds: mongoose.Types.ObjectId[];
  studentPhone?: string;
  deviceId: string;
  fcmToken?: string | null;
  platform: 'ios' | 'android' | 'web';
  refreshTokenHash: string;
  appVersion?: string;
  isActive: boolean;
  lastSeenAt: Date;
  lastTokenRotationAt: Date;
  revokedAt?: Date | null;
  revokedReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const studentAppDeviceSchema = new Schema<IStudentAppDeviceDocument>(
  {
    primaryStudentId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    studentIds: {
      type: [Schema.Types.ObjectId],
      required: true,
      default: [],
      index: true,
    },
    studentPhone: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    deviceId: {
      type: String,
      required: true,
      index: true,
    },
    fcmToken: {
      type: String,
      default: null,
      index: true,
    },
    platform: {
      type: String,
      enum: ['ios', 'android', 'web'],
      required: true,
      default: 'android',
    },
    refreshTokenHash: {
      type: String,
      required: true,
    },
    appVersion: String,
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
    lastTokenRotationAt: {
      type: Date,
      default: Date.now,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokedReason: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Fast lookup for active device session
studentAppDeviceSchema.index({ deviceId: 1, isActive: 1 });
// Fast multicast push lookup by studentId
studentAppDeviceSchema.index({ studentIds: 1, isActive: 1 });

export const StudentAppDeviceModel: Model<IStudentAppDeviceDocument> =
  mongoose.models.StudentAppDevice ||
  mongoose.model<IStudentAppDeviceDocument>('StudentAppDevice', studentAppDeviceSchema);

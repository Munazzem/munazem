import mongoose, { Schema, Model, Document } from 'mongoose';

export interface IMessageReadDocument extends Document {
  messageId: mongoose.Types.ObjectId;
  readerType: 'STUDENT' | 'PARENT';
  readerId: mongoose.Types.ObjectId;
  readAt: Date;
}

const messageReadSchema = new Schema<IMessageReadDocument>(
  {
    messageId: {
      type: Schema.Types.ObjectId,
      ref: 'TeacherMessage',
      required: true,
      index: true,
    },
    readerType: {
      type: String,
      enum: ['STUDENT', 'PARENT'],
      required: true,
    },
    readerId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    readAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: false }
);

messageReadSchema.index(
  { messageId: 1, readerType: 1, readerId: 1 },
  { unique: true }
);

export const MessageReadModel: Model<IMessageReadDocument> =
  mongoose.models.MessageRead ||
  mongoose.model<IMessageReadDocument>('MessageRead', messageReadSchema);

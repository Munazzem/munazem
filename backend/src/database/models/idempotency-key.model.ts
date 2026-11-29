import mongoose, { Schema, type Document } from 'mongoose';

export interface IIdempotencyKey extends Document {
    key: string;
    scopeKey: string;
    method: string;
    path: string;
    status: 'IN_PROGRESS' | 'COMPLETED';
    statusCode?: number;
    responseBody?: any;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const idempotencyKeySchema = new Schema<IIdempotencyKey>(
    {
        key: { type: String, required: true, trim: true, maxlength: 160 },
        scopeKey: { type: String, required: true, trim: true, maxlength: 120 },
        method: { type: String, required: true, uppercase: true },
        path: { type: String, required: true },
        status: {
            type: String,
            enum: ['IN_PROGRESS', 'COMPLETED'],
            default: 'IN_PROGRESS',
        },
        statusCode: { type: Number },
        responseBody: { type: Schema.Types.Mixed },
        expiresAt: {
            type: Date,
            required: true,
            default: () => new Date(Date.now() + 24 * 60 * 60 * 1000), // 24h TTL
        },
    },
    { timestamps: true }
);

idempotencyKeySchema.index({ key: 1, scopeKey: 1 }, { unique: true });
idempotencyKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IdempotencyKeyModel: mongoose.Model<IIdempotencyKey> =
    (mongoose.models.IdempotencyKey as mongoose.Model<IIdempotencyKey>) ||
    mongoose.model<IIdempotencyKey>('IdempotencyKey', idempotencyKeySchema);

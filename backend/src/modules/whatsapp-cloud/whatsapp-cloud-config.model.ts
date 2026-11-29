import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface IWhatsAppCloudConfig extends Document {
    teacherId: Types.ObjectId;
    /** Controlled exclusively by Super Admin */
    enabledByAdmin: boolean;
    enabledAt?: Date | null;
    enabledBy?: Types.ObjectId | null;
    /** Teacher's own Meta WhatsApp Cloud API credentials (BYOK) */
    isConfigured: boolean;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    displayPhoneNumber?: string | null;
    verifiedName?: string | null;
    /** AES-256-GCM encrypted Meta System User Access Token */
    encryptedAccessToken?: string | null;
    defaultTemplateLanguage: string;
    lastVerifiedAt?: Date | null;
    lastError?: string | null;
    stats: {
        totalSent: number;
        totalFailed: number;
        lastSentAt?: Date | null;
    };
    createdAt: Date;
    updatedAt: Date;
}

const whatsAppCloudConfigSchema = new Schema<IWhatsAppCloudConfig>(
    {
        teacherId: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            unique: true,
            index: true,
        },
        enabledByAdmin: {
            type: Boolean,
            default: false,
            index: true,
        },
        enabledAt: {
            type: Date,
            default: null,
        },
        enabledBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        isConfigured: {
            type: Boolean,
            default: false,
        },
        phoneNumberId: {
            type: String,
            trim: true,
            default: null,
            index: true,
        },
        wabaId: {
            type: String,
            trim: true,
            default: null,
        },
        displayPhoneNumber: {
            type: String,
            trim: true,
            default: null,
        },
        verifiedName: {
            type: String,
            trim: true,
            default: null,
        },
        encryptedAccessToken: {
            type: String,
            default: null,
            select: false,
        },
        defaultTemplateLanguage: {
            type: String,
            default: 'ar',
            trim: true,
        },
        lastVerifiedAt: {
            type: Date,
            default: null,
        },
        lastError: {
            type: String,
            default: null,
        },
        stats: {
            totalSent: { type: Number, default: 0 },
            totalFailed: { type: Number, default: 0 },
            lastSentAt: { type: Date, default: null },
        },
    },
    {
        timestamps: true,
        collection: 'whatsapp_cloud_configs',
    },
);

export const WhatsAppCloudConfigModel: mongoose.Model<IWhatsAppCloudConfig> =
    (mongoose.models.WhatsAppCloudConfig as mongoose.Model<IWhatsAppCloudConfig> | undefined) ??
    mongoose.model<IWhatsAppCloudConfig>('WhatsAppCloudConfig', whatsAppCloudConfigSchema);

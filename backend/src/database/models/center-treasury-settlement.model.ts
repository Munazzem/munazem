import mongoose, { Schema, Model, Document, Types } from 'mongoose';

export interface ICenterTreasurySettlement {
    centerId: Types.ObjectId;
    assistantId: Types.ObjectId;
    receivedBy: Types.ObjectId;
    expectedAmount: number;
    deliveredAmount: number;
    differenceAmount: number;
    paymentMethod: 'CASH' | 'INSTAPAY' | 'VODAFONE_CASH' | 'BANK_TRANSFER' | 'MIXED';
    notes?: string;
    settledAt: Date;
    createdAt?: Date;
    updatedAt?: Date;
}

export interface ICenterTreasurySettlementDocument extends ICenterTreasurySettlement, Document {}

const centerTreasurySettlementSchema = new Schema<ICenterTreasurySettlementDocument>(
    {
        centerId: {
            type: Schema.Types.ObjectId,
            ref: 'Center',
            required: true,
            index: true,
        },
        assistantId: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
        receivedBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        expectedAmount: {
            type: Number,
            required: true,
            default: 0,
        },
        deliveredAmount: {
            type: Number,
            required: true,
            min: 0,
        },
        differenceAmount: {
            type: Number,
            required: true,
            default: 0,
        },
        paymentMethod: {
            type: String,
            enum: ['CASH', 'INSTAPAY', 'VODAFONE_CASH', 'BANK_TRANSFER', 'MIXED'],
            default: 'CASH',
        },
        notes: {
            type: String,
            default: '',
        },
        settledAt: {
            type: Date,
            default: Date.now,
            index: true,
        },
    },
    { timestamps: true }
);

centerTreasurySettlementSchema.index({ centerId: 1, assistantId: 1, settledAt: -1 });

export const CenterTreasurySettlementModel: Model<ICenterTreasurySettlementDocument> =
    mongoose.models.CenterTreasurySettlement ||
    mongoose.model<ICenterTreasurySettlementDocument>('CenterTreasurySettlement', centerTreasurySettlementSchema);

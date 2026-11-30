import mongoose, { Schema, Model } from "mongoose";
import type { IUserDocument } from "../../types/user.types.js";
import { UserRole, TeacherStage, CenterSupervisorType } from "../../common/enums/enum.service.js";

const userSchema = new Schema<IUserDocument>(
    {
        name: {
            type: String,
            required: [true, "الاسم مطلوب"],
            trim: true,
        },
        email: {
            type: String,
            required: false,
            unique: true,
            sparse: true,
            index: true,
        },
        phone: {
            type: String,
            required: [true, "رقم الهاتف مطلوب"],
            unique: true,
            index: true,
        },
        password: {
            type: String,
            required: [true, "كلمة المرور مطلوبة"],
            minlength: [6, "كلمة المرور يجب أن تكون 6 أحرف على الأقل"],
            select: false,
        },
        role: {
            type: String,
            enum: Object.values(UserRole),
            default: UserRole.teacher,
        },
        teacherId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            default: null,
            index: true,
        },
        // stages — required for teachers: determines allowed grade levels (PRIMARY, PREPARATORY, SECONDARY)
        stages: {
            type:    [String],
            enum:    Object.values(TeacherStage),
            default: [],
        },
        // Monthly salary — only relevant for assistants
        salary: {
            type:    Number,
            default: null,
            min:     0,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        centerName: {
            type: String,
            trim: true,
        },
        logoUrl: {
            type: String,
        },
        // ── Card design template (teacher only) ──────────────────────────────
        cardTemplate: {
            frontImageUrl:  { type: String, default: null },
            backImageUrl:   { type: String, default: null },
            qrX:            { type: Number, default: 50 },
            qrY:            { type: Number, default: 70 },
            qrSize:         { type: Number, default: 25 },
            showQrBg:       { type: Boolean, default: true },
            showCardNumber: { type: Boolean, default: true },
        },

        // Assistant permissions configuration for the teacher (defaults to FULL - مساعد شامل)
        assistantPermissions: {
            canTakeAttendance:    { type: Boolean, default: true },
            canEditAttendance:    { type: Boolean, default: true },
            canViewAttendance:    { type: Boolean, default: true },
            canManageSessions:    { type: Boolean, default: true },
            canRecordPayments:    { type: Boolean, default: true },
            canViewFinancials:    { type: Boolean, default: true },
            canManageStudents:    { type: Boolean, default: true },
            canManageGroups:      { type: Boolean, default: true },
            canCreateExams:       { type: Boolean, default: true },
            canGradeExams:        { type: Boolean, default: true },
            canManageNotebooks:   { type: Boolean, default: true },
            canSendNotifications: { type: Boolean, default: true },
            canManageInquiries:   { type: Boolean, default: false },
        },
        assistantType: {
            type: String,
            enum: ['ATTENDANCE', 'FINANCIAL', 'ACADEMIC', 'FULL', 'CUSTOM', null],
            default: 'FULL',
        },
        assistantsAccessEnabled: {
            type: Boolean,
            default: true,
        },
        // ── WhatsApp multi-tenant fields (teacher only) ──────────────────
        whatsappQr: {
            type: String,
            default: null,
        },
        whatsappStatus: {
            type: String,
            enum: ['disconnected', 'pending', 'connected'],
            default: 'disconnected',
        },
        subject: {
            type: String,
            trim: true,
            default: '',
        },
        features: {
            homeworkTracking: { type: Boolean, default: false },
            studentFilesEnabled: { type: Boolean, default: false },
        },
        // ── Cloudflare R2 Media Storage Usage (open for teachers, tracked for Super Admin) ─
        storageUsage: {
            totalBytes: { type: Number, default: 0, min: 0 },
            pdfCount:   { type: Number, default: 0, min: 0 },
            imageCount: { type: Number, default: 0, min: 0 },
            audioCount: { type: Number, default: 0, min: 0 },
        },
        // ── Center-specific fields (centerOwner & centerSupervisor only) ──────
        centerId: {
            type: Schema.Types.ObjectId,
            ref: 'Center',
            default: null,
            index: true,
        },
        supervisorType: {
            type: String,
            enum: [...Object.values(CenterSupervisorType), null],
            default: null,
        },
        supervisorPermissions: {
            // Financial
            canViewFinancials:           { type: Boolean, default: false },
            canViewOwnTreasury:          { type: Boolean, default: true },
            canViewAllFinancials:        { type: Boolean, default: false },
            canRecordPayments:           { type: Boolean, default: false },
            canManageExpenses:           { type: Boolean, default: false },
            canEditDeleteTransactions:   { type: Boolean, default: false },
            canApplyDiscounts:           { type: Boolean, default: false },
            canViewReports:              { type: Boolean, default: false },
            // Attendance
            canTakeAttendance:           { type: Boolean, default: false },
            canEditAttendance:           { type: Boolean, default: false },
            canViewAttendance:           { type: Boolean, default: false },
            canCloseSession:             { type: Boolean, default: true },
            // Management & Affairs
            canManageStudents:           { type: Boolean, default: false },
            canManageAffairs:            { type: Boolean, default: false },
            canWaiveDebt:                { type: Boolean, default: false },
            canManageTeachers:           { type: Boolean, default: false },
            canManagePackages:           { type: Boolean, default: false },
            canCreateExams:              { type: Boolean, default: false },
            canSendNotifications:        { type: Boolean, default: false },
        },
    },
    {
        timestamps: true,
    },
);

userSchema.index({ teacherId: 1, role: 1, isActive: 1 });
userSchema.index({ centerId: 1, role: 1, isActive: 1 });

export const UserModel: Model<IUserDocument> =
    mongoose.models.User || mongoose.model<IUserDocument>("User", userSchema);

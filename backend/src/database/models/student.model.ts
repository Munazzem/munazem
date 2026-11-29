import mongoose, { Schema, Model } from 'mongoose';
import type { IStudent } from '../../types/student.types.js'
import { GradeLevel } from '../../common/enums/enum.service.js';

const studentSchema = new Schema<IStudent>({
    studentName: { 
        type: String, 
        required: [true, 'اسم الطالب مطلوب'],
        trim: true
    },
    parentName: { 
        type: String, 
        required: [true, 'اسم ولي الأمر مطلوب'],
        trim: true
    },
    studentPhone: { 
        type: String 
    },
    parentPhone: { 
        type: String 
    },
    gradeLevel: { 
        type: String, 
        enum: Object.values(GradeLevel),
        required: [true, 'المرحلة الدراسية مطلوبة'] 
    },
    studentCode: { 
        type: String, 
        required: [true, 'كود الطالب مطلوب'],
        index: true 
    },
    barcode: { 
        type: String, 
        unique: true, 
        sparse: true, // sparse allows multiple null values if barcodes are generated later
        index: true 
    },
    groupId: { 
        type: Schema.Types.ObjectId, 
        ref: 'Group', 
        required: [true, 'يجب تحديد المجموعة للطالب'],
        index: true
    },
    teacherId: { 
        type: Schema.Types.ObjectId, 
        ref: 'User', 
        required: true,
        index: true
    },
    isActive: {
        type: Boolean,
        default: true
    },
    monthlySessionsQuota: {
        type: Number,
        default: 8
    },
    excusedUntil: {
        type: Date,
        default: null
    },
    excusedSessionsCount: {
        type: Number,
        default: 0
    },
    remainingSessions: {
        type: Number,
        default: 0  // 0 = no active cycle; set to cycleCapacity when cycle starts
    },
    cycleStartedAt: {
        type: Date,
        default: null  // null = no active cycle yet
    },
    cycleCapacity: {
        type: Number,
        default: null  // frozen from group.schedule.length * 4 at cycle start
    },
    cycleNumber: {
        type: Number,
        default: 0  // incremented each time a cycle completes
    },
    totalDebt: {
        type: Number,
        default: 0
    },
    consecutiveAbsences: {
        type: Number,
        default: 0
    },
    groupAssignedAt: {
        type: Date,
        default: Date.now
    },
    // ── Center field (null for regular teacher students) ──
    centerId: {
        type: Schema.Types.ObjectId,
        ref: 'Center',
        default: null,
        index: true,
    },
    // ── Soft Delete fields ──
    deletedAt: {
        type: Date,
        default: null,
        index: true,
    },
    deletedBy: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        default: null,
    },
}, {
    timestamps: true
});

// Compound index for phone lookups — only indexes documents that actually have a studentPhone
studentSchema.index({ studentPhone: 1, teacherId: 1 }, {
    unique: false,
    name: 'idx_student_phone_teacher_v3',
    partialFilterExpression: { studentPhone: { $type: 'string' } }
});
// Ensure student code is unique per teacher system
studentSchema.index({ studentCode: 1, teacherId: 1 }, { unique: true });

// Fast queries: fetching active students in a specific group for a teacher
studentSchema.index({ groupId: 1, teacherId: 1, isActive: 1 });
// Fast queries: listing soft-deleted students for a teacher (trash)
studentSchema.index({ teacherId: 1, deletedAt: -1 });

// ── Soft-Delete Query Middleware ──────────────────────────────────────────────
// Automatically exclude soft-deleted students (deletedAt != null) from all
// standard queries unless caller explicitly filters by `deletedAt` or passes
// `{ includeDeleted: true }` in query options.
function excludeDeletedStudents(this: mongoose.Query<any, any>) {
    const opts = this.getOptions() as Record<string, unknown>;
    if (opts?.includeDeleted) return;
    const filter = this.getFilter();
    if (filter.deletedAt === undefined) {
        this.where({ deletedAt: null });
    }
}

studentSchema.pre('find', excludeDeletedStudents);
studentSchema.pre('findOne', excludeDeletedStudents);
studentSchema.pre('countDocuments', excludeDeletedStudents);
studentSchema.pre('findOneAndUpdate', excludeDeletedStudents);

studentSchema.pre('aggregate', function () {
    const opts = (this as any).options || {};
    if (opts.includeDeleted) return;
    const pipeline = this.pipeline();
    const firstStage = pipeline[0];
    if (firstStage && '$match' in firstStage && firstStage.$match && 'deletedAt' in firstStage.$match) {
        return;
    }
    if (firstStage && ('$geoNear' in firstStage || '$search' in firstStage)) {
        return;
    }
    pipeline.unshift({ $match: { deletedAt: null } });
});

export const StudentModel: Model<IStudent> = mongoose.model<IStudent>('Student', studentSchema);

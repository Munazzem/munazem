import crypto from 'crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { StudentAppDeviceModel } from '../../database/models/student-app-device.model.js';
import { StudentModel } from '../../database/models/student.model.js';
import { CenterStudentModel } from '../../database/models/center-student.model.js';
import { TokenUtil } from '../../common/utils/token.util.js';
import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '../../common/utils/response/error.responce.js';
import {
  ParentAuthService,
  normalizePhone,
  getPhoneSearchFilter,
} from '../parent/parent-auth.service.js';
import type { IStudentJwtPayload } from '../../types/parent.types.js';

const MAX_ACTIVE_DEVICES_PER_STUDENT = 2;

export class StudentAuthService {
  /**
   * Collect all Student & CenterStudent IDs belonging to the same student
   * (always includes scannedStudent._id; if studentPhone exists, merges matching records)
   */
  private static async collectLinkedStudentIds(scannedStudent: any): Promise<string[]> {
    const idSet = new Set<string>([scannedStudent._id.toString()]);
    const rawStudentPhone = (scannedStudent.studentPhone || '').trim();
    const normalized = normalizePhone(rawStudentPhone);

    if (normalized && normalized.length >= 10) {
      const phoneFilter = getPhoneSearchFilter(rawStudentPhone);
      // Match strictly on studentPhone (NOT parentPhone, so siblings aren't merged!)
      const studentOnlyOr = (phoneFilter.$or || []).filter((cond: any) => 'studentPhone' in cond);
      if (studentOnlyOr.length > 0) {
        const [teacherStudents, centerStudents] = await Promise.all([
          StudentModel.find({ $or: studentOnlyOr, isActive: { $ne: false } })
            .select('_id')
            .lean(),
          CenterStudentModel.find({ $or: studentOnlyOr, isActive: { $ne: false } })
            .select('_id')
            .lean(),
        ]);

        teacherStudents.forEach((s) => idSet.add(s._id.toString()));
        centerStudents.forEach((s) => idSet.add(s._id.toString()));
      }
    }

    return Array.from(idSet);
  }

  /**
   * Enforce max 2 active devices per student (revoke oldest sessions)
   */
  private static async enforceMaxDevices(studentObjectIds: mongoose.Types.ObjectId[], currentDeviceId: string) {
    const activeDevices = await StudentAppDeviceModel.find({
      studentIds: { $in: studentObjectIds },
      isActive: true,
      deviceId: { $ne: currentDeviceId },
    })
      .sort({ lastSeenAt: -1 })
      .lean();

    // Keep at most (MAX - 1) other devices so adding currentDeviceId stays <= MAX
    const devicesToRevoke = activeDevices.slice(MAX_ACTIVE_DEVICES_PER_STUDENT - 1);
    if (devicesToRevoke.length > 0) {
      await StudentAppDeviceModel.updateMany(
        { _id: { $in: devicesToRevoke.map((d) => d._id) } },
        {
          $set: {
            isActive: false,
            fcmToken: null,
            revokedAt: new Date(),
            revokedReason: 'MAX_DEVICES_EXCEEDED',
          },
        }
      );
    }
  }

  /**
   * Student Scan-Only Login (Card / Barcode / Student Code)
   */
  static async loginByBarcode(dto: {
    barcode: string;
    deviceId: string;
    platform?: 'ios' | 'android' | 'web';
  }) {
    const { barcode, deviceId } = dto;
    const platform = dto.platform || 'android';

    if (!barcode || !barcode.trim()) {
      throw BadRequestException({ message: 'يرجى مسح كارت الطالب أو إدخال الكود' });
    }

    const scannedStudent = await ParentAuthService.resolveStudent(barcode);
    if (!scannedStudent) {
      throw NotFoundException({ message: 'الكارت غير مسجل، يرجى مراجعة المعلم أو السنتر' });
    }

    if ((scannedStudent as any).isActive === false) {
      throw UnauthorizedException({ message: 'حساب هذا الطالب غير نشط حالياً' });
    }

    const studentIds = await StudentAuthService.collectLinkedStudentIds(scannedStudent);
    const studentObjectIds = studentIds.map((id) => new mongoose.Types.ObjectId(id));
    const primaryStudentId = scannedStudent._id.toString();
    const normalizedStudentPhone = normalizePhone((scannedStudent as any).studentPhone || '');

    // Enforce max devices before activating this session
    await StudentAuthService.enforceMaxDevices(studentObjectIds, deviceId);

    const payload: IStudentJwtPayload = {
      role: 'student',
      primaryStudentId,
      studentIds,
      deviceId,
      isActive: true,
    };

    const accessToken = TokenUtil.generateAccessToken(payload as any, '30d');
    const rawRefreshToken = crypto.randomUUID() + '.' + crypto.randomUUID();
    const refreshTokenHash = await bcrypt.hash(rawRefreshToken, 10);

    await StudentAppDeviceModel.findOneAndUpdate(
      { deviceId },
      {
        $set: {
          primaryStudentId: new mongoose.Types.ObjectId(primaryStudentId),
          studentIds: studentObjectIds,
          studentPhone: normalizedStudentPhone,
          platform,
          refreshTokenHash,
          isActive: true,
          lastSeenAt: new Date(),
          lastTokenRotationAt: new Date(),
          revokedAt: null,
          revokedReason: null,
        },
      },
      { upsert: true, new: true }
    );

    return {
      role: 'student' as const,
      student: {
        id: primaryStudentId,
        name: (scannedStudent as any).studentName,
        studentCode: (scannedStudent as any).studentCode || '',
        gradeLevel: (scannedStudent as any).gradeLevel || '',
        studentIds,
      },
      token: accessToken,
      refreshToken: rawRefreshToken,
    };
  }

  /**
   * Add another teacher's card to an already-logged-in student session ("مدرسيني")
   */
  static async addCard(dto: {
    deviceId: string;
    currentStudentIds: string[];
    primaryStudentId: string;
    barcode: string;
  }) {
    const { deviceId, barcode } = dto;
    if (!barcode || !barcode.trim()) {
      throw BadRequestException({ message: 'يرجى مسح كارت المدرس أو إدخال الكود' });
    }

    const scannedStudent = await ParentAuthService.resolveStudent(barcode);
    if (!scannedStudent) {
      throw NotFoundException({ message: 'الكارت غير مسجل، يرجى مراجعة المعلم' });
    }

    if ((scannedStudent as any).isActive === false) {
      throw BadRequestException({ message: 'حساب هذا الطالب غير نشط حالياً' });
    }

    const device = await StudentAppDeviceModel.findOne({ deviceId, isActive: true });
    if (!device) {
      throw UnauthorizedException({ message: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول' });
    }

    const existingIds = new Set<string>([
      ...dto.currentStudentIds,
      ...device.studentIds.map((id) => id.toString()),
    ]);
    const newIds = await StudentAuthService.collectLinkedStudentIds(scannedStudent);
    newIds.forEach((id) => existingIds.add(id));

    const mergedIds = Array.from(existingIds);
    device.studentIds = mergedIds.map((id) => new mongoose.Types.ObjectId(id));
    device.lastSeenAt = new Date();
    await device.save();

    const payload: IStudentJwtPayload = {
      role: 'student',
      primaryStudentId: device.primaryStudentId.toString(),
      studentIds: mergedIds,
      deviceId,
      isActive: true,
    };

    const accessToken = TokenUtil.generateAccessToken(payload as any, '30d');

    return {
      addedStudentId: scannedStudent._id.toString(),
      studentName: (scannedStudent as any).studentName,
      studentIds: mergedIds,
      token: accessToken,
    };
  }

  /**
   * Refresh Student Session Token
   */
  static async refreshSession(dto: { refreshToken: string; deviceId: string }) {
    const { refreshToken, deviceId } = dto;
    if (!refreshToken || !deviceId) {
      throw UnauthorizedException({ message: 'بيانات الجلسة غير مكتملة' });
    }

    const device = await StudentAppDeviceModel.findOne({ deviceId, isActive: true });
    if (!device) {
      throw UnauthorizedException({ message: 'الجلسة غير صالحة أو تم تسجيل الخروج' });
    }

    const isMatch = await bcrypt.compare(refreshToken, device.refreshTokenHash);
    if (!isMatch) {
      throw UnauthorizedException({ message: 'رمز التجديد غير صالح' });
    }

    const studentIds = device.studentIds.map((id) => id.toString());
    const payload: IStudentJwtPayload = {
      role: 'student',
      primaryStudentId: device.primaryStudentId.toString(),
      studentIds,
      deviceId,
      isActive: true,
    };

    const newAccessToken = TokenUtil.generateAccessToken(payload as any, '30d');
    const newRawRefreshToken = crypto.randomUUID() + '.' + crypto.randomUUID();
    device.refreshTokenHash = await bcrypt.hash(newRawRefreshToken, 10);
    device.lastTokenRotationAt = new Date();
    device.lastSeenAt = new Date();
    await device.save();

    return {
      token: newAccessToken,
      refreshToken: newRawRefreshToken,
    };
  }

  /**
   * Student Device Logout
   */
  static async logoutDevice(deviceId: string) {
    await StudentAppDeviceModel.updateOne(
      { deviceId },
      {
        $set: {
          isActive: false,
          fcmToken: null,
          revokedAt: new Date(),
          revokedReason: 'LOGOUT',
        },
      }
    );
  }

  /**
   * Register / Unregister Push Token for Student Device
   */
  static async registerPushToken(
    deviceId: string,
    fcmToken: string,
    platform?: 'ios' | 'android' | 'web'
  ) {
    await StudentAppDeviceModel.updateOne(
      { deviceId, isActive: true },
      {
        $set: {
          fcmToken,
          ...(platform ? { platform } : {}),
          lastSeenAt: new Date(),
        },
      }
    );
  }

  static async unregisterPushToken(deviceId: string) {
    await StudentAppDeviceModel.updateOne(
      { deviceId },
      {
        $set: {
          fcmToken: null,
          lastSeenAt: new Date(),
        },
      }
    );
  }

  /**
   * Revoke all student app sessions when a student's card is replaced or disabled
   */
  static async revokeDevicesForStudent(studentId: string, reason = 'CARD_REPLACED') {
    if (!mongoose.Types.ObjectId.isValid(studentId)) return;
    await StudentAppDeviceModel.updateMany(
      {
        studentIds: new mongoose.Types.ObjectId(studentId),
        isActive: true,
      },
      {
        $set: {
          isActive: false,
          fcmToken: null,
          revokedAt: new Date(),
          revokedReason: reason,
        },
      }
    );
  }
}

import mongoose from 'mongoose';
import type { Request, Response, NextFunction } from 'express';
import {
  UnauthorizedException,
  ForbiddenException,
} from '../common/utils/response/error.responce.js';
import { TokenUtil } from '../common/utils/token.util.js';
import type { IParentJwtPayload, IStudentJwtPayload, IAppUserScope } from '../types/parent.types.js';
import { ParentModel } from '../database/models/parent.model.js';
import { ParentStudentModel } from '../database/models/parent-student.model.js';
import { ParentDeviceModel } from '../database/models/parent-device.model.js';
import { StudentAppDeviceModel } from '../database/models/student-app-device.model.js';
import { StudentModel } from '../database/models/student.model.js';
import { CenterStudentModel } from '../database/models/center-student.model.js';

const SLIDING_THRESHOLD_SECONDS = 15 * 60; // 15 minutes

export interface AuthenticatedParentRequest extends Request {
  parent: IParentJwtPayload;
}

export interface AuthenticatedAppUserRequest extends Request {
  parent?: IParentJwtPayload;
  studentUser?: IStudentJwtPayload;
  appScope: IAppUserScope;
}

export const authenticateParent = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    let token = '';

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1] as string;
    } else if (req.query.token && typeof req.query.token === 'string') {
      token = req.query.token;
    }

    if (!token) {
      throw UnauthorizedException({
        message: 'الرجاء تسجيل الدخول للوصول إلى هذا المسار',
      });
    }

    const payload = TokenUtil.verifyAccessToken(token) as any as IParentJwtPayload;

    if (payload.role !== 'parent') {
      throw ForbiddenException({
        message: 'غير مصرح لك بالوصول إلى مسارات ولي الأمر',
      });
    }

    if (!payload.isActive) {
      throw UnauthorizedException({
        message: 'تم إيقاف هذا الحساب، يرجى مراجعة إدارة المنصة',
      });
    }

    // Optional quick check on device status
    const deviceId = req.headers['x-device-id'] as string || payload.deviceId;
    if (deviceId) {
      const activeDevice = await ParentDeviceModel.findOne({
        parentId: payload.parentId,
        deviceId,
        isActive: true,
      }).lean();

      if (!activeDevice) {
        throw UnauthorizedException({
          message: 'انتهت صلاحية جلسة هذا الجهاز، يرجى إعادة تسجيل الدخول',
        });
      }
    }

    // Attach to request
    (req as any).parent = payload;

    // Sliding Token: Issue fresh token if close to expiry
    if (payload.exp) {
      const secondsLeft = payload.exp - Math.floor(Date.now() / 1000);
      if (secondsLeft < SLIDING_THRESHOLD_SECONDS) {
        const { iat, exp, ...cleanPayload } = payload;
        const freshToken = TokenUtil.generateAccessToken(cleanPayload as any);
        res.setHeader('X-New-Token', freshToken);
      }
    }

    next();
  } catch (error: any) {
    if (error instanceof Error && error.message.includes('jwt')) {
      next(UnauthorizedException({ message: 'توثيق غير صالح أو منتهي الصلاحية' }));
    } else {
      next(error);
    }
  }
};

/**
 * IDOR Prevention Guard: Verifies that the authenticated parent has an ACTIVE link to studentId
 */
export async function assertParentStudentAccess(
  parentId: string,
  studentId: string
): Promise<void> {
  const hasAccess = await ParentStudentModel.exists({
    parentId: new mongoose.Types.ObjectId(parentId),
    studentId: new mongoose.Types.ObjectId(studentId),
    status: 'ACTIVE',
  });

  if (hasAccess) return;

  // Auto-healing fallback: Check if parent exists and phone matches this student
  const [parent, student, centerStudent] = await Promise.all([
    ParentModel.findById(parentId).lean(),
    StudentModel.findById(studentId).lean(),
    CenterStudentModel.findById(studentId).lean(),
  ]);

  if (parent && parent.phone) {
    const parentDigits = parent.phone.replace(/\D/g, '').slice(-10);

    if (student) {
      const studentParentDigits = (student.parentPhone || '').replace(/\D/g, '').slice(-10);
      const studentDigits = (student.studentPhone || '').replace(/\D/g, '').slice(-10);

      if (
        (parentDigits && studentParentDigits && parentDigits === studentParentDigits) ||
        (parentDigits && studentDigits && parentDigits === studentDigits)
      ) {
        await ParentStudentModel.findOneAndUpdate(
          { parentId: parent._id, studentId: student._id },
          {
            $set: {
              studentModelType: 'Student',
              status: 'ACTIVE',
              verifiedVia: 'AUTO_CONFIRMED',
              linkedAt: new Date(),
            },
          },
          { upsert: true }
        );
        return;
      }
    } else if (centerStudent) {
      const centerParentDigits = (centerStudent.parentPhone || '').replace(/\D/g, '').slice(-10);
      const centerStudentDigits = (centerStudent.studentPhone || '').replace(/\D/g, '').slice(-10);

      if (
        (parentDigits && centerParentDigits && parentDigits === centerParentDigits) ||
        (parentDigits && centerStudentDigits && parentDigits === centerStudentDigits)
      ) {
        await ParentStudentModel.findOneAndUpdate(
          { parentId: parent._id, studentId: centerStudent._id },
          {
            $set: {
              studentModelType: 'CenterStudent',
              centerStudentId: centerStudent._id,
              centerId: centerStudent.centerId,
              status: 'ACTIVE',
              verifiedVia: 'AUTO_CONFIRMED',
              linkedAt: new Date(),
            },
          },
          { upsert: true }
        );
        return;
      }
    }
  }

  throw ForbiddenException({
    message: 'غير مصرح لك بالوصول إلى بيانات هذا الطالب',
  });
}

/**
 * Unified App Auth Middleware: accepts both Parent JWT and Student JWT.
 * Preserves req.parent for 100% backward compatibility with parent flows.
 */
export const authenticateAppUser = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    let token = '';

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1] as string;
    } else if (req.query.token && typeof req.query.token === 'string') {
      token = req.query.token;
    }

    if (!token) {
      throw UnauthorizedException({
        message: 'الرجاء تسجيل الدخول للوصول إلى هذا المسار',
      });
    }

    const payload = TokenUtil.verifyAccessToken(token) as any;

    if (payload.role === 'parent') {
      const parentPayload = payload as IParentJwtPayload;
      if (!parentPayload.isActive) {
        throw UnauthorizedException({
          message: 'تم إيقاف هذا الحساب، يرجى مراجعة إدارة المنصة',
        });
      }

      const deviceId = (req.headers['x-device-id'] as string) || parentPayload.deviceId;
      if (deviceId) {
        const activeDevice = await ParentDeviceModel.findOne({
          parentId: parentPayload.parentId,
          deviceId,
          isActive: true,
        }).lean();

        if (!activeDevice) {
          throw UnauthorizedException({
            message: 'انتهت صلاحية جلسة هذا الجهاز، يرجى إعادة تسجيل الدخول',
          });
        }
      }

      (req as any).parent = parentPayload;
      (req as any).appScope = {
        role: 'parent',
        parentId: parentPayload.parentId,
        deviceId: deviceId || parentPayload.deviceId,
      } satisfies IAppUserScope;
    } else if (payload.role === 'student') {
      const studentPayload = payload as IStudentJwtPayload;
      if (!studentPayload.isActive) {
        throw UnauthorizedException({
          message: 'تم إيقاف هذا الحساب، يرجى مراجعة المعلم',
        });
      }

      const deviceId = (req.headers['x-device-id'] as string) || studentPayload.deviceId;
      const activeDevice = await StudentAppDeviceModel.findOne({
        deviceId,
        isActive: true,
      }).lean();

      if (!activeDevice) {
        throw UnauthorizedException({
          message: 'انتهت صلاحية جلسة هذا الجهاز، يرجى إعادة مسح الكارت',
        });
      }

      // Always reflect latest linked studentIds from DB (e.g. after add-card)
      const latestStudentIds = activeDevice.studentIds.map((id) => id.toString());
      const mergedIds = Array.from(new Set([...(studentPayload.studentIds || []), ...latestStudentIds]));

      (req as any).studentUser = {
        ...studentPayload,
        studentIds: mergedIds,
      };
      (req as any).appScope = {
        role: 'student',
        primaryStudentId: activeDevice.primaryStudentId.toString(),
        studentIds: mergedIds,
        deviceId,
      } satisfies IAppUserScope;
    } else {
      throw ForbiddenException({
        message: 'غير مصرح لك بالوصول إلى هذا المسار',
      });
    }

    // Sliding Token: Issue fresh token if close to expiry
    if (payload.exp) {
      const secondsLeft = payload.exp - Math.floor(Date.now() / 1000);
      if (secondsLeft < SLIDING_THRESHOLD_SECONDS) {
        const { iat, exp, ...cleanPayload } = payload;
        const freshToken = TokenUtil.generateAccessToken(cleanPayload as any);
        res.setHeader('X-New-Token', freshToken);
      }
    }

    next();
  } catch (error: any) {
    if (error instanceof Error && error.message.includes('jwt')) {
      next(UnauthorizedException({ message: 'توثيق غير صالح أو منتهي الصلاحية' }));
    } else {
      next(error);
    }
  }
};

/**
 * Student-Only Guard (must run after authenticateAppUser or standalone)
 */
export const authenticateStudent = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  await authenticateAppUser(req, res, (err?: any) => {
    if (err) return next(err);
    const scope = (req as AuthenticatedAppUserRequest).appScope;
    if (!scope || scope.role !== 'student') {
      return next(
        ForbiddenException({ message: 'هذا المسار مخصص لحساب الطالب فقط' })
      );
    }
    next();
  });
};

/**
 * Unified IDOR Guard for both Parent and Student scopes
 */
export async function assertAppStudentAccess(
  scope: IAppUserScope,
  studentId: string
): Promise<void> {
  if (scope.role === 'parent') {
    if (!scope.parentId) {
      throw ForbiddenException({ message: 'غير مصرح لك بالوصول إلى بيانات هذا الطالب' });
    }
    return assertParentStudentAccess(scope.parentId, studentId);
  }

  // Student scope: strictly allowed ONLY to their own studentIds
  if (scope.studentIds && scope.studentIds.includes(studentId.toString())) {
    return;
  }

  throw ForbiddenException({
    message: 'غير مصرح لك بالوصول إلى بيانات هذا الطالب',
  });
}

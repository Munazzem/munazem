import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { StudentAuthService } from './student-auth.service.js';
import { MobileAppVersionService } from './mobile-app-version.service.js';
import { TeacherMessagesService } from '../teacher-messages/teacher-messages.service.js';
import { InquiriesService } from '../inquiries/inquiries.service.js';
import { SuccessResponse } from '../../common/utils/response/success.responce.js';
import { authenticateStudent } from '../../middlewares/parent-auth.middleware.js';
import type { AuthenticatedAppUserRequest } from '../../middlewares/parent-auth.middleware.js';
import { parentLoginRateLimiters } from '../../middlewares/rate-limit.middleware.js';

const studentAppRouter = Router();

// ─── Public Student Auth Routes ──────────────────────────────────────────────

// POST /student/auth/login — Scan-only card login
studentAppRouter.post(
  '/auth/login',
  ...parentLoginRateLimiters,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { barcode, deviceId, platform } = req.body;
      const data = await StudentAuthService.loginByBarcode({
        barcode,
        deviceId: deviceId || 'unknown_student_device',
        platform: platform || 'android',
      });
      return SuccessResponse({
        res,
        data,
        message: 'تم تسجيل دخول الطالب بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /student/auth/refresh
studentAppRouter.post(
  '/auth/refresh',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { refreshToken, deviceId } = req.body;
      const data = await StudentAuthService.refreshSession({
        refreshToken,
        deviceId,
      });
      return SuccessResponse({
        res,
        data,
        message: 'تم تجديد جلسة الطالب بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── Protected Student Routes ────────────────────────────────────────────────

// POST /student/auth/add-card — Link another teacher's card ("مدرسيني")
studentAppRouter.post(
  '/auth/add-card',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const { barcode } = req.body;
      const data = await StudentAuthService.addCard({
        deviceId: appReq.appScope.deviceId,
        currentStudentIds: appReq.appScope.studentIds || [],
        primaryStudentId: appReq.appScope.primaryStudentId || '',
        barcode,
      });
      return SuccessResponse({
        res,
        data,
        message: 'تمت إضافة كارت المدرس بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /student/auth/logout
studentAppRouter.post(
  '/auth/logout',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const deviceId = req.body?.deviceId || appReq.appScope.deviceId;
      await StudentAuthService.logoutDevice(deviceId);
      return SuccessResponse({
        res,
        message: 'تم تسجيل الخروج بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /student/device/token — Register Push Token
studentAppRouter.post(
  '/device/token',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const { fcmToken, platform } = req.body;
      const deviceId = req.body?.deviceId || appReq.appScope.deviceId;
      await StudentAuthService.registerPushToken(deviceId, fcmToken, platform);
      return SuccessResponse({
        res,
        message: 'تم تسجيل رمز الإشعارات بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// DELETE /student/device/token — Unregister Push Token
studentAppRouter.delete(
  '/device/token',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const deviceId =
        req.body?.deviceId ||
        (req.query?.deviceId as string) ||
        appReq.appScope.deviceId;
      await StudentAuthService.unregisterPushToken(deviceId);
      return SuccessResponse({
        res,
        message: 'تم إيقاف إشعارات الجهاز بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /student/messages — Separate feed for Student Messages (type=TEXT) & Files/Images/Voice (type=FILES)
studentAppRouter.get(
  '/messages',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const data = await TeacherMessagesService.getStudentFeed(
        appReq.appScope.studentIds || [],
        {
          ...(req.query.studentId ? { studentId: req.query.studentId as string } : {}),
          ...(req.query.type === 'TEXT' || req.query.type === 'FILES'
            ? { type: req.query.type }
            : {}),
          ...(req.query.kind === 'PDF' || req.query.kind === 'IMAGE' || req.query.kind === 'AUDIO'
            ? { kind: req.query.kind }
            : {}),
          page: req.query.page ? parseInt(req.query.page as string, 10) : 1,
          limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 20,
        }
      );
      return SuccessResponse({
        res,
        data,
        message: 'تم جلب رسائل وملفات الطالب بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /student/messages/:id/read — Mark message as read
studentAppRouter.post(
  '/messages/:id/read',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      await TeacherMessagesService.markStudentMessageRead(
        appReq.appScope.primaryStudentId || '',
        req.params.id as string
      );
      return SuccessResponse({
        res,
        message: 'تم تسجيل القراءة',
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /student/inquiries — Student's own inquiries (separated from Parent inquiries)
studentAppRouter.get(
  '/inquiries',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const data = await InquiriesService.getStudentInquiries(
        appReq.appScope.studentIds || [],
        {
          ...(req.query.studentId ? { studentId: req.query.studentId as string } : {}),
          page: req.query.page ? parseInt(req.query.page as string, 10) : 1,
          limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 20,
        }
      );
      return SuccessResponse({
        res,
        data,
        message: 'تم جلب استفسارات الطالب بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /student/inquiries — Student submits an inquiry
studentAppRouter.post(
  '/inquiries',
  authenticateStudent,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appReq = req as AuthenticatedAppUserRequest;
      const { studentId, category, body, clientRequestId } = req.body;
      const data = await InquiriesService.createStudentInquiry(
        appReq.appScope.studentIds || [],
        {
          studentId: studentId || appReq.appScope.primaryStudentId || '',
          category,
          body,
          clientRequestId: clientRequestId || `stu_inq_${Date.now()}`,
        }
      );
      return SuccessResponse({
        res,
        data,
        status: 201,
        message: 'تم إرسال استفسارك للمعلم بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

// ─── Public Mobile App Version Check Router (/app/version) ──────────────────
export const appConfigRouter = Router();

appConfigRouter.get(
  '/version',
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await MobileAppVersionService.getConfig();
      return SuccessResponse({
        res,
        data,
        message: 'تم جلب إعدادات إصدار التطبيق بنجاح',
      });
    } catch (error) {
      next(error);
    }
  }
);

export default studentAppRouter;

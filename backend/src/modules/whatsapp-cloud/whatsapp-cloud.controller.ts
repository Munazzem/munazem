import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { envVars } from '../../../config/env.service.js';
import { UserRole } from '../../common/enums/enum.service.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/roles.middleware.js';
import { SuccessResponse } from '../../common/utils/response/success.responce.js';
import { BadRequestException } from '../../common/utils/response/error.responce.js';
import { logger } from '../../common/utils/logger.util.js';
import { WhatsAppCloudService } from './whatsapp-cloud.service.js';

// ─── Validation Schemas ──────────────────────────────────────────────────────

const toggleTeacherSchema = z.object({
    enabled: z.boolean(),
});

const saveConfigSchema = z.object({
    phoneNumberId: z.string().min(5, 'معرف رقم الهاتف (Phone Number ID) مطلوب'),
    wabaId: z.string().optional(),
    accessToken: z.string().min(20, 'رمز الوصول (Access Token) غير صالح'),
    defaultTemplateLanguage: z.string().min(2).max(10).optional(),
});

const sendTemplateSchema = z.object({
    to: z.string().min(8, 'رقم الهاتف غير صالح'),
    templateName: z.string().min(1, 'اسم القالب مطلوب').default('hello_world'),
    languageCode: z.string().min(2).max(10).optional(),
    bodyParams: z.array(z.string()).optional(),
});

const sendTextSchema = z.object({
    to: z.string().min(8, 'رقم الهاتف غير صالح'),
    text: z.string().min(1, 'نص الرسالة مطلوب').max(4096),
});

// ═════════════════════════════════════════════════════════════════════════════
// 1. PUBLIC META WEBHOOK ROUTER (mounted BEFORE resolveTenant — NO JWT auth)
//    URL: /whatsapp-cloud/webhook
// ═════════════════════════════════════════════════════════════════════════════

export const whatsappCloudWebhookRouter = Router();

// GET /whatsapp-cloud/webhook — Meta Webhook Verification
whatsappCloudWebhookRouter.get('/', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'] as string | undefined;
    const token = req.query['hub.verify_token'] as string | undefined;
    const challenge = req.query['hub.challenge'] as string | undefined;

    const verifiedChallenge = WhatsAppCloudService.verifyWebhookChallenge(mode, token, challenge);
    if (verifiedChallenge) {
        logger.info('[WA-CLOUD] WEBHOOK_VERIFIED');
        return res.status(200).send(verifiedChallenge);
    }

    logger.warn('[WA-CLOUD] WEBHOOK_VERIFY_FAILED', { mode });
    return res.sendStatus(403);
});

// POST /whatsapp-cloud/webhook — Incoming Meta Events (messages & delivery statuses)
whatsappCloudWebhookRouter.post('/', (req: Request, res: Response) => {
    // Always acknowledge Meta immediately with 200 OK
    res.sendStatus(200);

    WhatsAppCloudService.handleWebhookPayload(req.body).catch((err: Error) => {
        logger.error('[WA-CLOUD] WEBHOOK_PROCESS_ERROR', { error: err.message });
    });
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. AUTHENTICATED ROUTER (Super Admin + Teacher BYOK)
//    URL: /whatsapp-cloud
// ═════════════════════════════════════════════════════════════════════════════

const whatsappCloudRouter = Router();
whatsappCloudRouter.use(authenticate);

// ─── SUPER ADMIN ROUTES ──────────────────────────────────────────────────────

// GET /whatsapp-cloud/admin/configs — List all teachers' Cloud API statuses
whatsappCloudRouter.get(
    '/admin/configs',
    authorizeRoles(UserRole.superAdmin),
    async (_req: Request, res: Response, next: NextFunction) => {
        try {
            const configs = await WhatsAppCloudService.listAllConfigs();
            return SuccessResponse({
                res,
                data: configs,
                message: 'تم جلب إعدادات WhatsApp Cloud API للمدرسين',
            });
        } catch (error) {
            next(error);
        }
    },
);

// PATCH /whatsapp-cloud/admin/teachers/:teacherId/toggle — Enable/Disable Cloud API for a teacher
whatsappCloudRouter.patch(
    '/admin/teachers/:teacherId/toggle',
    authorizeRoles(UserRole.superAdmin),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const parsed = toggleTeacherSchema.safeParse(req.body);
            if (!parsed.success) {
                return next(BadRequestException({ message: parsed.error.issues[0]?.message || 'بيانات غير صالحة' }));
            }

            const adminId: string = (req as any).user.userId;
            const teacherId = String(req.params.teacherId);

            const config = await WhatsAppCloudService.setTeacherCloudAccess(
                teacherId,
                parsed.data.enabled,
                adminId,
            );

            return SuccessResponse({
                res,
                data: config,
                message: parsed.data.enabled
                    ? 'تم تفعيل WhatsApp Cloud API الرسمي للمدرس بنجاح'
                    : 'تم إيقاف WhatsApp Cloud API الرسمي للمدرس',
            });
        } catch (error) {
            next(error);
        }
    },
);

// POST /whatsapp-cloud/admin/test-send — Quick test using .env default credentials
whatsappCloudRouter.post(
    '/admin/test-send',
    authorizeRoles(UserRole.superAdmin),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const parsed = sendTemplateSchema.safeParse(req.body);
            if (!parsed.success) {
                return next(BadRequestException({ message: parsed.error.issues[0]?.message || 'بيانات غير صالحة' }));
            }

            if (!envVars.waCloudDefaultPhoneNumberId || !envVars.waCloudDefaultAccessToken) {
                return next(BadRequestException({
                    message: 'بيانات التجربة الافتراضية (WA_CLOUD_DEFAULT_*) غير مضبوطة في .env',
                }));
            }

            const result = await WhatsAppCloudService.sendRawTemplate({
                phoneNumberId: envVars.waCloudDefaultPhoneNumberId,
                accessToken: envVars.waCloudDefaultAccessToken,
                to: parsed.data.to,
                templateName: parsed.data.templateName,
                languageCode: parsed.data.languageCode || 'en_US',
                bodyParams: parsed.data.bodyParams,
            });

            return SuccessResponse({
                res,
                data: { messageId: result.messageId },
                message: 'تم إرسال الرسالة التجريبية عبر WhatsApp Cloud API بنجاح',
            });
        } catch (error) {
            next(error);
        }
    },
);

// ─── TEACHER ROUTES (Requires Super Admin enablement) ────────────────────────

// GET /whatsapp-cloud/config — Check if enabled by admin + connection status
whatsappCloudRouter.get(
    '/config',
    authorizeRoles(UserRole.teacher),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const teacherId: string = (req as any).user.userId;
            const config = await WhatsAppCloudService.getTeacherConfig(teacherId);
            return SuccessResponse({
                res,
                data: config,
                message: 'تم جلب حالة WhatsApp Cloud API',
            });
        } catch (error) {
            next(error);
        }
    },
);

// PUT /whatsapp-cloud/config — Save & verify teacher's own Meta Cloud API credentials
whatsappCloudRouter.put(
    '/config',
    authorizeRoles(UserRole.teacher),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const parsed = saveConfigSchema.safeParse(req.body);
            if (!parsed.success) {
                return next(BadRequestException({ message: parsed.error.issues[0]?.message || 'بيانات غير صالحة' }));
            }

            const teacherId: string = (req as any).user.userId;
            const config = await WhatsAppCloudService.saveTeacherConfig(teacherId, parsed.data);

            return SuccessResponse({
                res,
                data: config,
                message: 'تم التحقق من بيانات WhatsApp Cloud API وربط الرقم بنجاح',
            });
        } catch (error) {
            next(error);
        }
    },
);

// DELETE /whatsapp-cloud/config — Disconnect teacher's Cloud API credentials
whatsappCloudRouter.delete(
    '/config',
    authorizeRoles(UserRole.teacher),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const teacherId: string = (req as any).user.userId;
            const config = await WhatsAppCloudService.disconnectTeacherConfig(teacherId);

            return SuccessResponse({
                res,
                data: config,
                message: 'تم فصل بيانات WhatsApp Cloud API بنجاح',
            });
        } catch (error) {
            next(error);
        }
    },
);

// POST /whatsapp-cloud/send-template — Send an approved template message
whatsappCloudRouter.post(
    '/send-template',
    authorizeRoles(UserRole.teacher),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const parsed = sendTemplateSchema.safeParse(req.body);
            if (!parsed.success) {
                return next(BadRequestException({ message: parsed.error.issues[0]?.message || 'بيانات غير صالحة' }));
            }

            const teacherId: string = (req as any).user.userId;
            const result = await WhatsAppCloudService.sendTemplateForTeacher({
                teacherId,
                to: parsed.data.to,
                templateName: parsed.data.templateName,
                languageCode: parsed.data.languageCode,
                bodyParams: parsed.data.bodyParams,
            });

            return SuccessResponse({
                res,
                data: result,
                message: result.skipped
                    ? 'تم تخطي الإرسال لأن الرقم ألغى الاشتراك'
                    : 'تم إرسال رسالة القالب بنجاح',
            });
        } catch (error) {
            next(error);
        }
    },
);

// POST /whatsapp-cloud/send-text — Send a free-form text message (24h window)
whatsappCloudRouter.post(
    '/send-text',
    authorizeRoles(UserRole.teacher),
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const parsed = sendTextSchema.safeParse(req.body);
            if (!parsed.success) {
                return next(BadRequestException({ message: parsed.error.issues[0]?.message || 'بيانات غير صالحة' }));
            }

            const teacherId: string = (req as any).user.userId;
            const result = await WhatsAppCloudService.sendTextForTeacher({
                teacherId,
                to: parsed.data.to,
                text: parsed.data.text,
            });

            return SuccessResponse({
                res,
                data: result,
                message: 'تم إرسال الرسالة بنجاح',
            });
        } catch (error) {
            next(error);
        }
    },
);

export default whatsappCloudRouter;

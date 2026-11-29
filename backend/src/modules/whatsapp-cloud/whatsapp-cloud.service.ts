import axios from 'axios';
import crypto from 'crypto';
import { envVars } from '../../../config/env.service.js';
import { logger } from '../../common/utils/logger.util.js';
import { normalizePhone } from '../../common/utils/phone.util.js';
import { OptOutModel } from '../../database/models/opt-out.model.js';
import { UserModel } from '../../database/models/user.model.js';
import {
    BadRequestException,
    ForbiddenException,
    NotFoundException,
} from '../../common/utils/response/error.responce.js';
import { WhatsAppCloudConfigModel } from './whatsapp-cloud-config.model.js';
import { decryptToken, encryptToken } from './whatsapp-cloud.crypto.js';

const GRAPH_BASE_URL = `https://graph.facebook.com/${envVars.waCloudApiVersion}`;

export interface SendTemplateInput {
    teacherId: string;
    to: string;
    templateName: string;
    languageCode?: string | undefined;
    bodyParams?: string[] | undefined;
}

export interface SendTextInput {
    teacherId: string;
    to: string;
    text: string;
}

export interface SaveCloudConfigInput {
    phoneNumberId: string;
    wabaId?: string | undefined;
    accessToken: string;
    defaultTemplateLanguage?: string | undefined;
}

interface MetaPhoneVerification {
    id: string;
    display_phone_number?: string;
    verified_name?: string;
}

export class WhatsAppCloudService {
    // ─── Low-level Meta Graph API helpers ────────────────────────────────────

    /**
     * Verifies a Phone Number ID + Access Token directly against Meta Graph API.
     */
    static async verifyCredentialsWithMeta(
        phoneNumberId: string,
        accessToken: string,
    ): Promise<MetaPhoneVerification> {
        try {
            const url = `${GRAPH_BASE_URL}/${encodeURIComponent(phoneNumberId)}`;
            const { data } = await axios.get<MetaPhoneVerification>(url, {
                params: { fields: 'id,display_phone_number,verified_name' },
                headers: { Authorization: `Bearer ${accessToken}` },
                timeout: 15_000,
            });
            return data;
        } catch (err: any) {
            const metaMsg =
                err?.response?.data?.error?.message ||
                err?.message ||
                'فشل التحقق من بيانات WhatsApp Cloud API لدى ميتا';
            throw BadRequestException({
                message: `بيانات واتساب غير صالحة: ${metaMsg}`,
            });
        }
    }

    /**
     * Sends a template message directly using explicit credentials.
     * Useful both internally and for Super Admin environment tests.
     */
    static async sendRawTemplate(params: {
        phoneNumberId: string;
        accessToken: string;
        to: string;
        templateName: string;
        languageCode?: string | undefined;
        bodyParams?: string[] | undefined;
    }): Promise<{ messageId: string | null; raw: any }> {
        const phone = normalizePhone(params.to);
        const url = `${GRAPH_BASE_URL}/${encodeURIComponent(params.phoneNumberId)}/messages`;

        const components: any[] = [];
        if (params.bodyParams && params.bodyParams.length > 0) {
            components.push({
                type: 'body',
                parameters: params.bodyParams.map((val) => ({
                    type: 'text',
                    text: String(val),
                })),
            });
        }

        const payload: any = {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: phone,
            type: 'template',
            template: {
                name: params.templateName,
                language: { code: params.languageCode || 'en_US' },
                ...(components.length > 0 ? { components } : {}),
            },
        };

        try {
            const { data } = await axios.post(url, payload, {
                headers: {
                    Authorization: `Bearer ${params.accessToken}`,
                    'Content-Type': 'application/json',
                },
                timeout: 15_000,
            });

            const messageId = data?.messages?.[0]?.id ?? null;
            logger.info('[WA-CLOUD] TEMPLATE_SENT', {
                phoneNumberId: params.phoneNumberId,
                to: phone,
                templateName: params.templateName,
                messageId,
            });
            return { messageId, raw: data };
        } catch (err: any) {
            const metaError = err?.response?.data?.error;
            const errorMsg = metaError?.message || err?.message || 'Meta API error';
            logger.error('[WA-CLOUD] TEMPLATE_SEND_FAILED', {
                phoneNumberId: params.phoneNumberId,
                to: phone,
                templateName: params.templateName,
                error: errorMsg,
                code: metaError?.code,
            });
            throw BadRequestException({
                message: `فشل إرسال رسالة واتساب: ${errorMsg}`,
            });
        }
    }

    /**
     * Sends a free-form text message (valid within 24h customer-initiated window).
     */
    static async sendRawText(params: {
        phoneNumberId: string;
        accessToken: string;
        to: string;
        text: string;
    }): Promise<{ messageId: string | null; raw: any }> {
        const phone = normalizePhone(params.to);
        const url = `${GRAPH_BASE_URL}/${encodeURIComponent(params.phoneNumberId)}/messages`;

        const payload = {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: phone,
            type: 'text',
            text: {
                preview_url: false,
                body: params.text,
            },
        };

        try {
            const { data } = await axios.post(url, payload, {
                headers: {
                    Authorization: `Bearer ${params.accessToken}`,
                    'Content-Type': 'application/json',
                },
                timeout: 15_000,
            });

            const messageId = data?.messages?.[0]?.id ?? null;
            logger.info('[WA-CLOUD] TEXT_SENT', {
                phoneNumberId: params.phoneNumberId,
                to: phone,
                messageId,
            });
            return { messageId, raw: data };
        } catch (err: any) {
            const metaError = err?.response?.data?.error;
            const errorMsg = metaError?.message || err?.message || 'Meta API error';
            logger.error('[WA-CLOUD] TEXT_SEND_FAILED', {
                phoneNumberId: params.phoneNumberId,
                to: phone,
                error: errorMsg,
                code: metaError?.code,
            });
            throw BadRequestException({
                message: `فشل إرسال الرسالة النصية: ${errorMsg}`,
            });
        }
    }

    // ─── Super Admin Management ──────────────────────────────────────────────

    /**
     * Super Admin toggles whether a teacher is allowed to use official Cloud API.
     */
    static async setTeacherCloudAccess(
        teacherId: string,
        enabled: boolean,
        adminId: string,
    ) {
        const teacher = await UserModel.findById(teacherId, { _id: 1, name: 1, email: 1, role: 1 }).lean();
        if (!teacher) {
            throw NotFoundException({ message: 'المدرس غير موجود' });
        }

        const config = await WhatsAppCloudConfigModel.findOneAndUpdate(
            { teacherId },
            {
                $set: {
                    enabledByAdmin: enabled,
                    enabledAt: enabled ? new Date() : null,
                    enabledBy: enabled ? adminId : null,
                },
            },
            { upsert: true, new: true },
        ).lean();

        logger.info('[WA-CLOUD] ADMIN_TOGGLE_ACCESS', {
            teacherId,
            enabled,
            adminId,
        });

        return config;
    }

    /**
     * Super Admin lists all Cloud API configurations across teachers.
     */
    static async listAllConfigs() {
        return WhatsAppCloudConfigModel.find({})
            .populate('teacherId', 'name email phone role')
            .sort({ enabledByAdmin: -1, updatedAt: -1 })
            .lean();
    }

    // ─── Teacher Configuration (BYOK) ────────────────────────────────────────

    /**
     * Returns safe Cloud API status for a teacher (never exposes raw token).
     */
    static async getTeacherConfig(teacherId: string) {
        const config = await WhatsAppCloudConfigModel.findOne({ teacherId }).lean();
        if (!config) {
            return {
                enabledByAdmin: false,
                isConfigured: false,
                phoneNumberId: null,
                wabaId: null,
                displayPhoneNumber: null,
                verifiedName: null,
                defaultTemplateLanguage: 'ar',
                lastVerifiedAt: null,
                lastError: null,
                stats: { totalSent: 0, totalFailed: 0, lastSentAt: null },
            };
        }
        return config;
    }

    /**
     * Teacher saves & verifies their own Meta Cloud API credentials.
     * Blocked unless Super Admin has enabled Cloud API for this teacher.
     */
    static async saveTeacherConfig(teacherId: string, input: SaveCloudConfigInput) {
        const existing = await WhatsAppCloudConfigModel.findOne({ teacherId }).lean();
        if (!existing || !existing.enabledByAdmin) {
            throw ForbiddenException({
                message: 'خدمة WhatsApp Cloud API الرسمي غير مفعّلة لحسابك. تواصل مع الإدارة لتفعيلها.',
            });
        }

        // Verify credentials live with Meta before persisting
        const metaInfo = await this.verifyCredentialsWithMeta(
            input.phoneNumberId.trim(),
            input.accessToken.trim(),
        );

        const encryptedAccessToken = encryptToken(input.accessToken.trim());

        const updated = await WhatsAppCloudConfigModel.findOneAndUpdate(
            { teacherId },
            {
                $set: {
                    isConfigured: true,
                    phoneNumberId: input.phoneNumberId.trim(),
                    wabaId: input.wabaId?.trim() || null,
                    displayPhoneNumber: metaInfo.display_phone_number || null,
                    verifiedName: metaInfo.verified_name || null,
                    encryptedAccessToken,
                    defaultTemplateLanguage: input.defaultTemplateLanguage?.trim() || 'ar',
                    lastVerifiedAt: new Date(),
                    lastError: null,
                },
            },
            { new: true },
        ).lean();

        logger.info('[WA-CLOUD] TEACHER_CONFIG_SAVED', {
            teacherId,
            phoneNumberId: input.phoneNumberId.trim(),
            displayPhoneNumber: metaInfo.display_phone_number,
        });

        return updated;
    }

    /**
     * Teacher removes their stored Cloud API credentials (keeps admin permission intact).
     */
    static async disconnectTeacherConfig(teacherId: string) {
        const updated = await WhatsAppCloudConfigModel.findOneAndUpdate(
            { teacherId },
            {
                $set: {
                    isConfigured: false,
                    phoneNumberId: null,
                    wabaId: null,
                    displayPhoneNumber: null,
                    verifiedName: null,
                    encryptedAccessToken: null,
                    lastVerifiedAt: null,
                    lastError: null,
                },
            },
            { new: true },
        ).lean();

        logger.info('[WA-CLOUD] TEACHER_CONFIG_DISCONNECTED', { teacherId });
        return updated;
    }

    // ─── Teacher-scoped Sending ──────────────────────────────────────────────

    private static async getActiveCredentialsForTeacher(teacherId: string) {
        const config = await WhatsAppCloudConfigModel.findOne({ teacherId })
            .select('+encryptedAccessToken')
            .lean();

        if (!config || !config.enabledByAdmin) {
            throw ForbiddenException({
                message: 'خدمة WhatsApp Cloud API الرسمي غير مفعّلة لهذا المدرس',
            });
        }

        if (!config.isConfigured || !config.phoneNumberId || !config.encryptedAccessToken) {
            throw BadRequestException({
                message: 'يرجى ربط بيانات WhatsApp Cloud API من الإعدادات أولاً',
            });
        }

        const accessToken = decryptToken(config.encryptedAccessToken);
        return {
            phoneNumberId: config.phoneNumberId,
            accessToken,
            defaultTemplateLanguage: config.defaultTemplateLanguage || 'ar',
        };
    }

    /**
     * Checks if a teacher has Cloud API both enabled by Super Admin and configured.
     * Useful when other features later want to know whether to route via Cloud API.
     */
    static async isCloudApiActiveForTeacher(teacherId: string): Promise<boolean> {
        const config = await WhatsAppCloudConfigModel.findOne(
            { teacherId, enabledByAdmin: true, isConfigured: true },
            { _id: 1 },
        ).lean();
        return Boolean(config);
    }

    static async sendTemplateForTeacher(input: SendTemplateInput) {
        const phone = normalizePhone(input.to);
        const optedOut = await OptOutModel.exists({ phone, teacherId: input.teacherId });
        if (optedOut) {
            logger.info('[WA-CLOUD] SKIPPED_OPT_OUT', { teacherId: input.teacherId, phone });
            return { skipped: true, reason: 'opt_out', messageId: null };
        }

        const creds = await this.getActiveCredentialsForTeacher(input.teacherId);

        try {
            const result = await this.sendRawTemplate({
                phoneNumberId: creds.phoneNumberId,
                accessToken: creds.accessToken,
                to: phone,
                templateName: input.templateName,
                languageCode: input.languageCode || creds.defaultTemplateLanguage,
                bodyParams: input.bodyParams,
            });

            await WhatsAppCloudConfigModel.updateOne(
                { teacherId: input.teacherId },
                {
                    $inc: { 'stats.totalSent': 1 },
                    $set: { 'stats.lastSentAt': new Date(), lastError: null },
                },
            );

            return { skipped: false, messageId: result.messageId };
        } catch (err: any) {
            await WhatsAppCloudConfigModel.updateOne(
                { teacherId: input.teacherId },
                {
                    $inc: { 'stats.totalFailed': 1 },
                    $set: { lastError: err?.message || 'Send failed' },
                },
            );
            throw err;
        }
    }

    static async sendTextForTeacher(input: SendTextInput) {
        const phone = normalizePhone(input.to);
        const creds = await this.getActiveCredentialsForTeacher(input.teacherId);

        try {
            const result = await this.sendRawText({
                phoneNumberId: creds.phoneNumberId,
                accessToken: creds.accessToken,
                to: phone,
                text: input.text,
            });

            await WhatsAppCloudConfigModel.updateOne(
                { teacherId: input.teacherId },
                {
                    $inc: { 'stats.totalSent': 1 },
                    $set: { 'stats.lastSentAt': new Date(), lastError: null },
                },
            );

            return { messageId: result.messageId };
        } catch (err: any) {
            await WhatsAppCloudConfigModel.updateOne(
                { teacherId: input.teacherId },
                {
                    $inc: { 'stats.totalFailed': 1 },
                    $set: { lastError: err?.message || 'Send failed' },
                },
            );
            throw err;
        }
    }

    // ─── Meta Webhook Verification & Processing ──────────────────────────────

    static verifyWebhookChallenge(
        mode: string | undefined,
        token: string | undefined,
        challenge: string | undefined,
    ): string | null {
        if (mode === 'subscribe' && token === envVars.waCloudWebhookVerifyToken && challenge) {
            return challenge;
        }
        return null;
    }

    static verifyWebhookSignature(rawBody: string | Buffer, signatureHeader?: string): boolean {
        if (!envVars.waCloudAppSecret) return true; // Optional unless WA_CLOUD_APP_SECRET is configured
        if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

        const expected =
            'sha256=' +
            crypto
                .createHmac('sha256', envVars.waCloudAppSecret)
                .update(rawBody)
                .digest('hex');

        try {
            return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
        } catch {
            return false;
        }
    }

    /**
     * Processes incoming Meta webhook events:
     * - Delivery statuses (`sent`, `delivered`, `read`, `failed`)
     * - Incoming messages (handles Arabic/English opt-out keywords automatically)
     */
    static async handleWebhookPayload(body: any): Promise<void> {
        if (body?.object !== 'whatsapp_business_account') return;

        const entries: any[] = Array.isArray(body.entry) ? body.entry : [];

        for (const entry of entries) {
            const changes: any[] = Array.isArray(entry?.changes) ? entry.changes : [];
            for (const change of changes) {
                const value = change?.value;
                if (!value) continue;

                const phoneNumberId: string | undefined = value?.metadata?.phone_number_id;

                // 1. Delivery status updates
                if (Array.isArray(value.statuses)) {
                    for (const status of value.statuses) {
                        logger.info('[WA-CLOUD] WEBHOOK_STATUS', {
                            phoneNumberId,
                            messageId: status.id,
                            recipientId: status.recipient_id,
                            status: status.status,
                            errors: status.errors ?? undefined,
                        });
                    }
                }

                // 2. Incoming customer/parent messages
                if (Array.isArray(value.messages) && phoneNumberId) {
                    const config = await WhatsAppCloudConfigModel.findOne({
                        phoneNumberId,
                        enabledByAdmin: true,
                    })
                        .select('+encryptedAccessToken')
                        .lean();

                    for (const msg of value.messages) {
                        const fromPhone = normalizePhone(String(msg.from || ''));
                        const textBody = String(msg?.text?.body || '').trim().toLowerCase();

                        logger.info('[WA-CLOUD] WEBHOOK_INCOMING_MESSAGE', {
                            phoneNumberId,
                            teacherId: config?.teacherId?.toString() ?? null,
                            from: fromPhone,
                            type: msg.type,
                        });

                        // Auto opt-out handling (same keywords as existing system)
                        if (
                            config &&
                            (textBody === 'إلغاء' || textBody === 'الغاء' || textBody === 'stop')
                        ) {
                            const teacherId = config.teacherId.toString();
                            await OptOutModel.updateOne(
                                { phone: fromPhone, teacherId },
                                { $set: { phone: fromPhone, teacherId } },
                                { upsert: true },
                            );

                            if (config.encryptedAccessToken) {
                                const token = decryptToken(config.encryptedAccessToken);
                                await this.sendRawText({
                                    phoneNumberId,
                                    accessToken: token,
                                    to: fromPhone,
                                    text: 'تم إيقاف الرسائل التذكيرية بنجاح ✅',
                                }).catch(() => {});
                            }
                        }
                    }
                }
            }
        }
    }
}

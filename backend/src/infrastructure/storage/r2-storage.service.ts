import crypto from 'crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { envVars } from '../../../config/env.service.js';
import { BadRequestException } from '../../common/utils/response/error.responce.js';

export type AttachmentKind = 'PDF' | 'IMAGE' | 'AUDIO';

export const ATTACHMENT_LIMITS: Record<
  AttachmentKind,
  { maxBytes: number; maxCount: number; allowedMimes: string[]; defaultExt: string }
> = {
  PDF: {
    maxBytes: 20 * 1024 * 1024, // 20 MB
    maxCount: 1,
    allowedMimes: ['application/pdf'],
    defaultExt: 'pdf',
  },
  IMAGE: {
    maxBytes: 5 * 1024 * 1024, // 5 MB per image
    maxCount: 10,
    allowedMimes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'],
    defaultExt: 'jpg',
  },
  AUDIO: {
    maxBytes: 15 * 1024 * 1024, // 15 MB (~5 minutes)
    maxCount: 1,
    allowedMimes: [
      'audio/mp4',
      'audio/m4a',
      'audio/x-m4a',
      'audio/aac',
      'audio/mpeg',
      'audio/webm',
      'audio/ogg',
    ],
    defaultExt: 'm4a',
  },
};

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
};

let cachedClient: S3Client | null = null;

function getR2Client(): S3Client {
  if (!envVars.r2Endpoint || !envVars.r2AccessKeyId || !envVars.r2SecretAccessKey) {
    throw BadRequestException({
      message: 'خدمة تخزين الملفات (Cloudflare R2) غير مفعّلة بعد على السيرفر',
    });
  }

  if (!cachedClient) {
    cachedClient = new S3Client({
      region: 'auto',
      endpoint: envVars.r2Endpoint,
      credentials: {
        accessKeyId: envVars.r2AccessKeyId,
        secretAccessKey: envVars.r2SecretAccessKey,
      },
      // Required for Cloudflare R2 compatibility with @aws-sdk/client-s3 v3.729+
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }
  return cachedClient;
}

export class R2StorageService {
  static isConfigured(): boolean {
    return Boolean(
      envVars.r2Endpoint &&
        envVars.r2AccessKeyId &&
        envVars.r2SecretAccessKey &&
        envVars.r2BucketName
    );
  }

  static validateAttachmentMeta(params: {
    kind: AttachmentKind;
    mime: string;
    sizeBytes: number;
  }) {
    const rule = ATTACHMENT_LIMITS[params.kind];
    if (!rule) {
      throw BadRequestException({ message: 'نوع المرفق غير مدعوم' });
    }

    const normalizedMime = (params.mime || '').toLowerCase().split(';')[0]!.trim();
    if (!rule.allowedMimes.includes(normalizedMime)) {
      throw BadRequestException({
        message: `صيغة الملف غير مسموح بها لهذا النوع (${normalizedMime})`,
      });
    }

    if (!params.sizeBytes || params.sizeBytes <= 0) {
      throw BadRequestException({ message: 'حجم الملف غير صالح' });
    }

    if (params.sizeBytes > rule.maxBytes) {
      const maxMB = Math.round(rule.maxBytes / (1024 * 1024));
      throw BadRequestException({
        message: `حجم الملف يتجاوز الحد الأقصى المسموح به (${maxMB} ميجابايت)`,
      });
    }

    return normalizedMime;
  }

  static async createPresignedUploadUrl(params: {
    teacherId: string;
    kind: AttachmentKind;
    mime: string;
    sizeBytes: number;
    fileName?: string;
  }) {
    const normalizedMime = R2StorageService.validateAttachmentMeta(params);
    const ext = MIME_TO_EXT[normalizedMime] || ATTACHMENT_LIMITS[params.kind].defaultExt;
    const now = new Date();
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const key = `teachers/${params.teacherId}/messages/${ym}/${crypto.randomUUID()}.${ext}`;

    const client = getR2Client();
    const command = new PutObjectCommand({
      Bucket: envVars.r2BucketName,
      Key: key,
      ContentType: normalizedMime,
      ContentLength: params.sizeBytes,
    });

    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 600 }); // 10 min

    return {
      uploadUrl,
      key,
      mime: normalizedMime,
      expiresInSeconds: 600,
    };
  }

  static async verifyUploadedObject(
    key: string,
    expectedTeacherId: string
  ): Promise<{ exists: boolean; contentLength?: number; contentType?: string }> {
    if (!key.startsWith(`teachers/${expectedTeacherId}/messages/`)) {
      throw BadRequestException({ message: 'مسار الملف غير مصرح به لهذا المعلم' });
    }

    if (!R2StorageService.isConfigured()) {
      return { exists: true };
    }

    try {
      const client = getR2Client();
      const head = await client.send(
        new HeadObjectCommand({
          Bucket: envVars.r2BucketName,
          Key: key,
        })
      );
      return {
        exists: true,
        ...(head.ContentLength !== undefined ? { contentLength: head.ContentLength } : {}),
        ...(head.ContentType ? { contentType: head.ContentType } : {}),
      };
    } catch {
      return { exists: false };
    }
  }

  static async createSignedDownloadUrl(
    key: string,
    options?: { expiresInSeconds?: number; fileName?: string }
  ): Promise<string | null> {
    if (!R2StorageService.isConfigured() || !key) return null;

    const client = getR2Client();
    const command = new GetObjectCommand({
      Bucket: envVars.r2BucketName,
      Key: key,
      ...(options?.fileName
        ? { ResponseContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(options.fileName)}` }
        : {}),
    });

    return getSignedUrl(client, command, {
      expiresIn: options?.expiresInSeconds ?? 3600,
    });
  }

  static async deleteObjects(keys: string[]): Promise<void> {
    const validKeys = keys.filter(Boolean);
    if (validKeys.length === 0 || !R2StorageService.isConfigured()) return;

    const client = getR2Client();
    await client.send(
      new DeleteObjectsCommand({
        Bucket: envVars.r2BucketName,
        Delete: {
          Objects: validKeys.map((Key) => ({ Key })),
          Quiet: true,
        },
      })
    );
  }
}

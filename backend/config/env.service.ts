
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

// replicate __dirname in ES module context
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// explicitly load env from this config folder using process.cwd()
// so it works correctly both in dev (src/) and production (dist/)
dotenv.config({ path: path.join(process.cwd(), "config", ".env") });

const mongo_url = process.env.MONGO_URL;
const port = process.env.PORT;
const mood = process.env.MOOD;
const salt = process.env.SALT;
const jwtSecret = process.env.JWT_SECRET;
const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET;
const geminiApiKey = process.env.GEMINI_API_KEY; // Google AI Studio — free tier (unused)
const groqApiKey = process.env.GROQ_API_KEY; // console.groq.com — free tier
const frontendUrl = process.env.FRONTEND_URL ?? "http://localhost:3000";
// Feature flags
const enableAIExams    = process.env.ENABLE_AI_EXAMS    === 'true';
const redisUrl         = process.env.REDIS_URL         ?? 'redis://localhost:6380';

// ── Email (SMTP) — used for weekly teacher reports ──────────────────────────
const smtpHost     = process.env.SMTP_HOST     ?? 'smtp.gmail.com';
const smtpPort     = Number(process.env.SMTP_PORT ?? '587');
const smtpUser     = process.env.SMTP_USER     ?? 'munazzem1@gmail.com';
const smtpPass     = process.env.SMTP_PASS     ?? '';
const smtpFrom     = process.env.SMTP_FROM     ?? 'منظم <munazzem1@gmail.com>';

// ── WhatsApp Cloud API (Official Meta API — completely isolated module) ─────
const waCloudApiVersion           = process.env.WA_CLOUD_API_VERSION            ?? 'v22.0';
const waCloudWebhookVerifyToken   = process.env.WA_CLOUD_WEBHOOK_VERIFY_TOKEN   ?? 'monazem_wa_webhook_verify';
const waCloudEncryptionKey        = process.env.WA_CLOUD_ENCRYPTION_KEY         ?? '';
const waCloudAppSecret            = process.env.WA_CLOUD_APP_SECRET             ?? '';
const waCloudDefaultPhoneNumberId = process.env.WA_CLOUD_DEFAULT_PHONE_NUMBER_ID ?? '';
const waCloudDefaultWabaId        = process.env.WA_CLOUD_DEFAULT_WABA_ID        ?? '';
const waCloudDefaultAccessToken   = process.env.WA_CLOUD_DEFAULT_ACCESS_TOKEN   ?? '';

// ── Cloudflare R2 (S3-compatible Object Storage for student files/media) ────
const r2AccountId       = process.env.R2_ACCOUNT_ID       ?? '';
const r2AccessKeyId     = process.env.R2_ACCESS_KEY_ID    ?? '';
const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY ?? '';
const r2BucketName      = process.env.R2_BUCKET_NAME      ?? 'monazem-media';
const r2Endpoint        = process.env.R2_ENDPOINT         ?? (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '');

export const envVars = {
  mongo_url,
  port,
  mood,
  salt,
  jwtSecret,
  jwtRefreshSecret,
  geminiApiKey,
  groqApiKey,
  frontendUrl,
  enableAIExams,
  redisUrl,
  smtpHost,
  smtpPort,
  smtpUser,
  smtpPass,
  smtpFrom,
  waCloudApiVersion,
  waCloudWebhookVerifyToken,
  waCloudEncryptionKey,
  waCloudAppSecret,
  waCloudDefaultPhoneNumberId,
  waCloudDefaultWabaId,
  waCloudDefaultAccessToken,
  r2AccountId,
  r2AccessKeyId,
  r2SecretAccessKey,
  r2BucketName,
  r2Endpoint,
};

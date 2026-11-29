import crypto from 'crypto';
import { envVars } from '../../../config/env.service.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;

/**
 * Derives a 32-byte encryption key from WA_CLOUD_ENCRYPTION_KEY (or JWT_SECRET fallback).
 */
function getEncryptionKey(): Buffer {
    const rawSecret = envVars.waCloudEncryptionKey || envVars.jwtSecret || 'monazem-wa-cloud-fallback-key';
    return crypto.createHash('sha256').update(rawSecret).digest();
}

/**
 * Encrypts a plaintext Meta Access Token using AES-256-GCM.
 * Output format: `<iv_hex>:<authTag_hex>:<ciphertext_hex>`
 */
export function encryptToken(plaintext: string): string {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts a token previously encrypted with `encryptToken`.
 */
export function decryptToken(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 3) {
        throw new Error('Invalid encrypted token format');
    }

    const [ivHex, authTagHex, encryptedHex] = parts;
    const key = getEncryptionKey();
    const iv = Buffer.from(ivHex!, 'hex');
    const authTag = Buffer.from(authTagHex!, 'hex');
    const encrypted = Buffer.from(encryptedHex!, 'hex');

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
}

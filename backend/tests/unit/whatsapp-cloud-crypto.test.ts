import { describe, it, expect } from 'vitest';
import { encryptToken, decryptToken } from '../../src/modules/whatsapp-cloud/whatsapp-cloud.crypto.js';

describe('Unit: WhatsApp Cloud AES-256-GCM Token Encryption', () => {
    it('encrypts and decrypts a Meta access token round-trip cleanly', () => {
        const plain = 'EAAGm0PX4ZCpsBA-super-secret-meta-token-12345';
        const cipher = encryptToken(plain);

        expect(cipher).not.toBe(plain);
        expect(cipher.split(':')).toHaveLength(3);
        expect(decryptToken(cipher)).toBe(plain);
    });

    it('generates a unique random IV on each encryption of the same plaintext', () => {
        const plain = 'same-token-value';
        const c1 = encryptToken(plain);
        const c2 = encryptToken(plain);

        expect(c1).not.toBe(c2);
        expect(decryptToken(c1)).toBe(plain);
        expect(decryptToken(c2)).toBe(plain);
    });

    it('rejects tampered ciphertext or invalid format', () => {
        expect(() => decryptToken('not-valid-format')).toThrow('Invalid encrypted token format');

        const valid = encryptToken('secret-token');
        const [iv, tag, data] = valid.split(':');
        const tampered = `${iv}:${tag}:${'00'.repeat(data!.length / 2)}`;
        expect(() => decryptToken(tampered)).toThrow();
    });
});

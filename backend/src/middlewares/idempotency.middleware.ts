import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { IdempotencyKeyModel } from '../database/models/idempotency-key.model.js';
import { logger } from '../common/utils/logger.util.js';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Global Idempotency-Key Middleware (Offline & Lie-Fi Safe Retries)
 *
 * When a client sends `X-Idempotency-Key: <uuid>` on a write request (POST/PUT/PATCH/DELETE):
 * - First execution locks `(key, scopeKey)` atomically in MongoDB and caches the 2xx/4xx response.
 * - Any duplicate retry (e.g. after mobile Lie-Fi timeout or multi-tab race) replays the exact
 *   original response with `X-Idempotency-Replayed: true` instead of double-charging or duplicating data.
 * - 5xx errors release the lock so transient server errors can be retried safely.
 */
export async function idempotencyMiddleware(req: Request, res: Response, next: NextFunction) {
    if (!WRITE_METHODS.has(req.method.toUpperCase())) {
        return next();
    }

    const rawKey = req.headers['x-idempotency-key'];
    const idempotencyKey = (Array.isArray(rawKey) ? rawKey[0] : rawKey)?.trim();
    if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 160) {
        return next();
    }

    // Build tenant/user scope so two different accounts can never collide on keys
    const user = (req as any).user;
    const authHeader = req.headers.authorization || '';
    const branchId = (req.headers['x-branch-id'] as string) || '';
    const scopeSource = user?.userId
        ? `u:${user.userId}:b:${branchId}`
        : authHeader
        ? `t:${crypto.createHash('sha256').update(authHeader).digest('hex').slice(0, 32)}:b:${branchId}`
        : `ip:${req.ip || 'anon'}`;

    const scopeKey = scopeSource.slice(0, 120);

    try {
        await IdempotencyKeyModel.create({
            key: idempotencyKey,
            scopeKey,
            method: req.method.toUpperCase(),
            path: req.originalUrl || req.path,
            status: 'IN_PROGRESS',
            expiresAt: new Date(Date.now() + TTL_MS),
        });
    } catch (err: any) {
        // Duplicate key error -> another request with the same key already ran or is in flight
        if (err?.code === 11000) {
            try {
                // Poll briefly if the first request is still IN_PROGRESS (e.g. simultaneous double-click/retry)
                for (let attempt = 0; attempt < 10; attempt++) {
                    const existing = await IdempotencyKeyModel.findOne({ key: idempotencyKey, scopeKey }).lean();
                    if (!existing) {
                        // Lock was released (e.g. previous attempt failed with 5xx); let this retry proceed
                        return idempotencyMiddleware(req, res, next);
                    }
                    if (existing.status === 'COMPLETED') {
                        res.setHeader('X-Idempotency-Replayed', 'true');
                        return res.status(existing.statusCode || 200).json(existing.responseBody);
                    }
                    await new Promise((r) => setTimeout(r, 250));
                }

                return res.status(409).json({
                    status: 'error',
                    code: 'IDEMPOTENCY_IN_PROGRESS',
                    message: 'الطلب قيد المعالجة بالفعل، يرجى المحاولة بعد لحظات',
                });
            } catch (lookupErr) {
                logger.warn('idempotency_lookup_error', { error: (lookupErr as any)?.message });
                return next();
            }
        }

        // If MongoDB had a transient issue, fail open rather than breaking live operations
        logger.warn('idempotency_create_error', { error: err?.message });
        return next();
    }

    // Intercept res.json so we persist the completed response (or release lock on 5xx)
    const originalJson = res.json.bind(res);
    let finalized = false;

    const finalize = (statusCode: number, body: any) => {
        if (finalized) return;
        finalized = true;

        if (statusCode >= 500) {
            // Release lock on 5xx so client can safely retry
            IdempotencyKeyModel.deleteOne({ key: idempotencyKey, scopeKey }).catch(() => {});
            return;
        }

        IdempotencyKeyModel.updateOne(
            { key: idempotencyKey, scopeKey },
            {
                $set: {
                    status: 'COMPLETED',
                    statusCode,
                    responseBody: body,
                    expiresAt: new Date(Date.now() + TTL_MS),
                },
            }
        ).catch((updateErr) => {
            logger.warn('idempotency_finalize_error', { error: updateErr?.message });
        });
    };

    res.json = ((body: any) => {
        finalize(res.statusCode || 200, body);
        return originalJson(body);
    }) as any;

    res.on('close', () => {
        if (!finalized && !res.writableEnded) {
            // Client disconnected before response finished and controller didn't call res.json
            IdempotencyKeyModel.deleteOne({ key: idempotencyKey, scopeKey, status: 'IN_PROGRESS' }).catch(() => {});
        }
    });

    return next();
}

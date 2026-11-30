'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store/auth.store';

const CACHE_VERSION = 'v6';
const PAGES_CACHE = `pages-${CACHE_VERSION}`;
const RSC_CACHE = `pages-rsc-${CACHE_VERSION}`;
const STATIC_ASSETS_CACHE = `next-static-assets-${CACHE_VERSION}`;

const TEACHER_ROUTES = [
    '/dashboard',
    '/students',
    '/students/affairs',
    '/groups',
    '/sessions',
    '/exams',
    '/dashboard/payments',
    '/dashboard/notebooks',
    '/reports',
    '/smart-card',
    '/messages',
    '/inquiries',
    '/student-inquiries',
    '/assistants',
    '/dashboard/settings',
    // Dynamic route App-Shell templates used by Service Worker offline matcher
    '/sessions/__offline_id__',
    '/students/__offline_id__',
    '/exams/__offline_id__',
];

const CENTER_ROUTES = [
    '/center',
    '/center/attendance',
    '/center/students',
    '/center/students/affairs',
    '/center/groups',
    '/center/teachers',
    '/center/packages',
    '/center/financials',
    '/center/reports',
    '/center/cards',
    '/center/messages',
    '/center/supervisors',
    '/center/settings',
    '/exams',
    // Dynamic route App-Shell templates for Center mode
    '/center/attendance/__offline_id__',
    '/center/students/stage/__offline_id__',
    '/center/students/__offline_id__',
];

const WARM_CACHE_TIMESTAMP_KEY = 'munazem_route_cache_warmed_at_v6';
const WARM_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

/**
 * Background Route & App-Shell Cache Warmer (v6 - Vercel Skew/dpl & Nested Chunk Safe)
 * Pre-fetches and persists clean (non-redirected) Next.js RSC payloads, HTML documents,
 * AND all route-specific JS/CSS chunks (including Vercel `?dpl=...` URLs and RSC `static/chunks/...` refs)
 * so navigating to ANY unvisited page offline works seamlessly without ChunkLoadError.
 */
export function CacheWarmer() {
    const router = useRouter();
    const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
    const user = useAuthStore((state) => state.user);
    const isWarmingRef = useRef(false);

    useEffect(() => {
        if (!isAuthenticated || !user) return;
        if (typeof window === 'undefined' || !navigator.onLine) return;
        if (isWarmingRef.current) return;

        if (user.role === 'superAdmin') return;

        const isCenterRole = user.role === 'centerOwner' || user.role === 'centerSupervisor';
        const routesToWarm = isCenterRole
            ? CENTER_ROUTES
            : [
                ...TEACHER_ROUTES,
                ...(user.features?.studentFilesEnabled ? ['/student-files'] : []),
            ];

        const warmRoutes = async (force = false) => {
            if (!navigator.onLine || isWarmingRef.current) return;

            try {
                const lastWarmed = Number(sessionStorage.getItem(WARM_CACHE_TIMESTAMP_KEY) || '0');
                const hasCachesApi = 'caches' in window;
                if (!force && lastWarmed && Date.now() - lastWarmed < WARM_CACHE_TTL_MS && hasCachesApi) {
                    const rscCache = await window.caches.open(RSC_CACHE);
                    const sampleCheck = await rscCache.match(
                        window.location.origin + (isCenterRole ? '/center/attendance/__offline_id__' : '/sessions/__offline_id__'),
                        { ignoreSearch: true }
                    );
                    if (sampleCheck) return;
                }

                isWarmingRef.current = true;
                if (!hasCachesApi) {
                    isWarmingRef.current = false;
                    return;
                }

                const rscCache = await window.caches.open(RSC_CACHE);
                const pagesCache = await window.caches.open(PAGES_CACHE);
                const staticAssetsCache = await window.caches.open(STATIC_ASSETS_CACHE);
                const origin = window.location.origin;
                const discoveredStaticUrls = new Set<string>();

                /**
                 * Extracts Next.js static asset URLs from HTML, RSC Flight payloads, and JS chunks.
                 * Handles:
                 * 1. Full `/_next/static/...` URLs (including Vercel `?dpl=...` query strings!)
                 * 2. Bare `static/chunks/...` references inside Next.js App Router RSC Flight streams
                 */
                const extractStaticAssets = (text: string) => {
                    // Pattern A: /_next/static/... (with optional ?dpl=... query params)
                    const fullRegex = /\/_next\/static\/[^"'\s)\\<>`]+/g;
                    let match: RegExpExecArray | null;
                    while ((match = fullRegex.exec(text)) !== null) {
                        const raw = match[0].replace(/\\+$/, '');
                        const pathOnly = raw.split('?')[0];
                        if (/\.(?:js|css|woff2)$/i.test(pathOnly)) {
                            discoveredStaticUrls.add(origin + raw);
                        }
                    }

                    // Pattern B: bare static/chunks/... or static/css/... in RSC Flight payloads
                    const bareRegex = /(?:^|["'(,=])(static\/(?:chunks|css|media)\/[^"'\s)\\<>`]+)/g;
                    while ((match = bareRegex.exec(text)) !== null) {
                        const raw = match[1].replace(/\\+$/, '');
                        const pathOnly = raw.split('?')[0];
                        if (/\.(?:js|css|woff2)$/i.test(pathOnly)) {
                            discoveredStaticUrls.add(`${origin}/_next/${raw}`);
                        }
                    }
                };

                const putCleanResponse = async (cache: Cache, urlKey: string, res: Response): Promise<string> => {
                    const text = await res.text();
                    const headers = new Headers(res.headers);
                    headers.delete('location');
                    const cleanRes = new Response(text, {
                        status: 200,
                        statusText: 'OK',
                        headers,
                    });
                    await cache.put(urlKey, cleanRes);
                    return text;
                };

                // 1. Always warm `/~offline` fallback page cleanly
                try {
                    const offlineUrl = origin + '/~offline';
                    const offRes = await fetch('/~offline', { credentials: 'same-origin' });
                    if (offRes.ok) {
                        const offText = await putCleanResponse(pagesCache, offlineUrl, offRes);
                        extractStaticAssets(offText);
                    }
                } catch {}

                // 2. Warm routes in small parallel batches of 3 (completes in ~2-3s instead of 15s!)
                const routeBatchSize = 3;
                for (let i = 0; i < routesToWarm.length; i += routeBatchSize) {
                    if (!navigator.onLine) break;
                    const batch = routesToWarm.slice(i, i + routeBatchSize);

                    await Promise.allSettled(
                        batch.map(async (route) => {
                            const fullUrl = origin + route;

                            try {
                                const rscRes = await fetch(route, {
                                    headers: { RSC: '1' },
                                    credentials: 'same-origin',
                                });
                                if (rscRes.ok) {
                                    const rscText = await putCleanResponse(rscCache, fullUrl, rscRes);
                                    extractStaticAssets(rscText);
                                }
                            } catch {}

                            try {
                                const htmlRes = await fetch(route, {
                                    headers: { Accept: 'text/html,application/xhtml+xml' },
                                    credentials: 'same-origin',
                                });
                                if (htmlRes.ok) {
                                    const htmlText = await putCleanResponse(pagesCache, fullUrl, htmlRes);
                                    extractStaticAssets(htmlText);
                                }
                            } catch {}
                        })
                    );

                    await new Promise((r) => setTimeout(r, 80));
                }

                // 3. Cache all discovered /_next/static/ JS & CSS chunks (plus 1-level nested dynamic chunks)
                const cacheStaticBatch = async (urls: string[], discoverNested: boolean) => {
                    const nestedFound: string[] = [];
                    const chunkBatchSize = 6;
                    for (let i = 0; i < urls.length; i += chunkBatchSize) {
                        if (!navigator.onLine) break;
                        const chunkBatch = urls.slice(i, i + chunkBatchSize);
                        await Promise.allSettled(
                            chunkBatch.map(async (assetUrl) => {
                                try {
                                    const cached = await staticAssetsCache.match(assetUrl, { ignoreSearch: true });
                                    if (!cached) {
                                        const res = await fetch(assetUrl, { credentials: 'same-origin' });
                                        if (res.ok) {
                                            const clone = res.clone();
                                            await staticAssetsCache.put(assetUrl, res);
                                            if (discoverNested && /\.js(?:\?|$)/i.test(assetUrl)) {
                                                const jsText = await clone.text();
                                                const prevSize = discoveredStaticUrls.size;
                                                extractStaticAssets(jsText);
                                                if (discoveredStaticUrls.size > prevSize) {
                                                    discoveredStaticUrls.forEach((u) => {
                                                        if (!urls.includes(u)) nestedFound.push(u);
                                                    });
                                                }
                                            }
                                        }
                                    }
                                } catch {}
                            })
                        );
                    }
                    return Array.from(new Set(nestedFound));
                };

                const firstPassUrls = Array.from(discoveredStaticUrls);
                const nestedUrls = await cacheStaticBatch(firstPassUrls, true);
                if (nestedUrls.length > 0 && navigator.onLine) {
                    await cacheStaticBatch(nestedUrls, false);
                }

                try {
                    sessionStorage.setItem(WARM_CACHE_TIMESTAMP_KEY, String(Date.now()));
                } catch {}
                console.log(
                    `[CacheWarmer] ✅ Cached ${routesToWarm.length} routes + ${discoveredStaticUrls.size} static JS/CSS chunks (v6).`
                );
            } catch (err) {
                console.warn('[CacheWarmer] Non-fatal route warming error:', err);
            } finally {
                isWarmingRef.current = false;
            }
        };

        const timer = setTimeout(() => warmRoutes(false), 1200);
        const onOnline = () => warmRoutes(false);
        const onManualPreload = () => warmRoutes(true);

        window.addEventListener('online', onOnline);
        window.addEventListener('munazem:preload-offline-data', onManualPreload);

        return () => {
            clearTimeout(timer);
            window.removeEventListener('online', onOnline);
            window.removeEventListener('munazem:preload-offline-data', onManualPreload);
        };
    }, [isAuthenticated, user, router]);

    return null;
}

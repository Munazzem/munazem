'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store/auth.store';

const CACHE_VERSION = 'v5';
const PAGES_CACHE = `pages-${CACHE_VERSION}`;
const RSC_CACHE = `pages-rsc-${CACHE_VERSION}`;
const STATIC_ASSETS_CACHE = `next-static-assets-${CACHE_VERSION}`;

const TEACHER_ROUTES = [
    '/dashboard',
    '/students',
    '/student-affairs',
    '/groups',
    '/sessions',
    '/exams',
    '/dashboard/payments',
    '/dashboard/notebooks',
    '/reports',
    '/smart-card',
    '/messages',
    '/assistants',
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
    // Dynamic route App-Shell templates for Center mode
    '/center/attendance/__offline_id__',
    '/center/students/stage/__offline_id__',
    '/center/students/__offline_id__',
];

const WARM_CACHE_TIMESTAMP_KEY = 'munazem_route_cache_warmed_at_v5';
const WARM_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

/**
 * Background Route & App-Shell Cache Warmer (v5)
 * Pre-fetches and persists clean (non-redirected) Next.js RSC payloads & HTML documents
 * into the versioned Service Worker CacheStorage so installed PWAs never show "You are offline".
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

        const isCenterRole = user.role === 'centerOwner' || user.role === 'centerSupervisor';
        const routesToWarm = isCenterRole ? CENTER_ROUTES : TEACHER_ROUTES;

        const warmRoutes = async () => {
            try {
                const lastWarmed = Number(sessionStorage.getItem(WARM_CACHE_TIMESTAMP_KEY) || '0');
                const hasCachesApi = 'caches' in window;
                if (lastWarmed && Date.now() - lastWarmed < WARM_CACHE_TTL_MS && hasCachesApi) {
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

                const extractStaticAssets = (text: string) => {
                    const regex = /\/_next\/static\/[^"'\s)\\<>]+/g;
                    let match: RegExpExecArray | null;
                    while ((match = regex.exec(text)) !== null) {
                        const assetPath = match[0];
                        if (assetPath.endsWith('.js') || assetPath.endsWith('.css') || assetPath.endsWith('.woff2')) {
                            discoveredStaticUrls.add(origin + assetPath);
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

                // 2. Warm routes sequentially (1 route at a time with 300ms pacing)
                for (let i = 0; i < routesToWarm.length; i++) {
                    if (!navigator.onLine) break;
                    const route = routesToWarm[i];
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

                    await new Promise((r) => setTimeout(r, 300));
                }

                // 3. Cache all discovered /_next/static/ JS & CSS chunks for those routes
                const staticList = Array.from(discoveredStaticUrls);
                const chunkBatchSize = 4;
                for (let i = 0; i < staticList.length; i += chunkBatchSize) {
                    if (!navigator.onLine) break;
                    const chunkBatch = staticList.slice(i, i + chunkBatchSize);
                    await Promise.allSettled(
                        chunkBatch.map(async (assetUrl) => {
                            try {
                                const cached = await staticAssetsCache.match(assetUrl, { ignoreSearch: true });
                                if (!cached) {
                                    const res = await fetch(assetUrl, { credentials: 'same-origin' });
                                    if (res.ok) {
                                        await staticAssetsCache.put(assetUrl, res.clone());
                                    }
                                }
                            } catch {}
                        })
                    );
                }

                try {
                    sessionStorage.setItem(WARM_CACHE_TIMESTAMP_KEY, String(Date.now()));
                } catch {}
                console.log('[CacheWarmer] ✅ All static & dynamic App-Shell routes cached (v5).');
            } catch (err) {
                console.warn('[CacheWarmer] Non-fatal route warming error:', err);
            } finally {
                isWarmingRef.current = false;
            }
        };

        const timer = setTimeout(warmRoutes, 3000);
        window.addEventListener('online', warmRoutes);

        return () => {
            clearTimeout(timer);
            window.removeEventListener('online', warmRoutes);
        };
    }, [isAuthenticated, user, router]);

    return null;
}

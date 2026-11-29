/**
 * Munazem Offline-First Service Worker (v5 - App Router + Dynamic Route Shell Engine)
 * Fixes installed PWA "You are offline" on mobile & desktop:
 * - Versioned cache buckets with automatic stale-cache cleanup on deploy
 * - Strips `redirected` flag from cached HTML/RSC responses (prevents Chrome/Safari ERR_FAILED)
 * - Correct `/` fallback to `/dashboard` AND `/center` (not `/center/dashboard`)
 * - Full dynamic route shell matching for Teacher & Center
 */

const CACHE_VERSION = 'v5';
const STATIC_CACHE = `next-static-assets-${CACHE_VERSION}`;
const PAGES_CACHE = `pages-${CACHE_VERSION}`;
const RSC_CACHE = `pages-rsc-${CACHE_VERSION}`;
const RSC_PREFETCH_CACHE = `pages-rsc-prefetch-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([STATIC_CACHE, PAGES_CACHE, RSC_CACHE, RSC_PREFETCH_CACHE]);

const DYNAMIC_ROUTE_PATTERNS = [
  { regex: /^\/sessions\/([^/]+)$/, shell: '/sessions/__offline_id__' },
  { regex: /^\/students\/([^/]+)$/, shell: '/students/__offline_id__' },
  { regex: /^\/exams\/([^/]+)$/, shell: '/exams/__offline_id__' },
  { regex: /^\/center\/attendance\/([^/]+)$/, shell: '/center/attendance/__offline_id__' },
  { regex: /^\/center\/students\/stage\/([^/]+)$/, shell: '/center/students/stage/__offline_id__' },
  { regex: /^\/center\/students\/(?!affairs$|stage$)([^/]+)$/, shell: '/center/students/__offline_id__' },
];

const CORE_PRECACHE_URLS = [
  '/~offline',
  '/manifest.json',
  '/icons/icon-192x192.png',
  '/favicon.ico',
];

/**
 * Chrome/Safari reject serving a Response with `redirected === true` for `navigate` requests.
 * Rebuilding the Response with its body clears the `redirected` flag cleanly.
 */
async function toCleanResponse(res) {
  if (!res || !res.redirected) return res;
  const body = await res.arrayBuffer();
  const headers = new Headers(res.headers);
  headers.delete('location');
  return new Response(body, {
    status: res.status || 200,
    statusText: res.statusText || 'OK',
    headers,
  });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const pagesCache = await caches.open(PAGES_CACHE);
        const staticCache = await caches.open(STATIC_CACHE);
        await Promise.allSettled(
          CORE_PRECACHE_URLS.map(async (url) => {
            try {
              const res = await fetch(url, { credentials: 'same-origin' });
              if (res.ok) {
                const clean = await toCleanResponse(res.clone());
                if (url === '/~offline') {
                  await pagesCache.put(self.location.origin + url, clean);
                } else {
                  await staticCache.put(self.location.origin + url, clean);
                }
              }
            } catch {}
          })
        );
      } catch {}
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Purge stale cache versions from previous deployments to prevent ChunkLoadError
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => !ACTIVE_CACHES.has(k))
            .map((k) => caches.delete(k))
        );
      } catch {}
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === '__FRONTEND_NAV_CACHE__' && event.data.url) {
    event.waitUntil(
      (async () => {
        try {
          const pagesCache = await caches.open(PAGES_CACHE);
          const fullUrl = new URL(event.data.url, self.location.origin).href;
          const res = await fetch(fullUrl, {
            headers: { Accept: 'text/html,application/xhtml+xml' },
            credentials: 'same-origin',
          });
          if (res.ok) {
            const clean = await toCleanResponse(res.clone());
            await pagesCache.put(fullUrl.split('?')[0], clean);
          }
        } catch {}
      })()
    );
  }
});

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('SW_NETWORK_TIMEOUT'));
    }, timeoutMs);

    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function resolveDynamicRouteFromCache(origin, pathname, primaryCache, secondaryCache) {
  for (const dp of DYNAMIC_ROUTE_PATTERNS) {
    const m = pathname.match(dp.regex);
    if (m && m[1]) {
      const actualId = m[1];
      const shellUrl = origin + dp.shell;
      let shellResp = await primaryCache.match(shellUrl, { ignoreSearch: true });
      if (!shellResp && secondaryCache) {
        shellResp = await secondaryCache.match(shellUrl, { ignoreSearch: true });
      }
      if (shellResp) {
        const text = await shellResp.text();
        const patched = text.split('__offline_id__').join(actualId);
        return new Response(patched, {
          status: 200,
          statusText: 'OK',
          headers: shellResp.headers,
        });
      }

      const keys = await primaryCache.keys();
      for (const k of keys) {
        try {
          const kUrl = new URL(k.url);
          const km = kUrl.pathname.match(dp.regex);
          if (km && km[1]) {
            const siblingResp = await primaryCache.match(k);
            if (siblingResp) {
              const text = await siblingResp.text();
              const patched = text.split(km[1]).join(actualId);
              return new Response(patched, {
                status: 200,
                statusText: 'OK',
                headers: siblingResp.headers,
              });
            }
          }
        } catch {}
      }
    }
  }
  return null;
}

self.addEventListener('fetch', (event) => {
  // Never intercept local dev server requests so code edits always appear immediately
  if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') return;

  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  const isGoogleFonts =
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com';
  const isSameOrigin = url.origin === self.location.origin;

  if (!isSameOrigin && !isGoogleFonts) return;

  // Never intercept backend API proxy routes in SW (Axios + IndexedDB handle API data)
  if (isSameOrigin && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/_next/webpack-hmr'))) {
    return;
  }

  // 1. Static Assets (/_next/static/*, icons, images, fonts, manifest) -> CacheFirst
  const isStaticAsset =
    isGoogleFonts ||
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    /\.(?:js|css|woff2?|ttf|otf|png|jpg|jpeg|gif|svg|ico|webp|json)$/i.test(url.pathname);

  if (isStaticAsset) {
    event.respondWith(
      (async () => {
        const staticCache = await caches.open(STATIC_CACHE);
        const cached =
          (await staticCache.match(request, { ignoreSearch: true })) ||
          (await caches.match(request, { ignoreSearch: true }));
        if (cached) return cached;

        try {
          const netRes = await fetch(request);
          if (netRes && (netRes.ok || netRes.type === 'opaque')) {
            await staticCache.put(request, netRes.clone());
          }
          return netRes;
        } catch {
          return cached || Response.error();
        }
      })()
    );
    return;
  }

  // 2. Next.js App Router RSC Flight Requests (RSC: 1 or ?_rsc=...)
  const isRscRequest =
    request.headers.get('RSC') === '1' ||
    url.searchParams.has('_rsc');

  if (isRscRequest) {
    event.respondWith(
      (async () => {
        const rscCache = await caches.open(RSC_CACHE);
        const prefetchCache = await caches.open(RSC_PREFETCH_CACHE);
        const cleanUrl = url.origin + url.pathname;

        try {
          const netRes = await fetchWithTimeout(request, 4000);
          if (netRes && netRes.ok) {
            const clean = await toCleanResponse(netRes.clone());
            await rscCache.put(cleanUrl, clean);
          }
          if (netRes) return netRes;
          throw new Error('Empty RSC response');
        } catch {
          let directMatch =
            (await rscCache.match(cleanUrl, { ignoreSearch: true })) ||
            (await prefetchCache.match(cleanUrl, { ignoreSearch: true })) ||
            (await rscCache.match(request, { ignoreSearch: true }));
          if (!directMatch && url.pathname === '/') {
            directMatch =
              (await rscCache.match(url.origin + '/center', { ignoreSearch: true })) ||
              (await rscCache.match(url.origin + '/dashboard', { ignoreSearch: true }));
          }
          if (directMatch) return toCleanResponse(directMatch);

          const dynamicMatch = await resolveDynamicRouteFromCache(
            url.origin,
            url.pathname,
            rscCache,
            prefetchCache
          );
          if (dynamicMatch) return dynamicMatch;

          return Response.error();
        }
      })()
    );
    return;
  }

  // 3. HTML Document Navigation Requests (including installed PWA cold start on `/`)
  const acceptHeader = request.headers.get('Accept') || '';
  const isDocumentRequest =
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    acceptHeader.includes('text/html');

  if (isDocumentRequest) {
    event.respondWith(
      (async () => {
        const pagesCache = await caches.open(PAGES_CACHE);
        const cleanUrl = url.origin + url.pathname;

        try {
          const netRes = await fetchWithTimeout(request, 4500);
          if (netRes && netRes.ok) {
            const clean = await toCleanResponse(netRes.clone());
            await pagesCache.put(cleanUrl, clean);
          }
          if (netRes) return netRes;
          throw new Error('Empty HTML response');
        } catch {
          let directMatch =
            (await pagesCache.match(cleanUrl, { ignoreSearch: true })) ||
            (await pagesCache.match(request, { ignoreSearch: true }));
          if (!directMatch && url.pathname === '/') {
            directMatch =
              (await pagesCache.match(url.origin + '/center', { ignoreSearch: true })) ||
              (await pagesCache.match(url.origin + '/dashboard', { ignoreSearch: true }));
          }
          if (directMatch) return toCleanResponse(directMatch);

          const dynamicMatch = await resolveDynamicRouteFromCache(
            url.origin,
            url.pathname,
            pagesCache,
            null
          );
          if (dynamicMatch) return dynamicMatch;

          const offlineFallback =
            (await pagesCache.match(url.origin + '/~offline', { ignoreSearch: true })) ||
            (await caches.match('/~offline', { ignoreSearch: true }));
          if (offlineFallback) return toCleanResponse(offlineFallback);

          return Response.error();
        }
      })()
    );
  }
});

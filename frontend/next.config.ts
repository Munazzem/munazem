import type { NextConfig } from "next";
import withPWAInit from "@ducanh2912/next-pwa";
import path from "path";

const withPWA = withPWAInit({
  dest: "public",
  cacheOnFrontEndNav: true,
  aggressiveFrontEndNavCaching: true,
  reloadOnOnline: false,
  // Disabled auto-overwrite so our custom App-Router & Dynamic-Shell Service Worker (public/sw.js)
  // registered by PWAEventListener.tsx is preserved across both Turbopack and Webpack builds.
  disable: true,
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    disableDevLogs: true,
    runtimeCaching: [
      {
        urlPattern: ({ request, url: { pathname }, sameOrigin }: { request: Request; url: URL; sameOrigin: boolean }) =>
          request.headers.get("RSC") === "1" &&
          request.headers.get("Next-Router-Prefetch") === "1" &&
          sameOrigin &&
          !pathname.startsWith("/api/"),
        handler: "NetworkFirst",
        options: {
          cacheName: "pages-rsc-prefetch",
          networkTimeoutSeconds: 4,
          expiration: {
            maxEntries: 250,
            maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
          },
          plugins: [
            {
              handlerDidError: async ({ request }: { request: Request }) => {
                const url = new URL(request.url);
                const pathname = url.pathname;
                const rscCache = await caches.open("pages-rsc");
                const prefetchCache = await caches.open("pages-rsc-prefetch");

                // 1. Exact pathname match ignoring ?_rsc= hash
                const directMatch =
                  (await prefetchCache.match(url.origin + pathname, { ignoreSearch: true })) ||
                  (await rscCache.match(url.origin + pathname, { ignoreSearch: true }));
                if (directMatch) return directMatch;

                // 2. Dynamic route shell match (/sessions/[id], /students/[id], /exams/[id], /center/...)
                const dynamicPatterns = [
                  { regex: /^\/sessions\/([^/]+)$/, shell: "/sessions/__offline_id__" },
                  { regex: /^\/students\/([^/]+)$/, shell: "/students/__offline_id__" },
                  { regex: /^\/exams\/([^/]+)$/, shell: "/exams/__offline_id__" },
                  { regex: /^\/center\/attendance\/([^/]+)$/, shell: "/center/attendance/__offline_id__" },
                  { regex: /^\/center\/students\/stage\/([^/]+)$/, shell: "/center/students/stage/__offline_id__" },
                ];
                for (const dp of dynamicPatterns) {
                  const m = pathname.match(dp.regex);
                  if (m && m[1]) {
                    const actualId = m[1];
                    const shellResp =
                      (await rscCache.match(url.origin + dp.shell, { ignoreSearch: true })) ||
                      (await prefetchCache.match(url.origin + dp.shell, { ignoreSearch: true }));
                    if (shellResp) {
                      const text = await shellResp.text();
                      const patched = text.split("__offline_id__").join(actualId);
                      return new Response(patched, {
                        status: 200,
                        statusText: "OK",
                        headers: shellResp.headers,
                      });
                    }
                  }
                }
                return Response.error();
              },
            },
          ],
        },
      },
      {
        urlPattern: ({ request, url: { pathname }, sameOrigin }: { request: Request; url: URL; sameOrigin: boolean }) =>
          request.headers.get("RSC") === "1" &&
          sameOrigin &&
          !pathname.startsWith("/api/"),
        handler: "NetworkFirst",
        options: {
          cacheName: "pages-rsc",
          networkTimeoutSeconds: 4,
          expiration: {
            maxEntries: 250,
            maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
          },
          plugins: [
            {
              handlerDidError: async ({ request }: { request: Request }) => {
                const url = new URL(request.url);
                const pathname = url.pathname;
                const rscCache = await caches.open("pages-rsc");
                const prefetchCache = await caches.open("pages-rsc-prefetch");

                // 1. Exact pathname match ignoring ?_rsc= hash
                const directMatch =
                  (await rscCache.match(url.origin + pathname, { ignoreSearch: true })) ||
                  (await prefetchCache.match(url.origin + pathname, { ignoreSearch: true }));
                if (directMatch) return directMatch;

                // 2. Dynamic route shell match
                const dynamicPatterns = [
                  { regex: /^\/sessions\/([^/]+)$/, shell: "/sessions/__offline_id__" },
                  { regex: /^\/students\/([^/]+)$/, shell: "/students/__offline_id__" },
                  { regex: /^\/exams\/([^/]+)$/, shell: "/exams/__offline_id__" },
                  { regex: /^\/center\/attendance\/([^/]+)$/, shell: "/center/attendance/__offline_id__" },
                  { regex: /^\/center\/students\/stage\/([^/]+)$/, shell: "/center/students/stage/__offline_id__" },
                ];
                for (const dp of dynamicPatterns) {
                  const m = pathname.match(dp.regex);
                  if (m && m[1]) {
                    const actualId = m[1];
                    const shellResp =
                      (await rscCache.match(url.origin + dp.shell, { ignoreSearch: true })) ||
                      (await prefetchCache.match(url.origin + dp.shell, { ignoreSearch: true }));
                    if (shellResp) {
                      const text = await shellResp.text();
                      const patched = text.split("__offline_id__").join(actualId);
                      return new Response(patched, {
                        status: 200,
                        statusText: "OK",
                        headers: shellResp.headers,
                      });
                    }
                    // Fallback: check if any sibling dynamic route is in rscCache
                    const keys = await rscCache.keys();
                    for (const k of keys) {
                      const kUrl = new URL(k.url);
                      const km = kUrl.pathname.match(dp.regex);
                      if (km && km[1]) {
                        const siblingResp = await rscCache.match(k);
                        if (siblingResp) {
                          const text = await siblingResp.text();
                          const patched = text.split(km[1]).join(actualId);
                          return new Response(patched, {
                            status: 200,
                            statusText: "OK",
                            headers: siblingResp.headers,
                          });
                        }
                      }
                    }
                  }
                }
                return Response.error();
              },
            },
          ],
        },
      },
      {
        urlPattern: ({ url: { pathname }, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
          sameOrigin && !pathname.startsWith("/api/"),
        handler: "NetworkFirst",
        options: {
          cacheName: "pages",
          networkTimeoutSeconds: 4,
          expiration: {
            maxEntries: 250,
            maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
          },
          plugins: [
            {
              handlerDidError: async ({ request }: { request: Request }) => {
                const url = new URL(request.url);
                const pathname = url.pathname;
                const pagesCache = await caches.open("pages");

                // 1. Exact pathname match ignoring query params
                const directMatch = await pagesCache.match(url.origin + pathname, { ignoreSearch: true });
                if (directMatch) return directMatch;

                // 2. Dynamic route shell match for full HTML document navigation
                const dynamicPatterns = [
                  { regex: /^\/sessions\/([^/]+)$/, shell: "/sessions/__offline_id__" },
                  { regex: /^\/students\/([^/]+)$/, shell: "/students/__offline_id__" },
                  { regex: /^\/exams\/([^/]+)$/, shell: "/exams/__offline_id__" },
                  { regex: /^\/center\/attendance\/([^/]+)$/, shell: "/center/attendance/__offline_id__" },
                  { regex: /^\/center\/students\/stage\/([^/]+)$/, shell: "/center/students/stage/__offline_id__" },
                ];
                for (const dp of dynamicPatterns) {
                  const m = pathname.match(dp.regex);
                  if (m && m[1]) {
                    const actualId = m[1];
                    const shellResp = await pagesCache.match(url.origin + dp.shell, { ignoreSearch: true });
                    if (shellResp) {
                      const text = await shellResp.text();
                      const patched = text.split("__offline_id__").join(actualId);
                      return new Response(patched, {
                        status: 200,
                        statusText: "OK",
                        headers: shellResp.headers,
                      });
                    }
                    // Fallback: check if any sibling dynamic route HTML is in pagesCache
                    const keys = await pagesCache.keys();
                    for (const k of keys) {
                      const kUrl = new URL(k.url);
                      const km = kUrl.pathname.match(dp.regex);
                      if (km && km[1]) {
                        const siblingResp = await pagesCache.match(k);
                        if (siblingResp) {
                          const text = await siblingResp.text();
                          const patched = text.split(km[1]).join(actualId);
                          return new Response(patched, {
                            status: 200,
                            statusText: "OK",
                            headers: siblingResp.headers,
                          });
                        }
                      }
                    }
                  }
                }

                if (request.destination === "document") {
                  const offlineFallback = await caches.match("/~offline", { ignoreSearch: true });
                  if (offlineFallback) return offlineFallback;
                }
                return Response.error();
              },
            },
          ],
        },
      },
      {
        urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/api/'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'munazem-api-cache',
          networkTimeoutSeconds: 3,
          expiration: {
            maxEntries: 120,
            maxAgeSeconds: 86400 * 7, // 7 days
          },
        },
      },
    ],
  },
  fallbacks: {
    document: "/~offline",
  },
});

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  async rewrites() {
    const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
    return [
      {
        source: '/api/v1/centers/:path*',
        destination: `${backendUrl}/centers/:path*`,
      },
      {
        source: '/centers/cards/batch/:batchId/print',
        destination: `${backendUrl}/centers/cards/batch/:batchId/print`,
      },
    ];
  },
};

export default withPWA(nextConfig);


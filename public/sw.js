/**
 * Lambda Prep offline-first service worker.
 *
 * Strategy:
 * - Precache `/offline`, app icons, manifest, and the PDF.js worker script.
 * - Dynamically cache static assets (`/assets/*`, `/pdfjs/*`, fonts, images) so
 *   the `/offline` page and embedded PDF.js reader run with zero internet.
 * - Never intercept `/api/resources/download` byte-range (206) streaming calls;
 *   user-saved PDFs live in `offline-pdfs-v1` managed by the client store.
 * - On any navigation request: NetworkFirst, falling back straight to `/offline`
 *   when there is no internet connection or the request fails.
 */

const APP_SHELL_CACHE = "lambda-prep-shell-v2";
const STATIC_CACHE = "lambda-prep-static-v2";

const PRECACHE_URLS = [
  "/offline",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/lambda-prep-logo.svg",
  "/pwa-192x192.png",
  "/pwa-512x512.png",
  "/apple-touch-icon.png",
  "/pdfjs/pdf.worker.min.mjs",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(APP_SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            try {
              const res = await fetch(new Request(url, { cache: "reload" }));
              if (res && res.ok) {
                await cache.put(url, res);
              }
            } catch {
              // Ignore individual precache failures (e.g. cold dev server start).
            }
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith("lambda-prep-") &&
                key !== APP_SHELL_CACHE &&
                key !== STATIC_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/pdfjs/") ||
    pathname.endsWith(".svg") ||
    pathname.endsWith(".png") ||
    pathname.endsWith(".jpg") ||
    pathname.endsWith(".jpeg") ||
    pathname.endsWith(".webp") ||
    pathname.endsWith(".woff2") ||
    pathname.endsWith(".css") ||
    pathname.endsWith(".js") ||
    pathname.endsWith(".mjs")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Only handle same-origin HTTP(S) requests; let external hosts behave normally.
  if (url.origin !== self.location.origin) return;

  // Never interfere with byte-range PDF streaming or API mutations/fetches.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_server") ||
    request.headers.has("range")
  ) {
    return;
  }

  // Always serve the `/offline` page when navigation fails or the user is offline.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok && url.pathname === "/offline") {
            const shellCache = await caches.open(APP_SHELL_CACHE);
            shellCache.put("/offline", networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const shellCache = await caches.open(APP_SHELL_CACHE);
          const offlineFallback = await shellCache.match("/offline");
          if (offlineFallback) return offlineFallback;
          return new Response(
            "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Offline — Lambda Prep</title></head><body style='font-family:system-ui,sans-serif;padding:40px;text-align:center'><h1>You are offline</h1><p>Reconnect briefly so Lambda Prep can cache your offline library page.</p></body></html>",
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            },
          );
        }
      })(),
    );
    return;
  }

  // Code assets (JS/CSS outside /pdfjs/) use NetworkFirst so new SSR HTML is
  // never paired with stale cached stylesheets or scripts after a deploy.
  if (isStaticAssetPath(url.pathname)) {
    const isAppCode =
      !url.pathname.startsWith("/pdfjs/") &&
      (url.pathname.endsWith(".css") ||
        url.pathname.endsWith(".js") ||
        url.pathname.endsWith(".mjs"));

    event.respondWith(
      (async () => {
        const shellCache = await caches.open(APP_SHELL_CACHE);
        const precached = await shellCache.match(url.pathname);
        if (precached && !isAppCode) return precached;

        const staticCache = await caches.open(STATIC_CACHE);

        if (isAppCode) {
          try {
            const res = await fetch(request);
            if (res && res.ok && res.status === 200) {
              const contentType = res.headers.get("content-type") || "";
              if (!contentType.includes("text/html")) {
                staticCache.put(request, res.clone()).catch(() => {});
              }
            }
            return res;
          } catch {
            const cached = await staticCache.match(request);
            if (cached) return cached;
            if (precached) return precached;
            return Response.error();
          }
        }

        const cached = await staticCache.match(request);

        const networkPromise = fetch(request)
          .then((res) => {
            if (res && res.ok && res.status === 200) {
              staticCache.put(request, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const fresh = await networkPromise;
        return fresh || Response.error();
      })(),
    );
  }
});

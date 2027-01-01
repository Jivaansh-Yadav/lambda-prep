import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { runWithDbEnv } from "./lib/db";
import { FILES_LIST_ENDPOINT, RESOURCE_DOWNLOAD_ENDPOINT } from "./lib/download-url";
import { handleResourceDownload } from "./lib/download-server";
import { handleFilesList, type CloudflareExecutionContext } from "./lib/files-list-server";
import { handleAdminSyncDownload } from "./lib/admin-sync-download-server";
import { ADMIN_SYNC_DOWNLOAD_ENDPOINT } from "./lib/browser-folder-sync";
import { BEACON_ENDPOINT, RESOURCE_TIME_ENDPOINT } from "./lib/engagement-metrics";
import { handleEngagementBeacon, handleResourceTimeBeacon } from "./lib/engagement-server";
import { ADMIN_STREAM_ENDPOINT, FLICKY_STREAM_ENDPOINT } from "./lib/ai-stream-client";
import { handleAdminStream, handleFlickyStream } from "./lib/ai-stream-server";
import { QUOTA_STATUS_ENDPOINT } from "./lib/quota-status";
import { handlePublicQuotaStatus } from "./lib/public-quota-server";
import { recordFunctionInvocation } from "./lib/function-invocation-tracker";
import { renderErrorPage } from "./lib/error-page";
import { resolveShortRedirect } from "./lib/redirects";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
// Security response headers. Applied in the server entry (rather than only
// in `public/_headers`, which is a Cloudflare Pages convention the current
// host ignores) so they ride along with every document this app serves.
//
// The CSP is scoped to what the app actually loads:
//   - drive.google.com        -> resource PDF previews (resource-watch)
//   - fonts.googleapis.com / fonts.gstatic.com -> DM Sans + Manrope
// 'unsafe-inline' for scripts is a deliberate, documented compromise: TanStack
// Start inlines its hydration and stream-boundary scripts on every document,
// and their contents differ per route, so neither a static hash nor a
// build-time nonce can cover them. Removing the directive without framework
// nonce support would break hydration on every page. What is left is narrowed:
// script-src-attr 'none' refuses inline *event handler* attributes (the usual
// payload of an HTML injection), and every sink the app actually needs is in
// the allowlists below. The JSON-LD block in __root.tsx is data
// (application/ld+json), not an executable script, so it is not governed by
// script-src at all.
//
// frame-ancestors allows https://*.e2b.app and https://*.eazo.dev/.ai — the
// Eazo sandbox preview host and production alias domains that embed this app
// in their own iframe (Creator's live Preview panel and in-app QR/test links).
// Without them the host shows its own clickjacking block page instead of the
// app. /admin opts out of that allowlist entirely: it is never meant to be
// embedded, and a framed admin panel is a clickjacking target (GH issue #6).
// ---------------------------------------------------------------------
const BASE_CSP_DIRECTIVES = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  // static.cloudflareinsights.com is the Cloudflare Web Analytics (RUM) beacon
  // loaded from __root.tsx; cloudflareinsights.com is where it POSTs its
  // measurements. Without both hosts the browser blocks the beacon and the
  // admin "Deep analytics" panel stays empty forever.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://static.cloudflareinsights.com https://cdn.jsdelivr.net",
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://drive.google.com https://www.google.com",
  // www.googleapis.com is the contribute form's upload target: the browser
  // PUTs the file straight to a Drive resumable-upload session instead of
  // posting it through this server (see lib/contribute-upload-client.ts).
  "connect-src 'self' https://cloudflareinsights.com https://www.googleapis.com https://cdn.jsdelivr.net",
  "frame-src 'self' blob: https://drive.google.com https://docs.google.com",
  "worker-src 'self' blob:",
  "form-action 'self'",
];

/** Everyone who may frame the public site (Eazo preview + production aliases). */
const PUBLIC_FRAME_ANCESTORS = "frame-ancestors 'self' https://*.e2b.app https://*.eazo.dev https://*.eazo.ai";

/** The admin panel is never embedded, not even by those hosts. */
const ADMIN_FRAME_ANCESTORS = "frame-ancestors 'none'";

/** True for /admin and everything below it. */
function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

function contentSecurityPolicy(pathname: string): string {
  const ancestors = isAdminPath(pathname) ? ADMIN_FRAME_ANCESTORS : PUBLIC_FRAME_ANCESTORS;
  return [...BASE_CSP_DIRECTIVES, ancestors].join("; ");
}

function securityHeaders(pathname: string): ReadonlyArray<readonly [string, string]> {
  return [
    ["Content-Security-Policy", contentSecurityPolicy(pathname)],
    // No X-Frame-Options header here: per the HTML/CSP spec, an enforced CSP
    // frame-ancestors directive makes browsers ignore X-Frame-Options, but it
    // is per-response - if a route sets X-Frame-Options itself and skips CSP,
    // SAMEORIGIN would silently re-block the Eazo preview iframe. Omitting it
    // keeps the allowlist in one place (frame-ancestors above); every current
    // browser enforces that directive, and the app registers nothing that
    // needs the IE/old-Safari-only fallback.
    ["X-Content-Type-Options", "nosniff"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    // Fullscreen is granted to self and to the embedded PDF viewer: the
    // resource viewer requests fullscreen on its own document, and Drive's
    // PDF viewer carries its own fullscreen button inside the frame. An
    // iframe `allow` attribute can only narrow this policy, never widen it,
    // so without this origin that button is a dead control.
    [
      "Permissions-Policy",
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self "https://drive.google.com")',
    ],
    ["Cross-Origin-Opener-Policy", "same-origin"],
  ];
}

function withSecurityHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  // Never clobber a header a route set deliberately.
  for (const [name, value] of securityHeaders(pathname)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Resolves the Cloudflare Workers/Pages `env` binding object.
 *
 * Nitro 3's Cloudflare Pages runtime calls `augmentReq(req, { env, context })`
 * and then invokes the SSR service with `fetch(request)` only — leaving the
 * `env` and `ctx` parameters `undefined`. Checking `request.runtime.cloudflare.env`
 * and `globalThis.__env__` ensures D1 (`env.DB`) and secrets (`ADMIN_PASSCODE`,
 * `ADMIN_SESSION_SECRET`) are always available in production and dev.
 */
function resolveCloudflareEnv(request: Request, env: unknown): unknown {
  if (typeof env === "object" && env !== null && Object.keys(env).length > 0) {
    return env;
  }
  const reqRuntime = (
    request as { runtime?: { cloudflare?: { env?: unknown; context?: unknown } } }
  ).runtime?.cloudflare?.env;
  if (typeof reqRuntime === "object" && reqRuntime !== null) {
    return reqRuntime;
  }
  const globalEnv = (globalThis as { __env__?: unknown }).__env__;
  if (typeof globalEnv === "object" && globalEnv !== null) {
    return globalEnv;
  }
  return env;
}

function resolveCloudflareCtx(request: Request, ctx: unknown): unknown {
  if (ctx !== undefined && ctx !== null) return ctx;
  return (request as { runtime?: { cloudflare?: { context?: unknown } } }).runtime?.cloudflare?.context;
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const startedAt = Date.now();
    // Short links (/drive, /github). public/_redirects covers hosts that read
    // it for edge-served requests; this covers the SSR entry, which some hosts
    // hand every request to before any redirect file is consulted.
    const url = new URL(request.url);
    const trackAndSecure = (response: Response): Response => {
      recordFunctionInvocation(url.pathname, response.status, Date.now() - startedAt);
      return withSecurityHeaders(response, url.pathname);
    };

    const shortLink = resolveShortRedirect(url);
    if (shortLink) {
      const redirectRes = new Response(null, {
        status: 302,
        headers: { location: shortLink, "cache-control": "public, max-age=300" },
      });
      recordFunctionInvocation(url.pathname, redirectRes.status, Date.now() - startedAt);
      return redirectRes;
    }

    const runtimeEnv = resolveCloudflareEnv(request, env);
    const runtimeCtx = resolveCloudflareCtx(request, ctx);

    if (url.pathname === QUOTA_STATUS_ENDPOINT) {
      return trackAndSecure(
        await runWithDbEnv(runtimeEnv, () => handlePublicQuotaStatus(request)),
      );
    }

    if (url.pathname === BEACON_ENDPOINT) {
      return trackAndSecure(await handleEngagementBeacon(request, runtimeEnv));
    }

    if (url.pathname === RESOURCE_TIME_ENDPOINT) {
      return trackAndSecure(await handleResourceTimeBeacon(request, runtimeEnv));
    }

    if (url.pathname === RESOURCE_DOWNLOAD_ENDPOINT) {
      const cfCtx = runtimeCtx as CloudflareExecutionContext | undefined;
      return trackAndSecure(
        await runWithDbEnv(runtimeEnv, () => handleResourceDownload(request, cfCtx)),
      );
    }

    if (url.pathname === FILES_LIST_ENDPOINT) {
      const cfCtx = runtimeCtx as CloudflareExecutionContext | undefined;
      return trackAndSecure(
        await runWithDbEnv(runtimeEnv, () => handleFilesList(request, cfCtx)),
      );
    }

    if (url.pathname === ADMIN_SYNC_DOWNLOAD_ENDPOINT) {
      return trackAndSecure(
        await runWithDbEnv(runtimeEnv, () => handleAdminSyncDownload(request)),
      );
    }

    if (url.pathname === FLICKY_STREAM_ENDPOINT) {
      try {
        return trackAndSecure(
          await runWithDbEnv(runtimeEnv, () => handleFlickyStream(request)),
        );
      } catch (error) {
        console.error('[server] /api/ai/flicky-stream crashed:', error);
        return trackAndSecure(new Response('Internal server error', { status: 500 }));
      }
    }

    if (url.pathname === ADMIN_STREAM_ENDPOINT) {
      try {
        return trackAndSecure(
          await runWithDbEnv(runtimeEnv, () => handleAdminStream(request)),
        );
      } catch (error) {
        console.error('[server] /api/ai/admin-stream crashed:', error);
        return trackAndSecure(new Response('Internal server error', { status: 500 }));
      }
    }

    try {
      const handler = await getServerEntry();
      const response = await runWithDbEnv(runtimeEnv, () =>
        handler.fetch(request, runtimeEnv, runtimeCtx),
      );
      return trackAndSecure(await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      console.error(error);
      return trackAndSecure(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
  },
};

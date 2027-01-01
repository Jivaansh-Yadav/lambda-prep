/**
 * Server-only handler for `GET /api/files[?folderId=<id>]`.
 *
 * Lists non-trashed items from the restricted Google Drive folder hierarchy
 * configured in D1 (`drive_integration`, row `id = 1`) using the read-only
 * Web Crypto RS256 token. Returns `md5Checksum` and `modifiedTime` so the
 * frontend can build immutable edge-cached `/api/resources/download?id=&v=` URLs
 * even for files uploaded between weekly catalog crawls.
 *
 * Responses are cached in Cloudflare's Edge Cache (`caches.default`) with a
 * short TTL (`s-maxage=300, stale-while-revalidate=600`) to protect the
 * 50-unit/call `files.list` quota during exam spikes.
 */

import {
  DRIVE_FOLDER_MIME,
  getDriveIntegrationConfig,
  isDescendantOfRootFolder,
  isDriveId,
  listDriveFolderFilesReadOnly,
  type DriveFileEntry,
} from "./drive-integration-server";
import { normalizeMd5Checksum } from "./download-url";
import { RateLimiter } from "./rate-limit";

export interface CloudflareExecutionContext {
  waitUntil?: ((promise: Promise<unknown>) => void) | undefined;
}

export interface EdgeCacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
}

const FILES_LIST_WINDOW_MS = 10 * 60 * 1000;
const MAX_LIST_REQUESTS_PER_IP = 60;
const FILES_LIST_CACHE_CONTROL = "public, max-age=120, s-maxage=900, stale-while-revalidate=3600";
const filesListLimiter = new RateLimiter();

export interface PublicDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size: string | null;
  modifiedTime: string | null;
  md5Checksum: string | null;
  isFolder: boolean;
}

function readRequestIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function getEdgeCache(): EdgeCacheLike | null {
  const cfCaches = (globalThis as { caches?: { default?: EdgeCacheLike } }).caches;
  return cfCaches?.default ?? null;
}

/** Builds a normalized edge-cache key URL for `/api/files` (strips unknown params). */
export function buildCanonicalFilesListCacheUrl(origin: string, folderId: string | null): string {
  const url = new URL("/api/files", origin);
  if (folderId && isDriveId(folderId)) {
    url.searchParams.set("folderId", folderId);
  }
  return url.toString();
}

function toPublicEntry(entry: DriveFileEntry): PublicDriveFileItem {
  return {
    id: entry.id,
    name: entry.name,
    mimeType: entry.mimeType,
    size: entry.size ?? null,
    modifiedTime: entry.modifiedTime ?? null,
    md5Checksum: normalizeMd5Checksum(entry.md5Checksum),
    isFolder: entry.mimeType === DRIVE_FOLDER_MIME,
  };
}

function jsonError(message: string, status: number, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  }
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

export async function handleFilesList(
  request: Request,
  ctx?: CloudflareExecutionContext,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonError("Method not allowed", 405, { Allow: "GET, HEAD" });
  }

  const url = new URL(request.url);
  const rawFolderId = url.searchParams.get("folderId")?.trim() ?? "";
  if (rawFolderId && !isDriveId(rawFolderId)) {
    return jsonError("Invalid folderId", 400);
  }

  const ip = readRequestIp(request);
  const rate = filesListLimiter.hit(`files|${ip}`, {
    max: MAX_LIST_REQUESTS_PER_IP,
    windowMs: FILES_LIST_WINDOW_MS,
  });
  if (rate.limited) {
    return jsonError("Too many listing requests. Please try again shortly.", 429, {
      "Retry-After": "60",
    });
  }

  const cache = getEdgeCache();
  const cacheKeyUrl = buildCanonicalFilesListCacheUrl(url.origin, rawFolderId || null);
  const cacheKey = new Request(cacheKeyUrl, { method: "GET" });

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return request.method === "HEAD"
          ? new Response(null, { status: cached.status, headers: cached.headers })
          : cached;
      }
    } catch {
      // Cache read failure should never block listing.
    }
  }

  const config = await getDriveIntegrationConfig();
  if (!config) {
    return jsonError("Drive integration is not configured.", 503);
  }

  const targetFolderId = rawFolderId || config.folderId;

  try {
    // Prevent arbitrary Drive folder enumeration: any subfolder outside the
    // configured root folder hierarchy is refused with 403.
    if (targetFolderId !== config.folderId) {
      const membership = await isDescendantOfRootFolder(config, targetFolderId);
      if (!membership.allowed || !membership.entry) {
        return jsonError("Folder not found or outside allowed root.", 403);
      }
      if (membership.entry.mimeType !== DRIVE_FOLDER_MIME) {
        return jsonError("Requested id is not a folder.", 400);
      }
    }

    const entries = await listDriveFolderFilesReadOnly(config, targetFolderId);
    const body = JSON.stringify({
      folderId: targetFolderId,
      files: entries.map(toPublicEntry),
    });

    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": FILES_LIST_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    });
    const response = new Response(body, { status: 200, headers });

    if (cache) {
      const putPromise = cache.put(cacheKey, response.clone()).catch(() => {});
      if (ctx?.waitUntil) {
        ctx.waitUntil(putPromise);
      }
    }

    return request.method === "HEAD"
      ? new Response(null, { status: 200, headers })
      : response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("HTTP 403") || message.includes("HTTP 429")) {
      return jsonError("Google Drive API is temporarily rate-limited. Please retry shortly.", 503, {
        "Retry-After": "60",
      });
    }
    console.error("Files list proxy failed:", err);
    return jsonError("Unable to list Drive folder right now.", 502);
  }
}

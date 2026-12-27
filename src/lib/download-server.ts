import {
  getDriveIntegrationConfig,
  isDescendantOfRootFolder,
  streamDriveFileReadOnly,
} from "./drive-integration-server";
import {
  buildContentDisposition,
  buildDriveDownloadUpstreamUrl,
  extractDriveConfirmToken,
  inferDownloadContentType,
  isValidDriveFileId,
  normalizeMd5Checksum,
  sanitizeDownloadFilename,
  type DownloadDispositionMode,
} from "./download-url";
import type { CloudflareExecutionContext, EdgeCacheLike } from "./files-list-server";
import { RateLimiter } from "./rate-limit";
import { resolveFileMetadata } from "./resource-lookup-server";

const DOWNLOAD_WINDOW_MS = 10 * 60 * 1000;
const MAX_DOWNLOADS_PER_IP = 120;
const MAX_RANGE_REQUESTS_PER_IP = 2400;
const downloadLimiter = new RateLimiter();

/** Cloudflare Free Plan maximum cacheable file size in `caches.default` (512 MiB). */
export const MAX_EDGE_CACHE_BYTES = 512 * 1024 * 1024;

/** Content-addressable immutable cache header used when `?v=<md5Checksum>` is known. */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** Fallback browser + edge cache header (1 hour local browser HTTP cache) when `md5Checksum` is unavailable. */
export const FALLBACK_CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=86400";

/** Fallback client browser cache header for `206 Partial Content` chunks (never stored in `caches.default`). */
export const FALLBACK_RANGE_CACHE_CONTROL = "public, max-age=3600";

/**
 * Returns the `Cache-Control` header for PDF `200` and `206` responses so the
 * client browser caches files locally (`max-age=3600` or 1-year `immutable`
 * when `?v=<md5Checksum>` is known) while `caches.default` only stores `200`s.
 */
export function buildPdfCacheControlHeader(
  effectiveVersion: string | null | undefined,
  status: 200 | 206,
): string {
  if (effectiveVersion) return IMMUTABLE_CACHE_CONTROL;
  return status === 206 ? FALLBACK_RANGE_CACHE_CONTROL : FALLBACK_CACHE_CONTROL;
}

const STORED_FILENAME_HEADER = "X-Lambda-Prep-Filename";
const STORED_CONTENT_RANGE_HEADER = "X-Lambda-Prep-Content-Range";

/** Maximum individual byte-range chunk size stored in Cloudflare Edge Cache (16 MiB). */
export const MAX_EDGE_CHUNK_CACHE_BYTES = 16 * 1024 * 1024;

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

function isDriveHtmlInterstitial(contentType: string | null, filename: string): boolean {
  const ct = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  return ct === "text/html" && !filename.toLowerCase().endsWith(".html");
}

function sanitizeRangeHeader(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^bytes=\d*-\d*$/i.test(trimmed) || trimmed.toLowerCase() === "bytes=-") {
    return null;
  }
  return trimmed;
}

/**
 * Builds the canonical Edge Cache URL for a file stream.
 *
 * Strips `mode` (`inline`/`attachment`) and all arbitrary query parameters so
 * viewing and downloading share a single cached binary object per
 * `(fileId, md5Checksum)` pair.
 */
export function buildCanonicalPdfCacheUrl(
  origin: string,
  fileId: string,
  version?: string | null | undefined,
): string {
  const url = new URL("/api/resources/download", origin);
  url.searchParams.set("id", fileId.trim());
  const normalizedVersion = normalizeMd5Checksum(version);
  if (normalizedVersion) {
    url.searchParams.set("v", normalizedVersion);
  }
  return url.toString();
}

/**
 * Builds the canonical Edge Cache URL for an individual byte-range chunk so
 * `caches.default` caches only the requested PDF slices (`206` converted to
 * `200` internally) without pulling or caching unread parts of the document.
 */
export function buildCanonicalPdfRangeCacheUrl(
  origin: string,
  fileId: string,
  version: string | null | undefined,
  rangeHeader: string,
): string {
  const url = new URL(buildCanonicalPdfCacheUrl(origin, fileId, version));
  url.searchParams.set("range", rangeHeader.trim().toLowerCase());
  return url.toString();
}

/** Detects Google Drive API quota/rate-limit error payloads (e.g. `downloadQuotaExceeded`). */
export function isDriveQuotaError(status: number, bodyText: string): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  return (
    bodyText.includes("downloadQuotaExceeded") ||
    bodyText.includes("userRateLimitExceeded") ||
    bodyText.includes("rateLimitExceeded") ||
    bodyText.includes("quotaExceeded")
  );
}

function buildCacheableHeaders(
  filename: string,
  upstreamHeaders: Headers,
  cacheControl: string,
  effectiveVersion?: string | null,
): Headers {
  const headers = new Headers();
  headers.set("Content-Type", inferDownloadContentType(filename, upstreamHeaders.get("content-type")));
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", cacheControl);
  headers.set("Accept-Ranges", "bytes");
  headers.set(STORED_FILENAME_HEADER, encodeURIComponent(filename));

  const contentLength = upstreamHeaders.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength)) {
    headers.set("Content-Length", contentLength);
  }
  const lastModified = upstreamHeaders.get("last-modified");
  if (lastModified) {
    headers.set("Last-Modified", lastModified);
  }
  const etag = effectiveVersion ? `"${effectiveVersion}"` : upstreamHeaders.get("etag");
  if (etag) {
    headers.set("ETag", etag);
  }
  return headers;
}

function buildClientHeaders(
  baseHeaders: Headers,
  fallbackFilename: string,
  mode: DownloadDispositionMode,
): Headers {
  const headers = new Headers(baseHeaders);
  const encodedStored = headers.get(STORED_FILENAME_HEADER);
  let resolvedName = fallbackFilename;
  if (encodedStored) {
    try {
      resolvedName = sanitizeDownloadFilename(decodeURIComponent(encodedStored), fallbackFilename);
    } catch {
      resolvedName = fallbackFilename;
    }
    headers.delete(STORED_FILENAME_HEADER);
  }
  const storedRange = headers.get(STORED_CONTENT_RANGE_HEADER);
  if (storedRange) {
    headers.set("Content-Range", storedRange);
    headers.delete(STORED_CONTENT_RANGE_HEADER);
  }
  headers.set("Content-Disposition", buildContentDisposition(resolvedName, mode));
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}

function isCacheableByteLength(headers: Headers, maxBytes = MAX_EDGE_CACHE_BYTES): boolean {
  const raw = headers.get("content-length");
  if (!raw) return maxBytes === MAX_EDGE_CACHE_BYTES;
  if (!/^\d+$/.test(raw)) return false;
  const bytes = Number(raw);
  return Number.isFinite(bytes) && bytes > 0 && bytes <= maxBytes;
}

/**
 * Fetches a catalog-allowlisted public Drive file without service-account
 * credentials, handling Google's large-file virus-scan HTML interstitial.
 * Only ever called for IDs already verified in the static catalog.
 */
async function fetchPublicDriveStream(
  fileId: string,
  method: "GET" | "HEAD",
  filename: string,
  rangeHeader?: string | null,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (rangeHeader) headers["Range"] = rangeHeader;

  let upstream = await fetch(buildDriveDownloadUpstreamUrl(fileId), {
    method,
    headers,
    redirect: "follow",
  });

  if (method === "GET" && isDriveHtmlInterstitial(upstream.headers.get("content-type"), filename)) {
    const html = await upstream.text();
    const tokens = extractDriveConfirmToken(html);
    if (tokens?.confirm || tokens?.uuid) {
      const retryUrl = new URL(buildDriveDownloadUpstreamUrl(fileId, tokens.confirm));
      if (tokens.uuid) retryUrl.searchParams.set("uuid", tokens.uuid);
      upstream = await fetch(retryUrl.toString(), {
        method: "GET",
        headers,
        redirect: "follow",
      });
    } else {
      return new Response("Unable to stream this file directly right now.", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }
  }

  return upstream;
}

/**
 * Handles `GET`/`HEAD /api/resources/download?id=<driveId>[&v=<md5>][&mode=inline]`
 * directly in `src/server.ts`.
 *
 * Streams raw bytes directly from a **restricted (private)** Google Drive v3
 * folder using D1 `drive_integration` credentials and a zero-dependency Web
 * Crypto `RS256` token (`drive.readonly`), backed by Cloudflare's Edge Cache
 * (`caches.default`). Individual `206` byte-range chunks are cached per range
 * only when requested, and full `200 OK` downloads are cached only when
 * requested directly — without ever buffering the PDF in Worker RAM.
 */
export async function handleResourceDownload(
  request: Request,
  ctx?: CloudflareExecutionContext,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }

  const url = new URL(request.url);
  const rawId = url.searchParams.get("id")?.trim() ?? "";
  if (!isValidDriveFileId(rawId)) {
    return new Response("Invalid file id", { status: 400 });
  }

  const mode: DownloadDispositionMode =
    url.searchParams.get("mode")?.trim().toLowerCase() === "inline" ? "inline" : "attachment";
  const requestedVersion = normalizeMd5Checksum(url.searchParams.get("v"));
  const rangeHeader = sanitizeRangeHeader(request.headers.get("range"));

  const ip = readRequestIp(request);
  const rate = downloadLimiter.hit(rangeHeader ? `range|${ip}` : `download|${ip}`, {
    max: rangeHeader ? MAX_RANGE_REQUESTS_PER_IP : MAX_DOWNLOADS_PER_IP,
    windowMs: DOWNLOAD_WINDOW_MS,
  });
  if (rate.limited) {
    return new Response("Too many download requests. Please try again shortly.", {
      status: 429,
      headers: { "retry-after": "60", "cache-control": "no-store" },
    });
  }

  const catalogMeta = await resolveFileMetadata(rawId);
  const catalogVersion = normalizeMd5Checksum(catalogMeta?.md5Checksum);
  const canonicalVersion = catalogVersion ?? requestedVersion;
  const fallbackFilename = sanitizeDownloadFilename(catalogMeta?.name ?? "resource.pdf");

  const cache = getEdgeCache();
  const canonicalUrl = buildCanonicalPdfCacheUrl(url.origin, rawId, canonicalVersion);
  const cacheKey = new Request(canonicalUrl, { method: "GET" });
  const rangeCacheKey =
    request.method === "GET" && rangeHeader
      ? new Request(buildCanonicalPdfRangeCacheUrl(url.origin, rawId, canonicalVersion, rangeHeader), {
          method: "GET",
        })
      : null;

  // Fast path: serve straight from Cloudflare Edge Cache before touching D1 or Drive.
  // Range requests check their dedicated chunk entry first so only accessed PDF parts are cached.
  if (cache) {
    try {
      if (rangeCacheKey) {
        const cachedChunk = await cache.match(rangeCacheKey);
        if (cachedChunk) {
          const headers = buildClientHeaders(cachedChunk.headers, fallbackFilename, mode);
          headers.set("X-Lambda-Cache", "HIT");
          return new Response(cachedChunk.body, {
            status: 206,
            headers,
          });
        }
      }
      const lookupReq =
        request.method === "GET" && rangeHeader
          ? new Request(canonicalUrl, { method: "GET", headers: { Range: rangeHeader } })
          : cacheKey;
      const cached = await cache.match(lookupReq);
      if (cached) {
        const headers = buildClientHeaders(cached.headers, fallbackFilename, mode);
        headers.set("X-Lambda-Cache", "HIT");
        return new Response(request.method === "HEAD" ? null : cached.body, {
          status: cached.status,
          headers,
        });
      }
    } catch {
      // Cache lookup failures fall through cleanly to Drive origin.
    }
  }

  const config = await getDriveIntegrationConfig();
  if (!config && !catalogMeta) {
    return new Response("Drive integration is not configured.", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }

  let resolvedFilename = fallbackFilename;
  let effectiveVersion = canonicalVersion;

  // Authorize every file ID: cataloged entries are already allowlisted;
  // live/unindexed items uploaded between weekly crawls must prove membership
  // under `drive_integration.folder_id` before any bytes are streamed.
  if (!catalogMeta && config) {
    try {
      const membership = await isDescendantOfRootFolder(config, rawId);
      if (!membership.allowed || !membership.entry) {
        return new Response("Resource not found", {
          status: 404,
          headers: { "cache-control": "no-store" },
        });
      }
      resolvedFilename = sanitizeDownloadFilename(membership.entry.name, "resource.pdf");
      if (!effectiveVersion) {
        effectiveVersion = normalizeMd5Checksum(membership.entry.md5Checksum);
      }
    } catch (err) {
      console.error("Drive folder membership check failed:", err);
      return new Response("Unable to verify resource access right now.", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }
  }

  try {
    const reqMethod = request.method === "HEAD" ? "HEAD" : "GET";
    // Forward `Range` on cache misses so PDF.js renders Page 1 of large
    // textbooks (e.g. 94 MB) in ~1s via 206 Partial Content instead of stalling
    // on a full download. Partial 206 responses are never written to
    // `caches.default`; only full 200 OK responses are stored there.
    let upstream: Response | null = null;
    let quotaHit = false;

    if (config) {
      const authedUpstream = await streamDriveFileReadOnly(config, rawId, reqMethod, rangeHeader);
      if (authedUpstream.ok || authedUpstream.status === 206 || authedUpstream.status === 416) {
        upstream = authedUpstream;
      } else {
        const errText =
          reqMethod === "GET" ? (await authedUpstream.text().catch(() => "")).slice(0, 500) : "";
        if (isDriveQuotaError(authedUpstream.status, errText)) {
          quotaHit = true;
        } else if (!catalogMeta) {
          upstream = authedUpstream;
        }
      }
    }

    if (quotaHit) {
      return new Response(
        "This file is temporarily busy on Google Drive. Please try again shortly.",
        {
          status: 503,
          headers: { "retry-after": "60", "cache-control": "no-store" },
        },
      );
    }

    // For catalog-allowlisted public PDFs when D1 credentials aren't configured
    // (e.g. local dev/preview) or the service account doesn't have direct access
    // to a public file, fall back cleanly to the direct Drive download stream so
    // PDF.js still renders every catalog PDF instead of showing a Drive iframe.
    if (!upstream && catalogMeta) {
      upstream = await fetchPublicDriveStream(rawId, reqMethod, resolvedFilename, rangeHeader);
    }

    if (!upstream) {
      return new Response("Upstream file download failed", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }

    if (upstream.status === 416) {
      const contentRange = upstream.headers.get("content-range");
      const headers = new Headers({ "cache-control": "no-store" });
      if (contentRange) headers.set("Content-Range", contentRange);
      return new Response("Range not satisfiable", { status: 416, headers });
    }

    if (!upstream.ok && upstream.status !== 206) {
      const errText =
        reqMethod === "GET" ? (await upstream.text().catch(() => "")).slice(0, 500) : "";

      if (upstream.status === 404) {
        return new Response("Resource not found", {
          status: 404,
          headers: { "cache-control": "no-store" },
        });
      }
      if (isDriveQuotaError(upstream.status, errText)) {
        return new Response(
          "This file is temporarily busy on Google Drive. Please try again shortly.",
          {
            status: 503,
            headers: { "retry-after": "60", "cache-control": "no-store" },
          },
        );
      }
      return new Response("Upstream file download failed", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }

    if (isDriveHtmlInterstitial(upstream.headers.get("content-type"), resolvedFilename)) {
      return new Response("Google Drive returned an unexpected HTML page instead of the file.", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }

    const status = upstream.status === 206 ? 206 : 200;
    const edgeCacheControl = buildPdfCacheControlHeader(effectiveVersion, 200);
    const clientCacheControl = buildPdfCacheControlHeader(effectiveVersion, status);
    const baseHeaders = buildCacheableHeaders(
      resolvedFilename,
      upstream.headers,
      edgeCacheControl,
      effectiveVersion,
    );
    const clientHeaders = buildClientHeaders(baseHeaders, resolvedFilename, mode);
    clientHeaders.set("X-Lambda-Cache", "MISS");
    if (status === 206) {
      const contentRange = upstream.headers.get("content-range");
      if (contentRange) clientHeaders.set("Content-Range", contentRange);
      // Allow browser disk/memory HTTP cache on 206 chunks (never stored in caches.default).
      clientHeaders.set("Cache-Control", clientCacheControl);
    }

    if (reqMethod === "HEAD" || !upstream.body) {
      return new Response(null, { status, headers: clientHeaders });
    }

    const writeCacheKeyUrl = buildCanonicalPdfCacheUrl(url.origin, rawId, effectiveVersion);
    const writeCacheKey = new Request(writeCacheKeyUrl, { method: "GET" });

    if (status === 206) {
      const contentRange = upstream.headers.get("content-range");
      const shouldCacheChunk =
        cache !== null &&
        rangeHeader !== null &&
        contentRange !== null &&
        isCacheableByteLength(baseHeaders, MAX_EDGE_CHUNK_CACHE_BYTES);

      if (shouldCacheChunk) {
        const [clientBody, cacheBody] = upstream.body.tee();
        const chunkHeaders = new Headers(baseHeaders);
        chunkHeaders.set("Cache-Control", clientCacheControl);
        chunkHeaders.set(STORED_CONTENT_RANGE_HEADER, contentRange);
        const writeChunkKey = new Request(
          buildCanonicalPdfRangeCacheUrl(url.origin, rawId, effectiveVersion, rangeHeader),
          { method: "GET" },
        );
        const putPromise = cache
          .put(writeChunkKey, new Response(cacheBody, { status: 200, headers: chunkHeaders }))
          .catch(() => {});
        if (ctx?.waitUntil) {
          ctx.waitUntil(putPromise);
        }
        return new Response(clientBody, { status: 206, headers: clientHeaders });
      }
      return new Response(upstream.body, { status: 206, headers: clientHeaders });
    }

    const shouldCache = cache !== null && status === 200 && isCacheableByteLength(baseHeaders);

    if (shouldCache) {
      const [clientBody, cacheBody] = upstream.body.tee();
      const cacheResponse = new Response(cacheBody, { status: 200, headers: baseHeaders });
      const putPromise = cache.put(writeCacheKey, cacheResponse).catch(() => {});
      if (ctx?.waitUntil) {
        ctx.waitUntil(putPromise);
      }
      return new Response(clientBody, { status: 200, headers: clientHeaders });
    }

    return new Response(upstream.body, { status: 200, headers: clientHeaders });
  } catch (err) {
    console.error("Resource download proxy failed:", err);
    return new Response("Download proxy error", {
      status: 502,
      headers: { "cache-control": "no-store" },
    });
  }
}

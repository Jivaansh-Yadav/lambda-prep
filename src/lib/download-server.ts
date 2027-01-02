import {
  exportDriveFileReadOnly,
  getDriveIntegrationConfig,
  isDescendantOfRootFolder,
  streamDriveFileReadOnly,
} from "./drive-integration-server";
import { getGoogleWorkspaceExportTarget } from "./document-reader";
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
import { extractColoFromCfRay, normalizeColoCode } from "./cf-edge-colo";
import type { CloudflareExecutionContext, EdgeCacheLike } from "./files-list-server";
import { isLinearizedPdfHeader, LINEARIZED_HEADER_SCAN_BYTES } from "./pdf-linearization";
import { RateLimiter } from "./rate-limit";
import { resolveFileByMd5, resolveFileMetadata } from "./resource-lookup-server";

const DOWNLOAD_WINDOW_MS = 10 * 60 * 1000;
const MAX_DOWNLOADS_PER_IP = 120;
const MAX_RANGE_REQUESTS_PER_IP = 2400;
const downloadLimiter = new RateLimiter();

/** Cloudflare Free Plan maximum cacheable file size in `caches.default` (512 MiB). */
export const MAX_EDGE_CACHE_BYTES = 512 * 1024 * 1024;

/** Content-addressable immutable cache header used when `?v=<md5Checksum>` is known. */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, s-maxage=31536000, immutable";

/** Fallback browser + edge cache header (1 hour browser, 24 hours edge) when `md5Checksum` is unavailable. */
export const FALLBACK_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400";

/** Fallback browser + edge cache header for `206 Partial Content` chunks (aligned blocks cached at edge via Cache Rule). */
export const FALLBACK_RANGE_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400";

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

/** Fixed aligned Cloudflare Edge Cache block size (2 MiB = 2,097,152 bytes). */
export const EDGE_BLOCK_BYTES = 2 * 1024 * 1024;

/** Default initial inline byte range end (first 512 KiB: bytes 0–524287). */
export const DEFAULT_INLINE_RANGE_END = 512 * 1024 - 1;

/** Maximum individual byte-range chunk size stored in Cloudflare Edge Cache (16 MiB). */
export const MAX_EDGE_CHUNK_CACHE_BYTES = 16 * 1024 * 1024;

// Note: never cache unresolved fetch Promises in module scope — Cloudflare Workers
// forbids sharing I/O across request contexts and throws "Cannot perform I/O on
// behalf of a different request", surfacing as an immediate HTTP 502.

export interface ParsedByteRangeResult {
  ok: true;
  start: number;
  end: number;
}

export interface InvalidByteRangeResult {
  ok: false;
}

/**
 * Strictly parses an HTTP `Range` header against a known `totalSize`.
 * Returns `{ ok: false }` for malformed, inverted, or out-of-bounds ranges
 * so callers respond with HTTP `416 Range Not Satisfiable`.
 * Clamps `end` strictly to `totalSize - 1`.
 */
export function parseByteRangeHeader(
  rangeHeader: string | null,
  totalSize: number,
  defaultEndInclusive: number = DEFAULT_INLINE_RANGE_END,
): ParsedByteRangeResult | InvalidByteRangeResult {
  if (!Number.isFinite(totalSize) || totalSize <= 0) {
    return { ok: false };
  }
  const maxByte = totalSize - 1;
  if (!rangeHeader) {
    return {
      ok: true,
      start: 0,
      end: Math.min(defaultEndInclusive, maxByte),
    };
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { ok: false };
  const rawStart = match[1]!;
  const rawEnd = match[2]!;
  if (!rawStart && !rawEnd) return { ok: false };

  let start: number;
  let end: number;

  if (!rawStart && rawEnd) {
    // Suffix byte range: bytes=-N (last N bytes)
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { ok: false };
    start = Math.max(0, totalSize - suffix);
    end = maxByte;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd ? Number.parseInt(rawEnd, 10) : maxByte;
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < 0 ||
    start >= totalSize ||
    start > end
  ) {
    return { ok: false };
  }

  return {
    ok: true,
    start,
    end: Math.min(end, maxByte),
  };
}

/**
 * Builds the synthetic Cloudflare Edge Cache key URL for a fixed 2 MB aligned
 * block uniquely keyed per `(fileId, md5Checksum | 'nomd5', blockIndex)`.
 */
export function buildCanonicalPdfBlockCacheUrl(
  origin: string,
  fileId: string,
  version: string | null | undefined,
  blockIndex: number,
): string {
  const url = new URL("/api/resources/download", origin);
  url.searchParams.set("id", fileId.trim());
  url.searchParams.set("v", normalizeMd5Checksum(version) ?? "nomd5");
  url.searchParams.set("block", String(Math.max(0, Math.floor(blockIndex))));
  return url.toString();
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

function buildPublicGoogleExportUrl(fileId: string, sourceMime: string): string | null {
  const mime = sourceMime.toLowerCase();
  const id = encodeURIComponent(fileId.trim());
  if (mime === "application/vnd.google-apps.document") {
    return `https://docs.google.com/document/d/${id}/export?format=pdf`;
  }
  if (mime === "application/vnd.google-apps.presentation") {
    return `https://docs.google.com/presentation/d/${id}/export/pdf`;
  }
  if (mime === "application/vnd.google-apps.spreadsheet") {
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;
  }
  return null;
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
  const rawMd5Param = normalizeMd5Checksum(url.searchParams.get("md5"));
  let rawId = url.searchParams.get("id")?.trim() ?? "";
  let preResolvedByMd5: Awaited<ReturnType<typeof resolveFileByMd5>> = null;
  if (!rawId && rawMd5Param) {
    preResolvedByMd5 = await resolveFileByMd5(rawMd5Param);
    if (!preResolvedByMd5) {
      return new Response("Resource not found for md5", { status: 404 });
    }
    rawId = preResolvedByMd5.fileId;
  }
  if (!isValidDriveFileId(rawId)) {
    return new Response("Invalid file id", { status: 400 });
  }

  const mode: DownloadDispositionMode =
    url.searchParams.get("mode")?.trim().toLowerCase() === "inline" ? "inline" : "attachment";
  const forceFullDownload = url.searchParams.get("full")?.trim() === "1";
  const requestedVersion = normalizeMd5Checksum(url.searchParams.get("v"));
  const rangeHeader = forceFullDownload ? null : sanitizeRangeHeader(request.headers.get("range"));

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

  const catalogMeta = preResolvedByMd5 ?? (await resolveFileMetadata(rawId));
  const catalogVersion = normalizeMd5Checksum(catalogMeta?.md5Checksum);
  const canonicalVersion = catalogVersion ?? requestedVersion;
  const catalogSizeBytes =
    catalogMeta?.size && Number.isFinite(catalogMeta.size) && catalogMeta.size > 0
      ? Math.trunc(catalogMeta.size)
      : null;
  const fallbackFilename = sanitizeDownloadFilename(catalogMeta?.name ?? "resource.pdf");

  const cache = getEdgeCache();
  const canonicalUrl = buildCanonicalPdfCacheUrl(url.origin, rawId, canonicalVersion);
  const cacheKey = new Request(canonicalUrl, { method: "GET" });

  let resolvedFilename = fallbackFilename;
  let effectiveVersion = canonicalVersion;
  let knownTotalSize = catalogSizeBytes;

  // Lazy D1 credential lookup so Edge Cache HITs execute ZERO D1 queries even on cold isolates.
  let loadedConfig: Awaited<ReturnType<typeof getDriveIntegrationConfig>> | undefined;
  const ensureConfig = async () => {
    if (loadedConfig === undefined) {
      loadedConfig = await getDriveIntegrationConfig();
    }
    return loadedConfig;
  };

  // Fixed 2 MB aligned block caching path is the single hot path for inline PDF viewing
  // & all Range requests when file size is known in O(1) from the catalog (zero legacy lookups).
  // Explicit `?full=1` bypasses slicing so offline saves always receive the full `200 OK` PDF.
  const isInlineAlignedCandidate =
    !forceFullDownload &&
    request.method === "GET" &&
    knownTotalSize !== null &&
    knownTotalSize > 0 &&
    (rangeHeader !== null || mode === "inline");

  // Capture the serving Cloudflare PoP IATA code from `request.cf.colo` or `CF-Ray`
  // so the PDF delivery badge popup can show which city's edge cached the file.
  const cfColo = normalizeColoCode(
    (request as Request & { cf?: { colo?: string | undefined } }).cf?.colo,
  );
  const requestEdgeColo = cfColo ?? extractColoFromCfRay(request.headers.get("cf-ray"));

  // Only check whole-file cache for non-aligned requests (e.g. `mode=attachment` or unknown size).
  if (cache && !isInlineAlignedCandidate) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = buildClientHeaders(cached.headers, fallbackFilename, mode);
        headers.set("X-Lambda-Cache", "HIT");
        if (requestEdgeColo) headers.set("X-Lambda-Edge-Colo", requestEdgeColo);
        return new Response(request.method === "HEAD" ? null : cached.body, {
          status: cached.status,
          headers,
        });
      }
    } catch {
      // Cache lookup failures fall through cleanly to Drive origin.
    }
  }

  // Authorize unindexed files (uploaded between crawls) before streaming any bytes.
  // Cataloged files are already allowlisted and never touch D1 or Drive on cache HITs.
  if (!catalogMeta) {
    const config = await ensureConfig();
    if (!config) {
      return new Response("Drive integration is not configured.", {
        status: 503,
        headers: { "cache-control": "no-store" },
      });
    }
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
      if (!knownTotalSize && membership.entry.size != null) {
        const parsed = Number(membership.entry.size);
        if (Number.isFinite(parsed) && parsed > 0) {
          knownTotalSize = Math.trunc(parsed);
        }
      }
    } catch (err) {
      console.error("Drive folder membership check failed:", err);
      return new Response("Unable to verify resource access right now.", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }
  }

  // Helper to fetch one exact 2 MB aligned block from Drive (never caches error/truncated payloads).
  const fetchUpstreamRange = async (
    blockRangeHeader: string,
    method: "GET" | "HEAD" = "GET",
  ): Promise<{ upstream: Response | null; quotaHit: boolean }> => {
    let upstream: Response | null = null;
    let quotaHit = false;
    const config = await ensureConfig();

    if (config) {
      const authedUpstream = await streamDriveFileReadOnly(config, rawId, method, blockRangeHeader);
      if (authedUpstream.ok || authedUpstream.status === 206 || authedUpstream.status === 416) {
        upstream = authedUpstream;
      } else {
        const errText =
          method === "GET" ? (await authedUpstream.text().catch(() => "")).slice(0, 500) : "";
        if (isDriveQuotaError(authedUpstream.status, errText)) {
          quotaHit = true;
        } else if (!catalogMeta) {
          upstream = authedUpstream;
        }
      }
    }
    if (!quotaHit && !upstream && catalogMeta) {
      upstream = await fetchPublicDriveStream(rawId, method, resolvedFilename, blockRangeHeader);
    }
    return { upstream, quotaHit };
  };

  // Fixed 2 MB aligned block caching path for inline PDF viewing & all Range requests
  // whenever total file size is known in O(1) from the catalog (or Drive metadata).
  const useAlignedBlocks =
    !forceFullDownload &&
    request.method === "GET" &&
    knownTotalSize !== null &&
    knownTotalSize > 0 &&
    (rangeHeader !== null || mode === "inline");

  if (useAlignedBlocks && knownTotalSize !== null) {
    const parsed = parseByteRangeHeader(rangeHeader, knownTotalSize, DEFAULT_INLINE_RANGE_END);
    if (!parsed.ok) {
      return new Response("Range not satisfiable", {
        status: 416,
        headers: {
          "Content-Range": `bytes */${knownTotalSize}`,
          "cache-control": "no-store",
        },
      });
    }

    const reqStart = parsed.start;
    const reqEnd = parsed.end;
    const startBlock = Math.floor(reqStart / EDGE_BLOCK_BYTES);
    const endBlock = Math.floor(reqEnd / EDGE_BLOCK_BYTES);
    const blockCacheControl = buildPdfCacheControlHeader(effectiveVersion, 200);
    const blockEtag = effectiveVersion ? `"${effectiveVersion}"` : undefined;
    const contentType = inferDownloadContentType(resolvedFilename, "application/pdf");

    // Per-request dedup only (strictly within the same Worker request I/O context).
    const requestInFlightBlocks = new Map<
      string,
      Promise<{ data: ArrayBuffer; hit: boolean; errorStatus?: number }>
    >();

    const fetchOrGetBlock = async (
      blockIndex: number,
      awaitCachePut = false,
    ): Promise<{ data: ArrayBuffer; hit: boolean; errorStatus?: number }> => {
      const blockStart = blockIndex * EDGE_BLOCK_BYTES;
      const blockEnd = Math.min(blockStart + EDGE_BLOCK_BYTES - 1, knownTotalSize - 1);
      const expectedLen = blockEnd - blockStart + 1;
      const blockKeyUrl = buildCanonicalPdfBlockCacheUrl(
        url.origin,
        rawId,
        effectiveVersion,
        blockIndex,
      );

      const sameReq = requestInFlightBlocks.get(blockKeyUrl);
      if (sameReq) {
        return sameReq;
      }

      const work = (async (): Promise<{ data: ArrayBuffer; hit: boolean; errorStatus?: number }> => {
        const blockCacheReq = new Request(blockKeyUrl, { method: "GET" });

        // 1) Check Cloudflare Edge Cache first (recovering silently from any corrupt/truncated entry).
        if (cache) {
          try {
            const cachedBlock = await cache.match(blockCacheReq);
            if (cachedBlock) {
              const cachedBuf = await cachedBlock.arrayBuffer();
              if (cachedBuf.byteLength === expectedLen) {
                return { data: cachedBuf, hit: true };
              }
              const deletable = cache as EdgeCacheLike & {
                delete?: (req: Request | string) => Promise<boolean>;
              };
              await deletable.delete?.(blockCacheReq)?.catch(() => {});
            }
          } catch {
            // Fall through cleanly to Drive origin.
          }
        }

        // 2) Fetch the exact 2 MB aligned block from Drive (isolated to this request context).
        try {
          const { upstream, quotaHit } = await fetchUpstreamRange(
            `bytes=${blockStart}-${blockEnd}`,
            "GET",
          );
          if (quotaHit) {
            return { data: new ArrayBuffer(0), hit: false, errorStatus: 503 };
          }
          if (!upstream) {
            return { data: new ArrayBuffer(0), hit: false, errorStatus: 502 };
          }
          if (upstream.status === 404) {
            return { data: new ArrayBuffer(0), hit: false, errorStatus: 404 };
          }
          if (upstream.status === 416) {
            return { data: new ArrayBuffer(0), hit: false, errorStatus: 416 };
          }
          const okFullSmallFile =
            upstream.status === 200 && blockStart === 0 && knownTotalSize <= EDGE_BLOCK_BYTES;
          if (upstream.status !== 206 && !okFullSmallFile) {
            const errText = (await upstream.text().catch(() => "")).slice(0, 500);
            if (isDriveQuotaError(upstream.status, errText)) {
              return { data: new ArrayBuffer(0), hit: false, errorStatus: 503 };
            }
            return {
              data: new ArrayBuffer(0),
              hit: false,
              errorStatus: upstream.status >= 400 ? upstream.status : 502,
            };
          }
          if (isDriveHtmlInterstitial(upstream.headers.get("content-type"), resolvedFilename)) {
            return { data: new ArrayBuffer(0), hit: false, errorStatus: 502 };
          }

          const rawBuf = await upstream.arrayBuffer();
          const finalBuf =
            upstream.status === 200 && okFullSmallFile && rawBuf.byteLength >= expectedLen
              ? rawBuf.slice(0, expectedLen)
              : rawBuf;

          if (finalBuf.byteLength !== expectedLen) {
            return { data: finalBuf, hit: false, errorStatus: 502 };
          }

          // Only populate caches.default when exact expected length matches (zero cache poisoning).
          if (cache) {
            const headers = new Headers({
              "Content-Type": contentType,
              "Content-Length": String(expectedLen),
              "Cache-Control": blockCacheControl,
              "Accept-Ranges": "bytes",
              "X-Content-Type-Options": "nosniff",
            });
            if (blockEtag) headers.set("ETag", blockEtag);
            const putPromise = cache
              .put(blockCacheReq, new Response(finalBuf.slice(0), { status: 200, headers }))
              .catch(() => {});
            if (awaitCachePut) {
              await putPromise;
            } else if (ctx?.waitUntil) {
              ctx.waitUntil(putPromise);
            }
          }
          return { data: finalBuf, hit: false };
        } catch (err) {
          const statusCode =
            err && typeof err === "object" && "status" in err
              ? Number((err as { status: unknown }).status)
              : 502;
          return { data: new ArrayBuffer(0), hit: false, errorStatus: statusCode };
        } finally {
          requestInFlightBlocks.delete(blockKeyUrl);
        }
      })();

      requestInFlightBlocks.set(blockKeyUrl, work);
      return work;
    };

    try {
      const blockResults = await Promise.all(
        Array.from({ length: endBlock - startBlock + 1 }, (_, idx) =>
          fetchOrGetBlock(startBlock + idx),
        ),
      );
      const failed = blockResults.find((r) => r.errorStatus !== undefined);
      if (failed) {
        if (failed.errorStatus === 404) {
          return new Response("Resource not found", {
            status: 404,
            headers: { "cache-control": "no-store" },
          });
        }
        if (failed.errorStatus === 416) {
          return new Response("Range not satisfiable", {
            status: 416,
            headers: {
              "Content-Range": `bytes */${knownTotalSize}`,
              "cache-control": "no-store",
            },
          });
        }
        if (failed.errorStatus === 503) {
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

      // Slice exact requested bytes across single or multiple 2 MB blocks.
      const totalSliceLen = reqEnd - reqStart + 1;
      let payload: Uint8Array;
      if (blockResults.length === 1) {
        const blockStart = startBlock * EDGE_BLOCK_BYTES;
        const localStart = reqStart - blockStart;
        payload = new Uint8Array(blockResults[0]!.data, localStart, totalSliceLen);
      } else {
        payload = new Uint8Array(totalSliceLen);
        let writeOffset = 0;
        for (let i = 0; i < blockResults.length; i++) {
          const bIdx = startBlock + i;
          const bStart = bIdx * EDGE_BLOCK_BYTES;
          const sliceStart = Math.max(reqStart, bStart) - bStart;
          const sliceEnd = Math.min(reqEnd + 1, bStart + blockResults[i]!.data.byteLength) - bStart;
          const piece = new Uint8Array(blockResults[i]!.data, sliceStart, sliceEnd - sliceStart);
          payload.set(piece, writeOffset);
          writeOffset += piece.byteLength;
        }
      }

      const allBlocksHit = blockResults.every((r) => r.hit);
      const isLinearized =
        startBlock === 0 && blockResults[0]!.data.byteLength > 0
          ? isLinearizedPdfHeader(
              new Uint8Array(
                blockResults[0]!.data,
                0,
                Math.min(LINEARIZED_HEADER_SCAN_BYTES, blockResults[0]!.data.byteLength),
              ),
            )
          : null;

      // Tail prefetch is only needed for unlinearized PDFs (whose xref table sits at EOF).
      // Linearized PDFs keep Page 1 + primary hint tables at the front, so warming the
      // final 2 MB block wastes an extra Drive request and 2 MB of egress.
      const lastBlockIndex = Math.floor((knownTotalSize - 1) / EDGE_BLOCK_BYTES);
      if (startBlock === 0 && isLinearized !== true && lastBlockIndex > 0 && cache && ctx?.waitUntil) {
        try {
          const tailKeyUrl = buildCanonicalPdfBlockCacheUrl(
            url.origin,
            rawId,
            effectiveVersion,
            lastBlockIndex,
          );
          const tailReq = new Request(tailKeyUrl, { method: "GET" });
          ctx.waitUntil(
            (async () => {
              try {
                const already = await cache.match(tailReq);
                if (!already) {
                  await fetchOrGetBlock(lastBlockIndex, true);
                }
              } catch {
                // Silent failure on background tail prefetch.
              }
            })(),
          );
        } catch {
          // Silent failure scheduling background tail prefetch.
        }
      }

      const respHeaders = new Headers({
        "Content-Type": contentType,
        "Content-Range": `bytes ${reqStart}-${reqEnd}/${knownTotalSize}`,
        "Content-Length": String(payload.byteLength),
        "Accept-Ranges": "bytes",
        "Cache-Control": buildPdfCacheControlHeader(effectiveVersion, 206),
        "Content-Disposition": buildContentDisposition(resolvedFilename, mode),
        "X-Content-Type-Options": "nosniff",
        "X-Lambda-Cache": allBlocksHit ? "HIT" : "MISS",
      });
      if (isLinearized !== null) {
        respHeaders.set("X-Lambda-Linearized", isLinearized ? "1" : "0");
      }
      if (requestEdgeColo) {
        respHeaders.set("X-Lambda-Edge-Colo", requestEdgeColo);
      }
      if (blockEtag) respHeaders.set("ETag", blockEtag);

      return new Response(payload.slice(), { status: 206, headers: respHeaders });
    } catch (err) {
      console.error("Aligned block PDF proxy failed:", err);
      return new Response("Download proxy error", {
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

    const exportTarget = getGoogleWorkspaceExportTarget(catalogMeta?.mimeType);
    if (exportTarget && !resolvedFilename.toLowerCase().endsWith(exportTarget.extension)) {
      resolvedFilename = `${resolvedFilename}${exportTarget.extension}`;
    }

    const config = await ensureConfig();
    if (config) {
      const authedUpstream = exportTarget
        ? await exportDriveFileReadOnly(config, rawId, exportTarget.mimeType, reqMethod)
        : await streamDriveFileReadOnly(config, rawId, reqMethod, rangeHeader);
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

    // For catalog-allowlisted public PDFs / Office docs / Google Workspace files
    // when D1 credentials aren't configured or the service account lacks access,
    // fall back cleanly to the direct Drive download or native export stream.
    if (!upstream && catalogMeta) {
      const publicExportUrl =
        exportTarget && catalogMeta.mimeType
          ? buildPublicGoogleExportUrl(rawId, catalogMeta.mimeType)
          : null;
      if (publicExportUrl) {
        upstream = await fetch(publicExportUrl, { method: reqMethod, redirect: "follow" });
      } else {
        upstream = await fetchPublicDriveStream(rawId, reqMethod, resolvedFilename, rangeHeader);
      }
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
    if (requestEdgeColo) clientHeaders.set("X-Lambda-Edge-Colo", requestEdgeColo);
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

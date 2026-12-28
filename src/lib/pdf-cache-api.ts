/**
 * Browser Cache API persistence for PDF byte-range chunks (`pdf-chunks-v1`)
 * with strict quota-exceeded LRU/FIFO eviction, version housekeeping,
 * corrupt-entry recovery, and restricted WebView/incognito fallbacks.
 */
import { normalizeMd5Checksum } from "./download-url";
import { logDevEvent } from "./dev-console";

export const PDF_CACHE_NAME = "pdf-chunks-v1";
export const MAX_PDF_CACHE_ENTRIES = 300;
export const EVICT_ON_QUOTA_COUNT = 35;
/** Retain browser-cached PDF chunks for 7 days (1 week). */
export const PDF_CHUNK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Default initial/hover chunk size: first 512 KB (bytes 0–524287). */
export const HOVER_PREFETCH_BYTES = 512 * 1024;

let housekeepingScheduled = false;
let cacheUnavailable = false;

/**
 * Builds a stable synthetic cache-key URL for one exact byte range so
 * Cache API entries are uniquely scoped per `(fileId, md5Checksum, start-end)`.
 */
export function buildBrowserChunkCacheUrl(
  fileId: string,
  md5Checksum: string | null | undefined,
  startByte: number,
  endByteInclusive: number,
): string {
  const safeVersion = normalizeMd5Checksum(md5Checksum) ?? "nomd5";
  const safeStart = Math.max(0, Math.floor(startByte));
  const safeEnd = Math.max(safeStart, Math.floor(endByteInclusive));
  const params = new URLSearchParams({
    id: fileId.trim(),
    v: safeVersion,
    range: `${safeStart}-${safeEnd}`,
  });
  return `https://pdf-cache.local/chunk?${params.toString()}`;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { name?: unknown; code?: unknown };
  return record.name === "QuotaExceededError" || record.code === 22;
}

/**
 * Safely opens the `pdf-chunks-v1` CacheStorage bucket. Returns `null` in SSR,
 * private browsing modes, or restricted WebViews where `caches.open()` throws.
 */
export async function openPdfCache(): Promise<Cache | null> {
  if (cacheUnavailable) return null;
  if (typeof window === "undefined" || !("caches" in window) || !window.caches) {
    return null;
  }
  try {
    return await window.caches.open(PDF_CACHE_NAME);
  } catch {
    cacheUnavailable = true;
    return null;
  }
}

/** Resets internal availability flags (intended for unit tests only). */
export function __resetPdfCacheStateForTests(): void {
  cacheUnavailable = false;
  housekeepingScheduled = false;
}

/**
 * Evicts the oldest `count` entries from `pdf-chunks-v1` (FIFO via `cache.keys()`).
 */
export async function evictOldestPdfCacheEntries(cache: Cache, count: number): Promise<number> {
  if (count <= 0) return 0;
  try {
    const keys = await cache.keys();
    const toDelete = keys.slice(0, Math.min(count, keys.length));
    let removed = 0;
    for (const req of toDelete) {
      try {
        if (await cache.delete(req)) removed += 1;
      } catch {
        // Continue deleting remaining entries cleanly.
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

/**
 * Enforces the `MAX_PDF_CACHE_ENTRIES` cap and deletes any legacy
 * `pdf-chunks-*` cache buckets that do not match `PDF_CACHE_NAME`.
 */
export async function runPdfCacheHousekeeping(
  maxEntries: number = MAX_PDF_CACHE_ENTRIES,
): Promise<{ deletedLegacyBuckets: number; evictedEntries: number }> {
  let deletedLegacyBuckets = 0;
  let evictedEntries = 0;

  if (typeof window === "undefined" || !("caches" in window) || !window.caches) {
    return { deletedLegacyBuckets, evictedEntries };
  }

  try {
    if (typeof window.caches.keys === "function") {
      const names = await window.caches.keys();
      for (const name of names) {
        if (name !== PDF_CACHE_NAME && (name.startsWith("pdf-chunks") || name.startsWith("lambda-pdf-"))) {
          try {
            if (await window.caches.delete(name)) {
              deletedLegacyBuckets += 1;
            }
          } catch {
            // Ignore per-bucket deletion errors.
          }
        }
      }
    }
  } catch {
    // Ignore restricted WebView errors on caches.keys().
  }

  const cache = await openPdfCache();
  if (!cache) return { deletedLegacyBuckets, evictedEntries };

  try {
    const now = Date.now();
    const keys = await cache.keys();
    const remainingKeys: Request[] = [];
    for (const req of keys) {
      try {
        const res = await cache.match(req);
        const cachedAt = Number(res?.headers.get("x-lambda-cached-at") ?? "0");
        if (Number.isFinite(cachedAt) && cachedAt > 0 && now - cachedAt > PDF_CHUNK_CACHE_TTL_MS) {
          if (await cache.delete(req)) evictedEntries += 1;
          continue;
        }
      } catch {
        // Keep checking other keys cleanly.
      }
      remainingKeys.push(req);
    }
    if (remainingKeys.length > maxEntries) {
      evictedEntries += await evictOldestPdfCacheEntries(cache, remainingKeys.length - maxEntries);
    }
  } catch {
    // Ignore housekeeping failures so viewer remains responsive.
  }

  return { deletedLegacyBuckets, evictedEntries };
}

/** Schedules cache housekeeping once during browser idle time. */
export function schedulePdfCacheHousekeeping(): void {
  if (housekeepingScheduled || typeof window === "undefined") return;
  housekeepingScheduled = true;
  const run = () => {
    void runPdfCacheHousekeeping().then(({ deletedLegacyBuckets, evictedEntries }) => {
      logDevEvent("cache", "Chunk cache housekeeping complete", {
        detail: `evicted ${evictedEntries} · legacy buckets ${deletedLegacyBuckets} · TTL 7d`,
      });
    });
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === "function") {
    win.requestIdleCallback(run, { timeout: 2500 });
  } else {
    window.setTimeout(run, 1200);
  }
}

export interface CachedPdfChunkResult {
  data: Uint8Array;
  headers: Headers;
}

/**
 * Reads an exact byte-range chunk plus its stored response headers from `pdf-chunks-v1`.
 * Verifies `byteLength === (endByteInclusive - startByte + 1)`; if corrupt or
 * zero-byte, deletes the entry and returns `null` so the caller refetches live.
 */
export async function readCachedPdfChunkWithMeta(
  fileId: string,
  md5Checksum: string | null | undefined,
  startByte: number,
  endByteInclusive: number,
): Promise<CachedPdfChunkResult | null> {
  const expectedLength = endByteInclusive - startByte + 1;
  if (expectedLength <= 0) return null;

  const cache = await openPdfCache();
  if (!cache) return null;

  const keyUrl = buildBrowserChunkCacheUrl(fileId, md5Checksum, startByte, endByteInclusive);
  try {
    const hit = await cache.match(keyUrl);
    if (!hit) return null;
    const cachedAt = Number(hit.headers.get("x-lambda-cached-at") ?? "0");
    if (Number.isFinite(cachedAt) && cachedAt > 0 && Date.now() - cachedAt > PDF_CHUNK_CACHE_TTL_MS) {
      await cache.delete(keyUrl).catch(() => {});
      return null;
    }
    const buffer = await hit.arrayBuffer();
    if (buffer.byteLength !== expectedLength) {
      // Corrupt or partial entry: remove immediately and fall back to network.
      await cache.delete(keyUrl).catch(() => {});
      return null;
    }
    return { data: new Uint8Array(buffer), headers: hit.headers };
  } catch {
    return null;
  }
}

/**
 * Reads an exact byte-range chunk from `pdf-chunks-v1`.
 * Verifies `byteLength === (endByteInclusive - startByte + 1)`; if corrupt or
 * zero-byte, deletes the entry and returns `null` so the caller refetches live.
 */
export async function readCachedPdfChunk(
  fileId: string,
  md5Checksum: string | null | undefined,
  startByte: number,
  endByteInclusive: number,
): Promise<Uint8Array | null> {
  const result = await readCachedPdfChunkWithMeta(fileId, md5Checksum, startByte, endByteInclusive);
  return result ? result.data : null;
}

/**
 * Writes a verified byte-range chunk to `pdf-chunks-v1` asynchronously.
 * - Never writes truncated or zero-byte buffers.
 * - On `QuotaExceededError`, evicts oldest 35 entries and retries once.
 * - Trims oldest entries when total count exceeds `MAX_PDF_CACHE_ENTRIES`.
 */
export async function writeCachedPdfChunk(
  fileId: string,
  md5Checksum: string | null | undefined,
  startByte: number,
  endByteInclusive: number,
  data: Uint8Array,
  extraHeaders?: Record<string, string>,
): Promise<boolean> {
  const expectedLength = endByteInclusive - startByte + 1;
  if (expectedLength <= 0) {
    return false;
  }

  // Clone synchronously BEFORE any `await` because PDF.js may transfer/detach
  // the caller's ArrayBuffer to its Web Worker on the very next microtask.
  let copy: Uint8Array<ArrayBuffer>;
  try {
    if (data.byteLength !== expectedLength) {
      return false;
    }
    copy = data.slice();
  } catch {
    return false;
  }

  const cache = await openPdfCache();
  if (!cache) return false;

  const keyUrl = buildBrowserChunkCacheUrl(fileId, md5Checksum, startByte, endByteInclusive);

  const buildResponse = () =>
    new Response(copy.slice(), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(expectedLength),
        "X-Lambda-Cached-At": String(Date.now()),
        ...extraHeaders,
      },
    });

  try {
    await cache.put(keyUrl, buildResponse());
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      return false;
    }
    // Budget Android recovery: evict oldest 35 entries and retry once.
    const removed = await evictOldestPdfCacheEntries(cache, EVICT_ON_QUOTA_COUNT);
    if (removed <= 0) return false;
    try {
      await cache.put(keyUrl, buildResponse());
    } catch {
      return false;
    }
  }

  // Soft cap enforcement so device storage stays within ~150 MB (300 x 512 KB).
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_PDF_CACHE_ENTRIES) {
      await evictOldestPdfCacheEntries(cache, keys.length - MAX_PDF_CACHE_ENTRIES);
    }
  } catch {
    // Ignore non-fatal trim failure.
  }

  return true;
}

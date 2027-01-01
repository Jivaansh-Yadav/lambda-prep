import type { PDFDataRangeTransport } from "pdfjs-dist";
import { extractEdgeColo } from "./cf-edge-colo";
import {
  readCachedPdfChunk,
  readCachedPdfChunkWithMeta,
  writeCachedPdfChunk,
} from "./pdf-cache-api";
import {
  LINEARIZED_FIRST_PAGE_WARMUP_MAX_BYTES,
  LINEARIZED_PAGE_CHUNK_BYTES,
  parseLinearizedPdfHeader,
  type LinearizedPdfInfo,
} from "./pdf-linearization";
import {
  isHardServerQuota1027,
  isServerQuotaFallbackStatus,
  markRuntimeQuotaHit,
} from "./quota-status";

/** Default initial/jump byte-range cutoff (512 KiB) for fast cold Drive cover paint. */
export const DEFAULT_PDF_CHUNK_SIZE = 512 * 1024;

/** Canonical Cloudflare + Browser Cache API aligned block unit (2 MiB = 2,097,152 bytes). */
export const ALIGNED_BLOCK_BYTES = 2 * 1024 * 1024;

/** Number of initial network invocations on a CF Edge Cache HIT kept at 512 KiB for snappy Page 1 & xref reads. */
export const EDGE_HIT_INITIAL_CHUNKS = 4;

/** Baseline Drive origin sequential aligned window (4 MiB = 2 × 2 MiB aligned blocks). */
export const SEQUENTIAL_BLOCK_BYTES = 4 * 1024 * 1024;

/** Ramped Drive origin sequential aligned window (8 MiB = 4 × 2 MiB aligned blocks). */
export const MAX_SEQUENTIAL_BLOCK_BYTES = 8 * 1024 * 1024;

/** Cap simultaneous byte-range fetches so large flat-page-tree PDFs do not flood browser/Drive sockets. */
export const MAX_CONCURRENT_RANGE_FETCHES = 8;

/** Cap automatic background prefetch to 3 aligned chunks ahead of the current page. */
export const MAX_AUTO_PREFETCH_CHUNKS = 3;

const KiB = 1024;
const MiB = 1024 * 1024;

/**
 * Adaptive chunking mode:
 * - `"cover"`: initial open / Page 1 cover fetch (`512 KiB`)
 * - `"sequential"`: contiguous scrolling / background prefetch (`2 MiB` on HIT after first 4 invokes; `4 MiB -> 8 MiB` on Drive MISS)
 * - `"jump"`: random seek / page jump (`512 KiB` during first 4 HIT invokes, `2 MiB` on HIT after, `4 MiB` on Drive MISS)
 */
export type PdfChunkMode = "cover" | "sequential" | "jump";

export interface AdaptiveChunkProfile {
  /** Initial cover chunk size in bytes (`512 KiB`). */
  coverChunkBytes: number;
  /** Baseline Drive sequential/background chunk size in bytes (`4 MiB` aligned). */
  sequentialChunkBytes: number;
  /** Ramped Drive sequential/background chunk size in bytes (`8 MiB` aligned). */
  maxSequentialChunkBytes: number;
  /** Targeted chunk size used when jumping to a far page (`2 MiB` aligned block). */
  jumpChunkBytes: number;
}

/**
 * Chooses aligned chunk sizes tailored to the PDF's total byte size:
 * - Small (<= 1 MiB): exact cover (<= 1 MiB), 256 KiB jump
 * - Medium (<= 10 MiB): 512 KiB cover, 2 MiB aligned jump, 4 MiB -> 8 MiB sequential (capped by file size)
 * - Large/Huge (> 10 MiB): 512 KiB cover, 2 MiB aligned jump, 4 MiB -> 8 MiB aligned sequential
 */
export function computeAdaptiveChunkProfile(
  totalBytes: number | null | undefined,
): AdaptiveChunkProfile {
  if (!totalBytes || !Number.isFinite(totalBytes) || totalBytes <= 0) {
    return {
      coverChunkBytes: 512 * KiB,
      sequentialChunkBytes: SEQUENTIAL_BLOCK_BYTES,
      maxSequentialChunkBytes: MAX_SEQUENTIAL_BLOCK_BYTES,
      jumpChunkBytes: ALIGNED_BLOCK_BYTES,
    };
  }
  if (totalBytes <= 1 * MiB) {
    const exact = Math.max(64 * KiB, Math.floor(totalBytes));
    return {
      coverChunkBytes: exact,
      sequentialChunkBytes: exact,
      maxSequentialChunkBytes: exact,
      jumpChunkBytes: Math.min(256 * KiB, exact),
    };
  }
  if (totalBytes <= 10 * MiB) {
    const capped = Math.floor(totalBytes);
    return {
      coverChunkBytes: 512 * KiB,
      sequentialChunkBytes: Math.min(SEQUENTIAL_BLOCK_BYTES, capped),
      maxSequentialChunkBytes: Math.min(MAX_SEQUENTIAL_BLOCK_BYTES, capped),
      jumpChunkBytes: Math.min(ALIGNED_BLOCK_BYTES, capped),
    };
  }
  return {
    coverChunkBytes: 512 * KiB,
    sequentialChunkBytes: SEQUENTIAL_BLOCK_BYTES,
    maxSequentialChunkBytes: MAX_SEQUENTIAL_BLOCK_BYTES,
    jumpChunkBytes: ALIGNED_BLOCK_BYTES,
  };
}

/**
 * Computes the target HTTP Range length for the current adaptive mode,
 * sequential scroll streak, and cache origin.
 */
export function getTargetChunkBytes(
  mode: PdfChunkMode,
  sequentialStreak: number,
  profile: AdaptiveChunkProfile,
  cacheSource: PdfCacheSource = "miss",
  networkInvocations = 0,
): number {
  if (mode === "cover") return profile.coverChunkBytes;
  if (cacheSource === "hit") {
    return networkInvocations < EDGE_HIT_INITIAL_CHUNKS
      ? profile.coverChunkBytes
      : Math.min(ALIGNED_BLOCK_BYTES, profile.maxSequentialChunkBytes);
  }
  if (cacheSource === "browser") {
    return Math.min(ALIGNED_BLOCK_BYTES, profile.maxSequentialChunkBytes);
  }
  // Drive MISS: use 4 MiB aligned chunks and ramp to 8 MiB on sustained sequential reads.
  return sequentialStreak >= 2
    ? profile.maxSequentialChunkBytes
    : profile.sequentialChunkBytes;
}

/**
 * Aligns a PDF.js `[begin, end)` range request onto Cloudflare's 2 MiB block grid:
 * - On CF Edge Cache `HIT` during the first 4 network invocations: keeps exact `512 KiB` slices (fast Page 1 & xref)
 * - On CF Edge Cache `HIT` after 4 invocations (or `browser` miss): aligns to `2 MiB` blocks
 * - On Drive `MISS`: aligns to `4 MiB` blocks, ramping to `8 MiB` on sustained sequential reads
 * Never shrinks below `[begin, end)` so PDF.js always receives every requested byte.
 */
export function resolveAdaptiveFetchWindow(options: {
  begin: number;
  end: number;
  totalBytes: number;
  mode: PdfChunkMode;
  sequentialStreak: number;
  profile: AdaptiveChunkProfile;
  alignToBlocks?: boolean;
  cacheSource?: PdfCacheSource;
  networkInvocations?: number;
  isLinearized?: boolean;
}): { fetchBegin: number; fetchEnd: number; targetBytes: number } {
  const {
    totalBytes,
    mode,
    sequentialStreak,
    profile,
    alignToBlocks = true,
    cacheSource = "miss",
    networkInvocations = 0,
    isLinearized = false,
  } = options;
  const rawBegin = Math.max(0, Math.floor(options.begin));
  const requestedEnd = Math.min(totalBytes, Math.floor(options.end));
  const targetBytes = getTargetChunkBytes(
    mode,
    sequentialStreak,
    profile,
    cacheSource,
    networkInvocations,
  );

  // Linearized PDFs organize page objects + streams contiguously, so fetch the
  // exact demanded range with zero 2 MiB / 4 MiB / 8 MiB over-fetching.
  // During the first 4 network invocations on a warm CF Edge Cache HIT, also keep
  // exact 512 KiB slices so Page 1 & xref render fast.
  const exactHitBootstrap =
    cacheSource === "hit" && networkInvocations < EDGE_HIT_INITIAL_CHUNKS;

  if (!alignToBlocks || exactHitBootstrap || isLinearized) {
    return {
      fetchBegin: rawBegin,
      fetchEnd: requestedEnd,
      targetBytes: isLinearized ? Math.max(0, requestedEnd - rawBegin) : targetBytes,
    };
  }

  const alignedBegin = Math.floor(rawBegin / ALIGNED_BLOCK_BYTES) * ALIGNED_BLOCK_BYTES;
  const expandedEnd = Math.min(
    totalBytes,
    Math.max(
      Math.ceil(requestedEnd / ALIGNED_BLOCK_BYTES) * ALIGNED_BLOCK_BYTES,
      alignedBegin + targetBytes,
    ),
  );
  return {
    fetchBegin: alignedBegin,
    fetchEnd: expandedEnd,
    targetBytes,
  };
}

/** Classifies a page navigation delta into sequential vs jump mode. */
export function classifyPageNavigation(prevPage: number, nextPage: number): PdfChunkMode {
  const delta = Math.abs(Math.floor(nextPage) - Math.floor(prevPage));
  if (delta <= 2) return "sequential";
  return "jump";
}

export interface ParsedContentRange {
  start: number;
  end: number;
  total: number;
}

export type PdfCacheSource = "browser" | "hit" | "miss";

export interface ChunkProgressSnapshot {
  chunksLoaded: number;
  bytesLoaded: number;
  totalBytes: number;
  lastRangeLabel: string;
  mode: PdfChunkMode;
  lastChunkBytes: number;
  targetChunkBytes: number;
  isEdgeCached: boolean;
  cacheSource: PdfCacheSource;
  /** 3-letter Cloudflare IATA edge code (e.g. `"BOM"`), extracted from `X-Lambda-Edge-Colo` or `CF-Ray`. */
  edgeColo: string | null;
}

/** Number of paused retries on HTTP 429/503 before falling back to Google Drive preview. */
export const RATE_LIMIT_MAX_RETRIES = 3;
/** Pause duration between each 429 retry attempt (3 seconds). */
export const RATE_LIMIT_RETRY_DELAY_MS = 3000;

export class PdfRangeHttpError extends Error {
  readonly status: number;
  readonly bodySnippet: string | undefined;

  constructor(status: number, message: string, bodySnippet?: string) {
    super(message);
    this.name = "PdfRangeHttpError";
    this.status = status;
    this.bodySnippet = bodySnippet;
  }
}

/** Returns true when an error indicates Cloudflare HTTP 1027 (Worker daily request quota exceeded). */
export function isHardQuota1027Error(err: unknown): boolean {
  if (err instanceof PdfRangeHttpError) {
    return isHardServerQuota1027(err.status, err.bodySnippet);
  }
  if (err && typeof err === "object" && "status" in err) {
    const status = Number((err as { status: unknown }).status);
    const snippet =
      "bodySnippet" in err && typeof (err as { bodySnippet?: unknown }).bodySnippet === "string"
        ? (err as { bodySnippet: string }).bodySnippet
        : undefined;
    if (isHardServerQuota1027(status, snippet)) return true;
  }
  const msg = err instanceof Error ? err.message : "";
  return isHardServerQuota1027(0, msg);
}

/** Returns true when a PDF load failure indicates HTTP 1027 / 429 / 503 server quota or rate limiting. */
export function isRateLimitedPdfError(err: unknown): boolean {
  if (err instanceof PdfRangeHttpError) {
    return isServerQuotaFallbackStatus(err.status, err.bodySnippet);
  }
  if (err && typeof err === "object" && "status" in err) {
    const status = Number((err as { status: unknown }).status);
    const snippet =
      "bodySnippet" in err && typeof (err as { bodySnippet?: unknown }).bodySnippet === "string"
        ? (err as { bodySnippet: string }).bodySnippet
        : undefined;
    if (isServerQuotaFallbackStatus(status, snippet)) return true;
  }
  const msg = err instanceof Error ? err.message : "";
  return /\b(1027|429|503)\b/.test(msg) || isHardServerQuota1027(0, msg);
}

/**
 * Parses an HTTP `Content-Range` header such as `bytes 0-262143/146605313`.
 * Returns `null` for malformed, unsatisfied, or unknown-length headers.
 */
export function parseContentRangeHeader(header: string | null): ParsedContentRange | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!match) return null;
  const start = Number.parseInt(match[1]!, 10);
  const end = Number.parseInt(match[2]!, 10);
  const total = Number.parseInt(match[3]!, 10);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !Number.isFinite(total) ||
    start < 0 ||
    end < start ||
    total <= end
  ) {
    return null;
  }
  return { start, end, total };
}

/** Formats a compact byte count for loading telemetry (e.g. `512 KB`, `14.2 MB`). */
export function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export interface ChunkedPdfFetcherOptions {
  url: string;
  /** Optional Drive fileId + md5Checksum used as the persistent browser Cache API key. */
  fileId?: string | undefined;
  md5Checksum?: string | null | undefined;
  chunkSize?: number | undefined;
  knownTotalBytes?: number | null | undefined;
  fetchImpl?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((snapshot: ChunkProgressSnapshot) => void) | undefined;
  onError?: ((error: unknown) => void) | undefined;
  /** Called exactly once when contiguous cached bytes cover the entire `[0, totalBytes)` PDF (never partial). */
  onFullFileComplete?: ((fullBytes: Uint8Array) => void) | undefined;
}

export interface ChunkedPdfSession {
  totalBytes: number;
  initialData: Uint8Array;
  progressiveDone: boolean;
  /** True when served from Cloudflare Edge Cache (`HIT`) or Browser Cache API (`browser`). */
  isEdgeCached: boolean;
  /** Exact cache origin of the initial chunk (`browser`, `hit`, or `miss`). */
  cacheSource: PdfCacheSource;
  /** 3-letter Cloudflare IATA edge code (e.g. `"BOM"`) if present in response/cached headers. */
  edgeColo: string | null;
  /** True when the PDF header contains an ISO 32000-1 Annex F `/Linearized` dictionary (or `X-Lambda-Linearized: 1`). */
  isLinearized: boolean;
  /** Parsed linearization metadata (`/L`, `/E`, `/N`, `/H`) when available in the opening bytes. */
  linearizedInfo: LinearizedPdfInfo | null;
  /** Adaptive profile chosen for this PDF's byte size. */
  profile: AdaptiveChunkProfile;
  /** Recommended PDF.js `rangeChunkSize` (256 KiB for linearized PDFs, 512 KiB for unlinearized). */
  rangeChunkSize: number;
  /** Current navigation mode (`cover`, `sequential`, or `jump`). */
  getMode: () => PdfChunkMode;
  /** Switch adaptive chunking mode when user scrolls sequentially or jumps to a far page. */
  setNavigationMode: (mode: PdfChunkMode, page?: number) => void;
  /**
   * Starts a single-lane background prefetcher ramping `4 MiB -> 8 MiB` forward
   * up to `MAX_AUTO_PREFETCH_CHUNKS` (~20 MB), pausing automatically if the tab
   * is hidden or the user jumps away.
   */
  startBackgroundPrefetch: () => void;
  fetchRange: (begin: number, end: number) => Promise<Uint8Array>;
  abort: () => void;
}

/**
 * Opens an adaptive byte-ranged PDF session:
 * - Always requests `Range: bytes=0-(coverSize - 1)` first (`512 KiB` for >1 MiB PDFs)
 * - Detects Cloudflare Edge Cache hits via `X-Lambda-Cache: HIT`
 *   - On **HIT**: immediately shifts into `4 MiB -> 8 MiB` chunk mode (whole chunks, no low-DPI pause)
 *   - On **MISS** (direct from Google Drive): stays on `512 KiB` cutoff for fast cover & jumps,
 *     and lets the caller trigger `startBackgroundPrefetch()` (`4 MiB -> 8 MiB`) right after Page 1 low-DPI paints
 * - Caches fetched byte windows in RAM so overlapping/adjacent reads hit memory instantaneously
 * - Retries transient chunk failures once before surfacing an error
 */
export async function openChunkedPdfSession({
  url,
  fileId,
  md5Checksum,
  chunkSize,
  knownTotalBytes,
  fetchImpl = fetch,
  signal,
  onProgress,
  onError,
  onFullFileComplete,
}: ChunkedPdfFetcherOptions): Promise<ChunkedPdfSession> {
  const initialProfile = computeAdaptiveChunkProfile(knownTotalBytes);
  const initialCoverChunk =
    chunkSize && chunkSize > 0
      ? Math.max(64 * KiB, Math.floor(chunkSize))
      : initialProfile.coverChunkBytes;
  const canUseBrowserCache = Boolean(fileId && fileId.trim().length > 0);

  const controller = new AbortController();

  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  const cachedRanges: Array<{ start: number; end: number; data: Uint8Array }> = [];
  const inFlight = new Map<string, Promise<Uint8Array>>();
  const waitQueue: Array<() => void> = [];
  let activeRequests = 0;
  let chunksLoaded = 0;
  let bytesLoaded = 0;
  let networkInvocations = 0;

  let currentMode: PdfChunkMode = "cover";
  let lastPageTracked = 1;
  let sequentialStreak = 0;
  let backgroundStarted = false;

  const withConcurrencySlot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (activeRequests >= MAX_CONCURRENT_RANGE_FETCHES) {
      await new Promise<void>((resolve) => {
        waitQueue.push(resolve);
      });
    }
    activeRequests += 1;
    try {
      return await fn();
    } finally {
      activeRequests -= 1;
      // Serve the most recently queued request next (LIFO): PDF.js pushes
      // flat-page-tree `Kids` in reverse order and immediately awaits Page 1
      // plus its render streams last, so LIFO prevents Page 1 from waiting
      // behind background page-dictionary seeks.
      const next = waitQueue.pop();
      if (next) next();
    }
  };

  const findCachedSlice = (begin: number, end: number): Uint8Array | null => {
    for (const entry of cachedRanges) {
      if (begin >= entry.start && end <= entry.end) {
        return entry.data.subarray(begin - entry.start, end - entry.start);
      }
    }
    return null;
  };

  const isRangeCovered = (begin: number, end: number): boolean => findCachedSlice(begin, end) !== null;

  const fetchWithRetry = (begin: number, inclusiveEnd: number): Promise<Response> =>
    withConcurrencySlot(async () => {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetchImpl(url, {
            method: "GET",
            headers: { Range: `bytes=${begin}-${inclusiveEnd}` },
            credentials: "same-origin",
            signal: controller.signal,
          });
          if (res.status === 200 || res.status === 206) {
            return res;
          }
          const bodySnippet =
            res.status === 1027 || res.status === 429 || res.status === 503 || res.status >= 500
              ? await res
                  .text()
                  .then((t) => t.slice(0, 1024))
                  .catch(() => undefined)
              : undefined;
          if (isHardServerQuota1027(res.status, bodySnippet)) {
            markRuntimeQuotaHit("server");
            throw new PdfRangeHttpError(
              res.status,
              `Cloudflare Worker quota exceeded (HTTP ${res.status})`,
              bodySnippet,
            );
          }
          if (
            res.status >= 500 &&
            res.status !== 503 &&
            attempt === 0 &&
            !controller.signal.aborted
          ) {
            continue;
          }
          throw new PdfRangeHttpError(
            res.status,
            `Unexpected HTTP ${res.status} for byte range ${begin}-${inclusiveEnd}`,
            bodySnippet,
          );
        } catch (err) {
          lastError = err;
          if (
            controller.signal.aborted ||
            attempt === 1 ||
            isRateLimitedPdfError(err) ||
            isHardQuota1027Error(err)
          ) {
            throw err;
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error("Byte-range fetch failed");
    });

  // Initial cover chunk request: check browser Cache API first (0 network calls on revisit!).
  const firstEndInclusive =
    knownTotalBytes && knownTotalBytes > 0
      ? Math.min(knownTotalBytes - 1, initialCoverChunk - 1)
      : initialCoverChunk - 1;

  let firstBytes: Uint8Array | null = null;
  let totalBytes = 0;
  let progressiveDone = false;
  let isEdgeCached = false;
  let cacheSource: PdfCacheSource = "miss";
  let edgeColo: string | null = null;
  let linearizedHeaderFlag = false;
  let networkHitHeader = false;
  let fetchedFromNetwork = false;

  if (canUseBrowserCache && fileId) {
    const browserHit = await readCachedPdfChunkWithMeta(fileId, md5Checksum, 0, firstEndInclusive);
    if (browserHit) {
      firstBytes = browserHit.data;
      edgeColo = extractEdgeColo(browserHit.headers);
      totalBytes =
        knownTotalBytes && knownTotalBytes > 0 ? knownTotalBytes : browserHit.data.byteLength;
      progressiveDone = browserHit.data.byteLength >= totalBytes;
      // Only show the "Offline Cache" badge when the ENTIRE file is stored locally,
      // not merely a partial initial byte-range slice.
      if (progressiveDone) {
        isEdgeCached = true;
        cacheSource = "browser";
      } else {
        const storedOriginHit =
          browserHit.headers.get("x-lambda-cache")?.toUpperCase() === "HIT";
        isEdgeCached = storedOriginHit;
        cacheSource = storedOriginHit ? "hit" : "miss";
      }
    }
  }

  if (!firstBytes) {
    fetchedFromNetwork = true;
    networkInvocations += 1;
    const firstRes = await fetchWithRetry(0, firstEndInclusive);
    firstBytes = new Uint8Array(await firstRes.arrayBuffer());
    networkHitHeader = firstRes.headers.get("x-lambda-cache")?.toUpperCase() === "HIT";
    linearizedHeaderFlag = firstRes.headers.get("x-lambda-linearized") === "1";
    edgeColo = extractEdgeColo(firstRes.headers);
    isEdgeCached = networkHitHeader;
    cacheSource = networkHitHeader ? "hit" : "miss";

    if (firstRes.status === 206) {
      const parsedRange = parseContentRangeHeader(firstRes.headers.get("content-range"));
      totalBytes =
        parsedRange?.total ??
        (knownTotalBytes && knownTotalBytes > 0 ? knownTotalBytes : firstBytes.byteLength);
      progressiveDone = firstBytes.byteLength >= totalBytes;
    } else {
      // Small file or upstream ignored Range and returned the full 200 payload.
      totalBytes = firstBytes.byteLength;
      progressiveDone = true;
    }
  }

  const linearizedInfo = parseLinearizedPdfHeader(firstBytes);
  const isLinearized = linearizedInfo !== null || linearizedHeaderFlag;

  // Store initial chunk in Browser Cache API asynchronously (never blocks first paint).
  if (fetchedFromNetwork && canUseBrowserCache && fileId && firstBytes.byteLength > 0) {
    const storedEnd = firstBytes.byteLength - 1;
    void writeCachedPdfChunk(fileId, md5Checksum, 0, storedEnd, firstBytes, {
      "X-Lambda-Cache": networkHitHeader ? "HIT" : "MISS",
      "X-Lambda-Linearized": isLinearized ? "1" : "0",
      ...(edgeColo ? { "X-Lambda-Edge-Colo": edgeColo } : {}),
    });
  }

  // Refine profile using the authoritative totalBytes returned by Content-Range.
  const profile = computeAdaptiveChunkProfile(totalBytes);
  const rangeChunkSize =
    chunkSize && chunkSize > 0
      ? Math.max(64 * KiB, Math.min(profile.jumpChunkBytes, Math.floor(chunkSize)))
      : isLinearized
        ? Math.min(profile.coverChunkBytes, LINEARIZED_PAGE_CHUNK_BYTES)
        : profile.coverChunkBytes;

  cachedRanges.push({
    start: 0,
    end: firstBytes.byteLength,
    data: firstBytes,
  });
  let fullFileNotified = false;
  const maybeEmitFullFile = () => {
    if (fullFileNotified || !onFullFileComplete || totalBytes <= 0) return;
    const sorted = [...cachedRanges].sort((a, b) => a.start - b.start);
    let covered = 0;
    for (const seg of sorted) {
      if (seg.start > covered) return; // Gap present -> partial only, never emit!
      if (seg.end > covered) covered = seg.end;
      if (covered >= totalBytes) break;
    }
    if (covered < totalBytes) return;
    fullFileNotified = true;
    try {
      const assembled = new Uint8Array(totalBytes);
      let cursor = 0;
      for (const seg of sorted) {
        if (seg.end <= cursor) continue;
        const copyStart = Math.max(cursor, seg.start);
        const copyEnd = Math.min(totalBytes, seg.end);
        assembled.set(seg.data.subarray(copyStart - seg.start, copyEnd - seg.start), copyStart);
        cursor = copyEnd;
        if (cursor >= totalBytes) break;
      }
      onFullFileComplete(assembled);
    } catch {
      fullFileNotified = false;
    }
  };
  chunksLoaded = 1;
  bytesLoaded = firstBytes.byteLength;
  onProgress?.({
    chunksLoaded,
    bytesLoaded,
    totalBytes,
    lastRangeLabel: `bytes=0-${Math.max(0, firstBytes.byteLength - 1)}`,
    mode: currentMode,
    lastChunkBytes: firstBytes.byteLength,
    targetChunkBytes: initialCoverChunk,
    isEdgeCached,
    cacheSource,
    edgeColo,
  });
  maybeEmitFullFile();

  const setNavigationMode = (nextMode: PdfChunkMode, page?: number) => {
    if (nextMode === "jump") {
      currentMode = "jump";
      sequentialStreak = 0;
    } else if (nextMode === "sequential") {
      if (currentMode === "sequential") {
        if (page !== undefined && page !== lastPageTracked) {
          sequentialStreak = Math.min(8, sequentialStreak + 1);
        }
      } else {
        currentMode = "sequential";
        sequentialStreak = 1;
      }
    } else {
      currentMode = "cover";
      sequentialStreak = 0;
    }
    if (page !== undefined && Number.isFinite(page)) {
      lastPageTracked = page;
    }
  };

  const fetchWindowExact = async (
    fetchBegin: number,
    fetchEnd: number,
    targetBytes: number,
    modeLabel: PdfChunkMode,
    suppressErrorCallback = false,
  ): Promise<Uint8Array> => {
    const fetchKey = `${fetchBegin}:${fetchEnd}`;
    const existingExpanded = inFlight.get(fetchKey);
    if (existingExpanded) {
      return existingExpanded;
    }

    const work = (async () => {
      try {
        networkInvocations += 1;
        const res = await fetchWithRetry(fetchBegin, fetchEnd - 1);
        const chunkColo = extractEdgeColo(res.headers);
        if (!edgeColo && chunkColo) {
          edgeColo = chunkColo;
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        const expectedFetchLen = fetchEnd - fetchBegin;
        const storedWindow =
          res.status === 200 && buf.byteLength >= fetchEnd
            ? buf.subarray(fetchBegin, fetchEnd)
            : buf.byteLength > expectedFetchLen
              ? buf.subarray(0, expectedFetchLen)
              : buf;

        cachedRanges.push({
          start: fetchBegin,
          end: fetchBegin + storedWindow.byteLength,
          data: storedWindow,
        });
        chunksLoaded += 1;
        bytesLoaded += storedWindow.byteLength;

        if (modeLabel === "sequential") {
          sequentialStreak = Math.min(8, sequentialStreak + 1);
        }

        onProgress?.({
          chunksLoaded,
          bytesLoaded,
          totalBytes,
          lastRangeLabel: `bytes=${fetchBegin}-${fetchBegin + Math.max(0, storedWindow.byteLength - 1)}`,
          mode: modeLabel,
          lastChunkBytes: storedWindow.byteLength,
          targetChunkBytes: targetBytes,
          isEdgeCached,
          cacheSource,
          edgeColo,
        });
        maybeEmitFullFile();

        // Persist fetched chunks in Browser Cache API so revisits hit local storage instantly.
        // - Linearized PDFs: store the exact demanded page slice (zero 2 MiB amplification).
        // - Unlinearized PDFs: store canonical 2 MiB aligned blocks (plus HIT bootstrap 512 KiB slices).
        if (canUseBrowserCache && fileId && storedWindow.byteLength === expectedFetchLen) {
          const winEnd = fetchBegin + storedWindow.byteLength;
          if (isLinearized) {
            void writeCachedPdfChunk(fileId, md5Checksum, fetchBegin, winEnd - 1, storedWindow, {
              "X-Lambda-Cache": isEdgeCached ? "HIT" : "MISS",
              "X-Lambda-Linearized": "1",
              ...(edgeColo ? { "X-Lambda-Edge-Colo": edgeColo } : {}),
            });
          } else {
            // If this window finishes Block 0 right after the initial 512 KiB cover fetch,
            // stitch into one canonical Block 0 entry (0..blockEnd) for instant future reopens.
            if (
              firstBytes &&
              fetchBegin === firstBytes.byteLength &&
              winEnd === Math.min(totalBytes, ALIGNED_BLOCK_BYTES)
            ) {
              const fullBlock0 = new Uint8Array(winEnd);
              fullBlock0.set(firstBytes, 0);
              fullBlock0.set(storedWindow, firstBytes.byteLength);
              cachedRanges.push({ start: 0, end: winEnd, data: fullBlock0 });
              void writeCachedPdfChunk(fileId, md5Checksum, 0, winEnd - 1, fullBlock0);
            }
            const firstBlockIdx = Math.ceil(fetchBegin / ALIGNED_BLOCK_BYTES);
            const lastBlockIdx = Math.floor((winEnd - 1) / ALIGNED_BLOCK_BYTES);
            let persistedAligned = false;
            for (let bIdx = firstBlockIdx; bIdx <= lastBlockIdx; bIdx++) {
              const bStart = bIdx * ALIGNED_BLOCK_BYTES;
              const bEnd = Math.min(totalBytes, bStart + ALIGNED_BLOCK_BYTES);
              if (bStart >= fetchBegin && bEnd <= winEnd) {
                persistedAligned = true;
                const localStart = bStart - fetchBegin;
                const blockBytes = storedWindow.subarray(localStart, localStart + (bEnd - bStart));
                void writeCachedPdfChunk(fileId, md5Checksum, bStart, bEnd - 1, blockBytes);
              }
            }
            if (!persistedAligned && cacheSource === "hit" && expectedFetchLen <= profile.coverChunkBytes) {
              void writeCachedPdfChunk(fileId, md5Checksum, fetchBegin, winEnd - 1, storedWindow, {
                "X-Lambda-Cache": "HIT",
              });
            }
          }
        }

        return storedWindow;
      } catch (err) {
        if (!controller.signal.aborted && !suppressErrorCallback) {
          onError?.(err);
        }
        throw err;
      } finally {
        inFlight.delete(fetchKey);
      }
    })();

    inFlight.set(fetchKey, work);
    return work;
  };

  // Optional zero-overhead Page 1 speedup for linearized PDFs: if `/E` (end of Page 1)
  // extends modestly beyond the initial 512 KiB cover fetch (<= 2 MiB), start fetching
  // Page 1's remainder immediately so PDF.js coalesces onto it without an extra RTT.
  if (
    isLinearized &&
    !progressiveDone &&
    !controller.signal.aborted &&
    linearizedInfo?.endOfFirstPage !== undefined &&
    linearizedInfo.endOfFirstPage > firstBytes.byteLength &&
    linearizedInfo.endOfFirstPage <= LINEARIZED_FIRST_PAGE_WARMUP_MAX_BYTES
  ) {
    const warmupEnd = Math.min(totalBytes, linearizedInfo.endOfFirstPage);
    if (warmupEnd > firstBytes.byteLength && !isRangeCovered(firstBytes.byteLength, warmupEnd)) {
      void fetchWindowExact(
        firstBytes.byteLength,
        warmupEnd,
        warmupEnd - firstBytes.byteLength,
        "cover",
        true,
      ).catch(() => {
        // Silent: PDF.js will request and surface any real error if it needs these bytes.
      });
    }
  }

  const explicitSmallChunk = Boolean(chunkSize && chunkSize > 0);

  const fetchRange = async (begin: number, end: number): Promise<Uint8Array> => {
    const cappedBegin = Math.max(0, Math.floor(begin));
    const cappedEnd = Math.min(totalBytes, Math.floor(end));
    if (cappedEnd <= cappedBegin) {
      return new Uint8Array(0);
    }

    const cached = findCachedSlice(cappedBegin, cappedEnd);
    if (cached) {
      return cached;
    }

    // Check Browser Cache API:
    // - For linearized PDFs, check the exact demanded slice first.
    // - Fall back to canonical 2 MiB aligned block keys (zero duplicate storage).
    if (canUseBrowserCache && fileId && !explicitSmallChunk) {
      if (isLinearized) {
        const exactHit = await readCachedPdfChunk(fileId, md5Checksum, cappedBegin, cappedEnd - 1);
        if (exactHit) {
          cachedRanges.push({ start: cappedBegin, end: cappedEnd, data: exactHit });
          return exactHit;
        }
      }
      const bStartIdx = Math.floor(cappedBegin / ALIGNED_BLOCK_BYTES);
      const bEndIdx = Math.floor((cappedEnd - 1) / ALIGNED_BLOCK_BYTES);
      const loadedBlocks: Array<{ start: number; data: Uint8Array }> = [];
      let allHit = true;
      for (let bIdx = bStartIdx; bIdx <= bEndIdx; bIdx++) {
        const bStart = bIdx * ALIGNED_BLOCK_BYTES;
        const bEnd = Math.min(totalBytes, bStart + ALIGNED_BLOCK_BYTES);
        const blockHit = await readCachedPdfChunk(fileId, md5Checksum, bStart, bEnd - 1);
        if (!blockHit) {
          allHit = false;
          break;
        }
        cachedRanges.push({ start: bStart, end: bEnd, data: blockHit });
        loadedBlocks.push({ start: bStart, data: blockHit });
      }
      if (allHit && loadedBlocks.length > 0) {
        const out = findCachedSlice(cappedBegin, cappedEnd);
        if (out) return out;
        // Stitch contiguous multi-block Browser Cache API hits cleanly in memory.
        const totalSpanLen = cappedEnd - cappedBegin;
        const stitched = new Uint8Array(totalSpanLen);
        let writeOffset = 0;
        for (const blk of loadedBlocks) {
          const sliceStart = Math.max(cappedBegin, blk.start) - blk.start;
          const sliceEnd = Math.min(cappedEnd, blk.start + blk.data.byteLength) - blk.start;
          if (sliceEnd > sliceStart) {
            stitched.set(blk.data.subarray(sliceStart, sliceEnd), writeOffset);
            writeOffset += sliceEnd - sliceStart;
          }
        }
        if (writeOffset === totalSpanLen) {
          return stitched;
        }
      }
      // Also check exact sub-block slices cached during HIT bootstrap (512 KiB).
      if (!isLinearized && cacheSource === "hit" && cappedEnd - cappedBegin <= profile.coverChunkBytes) {
        const exactHit = await readCachedPdfChunk(fileId, md5Checksum, cappedBegin, cappedEnd - 1);
        if (exactHit) {
          cachedRanges.push({ start: cappedBegin, end: cappedEnd, data: exactHit });
          return exactHit;
        }
      }
    }

    // Check if any active in-flight window already covers [cappedBegin, cappedEnd).
    for (const [key, promise] of inFlight) {
      const sep = key.indexOf(":");
      if (sep <= 0) continue;
      const inStart = Number.parseInt(key.slice(0, sep), 10);
      const inEnd = Number.parseInt(key.slice(sep + 1), 10);
      if (Number.isFinite(inStart) && Number.isFinite(inEnd) && cappedBegin >= inStart && cappedEnd <= inEnd) {
        const fullData = await promise;
        const offset = cappedBegin - inStart;
        return fullData.subarray(offset, Math.min(offset + (cappedEnd - cappedBegin), fullData.byteLength));
      }
    }

    const { fetchBegin, fetchEnd, targetBytes } = resolveAdaptiveFetchWindow({
      begin: cappedBegin,
      end: cappedEnd,
      totalBytes,
      mode: currentMode,
      sequentialStreak,
      profile,
      alignToBlocks: !explicitSmallChunk,
      cacheSource,
      networkInvocations,
      isLinearized,
    });

    const windowData = await fetchWindowExact(fetchBegin, fetchEnd, targetBytes, currentMode);
    const localOffset = cappedBegin - fetchBegin;
    return windowData.subarray(
      localOffset,
      Math.min(localOffset + (cappedEnd - cappedBegin), windowData.byteLength),
    );
  };

  const getMode = (): PdfChunkMode => currentMode;
  const isTabHidden = (): boolean =>
    typeof document !== "undefined" && document.hidden === true;

  let bgRunning = false;
  let bgCursor = firstBytes.byteLength;
  let bgStep = 0;

  // Safeguard: stop background prefetch when tab is hidden, and cap automatic
  // prefetching to MAX_AUTO_PREFETCH_CHUNKS aligned on Cloudflare's 2 MiB grid:
  // - On CF Edge Cache HIT: keep first 4 network invocations at 512 KiB, then warm 2 MiB aligned blocks
  // - On Drive MISS: finish Block 0 cleanly, then ramp 4 MiB -> 8 MiB aligned blocks
  // - On offline/browser cache: warm 2 MiB aligned blocks only for uncached gaps
  const runBackgroundLoop = async (): Promise<void> => {
    if (isLinearized || bgRunning || progressiveDone || controller.signal.aborted) return;
    if (getMode() === "jump" || isTabHidden()) return;
    if (bgStep >= MAX_AUTO_PREFETCH_CHUNKS || bgCursor >= totalBytes) return;
    bgRunning = true;
    try {
      while (
        bgCursor < totalBytes &&
        bgStep < MAX_AUTO_PREFETCH_CHUNKS &&
        !controller.signal.aborted
      ) {
        if (getMode() === "jump" || isTabHidden()) {
          break;
        }
        const remInBlock = ALIGNED_BLOCK_BYTES - (bgCursor % ALIGNED_BLOCK_BYTES);
        let chunkLen: number;
        if (cacheSource === "hit" && networkInvocations < EDGE_HIT_INITIAL_CHUNKS) {
          chunkLen = Math.min(profile.coverChunkBytes, remInBlock);
        } else if (bgCursor % ALIGNED_BLOCK_BYTES !== 0) {
          chunkLen = remInBlock;
        } else if (cacheSource === "hit" || cacheSource === "browser") {
          chunkLen = Math.min(ALIGNED_BLOCK_BYTES, profile.maxSequentialChunkBytes);
        } else {
          chunkLen =
            bgStep <= 1 ? profile.sequentialChunkBytes : profile.maxSequentialChunkBytes;
        }
        const nextEnd = Math.min(totalBytes, bgCursor + chunkLen);
        if (!isRangeCovered(bgCursor, nextEnd)) {
          try {
            await fetchWindowExact(bgCursor, nextEnd, chunkLen, "sequential");
          } catch {
            break;
          }
        }
        bgCursor = nextEnd;
        bgStep += 1;
      }
    } finally {
      bgRunning = false;
    }
  };

  const onVisibilityChange = () => {
    if (!isLinearized && !isTabHidden() && backgroundStarted && bgStep < MAX_AUTO_PREFETCH_CHUNKS) {
      void runBackgroundLoop();
    }
  };
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  const startBackgroundPrefetch = () => {
    // Linearized PDFs strictly stream only demanded page chunks — skip blind multi-MB prefetch.
    if (isLinearized) return;
    if (backgroundStarted || progressiveDone || controller.signal.aborted) return;
    if (getMode() === "jump") return;
    backgroundStarted = true;
    currentMode = "sequential";
    void runBackgroundLoop();
  };

  return {
    totalBytes,
    initialData: firstBytes,
    progressiveDone,
    isEdgeCached,
    cacheSource,
    edgeColo,
    isLinearized,
    linearizedInfo,
    profile,
    rangeChunkSize,
    getMode: () => currentMode,
    setNavigationMode,
    startBackgroundPrefetch,
    fetchRange,
    abort: () => {
      signal?.removeEventListener("abort", onOuterAbort);
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      controller.abort();
    },
  };
}

/**
 * Instantiates a `PDFDataRangeTransport` subclass bound to `ChunkedPdfSession`
 * so PDF.js uses strict adaptive `206` byte-range chunking without ever sending
 * an un-ranged `200 GET`.
 */
export function buildPdfDataRangeTransport(
  TransportCtor: typeof PDFDataRangeTransport,
  session: ChunkedPdfSession,
  filename?: string | null | undefined,
): PDFDataRangeTransport {
  class ChunkedRangeTransport extends TransportCtor {
    override requestDataRange(begin: number, end: number): void {
      void session
        .fetchRange(begin, end)
        .then((chunk) => {
          this.onDataRange(begin, chunk.slice());
        })
        .catch(() => {
          // Error already propagated via session `onError` handler.
        });
    }

    override abort(): void {
      session.abort();
    }
  }

  return new ChunkedRangeTransport(
    session.totalBytes,
    session.initialData.slice(),
    session.progressiveDone,
    filename ?? undefined,
  );
}

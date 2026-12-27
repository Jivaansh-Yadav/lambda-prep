import type { PDFDataRangeTransport } from "pdfjs-dist";

/** Default initial/jump byte-range cutoff (512 KiB) for fast direct-from-Drive opens & seeks. */
export const DEFAULT_PDF_CHUNK_SIZE = 512 * 1024;

/** Cap simultaneous byte-range fetches so large flat-page-tree PDFs do not flood browser/Drive sockets. */
export const MAX_CONCURRENT_RANGE_FETCHES = 8;

const KiB = 1024;
const MiB = 1024 * 1024;

/**
 * Adaptive chunking mode:
 * - `"cover"`: initial open / Page 1 cover fetch (`512 KiB` when cold from Drive)
 * - `"sequential"`: contiguous scrolling / background prefetch (`4 MiB` -> `8 MiB`)
 * - `"jump"`: random seek / page jump (drops down to aligned `512 KiB` cutoff for fast jump)
 */
export type PdfChunkMode = "cover" | "sequential" | "jump";

export interface AdaptiveChunkProfile {
  /** Initial cover chunk size in bytes. */
  coverChunkBytes: number;
  /** Baseline sequential/background chunk size in bytes (4 MiB for medium/large PDFs). */
  sequentialChunkBytes: number;
  /** Upper bound for sequential/background ramp-up in bytes (8 MiB for large PDFs). */
  maxSequentialChunkBytes: number;
  /** Small targeted chunk size used when jumping to a far page (also PDF.js `rangeChunkSize`). */
  jumpChunkBytes: number;
}

/**
 * Chooses responsive chunk sizes tailored to the PDF's total byte size:
 * - Small (<= 1 MiB): exact cover (<= 1 MiB), 256 KiB jump
 * - Medium (<= 10 MiB): 512 KiB cover/jump, 4 MiB -> 8 MiB sequential (clamped by file size)
 * - Large/Huge (> 10 MiB): 512 KiB cover/jump, 4 MiB -> 8 MiB sequential/background
 */
export function computeAdaptiveChunkProfile(
  totalBytes: number | null | undefined,
): AdaptiveChunkProfile {
  if (!totalBytes || !Number.isFinite(totalBytes) || totalBytes <= 0) {
    return {
      coverChunkBytes: 512 * KiB,
      sequentialChunkBytes: 4 * MiB,
      maxSequentialChunkBytes: 8 * MiB,
      jumpChunkBytes: 512 * KiB,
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
      sequentialChunkBytes: Math.min(4 * MiB, capped),
      maxSequentialChunkBytes: Math.min(8 * MiB, capped),
      jumpChunkBytes: 512 * KiB,
    };
  }
  return {
    coverChunkBytes: 512 * KiB,
    sequentialChunkBytes: 4 * MiB,
    maxSequentialChunkBytes: 8 * MiB,
    jumpChunkBytes: 512 * KiB,
  };
}

/**
 * Computes the target HTTP Range length for the current adaptive mode and
 * sequential scroll streak.
 */
export function getTargetChunkBytes(
  mode: PdfChunkMode,
  sequentialStreak: number,
  profile: AdaptiveChunkProfile,
): number {
  if (mode === "cover") return profile.coverChunkBytes;
  if (mode === "jump") return profile.jumpChunkBytes;
  // Ramp smoothly from 4 MiB -> 8 MiB once sequential scrolling/background warmup continues.
  if (sequentialStreak >= 2) return profile.maxSequentialChunkBytes;
  return profile.sequentialChunkBytes;
}

/**
 * Expands or aligns a PDF.js `[begin, end)` range request according to the
 * active adaptive mode, while clamping cleanly within `[0, totalBytes]`.
 * Never shrinks below `[begin, end)` so PDF.js always receives what it asked for.
 */
export function resolveAdaptiveFetchWindow(options: {
  begin: number;
  end: number;
  totalBytes: number;
  mode: PdfChunkMode;
  sequentialStreak: number;
  profile: AdaptiveChunkProfile;
}): { fetchBegin: number; fetchEnd: number; targetBytes: number } {
  const { totalBytes, mode, sequentialStreak, profile } = options;
  const rawBegin = Math.max(0, Math.floor(options.begin));
  const requestedEnd = Math.min(totalBytes, Math.floor(options.end));
  const targetBytes = getTargetChunkBytes(mode, sequentialStreak, profile);

  if (mode === "jump") {
    return {
      fetchBegin: rawBegin,
      fetchEnd: requestedEnd,
      targetBytes,
    };
  }

  // On sequential/cover reads, expand forward to the target chunk window (`4 MiB` -> `8 MiB`)
  // so subsequent nearby reads hit RAM and avoid extra Drive RTTs.
  const expandedEnd = Math.min(totalBytes, Math.max(requestedEnd, rawBegin + targetBytes));
  return {
    fetchBegin: rawBegin,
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

export interface ChunkProgressSnapshot {
  chunksLoaded: number;
  bytesLoaded: number;
  totalBytes: number;
  lastRangeLabel: string;
  mode: PdfChunkMode;
  lastChunkBytes: number;
  targetChunkBytes: number;
  isEdgeCached: boolean;
}

export class PdfRangeHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "PdfRangeHttpError";
    this.status = status;
  }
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
  chunkSize?: number | undefined;
  knownTotalBytes?: number | null | undefined;
  fetchImpl?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((snapshot: ChunkProgressSnapshot) => void) | undefined;
  onError?: ((error: unknown) => void) | undefined;
}

export interface ChunkedPdfSession {
  totalBytes: number;
  initialData: Uint8Array;
  progressiveDone: boolean;
  /** True when the response came from Cloudflare Edge Cache (`X-Lambda-Cache: HIT`). */
  isEdgeCached: boolean;
  /** Adaptive profile chosen for this PDF's byte size. */
  profile: AdaptiveChunkProfile;
  /** Recommended PDF.js `rangeChunkSize` (512 KiB cutoff on jumps / Drive cold opens). */
  rangeChunkSize: number;
  /** Current navigation mode (`cover`, `sequential`, or `jump`). */
  getMode: () => PdfChunkMode;
  /** Switch adaptive chunking mode when user scrolls sequentially or jumps to a far page. */
  setNavigationMode: (mode: PdfChunkMode, page?: number) => void;
  /**
   * Starts a single-lane background prefetcher ramping `4 MiB -> 8 MiB` forward
   * from the end of the initial cover chunk (yields cleanly on page jumps/abort).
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
  chunkSize,
  knownTotalBytes,
  fetchImpl = fetch,
  signal,
  onProgress,
  onError,
}: ChunkedPdfFetcherOptions): Promise<ChunkedPdfSession> {
  const initialProfile = computeAdaptiveChunkProfile(knownTotalBytes);
  const initialCoverChunk =
    chunkSize && chunkSize > 0
      ? Math.max(64 * KiB, Math.floor(chunkSize))
      : initialProfile.coverChunkBytes;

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
          if (res.status >= 500 && attempt === 0 && !controller.signal.aborted) {
            continue;
          }
          throw new PdfRangeHttpError(
            res.status,
            `Unexpected HTTP ${res.status} for byte range ${begin}-${inclusiveEnd}`,
          );
        } catch (err) {
          lastError = err;
          if (controller.signal.aborted || attempt === 1) {
            throw err;
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error("Byte-range fetch failed");
    });

  // Initial cover chunk request: fetches bytes 0..(initialCoverChunk - 1) and discovers exact total length + CF cache status.
  const firstEndInclusive =
    knownTotalBytes && knownTotalBytes > 0
      ? Math.min(knownTotalBytes - 1, initialCoverChunk - 1)
      : initialCoverChunk - 1;

  const firstRes = await fetchWithRetry(0, firstEndInclusive);
  const firstBytes = new Uint8Array(await firstRes.arrayBuffer());
  const isEdgeCached = firstRes.headers.get("x-lambda-cache")?.toUpperCase() === "HIT";

  let totalBytes: number;
  let progressiveDone: boolean;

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

  // Refine profile using the authoritative totalBytes returned by Content-Range.
  const profile = computeAdaptiveChunkProfile(totalBytes);
  const rangeChunkSize =
    chunkSize && chunkSize > 0
      ? Math.max(64 * KiB, Math.min(profile.jumpChunkBytes, Math.floor(chunkSize)))
      : isEdgeCached
        ? profile.sequentialChunkBytes
        : profile.jumpChunkBytes;

  // When served straight from Cloudflare Edge Cache, switch immediately to large whole-chunk sequential mode.
  if (isEdgeCached && !progressiveDone) {
    currentMode = "sequential";
    sequentialStreak = 1;
  }

  cachedRanges.push({
    start: 0,
    end: firstBytes.byteLength,
    data: firstBytes,
  });
  chunksLoaded = 1;
  bytesLoaded = firstBytes.byteLength;
  onProgress?.({
    chunksLoaded,
    bytesLoaded,
    totalBytes,
    lastRangeLabel: `bytes=0-${Math.max(0, firstBytes.byteLength - 1)}`,
    mode: currentMode,
    lastChunkBytes: firstBytes.byteLength,
    targetChunkBytes: isEdgeCached ? profile.sequentialChunkBytes : initialCoverChunk,
    isEdgeCached,
  });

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
  ): Promise<Uint8Array> => {
    const fetchKey = `${fetchBegin}:${fetchEnd}`;
    const existingExpanded = inFlight.get(fetchKey);
    if (existingExpanded) {
      return existingExpanded;
    }

    const work = (async () => {
      try {
        const res = await fetchWithRetry(fetchBegin, fetchEnd - 1);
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
        });

        return storedWindow;
      } catch (err) {
        if (!controller.signal.aborted) {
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
    });

    const windowData = await fetchWindowExact(fetchBegin, fetchEnd, targetBytes, currentMode);
    return windowData.subarray(0, Math.min(cappedEnd - cappedBegin, windowData.byteLength));
  };

  const getMode = (): PdfChunkMode => currentMode;

  // Gentle single-lane background prefetcher: pulls 4 MiB first, then 8 MiB chunks forward.
  // Yields immediately if the user jumps or aborts so interactive jumps stay snappy.
  const startBackgroundPrefetch = () => {
    if (backgroundStarted || progressiveDone || controller.signal.aborted) return;
    if (getMode() === "jump") return;
    backgroundStarted = true;
    currentMode = "sequential";

    void (async () => {
      let cursor = firstBytes.byteLength;
      let bgStep = 0;
      while (cursor < totalBytes && !controller.signal.aborted) {
        if (getMode() === "jump") {
          break;
        }
        const chunkLen =
          bgStep === 0 ? profile.sequentialChunkBytes : profile.maxSequentialChunkBytes;
        const nextEnd = Math.min(totalBytes, cursor + chunkLen);
        if (!isRangeCovered(cursor, nextEnd)) {
          try {
            await fetchWindowExact(cursor, nextEnd, chunkLen, "sequential");
          } catch {
            // Stop background warmup cleanly on network failure or abort.
            break;
          }
        }
        cursor = nextEnd;
        bgStep += 1;
      }
    })();
  };

  // If served from Cloudflare Edge Cache, warm the first 4 MiB -> 8 MiB chunks immediately
  // without waiting for a low-DPI cover preview pass.
  if (isEdgeCached && !progressiveDone) {
    startBackgroundPrefetch();
  }

  return {
    totalBytes,
    initialData: firstBytes,
    progressiveDone,
    isEdgeCached,
    profile,
    rangeChunkSize,
    getMode: () => currentMode,
    setNavigationMode,
    startBackgroundPrefetch,
    fetchRange,
    abort: () => {
      signal?.removeEventListener("abort", onOuterAbort);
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
          this.onDataRange(begin, chunk);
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
    session.initialData,
    session.progressiveDone,
    filename ?? undefined,
  );
}

import type { PDFDataRangeTransport } from "pdfjs-dist";

/** Default byte range chunk size (64 KiB, matching PDF.js 2^16 default) to avoid 4x amplification on non-linearized PDFs. */
export const DEFAULT_PDF_CHUNK_SIZE = 64 * 1024;

/** Cap simultaneous byte-range fetches so large flat-page-tree PDFs do not flood browser/Drive sockets. */
export const MAX_CONCURRENT_RANGE_FETCHES = 8;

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

/** Formats a compact byte count for nerdy loading telemetry (e.g. `512 KB`, `14.2 MB`). */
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
  fetchRange: (begin: number, end: number) => Promise<Uint8Array>;
  abort: () => void;
}

/**
 * Opens a strictly byte-ranged PDF session:
 * - Always requests `Range: bytes=0-(chunkSize - 1)` first (never an un-ranged `200 GET`)
 * - Caches fetched byte windows in RAM so overlapping/repeat reads hit memory
 * - Retries transient chunk failures once before surfacing an error
 */
export async function openChunkedPdfSession({
  url,
  chunkSize = DEFAULT_PDF_CHUNK_SIZE,
  knownTotalBytes,
  fetchImpl = fetch,
  signal,
  onProgress,
  onError,
}: ChunkedPdfFetcherOptions): Promise<ChunkedPdfSession> {
  const safeChunkSize = Math.max(64 * 1024, Math.floor(chunkSize));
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
      // behind hundreds of background page-dictionary seeks.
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

  // Initial chunk request: fetches bytes 0..(safeChunkSize - 1) and discovers total length.
  const firstEndInclusive =
    knownTotalBytes && knownTotalBytes > 0
      ? Math.min(knownTotalBytes - 1, safeChunkSize - 1)
      : safeChunkSize - 1;

  const firstRes = await fetchWithRetry(0, firstEndInclusive);
  const firstBytes = new Uint8Array(await firstRes.arrayBuffer());

  let totalBytes: number;
  let progressiveDone: boolean;

  if (firstRes.status === 206) {
    const parsedRange = parseContentRangeHeader(firstRes.headers.get("content-range"));
    totalBytes = parsedRange?.total ?? (knownTotalBytes && knownTotalBytes > 0 ? knownTotalBytes : firstBytes.byteLength);
    progressiveDone = firstBytes.byteLength >= totalBytes;
  } else {
    // Small file or upstream ignored Range and returned the full 200 payload.
    totalBytes = firstBytes.byteLength;
    progressiveDone = true;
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
  });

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

    const key = `${cappedBegin}:${cappedEnd}`;
    const existingPromise = inFlight.get(key);
    if (existingPromise) {
      return existingPromise;
    }

    const work = (async () => {
      try {
        const res = await fetchWithRetry(cappedBegin, cappedEnd - 1);
        const buf = new Uint8Array(await res.arrayBuffer());
        const expectedLen = cappedEnd - cappedBegin;
        const slice =
          res.status === 200 && buf.byteLength >= cappedEnd
            ? buf.subarray(cappedBegin, cappedEnd)
            : buf.byteLength > expectedLen
              ? buf.subarray(0, expectedLen)
              : buf;

        cachedRanges.push({
          start: cappedBegin,
          end: cappedBegin + slice.byteLength,
          data: slice,
        });
        chunksLoaded += 1;
        bytesLoaded += slice.byteLength;
        onProgress?.({
          chunksLoaded,
          bytesLoaded,
          totalBytes,
          lastRangeLabel: `bytes=${cappedBegin}-${cappedBegin + Math.max(0, slice.byteLength - 1)}`,
        });
        return slice;
      } catch (err) {
        if (!controller.signal.aborted) {
          onError?.(err);
        }
        throw err;
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, work);
    return work;
  };

  return {
    totalBytes,
    initialData: firstBytes,
    progressiveDone,
    fetchRange,
    abort: () => {
      signal?.removeEventListener("abort", onOuterAbort);
      controller.abort();
    },
  };
}

/**
 * Instantiates a `PDFDataRangeTransport` subclass bound to `ChunkedPdfSession`
 * so PDF.js uses strict `206` byte-range chunking without ever sending an
 * un-ranged `200 GET`.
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

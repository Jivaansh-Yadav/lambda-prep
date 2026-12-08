// ---------------------------------------------------------------------
// Browser side of the resumable contribution upload.
//
// The server opens a Drive upload session and hands back its URI; this
// module PUTs the file to Google in chunks and reports real progress.
// `fetch` can't report upload progress, so the transfer is driven by
// XMLHttpRequest — the only browser API that exposes bytes-sent events.
//
// Two quirks of talking to Google cross-origin shape the code below:
//
//   1. Intermediate chunk responses (HTTP 308) carry CORS headers, so the
//      browser can read them — a chunk that fails can be retried, and the
//      upload genuinely resumes rather than restarting.
//   2. The *final* chunk's 200 response does not. The request succeeds but
//      the browser reports it as a network error, with no status and no
//      body to read. So a final chunk that was fully written to the socket
//      is treated as sent, and the server's confirm step — which reads the
//      session's real state back from Drive — decides whether it landed.
// ---------------------------------------------------------------------

/** Drive's resumable protocol accepts any multiple of 256 KiB for all but
 * the last chunk. 4 MiB keeps small files to a couple of requests while a
 * retry still has a meaningful amount to skip; past 64 MiB each chunk gets
 * its own CORS preflight, so a bigger chunk saves dozens of round-trips.
 * The result is always a multiple of 256 KiB. */
const SMALL_CHUNK_SIZE = 4 * 1024 * 1024;
const LARGE_CHUNK_SIZE = 16 * 1024 * 1024;
const LARGE_FILE_THRESHOLD = 64 * 1024 * 1024;

/** Chunk size for one upload — derived from the file alone, so a resumed
 * attempt slices the file on exactly the same boundaries. */
export function chunkSizeFor(total: number): number {
  return total > LARGE_FILE_THRESHOLD ? LARGE_CHUNK_SIZE : SMALL_CHUNK_SIZE;
}

/** Status Google returns for a chunk it stored but hasn't completed yet. */
const CHUNK_ACCEPTED = 308;

export type UploadProgress = {
  loaded: number;
  total: number;
  bytesPerSecond: number;
};

export type UploadOptions = {
  uploadUrl: string;
  file: File;
  /** Resume point in bytes; the caller gets this from the confirm step when
   * a previous attempt stopped partway. Always chunk-aligned. */
  resumeFrom?: number;
  onProgress?: (progress: UploadProgress) => void;
  /** Per-chunk retry budget. Transient mobile-network drops are the norm,
   * and each retry costs one chunk, not the whole file. */
  maxRetries?: number;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Uploads one chunk. Resolves with the HTTP status Google answered with;
 * rejects only when the request itself failed (offline, DNS, CORS on a
 * non-final chunk).
 */
function putChunk(
  uploadUrl: string,
  chunk: Blob,
  start: number,
  total: number,
  onBytes: (absoluteLoaded: number) => void
): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let sent = 0;
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Range', `bytes ${start}-${start + chunk.size - 1}/${total}`);
    xhr.upload.onprogress = (event) => {
      sent = event.loaded;
      onBytes(start + event.loaded);
    };
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = () => {
      // Mark how much of this chunk reached the socket; the caller needs it
      // to tell "Google answered without CORS headers" (all of it, final
      // chunk) from "the connection died" (some of it).
      (xhr as XMLHttpRequest & { sentBytes?: number }).sentBytes = sent;
      reject(new Error('network'));
    };
    xhr.ontimeout = xhr.onerror;
    xhr.send(chunk);
  });
}

/**
 * Uploads `file` to a Drive upload session, chunk by chunk, reporting
 * progress as bytes actually leave the browser. Throws if the transfer
 * couldn't be completed; a partially delivered file is not an error the
 * UI can act on beyond "try again", and the server discards it anyway
 * (it only records a file once the session reports complete).
 */
export async function uploadFileToDriveSession({
  uploadUrl,
  file,
  resumeFrom = 0,
  onProgress,
  maxRetries = 3,
}: UploadOptions): Promise<void> {
  const total = file.size;
  const chunkSize = chunkSizeFor(total);
  let offset = Math.min(Math.max(resumeFrom, 0), total);
  // Progress can only be reported per chunk, so keep a running total and a
  // simple moving average of throughput for the "8.4 MB/s" line.
  let lastLoaded = offset;
  let lastTime = performance.now();
  let bytesPerSecond = 0;

  const report = (loaded: number) => {
    const now = performance.now();
    const elapsed = now - lastTime;
    if (elapsed > 200) {
      const instant = ((loaded - lastLoaded) / elapsed) * 1000;
      bytesPerSecond = bytesPerSecond === 0 ? instant : bytesPerSecond * 0.7 + instant * 0.3;
      lastLoaded = loaded;
      lastTime = now;
    }
    onProgress?.({ loaded, total, bytesPerSecond });
  };

  report(offset);

  while (offset < total) {
    const end = Math.min(offset + chunkSize, total);
    const isFinalChunk = end === total;
    const chunk = file.slice(offset, end);

    let attempt = 0;
    for (;;) {
      let fullChunkSent = false;
      try {
        const status = await putChunk(uploadUrl, chunk, offset, total, (loaded) => {
          if (loaded >= end) fullChunkSent = true;
          report(loaded);
        });
        if (status !== CHUNK_ACCEPTED && !(status >= 200 && status < 300)) {
          throw new Error(`Drive rejected the upload (HTTP ${status}).`);
        }
        break;
      } catch (error) {
        // The final chunk's success response is unreadable cross-origin, so
        // a "network" failure that still wrote every byte is very likely a
        // success. Let the confirm step be the judge rather than telling the
        // contributor their upload failed when it didn't.
        if (isFinalChunk && fullChunkSent && error instanceof Error && error.message === 'network') {
          break;
        }
        attempt += 1;
        if (attempt > maxRetries) {
          throw error instanceof Error && error.message !== 'network'
            ? error
            : new Error('The connection dropped while uploading. Check your network and try again.');
        }
        await delay(500 * 2 ** (attempt - 1));
      }
    }

    offset = end;
    // Jump to 100% only at the very end; intermediate chunks already
    // reported their bytes as they went.
    report(offset);
  }
}

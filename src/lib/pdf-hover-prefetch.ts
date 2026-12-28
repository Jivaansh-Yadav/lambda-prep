/**
 * Desktop hover-intent prefetch helper for PDF resource cards.
 * - Waits 200 ms after pointer enter before starting a fetch
 * - Aborts immediately if pointer leaves or a different card is hovered
 * - At most 1 active hover prefetch at a time
 * - Prefetches each fileId at most once per browser session
 * - Respects Data Saver (`saveData`) and slow connections (`2g` / `slow-2g`)
 * - Fetches the first 512 KB (`bytes=0-524287`) through `pdf-chunks-v1` Cache API
 *   so hover warms browser CacheStorage, Cloudflare's 0–2 MB edge block, AND
 *   triggers the backend tail prefetch simultaneously.
 */
import { extractEdgeColo } from "./cf-edge-colo";
import { buildResourceDownloadUrl, isValidDriveFileId } from "./download-url";
import {
  HOVER_PREFETCH_BYTES,
  readCachedPdfChunk,
  writeCachedPdfChunk,
} from "./pdf-cache-api";

export const HOVER_PREFETCH_DELAY_MS = 200;

interface NetworkInformationLike {
  saveData?: boolean | undefined;
  effectiveType?: string | undefined;
}

const prefetchedIds = new Set<string>();
let activeHoverTimer: number | null = null;
let activeHoverController: AbortController | null = null;
let activeHoverFileId: string | null = null;

/** Returns false when Data Saver is enabled or the connection is 2g / slow-2g. */
export function shouldAllowHoverPrefetch(
  connection?: NetworkInformationLike | null,
): boolean {
  const conn =
    connection !== undefined
      ? connection
      : typeof navigator !== "undefined"
        ? ((navigator as Navigator & { connection?: NetworkInformationLike }).connection ?? null)
        : null;
  if (!conn) return true;
  if (conn.saveData === true) return false;
  const effective = conn.effectiveType?.toLowerCase() ?? "";
  if (effective === "2g" || effective === "slow-2g") return false;
  return true;
}

/** Cancels any pending hover timer or in-flight prefetch request. */
export function cancelPdfHoverPrefetch(fileId?: string): void {
  if (fileId && activeHoverFileId && activeHoverFileId !== fileId) {
    return;
  }
  if (activeHoverTimer !== null) {
    window.clearTimeout(activeHoverTimer);
    activeHoverTimer = null;
  }
  if (activeHoverController) {
    activeHoverController.abort();
    activeHoverController = null;
  }
  activeHoverFileId = null;
}

/**
 * Schedules a 200 ms hover-intent prefetch of the first 512 KB of a PDF.
 */
export function schedulePdfHoverPrefetch(params: {
  fileId: string;
  md5Checksum?: string | null | undefined;
  sizeBytes?: number | null | undefined;
  fetchImpl?: typeof fetch | undefined;
}): void {
  const { fileId, md5Checksum, sizeBytes, fetchImpl = fetch } = params;
  if (typeof window === "undefined") return;
  if (!isValidDriveFileId(fileId)) return;
  if (prefetchedIds.has(fileId)) return;
  if (!shouldAllowHoverPrefetch()) return;

  // Enforce at most 1 active hover prefetch: cancel previous timer/request.
  cancelPdfHoverPrefetch();
  activeHoverFileId = fileId;

  const endByte =
    sizeBytes && Number.isFinite(sizeBytes) && sizeBytes > 0
      ? Math.min(Math.floor(sizeBytes) - 1, HOVER_PREFETCH_BYTES - 1)
      : HOVER_PREFETCH_BYTES - 1;
  if (endByte < 0) return;

  activeHoverTimer = window.setTimeout(() => {
    activeHoverTimer = null;
    if (prefetchedIds.has(fileId)) return;
    if (!shouldAllowHoverPrefetch()) return;

    const controller = new AbortController();
    activeHoverController = controller;
    const url = buildResourceDownloadUrl(fileId, "inline", md5Checksum);

    void (async () => {
      try {
        const cached = await readCachedPdfChunk(fileId, md5Checksum, 0, endByte);
        if (cached) {
          prefetchedIds.add(fileId);
          return;
        }
        const res = await fetchImpl(url, {
          method: "GET",
          headers: { Range: `bytes=0-${endByte}` },
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (res.status !== 206 && res.status !== 200) return;
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const expectedLen = endByte + 1;
        if (bytes.byteLength === expectedLen) {
          const edgeColo = extractEdgeColo(res.headers);
          await writeCachedPdfChunk(fileId, md5Checksum, 0, endByte, bytes, {
            "X-Lambda-Cache": res.headers.get("x-lambda-cache") ?? "MISS",
            ...(edgeColo ? { "X-Lambda-Edge-Colo": edgeColo } : {}),
          });
          prefetchedIds.add(fileId);
        }
      } catch {
        // Hover prefetch is strictly best-effort and silent on abort/error.
      } finally {
        if (activeHoverController === controller) {
          activeHoverController = null;
          activeHoverFileId = null;
        }
      }
    })();
  }, HOVER_PREFETCH_DELAY_MS);
}

/** Resets module-level prefetch state (intended for unit tests only). */
export function __resetHoverPrefetchForTests(): void {
  if (activeHoverTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(activeHoverTimer);
  }
  activeHoverController?.abort();
  activeHoverTimer = null;
  activeHoverController = null;
  activeHoverFileId = null;
  prefetchedIds.clear();
}

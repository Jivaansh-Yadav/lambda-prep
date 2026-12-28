/**
 * Persistent offline PDF storage backed by the Browser Cache API (`offline-pdfs-v1`)
 * and a compact metadata index in `localStorage`.
 *
 * Uses a dedicated cache bucket separate from `pdf-chunks-v1` so automatic LRU
 * chunk eviction never deletes PDFs the user explicitly saved for offline reading.
 */

export const OFFLINE_PDF_CACHE_NAME = "offline-pdfs-v1";
export const OFFLINE_PDF_INDEX_KEY = "lambda-prep:offline-pdfs:v1";
export const OFFLINE_PDF_CHANGE_EVENT = "lambda-prep:offline-pdfs-changed";

export interface OfflinePdfMeta {
  fileId: string;
  name: string;
  md5Checksum?: string | null | undefined;
  sizeBytes: number;
  classLabel?: string | undefined;
  href?: string | undefined;
  savedAt: number;
}

export interface SavePdfOfflineInput {
  fileId: string;
  url: string;
  name: string;
  md5Checksum?: string | null | undefined;
  knownSizeBytes?: number | null | undefined;
  classLabel?: string | undefined;
  href?: string | undefined;
  onProgress?: ((progress: number) => void) | undefined;
  signal?: AbortSignal | undefined;
}

export interface SavePdfOfflineResult {
  ok: true;
  meta: OfflinePdfMeta;
}

export interface SavePdfOfflineError {
  ok: false;
  reason: "unsupported" | "quota" | "network" | "invalid" | "aborted";
  message: string;
}

export function buildOfflinePdfCacheKey(fileId: string): string {
  return `https://offline-pdf.local/file?id=${encodeURIComponent(fileId.trim())}`;
}

function getSafeStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function hasCacheApi(): boolean {
  return typeof window !== "undefined" && "caches" in window && typeof window.caches?.open === "function";
}

function isValidMeta(raw: unknown): raw is OfflinePdfMeta {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r["fileId"] === "string" &&
    r["fileId"].trim().length > 0 &&
    typeof r["name"] === "string" &&
    typeof r["sizeBytes"] === "number" &&
    Number.isFinite(r["sizeBytes"]) &&
    r["sizeBytes"] >= 0 &&
    typeof r["savedAt"] === "number" &&
    Number.isFinite(r["savedAt"])
  );
}

function emitOfflineChange(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(OFFLINE_PDF_CHANGE_EVENT));
  } catch {
    // ignore in restricted environments
  }
}

function writeOfflineIndex(items: OfflinePdfMeta[]): void {
  const storage = getSafeStorage();
  if (!storage) return;
  const sorted = [...items].sort((a, b) => b.savedAt - a.savedAt);
  try {
    storage.setItem(OFFLINE_PDF_INDEX_KEY, JSON.stringify(sorted));
  } catch {
    // Quota error writing index — surface via save caller when relevant.
  }
  emitOfflineChange();
}

/** Lists all saved offline PDFs ordered newest-first. */
export function listOfflinePdfs(): OfflinePdfMeta[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(OFFLINE_PDF_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidMeta)
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export function getOfflinePdfMeta(fileId: string): OfflinePdfMeta | null {
  const id = fileId.trim();
  if (!id) return null;
  return listOfflinePdfs().find((item) => item.fileId === id) ?? null;
}

export function isPdfSavedOffline(fileId: string): boolean {
  return getOfflinePdfMeta(fileId) !== null;
}

export function getOfflineStorageUsedBytes(items?: readonly OfflinePdfMeta[]): number {
  const list = items ?? listOfflinePdfs();
  let total = 0;
  for (const item of list) {
    if (Number.isFinite(item.sizeBytes) && item.sizeBytes > 0) {
      total += item.sizeBytes;
    }
  }
  return total;
}

/** Subscribes to offline library updates across components and browser tabs. */
export function subscribeOfflinePdfs(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === OFFLINE_PDF_INDEX_KEY) {
      onChange();
    }
  };
  window.addEventListener(OFFLINE_PDF_CHANGE_EVENT, onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(OFFLINE_PDF_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
}

function isPdfHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false;
  // `%PDF-` magic header (some valid PDFs have tiny leading whitespace).
  const limit = Math.min(bytes.byteLength - 4, 1024);
  for (let i = 0; i <= limit; i += 1) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

function ensurePdfFilename(name: string): string {
  const trimmed = name.trim() || "document.pdf";
  return /\.pdf$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`;
}

/** Downloads and persists a full PDF into `offline-pdfs-v1` with streaming progress. */
export async function savePdfOffline(
  input: SavePdfOfflineInput,
): Promise<SavePdfOfflineResult | SavePdfOfflineError> {
  if (!hasCacheApi()) {
    return {
      ok: false,
      reason: "unsupported",
      message: "Offline saving is not supported in this browser.",
    };
  }

  const fileId = input.fileId.trim();
  if (!fileId) {
    return { ok: false, reason: "invalid", message: "Invalid file ID." };
  }

  try {
    input.onProgress?.(0.04);
    const fetchInit: RequestInit = { credentials: "same-origin" };
    if (input.signal) {
      fetchInit.signal = input.signal;
    }
    const response = await fetch(input.url, fetchInit);
    if (!response.ok) {
      return {
        ok: false,
        reason: "network",
        message: `Could not save PDF (HTTP ${response.status}).`,
      };
    }

    const headerLength = Number(response.headers.get("content-length") ?? "0");
    const expectedTotal =
      Number.isFinite(headerLength) && headerLength > 0
        ? headerLength
        : input.knownSizeBytes && input.knownSizeBytes > 0
          ? input.knownSizeBytes
          : 0;

    let fullBytes: Uint8Array;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        chunks.push(value);
        received += value.byteLength;
        if (expectedTotal > 0) {
          input.onProgress?.(Math.min(0.95, received / expectedTotal));
        }
      }

      fullBytes = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        fullBytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      const buf = await response.arrayBuffer();
      fullBytes = new Uint8Array(buf);
    }

    if (fullBytes.byteLength === 0 || !isPdfHeader(fullBytes)) {
      return {
        ok: false,
        reason: "invalid",
        message: "The server did not return a valid PDF file.",
      };
    }

    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    const cacheKey = buildOfflinePdfCacheKey(fileId);
    const arrayBuffer = fullBytes.buffer.slice(
      fullBytes.byteOffset,
      fullBytes.byteOffset + fullBytes.byteLength,
    ) as ArrayBuffer;

    await cache.put(
      cacheKey,
      new Response(arrayBuffer, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(fullBytes.byteLength),
        },
      }),
    );

    const meta: OfflinePdfMeta = {
      fileId,
      name: input.name.trim() || "Untitled PDF",
      md5Checksum: input.md5Checksum ?? null,
      sizeBytes: fullBytes.byteLength,
      classLabel: input.classLabel,
      href: input.href,
      savedAt: Date.now(),
    };

    const existing = listOfflinePdfs().filter((item) => item.fileId !== fileId);
    writeOfflineIndex([meta, ...existing]);
    input.onProgress?.(1);
    return { ok: true, meta };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, reason: "aborted", message: "Save cancelled." };
    }
    if (
      err instanceof DOMException &&
      (err.name === "QuotaExceededError" || err.code === 22)
    ) {
      return {
        ok: false,
        reason: "quota",
        message: "Not enough browser storage left to save this PDF offline.",
      };
    }
    return {
      ok: false,
      reason: "network",
      message: "Unable to save this PDF right now. Check your connection and try again.",
    };
  }
}

/**
 * Reads an offline-saved PDF as a standalone `Uint8Array` (safe to transfer to PDF.js).
 * Returns `null` if not cached or if the cache entry was cleared by the browser.
 */
export async function readOfflinePdfBytes(fileId: string): Promise<Uint8Array | null> {
  if (!hasCacheApi()) return null;
  const id = fileId.trim();
  if (!id) return null;
  try {
    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    const matched = await cache.match(buildOfflinePdfCacheKey(id));
    if (!matched) {
      // Heal stale metadata index if OS evicted the cache bucket.
      if (isPdfSavedOffline(id)) {
        const next = listOfflinePdfs().filter((item) => item.fileId !== id);
        writeOfflineIndex(next);
      }
      return null;
    }
    const buf = await matched.arrayBuffer();
    if (buf.byteLength === 0) return null;
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

/** Removes a saved PDF from both the offline cache bucket and metadata index. */
export async function removeOfflinePdf(fileId: string): Promise<boolean> {
  const id = fileId.trim();
  if (!id) return false;
  let deleted = false;
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
      deleted = await cache.delete(buildOfflinePdfCacheKey(id));
    } catch {
      deleted = false;
    }
  }
  const existing = listOfflinePdfs();
  const next = existing.filter((item) => item.fileId !== id);
  if (next.length !== existing.length) {
    writeOfflineIndex(next);
    return true;
  }
  return deleted;
}

/** Triggers a local file download from the offline cache blob (works with zero internet). */
export async function triggerOfflineLocalDownload(fileId: string, fallbackName: string): Promise<boolean> {
  const bytes = await readOfflinePdfBytes(fileId);
  if (!bytes || typeof document === "undefined" || typeof URL === "undefined") {
    return false;
  }
  const meta = getOfflinePdfMeta(fileId);
  const filename = ensurePdfFilename(meta?.name || fallbackName);
  const blobBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([blobBuffer], { type: "application/pdf" });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  }
}

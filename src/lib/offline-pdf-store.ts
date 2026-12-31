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
/** Keep explicitly saved offline PDFs for 30 days (1 month) before automatically expiring. */
export const OFFLINE_PDF_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Separate 7-day cache for full PDFs the student recently studied (never partial chunks). */
export const RECENT_FULL_PDF_CACHE_NAME = "recent-full-pdfs-v1";
export const RECENT_FULL_PDF_INDEX_KEY = "lambda-prep:recent-full-pdfs:v1";
export const RECENT_FULL_PDF_CHANGE_EVENT = "lambda-prep:recent-full-pdfs-changed";
export const RECENT_FULL_PDF_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RECENT_FULL_PDFS = 18;

export interface OfflinePdfMeta {
  fileId: string;
  name: string;
  mimeType?: string | null | undefined;
  md5Checksum?: string | null | undefined;
  sizeBytes: number;
  classLabel?: string | undefined;
  href?: string | undefined;
  savedAt: number;
  expiresAt?: number | undefined;
}

export interface SavePdfOfflineInput {
  fileId: string;
  url: string;
  name: string;
  mimeType?: string | null | undefined;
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

export function isOfflineMetaExpired(meta: Pick<OfflinePdfMeta, "savedAt" | "expiresAt">, now: number = Date.now()): boolean {
  const expiresAt =
    typeof meta.expiresAt === "number" && Number.isFinite(meta.expiresAt)
      ? meta.expiresAt
      : meta.savedAt + OFFLINE_PDF_TTL_MS;
  return expiresAt <= now;
}

function readRawOfflineIndex(): OfflinePdfMeta[] {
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

async function deleteCachedEntries(fileIds: readonly string[]): Promise<void> {
  if (!hasCacheApi() || fileIds.length === 0) return;
  try {
    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    await Promise.all(
      fileIds.map((id) => cache.delete(buildOfflinePdfCacheKey(id)).catch(() => false)),
    );
  } catch {
    // Ignore restricted WebView errors during background expiry cleanup.
  }
}

/** Removes any offline PDF entries older than `OFFLINE_PDF_TTL_MS` (30 days / 1 month). */
export async function pruneExpiredOfflinePdfs(now: number = Date.now()): Promise<number> {
  const all = readRawOfflineIndex();
  const active: OfflinePdfMeta[] = [];
  const expiredIds: string[] = [];
  for (const item of all) {
    if (isOfflineMetaExpired(item, now)) {
      expiredIds.push(item.fileId);
    } else {
      active.push(item);
    }
  }
  if (expiredIds.length === 0) return 0;
  writeOfflineIndex(active);
  await deleteCachedEntries(expiredIds);
  return expiredIds.length;
}

/** Lists all non-expired saved offline PDFs ordered newest-first. */
export function listOfflinePdfs(): OfflinePdfMeta[] {
  const all = readRawOfflineIndex();
  if (all.length === 0) return [];
  const now = Date.now();
  const active: OfflinePdfMeta[] = [];
  const expiredIds: string[] = [];
  for (const item of all) {
    if (isOfflineMetaExpired(item, now)) {
      expiredIds.push(item.fileId);
    } else {
      active.push(item);
    }
  }
  if (expiredIds.length > 0) {
    writeOfflineIndex(active);
    void deleteCachedEntries(expiredIds);
  }
  return active;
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

function inferImageMimeFromName(name: string): string | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return null;
}

export function isOfflineImageMeta(meta: Pick<OfflinePdfMeta, "name" | "mimeType">): boolean {
  if (meta.mimeType?.toLowerCase().startsWith("image/")) return true;
  return inferImageMimeFromName(meta.name) !== null;
}

function isImageHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return true;
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  // GIF: GIF8
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return true;
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // SVG text header
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, Math.min(256, bytes.byteLength)))
    .trimStart()
    .toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) {
    return true;
  }
  return false;
}

function ensureDownloadFilename(name: string, mimeType?: string | null): string {
  const trimmed = name.trim() || (mimeType?.startsWith("image/") ? "image.png" : "document.pdf");
  if (mimeType?.startsWith("image/")) {
    if (/\.(png|jpe?g|webp|gif|svg)$/i.test(trimmed)) return trimmed;
    if (mimeType === "image/jpeg") return `${trimmed}.jpg`;
    if (mimeType === "image/webp") return `${trimmed}.webp`;
    if (mimeType === "image/gif") return `${trimmed}.gif`;
    if (mimeType === "image/svg+xml") return `${trimmed}.svg`;
    return `${trimmed}.png`;
  }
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
    if (response.status === 206 || response.headers.get("content-range")) {
      return {
        ok: false,
        reason: "invalid",
        message: "Server returned a partial PDF slice instead of the full file.",
      };
    }

    const headerLength = Number(response.headers.get("content-length") ?? "0");
    const knownSize =
      input.knownSizeBytes && Number.isFinite(input.knownSizeBytes) && input.knownSizeBytes > 0
        ? Math.trunc(input.knownSizeBytes)
        : 0;
    const expectedTotal =
      Number.isFinite(headerLength) && headerLength > 0
        ? headerLength
        : knownSize;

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

    const requestedMime =
      input.mimeType?.split(";")[0]?.trim().toLowerCase() ||
      inferImageMimeFromName(input.name) ||
      "";
    const responseMime =
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "";
    const lowerName = input.name.trim().toLowerCase();
    const expectImage =
      requestedMime.startsWith("image/") ||
      (responseMime.startsWith("image/") && !/\.pdf$/i.test(lowerName));
    const expectZipDoc =
      /\.(docx|pptx|xlsx)$/i.test(lowerName) ||
      requestedMime.includes("openxmlformats-officedocument") ||
      responseMime.includes("openxmlformats-officedocument");
    const expectXls =
      /\.xls$/i.test(lowerName) || requestedMime === "application/vnd.ms-excel";
    const expectText =
      /\.(csv|tsv|txt|md|markdown|log|json)$/i.test(lowerName) ||
      requestedMime.startsWith("text/") ||
      requestedMime === "application/json";

    const isZipHeader = (b: Uint8Array) =>
      b.byteLength >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05);
    const isOle2 = (b: Uint8Array) =>
      b.byteLength >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

    let resolvedMime = "application/pdf";
    let headerValid = isPdfHeader(fullBytes);
    let invalidLabel = "PDF";

    if (expectImage) {
      resolvedMime = responseMime.startsWith("image/") ? responseMime : requestedMime || "image/png";
      headerValid = isImageHeader(fullBytes);
      invalidLabel = "image";
    } else if (expectZipDoc) {
      resolvedMime = requestedMime.includes("openxmlformats")
        ? requestedMime
        : responseMime.includes("openxmlformats")
          ? responseMime
          : lowerName.endsWith(".docx")
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : lowerName.endsWith(".pptx")
              ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
              : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      headerValid = isZipHeader(fullBytes);
      invalidLabel = "document";
    } else if (expectXls) {
      resolvedMime = "application/vnd.ms-excel";
      headerValid = isOle2(fullBytes) || isZipHeader(fullBytes) || fullBytes.byteLength > 0;
      invalidLabel = "spreadsheet";
    } else if (expectText) {
      resolvedMime = responseMime.startsWith("text/") || responseMime === "application/json"
        ? responseMime
        : requestedMime || "text/plain; charset=utf-8";
      headerValid = fullBytes.byteLength > 0;
      invalidLabel = "text";
    }

    if (fullBytes.byteLength === 0 || !headerValid) {
      return {
        ok: false,
        reason: "invalid",
        message: `The server did not return a valid ${invalidLabel} file.`,
      };
    }
    if (
      knownSize > 0 &&
      fullBytes.byteLength < knownSize
    ) {
      return {
        ok: false,
        reason: "invalid",
        message: `Incomplete ${invalidLabel} download (${fullBytes.byteLength.toLocaleString()} of ${knownSize.toLocaleString()} bytes). Please try again.`,
      };
    }

    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    const cacheKey = buildOfflinePdfCacheKey(fileId);
    const arrayBuffer = fullBytes.buffer.slice(
      fullBytes.byteOffset,
      fullBytes.byteOffset + fullBytes.byteLength,
    ) as ArrayBuffer;

    const savedAt = Date.now();
    const expiresAt = savedAt + OFFLINE_PDF_TTL_MS;

    await cache.put(
      cacheKey,
      new Response(arrayBuffer, {
        status: 200,
        headers: {
          "Content-Type": resolvedMime,
          "Content-Length": String(fullBytes.byteLength),
          "X-Lambda-Saved-At": String(savedAt),
          "X-Lambda-Expires-At": String(expiresAt),
        },
      }),
    );

    const meta: OfflinePdfMeta = {
      fileId,
      name: input.name.trim() || (expectImage ? "Untitled image" : "Untitled PDF"),
      mimeType: resolvedMime,
      md5Checksum: input.md5Checksum ?? null,
      sizeBytes: fullBytes.byteLength,
      classLabel: input.classLabel,
      href: input.href,
      savedAt,
      expiresAt,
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
 * Reads an offline-saved PDF or image as a standalone `Uint8Array`.
 * Validates magic header against the expected file kind (defaults to PDF unless
 * `options.kind === "image"` or metadata indicates an image).
 */
export async function readOfflinePdfBytes(
  fileId: string,
  expectedSizeBytes?: number | null | undefined,
  options?: { kind?: "pdf" | "image" | "any" } | undefined,
): Promise<Uint8Array | null> {
  if (!hasCacheApi()) return null;
  const id = fileId.trim();
  if (!id) return null;
  try {
    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    const now = Date.now();
    const rawMeta = readRawOfflineIndex().find((item) => item.fileId === id) ?? null;
    if (rawMeta && isOfflineMetaExpired(rawMeta, now)) {
      await cache.delete(buildOfflinePdfCacheKey(id)).catch(() => {});
      writeOfflineIndex(readRawOfflineIndex().filter((item) => item.fileId !== id));
      return null;
    }

    const matched = await cache.match(buildOfflinePdfCacheKey(id));
    if (!matched) {
      // Heal stale metadata index if OS evicted the cache bucket.
      if (rawMeta) {
        const next = readRawOfflineIndex().filter((item) => item.fileId !== id);
        writeOfflineIndex(next);
      }
      return null;
    }
    const headerExpiresAt = Number(matched.headers.get("x-lambda-expires-at") ?? "0");
    if (Number.isFinite(headerExpiresAt) && headerExpiresAt > 0 && headerExpiresAt <= now) {
      await cache.delete(buildOfflinePdfCacheKey(id)).catch(() => {});
      writeOfflineIndex(readRawOfflineIndex().filter((item) => item.fileId !== id));
      return null;
    }
    const buf = await matched.arrayBuffer();
    if (buf.byteLength === 0) return null;
    const bytes = new Uint8Array(buf.slice(0));
    const minExpected =
      expectedSizeBytes && Number.isFinite(expectedSizeBytes) && expectedSizeBytes > 0
        ? Math.trunc(expectedSizeBytes)
        : 0;
    const meta = rawMeta;
    const cachedMime = matched.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const cachedName = (meta?.name ?? "").toLowerCase();
    const isNonPdfDoc =
      cachedMime.includes("openxmlformats") ||
      cachedMime === "application/vnd.ms-excel" ||
      cachedMime.startsWith("text/") ||
      cachedMime === "application/json" ||
      /\.(docx|pptx|xlsx|xls|csv|tsv|txt|md|markdown|log|json)$/i.test(cachedName);
    const kind =
      options?.kind ??
      (meta && isOfflineImageMeta(meta)
        ? "image"
        : cachedMime.startsWith("image/")
          ? "image"
          : isNonPdfDoc
            ? "any"
            : "pdf");
    const headerOk =
      kind === "image"
        ? isImageHeader(bytes)
        : kind === "any"
          ? bytes.byteLength > 0
          : isPdfHeader(bytes);
    if (!headerOk || (minExpected > 0 && bytes.byteLength < minExpected)) {
      await cache.delete(buildOfflinePdfCacheKey(id)).catch(() => {});
      const next = listOfflinePdfs().filter((item) => item.fileId !== id);
      writeOfflineIndex(next);
      return null;
    }
    return bytes;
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
  const meta = getOfflinePdfMeta(fileId);
  const bytes = await readOfflinePdfBytes(fileId, null, { kind: "any" });
  if (!bytes || typeof document === "undefined" || typeof URL === "undefined") {
    return false;
  }
  const mimeType =
    meta?.mimeType?.trim() ||
    inferImageMimeFromName(meta?.name || fallbackName) ||
    "application/pdf";
  const filename = ensureDownloadFilename(meta?.name || fallbackName, mimeType);
  const blobBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([blobBuffer], { type: mimeType });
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

/* ============================================================================
   Recently Studied Full PDFs (1-week retention, strictly complete PDFs only)
   ============================================================================ */

function buildRecentFullPdfCacheKey(fileId: string): string {
  return `https://recent-full-pdf.local/file?id=${encodeURIComponent(fileId.trim())}`;
}

function emitRecentFullPdfChange(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(RECENT_FULL_PDF_CHANGE_EVENT));
  } catch {
    // ignore
  }
}

function readRawRecentFullIndex(): OfflinePdfMeta[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_FULL_PDF_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidMeta).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

function writeRecentFullIndex(items: OfflinePdfMeta[]): void {
  const storage = getSafeStorage();
  if (!storage) return;
  const sorted = [...items].sort((a, b) => b.savedAt - a.savedAt);
  try {
    storage.setItem(RECENT_FULL_PDF_INDEX_KEY, JSON.stringify(sorted));
  } catch {
    // ignore quota errors
  }
  emitRecentFullPdfChange();
}

export function isRecentFullPdfExpired(
  meta: Pick<OfflinePdfMeta, "savedAt" | "expiresAt">,
  now: number = Date.now(),
): boolean {
  const expiresAt =
    typeof meta.expiresAt === "number" && Number.isFinite(meta.expiresAt)
      ? meta.expiresAt
      : meta.savedAt + RECENT_FULL_PDF_TTL_MS;
  return expiresAt <= now;
}

export async function pruneExpiredRecentlyStudiedFullPdfs(now: number = Date.now()): Promise<number> {
  const all = readRawRecentFullIndex();
  const active: OfflinePdfMeta[] = [];
  const expiredIds: string[] = [];
  for (const item of all) {
    if (isRecentFullPdfExpired(item, now)) expiredIds.push(item.fileId);
    else active.push(item);
  }
  if (expiredIds.length === 0) return 0;
  writeRecentFullIndex(active);
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(RECENT_FULL_PDF_CACHE_NAME);
      await Promise.all(expiredIds.map((id) => cache.delete(buildRecentFullPdfCacheKey(id)).catch(() => false)));
    } catch {
      // ignore
    }
  }
  return expiredIds.length;
}

/** Lists all non-expired recently studied FULL PDFs (7-day retention), excluding ones already explicitly saved offline. */
export function listRecentlyStudiedFullPdfs(now: number = Date.now()): OfflinePdfMeta[] {
  const explicitIds = new Set(listOfflinePdfs().map((item) => item.fileId));
  return readRawRecentFullIndex().filter(
    (item) => !isRecentFullPdfExpired(item, now) && !explicitIds.has(item.fileId),
  );
}

export function subscribeRecentlyStudiedFullPdfs(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENT_FULL_PDF_INDEX_KEY || e.key === OFFLINE_PDF_INDEX_KEY) callback();
  };
  window.addEventListener(RECENT_FULL_PDF_CHANGE_EVENT, callback);
  window.addEventListener(OFFLINE_PDF_CHANGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(RECENT_FULL_PDF_CHANGE_EVENT, callback);
    window.removeEventListener(OFFLINE_PDF_CHANGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Persists a complete (100% verified, never partial) PDF into the 1-week
 * Recently Studied Full PDFs cache bucket.
 */
export async function recordRecentlyStudiedFullPdf(input: {
  fileId: string;
  name: string;
  bytes: Uint8Array;
  expectedTotalBytes?: number | null | undefined;
  mimeType?: string | null | undefined;
  md5Checksum?: string | null | undefined;
  classLabel?: string | undefined;
  href?: string | undefined;
}): Promise<boolean> {
  const id = input.fileId.trim();
  if (!id || !hasCacheApi()) return false;
  if (!input.bytes || input.bytes.byteLength < 128) return false;
  if (
    typeof input.expectedTotalBytes === "number" &&
    input.expectedTotalBytes > 0 &&
    input.bytes.byteLength < input.expectedTotalBytes
  ) {
    // Strictly reject partial PDFs.
    return false;
  }
  const hasPdfMagic =
    input.bytes[0] === 0x25 && input.bytes[1] === 0x50 && input.bytes[2] === 0x44 && input.bytes[3] === 0x46;
  if (!hasPdfMagic) return false;

  try {
    const cache = await window.caches.open(RECENT_FULL_PDF_CACHE_NAME);
    const copy = input.bytes.slice();
    await cache.put(
      buildRecentFullPdfCacheKey(id),
      new Response(copy, {
        status: 200,
        headers: {
          "Content-Type": input.mimeType?.trim() || "application/pdf",
          "Content-Length": String(copy.byteLength),
          "X-Lambda-Saved-At": String(Date.now()),
        },
      }),
    );

    const savedAt = Date.now();
    const meta: OfflinePdfMeta = {
      fileId: id,
      name: input.name,
      mimeType: input.mimeType ?? "application/pdf",
      md5Checksum: input.md5Checksum ?? null,
      sizeBytes: copy.byteLength,
      classLabel: input.classLabel,
      href: input.href,
      savedAt,
      expiresAt: savedAt + RECENT_FULL_PDF_TTL_MS,
    };

    const existing = readRawRecentFullIndex().filter(
      (item) => item.fileId !== id && !isRecentFullPdfExpired(item, savedAt),
    );
    const next = [meta, ...existing];
    if (next.length > MAX_RECENT_FULL_PDFS) {
      const dropped = next.splice(MAX_RECENT_FULL_PDFS);
      await Promise.all(
        dropped.map((d) => cache.delete(buildRecentFullPdfCacheKey(d.fileId)).catch(() => false)),
      );
    }
    writeRecentFullIndex(next);
    return true;
  } catch {
    return false;
  }
}

export async function readRecentlyStudiedFullPdfBytes(fileId: string): Promise<Uint8Array | null> {
  const id = fileId.trim();
  if (!id || !hasCacheApi()) return null;
  const meta = readRawRecentFullIndex().find((item) => item.fileId === id);
  if (meta && isRecentFullPdfExpired(meta)) {
    await removeRecentlyStudiedFullPdf(id);
    return null;
  }
  try {
    const cache = await window.caches.open(RECENT_FULL_PDF_CACHE_NAME);
    const hit = await cache.match(buildRecentFullPdfCacheKey(id));
    if (!hit) return null;
    const bytes = new Uint8Array(await hit.arrayBuffer());
    if (bytes.byteLength < 128) return null;
    if (
      !(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
    ) {
      await removeRecentlyStudiedFullPdf(id);
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function removeRecentlyStudiedFullPdf(fileId: string): Promise<boolean> {
  const id = fileId.trim();
  if (!id) return false;
  let deleted = false;
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(RECENT_FULL_PDF_CACHE_NAME);
      deleted = await cache.delete(buildRecentFullPdfCacheKey(id));
    } catch {
      deleted = false;
    }
  }
  const existing = readRawRecentFullIndex();
  const next = existing.filter((item) => item.fileId !== id);
  if (next.length !== existing.length) {
    writeRecentFullIndex(next);
    return true;
  }
  return deleted;
}

export async function triggerRecentFullLocalDownload(fileId: string, fallbackName: string): Promise<boolean> {
  const meta = readRawRecentFullIndex().find((item) => item.fileId === fileId.trim());
  const bytes = await readRecentlyStudiedFullPdfBytes(fileId);
  if (!bytes || typeof document === "undefined" || typeof URL === "undefined") {
    return false;
  }
  const filename = ensureDownloadFilename(meta?.name || fallbackName, "application/pdf");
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

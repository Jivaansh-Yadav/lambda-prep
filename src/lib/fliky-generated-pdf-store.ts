/**
 * Persistent 30-day browser cache for Fliky-generated study PDFs.
 *
 * Uses a dedicated Cache API bucket (`fliky-generated-pdfs-v1`) and a compact
 * metadata index in `localStorage`, strictly separate from public library
 * offline downloads and from server/D1 analytics. Files stay private on this
 * device and never trigger network uploads or public analytics calls.
 */

export const FLIKY_PDF_CACHE_NAME = 'fliky-generated-pdfs-v1';
export const FLIKY_PDF_INDEX_KEY = 'lambda-prep:fliky-generated-pdfs:v1';
export const FLIKY_PDF_CHANGE_EVENT = 'lambda-prep:fliky-generated-pdfs-changed';
/** Retain locally generated PDFs in browser cache for 30 days (1 month). */
export const FLIKY_PDF_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface FlikyGeneratedPdfMeta {
  id: string;
  scriptHash: string;
  title: string;
  filename: string;
  sizeBytes: number;
  pageCount: number;
  savedAt: number;
  expiresAt: number;
}

export interface SaveFlikyGeneratedPdfInput {
  scriptHash: string;
  title: string;
  filename: string;
  bytes: Uint8Array;
  pageCount: number;
}

function getSafeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function hasCacheApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    'caches' in window &&
    typeof window.caches?.open === 'function'
  );
}

/** Deterministic fast FNV-1a hash so identical pdf-py scripts reuse the cached PDF. */
export function hashPdfScript(code: string): string {
  const normalized = code.trim().replace(/\r\n/g, '\n');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildFlikyPdfCacheKey(id: string): string {
  return `https://fliky-pdf.local/file?id=${encodeURIComponent(id.trim())}`;
}

function isValidMeta(raw: unknown): raw is FlikyGeneratedPdfMeta {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r['id'] === 'string' &&
    r['id'].trim().length > 0 &&
    typeof r['scriptHash'] === 'string' &&
    typeof r['title'] === 'string' &&
    typeof r['filename'] === 'string' &&
    typeof r['sizeBytes'] === 'number' &&
    Number.isFinite(r['sizeBytes']) &&
    r['sizeBytes'] >= 0 &&
    typeof r['pageCount'] === 'number' &&
    Number.isFinite(r['pageCount']) &&
    r['pageCount'] >= 1 &&
    typeof r['savedAt'] === 'number' &&
    Number.isFinite(r['savedAt']) &&
    typeof r['expiresAt'] === 'number' &&
    Number.isFinite(r['expiresAt'])
  );
}

function emitChange(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(FLIKY_PDF_CHANGE_EVENT));
  } catch {
    // ignore in restricted WebViews
  }
}

function readRawIndex(): FlikyGeneratedPdfMeta[] {
  const storage = getSafeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(FLIKY_PDF_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidMeta).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

function writeIndex(items: FlikyGeneratedPdfMeta[]): void {
  const storage = getSafeStorage();
  if (!storage) return;
  const sorted = [...items].sort((a, b) => b.savedAt - a.savedAt);
  try {
    storage.setItem(FLIKY_PDF_INDEX_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors cleanly
  }
  emitChange();
}

export function isFlikyPdfExpired(
  meta: Pick<FlikyGeneratedPdfMeta, 'savedAt' | 'expiresAt'>,
  now: number = Date.now(),
): boolean {
  const expiresAt =
    typeof meta.expiresAt === 'number' && Number.isFinite(meta.expiresAt)
      ? meta.expiresAt
      : meta.savedAt + FLIKY_PDF_TTL_MS;
  return expiresAt <= now;
}

async function deleteCacheKeys(ids: readonly string[]): Promise<void> {
  if (!hasCacheApi() || ids.length === 0) return;
  try {
    const cache = await window.caches.open(FLIKY_PDF_CACHE_NAME);
    await Promise.all(ids.map((id) => cache.delete(buildFlikyPdfCacheKey(id)).catch(() => false)));
  } catch {
    // ignore
  }
}

/** Lists all non-expired locally generated PDFs ordered newest-first. */
export function listFlikyGeneratedPdfs(now: number = Date.now()): FlikyGeneratedPdfMeta[] {
  const all = readRawIndex();
  if (all.length === 0) return [];
  const active: FlikyGeneratedPdfMeta[] = [];
  const expiredIds: string[] = [];
  for (const item of all) {
    if (isFlikyPdfExpired(item, now)) expiredIds.push(item.id);
    else active.push(item);
  }
  if (expiredIds.length > 0) {
    writeIndex(active);
    void deleteCacheKeys(expiredIds);
  }
  return active;
}

export function getFlikyGeneratedPdfMeta(id: string): FlikyGeneratedPdfMeta | null {
  const trimmed = id.trim();
  if (!trimmed) return null;
  return listFlikyGeneratedPdfs().find((item) => item.id === trimmed) ?? null;
}

export function findFlikyGeneratedPdfByScriptHash(
  scriptHash: string,
): FlikyGeneratedPdfMeta | null {
  const target = scriptHash.trim();
  if (!target) return null;
  return listFlikyGeneratedPdfs().find((item) => item.scriptHash === target) ?? null;
}

export function getFlikyGeneratedPdfStorageUsedBytes(
  items?: readonly FlikyGeneratedPdfMeta[],
): number {
  const list = items ?? listFlikyGeneratedPdfs();
  let total = 0;
  for (const item of list) {
    if (Number.isFinite(item.sizeBytes) && item.sizeBytes > 0) {
      total += item.sizeBytes;
    }
  }
  return total;
}

export function subscribeFlikyGeneratedPdfs(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === FLIKY_PDF_INDEX_KEY) {
      onChange();
    }
  };
  window.addEventListener(FLIKY_PDF_CHANGE_EVENT, onChange);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(FLIKY_PDF_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', handleStorage);
  };
}

function makePdfId(scriptHash: string): string {
  return `fliky-${scriptHash}`;
}

function hasPdfMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false;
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

/** Saves a generated PDF in the browser Cache API for 30 days (1 month). */
export async function saveFlikyGeneratedPdf(
  input: SaveFlikyGeneratedPdfInput,
): Promise<FlikyGeneratedPdfMeta> {
  const now = Date.now();
  const id = makePdfId(input.scriptHash);
  const safeName = (input.filename.trim() || 'study-sheet.pdf').endsWith('.pdf')
    ? input.filename.trim() || 'study-sheet.pdf'
    : `${input.filename.trim()}.pdf`;
  const meta: FlikyGeneratedPdfMeta = {
    id,
    scriptHash: input.scriptHash,
    title: input.title.trim() || safeName.replace(/\.pdf$/i, ''),
    filename: safeName,
    sizeBytes: input.bytes.byteLength,
    pageCount: Math.max(1, Math.round(input.pageCount || 1)),
    savedAt: now,
    expiresAt: now + FLIKY_PDF_TTL_MS,
  };

  if (hasCacheApi()) {
    const cache = await window.caches.open(FLIKY_PDF_CACHE_NAME);
    const copy = new Uint8Array(input.bytes.byteLength);
    copy.set(input.bytes);
    await cache.put(
      buildFlikyPdfCacheKey(id),
      new Response(copy, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Length': String(copy.byteLength),
          'X-Lambda-Saved-At': String(meta.savedAt),
          'X-Lambda-Expires-At': String(meta.expiresAt),
        },
      }),
    );
  }

  const existing = listFlikyGeneratedPdfs().filter((item) => item.id !== id);
  writeIndex([meta, ...existing]);
  return meta;
}

/** Reads a cached generated PDF back as standalone bytes. Heals stale index entries automatically. */
export async function readFlikyGeneratedPdfBytes(id: string): Promise<Uint8Array | null> {
  const trimmed = id.trim();
  if (!trimmed || !hasCacheApi()) return null;
  const now = Date.now();
  const meta = readRawIndex().find((item) => item.id === trimmed) ?? null;
  if (meta && isFlikyPdfExpired(meta, now)) {
    await removeFlikyGeneratedPdf(trimmed);
    return null;
  }
  try {
    const cache = await window.caches.open(FLIKY_PDF_CACHE_NAME);
    const hit = await cache.match(buildFlikyPdfCacheKey(trimmed));
    if (!hit) {
      if (meta) {
        writeIndex(readRawIndex().filter((item) => item.id !== trimmed));
      }
      return null;
    }
    const headerExpiresAt = Number(hit.headers.get('x-lambda-expires-at') ?? '0');
    if (Number.isFinite(headerExpiresAt) && headerExpiresAt > 0 && headerExpiresAt <= now) {
      await removeFlikyGeneratedPdf(trimmed);
      return null;
    }
    const buf = await hit.arrayBuffer();
    const bytes = new Uint8Array(buf.slice(0));
    if (!hasPdfMagic(bytes)) {
      await removeFlikyGeneratedPdf(trimmed);
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

/** Removes a generated PDF from both Cache API and localStorage metadata index. */
export async function removeFlikyGeneratedPdf(id: string): Promise<boolean> {
  const trimmed = id.trim();
  if (!trimmed) return false;
  let deleted = false;
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(FLIKY_PDF_CACHE_NAME);
      deleted = await cache.delete(buildFlikyPdfCacheKey(trimmed));
    } catch {
      deleted = false;
    }
  }
  const existing = readRawIndex();
  const next = existing.filter((item) => item.id !== trimmed);
  if (next.length !== existing.length) {
    writeIndex(next);
    return true;
  }
  return deleted;
}

/** Downloads a locally cached generated PDF to disk with zero server requests. */
export async function triggerFlikyGeneratedPdfDownload(
  id: string,
  fallbackName = 'study-sheet.pdf',
): Promise<boolean> {
  const meta = getFlikyGeneratedPdfMeta(id);
  const bytes = await readFlikyGeneratedPdfBytes(id);
  if (!bytes || typeof document === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  const name = meta?.filename || fallbackName;
  const filename = /\.pdf$/i.test(name) ? name : `${name}.pdf`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blobUrl = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  }
}

export function formatFlikyPdfExpiryLabel(
  meta: Pick<FlikyGeneratedPdfMeta, 'savedAt' | 'expiresAt'>,
  now: number = Date.now(),
): string {
  const expiresAt =
    typeof meta.expiresAt === 'number' && Number.isFinite(meta.expiresAt)
      ? meta.expiresAt
      : meta.savedAt + FLIKY_PDF_TTL_MS;
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return 'Expired';
  const hours = Math.ceil(remainingMs / (60 * 60 * 1000));
  if (hours < 24) return hours <= 1 ? 'Expires in <1h' : `Expires in ${hours}h`;
  const days = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  return `Expires in ${days}d`;
}

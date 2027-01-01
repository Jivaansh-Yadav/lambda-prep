/**
 * Lightweight localStorage + memory cache for Fliky Talkie's server readiness
 * status (`configured: boolean`) so `/fliky-talkie` and the floating Fliky
 * side panel show status immediately on reload/open without flicker, then
 * refresh silently in the background.
 */

const FLIKY_STATUS_CACHE_KEY = 'lp:fliky-status-cache:v1';
const FLIKY_STATUS_TTL_MS = 10 * 60 * 1000;

interface CachedFlikyStatus {
  configured: boolean;
  updatedAt: number;
}

let memoryCache: CachedFlikyStatus | null = null;

export function readCachedFlikyStatus(nowMs: number = Date.now()): boolean | null {
  if (memoryCache && nowMs - memoryCache.updatedAt < FLIKY_STATUS_TTL_MS) {
    return memoryCache.configured;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(FLIKY_STATUS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedFlikyStatus>;
    if (typeof parsed.configured !== 'boolean' || typeof parsed.updatedAt !== 'number') {
      return null;
    }
    if (nowMs - parsed.updatedAt >= FLIKY_STATUS_TTL_MS) return null;
    memoryCache = { configured: parsed.configured, updatedAt: parsed.updatedAt };
    return parsed.configured;
  } catch {
    return null;
  }
}

export function writeCachedFlikyStatus(configured: boolean, nowMs: number = Date.now()): void {
  const entry: CachedFlikyStatus = { configured, updatedAt: nowMs };
  memoryCache = entry;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FLIKY_STATUS_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function __resetFlikyStatusCacheForTests(): void {
  memoryCache = null;
}

/**
 * Lightweight localStorage + memory caches for Fliky Talkie readiness status
 * and student inbox notifications so neither fires on every page mount or
 * tab toggle.
 */

import type { StudentInboxNotification } from './student-notifications-server';

const FLIKY_STATUS_CACHE_KEY = 'lp:fliky-status-cache:v1';
const FLIKY_STATUS_TTL_MS = 15 * 60 * 1000;

const STUDENT_NOTIFS_CACHE_PREFIX = 'lp:student-notifs-cache:v1:';
const STUDENT_NOTIFS_TTL_MS = 10 * 60 * 1000;

interface CachedFlikyStatus {
  configured: boolean;
  updatedAt: number;
}

interface CachedStudentNotifs {
  notifications: StudentInboxNotification[];
  updatedAt: number;
}

let memoryCache: CachedFlikyStatus | null = null;
const memoryNotifsCache = new Map<string, CachedStudentNotifs>();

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

export function readCachedStudentNotifications(
  userId: string,
  nowMs: number = Date.now(),
): StudentInboxNotification[] | null {
  if (!userId) return null;
  const mem = memoryNotifsCache.get(userId);
  if (mem && nowMs - mem.updatedAt < STUDENT_NOTIFS_TTL_MS) {
    return mem.notifications;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${STUDENT_NOTIFS_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedStudentNotifs>;
    if (!Array.isArray(parsed.notifications) || typeof parsed.updatedAt !== 'number') {
      return null;
    }
    if (nowMs - parsed.updatedAt >= STUDENT_NOTIFS_TTL_MS) return null;
    const entry: CachedStudentNotifs = {
      notifications: parsed.notifications as StudentInboxNotification[],
      updatedAt: parsed.updatedAt,
    };
    memoryNotifsCache.set(userId, entry);
    return entry.notifications;
  } catch {
    return null;
  }
}

export function writeCachedStudentNotifications(
  userId: string,
  notifications: StudentInboxNotification[],
  nowMs: number = Date.now(),
): void {
  if (!userId) return;
  const entry: CachedStudentNotifs = { notifications, updatedAt: nowMs };
  memoryNotifsCache.set(userId, entry);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${STUDENT_NOTIFS_CACHE_PREFIX}${userId}`,
      JSON.stringify(entry),
    );
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function __resetFlikyStatusCacheForTests(): void {
  memoryCache = null;
  memoryNotifsCache.clear();
}

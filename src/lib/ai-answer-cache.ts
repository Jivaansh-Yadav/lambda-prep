import type { AiPageContextPayload } from './active-pdf-context';
import type { AiMessage, AiSourceItem } from './ai-types';

export interface CachedStudentAnswer {
  reply: string;
  sources?: AiSourceItem[];
  cachedAt: number;
}

const DEFAULT_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_ENTRIES = 250;
const MIN_QUERY_LEN = 3;
const MAX_QUERY_LEN = 240;
const MIN_REPLY_LEN = 16;

const answerCache = new Map<string, CachedStudentAnswer>();

/**
 * Returns a normalized cache key for clean, single-turn, text-only student doubts
 * (no attachments, no active PDF context), or `null` when the turn should always
 * hit Nemotron live.
 */
export function buildStudentAnswerCacheKey(
  messages: readonly AiMessage[],
  pageContext?: AiPageContextPayload | null,
): string | null {
  if (messages.length !== 1) return null;
  const only = messages[0];
  if (!only || only.role !== 'user') return null;
  if (only.attachments && only.attachments.length > 0) return null;
  if (pageContext?.activePdf) return null;

  const normalized = only.content
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/g, '')
    .trim();

  if (normalized.length < MIN_QUERY_LEN || normalized.length > MAX_QUERY_LEN) {
    return null;
  }
  return normalized;
}

/** Reads a non-expired cached answer and refreshes LRU recency. */
export function getCachedStudentAnswer(
  key: string | null,
  ttlMs: number = DEFAULT_TTL_MS,
): CachedStudentAnswer | null {
  if (!key) return null;
  const entry = answerCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > ttlMs) {
    answerCache.delete(key);
    return null;
  }
  // Refresh LRU position.
  answerCache.delete(key);
  answerCache.set(key, entry);
  return entry;
}

/** Stores a clean student answer in the bounded in-memory LRU cache. */
export function setCachedStudentAnswer(
  key: string | null,
  reply: string,
  sources?: AiSourceItem[],
): void {
  if (!key) return;
  const trimmed = reply.trim();
  if (trimmed.length < MIN_REPLY_LEN) return;
  if (answerCache.has(key)) {
    answerCache.delete(key);
  } else if (answerCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = answerCache.keys().next().value;
    if (typeof oldestKey === 'string') answerCache.delete(oldestKey);
  }
  answerCache.set(key, {
    reply: trimmed,
    sources: sources && sources.length > 0 ? sources.slice(0, 8) : undefined,
    cachedAt: Date.now(),
  });
}

/** Clears the in-memory student answer cache (used by unit tests). */
export function __resetStudentAnswerCacheForTests(): void {
  answerCache.clear();
}

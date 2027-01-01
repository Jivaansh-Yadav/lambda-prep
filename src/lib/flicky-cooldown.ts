import { parseAiActionBlock } from './ai-genui';

export const FLICKY_COOLDOWN_STORAGE_KEY = 'lp:flicky-cooldown:v1';
export const FLICKY_COOLDOWN_MAX_PROMPTS = 2;
export const FLICKY_COOLDOWN_WINDOW_MS = 60_000;

export interface FlickyCooldownState {
  timestamps: number[];
  lockedUntilMs: number;
}

const EMPTY_COOLDOWN_STATE: FlickyCooldownState = {
  timestamps: [],
  lockedUntilMs: 0,
};

/** Normalizes timestamps and clears expired locks against `nowMs`. */
export function normalizeCooldownState(
  raw: Partial<FlickyCooldownState> | null | undefined,
  nowMs: number = Date.now(),
): FlickyCooldownState {
  if (!raw || typeof raw !== 'object') return EMPTY_COOLDOWN_STATE;
  const lockedUntilMs =
    typeof raw.lockedUntilMs === 'number' &&
    Number.isFinite(raw.lockedUntilMs) &&
    raw.lockedUntilMs > nowMs
      ? raw.lockedUntilMs
      : 0;

  const minTs = nowMs - FLICKY_COOLDOWN_WINDOW_MS;
  const rawTimestamps = Array.isArray(raw.timestamps) ? raw.timestamps : [];
  const timestamps = rawTimestamps
    .filter((ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts > minTs && ts <= nowMs)
    .sort((a, b) => a - b)
    .slice(-FLICKY_COOLDOWN_MAX_PROMPTS);

  return { timestamps, lockedUntilMs };
}

/** Reads persisted cooldown state from `localStorage` safely (SSR-safe). */
export function loadCooldownState(nowMs: number = Date.now()): FlickyCooldownState {
  if (typeof window === 'undefined') return EMPTY_COOLDOWN_STATE;
  try {
    const raw = window.localStorage.getItem(FLICKY_COOLDOWN_STORAGE_KEY);
    if (!raw) return EMPTY_COOLDOWN_STATE;
    const parsed = JSON.parse(raw) as Partial<FlickyCooldownState>;
    const normalized = normalizeCooldownState(parsed, nowMs);
    if (normalized.timestamps.length === 0 && normalized.lockedUntilMs === 0) {
      window.localStorage.removeItem(FLICKY_COOLDOWN_STORAGE_KEY);
    }
    return normalized;
  } catch {
    return EMPTY_COOLDOWN_STATE;
  }
}

export function saveCooldownState(state: FlickyCooldownState, nowMs: number = Date.now()): FlickyCooldownState {
  const normalized = normalizeCooldownState(state, nowMs);
  if (typeof window !== 'undefined') {
    try {
      if (normalized.timestamps.length === 0 && normalized.lockedUntilMs === 0) {
        window.localStorage.removeItem(FLICKY_COOLDOWN_STORAGE_KEY);
      } else {
        window.localStorage.setItem(FLICKY_COOLDOWN_STORAGE_KEY, JSON.stringify(normalized));
      }
    } catch {
      // Ignore storage quota errors in private mode.
    }
  }
  return normalized;
}

/** Returns remaining cooldown lock time in milliseconds (0 when unlocked). */
export function getCooldownRemainingMs(
  state: FlickyCooldownState = loadCooldownState(),
  nowMs: number = Date.now(),
): number {
  const normalized = normalizeCooldownState(state, nowMs);
  if (normalized.lockedUntilMs > nowMs) {
    return normalized.lockedUntilMs - nowMs;
  }
  return 0;
}

/**
 * Records a student prompt submission against the 2-prompts-per-minute cooldown.
 * Immediately locks for 60 seconds as soon as the 2nd prompt within 60s is submitted.
 */
export function recordStudentPromptCooldown(
  nowMs: number = Date.now(),
): { state: FlickyCooldownState; remainingMs: number; locked: boolean } {
  const current = loadCooldownState(nowMs);
  const nextTimestamps = [...current.timestamps, nowMs].slice(-FLICKY_COOLDOWN_MAX_PROMPTS);
  const hitsWindowLimit = nextTimestamps.length >= FLICKY_COOLDOWN_MAX_PROMPTS;
  const lockedUntilMs = hitsWindowLimit
    ? Math.max(current.lockedUntilMs, nowMs + FLICKY_COOLDOWN_WINDOW_MS)
    : current.lockedUntilMs;
  const saved = saveCooldownState({ timestamps: nextTimestamps, lockedUntilMs }, nowMs);
  const remainingMs = getCooldownRemainingMs(saved, nowMs);
  return {
    state: saved,
    remainingMs,
    locked: remainingMs > 0,
  };
}

/** Forces a server-dictated HTTP 429 cooldown window in `localStorage`. */
export function applyServerCooldownLock(
  retryAfterMs: number = FLICKY_COOLDOWN_WINDOW_MS,
  nowMs: number = Date.now(),
): { state: FlickyCooldownState; remainingMs: number } {
  const clampedMs = Math.max(1_000, Math.min(120_000, Math.round(retryAfterMs)));
  const current = loadCooldownState(nowMs);
  const saved = saveCooldownState(
    {
      timestamps: current.timestamps,
      lockedUntilMs: Math.max(current.lockedUntilMs, nowMs + clampedMs),
    },
    nowMs,
  );
  return {
    state: saved,
    remainingMs: getCooldownRemainingMs(saved, nowMs),
  };
}

/** Formats remaining cooldown ms strictly as compact `MM:SS` (no verbose text). */
export function formatCooldownMmSs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const DIRECT_SHUT_UP_RE = /\b(?:shut\s+up|shutup|stfu|pipe\s+down|hush)\b/i;
const DIRECT_QUIET_RE = /\b(?:be|stay|keep)\s+quiet\b|\bquiet\s+down\b/i;
const STOP_MASCOT_NOISE_RE =
  /\b(?:stop|no\s+more|quit|end|turn\s+off|disable|mute|silence)\s+(?:talking|speaking|growling|grr+s?|noise|doodles?|fliky|the\s+grr+s?|the\s+noise|the\s+doodles?)\b/i;
const GRR_NO_MORE_RE =
  /\bgrr+s?\s+no\s+more\b|\bno\s+more\s+grr+s?\b|\bno\s+grr+s?\b|\bmake\s+grr+s?\s+no\s+more\b/i;
const DOODLES_OFF_RE =
  /\b(?:turn|switch|set)\s+(?:doodles?|fliky|family\s+man)?\s*off\b|\bdoodles?\s+off\b|\bmute\s+(?:yourself|up)\b|\bgo\s+silent\b/i;
const LONE_WANDERER_RE = /\blone\s+wanderer\b/i;

/**
 * Detects when a student asks Fliky to shut up, be quiet, stop making grrs/doodles,
 * or switch from Family Man to Lone Wanderer.
 */
export function shouldAutoDisableDoodles(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;
  return (
    DIRECT_SHUT_UP_RE.test(text) ||
    DIRECT_QUIET_RE.test(text) ||
    STOP_MASCOT_NOISE_RE.test(text) ||
    GRR_NO_MORE_RE.test(text) ||
    DOODLES_OFF_RE.test(text) ||
    LONE_WANDERER_RE.test(text)
  );
}

const ACTION_FENCE_RE = /```action\s*([\s\S]*?)```/gi;

/** Extracts the requested boolean if an assistant reply emitted a `toggle_doodles` action block. */
export function extractToggleDoodlesAction(replyText: string): boolean | null {
  if (!replyText) return null;
  ACTION_FENCE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_FENCE_RE.exec(replyText)) !== null) {
    const parsed = parseAiActionBlock(match[1] ?? '');
    if (parsed?.action === 'toggle_doodles' && typeof parsed.value === 'boolean') {
      return parsed.value;
    }
  }
  return null;
}

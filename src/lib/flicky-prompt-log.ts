import type { AiAttachment, AiMessage } from './ai-types';

export const FLICKY_USER_ID_STORAGE_KEY = 'lp:flicky-user-id:v1';
export const FLICKY_USER_ID_COOKIE_NAME = 'lp_flicky_uid';
export const MAX_LOGGED_PROMPT_LENGTH = 2000;

const USER_ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;

/** Validates and normalizes a distinct Flicky student user ID. */
export function sanitizeFlickyUserId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!USER_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return null;
}

export interface NormalizedFlickyOutcome {
  responded: 0 | 1;
  httpStatus: number | null;
}

function defaultStatusForErrorCode(errorCode?: string | undefined): number | null {
  switch (errorCode) {
    case 'missing_key':
      return 503;
    case 'invalid_input':
      return 400;
    case 'unauthorized':
      return 401;
    case 'rate_limited':
      return 429;
    default:
      return null;
  }
}

/**
 * Normalizes a Fliky completion outcome into exact DB columns (`responded`, `http_status`).
 * Guarantees that errors, non-2xx codes, or errorCode outcomes are NEVER stored as OK / 200.
 */
export function normalizeFlickyPromptOutcome(outcome: {
  ok: boolean;
  httpStatus?: number | null | undefined;
  errorCode?: string | undefined;
}): NormalizedFlickyOutcome {
  const rawStatus =
    typeof outcome.httpStatus === 'number' && Number.isFinite(outcome.httpStatus)
      ? Math.trunc(outcome.httpStatus)
      : null;
  const validStatus = rawStatus !== null && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null;
  const hasErrorStatus = validStatus !== null && (validStatus < 200 || validStatus >= 400);
  const hasErrorCode = Boolean(outcome.errorCode);
  const isSuccess = outcome.ok === true && !hasErrorCode && !hasErrorStatus;

  if (isSuccess) {
    return {
      responded: 1,
      httpStatus: validStatus ?? 200,
    };
  }

  return {
    responded: 0,
    httpStatus: validStatus ?? defaultStatusForErrorCode(outcome.errorCode),
  };
}


function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // Ignore cookie errors in restricted contexts.
  }
}

function mintFlickyStudentId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `stu_${randomPart}`;
}

/**
 * Returns a persistent, non-PII distinct user ID for the current student browser
 * so prompts sent to Flicky can be grouped per user in Admin Analytics.
 * Prefers localStorage, falls back/syncs with a 1-year cookie, and mints a fresh
 * `stu_<id>` if absent.
 */
export function getOrCreateFlickyUserId(): string {
  if (typeof window === 'undefined') return '';

  let existing: string | null = null;
  try {
    existing = sanitizeFlickyUserId(window.localStorage.getItem(FLICKY_USER_ID_STORAGE_KEY));
  } catch {
    existing = null;
  }

  if (!existing) {
    existing = sanitizeFlickyUserId(readCookie(FLICKY_USER_ID_COOKIE_NAME));
  }

  const userId = existing ?? mintFlickyStudentId();

  try {
    window.localStorage.setItem(FLICKY_USER_ID_STORAGE_KEY, userId);
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  writeCookie(FLICKY_USER_ID_COOKIE_NAME, userId);
  return userId;
}

export const STUDENT_INBOX_ACTIVITY_KEY = 'lp:has-inbox-activity:v1';
export const STUDENT_INBOX_ACTIVITY_COOKIE = 'lp_has_inbox';

/** Marks this browser as having at least one submitted contribution, contact message, or issue report. */
export function markHasStudentInboxActivity(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STUDENT_INBOX_ACTIVITY_KEY, '1');
  } catch {
    // Ignore storage errors.
  }
  writeCookie(STUDENT_INBOX_ACTIVITY_COOKIE, '1');
}

/** True if this browser has previously submitted a contribution, contact message, or issue report. */
export function hasStudentInboxActivity(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(STUDENT_INBOX_ACTIVITY_KEY) === '1') return true;
  } catch {
    // Ignore storage errors.
  }
  return readCookie(STUDENT_INBOX_ACTIVITY_COOKIE) === '1';
}

/**
 * Deterministic non-reversible fallback user ID derived when a client submits
 * without a client-stored ID (so server logs still map repeated prompts from the
 * same caller without storing raw IPs).
 */
export function buildServerFallbackUserId(ip: string): string {
  const input = (ip || 'unknown').trim() || 'unknown';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((h1 >>> 16) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const partA = (h1 >>> 0).toString(36).padStart(7, '0');
  const partB = (h2 >>> 0).toString(36).padStart(7, '0');
  return `anon_${partA}${partB}`.slice(0, 20);
}

const KIND_LABELS: Record<AiAttachment['kind'], string> = {
  image: 'Image',
  pdf: 'PDF',
  video: 'Video',
  text: 'Text',
};

/**
 * Builds a lightweight text-only signaller describing attached files WITHOUT
 * storing any file bytes, data URLs, filenames, or extracted text.
 */
export function buildAttachmentSignal(
  attachments: readonly AiAttachment[] | undefined,
): { hasAttachment: boolean; attachmentSignal: string | null } {
  if (!attachments || attachments.length === 0) {
    return { hasAttachment: false, attachmentSignal: null };
  }

  const kinds: string[] = [];
  for (const att of attachments) {
    const label = KIND_LABELS[att.kind] ?? 'File';
    if (!kinds.includes(label)) kinds.push(label);
  }

  const count = attachments.length;
  const kindSummary = kinds.join(', ');
  const signal =
    count === 1
      ? `File attached (${kindSummary})`
      : `${count} files attached (${kindSummary})`;

  return {
    hasAttachment: true,
    attachmentSignal: signal.slice(0, 120),
  };
}

/** Normalizes and bounds a student prompt before persisting to D1. */
export function sanitizeLoggedPromptText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (normalized.length <= MAX_LOGGED_PROMPT_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_LOGGED_PROMPT_LENGTH - 1)}…`;
}

export interface ExtractedStudentPrompt {
  prompt: string;
  hasAttachment: boolean;
  attachmentSignal: string | null;
}

/** Extracts only the latest student user turn from a conversation payload for logging. */
export function extractLatestStudentPrompt(
  messages: readonly AiMessage[],
): ExtractedStudentPrompt | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || msg.role !== 'user') continue;
    const prompt = sanitizeLoggedPromptText(msg.content ?? '');
    const { hasAttachment, attachmentSignal } = buildAttachmentSignal(msg.attachments);
    if (!prompt && !hasAttachment) return null;
    return { prompt, hasAttachment, attachmentSignal };
  }
  return null;
}

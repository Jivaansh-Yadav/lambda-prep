/**
 * Formats HTTP / upstream / proxy AI errors in Flicky's voice, highlighting
 * specifically the HTTP status number (e.g. "429 429 429", "502 502 502",
 * "503 503 503") and never leaking raw HTML gateway pages into chat.
 */

const STATUS_FROM_HTML_RE = /<(?:title|h1)[^>]*>\s*(4\d{2}|5\d{2})\b/i;
const STATUS_FROM_PHRASE_RE = /\b(?:http|status|code|error|returned|got)\s*:?\s*(4\d{2}|5\d{2})\b/i;
const STATUS_FROM_REASON_RE =
  /\b(4\d{2}|5\d{2})\s+(?:bad request|unauthorized|forbidden|not found|request timeout|payload too large|too many requests|internal server error|bad gateway|service unavailable|gateway time-?out)\b/i;
const STATUS_AT_START_RE = /^\s*(4\d{2}|5\d{2})\b/;
const RAW_HTML_RE = /<\s*(?:!doctype|html|head|body|title|h1|center|hr)\b/i;

function normalizeHttpStatus(status: number): number {
  if (!Number.isFinite(status)) return 502;
  const code = Math.trunc(status);
  return code >= 400 && code <= 599 ? code : 502;
}

/**
 * Formats a known HTTP status code into Flicky's panic response featuring the
 * HTTP number explicitly (never wrapping it in HTML or nginx noise).
 */
export function formatFlickyHttpError(status: number): string {
  const code = normalizeHttpStatus(status);
  const triple = `${code} ${code} ${code}`;

  if (code === 429) {
    return `Panik Panik!! Flicky opened its mouth and said ${triple}!! Too many requests right now — wait a moment and try again!`;
  }
  if (code === 502) {
    return `Panik Panik!! Flicky opened its mouth and said ${triple}!! Bad gateway on the wire — try again in a moment!`;
  }
  if (code === 503) {
    return `Panik Panik!! Flicky opened its mouth and said ${triple}!! Service is momentarily busy — try again in a few seconds!`;
  }
  if (code === 504) {
    return `Panik Panik!! Flicky opened its mouth and said ${triple}!! Timed out waiting — try again in a moment!`;
  }
  if (code === 401 || code === 403) {
    return `Panik Panik!! Flicky opened its mouth and said ${triple}!! Access was turned away at the gate — please check the server key.`;
  }
  return `Panik Panik!! Flicky opened its mouth and said ${triple}!! Something tripped on the way back — try again in a moment!`;
}

/**
 * Extracts a 4xx/5xx HTTP status number from thrown Fetch/TanStack RPC errors
 * or raw gateway HTML responses (such as nginx 502/503 pages).
 */
export function extractHttpStatusCode(input: unknown): number | null {
  if (typeof input === 'number') {
    const code = Math.trunc(input);
    return code >= 400 && code <= 599 ? code : null;
  }

  if (input && typeof input === 'object') {
    const obj = input as {
      status?: unknown;
      statusCode?: unknown;
      response?: { status?: unknown };
      cause?: unknown;
      message?: unknown;
    };
    for (const candidate of [obj.status, obj.statusCode, obj.response?.status]) {
      if (typeof candidate === 'number' && candidate >= 400 && candidate <= 599) {
        return Math.trunc(candidate);
      }
    }
    if (obj.cause) {
      const fromCause = extractHttpStatusCode(obj.cause);
      if (fromCause !== null) return fromCause;
    }
  }

  const text =
    input instanceof Error
      ? input.message
      : typeof input === 'string'
        ? input
        : '';
  if (!text) return null;

  for (const re of [
    STATUS_FROM_HTML_RE,
    STATUS_FROM_REASON_RE,
    STATUS_FROM_PHRASE_RE,
    STATUS_AT_START_RE,
  ]) {
    const match = text.match(re);
    if (match?.[1]) {
      const parsed = Number(match[1]);
      if (parsed >= 400 && parsed <= 599) return parsed;
    }
  }

  return null;
}

/**
 * Sanitizes client-caught RPC/network errors before rendering in chat bubbles.
 * Converts raw nginx/HTML error pages (`<html><head><title>502 Bad Gateway...`)
 * and transport exceptions into a clean Flicky HTTP-number panic sentence.
 */
export function formatClientAiError(err: unknown): string {
  const status = extractHttpStatusCode(err);
  if (status !== null) {
    return formatFlickyHttpError(status);
  }

  const isAbort = err instanceof Error && err.name === 'AbortError';
  const rawMessage =
    err instanceof Error
      ? err.message.trim()
      : typeof err === 'string'
        ? err.trim()
        : '';

  if (isAbort || /\btimed?\s*out\b/i.test(rawMessage)) {
    return formatFlickyHttpError(504);
  }

  if (!rawMessage || RAW_HTML_RE.test(rawMessage)) {
    return formatFlickyHttpError(502);
  }

  if (/^(?:Panik\b)/i.test(rawMessage)) {
    return rawMessage;
  }

  if (
    /failed to fetch|networkerror|load failed|fetch failed|econnrefused|enotfound|bad gateway/i.test(
      rawMessage,
    )
  ) {
    return formatFlickyHttpError(502);
  }

  return rawMessage.length > 360 ? `${rawMessage.slice(0, 357)}...` : rawMessage;
}

/**
 * Formats Admin AI client errors WITHOUT Flicky's "Panik Panik!!" wrapper,
 * preserving exact upstream/server error messages and cleanly summarizing raw
 * gateway HTML responses (such as nginx 502/503 pages).
 */
export function formatExactAdminAiError(err: unknown): string {
  const isAbort = err instanceof Error && err.name === 'AbortError';
  const rawMessage =
    err instanceof Error
      ? err.message.trim()
      : typeof err === 'string'
        ? err.trim()
        : '';

  if (isAbort) {
    return rawMessage
      ? `Request aborted/timed out: ${rawMessage}`
      : 'Request timed out waiting for the Admin AI server.';
  }

  if (rawMessage && RAW_HTML_RE.test(rawMessage)) {
    const status = extractHttpStatusCode(err);
    const titleMatch = rawMessage.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim();
    const plainText = rawMessage
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    const prefix = status !== null ? `HTTP ${status}` : 'HTTP Error';
    return title ? `${prefix}: ${title} (${plainText})` : `${prefix}: ${plainText}`;
  }

  if (rawMessage) {
    return rawMessage.length > 800 ? `${rawMessage.slice(0, 797)}...` : rawMessage;
  }

  const status = extractHttpStatusCode(err);
  if (status !== null) {
    return `HTTP ${status} error calling Admin AI endpoint.`;
  }

  return 'Unknown error calling Admin AI endpoint.';
}

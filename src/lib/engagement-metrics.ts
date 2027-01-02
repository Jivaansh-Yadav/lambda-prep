// Shared pure helpers for site-wide engagement tracking, beacon validation,
// path normalization, and formatting. Imported by both the client tracker
// and the server beacon/analytics handlers so rules never drift apart.

export const BEACON_ENDPOINT = "/api/analytics/beacon";
export const RESOURCE_TIME_ENDPOINT = "/api/analytics/resource-time";
export const MAX_BEACON_BYTES = 16_384;
export const MAX_ACTIVE_MS_PER_FLUSH = 30 * 60 * 1000; // 30 minutes
export const MAX_SEARCH_TERMS_PER_FLUSH = 5;
export const MAX_COUNT_PER_FLUSH = 50;

export type DeviceType = "mobile" | "tablet" | "desktop";

export type EngagementBeaconPayload = {
  path: string;
  section: string;
  /** Elapsed active (visible + non-idle) reading time in milliseconds. */
  activeMs: number;
  /** Max scroll depth reached on this page view (0..100). */
  scrollPct: number;
  /** True when this flush represents a freshly navigated page view. */
  isPageView: boolean;
  /** True when this page is the first page of a new tab session. */
  isEntrySession: boolean;
  /** True when the visitor navigated to a second page in the same session. */
  isSecondPage: boolean;
  /** First page of the session (used to decrement bounce_sessions on page 2). */
  entryPath: string | null;
  /** IST day bucket ('YYYY-MM-DD') where the session entered. */
  entryDay?: string | null;
  /** UTC hour bucket ('YYYY-MM-DDTHH:00:00.000Z') where the session entered. */
  entryHour?: string | null;
  /** External referrer host captured on entry (null when direct or internal). */
  referrerHost: string | null;
  /** Resource previews opened during this page visit. */
  resourceOpens: number;
  /** Outbound clicks (e.g. Doxxmarks) during this page visit. */
  outboundClicks: number;
  /** Normalized search terms committed during this page visit. */
  searchTerms: string[];
  /** True for lightweight time-only periodic checkpoint flushes (skips dimension writes). */
  isCheckpoint?: boolean;
  /** Optional bundled per-resource reading time delta flushed alongside this page beacon. */
  resourceTime?: ResourceTimeBeaconPayload | null;
};

const MAX_PATH_LENGTH = 160;
const MAX_REFERRER_LENGTH = 120;
const MAX_TERM_LENGTH = 64;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/;

/** Normalizes any URL pathname so D1 rollups and Cloudflare RUM paths join cleanly. */
export function normalizeAnalyticsPath(raw: string): string {
  if (typeof raw !== "string") return "/";
  let cleaned = raw.trim();
  const qIdx = cleaned.indexOf("?");
  if (qIdx !== -1) cleaned = cleaned.slice(0, qIdx);
  const hIdx = cleaned.indexOf("#");
  if (hIdx !== -1) cleaned = cleaned.slice(0, hIdx);
  cleaned = cleaned.replace(/\/{2,}/g, "/");
  if (!cleaned.startsWith("/")) cleaned = `/${cleaned}`;
  if (cleaned.length > 1 && cleaned.endsWith("/")) cleaned = cleaned.slice(0, -1);
  cleaned = cleaned.toLowerCase().slice(0, MAX_PATH_LENGTH);
  return cleaned || "/";
}

/** True for paths that should never be tracked (admin console, internal APIs). */
export function isExcludedAnalyticsPath(path: string): boolean {
  const normalized = normalizeAnalyticsPath(path);
  return (
    normalized === "/admin" ||
    normalized.startsWith("/admin/") ||
    normalized === "/api" ||
    normalized.startsWith("/api/")
  );
}

/** Buckets a normalized path into a top-level portal section label key. */
export function classifyPageSection(path: string): string {
  const normalized = normalizeAnalyticsPath(path);
  if (normalized === "/") return "home";
  if (normalized === "/classes" || normalized.startsWith("/classes/")) return "classes";
  if (normalized === "/resources" || normalized.startsWith("/resources/")) return "resources";
  if (normalized === "/timetables" || normalized.startsWith("/timetables/")) return "timetables";
  if (normalized === "/contribute" || normalized.startsWith("/contribute/")) return "contribute";
  return "other";
}

export const SECTION_DISPLAY_LABEL: Record<string, string> = {
  home: "Home",
  classes: "Class hubs",
  resources: "Resource library",
  timetables: "Timetables",
  contribute: "Contribute",
  other: "Other pages",
};

/** Converts a referrer URL or hostname into a compact dimension value. */
export function normalizeReferrerHost(referrer: string | null | undefined, currentHost?: string): string {
  if (!referrer || typeof referrer !== "string") return "direct";
  const trimmed = referrer.trim();
  if (!trimmed) return "direct";

  let host = trimmed.toLowerCase();
  if (trimmed.includes("://")) {
    try {
      host = new URL(trimmed).hostname.toLowerCase();
    } catch {
      return "direct";
    }
  } else {
    const slash = host.indexOf("/");
    if (slash !== -1) host = host.slice(0, slash);
  }

  host = host.replace(/^www\./, "").replace(/[^a-z0-9.-]/g, "").slice(0, MAX_REFERRER_LENGTH);
  if (!host) return "direct";

  const cleanCurrent = currentHost?.toLowerCase().replace(/^www\./, "") ?? "";
  if (cleanCurrent && host === cleanCurrent) return "internal";
  return host;
}

/** Normalizes a search query into a safe, PII-resistant aggregate term. */
export function normalizeSearchTerm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (cleaned.length < 2) return null;
  // Drop emails and long numeric strings (phone/IDs) from aggregate search stats.
  if (cleaned.includes("@") || /\d{7,}/.test(cleaned)) return null;
  // Strip control/markup characters while preserving basic word/space/punctuation chars.
  cleaned = cleaned.replace(/[^a-z0-9\s.+&/-]/g, "").trim().slice(0, MAX_TERM_LENGTH);
  return cleaned.length >= 2 ? cleaned : null;
}

/** Classifies a User-Agent string into mobile / tablet / desktop. */
export function classifyDeviceType(userAgent: string | null | undefined): DeviceType {
  const ua = (userAgent ?? "").toLowerCase();
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) return "tablet";
  if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)) return "mobile";
  return "desktop";
}

const BOT_UA_PATTERN =
  /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|bingpreview|lighthouse|headlesschrome|puppeteer|playwright|curl\/|wget\/|python-requests|go-http-client|uptime|pingdom|ahrefs|semrush|mj12bot|yandex|duckduckbot|baiduspider|applebot|bytespider|gptbot|claudebot/i;

/** Returns true for obvious crawlers, link-previewers, and synthetic monitors. */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return BOT_UA_PATTERN.test(userAgent);
}

function clampInt(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Validates and clamps an untrusted client beacon payload before writing to D1. */
export function validateBeaconPayload(raw: unknown): EngagementBeaconPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  if (typeof d["path"] !== "string") return null;

  const path = normalizeAnalyticsPath(d["path"]);
  if (isExcludedAnalyticsPath(path)) return null;

  const activeMs = clampInt(d["activeMs"], 0, MAX_ACTIVE_MS_PER_FLUSH);
  const scrollPct = clampInt(d["scrollPct"], 0, 100);
  const isPageView = d["isPageView"] === true;
  const isEntrySession = d["isEntrySession"] === true;
  const isSecondPage = d["isSecondPage"] === true;
  const isCheckpoint = d["isCheckpoint"] === true;

  let entryPath: string | null = null;
  if (typeof d["entryPath"] === "string" && d["entryPath"].trim()) {
    const normalizedEntry = normalizeAnalyticsPath(d["entryPath"]);
    if (!isExcludedAnalyticsPath(normalizedEntry)) entryPath = normalizedEntry;
  }

  let entryDay: string | null = null;
  if (typeof d["entryDay"] === "string" && DAY_KEY_PATTERN.test(d["entryDay"].trim())) {
    entryDay = d["entryDay"].trim();
  }

  let entryHour: string | null = null;
  if (typeof d["entryHour"] === "string" && HOUR_KEY_PATTERN.test(d["entryHour"].trim())) {
    entryHour = d["entryHour"].trim();
  }

  let referrerHost: string | null = null;
  if (typeof d["referrerHost"] === "string" && d["referrerHost"].trim()) {
    const ref = normalizeReferrerHost(d["referrerHost"]);
    if (ref !== "internal") referrerHost = ref;
  }

  const resourceOpens = clampInt(d["resourceOpens"], 0, MAX_COUNT_PER_FLUSH);
  const outboundClicks = clampInt(d["outboundClicks"], 0, MAX_COUNT_PER_FLUSH);

  const searchTerms: string[] = [];
  if (Array.isArray(d["searchTerms"])) {
    const seen = new Set<string>();
    for (const entry of d["searchTerms"]) {
      const term = normalizeSearchTerm(entry);
      if (!term || seen.has(term)) continue;
      seen.add(term);
      searchTerms.push(term);
      if (searchTerms.length >= MAX_SEARCH_TERMS_PER_FLUSH) break;
    }
  }

  const resourceTime =
    d["resourceTime"] != null ? validateResourceTimePayload(d["resourceTime"]) : null;

  // Reject completely empty no-op flushes so we never waste D1 row writes.
  if (
    !isPageView &&
    !isSecondPage &&
    activeMs === 0 &&
    resourceOpens === 0 &&
    outboundClicks === 0 &&
    searchTerms.length === 0 &&
    !resourceTime
  ) {
    return null;
  }

  const result: EngagementBeaconPayload = {
    path,
    section: classifyPageSection(path),
    activeMs,
    scrollPct,
    isPageView,
    isEntrySession,
    isSecondPage,
    entryPath,
    entryDay,
    entryHour,
    referrerHost,
    resourceOpens,
    outboundClicks,
    searchTerms,
    isCheckpoint,
  };
  if (resourceTime) {
    result.resourceTime = resourceTime;
  }
  return result;
}

export type ResourceTimeBeaconPayload = {
  fileId: string;
  activeMs: number;
  /** True on the first flush for a file opening so session counts stay exact across tab switches. */
  isSessionStart: boolean;
};

/** Validates a per-resource reading-time beacon payload before writing to D1. */
export function validateResourceTimePayload(raw: unknown): ResourceTimeBeaconPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  if (typeof d["fileId"] !== "string") return null;
  const fileId = d["fileId"].trim();
  if (!fileId || fileId.length > 128) return null;
  const activeMs = clampInt(d["activeMs"], 0, MAX_ACTIVE_MS_PER_FLUSH);
  if (activeMs < 1000) return null; // ignore sub-second accidental switches
  const isSessionStart = d["isSessionStart"] === true;
  return { fileId, activeMs, isSessionStart };
}

/** Formats milliseconds into a compact human duration ("42s", "2m 18s", "1h 12m"). */
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

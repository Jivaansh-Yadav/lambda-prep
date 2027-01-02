import {
  BEACON_ENDPOINT,
  MAX_ACTIVE_MS_PER_FLUSH,
  MAX_SEARCH_TERMS_PER_FLUSH,
  RESOURCE_TIME_ENDPOINT,
  classifyPageSection,
  isExcludedAnalyticsPath,
  normalizeAnalyticsPath,
  normalizeReferrerHost,
  normalizeSearchTerm,
  type EngagementBeaconPayload,
  type ResourceTimeBeaconPayload,
} from "./engagement-metrics";
import { logDevEvent } from "./dev-console";

// ---------------------------------------------------------------------
// Client-side site-wide engagement tracker (send-on-leave batching).
//
// Zero heartbeats: accumulates active reading time (tab visible + user
// interacted within the last 45s), max scroll depth (0-100%), and key
// actions (resource opens, searches, outbound clicks) in memory, then
// flushes ONCE per route change, tab hide, or page exit via sendBeacon.
//
// Privacy: zero cookies, zero user identifiers, zero PII. An anonymous
// tab-scoped page counter in sessionStorage lets the server estimate
// sessions and bounce rate accurately without storing a session table.
// ---------------------------------------------------------------------

const IDLE_TIMEOUT_MS = 45_000;
const RESOURCE_TIME_IDLE_MS = 120_000;
// Backoff checkpoint schedule (ms): spaced out cleanly so long study sessions
// stay comfortably inside D1's daily free-tier write limit (exit/hide flushes remain instant).
const CHECKPOINT_BACKOFF_MS = [150_000, 360_000, 600_000] as const;
const RESOURCE_CHECKPOINT_BACKOFF_MS = [240_000, 540_000] as const;
const SESSION_PAGE_COUNT_KEY = "lp.eng.pages";
const SESSION_ENTRY_PATH_KEY = "lp.eng.entry";
const SESSION_ENTRY_DAY_KEY = "lp.eng.entryDay";
const SESSION_ENTRY_HOUR_KEY = "lp.eng.entryHour";
const SESSION_REFERRER_KEY = "lp.eng.ref";

const IST_DAY_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function currentIstDay(date: Date = new Date()): string {
  const parts = IST_DAY_FMT.formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  const d = parts.find((p) => p.type === "day")?.value ?? "";
  return `${y}-${m}-${d}`;
}

function currentUtcHourBucket(date: Date = new Date()): string {
  const b = new Date(date.getTime());
  b.setUTCMinutes(0, 0, 0);
  return b.toISOString();
}

type PageState = {
  path: string;
  /** Accumulated active ms already paused/counted before the current segment. */
  activeMs: number;
  /** Start timestamp of the current active segment, or null when paused. */
  segmentStartedAt: number | null;
  /** Last observed user interaction timestamp. */
  lastActivityAt: number;
  /** Peak scroll depth percentage (0..100). */
  maxScrollPct: number;
  /** Whether the initial page view has been flushed already. */
  viewFlushed: boolean;
  /** Session-level flags evaluated once when entering this path. */
  isEntrySession: boolean;
  isSecondPage: boolean;
  entryPath: string | null;
  entryDay: string | null;
  entryHour: string | null;
  referrerHost: string | null;
  /** Action counters accumulated since the last flush. */
  resourceOpens: number;
  outboundClicks: number;
  searchTerms: string[];
  /** Search terms already queued on this page visit (prevents 2s-pause + click double counts). */
  seenSearchTerms: Set<string>;
  /** Number of periodic checkpoints already sent on this page view. */
  checkpointCount: number;
};

let currentPage: PageState | null = null;
let activeResourceTimeDrainer: (() => ResourceTimeBeaconPayload | null) | null = null;
let listenersInstalled = false;
let idleTimer: number | null = null;
let checkpointTimer: number | null = null;
let scrollTickPending = false;

function readSessionStorage(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Private browsing or blocked storage — continue without session flags.
  }
}

function computeScrollPct(): number {
  const doc = document.documentElement;
  const scrollHeight = Math.max(doc.scrollHeight, document.body?.scrollHeight ?? 0);
  const viewportHeight = window.innerHeight || doc.clientHeight || 0;
  if (scrollHeight <= 0 || viewportHeight <= 0) return 0;
  const scrollable = scrollHeight - viewportHeight;
  // Short pages that fit entirely on screen count as 100% read once opened.
  if (scrollable <= 16) return 100;
  const scrolled = Math.max(0, window.scrollY || doc.scrollTop || 0);
  return Math.min(100, Math.max(0, Math.round((scrolled / scrollable) * 100)));
}

function clearCheckpointTimer(): void {
  if (checkpointTimer !== null) {
    window.clearTimeout(checkpointTimer);
    checkpointTimer = null;
  }
}

function scheduleCheckpoint(): void {
  clearCheckpointTimer();
  if (!currentPage || document.visibilityState !== "visible") return;
  const idx = Math.min(currentPage.checkpointCount, CHECKPOINT_BACKOFF_MS.length - 1);
  const delayMs = CHECKPOINT_BACKOFF_MS[idx]!;
  checkpointTimer = window.setTimeout(() => {
    checkpointTimer = null;
    if (!currentPage || document.visibilityState !== "visible") return;
    const now = Date.now();
    // Only send a checkpoint when the visitor has been active recently.
    if (now - currentPage.lastActivityAt > IDLE_TIMEOUT_MS) return;
    flushCurrentPage("checkpoint");
    if (currentPage) {
      currentPage.checkpointCount += 1;
      // Keep the clock ticking smoothly across checkpoints while active.
      if (document.visibilityState === "visible" && now - currentPage.lastActivityAt <= IDLE_TIMEOUT_MS) {
        currentPage.segmentStartedAt = now;
        scheduleIdlePause();
        scheduleCheckpoint();
      }
    }
  }, delayMs);
}

function pauseActiveClock(now: number = Date.now()): void {
  if (!currentPage || currentPage.segmentStartedAt === null) return;
  const elapsed = Math.max(0, now - currentPage.segmentStartedAt);
  currentPage.activeMs = Math.min(MAX_ACTIVE_MS_PER_FLUSH, currentPage.activeMs + elapsed);
  currentPage.segmentStartedAt = null;
}

function resumeActiveClock(now: number = Date.now()): void {
  if (!currentPage) return;
  if (document.visibilityState !== "visible") return;
  if (now - currentPage.lastActivityAt > IDLE_TIMEOUT_MS) return;
  if (currentPage.segmentStartedAt === null) {
    currentPage.segmentStartedAt = now;
  }
  scheduleIdlePause();
  if (checkpointTimer === null) {
    scheduleCheckpoint();
  }
}

function scheduleIdlePause(): void {
  if (idleTimer !== null) {
    window.clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (!currentPage || currentPage.segmentStartedAt === null) return;
  idleTimer = window.setTimeout(() => {
    idleTimer = null;
    if (!currentPage || currentPage.segmentStartedAt === null) return;
    const now = Date.now();
    if (now - currentPage.lastActivityAt >= IDLE_TIMEOUT_MS) {
      pauseActiveClock(currentPage.lastActivityAt + IDLE_TIMEOUT_MS);
      clearCheckpointTimer();
    } else {
      scheduleIdlePause();
    }
  }, IDLE_TIMEOUT_MS + 100);
}

function recordInteraction(): void {
  if (!currentPage) return;
  const now = Date.now();
  currentPage.lastActivityAt = now;
  resumeActiveClock(now);
}

function handleScroll(): void {
  recordInteraction();
  if (scrollTickPending || !currentPage) return;
  scrollTickPending = true;
  window.requestAnimationFrame(() => {
    scrollTickPending = false;
    if (!currentPage) return;
    const pct = computeScrollPct();
    if (pct > currentPage.maxScrollPct) currentPage.maxScrollPct = pct;
  });
}

function sendBeaconPayload(payload: EngagementBeaconPayload): void {
  const body = JSON.stringify(payload);
  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(BEACON_ENDPOINT, blob)) return;
    }
  } catch {
    // Fall through to fetch keepalive.
  }

  try {
    void fetch(BEACON_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {
      // Never surface analytics transport failures to visitors.
    });
  } catch {
    // Ignore unsupported environments.
  }
}

function flushCurrentPage(reason: "route" | "hide" | "unload" | "checkpoint"): void {
  if (!currentPage) return;
  const now = Date.now();
  pauseActiveClock(now);
  if (reason !== "checkpoint") {
    clearCheckpointTimer();
  }

  // Update peak scroll depth one last time right before flushing.
  const finalScroll = computeScrollPct();
  if (finalScroll > currentPage.maxScrollPct) {
    currentPage.maxScrollPct = finalScroll;
  }

  const shouldSendView = !currentPage.viewFlushed;
  const hasActions =
    currentPage.resourceOpens > 0 ||
    currentPage.outboundClicks > 0 ||
    currentPage.searchTerms.length > 0;
  const isLightweightCheckpoint = !shouldSendView && !hasActions;
  const hasDelta =
    shouldSendView ||
    currentPage.activeMs >= (reason === "checkpoint" ? 2000 : 1000) ||
    hasActions;
  const bundledResourceTime = activeResourceTimeDrainer ? activeResourceTimeDrainer() : null;

  if (!hasDelta && !bundledResourceTime) {
    if (reason === "route") currentPage = null;
    return;
  }

  const payload: EngagementBeaconPayload = {
    path: currentPage.path,
    section: classifyPageSection(currentPage.path),
    activeMs: Math.min(MAX_ACTIVE_MS_PER_FLUSH, Math.round(currentPage.activeMs)),
    scrollPct: currentPage.maxScrollPct,
    isPageView: shouldSendView,
    isEntrySession: shouldSendView && currentPage.isEntrySession,
    isSecondPage: shouldSendView && currentPage.isSecondPage,
    entryPath: currentPage.entryPath,
    entryDay: currentPage.entryDay,
    entryHour: currentPage.entryHour,
    referrerHost: shouldSendView && currentPage.isEntrySession ? currentPage.referrerHost : null,
    resourceOpens: currentPage.resourceOpens,
    outboundClicks: currentPage.outboundClicks,
    searchTerms: [...currentPage.searchTerms],
    isCheckpoint: isLightweightCheckpoint,
    ...(bundledResourceTime ? { resourceTime: bundledResourceTime } : {}),
  };

  // Reset delta counters so a subsequent checkpoint/hide/unload never double-counts.
  currentPage.viewFlushed = true;
  currentPage.isEntrySession = false;
  currentPage.isSecondPage = false;
  currentPage.activeMs = 0;
  currentPage.resourceOpens = 0;
  currentPage.outboundClicks = 0;
  currentPage.searchTerms = [];

  sendBeaconPayload(payload);
  logDevEvent("beacon", `Flushed ${reason}${isLightweightCheckpoint ? " (lite)" : ""}${bundledResourceTime ? " +resource" : ""}`, {
    level: "info",
    detail: `${payload.path} · ${Math.round(payload.activeMs / 1000)}s · ${payload.scrollPct}% scroll`,
  });

  if (reason === "route") {
    currentPage = null;
  }
}

function handleVisibilityChange(): void {
  if (document.visibilityState === "hidden") {
    flushCurrentPage("hide");
  } else {
    recordInteraction();
  }
}

function handlePageHide(): void {
  flushCurrentPage("unload");
}

function ensureGlobalListeners(): void {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  window.addEventListener("pointerdown", recordInteraction, { passive: true });
  window.addEventListener("keydown", recordInteraction, { passive: true });
  window.addEventListener("touchstart", recordInteraction, { passive: true });
  window.addEventListener("scroll", handleScroll, { passive: true });
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", handlePageHide);
}

/**
 * Transitions the tracker to a new pathname. Flushes the previous page's
 * accumulated engagement via sendBeacon, then starts measuring the new page.
 * Safe to call repeatedly on every router navigation; ignores `/admin` & `/api`.
 */
export function trackEngagementRoute(pathname: string): void {
  if (typeof window === "undefined") return;
  ensureGlobalListeners();

  const normalized = normalizeAnalyticsPath(pathname);
  if (currentPage && currentPage.path === normalized) return;

  if (currentPage) {
    flushCurrentPage("route");
  }

  if (isExcludedAnalyticsPath(normalized)) {
    currentPage = null;
    return;
  }

  const prevCount = Number.parseInt(readSessionStorage(SESSION_PAGE_COUNT_KEY) ?? "0", 10);
  const safePrev = Number.isFinite(prevCount) && prevCount >= 0 ? prevCount : 0;
  const nextCount = safePrev + 1;
  writeSessionStorage(SESSION_PAGE_COUNT_KEY, String(nextCount));

  const isEntrySession = safePrev === 0;
  const isSecondPage = safePrev === 1;

  let entryPath: string | null = null;
  let entryDay: string | null = null;
  let entryHour: string | null = null;
  let referrerHost: string | null = null;

  const now = Date.now();
  const nowDate = new Date(now);

  if (isEntrySession) {
    entryPath = normalized;
    entryDay = currentIstDay(nowDate);
    entryHour = currentUtcHourBucket(nowDate);
    writeSessionStorage(SESSION_ENTRY_PATH_KEY, normalized);
    writeSessionStorage(SESSION_ENTRY_DAY_KEY, entryDay);
    writeSessionStorage(SESSION_ENTRY_HOUR_KEY, entryHour);
    const ref = normalizeReferrerHost(document.referrer, window.location.hostname);
    referrerHost = ref === "internal" ? null : ref;
    if (referrerHost) writeSessionStorage(SESSION_REFERRER_KEY, referrerHost);
  } else {
    entryPath = readSessionStorage(SESSION_ENTRY_PATH_KEY);
    entryDay = readSessionStorage(SESSION_ENTRY_DAY_KEY);
    entryHour = readSessionStorage(SESSION_ENTRY_HOUR_KEY);
    referrerHost = readSessionStorage(SESSION_REFERRER_KEY);
  }

  currentPage = {
    path: normalized,
    activeMs: 0,
    segmentStartedAt: document.visibilityState === "visible" ? now : null,
    lastActivityAt: now,
    maxScrollPct: computeScrollPct(),
    viewFlushed: false,
    isEntrySession,
    isSecondPage,
    entryPath,
    entryDay,
    entryHour,
    referrerHost,
    resourceOpens: 0,
    outboundClicks: 0,
    searchTerms: [],
    seenSearchTerms: new Set<string>(),
    checkpointCount: 0,
  };
  scheduleIdlePause();
  scheduleCheckpoint();
}

/** Increments resource preview opens on the active page (flushed on leave). */
export function trackEngagementResourceOpen(): void {
  if (!currentPage) return;
  currentPage.resourceOpens = Math.min(50, currentPage.resourceOpens + 1);
  recordInteraction();
}

/** Increments outbound clicks (e.g. Doxxmarks) on the active page. */
export function trackEngagementOutboundClick(): void {
  if (!currentPage) return;
  currentPage.outboundClicks = Math.min(50, currentPage.outboundClicks + 1);
  recordInteraction();
}

/** Records a committed search query on the active page (deduped per page visit, capped per flush). */
export function trackEngagementSearch(rawQuery: string): void {
  if (!currentPage) return;
  const term = normalizeSearchTerm(rawQuery);
  if (!term) return;
  if (currentPage.seenSearchTerms.has(term)) return;
  if (currentPage.searchTerms.length < MAX_SEARCH_TERMS_PER_FLUSH) {
    currentPage.seenSearchTerms.add(term);
    currentPage.searchTerms.push(term);
  }
  recordInteraction();
}

function sendResourceTimeBeacon(payload: ResourceTimeBeaconPayload): void {
  const body = JSON.stringify(payload);
  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(RESOURCE_TIME_ENDPOINT, blob)) return;
    }
  } catch {
    // Fall through to fetch keepalive.
  }

  try {
    void fetch(RESOURCE_TIME_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {
      // Never surface analytics transport failures to readers.
    });
  } catch {
    // Ignore unsupported environments.
  }
}

/**
 * Tracks visible reading time for an open resource preview (works even while
 * the user scrolls inside the cross-origin Drive PDF iframe). Flushes via
 * sendBeacon on tab hide, page exit, file switch, or unmount.
 */
export function startResourceTimeSession(fileId: string): () => void {
  if (typeof window === "undefined" || !fileId.trim()) return () => {};
  const trimmedId = fileId.trim();
  let accumulatedMs = 0;
  let lastActivityAt = Date.now();
  let segmentStartedAt: number | null = document.visibilityState === "visible" ? lastActivityAt : null;
  let sessionCounted = false;
  let disposed = false;
  let checkpointStep = 0;
  let timer: number | null = null;
  let idleTimerId: number | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const clearIdleTimer = () => {
    if (idleTimerId !== null) {
      window.clearTimeout(idleTimerId);
      idleTimerId = null;
    }
  };

  const pause = (now = Date.now()) => {
    if (segmentStartedAt === null) return;
    accumulatedMs = Math.min(MAX_ACTIVE_MS_PER_FLUSH, accumulatedMs + Math.max(0, now - segmentStartedAt));
    segmentStartedAt = null;
  };

  const scheduleIdleStop = () => {
    clearIdleTimer();
    if (disposed || segmentStartedAt === null) return;
    idleTimerId = window.setTimeout(() => {
      idleTimerId = null;
      if (disposed || segmentStartedAt === null) return;
      const now = Date.now();
      if (now - lastActivityAt >= RESOURCE_TIME_IDLE_MS) {
        pause(lastActivityAt + RESOURCE_TIME_IDLE_MS);
        clearTimer();
        flush();
      } else {
        scheduleIdleStop();
      }
    }, RESOURCE_TIME_IDLE_MS + 150);
  };

  const scheduleNext = () => {
    clearTimer();
    if (disposed || document.visibilityState !== "visible") return;
    if (Date.now() - lastActivityAt > RESOURCE_TIME_IDLE_MS) return;
    const delayMs = RESOURCE_CHECKPOINT_BACKOFF_MS[Math.min(checkpointStep, RESOURCE_CHECKPOINT_BACKOFF_MS.length - 1)]!;
    timer = window.setTimeout(() => {
      timer = null;
      if (disposed || document.visibilityState !== "visible") return;
      if (Date.now() - lastActivityAt > RESOURCE_TIME_IDLE_MS) {
        pause(lastActivityAt + RESOURCE_TIME_IDLE_MS);
        flush();
        return;
      }
      flush();
      checkpointStep += 1;
      segmentStartedAt = Date.now();
      scheduleIdleStop();
      scheduleNext();
    }, delayMs);
  };

  const resume = (now = Date.now()) => {
    if (disposed || document.visibilityState !== "visible") return;
    if (now - lastActivityAt > RESOURCE_TIME_IDLE_MS) return;
    if (segmentStartedAt === null) segmentStartedAt = now;
    scheduleIdleStop();
    if (timer === null) scheduleNext();
  };

  const onActivity = () => {
    if (disposed) return;
    const now = Date.now();
    lastActivityAt = now;
    resume(now);
  };

  const drain = (): ResourceTimeBeaconPayload | null => {
    pause(Date.now());
    const activeMs = Math.min(MAX_ACTIVE_MS_PER_FLUSH, Math.round(accumulatedMs));
    if (activeMs < 1000) return null;
    const isSessionStart = !sessionCounted;
    sessionCounted = true;
    accumulatedMs = 0;
    return { fileId: trimmedId, activeMs, isSessionStart };
  };

  const flush = () => {
    const payload = drain();
    if (!payload) return;
    sendResourceTimeBeacon(payload);
  };

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      clearTimer();
      clearIdleTimer();
      // When a page session is active, flushCurrentPage() drains this reading time
      // into the single combined /api/analytics/beacon request.
      if (!currentPage) flush();
    } else {
      lastActivityAt = Date.now();
      resume(lastActivityAt);
    }
  };

  const onPageHide = () => {
    clearTimer();
    clearIdleTimer();
    if (!currentPage) flush();
  };

  activeResourceTimeDrainer = drain;

  window.addEventListener("pointerdown", onActivity, { passive: true });
  window.addEventListener("keydown", onActivity, { passive: true });
  window.addEventListener("touchstart", onActivity, { passive: true });
  window.addEventListener("scroll", onActivity, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  scheduleIdleStop();
  scheduleNext();

  return () => {
    if (disposed) return;
    disposed = true;
    if (activeResourceTimeDrainer === drain) {
      activeResourceTimeDrainer = null;
    }
    clearTimer();
    clearIdleTimer();
    window.removeEventListener("pointerdown", onActivity);
    window.removeEventListener("keydown", onActivity);
    window.removeEventListener("touchstart", onActivity);
    window.removeEventListener("scroll", onActivity);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    flush();
  };
}

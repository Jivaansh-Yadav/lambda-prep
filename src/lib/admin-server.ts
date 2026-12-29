import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { getDb, getEnvVar, hourBucketIso, isValidCacheRange, nowIso, parseJsonColumn, todayIST } from "./db";
import {
  ADMIN_DEFAULT_RANGE,
  ADMIN_RANGES,
  ADMIN_RANGE_LABEL,
  ANALYTICS_MAX_AGE_DAYS,
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_OPTION_LABEL,
  RANGE_DAY_COUNT,
  RANGE_WINDOW_MS,
  analyticsDayBounds,
  analyticsRangeLabel,
  analyticsRangeShortLabel,
  isAdminRange,
  isAnalyticsRange,
  isSubdayRange,
  rangeStart,
  resolveAnalyticsWindow,
  resolvePreviousAnalyticsWindow,
  type AdminRange,
  type AnalyticsRange,
  type AnalyticsWindow,
} from "./admin-ranges";
import {
  getDriveFileMetadataReadOnly,
  getDriveIntegrationConfig,
  isDriveFolder,
  isDriveId,
  listDriveFolderFiles,
  listDriveFolderFilesReadOnly,
  uploadDriveFile,
  renameDriveFile,
  trashDriveFile,
  createDriveFolder,
  hasOAuthCredentials,
  type DriveFileEntry,
} from "./drive-integration-server";
import {
  getGithubIntegrationConfig,
  dispatchWorkflow,
  getWorkflowRunStatus,
  listWorkflowRuns,
  getActiveWorkflowRun,
  getLatestCommits,
  getWorkflowResourceCatalogue,
  type WorkflowRunStatus,
  type WorkflowRunSummary,
  type LatestCommit,
} from "./github-integration-server";
import resourceCountsJson from "../data/resource-counts.json";
import {
  summarizeResourceCounts,
  type CatalogueWorkflowRunRow,
  type ResourceCountsSummary,
} from "./resource-catalogue";
import { getCloudflareIntegrationConfig } from "./cloudflare-integration-server";
import { classes, SITE_URL } from "./lambda-prep";
import {
  getCatalogMd5Coverage,
  getFullSyncCatalogFiles,
  resolveFileByMetadataHint,
  resolveFileLocations,
  type CatalogMd5Coverage,
} from "./resource-lookup-server";
import {
  buildDriveFileUrl,
  normalizeSyncMd5,
  sanitizePathSegment,
  sanitizeRelativeFolderPath,
  type LiveDriveEntry,
  type SyncFileEntry,
} from "./resource-sync";
import { chunkWindows, type RumWindow } from "./rum-windows";
import { buildSections, SECTION_PATH_LIKE, type SectionBreakdownItem } from "./section-breakdown";
import { BoundedStore } from "./rate-limit";
import { constantTimeEquals } from "./secure-compare";
import { clientIp } from "./client-ip";
import {
  assertAllowedAdminOrigin,
  clearAdminSessionCookie,
  hasAdminSession,
  setAdminSessionCookie,
} from "./admin-session";
import { formatRetryAfter } from "./rate-limit";

// No fallback default: an unset ADMIN_PASSCODE must disable admin access
// entirely rather than silently accepting a hardcoded, publicly-visible
// value. See GH issue #7.
//
// Read per request via getEnvVar() instead of caching at module top-level:
// Cloudflare Workers/Pages inject secrets onto the per-request `env` object
// rather than populating `process.env` during module evaluation.
function getAdminPasscode(): string | undefined {
  const value = getEnvVar("ADMIN_PASSCODE")?.trim();
  return value ? value : undefined;
}

// Signs the admin session cookie (see admin-session.ts). A dedicated var is
// preferable so rotating passcodes does not invalidate live sessions, but
// falling back to the passcode keeps existing deployments working and means
// rotating the passcode always invalidates every session.
function getAdminSessionSecret(): string | undefined {
  const value = getEnvVar("ADMIN_SESSION_SECRET")?.trim();
  return value || getAdminPasscode();
}
const CACHE_TTL_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------
// Per-IP passcode rate limiting (GH issue #8). In-memory only: resets on
// deploy/restart, which is acceptable for an admin login throttle (it
// isn't a persistent security boundary, just a brake on scripted
// guessing from a single instance). After MAX_ATTEMPTS wrong guesses
// within WINDOW_MS, the IP is locked out for an exponentially increasing
// duration (capped at MAX_LOCKOUT_MS), which keeps resetting as long as
// the attacker keeps guessing.
// ---------------------------------------------------------------------
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes to accumulate failures
const BASE_LOCKOUT_MS = 30 * 1000; // first lockout: 30s
const MAX_LOCKOUT_MS = 15 * 60 * 1000; // cap at 15 minutes

type AttemptRecord = { count: number; firstFailureAt: number; lockUntil: number; lockLevel: number };
// Bounded: one record per IP that has ever failed a passcode, evicting the
// oldest at the cap and dropping records whose lockout and failure window
// have both elapsed (`pruneAttempts`). An unbounded Map here grew by one
// row per spoofed `X-Forwarded-For` value.
const attemptsByIp = new BoundedStore<string, AttemptRecord>(10_000);
const ATTEMPT_SWEEP_MS = 60_000;
let lastAttemptSweep = 0;

function pruneAttempts(now: number): void {
  if (now - lastAttemptSweep < ATTEMPT_SWEEP_MS) return;
  lastAttemptSweep = now;
  attemptsByIp.prune(
    (record) => record.lockUntil <= now && now - record.firstFailureAt > WINDOW_MS
  );
}

function getClientIp(): string {
  return clientIp();
}

function isLockedOut(ip: string): { locked: boolean; retryAfterMs: number } {
  pruneAttempts(Date.now());
  const rec = attemptsByIp.get(ip);
  if (!rec) return { locked: false, retryAfterMs: 0 };
  const remaining = rec.lockUntil - Date.now();
  return remaining > 0 ? { locked: true, retryAfterMs: remaining } : { locked: false, retryAfterMs: 0 };
}

function recordFailure(ip: string): void {
  const now = Date.now();
  const rec = attemptsByIp.get(ip);
  if (!rec || now - rec.firstFailureAt > WINDOW_MS) {
    attemptsByIp.set(ip, { count: 1, firstFailureAt: now, lockUntil: 0, lockLevel: 0 });
    return;
  }
  rec.count += 1;
  if (rec.count >= MAX_ATTEMPTS) {
    rec.lockLevel += 1;
    const lockoutMs = Math.min(BASE_LOCKOUT_MS * 2 ** (rec.lockLevel - 1), MAX_LOCKOUT_MS);
    rec.lockUntil = now + lockoutMs;
    rec.count = 0;
    rec.firstFailureAt = now;
  }
}

function recordSuccess(ip: string): void {
  attemptsByIp.delete(ip);
}

/**
 * Single choke point for every admin passcode check (login screen and
 * every other admin server function alike), so brute-forcing can't
 * bypass the rate limiter by hitting a different endpoint than the login
 * one. Fails closed (never grants access) when ADMIN_PASSCODE isn't
 * configured, instead of falling back to a known default.
 */
function verifyPasscode(passcode: string): { ok: boolean; lockedOutMs?: number } {
  const ip = getClientIp();
  const lock = isLockedOut(ip);
  if (lock.locked) {
    return { ok: false, lockedOutMs: lock.retryAfterMs };
  }
  const adminPasscode = getAdminPasscode();
  if (!adminPasscode) {
    console.warn(
      "[admin] ADMIN_PASSCODE is not set — the admin panel will reject every passcode until it's configured."
    );
    return { ok: false };
  }
  // Constant-time: `===` short-circuits on the first differing byte, which
  // leaks how much of a guess was correct to anyone who can time the request.
  if (constantTimeEquals(passcode, adminPasscode)) {
    recordSuccess(ip);
    return { ok: true };
  }
  recordFailure(ip);
  return { ok: false };
}

export const requirePasscode = createServerOnlyFn(async () => {
  // Cookie only. The passcode is accepted in exactly one place —
  // checkAdminPasscode — and exchanged there for this cookie (GH #3).
  assertAllowedAdminOrigin();
  const secret = getAdminSessionSecret();
  if (secret && (await hasAdminSession(secret))) return;
  throw new Error("Unauthorized");
});


/** True when this browser already holds a valid admin session cookie. */
export const getAdminSession = createServerFn({ method: "GET" }).handler(async () => {
  const secret = getAdminSessionSecret();
  if (!secret) return { authenticated: false };
  return { authenticated: await hasAdminSession(secret) };
});

/** Locks the panel on this browser without waiting for the TTL to expire. */
export const lockAdminSession = createServerFn({ method: "POST" }).handler(async () => {
  assertAllowedAdminOrigin();
  clearAdminSessionCookie();
  return { ok: true };
});

// Daily bucket for the traffic chart. Both numbers come from the same
// account-scoped Web Analytics (RUM) dataset Cloudflare collects for the
// site: `pageLoads` is the raw RUM event count (every page load recorded),
// `visits` is Cloudflare's own `sum.visits` (page loads whose referrer was a
// different site — i.e. not internal navigation). RUM doesn't expose a
// separate unique-visitor count, so there's no third number here.
export type TrafficDay = {
  date: string;
  pageLoads: number;
  visits: number;
};

// Selectable lookback windows for the Deep analytics traffic chart, the
// Web Analytics (RUM) detail panel and the Resource stats tables. "24h"
// buckets Cloudflare traffic by hour (datetimeHour) since a day has too few
// points to chart meaningfully by day; the other three bucket by calendar
// day (date). The list, labels and window maths live in admin-ranges.ts so
// the client and the server cannot drift, and 24h is the default there.
export {
  ADMIN_DEFAULT_RANGE,
  ADMIN_RANGES,
  ADMIN_RANGE_LABEL,
  ANALYTICS_MAX_AGE_DAYS,
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_OPTION_LABEL,
  RANGE_DAY_COUNT,
  isAdminRange,
  isAnalyticsRange,
  analyticsRangeLabel,
  analyticsRangeShortLabel,
  rangeStart,
  RANGE_WINDOW_MS,
};
export type { AdminRange } from "./admin-ranges";
export type { AnalyticsRange, AnalyticsWindow } from "./admin-ranges";

// Row limit per traffic query. Each query now covers one ≤7-day slice (see
// rum-windows.ts), so a day-bucketed slice needs 7 rows + 1 for the boundary
// hour, and the hourly slice needs 25. Deriving it from the slice keeps
// "all time" and custom spans (which have no fixed per-range limit) correct
// without a lookup table that would have to grow with every new range.
function trafficBucketLimit(bucket: "hour" | "day", window: RumWindow): number {
  const spanMs = window.until.getTime() - window.since.getTime();
  return bucket === "hour" ? Math.ceil(spanMs / 3_600_000) + 2 : Math.ceil(spanMs / 86_400_000) + 2;
}

// Top-level sections we can distinguish by URL path alone. Subcategories
// (class/subject/chapter) live in search params on these same routes, and
// the RUM path dimension strips the query string, so only this top-level
// split is possible without a custom tracker — see admin.tsx for the
// user-facing note explaining that limitation. The definitions, the query
// allowlist and the bucket maths live in section-breakdown.ts so they stay
// testable and cannot drift apart.
export type { SectionBreakdownItem } from "./section-breakdown";

export type TrafficPreviousTotals = {
  pageLoads: number;
  visits: number;
};

export type AdminTrafficResult =
  | {
      configured: true;
      range?: AnalyticsRange;
      days: TrafficDay[];
      sections: SectionBreakdownItem[];
      /** Granularity of `days`, so the chart formats its x-axis from what was
       * actually queried — a custom span of a few days is read by hour. */
      bucket: "hour" | "day";
      /** Previous matching period totals (for period-over-period KPI delta badges). */
      previousTotals?: TrafficPreviousTotals | null;
      /** The hostname `days` and `sections` are filtered to — the only host
       * this panel reports on. */
      trackedHost: string;
      cache: { hit: boolean; fetchedAt: string };
    }
  | { configured: false; reason: string };

const CLOUDFLARE_GRAPHQL_ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";

/** Hostname whose Cloudflare page loads the admin analytics reports on —
 * the canonical production host from SITE_URL, so the panel, the sitemap,
 * the canonical link and the OG tags all agree on one domain. */
const TRACKED_HOST = new URL(SITE_URL).host;

/**
 * Resolves which request hostname the panel should report on. Callers pass
 * the host the admin page is being viewed from, because the app is served
 * from several hostnames (the Eazo production alias, a Cloudflare custom
 * domain, the canonical pages.dev) and Cloudflare's RUM rows are keyed by
 * `requestHost`. A fixed host silently reports zero the moment traffic moves
 * to another one — exactly the failure this parameter exists to prevent.
 * Anything that doesn't look like a bare hostname falls back to the
 * canonical TRACKED_HOST.
 */
function resolveTrackedHost(value: unknown): string {
  if (typeof value === "string") {
    const host = value.trim().toLowerCase();
    if (host.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/.test(host)) {
      return host;
    }
  }
  return TRACKED_HOST;
}

// Account-scoped Web Analytics (RUM) query — reads the same page-load
// dataset (keyed by account, not zoneTag) that getAdminRum below drills
// into for the top-pages/countries/devices detail. Needs the account ID
// and a RUM API token (Account -> Analytics -> Read), both read from the
// cloudflare_integration row on Neon (see getCloudflareIntegrationConfig),
// not a Zone ID/zone-scoped token — Cloudflare's legacy httpRequests*/
// zone-level analytics requires a Zone ID + Zone Analytics Read token this
// project doesn't have, whereas RUM + Account Analytics Read work from a
// single Cloudflare account.
//
// Rows are filtered by requestHost, NOT by a Web Analytics site tag. A site
// tag is bound to the hostname its Web Analytics site was created for, so a
// hardcoded tag silently reports zero the moment the app is served from a
// different host — exactly what happened when production moved to
// lambda-prep.pages.dev (traffic kept landing in the dataset, under the
// Pages project's own auto-provisioned tag, while the panel showed zeros).
// A hostname is what these numbers are actually "for", so it is the honest
// filter, and TRACKED_HOST derives it from the same SITE_URL the sitemap and
// canonical link use.
//
// The dataset is account-scoped, so the filter is what keeps unrelated
// sites out of the panel: everything is filtered to TRACKED_HOST, the
// canonical production host derived from SITE_URL. Nothing else in the
// account (other Pages projects, other people's Web Analytics sites) is
// read or displayed — the numbers here are lambda-prep.pages.dev only.
//
// `bot: 0` mirrors Cloudflare's own dashboard cards, which exclude bots —
// without it these numbers drift above the dashboard's.
//
// Two variants of the same query, differing only in which time
// dimension dailyTraffic buckets by: "date" (one point per calendar day)
// for the 7d/14d/30d ranges, or "datetimeHour" (one point per hour) for
// 24h, since a single day has too few calendar-day points to chart.
const sectionPathFilter = `[${SECTION_PATH_LIKE.map((p) => `{ requestPath_like: "${p}" }`).join(", ")}]`;

const TRAFFIC_QUERY_BY_DAY = `
  query GetTrafficData($accountTag: String!, $host: String!, $since: Time!, $until: Time!, $limit: Int!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        dailyTraffic: rumPageloadEventsAdaptiveGroups(
          limit: $limit,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [date_ASC]
        ) {
          count
          sum { visits }
          dimensions { bucket: date }
        }
        sectionBreakdown: rumPageloadEventsAdaptiveGroups(
          limit: 1000,
          filter: {
            bot: 0,
            requestHost: $host,
            datetime_geq: $since,
            datetime_lt: $until,
            OR: ${sectionPathFilter}
          }
        ) {
          count
          sum { visits }
          dimensions { requestPath }
        }
      }
    }
  }
`;

const TRAFFIC_QUERY_BY_HOUR = `
  query GetTrafficData($accountTag: String!, $host: String!, $since: Time!, $until: Time!, $limit: Int!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        dailyTraffic: rumPageloadEventsAdaptiveGroups(
          limit: $limit,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [datetimeHour_ASC]
        ) {
          count
          sum { visits }
          dimensions { bucket: datetimeHour }
        }
        sectionBreakdown: rumPageloadEventsAdaptiveGroups(
          limit: 1000,
          filter: {
            bot: 0,
            requestHost: $host,
            datetime_geq: $since,
            datetime_lt: $until,
            OR: ${sectionPathFilter}
          }
        ) {
          count
          sum { visits }
          dimensions { requestPath }
        }
      }
    }
  }
`;

const TRAFFIC_TOTAL_QUERY = `
  query GetTrafficTotal($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        totals: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until }
        ) {
          count
          sum { visits }
        }
      }
    }
  }
`;

const VISIT_FILTER = `bot: 0, requestHost: $host, refererHost_neq: $host, datetime_geq: $since, datetime_lt: $until`;

const TRAFFIC_TOTAL_VISIT_FALLBACK_QUERY = `
  query GetTrafficTotalVisitFallback($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        totals: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { ${VISIT_FILTER} }
        ) {
          count
        }
      }
    }
  }
`;

/**
 * Reads a Cloudflare GraphQL response body defensively. A stale token,
 * wrong account ID or a Cloudflare outage makes the API answer with an
 * HTML error page (or a 4xx/5xx with no body), and letting
 * `response.json()` throw would reach the admin UI as an opaque
 * "could not load analytics" instead of the actual cause.
 */
async function readGraphqlResponse<T>(
  response: Response
): Promise<{ ok: true; json: T } | { ok: false; reason: string }> {
  const text = await response.text();
  try {
    return { ok: true, json: JSON.parse(text) as T };
  } catch {
    const detail = text
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    return {
      ok: false,
      reason: `Cloudflare's API answered HTTP ${response.status} with a non-JSON body${detail ? ` (${detail})` : ""}. Usually a revoked/expired API token or the wrong account ID in cloudflare_integration.`,
    };
  }
}

type CloudflareGraphQLResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        dailyTraffic?: Array<{
          count: number;
          dimensions: { bucket: string };
          sum: { visits: number };
        }>;
        sectionBreakdown?: Array<{
          count: number;
          sum: { visits: number };
          dimensions: { requestPath: string };
        }>;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

export const checkAdminPasscode = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { passcode?: unknown };
    if (typeof d?.passcode !== "string" || !d.passcode) throw new Error("Missing passcode");
    return { passcode: d.passcode };
  })
  .handler(async ({ data }) => {
    assertAllowedAdminOrigin();
    const result = verifyPasscode(data.passcode);
    if (result.lockedOutMs) {
      return { ok: false as const, lockedOutSeconds: Math.ceil(result.lockedOutMs / 1000) };
    }
    if (!result.ok) return { ok: false as const };
    // Exchange the passcode for an HttpOnly session cookie here: this is the
    // last request that has to carry the secret (GH issue #3).
    const secret = getAdminSessionSecret();
    if (secret) await setAdminSessionCookie(secret);
    return { ok: true as const };
  });

type CachedPayload = {
  range?: AnalyticsRange;
  days: TrafficDay[];
  sections: SectionBreakdownItem[];
  /** Granularity of `days`, so the chart can format its x-axis without
   * re-deriving it from the range (which has no single answer for a custom
   * span: a 2-day span buckets by hour, a 20-day one by day). */
  bucket: "hour" | "day";
  previousTotals?: TrafficPreviousTotals | null;
  /** Stored so a cache hit can still label which host it reports on, and so
   * a row written before the panel was host-scoped is treated as a miss. */
  trackedHost: string;
};

/**
 * Reads one Cloudflare analytics cache row from Neon (see AnalyticsWindow
 * for the key: the range string for fixed windows, `custom:<from>:<to>`
 * for an explicit span). Returns null if no row exists yet for this window,
 * or if `sql` isn't configured (no DATABASE_URL) — callers should fall back
 * to a live Cloudflare fetch in either case.
 */
async function readCache(range: string): Promise<{ payload: CachedPayload; fetchedAt: Date } | null> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return null;
  const row = await db
    .prepare(`SELECT payload, fetched_at FROM cloudflare_analytics_cache WHERE range = ? LIMIT 1`)
    .bind(range)
    .first<{ payload: string | CachedPayload | null; fetched_at: string }>();
  const payload = parseJsonColumn<CachedPayload>(row?.payload);
  if (!row || !isCurrentPayload(payload)) return null;
  return { payload, fetchedAt: new Date(row.fetched_at) };
}

/**
 * Rejects a row written by an older build of this query. The section breakdown
 * gained a `pageViews` figure (and a class-hub section) when the panel stopped
 * comparing sections by visits; a payload from before that change has neither,
 * and rendering it would leave the table blank for five minutes after every
 * deploy.
 * A miss just costs one live Cloudflare read, so the check is deliberately
 * strict.
 */
function isCurrentPayload(payload: CachedPayload | null | undefined): payload is CachedPayload {
  if (!payload || !Array.isArray(payload.sections) || !Array.isArray(payload.days)) return false;
  // A row written before the chart carried its bucket granularity would be
  // formatted with the wrong axis, so it is treated as a miss.
  if (payload.bucket !== "hour" && payload.bucket !== "day") return false;
  // Refresh cache once so existing cached rows pick up previousTotals for KPI deltas.
  if (!("previousTotals" in payload)) return false;
  return payload.sections.every(
    (section) => typeof section?.pageViews === "number" && typeof section?.visits === "number"
  );
}

/**
 * Upserts the per-range Cloudflare analytics cache row on Neon with a
 * fresh timestamp. No-ops silently if `sql` isn't configured, so a
 * missing DATABASE_URL degrades to "always fetch live" rather than
 * crashing.
 */
async function writeCache(range: string, payload: CachedPayload): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(
      `INSERT INTO cloudflare_analytics_cache (range, payload, fetched_at)
       VALUES (?, ?, ?)
       ON CONFLICT (range) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`
    )
    .bind(range, JSON.stringify(payload), nowIso())
    .run();
}

/**
 * Deletes the cached row for one range. Used by the Refresh button, which
 * asks for a live Cloudflare read rather than whatever the cache happens to
 * hold — the admin's explicit "show me now" shouldn't be answered with a
 * five-minute-old snapshot. No-ops without a D1 DB binding.
 */
async function deleteCache(range: string): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(`DELETE FROM cloudflare_analytics_cache WHERE range = ?`)
    .bind(range)
    .run();
}

// ---------------------------------------------------------------------
// Visits fallback
// ---------------------------------------------------------------------
// `sum { visits }` is a derived field: Cloudflare counts a visit on the page
// load that brought someone in from outside the site, and every load after
// that is a page load with no visit of its own. That is why visits sit far
// below page loads here — and it is also why the number can come back as 0
// for a whole window while `count` stays healthy, which the panel would show
// as "nobody visited" next to hundreds of loads. The same number is
// queryable from `count` alone by asking for the loads whose referer host is
// not this site (verified to match `sum { visits }` exactly on this site's
// data), so a window that reports no visits at all is re-read that way
// before the panel settles on a zero.
// `VISIT_FILTER` is defined above `TRAFFIC_TOTAL_VISIT_FALLBACK_QUERY`.

function visitFallbackQuery(bucket: "hour" | "day"): string {
  const dimension = bucket === "hour" ? "datetimeHour" : "date";
  const order = bucket === "hour" ? "datetimeHour_ASC" : "date_ASC";
  return `
  query GetVisitFallback($accountTag: String!, $host: String!, $since: Time!, $until: Time!, $limit: Int!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        visitBuckets: rumPageloadEventsAdaptiveGroups(
          limit: $limit,
          filter: { ${VISIT_FILTER} },
          orderBy: [${order}]
        ) {
          count
          dimensions { bucket: ${dimension} }
        }
        visitSections: rumPageloadEventsAdaptiveGroups(
          limit: 1000,
          filter: {
            ${VISIT_FILTER},
            OR: ${sectionPathFilter}
          }
        ) {
          count
          dimensions { requestPath }
        }
      }
    }
  }
`;
}

type VisitFallbackResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        visitBuckets?: Array<{ count: number; dimensions: { bucket: string } }>;
        visitSections?: Array<{ count: number; dimensions: { requestPath: string } }>;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

/**
 * Re-reads one range's visits from page-load counts (see VISIT_FILTER).
 * Returns null — leaving whatever the primary query reported — when
 * Cloudflare can't answer, so a missing fallback never becomes an error.
 */
async function fetchVisitFallback(
  bucket: "hour" | "day",
  host: string,
  apiToken: string,
  accountId: string,
  windows: RumWindow[]
): Promise<{ byBucket: Map<string, number>; byPath: Map<string, number> } | null> {
  const byBucket = new Map<string, number>();
  const byPath = new Map<string, number>();

  for (const window of windows) {
    try {
      const response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: visitFallbackQuery(bucket),
          variables: {
            accountTag: accountId,
            host,
            since: window.since.toISOString(),
            until: window.until.toISOString(),
            limit: trafficBucketLimit(bucket, window),
          },
        }),
      });

      const parsed = await readGraphqlResponse<VisitFallbackResponse>(response);
      if (!parsed.ok || parsed.json.errors?.length) return null;

      const account = parsed.json.data?.viewer?.accounts?.[0];
      for (const row of account?.visitBuckets ?? []) {
        const bucket = row.dimensions.bucket;
        byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + row.count);
      }
      for (const row of account?.visitSections ?? []) {
        const path = row.dimensions.requestPath;
        byPath.set(path, (byPath.get(path) ?? 0) + row.count);
      }
    } catch {
      return null;
    }
  }

  return { byBucket, byPath };
}

type TrafficTotalGraphQLResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        totals?: Array<{ count?: number; sum?: { visits?: number } }>;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

async function fetchPreviousTrafficTotals(
  range: AnalyticsRange,
  window: AnalyticsWindow,
  host: string,
  apiToken: string,
  accountId: string
): Promise<TrafficPreviousTotals | null> {
  const prevWin = resolvePreviousAnalyticsWindow(range, window);
  if (!prevWin) return null;

  const slices = chunkWindows(prevWin.since.getTime(), prevWin.until.getTime());
  if (slices.length === 0) return null;

  let pageLoads = 0;
  let visits = 0;

  try {
    const responses = await Promise.all(
      slices.map((slice) =>
        fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: TRAFFIC_TOTAL_QUERY,
            variables: {
              accountTag: accountId,
              host,
              since: slice.since.toISOString(),
              until: slice.until.toISOString(),
            },
          }),
        }).then((r) => readGraphqlResponse<TrafficTotalGraphQLResponse>(r))
      )
    );

    for (const parsed of responses) {
      if (!parsed.ok || parsed.json.errors?.length) return null;
      const row = parsed.json.data?.viewer?.accounts?.[0]?.totals?.[0];
      pageLoads += Number(row?.count ?? 0);
      visits += Number(row?.sum?.visits ?? 0);
    }

    if (visits === 0 && pageLoads > 0) {
      const fbResponses = await Promise.all(
        slices.map((slice) =>
          fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query: TRAFFIC_TOTAL_VISIT_FALLBACK_QUERY,
              variables: {
                accountTag: accountId,
                host,
                since: slice.since.toISOString(),
                until: slice.until.toISOString(),
              },
            }),
          }).then((r) => readGraphqlResponse<TrafficTotalGraphQLResponse>(r))
        )
      );
      let fallbackVisits = 0;
      let ok = true;
      for (const parsed of fbResponses) {
        if (!parsed.ok || parsed.json.errors?.length) {
          ok = false;
          break;
        }
        fallbackVisits += Number(parsed.json.data?.viewer?.accounts?.[0]?.totals?.[0]?.count ?? 0);
      }
      if (ok && fallbackVisits > 0) visits = fallbackVisits;
    }

    return { pageLoads, visits };
  } catch {
    return null;
  }
}

/**
 * Calls Cloudflare's GraphQL Analytics API for Web Analytics (RUM)
 * traffic plus the doxxmarks/resources section breakdown, over the given
 * lookback window. Returns `configured: false` (never throws) when
 * credentials are missing or the request/response fails, so the admin UI
 * can show a clear setup state instead of a generic error.
 */
async function fetchFromCloudflare(
  window: AnalyticsWindow,
  host: string,
  range: AnalyticsRange
): Promise<AdminTrafficResult> {
  let config: Awaited<ReturnType<typeof getCloudflareIntegrationConfig>>;
  try {
    config = await getCloudflareIntegrationConfig();
  } catch (error) {
    return {
      configured: false,
      reason: `Could not read the cloudflare_integration row from Neon: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!config) {
    return {
      configured: false,
      reason:
        "Web Analytics isn't configured yet. Seed the cloudflare_integration row (Cloudflare account ID + a RUM API token with Account → Analytics → Read scope) in Neon.",
    };
  }
  const { accountId, rumApiToken: apiToken } = config;

  const windows = chunkWindows(window.since.getTime(), window.until.getTime());

  // Merged across slices — Cloudflare downsamples any single query whose
  // window exceeds ~7 days (see rum-windows.ts), so every range is fetched
  // in ≤7-day slices and the buckets are summed here.
  const loadsByBucket = new Map<string, number>();
  const visitsByBucket = new Map<string, number>();
  // Per-path we keep both numbers: `pageViews` is every page load in that
  // section (the honest "views" figure), `visits` only the loads that started
  // a session. See section-breakdown.ts for why the panel shows the former.
  const pageViewsByPath = new Map<string, number>();
  const visitsByPath = new Map<string, number>();

  for (const slice of windows) {
    let response: Response;
    try {
      response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: window.bucket === "hour" ? TRAFFIC_QUERY_BY_HOUR : TRAFFIC_QUERY_BY_DAY,
          variables: {
            accountTag: accountId,
            host,
            since: slice.since.toISOString(),
            until: slice.until.toISOString(),
            limit: trafficBucketLimit(window.bucket, slice),
          },
        }),
      });
    } catch (error) {
      return {
        configured: false,
        reason: `Could not reach Cloudflare's API: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const parsed = await readGraphqlResponse<CloudflareGraphQLResponse>(response);
    if (!parsed.ok) return { configured: false, reason: parsed.reason };
    const json = parsed.json;

    if (json.errors?.length) {
      return { configured: false, reason: json.errors[0]?.message ?? "Cloudflare API returned an error." };
    }

    const account = json.data?.viewer?.accounts?.[0];
    for (const row of account?.dailyTraffic ?? []) {
      const bucket = row.dimensions.bucket;
      loadsByBucket.set(bucket, (loadsByBucket.get(bucket) ?? 0) + row.count);
      visitsByBucket.set(bucket, (visitsByBucket.get(bucket) ?? 0) + row.sum.visits);
    }
    for (const row of account?.sectionBreakdown ?? []) {
      const path = row.dimensions.requestPath;
      pageViewsByPath.set(path, (pageViewsByPath.get(path) ?? 0) + row.count);
      visitsByPath.set(path, (visitsByPath.get(path) ?? 0) + (row.sum?.visits ?? 0));
    }
  }

  // See VISIT_FILTER: a window that reports no visits at all while page
  // loads are present is re-read from counts before the panel shows a zero.
  const totalLoads = [...loadsByBucket.values()].reduce((sum, n) => sum + n, 0);
  const totalApiVisits = [...visitsByBucket.values()].reduce((sum, n) => sum + n, 0);
  if (totalApiVisits === 0 && totalLoads > 0) {
    const fallback = await fetchVisitFallback(window.bucket, host, apiToken, accountId, windows);
    if (fallback && fallback.byBucket.size > 0) {
      visitsByBucket.clear();
      for (const [bucket, count] of fallback.byBucket) visitsByBucket.set(bucket, count);
      visitsByPath.clear();
      for (const [path, count] of fallback.byPath) visitsByPath.set(path, count);
    }
  }

  // Bucket raw path rows (one per distinct path) into the known top-level
  // sections by prefix match, since the dataset can't group by prefix itself —
  // only by exact dimension value. `visits` rides along for the tooltip; the
  // bar length and any comparison use page views.
  const sections: SectionBreakdownItem[] = buildSections(
    [...new Set([...pageViewsByPath.keys(), ...visitsByPath.keys()])].map((path) => ({
      path,
      pageViews: pageViewsByPath.get(path) ?? 0,
      visits: visitsByPath.get(path) ?? 0,
    }))
  );

  const days: TrafficDay[] = [...loadsByBucket.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucket, pageLoads]) => ({
      date: bucket,
      pageLoads,
      visits: visitsByBucket.get(bucket) ?? 0,
    }));

  // A host Cloudflare doesn't instrument (or one whose Web Analytics site was
  // removed) has no rows at all. Rather than show an empty panel, report the
  // canonical host's numbers instead.
  if (days.length === 0 && host !== TRACKED_HOST) {
    return fetchFromCloudflare(window, TRACKED_HOST, range);
  }

  const previousTotals = await fetchPreviousTrafficTotals(range, window, host, apiToken, accountId);

  return {
    configured: true,
    range,
    days,
    sections,
    bucket: window.bucket,
    previousTotals,
    trackedHost: host,
    cache: { hit: false, fetchedAt: new Date().toISOString() },
  };
}

/**
 * Returns Web Analytics (RUM) traffic + section breakdown for the
 * requested lookback window (24h/7d/14d/30d, all time, or an explicit
 * from/to pair; default 24h), backed by a 5-minute Neon cache keyed per
 * window (see AnalyticsWindow): a fresh cache row for that window is
 * served directly from the database; a stale or missing row triggers a
 * live Cloudflare fetch, whose result is written back to the cache before
 * returning. Requires the cloudflare_integration row (account ID,
 * RUM API token with Account -> Analytics -> Read scope, and site tag)
 * to be seeded on Neon.
 */
export const getAdminTraffic = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; force?: unknown; host?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    if (d.from !== undefined && typeof d.from !== "string") throw new Error("Invalid start date");
    if (d.to !== undefined && typeof d.to !== "string") throw new Error("Invalid end date");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    // Resolved here, in the validator, so a backwards or too-old custom span
    // is rejected with a readable message before any Cloudflare call.
    return {
      range,
      window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined),
      // Refresh sets this: drop the cached row and read Cloudflare live.
      force: d.force === true,
      // The host the admin is viewing the panel from (see resolveTrackedHost).
      host: typeof d.host === "string" ? d.host : undefined,
    };
  })
  .handler(async ({ data }): Promise<AdminTrafficResult> => {
    await requirePasscode();
    const range = data.window.cacheKey;
    const host = resolveTrackedHost(data.host);

    if (data.force) {
      try {
        await deleteCache(range);
      } catch (error) {
        // A failed delete just means this request may be answered from the
        // cache below — never a reason to fail the refresh.
        console.error("[admin] cache delete failed:", error);
      }
    }

    if (!data.force) {
      try {
        const cached = await readCache(range);
        if (
          cached &&
          (cached.payload.trackedHost === host || cached.payload.trackedHost === TRACKED_HOST) &&
          Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS
        ) {
          return {
            configured: true,
            range: cached.payload.range ?? data.range,
            days: cached.payload.days,
            sections: cached.payload.sections,
            bucket: cached.payload.bucket,
            previousTotals: cached.payload.previousTotals ?? null,
            trackedHost: cached.payload.trackedHost,
            cache: { hit: true, fetchedAt: cached.fetchedAt.toISOString() },
          };
        }
      } catch (error) {
        // Cache read failures (e.g. Neon unreachable) shouldn't block the
        // dashboard — fall through to a live Cloudflare fetch instead.
        console.error("[admin] cache read failed, fetching live:", error);
      }
    }

    const result = await fetchFromCloudflare(data.window, host, data.range);

    if (result.configured) {
      try {
        await writeCache(range, {
          range: data.range,
          days: result.days,
          sections: result.sections,
          bucket: result.bucket,
          previousTotals: result.previousTotals ?? null,
          trackedHost: result.trackedHost,
        });
      } catch (error) {
        // A failed cache write shouldn't fail the request — the UI still
        // gets fresh data this time, it just won't be cached for next time.
        console.error("[admin] cache write failed:", error);
      }
    }

    return result;
  });

// ---------------------------------------------------------------------
// Deep analytics detail: top pages, countries, devices, browsers and
// referrers for the same Web Analytics (RUM) dataset fetchFromCloudflare
// above uses for the chart/KPIs — this just adds the breakdown panels,
// sharing the same cloudflare_integration credentials from Neon.
// ---------------------------------------------------------------------

export type RumBreakdownItem = { label: string; visits: number };

export type AdminRumResult =
  | {
      configured: true;
      totalVisits: number;
      topPaths: RumBreakdownItem[];
      topCountries: RumBreakdownItem[];
      topDeviceTypes: RumBreakdownItem[];
      topBrowsers: RumBreakdownItem[];
      topReferrers: RumBreakdownItem[];
      /** Which hostname these numbers describe (see resolveTrackedHost). */
      trackedHost: string;
      cache: { hit: boolean; fetchedAt: string };
    }
  | { configured: false; reason: string };

const RUM_QUERY = `
  query GetRumData($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        total: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until }
        ) {
          count
          sum { visits }
        }
        topPaths: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: requestPath }
        }
        topCountries: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: countryName }
        }
        topDeviceTypes: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: deviceType }
        }
        topBrowsers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: userAgentBrowser }
        }
        topReferrers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: refererHost }
        }
      }
    }
  }
`;

type RumGroup = { sum: { visits: number }; dimensions: { metric: string } };

type RumGraphQLResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        total?: Array<{ count?: number; sum?: { visits: number } }>;
        topPaths?: RumGroup[];
        topCountries?: RumGroup[];
        topDeviceTypes?: RumGroup[];
        topBrowsers?: RumGroup[];
        topReferrers?: RumGroup[];
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

// Same idea as VISIT_FILTER above, one level up: when Cloudflare reports no
// visits at all for a window that recorded page loads, ask for the loads
// whose referer host is not this site instead and rank by those counts.
const RUM_VISIT_FALLBACK_QUERY = `
  query GetRumVisitFallback($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        total: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { ${VISIT_FILTER} }
        ) {
          count
        }
        topPaths: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: requestPath }
        }
        topCountries: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: countryName }
        }
        topDeviceTypes: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: deviceType }
        }
        topBrowsers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: userAgentBrowser }
        }
        topReferrers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: refererHost }
        }
      }
    }
  }
`;

type RumVisitFallbackGroup = { count: number; dimensions: { metric: string } };

type RumVisitFallbackResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        total?: Array<{ count: number }>;
        topPaths?: RumVisitFallbackGroup[];
        topCountries?: RumVisitFallbackGroup[];
        topDeviceTypes?: RumVisitFallbackGroup[];
        topBrowsers?: RumVisitFallbackGroup[];
        topReferrers?: RumVisitFallbackGroup[];
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

/** Re-reads the RUM panel's visits from page-load counts (see VISIT_FILTER).
 * Returns null when Cloudflare can't answer, leaving the primary numbers. */
async function fetchRumVisitFallback(
  host: string,
  apiToken: string,
  accountId: string,
  windows: RumWindow[]
): Promise<{
  totalVisits: number;
  topPaths: Map<string, number>;
  topCountries: Map<string, number>;
  topDeviceTypes: Map<string, number>;
  topBrowsers: Map<string, number>;
  topReferrers: Map<string, number>;
} | null> {
  const result = {
    totalVisits: 0,
    topPaths: new Map<string, number>(),
    topCountries: new Map<string, number>(),
    topDeviceTypes: new Map<string, number>(),
    topBrowsers: new Map<string, number>(),
    topReferrers: new Map<string, number>(),
  };

  const merge = (target: Map<string, number>, rows?: RumVisitFallbackGroup[]) => {
    for (const row of rows ?? []) {
      const label = row.dimensions.metric;
      target.set(label, (target.get(label) ?? 0) + row.count);
    }
  };

  for (const window of windows) {
    try {
      const response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: RUM_VISIT_FALLBACK_QUERY,
          variables: {
            accountTag: accountId,
            host,
            since: window.since.toISOString(),
            until: window.until.toISOString(),
          },
        }),
      });

      const parsed = await readGraphqlResponse<RumVisitFallbackResponse>(response);
      if (!parsed.ok || parsed.json.errors?.length) return null;

      const account = parsed.json.data?.viewer?.accounts?.[0];
      if (!account) return null;

      result.totalVisits += account.total?.[0]?.count ?? 0;
      merge(result.topPaths, account.topPaths);
      merge(result.topCountries, account.topCountries);
      merge(result.topDeviceTypes, account.topDeviceTypes);
      merge(result.topBrowsers, account.topBrowsers);
      merge(result.topReferrers, account.topReferrers);
    } catch {
      return null;
    }
  }

  return result;
}

type CachedRumPayload = Omit<Extract<AdminRumResult, { configured: true }>, "cache" | "configured">;

/** Reads the per-range RUM analytics cache row from Neon, mirroring
 * readCache() above for the traffic cache. */
async function readRumCache(range: string): Promise<{ payload: CachedRumPayload; fetchedAt: Date } | null> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return null;
  const row = await db
    .prepare(`SELECT payload, fetched_at FROM cloudflare_rum_cache WHERE range = ? LIMIT 1`)
    .bind(range)
    .first<{ payload: string | CachedRumPayload | null; fetched_at: string }>();
  const payload = parseJsonColumn<CachedRumPayload>(row?.payload);
  if (!row || !payload) return null;
  return { payload, fetchedAt: new Date(row.fetched_at) };
}

/** Upserts the per-range RUM analytics cache row on D1, mirroring
 * writeCache() above. No-ops silently without a D1 DB binding. */
async function writeRumCache(range: string, payload: CachedRumPayload): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(
      `INSERT INTO cloudflare_rum_cache (range, payload, fetched_at)
       VALUES (?, ?, ?)
       ON CONFLICT (range) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`
    )
    .bind(range, JSON.stringify(payload), nowIso())
    .run();
}

/** Deletes the cached RUM detail row for one range — the Refresh button
 * path, mirroring deleteCache() above. */
async function deleteRumCache(range: string): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(`DELETE FROM cloudflare_rum_cache WHERE range = ?`)
    .bind(range)
    .run();
}

/** Folds one slice's rows into a running label → visits map. */
function mergeBreakdown(target: Map<string, number>, groups: RumGroup[] | undefined): void {
  for (const group of groups ?? []) {
    const label = group.dimensions.metric || "(unknown)";
    target.set(label, (target.get(label) ?? 0) + group.sum.visits);
  }
}

function sortedBreakdown(merged: Map<string, number>): RumBreakdownItem[] {
  return [...merged.entries()]
    .map(([label, visits]) => ({ label, visits }))
    // Cloudflare returns every known dimension value, including ones with no
    // visits of their own in this window (a path people only reached by
    // internal navigation has page loads but 0 visits). Listing those rows
    // reads as "nobody goes here" instead of "no data".
    .filter((item) => item.visits > 0)
    .sort((a, b) => b.visits - a.visits);
}

/**
 * Calls Cloudflare's GraphQL Analytics API for Web Analytics (RUM)
 * detail — top pages, countries, device types, browsers and referrers —
 * over the given window, scoped to TRACKED_HOST (no site tag, for
 * the reasons documented above TRAFFIC_QUERY_BY_DAY).
 * Returns `configured: false` (never throws) when credentials are
 * missing or the request/response fails.
 */
async function fetchRumFromCloudflare(window: AnalyticsWindow, host: string): Promise<AdminRumResult> {
  let config: Awaited<ReturnType<typeof getCloudflareIntegrationConfig>>;
  try {
    config = await getCloudflareIntegrationConfig();
  } catch (error) {
    return {
      configured: false,
      reason: `Could not read the cloudflare_integration row from Neon: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!config) {
    return {
      configured: false,
      reason:
        "Web Analytics (RUM) isn't configured yet. Seed the cloudflare_integration row (Cloudflare account ID + a RUM API token with Account → Analytics → Read scope) in Neon.",
    };
  }
  const { accountId, rumApiToken: apiToken } = config;

  const windows = chunkWindows(window.since.getTime(), window.until.getTime());

  // Same ≤7-day slicing as the traffic query (see rum-windows.ts): a single
  // 14d/30d query is downsampled by Cloudflare, which is why the detail
  // panels used to disagree with the chart above them.
  let totalVisits = 0;
  let totalLoads = 0;
  const breakdowns = {
    topPaths: new Map<string, number>(),
    topCountries: new Map<string, number>(),
    topDeviceTypes: new Map<string, number>(),
    topBrowsers: new Map<string, number>(),
    topReferrers: new Map<string, number>(),
  };

  for (const slice of windows) {
    let response: Response;
    try {
      response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: RUM_QUERY,
          variables: {
            accountTag: accountId,
            host,
            since: slice.since.toISOString(),
            until: slice.until.toISOString(),
          },
        }),
      });
    } catch (error) {
      return {
        configured: false,
        reason: `Could not reach Cloudflare's API: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const parsed = await readGraphqlResponse<RumGraphQLResponse>(response);
    if (!parsed.ok) return { configured: false, reason: parsed.reason };
    const json = parsed.json;

    if (json.errors?.length) {
      return { configured: false, reason: json.errors[0]?.message ?? "Cloudflare API returned an error." };
    }

    const account = json.data?.viewer?.accounts?.[0];
    if (!account) {
      return {
        configured: false,
        reason: "Cloudflare API returned no account data — check the account ID and the token's permissions in the cloudflare_integration row.",
      };
    }

    totalLoads += account.total?.[0]?.count ?? 0;
    totalVisits += account.total?.[0]?.sum?.visits ?? 0;
    mergeBreakdown(breakdowns.topPaths, account.topPaths);
    mergeBreakdown(breakdowns.topCountries, account.topCountries);
    mergeBreakdown(breakdowns.topDeviceTypes, account.topDeviceTypes);
    mergeBreakdown(breakdowns.topBrowsers, account.topBrowsers);
    mergeBreakdown(breakdowns.topReferrers, account.topReferrers);
  }

  // See VISIT_FILTER: a window with page loads but no visits at all is
  // re-read from referer-based counts before the panel reports a zero.
  if (totalVisits === 0 && totalLoads > 0) {
    const fallback = await fetchRumVisitFallback(host, apiToken, accountId, windows);
    if (fallback && fallback.totalVisits > 0) {
      totalVisits = fallback.totalVisits;
      for (const key of Object.keys(breakdowns) as Array<keyof typeof breakdowns>) {
        breakdowns[key].clear();
        for (const [label, visits] of fallback[key]) breakdowns[key].set(label, visits);
      }
    }
  }

  if (totalVisits === 0 && host !== TRACKED_HOST) {
    return fetchRumFromCloudflare(window, TRACKED_HOST);
  }

  return {
    configured: true,
    totalVisits,
    topPaths: sortedBreakdown(breakdowns.topPaths),
    topCountries: sortedBreakdown(breakdowns.topCountries),
    topDeviceTypes: sortedBreakdown(breakdowns.topDeviceTypes),
    topBrowsers: sortedBreakdown(breakdowns.topBrowsers),
    topReferrers: sortedBreakdown(breakdowns.topReferrers),
    trackedHost: host,
    cache: { hit: false, fetchedAt: new Date().toISOString() },
  };
}

/**
 * Returns Web Analytics (RUM) detail for the requested window (24h/7d/14d/
 * 30d, all time, or an explicit from/to pair; default 24h), backed by a
 * 5-minute Neon cache keyed per window (same TTL/pattern as getAdminTraffic
 * above). Requires the
 * cloudflare_integration row (account ID, RUM API token with Account ->
 * Analytics -> Read scope, and site tag) to be seeded on Neon.
 */
export const getAdminRum = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; force?: unknown; host?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    if (d.from !== undefined && typeof d.from !== "string") throw new Error("Invalid start date");
    if (d.to !== undefined && typeof d.to !== "string") throw new Error("Invalid end date");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return {
      window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined),
      force: d.force === true,
      host: typeof d.host === "string" ? d.host : undefined,
    };
  })
  .handler(async ({ data }): Promise<AdminRumResult> => {
    await requirePasscode();
    const range = data.window.cacheKey;
    const host = resolveTrackedHost(data.host);

    if (data.force) {
      try {
        await deleteRumCache(range);
      } catch (error) {
        console.error("[admin] RUM cache delete failed:", error);
      }
    }

    if (!data.force) {
      try {
        const cached = await readRumCache(range);
        if (
          cached &&
          (cached.payload.trackedHost === host || cached.payload.trackedHost === TRACKED_HOST) &&
          Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS
        ) {
          return { configured: true, ...cached.payload, cache: { hit: true, fetchedAt: cached.fetchedAt.toISOString() } };
        }
      } catch (error) {
        console.error("[admin] RUM cache read failed, fetching live:", error);
      }
    }

    const result = await fetchRumFromCloudflare(data.window, host);

    if (result.configured) {
      try {
        const { cache, configured, ...payload } = result;
        void cache;
        void configured;
        await writeRumCache(range, payload);
      } catch (error) {
        console.error("[admin] RUM cache write failed:", error);
      }
    }

    return result;
  });

// ---------------------------------------------------------------------
// Campaign sources: the app's own attribution table (campaign_visits,
// written by campaign-server.ts from the utm tags on the landing URL).
//
// This exists because the two other sources can't answer the question:
// Reddit/Discord/Gmail strip the referrer, and Cloudflare's RUM dataset drops
// query strings, so a `?utm_source=reddit` link is unidentifiable there. Rows
// are one per session per distinct campaign link, so COUNT(*) is "sessions that
// arrived from this link".
// ---------------------------------------------------------------------

export type AdminCampaignRow = {
  source: string;
  medium: string | null;
  campaign: string | null;
  /** Sessions whose landing URL carried these values. */
  sessions: number;
  lastSeenAt: string;
};

export type AdminCampaignResult =
  | {
      configured: true;
      rows: AdminCampaignRow[];
      /** Sessions in the selected range. */
      total: number;
      /** Sessions ever recorded, so a quiet range is distinguishable from a
       * feature nobody has used yet. */
      allTimeTotal: number;
    }
  | { configured: false; reason: string };

/** Campaign arrivals for the requested lookback window, newest numbers first.
 * Reads Neon directly — no Cloudflare call, no cache, it's a single grouped
 * count over a small table. */
export const getAdminCampaignSources = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return { window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined) };
  })
  .handler(async ({ data }): Promise<AdminCampaignResult> => {
    await requirePasscode();
    const db = getDb();
    if (!db) {
      return {
        configured: false,
        reason: "D1 DB binding isn't configured on this deployment, so campaign arrivals can't be read.",
      };
    }

    const { since, until } = data.window;

    try {
      const result = await db
        .prepare(
          `SELECT source, medium, campaign, COUNT(*) AS sessions, MAX(created_at) AS last_seen_at
             FROM campaign_visits
            WHERE created_at >= ? AND created_at < ?
            GROUP BY source, medium, campaign
            ORDER BY sessions DESC, last_seen_at DESC
            LIMIT 50`,
        )
        .bind(since.toISOString(), until.toISOString())
        .all<{
          source: string;
          medium: string | null;
          campaign: string | null;
          sessions: number;
          last_seen_at: string;
        }>();
      const allTime = await db
        .prepare(`SELECT COUNT(*) AS all_time FROM campaign_visits`)
        .first<{ all_time?: number }>();

      const mapped: AdminCampaignRow[] = result.results.map((row) => ({
        source: String(row.source),
        medium: row.medium === null || row.medium === undefined ? null : String(row.medium),
        campaign: row.campaign === null || row.campaign === undefined ? null : String(row.campaign),
        sessions: Number(row.sessions) || 0,
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
      }));

      return {
        configured: true,
        rows: mapped,
        total: mapped.reduce((sum, row) => sum + row.sessions, 0),
        allTimeTotal: Number(allTime?.all_time) || 0,
      };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not read campaign_visits from D1: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

// ---------------------------------------------------------------------
// Outbound clicks: sessions this site sent to an external destination, read
// from outbound_clicks (written by outbound-server.ts from a click handler in
// the browser). Cloudflare's RUM dataset cannot answer this — the click is on
// our page and the navigation happens on someone else's site — so the count
// comes from our own table, one row per session per entry point.
// ---------------------------------------------------------------------

export type AdminOutboundRow = {
  entry: string;
  board: string | null;
  classSlug: string | null;
  subject: string | null;
  /** Sessions that clicked this entry point (at most one row per session). */
  clicks: number;
  lastSeenAt: string;
};

export type AdminOutboundResult =
  | {
      configured: true;
      rows: AdminOutboundRow[];
      /** Sessions sent to the destination in the selected range. */
      total: number;
      /** Sessions ever recorded, so a quiet range is distinguishable from a
       * feature nobody has used yet. */
      allTimeTotal: number;
    }
  | { configured: false; reason: string };

/** Doxxmarks exits for the requested lookback window, busiest first. */
export const getAdminDoxxmarksExits = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return { window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined) };
  })
  .handler(async ({ data }): Promise<AdminOutboundResult> => {
    await requirePasscode();
    const db = getDb();
    if (!db) {
      return {
        configured: false,
        reason: "D1 DB binding isn't configured on this deployment, so Doxxmarks exits can't be read.",
      };
    }

    const { since, until } = data.window;

    try {
      const result = await db
        .prepare(
          `SELECT entry, board, class_slug, subject, COUNT(*) AS clicks, MAX(created_at) AS last_seen_at
             FROM outbound_clicks
            WHERE destination = 'doxxmarks' AND created_at >= ? AND created_at < ?
            GROUP BY entry, board, class_slug, subject
            ORDER BY clicks DESC, last_seen_at DESC`,
        )
        .bind(since.toISOString(), until.toISOString())
        .all<{
          entry: string;
          board: string | null;
          class_slug: string | null;
          subject: string | null;
          clicks: number;
          last_seen_at: string;
        }>();

      const totals = await db
        .prepare(`SELECT COUNT(*) AS all_time FROM outbound_clicks WHERE destination = 'doxxmarks'`)
        .first<{ all_time?: number }>();

      const mapped: AdminOutboundRow[] = result.results.map((row) => ({
        entry: row.entry,
        board: row.board,
        classSlug: row.class_slug,
        subject: row.subject,
        clicks: Number(row.clicks) || 0,
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
      }));

      return {
        configured: true,
        rows: mapped,
        total: mapped.reduce((sum, row) => sum + row.clicks, 0),
        allTimeTotal: Number(totals?.all_time) || 0,
      };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not read outbound_clicks from D1: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

// ---------------------------------------------------------------------
// Manage Resources panel: real-time Drive folder listing + upload, backed
// by the service-account credentials + target folder ID stored in Neon
// (table: drive_integration) — never the static committed JSON datasets.
// ---------------------------------------------------------------------

export type ManageResourcesResult =
  | { configured: true; files: DriveFileEntry[]; rootFolderUrl: string }
  | { configured: false; reason: string };

export const getManageResources = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { folderId?: unknown };
    if (d.folderId !== undefined && typeof d.folderId !== "string") throw new Error("Invalid folderId");
    // Drive IDs are letters/digits/'-'/'_' only. Rejecting anything else
    // here keeps a crafted value from ever reaching the Drive query
    // builder, where it would be interpolated into a `q` expression.
    if (typeof d.folderId === "string" && !isDriveId(d.folderId)) {
      throw new Error("Invalid folderId: expected a Drive folder ID");
    }
    return { folderId: d.folderId as string | undefined };
  })
  .handler(async ({ data }): Promise<ManageResourcesResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return {
        configured: false,
        reason:
          "Drive integration isn't configured yet. The admin needs to seed the drive_integration row (service account JSON + folder ID) in Neon.",
      };
    }

    try {
      const files = await listDriveFolderFiles(config, data.folderId);
      return {
        configured: true,
        files,
        rootFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(config.folderId)}`,
      };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not list the Drive folder: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

export type UploadResourceResult =
  | { ok: true; file: DriveFileEntry }
  | { ok: false; reason: string };

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50MB — generous for PDFs/docs/slides, keeps the request body sane

export const uploadResource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected FormData");
    const file = data.get("file");
    const folderId = data.get("folderId");
    if (!(file instanceof File)) throw new Error("Missing file");
    if (folderId !== null && typeof folderId !== "string") throw new Error("Invalid folderId");
    if (typeof folderId === "string" && folderId && !isDriveId(folderId)) {
      throw new Error("Invalid folderId: expected a Drive folder ID");
    }
    return { file, folderId: (folderId as string | null) || undefined };
  })
  .handler(async ({ data }): Promise<UploadResourceResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    if (data.file.size > MAX_UPLOAD_BYTES) {
      return { ok: false, reason: `File is too large (max ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB).` };
    }

    try {
      const arrayBuffer = await data.file.arrayBuffer();
      const file = await uploadDriveFile(
        config,
        { name: data.file.name, mimeType: data.file.type || "application/octet-stream", data: arrayBuffer },
        data.folderId
      );
      return { ok: true, file };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export type RenameResourceResult = { ok: true; file: DriveFileEntry } | { ok: false; reason: string };

export const renameResource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown; newName?: unknown };
    if (typeof d?.fileId !== "string" || !isDriveId(d.fileId)) throw new Error("Invalid fileId");
    if (typeof d?.newName !== "string" || !d.newName.trim()) throw new Error("Missing newName");
    return { fileId: d.fileId, newName: d.newName.trim() };
  })
  .handler(async ({ data }): Promise<RenameResourceResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    try {
      const file = await renameDriveFile(config, data.fileId, data.newName);
      return { ok: true, file };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export type DeleteResourceResult = { ok: true } | { ok: false; reason: string };

export const deleteResource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown };
    if (typeof d?.fileId !== "string" || !isDriveId(d.fileId)) throw new Error("Invalid fileId");
    return { fileId: d.fileId };
  })
  .handler(async ({ data }): Promise<DeleteResourceResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    try {
      await trashDriveFile(config, data.fileId);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

export type CreateFolderResult = { ok: true; folder: DriveFileEntry } | { ok: false; reason: string };

export const createResourceFolder = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { name?: unknown; parentId?: unknown };
    if (typeof d?.name !== "string" || !d.name.trim()) throw new Error("Missing folder name");
    if (d.parentId !== undefined && (typeof d.parentId !== "string" || !isDriveId(d.parentId))) {
      throw new Error("Invalid parentId: expected a Drive folder ID");
    }
    return { name: d.name.trim(), parentId: d.parentId as string | undefined };
  })
  .handler(async ({ data }): Promise<CreateFolderResult> => {
    await requirePasscode();

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Drive integration isn't configured yet." };
    }

    try {
      const folder = await createDriveFolder(config, data.name, data.parentId);
      return { ok: true, folder };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

/** Whether a real Google account (not just the Neon service account) is
 * configured for Drive writes — surfaced to the admin UI so it can show
 * an accurate explanation if uploads/rename/delete fail for lack of one. */
export const getDriveWriteCapability = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { passcode?: unknown };
    return {};
  })
  .handler(async ({ data }): Promise<{ hasOAuth: boolean }> => {
    await requirePasscode();
    const config = await getDriveIntegrationConfig();
    return { hasOAuth: hasOAuthCredentials(config) };
  });

// ---------------------------------------------------------------------
// "Update resource datasets" button: dispatches the update-resources.yml
// GitHub Actions workflow (re-crawls Drive, regenerates the committed
// JSON datasets, commits them back) and reports its live progress, using
// the GitHub PAT + repo stored in Neon (table: github_integration).
// ---------------------------------------------------------------------

export type TriggerDatasetUpdateResult =
  | { ok: true; runId: number; htmlUrl: string }
  | {
      ok: false;
      reason: string;
      /** Set when the refusal was "a run is already in flight", so the UI
       * can attach to that run instead of just showing an error. */
      activeRunId?: number;
      activeRunNumber?: number;
    };

export const triggerDatasetUpdate = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { passcode?: unknown };
    return {};
  })
  .handler(async ({ data }): Promise<TriggerDatasetUpdateResult> => {
    await requirePasscode();

    const config = await getGithubIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "GitHub integration isn't configured yet (missing github_integration row in Neon)." };
    }

    try {
      // Two overlapping crawls would fight over the same generated files
      // (and the second commit would be rejected after a wasted run), so
      // refuse rather than queue — and hand back the active run so the
      // panel can track the one that's already going.
      const active = await getActiveWorkflowRun(config);
      if (active) {
        return {
          ok: false,
          reason:
            active.status === "queued"
              ? `Run #${active.runNumber} is already queued — waiting for a runner.`
              : `Run #${active.runNumber} is already in progress.`,
          activeRunId: active.runId,
          activeRunNumber: active.runNumber,
        };
      }

      const { runId, htmlUrl } = await dispatchWorkflow(config);
      return { ok: true, runId, htmlUrl };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

// ---------------------------------------------------------------------
// Ratings & Comments tables: read-only admin views over resource_ratings
// and resource_comments (see ratings-server.ts / comments-server.ts for
// the viewer-facing write side). Each row surfaces the Drive file id plus
// a direct Drive link so an admin can jump straight to the file being
// rated/discussed without cross-referencing the resource datasets.
// ---------------------------------------------------------------------

export type AdminRatingRow = {
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  driveUrl: string;
  average: number;
  count: number;
  lastRatedAt: string;
};

export type AdminCommentRow = {
  id: number;
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  driveUrl: string;
  body: string;
  createdAt: string;
};

export type AdminViewRow = {
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  driveUrl: string;
  /** Views inside the selected window, from the daily or hourly buckets. */
  viewCount: number;
  /** Every view ever recorded for the file — the counter it is compared to. */
  allTimeViewCount: number;
  /** Day bucket (YYYY-MM-DD, IST) of the last view inside the window. The
   * daily table has no timestamps, so this is only a date. */
  lastViewedOn: string;
  /** Exact moment (timestamptz, UTC) of the last view ever recorded for the
   * file, straight from the all-time counter — this is the one with a clock. */
  lastViewedAt: string | null;
};

export type AdminShareRow = {
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  driveUrl: string;
  shareCount: number;
  lastSharedAt: string;
};

export type AdminResourceTimeRow = {
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  driveUrl: string;
  activeMs: number;
  sessions: number;
  avgActiveMs: number;
  lastActiveOn: string;
  lastActiveAt: string | null;
};

export type AdminResourceStatsResult =
  | {
      configured: true;
      /** The window every list below was scoped to. */
      range: AnalyticsRange;
      ratings: AdminRatingRow[];
      comments: AdminCommentRow[];
      views: AdminViewRow[];
      shares: AdminShareRow[];
      time: AdminResourceTimeRow[];
      /** All-time file counts per tab, so a quiet window can be told apart
       * from a panel that never recorded anything. */
      allTimeFileCounts: Record<"ratings" | "comments" | "views" | "shares" | "time", number>;
    }
  | { configured: false; reason: string };

const COMMENT_ROW_LIMIT = 200;

function driveFileUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

/**
 * Resource engagement scoped to one lookback window, for the admin
 * "Activity" panel. Every list answers "which files were live in the last
 * 24 hours / 7 / 14 / 30 days", all time, or a picked date span — the same
 * six selections the traffic charts offer, resolved by the same helper.
 *
 * Two of the four tables have no event history, and the numbers say so
 * rather than pretending otherwise:
 * - views come from `resource_daily_views` (day buckets), so the window is
 *   rounded to whole IST days and 24h means the current one; each row also
 *   carries the all-time counter for context.
 * - shares keep only a running total plus `last_shared_at`, so the window
 *   selects which files appear and the count stays all-time (the panel
 *   labels the column accordingly).
 *
 * Read-only: none of the four tables is ever mutated here.
 */
export const getAdminResourceStats = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    if (d.from !== undefined && typeof d.from !== "string") throw new Error("Invalid start date");
    if (d.to !== undefined && typeof d.to !== "string") throw new Error("Invalid end date");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    const from = d.from as string | undefined;
    const to = d.to as string | undefined;
    // Resolved here so a backwards or malformed custom span is rejected
    // before any query runs — same contract as the Cloudflare panels.
    return { range, from, to, window: resolveAnalyticsWindow(range, from, to) };
  })
  .handler(async ({ data }): Promise<AdminResourceStatsResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) {
      return { configured: false, reason: "Database isn't configured (missing D1 DB binding)." };
    }

    try {
      const since = data.window.since.toISOString();
      const until = data.window.until.toISOString();
      // `resource_daily_views` stores a bare DATE string, so it can only be
      // asked which IST days the window touches.
      const days = analyticsDayBounds(data.range, data.window, data.from, data.to);

      const ratingResult = await db
        .prepare(
          `SELECT file_id, AVG(rating) AS average, COUNT(*) AS count, MAX(updated_at) AS last_rated_at
           FROM resource_ratings
           WHERE updated_at >= ? AND updated_at < ?
           GROUP BY file_id
           ORDER BY count DESC, last_rated_at DESC`
        )
        .bind(since, until)
        .all<{ file_id: string; average: number; count: number; last_rated_at: string }>();
      const commentResult = await db
        .prepare(
          `SELECT id, file_id, body, created_at
           FROM resource_comments
           WHERE created_at >= ? AND created_at < ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .bind(since, until, COMMENT_ROW_LIMIT)
        .all<{ id: number; file_id: string; body: string; created_at: string }>();
      // Rolling 24h uses hourly UTC buckets so it matches ratings/comments/shares
      // instead of resetting at midnight IST. "today" and multi-day ranges use
      // `resource_daily_views` IST day buckets.
      const useHourlyBuckets = data.range === "24h" || isSubdayRange(data.range);
      let viewRows: Array<{ file_id: string; view_count: number; last_day: string }>;
      if (useHourlyBuckets) {
        const sinceHour = hourBucketIso(data.window.since);
        const untilHour = hourBucketIso(data.window.until);
        try {
          const hourlyResult = await db
            .prepare(
              `SELECT file_id, SUM(view_count) AS view_count, MAX(hour) AS last_hour
               FROM resource_hourly_views
               WHERE hour >= ? AND hour <= ?
               GROUP BY file_id
               ORDER BY view_count DESC, last_hour DESC`
            )
            .bind(sinceHour, untilHour)
            .all<{ file_id: string; view_count: number; last_hour: string }>();
          viewRows = hourlyResult.results.map((r) => ({
            file_id: r.file_id,
            view_count: Number(r.view_count),
            last_day: todayIST(new Date(r.last_hour)),
          }));
        } catch (hourlyError) {
          if (!/no such table/i.test(hourlyError instanceof Error ? hourlyError.message : String(hourlyError))) {
            throw hourlyError;
          }
          const fallbackResult = await db
            .prepare(
              `SELECT file_id, SUM(view_count) AS view_count, MAX(day) AS last_day
               FROM resource_daily_views
               WHERE day >= ? AND day <= ?
               GROUP BY file_id
               ORDER BY view_count DESC, last_day DESC`
            )
            .bind(days.from, days.to)
            .all<{ file_id: string; view_count: number; last_day: string }>();
          viewRows = fallbackResult.results;
        }
      } else {
        const viewResult = await db
          .prepare(
            `SELECT file_id, SUM(view_count) AS view_count, MAX(day) AS last_day
             FROM resource_daily_views
             WHERE day >= ? AND day <= ?
             GROUP BY file_id
             ORDER BY view_count DESC, last_day DESC`
          )
          .bind(days.from, days.to)
          .all<{ file_id: string; view_count: number; last_day: string }>();
        viewRows = viewResult.results;
      }
      // `resource_views` is the all-time counter and the only table that keeps
      // an exact moment per file (`last_viewed_at`, written on every view).
      const allTimeViewResult = await db
        .prepare(`SELECT file_id, view_count, last_viewed_at FROM resource_views`)
        .all<{ file_id: string; view_count: number; last_viewed_at: string | null }>();
      const allTimeViews = new Map<string, { count: number; lastViewedAt: string | null }>(
        allTimeViewResult.results.map((r) => [
          r.file_id,
          { count: Number(r.view_count), lastViewedAt: r.last_viewed_at },
        ])
      );
      const shareResult = await db
        .prepare(
          `SELECT file_id, share_count, last_shared_at
           FROM resource_shares
           WHERE last_shared_at >= ? AND last_shared_at < ?
           ORDER BY last_shared_at DESC`
        )
        .bind(since, until)
        .all<{ file_id: string; share_count: number; last_shared_at: string }>();

      // Per-resource reading time (gracefully returns [] before schema.sql adds the tables).
      let timeRowsRaw: Array<{
        file_id: string;
        active_ms: number;
        sessions: number;
        last_active_on: string;
        last_active_at: string | null;
      }> = [];
      let allTimeTimeFiles = 0;
      try {
        if (useHourlyBuckets) {
          const sinceHour = hourBucketIso(data.window.since);
          const untilHour = hourBucketIso(data.window.until);
          const hourlyTime = await db
            .prepare(
              `SELECT file_id, SUM(active_ms) AS active_ms, SUM(sessions) AS sessions,
                      MAX(hour) AS last_hour, MAX(last_active_at) AS last_active_at
               FROM resource_hourly_time
               WHERE hour >= ? AND hour <= ?
               GROUP BY file_id
               ORDER BY active_ms DESC, last_active_at DESC`
            )
            .bind(sinceHour, untilHour)
            .all<{
              file_id: string;
              active_ms: number;
              sessions: number;
              last_hour: string;
              last_active_at: string | null;
            }>();
          timeRowsRaw = hourlyTime.results.map((r) => ({
            file_id: r.file_id,
            active_ms: Number(r.active_ms ?? 0),
            sessions: Number(r.sessions ?? 0),
            last_active_on: todayIST(new Date(r.last_hour)),
            last_active_at: r.last_active_at ?? null,
          }));
        } else {
          const dailyTime = await db
            .prepare(
              `SELECT file_id, SUM(active_ms) AS active_ms, SUM(sessions) AS sessions,
                      MAX(day) AS last_day, MAX(last_active_at) AS last_active_at
               FROM resource_daily_time
               WHERE day >= ? AND day <= ?
               GROUP BY file_id
               ORDER BY active_ms DESC, last_active_at DESC`
            )
            .bind(days.from, days.to)
            .all<{
              file_id: string;
              active_ms: number;
              sessions: number;
              last_day: string;
              last_active_at: string | null;
            }>();
          timeRowsRaw = dailyTime.results.map((r) => ({
            file_id: r.file_id,
            active_ms: Number(r.active_ms ?? 0),
            sessions: Number(r.sessions ?? 0),
            last_active_on: r.last_day,
            last_active_at: r.last_active_at ?? null,
          }));
        }
        const timeCountRow = await db
          .prepare(`SELECT COUNT(DISTINCT file_id) AS count FROM resource_daily_time WHERE active_ms > 0`)
          .first<{ count?: number }>();
        allTimeTimeFiles = Number(timeCountRow?.count ?? 0);
      } catch (timeError) {
        const msg = timeError instanceof Error ? timeError.message : String(timeError);
        if (!/no such table/i.test(msg)) {
          throw timeError;
        }
        // Fallback to daily table if only resource_hourly_time is missing.
        try {
          const fallbackDaily = await db
            .prepare(
              `SELECT file_id, SUM(active_ms) AS active_ms, SUM(sessions) AS sessions,
                      MAX(day) AS last_day, MAX(last_active_at) AS last_active_at
               FROM resource_daily_time
               WHERE day >= ? AND day <= ?
               GROUP BY file_id
               ORDER BY active_ms DESC, last_active_at DESC`
            )
            .bind(days.from, days.to)
            .all<{
              file_id: string;
              active_ms: number;
              sessions: number;
              last_day: string;
              last_active_at: string | null;
            }>();
          timeRowsRaw = fallbackDaily.results.map((r) => ({
            file_id: r.file_id,
            active_ms: Number(r.active_ms ?? 0),
            sessions: Number(r.sessions ?? 0),
            last_active_on: r.last_day,
            last_active_at: r.last_active_at ?? null,
          }));
          const timeCountRow = await db
            .prepare(`SELECT COUNT(DISTINCT file_id) AS count FROM resource_daily_time WHERE active_ms > 0`)
            .first<{ count?: number }>();
          allTimeTimeFiles = Number(timeCountRow?.count ?? 0);
        } catch {
          timeRowsRaw = [];
          allTimeTimeFiles = 0;
        }
      }

      // Resolve every distinct file id across all five tables to its
      // display name + class in one pass, so admins see what a file
      // actually is instead of a bare Drive id.
      const allFileIds = new Set<string>();
      for (const r of ratingResult.results) allFileIds.add(r.file_id);
      for (const r of commentResult.results) allFileIds.add(r.file_id);
      for (const r of viewRows) allFileIds.add(r.file_id);
      for (const r of shareResult.results) allFileIds.add(r.file_id);
      for (const r of timeRowsRaw) allFileIds.add(r.file_id);
      const locations = await resolveFileLocations([...allFileIds]);
      const unknownIds = [...allFileIds].filter((id) => !locations.get(id)?.classSlug);
      if (unknownIds.length > 0) {
        // When Drive files are moved/re-uploaded during linearization, historical
        // rows keep the old file_id alongside saved file_name/class_slug/subject.
        // Recover their real display name and match them back to the new entry.
        const placeholders = unknownIds.map(() => "?").join(", ");
        const savedMeta = new Map<
          string,
          { file_name: string | null; class_slug: string | null; subject: string | null; source: string | null }
        >();
        for (const table of ["resource_daily_time", "resource_daily_views"] as const) {
          try {
            const rows = await db
              .prepare(
                `SELECT file_id, MAX(file_name) AS file_name, MAX(class_slug) AS class_slug,
                        MAX(subject) AS subject, MAX(source) AS source
                 FROM ${table}
                 WHERE file_id IN (${placeholders})
                 GROUP BY file_id`
              )
              .bind(...unknownIds)
              .all<{
                file_id: string;
                file_name: string | null;
                class_slug: string | null;
                subject: string | null;
                source: string | null;
              }>();
            for (const row of rows.results) {
              const prev = savedMeta.get(row.file_id);
              savedMeta.set(row.file_id, {
                file_name: row.file_name ?? prev?.file_name ?? null,
                class_slug: row.class_slug ?? prev?.class_slug ?? null,
                subject: row.subject ?? prev?.subject ?? null,
                source: row.source ?? prev?.source ?? null,
              });
            }
          } catch {
            // Ignore missing optional metadata table gracefully.
          }
        }
        const classBySlug = new Map(classes.map((c) => [c.slug, `${c.board} Class ${c.grade}`]));
        for (const oldId of unknownIds) {
          const hint = savedMeta.get(oldId);
          if (!hint || (!hint.file_name && !hint.class_slug)) continue;
          const matched = await resolveFileByMetadataHint({
            fileName: hint.file_name,
            classSlug: hint.class_slug,
            source: hint.source,
          });
          if (matched) {
            locations.set(oldId, matched);
          } else {
            const sourceVal: "cisce" | "community" | null =
              hint.source === "cisce" || hint.source === "community" ? hint.source : null;
            locations.set(oldId, {
              name: hint.file_name || "Unknown file",
              classLabel: (hint.class_slug && classBySlug.get(hint.class_slug)) || "Unknown class",
              classSlug: hint.class_slug ?? null,
              subject: hint.subject ?? null,
              source: sourceVal,
            });
          }
        }
      }
      const locate = (fileId: string) =>
        locations.get(fileId) ?? {
          name: "Unknown file",
          classLabel: "Unknown class",
          classSlug: null,
          subject: null,
          source: null,
          md5Checksum: null,
        };

      const ratings: AdminRatingRow[] = ratingResult.results.map((r) => {
        const loc = locate(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          driveUrl: driveFileUrl(r.file_id),
          average: Number(r.average),
          count: Number(r.count),
          lastRatedAt: r.last_rated_at,
        };
      });

      const comments: AdminCommentRow[] = commentResult.results.map((r) => {
        const loc = locate(r.file_id);
        return {
          id: Number(r.id),
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          driveUrl: driveFileUrl(r.file_id),
          body: r.body,
          createdAt: r.created_at,
        };
      });

      const views: AdminViewRow[] = viewRows.map((r) => {
        const loc = locate(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          driveUrl: driveFileUrl(r.file_id),
          viewCount: Number(r.view_count),
          allTimeViewCount: allTimeViews.get(r.file_id)?.count ?? Number(r.view_count),
          lastViewedOn: r.last_day,
          lastViewedAt: allTimeViews.get(r.file_id)?.lastViewedAt ?? null,
        };
      });

      const shares: AdminShareRow[] = shareResult.results.map((r) => {
        const loc = locate(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          driveUrl: driveFileUrl(r.file_id),
          shareCount: Number(r.share_count),
          lastSharedAt: r.last_shared_at,
        };
      });

      const time: AdminResourceTimeRow[] = timeRowsRaw.map((r) => {
        const loc = locate(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          driveUrl: driveFileUrl(r.file_id),
          activeMs: r.active_ms,
          sessions: r.sessions,
          avgActiveMs: r.sessions > 0 ? Math.round(r.active_ms / r.sessions) : r.active_ms,
          lastActiveOn: r.last_active_on,
          lastActiveAt: r.last_active_at,
        };
      });

      // All-time file counts for the five tiles: a 24h window is usually
      // quiet, and "0" alone cannot distinguish "nothing today" from "this
      // panel has never had data".
      const allTimeRow = await db
        .prepare(
          `SELECT
             (SELECT COUNT(DISTINCT file_id) FROM resource_ratings) AS ratings,
             (SELECT COUNT(DISTINCT file_id) FROM resource_comments) AS comments,
             (SELECT COUNT(*) FROM resource_views WHERE view_count > 0) AS views,
             (SELECT COUNT(*) FROM resource_shares WHERE share_count > 0) AS shares`
        )
        .first<{ ratings?: number; comments?: number; views?: number; shares?: number }>();
      const allTimeFileCounts: Record<"ratings" | "comments" | "views" | "shares" | "time", number> = {
        ratings: Number(allTimeRow?.ratings ?? 0),
        comments: Number(allTimeRow?.comments ?? 0),
        views: Number(allTimeRow?.views ?? 0),
        shares: Number(allTimeRow?.shares ?? 0),
        time: allTimeTimeFiles,
      };

      return { configured: true, range: data.range, ratings, comments, views, shares, time, allTimeFileCounts };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not load resource stats: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

export type DatasetUpdateOverviewResult =
  | {
      ok: true;
      /** The run currently queued/running, if any — the panel polls this. */
      active: WorkflowRunStatus | null;
      /** Newest run of any kind (scheduled or manual), running or finished. */
      latest: WorkflowRunStatus | null;
      history: WorkflowRunSummary[];
      repo: string;
      workflowFile: string;
      ref: string;
      md5Coverage: CatalogMd5Coverage;
    }
  | { ok: false; reason: string; md5Coverage: CatalogMd5Coverage };

/**
 * Everything the panel needs on mount: the newest run (so a page reload
 * re-attaches to a run that's already going, or shows the newest finished
 * run), plus a short history list. Replaces the old behaviour where the
 * tracker only existed in React state for the tab that dispatched it.
 */
export const getDatasetUpdateOverview = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { passcode?: unknown };
    return {};
  })
  .handler(async ({ data }): Promise<DatasetUpdateOverviewResult> => {
    await requirePasscode();

    const md5Coverage = await getCatalogMd5Coverage();
    const config = await getGithubIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "GitHub integration isn't configured yet.", md5Coverage };
    }

    try {
      const history = await listWorkflowRuns(config, 6);
      const newest = history[0];
      if (!newest) {
        return {
          ok: true,
          active: null,
          latest: null,
          history: [],
          repo: `${config.owner}/${config.repo}`,
          workflowFile: config.workflowFile,
          ref: config.ref,
          md5Coverage,
        };
      }

      const activeRow =
        history.find((run) => run.status === "queued" || run.status === "in_progress") ?? null;

      // One detail call covers the common cases; the second only happens if
      // a queued/running run isn't also the newest (e.g. a newer scheduled
      // run was cancelled before it started).
      const latest = await getWorkflowRunStatus(config, newest.runId);
      const active =
        activeRow && activeRow.runId !== newest.runId
          ? await getWorkflowRunStatus(config, activeRow.runId)
          : activeRow
            ? latest
            : null;

      return {
        ok: true,
        active,
        latest,
        history,
        repo: `${config.owner}/${config.repo}`,
        workflowFile: config.workflowFile,
        ref: config.ref,
        md5Coverage,
      };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
        md5Coverage,
      };
    }
  });

export type DatasetUpdateStatusResult =
  | { ok: true; status: WorkflowRunStatus }
  | { ok: false; reason: string };

export const getDatasetUpdateStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { runId?: unknown };
    if (typeof d?.runId !== "number") throw new Error("Missing runId");
    return { runId: d.runId };
  })
  .handler(async ({ data }): Promise<DatasetUpdateStatusResult> => {
    await requirePasscode();

    const config = await getGithubIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "GitHub integration isn't configured yet." };
    }

    try {
      const status = await getWorkflowRunStatus(config, data.runId);
      return { ok: true, status };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

// ---------------------------------------------------------------------
// "Latest commit" admin card: surfaces the most recent commit on the
// configured ref (see github_integration in Neon), using the same PAT
// already stored for the dataset-update workflow dispatch above.
// ---------------------------------------------------------------------

export type AdminLatestCommitResult =
  | { ok: true; commit: LatestCommit; commits: LatestCommit[] }
  | { ok: false; reason: string };

export const getAdminLatestCommit = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { passcode?: unknown };
    return {};
  })
  .handler(async ({ data }): Promise<AdminLatestCommitResult> => {
    await requirePasscode();

    const config = await getGithubIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "GitHub integration isn't configured yet." };
    }

    try {
      const commits = await getLatestCommits(config, 3);
      const [latest] = commits;
      if (!latest) {
        return { ok: false, reason: "No commits found on the configured branch." };
      }
      return { ok: true, commit: latest, commits };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

// ---------------------------------------------------------------------
// "Resource catalogue" popup inside Manage Resources -> Update resource
// datasets: returns per-run resource counts and sums across every type
// (Official CISCE vs Community, ICSE 9/10, ISC 11/12, subjects, misc)
// for each GitHub Actions run of the configured update-resources workflow.
// ---------------------------------------------------------------------

export type ResourceCatalogueHistoryResult =
  | {
      ok: true;
      repo: string;
      workflowFile: string;
      runs: CatalogueWorkflowRunRow[];
      localSnapshot: ResourceCountsSummary | null;
      md5Coverage: CatalogMd5Coverage;
    }
  | {
      ok: false;
      reason: string;
      localSnapshot: ResourceCountsSummary | null;
      md5Coverage: CatalogMd5Coverage | null;
    };

export const getResourceCatalogueHistory = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { limit?: unknown };
    const rawLimit = typeof d.limit === "number" && Number.isFinite(d.limit) ? Math.floor(d.limit) : 15;
    return { limit: Math.min(Math.max(rawLimit, 1), 25) };
  })
  .handler(async ({ data }): Promise<ResourceCatalogueHistoryResult> => {
    await requirePasscode();

    const [localSnapshot, md5Coverage] = [
      summarizeResourceCounts(resourceCountsJson),
      await getCatalogMd5Coverage(),
    ];
    const config = await getGithubIntegrationConfig();
    if (!config) {
      return {
        ok: false,
        reason: "GitHub integration isn't configured yet (missing github_integration row in Neon).",
        localSnapshot,
        md5Coverage,
      };
    }

    try {
      const runs = await getWorkflowResourceCatalogue(config, data.limit);
      return {
        ok: true,
        repo: `${config.owner}/${config.repo}`,
        workflowFile: config.workflowFile,
        runs,
        localSnapshot,
        md5Coverage,
      };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
        localSnapshot,
        md5Coverage,
      };
    }
  });

// ---------------------------------------------------------------------
// Admin -> Manage Resources -> Sync resources
// ---------------------------------------------------------------------

export type AdminSyncCatalogResult = {
  files: SyncFileEntry[];
  generatedAt: string;
};

export const getAdminSyncCatalog = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<AdminSyncCatalogResult> => {
    await requirePasscode();
    const files = await getFullSyncCatalogFiles();
    return { files, generatedAt: new Date().toISOString() };
  });

export type ScanExtraDriveSourceResult =
  | {
      ok: true;
      files: SyncFileEntry[];
      foldersScanned: number;
      truncated: boolean;
    }
  | { ok: false; reason: string };

const MAX_EXTRA_SCAN_DEPTH = 8;
const MAX_EXTRA_SCAN_FILES = 5000;

export const scanAdminExtraDriveSource = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = (data ?? {}) as {
      folderId?: unknown;
      label?: unknown;
      targetSubfolderPath?: unknown;
      extraSourceId?: unknown;
    };
    const folderId = typeof d.folderId === "string" ? d.folderId.trim() : "";
    if (!folderId || !/^[A-Za-z0-9_-]{1,200}$/.test(folderId)) {
      throw new Error("Enter a valid Google Drive folder link or ID.");
    }
    const label =
      typeof d.label === "string" && d.label.trim()
        ? d.label.trim().slice(0, 80)
        : "Extra Drive Folder";
    const targetSubfolderPath =
      typeof d.targetSubfolderPath === "string" && d.targetSubfolderPath.trim()
        ? sanitizeRelativeFolderPath(d.targetSubfolderPath.trim())
        : `Extra Sources/${sanitizePathSegment(label, "Extra Drive Folder")}`;
    const extraSourceId =
      typeof d.extraSourceId === "string" && d.extraSourceId.trim()
        ? d.extraSourceId.trim().slice(0, 64)
        : undefined;
    return { folderId, label, targetSubfolderPath, extraSourceId };
  })
  .handler(async ({ data }): Promise<ScanExtraDriveSourceResult> => {
    await requirePasscode();
    if (!isDriveId(data.folderId)) {
      return { ok: false, reason: "Invalid Google Drive folder ID." };
    }
    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Google Drive integration is not configured yet." };
    }

    const visitedFolders = new Set<string>();
    const seenFileIds = new Set<string>();
    const collected: SyncFileEntry[] = [];
    let foldersScanned = 0;
    let truncated = false;

    const walk = async (folderId: string, relFolderPath: string, depth: number) => {
      if (depth > MAX_EXTRA_SCAN_DEPTH || visitedFolders.has(folderId)) return;
      if (collected.length >= MAX_EXTRA_SCAN_FILES) {
        truncated = true;
        return;
      }
      visitedFolders.add(folderId);
      foldersScanned += 1;

      const children = await listDriveFolderFilesReadOnly(config, folderId, true);
      for (const child of children) {
        if (collected.length >= MAX_EXTRA_SCAN_FILES) {
          truncated = true;
          return;
        }
        if (isDriveFolder(child)) {
          const nextPath = `${relFolderPath}/${sanitizePathSegment(child.name, "Folder")}`;
          await walk(child.id, nextPath, depth + 1);
          continue;
        }
        if (seenFileIds.has(child.id)) continue;
        seenFileIds.add(child.id);

        const sizeNum = child.size ? Number(child.size) : NaN;
        const size = Number.isFinite(sizeNum) && sizeNum > 0 ? Math.trunc(sizeNum) : null;
        const safeFolder = sanitizeRelativeFolderPath(relFolderPath) || "Extra Sources";
        const safeName = sanitizePathSegment(child.name, child.id);

        collected.push({
          id: child.id,
          name: child.name,
          folderPath: safeFolder,
          relativePath: `${safeFolder}/${safeName}`,
          source: "extra",
          md5Checksum: normalizeSyncMd5(child.md5Checksum),
          size,
          mimeType: child.mimeType ?? null,
          createdTime: child.createdTime ?? null,
          modifiedTime: child.modifiedTime ?? null,
          driveUrl: child.webViewLink || buildDriveFileUrl(child.id),
          extraSourceId: data.extraSourceId,
        });
      }
    };

    try {
      await walk(data.folderId, data.targetSubfolderPath, 0);
      return { ok: true, files: collected, foldersScanned, truncated };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });

function mapDriveEntryToLiveEntry(entry: DriveFileEntry): LiveDriveEntry {
  const sizeNum = entry.size ? Number(entry.size) : NaN;
  const size = Number.isFinite(sizeNum) && sizeNum > 0 ? Math.trunc(sizeNum) : null;
  const folder = isDriveFolder(entry);
  return {
    id: entry.id,
    name: entry.name,
    mimeType: entry.mimeType ?? null,
    isFolder: folder,
    size: folder ? null : size,
    md5Checksum: folder ? null : normalizeSyncMd5(entry.md5Checksum),
    createdTime: entry.createdTime ?? null,
    modifiedTime: entry.modifiedTime ?? null,
    driveUrl: entry.webViewLink || buildDriveFileUrl(entry.id),
  };
}

export type AdminDriveSyncRootResult =
  | {
      configured: true;
      rootFolderId: string;
      rootFolderName: string;
      rootFolderUrl: string;
      children: LiveDriveEntry[];
      fetchedAt: string;
      authMode: "oauth" | "service-account";
    }
  | { configured: false; reason: string };

/**
 * Fetches the configured Google Drive root folder metadata and its direct
 * children live from the Drive API. Used by Admin -> Sync resources so the
 * folder tree always mirrors Google Drive with zero static catalog data.
 */
export const getAdminDriveSyncRoot = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<AdminDriveSyncRootResult> => {
    await requirePasscode();
    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { configured: false, reason: "Google Drive integration is not configured yet." };
    }
    try {
      const [meta, rawChildren] = await Promise.all([
        getDriveFileMetadataReadOnly(config, config.folderId, true),
        listDriveFolderFilesReadOnly(config, config.folderId, true),
      ]);
      const rootName = meta?.name?.trim() || "Google Drive";
      return {
        configured: true,
        rootFolderId: config.folderId,
        rootFolderName: rootName,
        rootFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(config.folderId)}`,
        children: rawChildren.map(mapDriveEntryToLiveEntry),
        fetchedAt: new Date().toISOString(),
        authMode: config.oauth ? "oauth" : "service-account",
      };
    } catch (error) {
      return {
        configured: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });

export type AdminDriveSyncChildrenResult =
  | {
      ok: true;
      folderId: string;
      children: LiveDriveEntry[];
      fetchedAt: string;
    }
  | { ok: false; reason: string };

/**
 * Live-lists the direct subfolders and files inside any Google Drive folder ID.
 * Drives lazy tree expansion and concurrent client-driven BFS crawling without
 * hitting serverless timeout limits.
 */
export const listAdminDriveSyncChildren = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { folderId?: unknown };
    const folderId = typeof d.folderId === "string" ? d.folderId.trim() : "";
    if (!folderId || !isDriveId(folderId)) {
      throw new Error("Invalid Google Drive folder ID.");
    }
    return { folderId };
  })
  .handler(async ({ data }): Promise<AdminDriveSyncChildrenResult> => {
    await requirePasscode();
    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "Google Drive integration is not configured yet." };
    }
    try {
      const rawChildren = await listDriveFolderFilesReadOnly(config, data.folderId, true);
      return {
        ok: true,
        folderId: data.folderId,
        children: rawChildren.map(mapDriveEntryToLiveEntry),
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });





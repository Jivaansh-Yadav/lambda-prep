import { createServerFn } from "@tanstack/react-start";
import { getDb, hourBucketIso, nowIso, todayIST, type D1PreparedStatement } from "./db";
import {
  MAX_BEACON_BYTES,
  classifyDeviceType,
  isBotUserAgent,
  validateBeaconPayload,
  validateResourceTimePayload,
} from "./engagement-metrics";
import {
  ADMIN_DEFAULT_RANGE,
  analyticsDayBounds,
  isAnalyticsRange,
  resolveAnalyticsWindow,
  type AnalyticsRange,
} from "./admin-ranges";
import { requirePasscode } from "./admin-server";
import { resolveFileMetadata } from "./resource-lookup-server";
import { RateLimiter } from "./rate-limit";

// ---------------------------------------------------------------------
// Edge beacon ingestion (POST /api/analytics/beacon)
//
// Called via navigator.sendBeacon on route change / tab hide / page exit.
// Every flush runs ONE atomic db.batch([...]) upsert into compact daily
// rollup tables — zero raw event log rows, keeping D1 free-tier usage well
// inside the 100K writes/day ceiling even during exam spikes.
// ---------------------------------------------------------------------

const BEACON_WINDOW_MS = 10 * 60 * 1000;
const MAX_BEACONS_PER_IP = 180;
const beaconLimiter = new RateLimiter();

function readRequestIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function readCountry(request: Request): string | null {
  const value = request.headers.get("cf-ipcountry")?.trim().toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) ? value : null;
}

/**
 * Handles `POST /api/analytics/beacon` directly in `src/server.ts`.
 * Always returns lightweight status codes and never leaks DB details.
 */
export async function handleEngagementBeacon(request: Request, env: unknown): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { allow: "POST" } });
  }

  const userAgent = request.headers.get("user-agent") ?? "";
  if (isBotUserAgent(userAgent)) {
    return new Response(null, { status: 204 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BEACON_BYTES) {
    return new Response(null, { status: 413 });
  }

  const ip = readRequestIp(request);
  const limit = beaconLimiter.hit(`beacon:${ip}`, {
    max: MAX_BEACONS_PER_IP,
    windowMs: BEACON_WINDOW_MS,
  });
  if (limit.limited) {
    return new Response(null, { status: 429 });
  }

  let bodyText: string;
  try {
    bodyText = await request.text();
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!bodyText || bodyText.length > MAX_BEACON_BYTES) {
    return new Response(null, { status: bodyText ? 413 : 400 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return new Response(null, { status: 400 });
  }

  const payload = validateBeaconPayload(parsed);
  if (!payload) {
    return new Response(null, { status: 204 });
  }

  const db = getDb(typeof env === "object" && env !== null ? (env as { DB?: never }) : undefined);
  if (!db) {
    return new Response(null, { status: 204 });
  }

  const day = todayIST();
  const now = nowIso();
  const pv = payload.isPageView ? 1 : 0;
  const entry = payload.isEntrySession ? 1 : 0;
  const scrolled50 = payload.isPageView && payload.scrollPct >= 50 ? 1 : 0;
  const scrollPct = payload.isPageView ? payload.scrollPct : 0;
  const searches = payload.searchTerms.length;
  const device = classifyDeviceType(userAgent);
  const country = readCountry(request);

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO site_daily_stats
           (day, page_views, sessions, bounce_sessions, active_ms, scroll_pct_sum, scrolled_50_views, resource_opens, searches, outbound_clicks, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (day) DO UPDATE SET
           page_views = site_daily_stats.page_views + excluded.page_views,
           sessions = site_daily_stats.sessions + excluded.sessions,
           bounce_sessions = site_daily_stats.bounce_sessions + excluded.bounce_sessions,
           active_ms = site_daily_stats.active_ms + excluded.active_ms,
           scroll_pct_sum = site_daily_stats.scroll_pct_sum + excluded.scroll_pct_sum,
           scrolled_50_views = site_daily_stats.scrolled_50_views + excluded.scrolled_50_views,
           resource_opens = site_daily_stats.resource_opens + excluded.resource_opens,
           searches = site_daily_stats.searches + excluded.searches,
           outbound_clicks = site_daily_stats.outbound_clicks + excluded.outbound_clicks,
           updated_at = excluded.updated_at`
      )
      .bind(
        day,
        pv,
        entry,
        entry,
        payload.activeMs,
        scrollPct,
        scrolled50,
        payload.resourceOpens,
        searches,
        payload.outboundClicks,
        now
      ),
    db
      .prepare(
        `INSERT INTO page_daily_engagement
           (day, path, section, page_views, entry_sessions, bounce_sessions, active_ms, scroll_pct_sum, scrolled_50_views, resource_opens, searches, outbound_clicks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (day, path) DO UPDATE SET
           section = excluded.section,
           page_views = page_daily_engagement.page_views + excluded.page_views,
           entry_sessions = page_daily_engagement.entry_sessions + excluded.entry_sessions,
           bounce_sessions = page_daily_engagement.bounce_sessions + excluded.bounce_sessions,
           active_ms = page_daily_engagement.active_ms + excluded.active_ms,
           scroll_pct_sum = page_daily_engagement.scroll_pct_sum + excluded.scroll_pct_sum,
           scrolled_50_views = page_daily_engagement.scrolled_50_views + excluded.scrolled_50_views,
           resource_opens = page_daily_engagement.resource_opens + excluded.resource_opens,
           searches = page_daily_engagement.searches + excluded.searches,
           outbound_clicks = page_daily_engagement.outbound_clicks + excluded.outbound_clicks`
      )
      .bind(
        day,
        payload.path,
        payload.section,
        pv,
        entry,
        entry,
        payload.activeMs,
        scrollPct,
        scrolled50,
        payload.resourceOpens,
        searches,
        payload.outboundClicks
      ),
    db
      .prepare(
        `INSERT INTO site_daily_dimensions (day, dim_type, dim_value, views, sessions, active_ms)
         VALUES (?, 'device', ?, ?, ?, ?)
         ON CONFLICT (day, dim_type, dim_value) DO UPDATE SET
           views = site_daily_dimensions.views + excluded.views,
           sessions = site_daily_dimensions.sessions + excluded.sessions,
           active_ms = site_daily_dimensions.active_ms + excluded.active_ms`
      )
      .bind(day, device, pv, entry, payload.activeMs),
    db
      .prepare(
        `INSERT INTO site_daily_dimensions (day, dim_type, dim_value, views, sessions, active_ms)
         VALUES (?, 'section', ?, ?, ?, ?)
         ON CONFLICT (day, dim_type, dim_value) DO UPDATE SET
           views = site_daily_dimensions.views + excluded.views,
           sessions = site_daily_dimensions.sessions + excluded.sessions,
           active_ms = site_daily_dimensions.active_ms + excluded.active_ms`
      )
      .bind(day, payload.section, pv, entry, payload.activeMs),
  ];

  // Decrement bounce counters atomically when the visitor advances to page 2.
  if (payload.isSecondPage) {
    statements.push(
      db
        .prepare(
          `UPDATE site_daily_stats
           SET bounce_sessions = MAX(0, bounce_sessions - 1), updated_at = ?
           WHERE day = ?`
        )
        .bind(now, day)
    );
    if (payload.entryPath) {
      statements.push(
        db
          .prepare(
            `UPDATE page_daily_engagement
             SET bounce_sessions = MAX(0, bounce_sessions - 1)
             WHERE day = ? AND path = ?`
          )
          .bind(day, payload.entryPath)
      );
    }
  }

  if (country) {
    statements.push(
      db
        .prepare(
          `INSERT INTO site_daily_dimensions (day, dim_type, dim_value, views, sessions, active_ms)
           VALUES (?, 'country', ?, ?, ?, ?)
           ON CONFLICT (day, dim_type, dim_value) DO UPDATE SET
             views = site_daily_dimensions.views + excluded.views,
             sessions = site_daily_dimensions.sessions + excluded.sessions,
             active_ms = site_daily_dimensions.active_ms + excluded.active_ms`
        )
        .bind(day, country, pv, entry, payload.activeMs)
    );
  }

  if (payload.isEntrySession && payload.referrerHost) {
    statements.push(
      db
        .prepare(
          `INSERT INTO site_daily_dimensions (day, dim_type, dim_value, views, sessions, active_ms)
           VALUES (?, 'referrer', ?, 1, 1, ?)
           ON CONFLICT (day, dim_type, dim_value) DO UPDATE SET
             views = site_daily_dimensions.views + 1,
             sessions = site_daily_dimensions.sessions + 1,
             active_ms = site_daily_dimensions.active_ms + excluded.active_ms`
        )
        .bind(day, payload.referrerHost, payload.activeMs)
    );
  }

  for (const term of payload.searchTerms) {
    statements.push(
      db
        .prepare(
          `INSERT INTO search_daily_terms (day, term, searches, last_searched_at)
           VALUES (?, ?, 1, ?)
           ON CONFLICT (day, term) DO UPDATE SET
             searches = search_daily_terms.searches + 1,
             last_searched_at = excluded.last_searched_at`
        )
        .bind(day, term, now)
    );
  }

  try {
    await db.batch(statements);
  } catch (error) {
    // Never surface beacon errors to visitors (e.g. before schema.sql is applied).
    console.error("[engagement] beacon batch failed", error);
  }

  return new Response(null, { status: 204 });
}

/**
 * Handles `POST /api/analytics/resource-time` directly in `src/server.ts`.
 * Records active reading time per resource file into compact daily + hourly
 * rollup tables (zero per-second heartbeats, server-resolved catalogue metadata).
 */
export async function handleResourceTimeBeacon(request: Request, env: unknown): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { allow: "POST" } });
  }

  const userAgent = request.headers.get("user-agent") ?? "";
  if (isBotUserAgent(userAgent)) {
    return new Response(null, { status: 204 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 2048) {
    return new Response(null, { status: 413 });
  }

  const ip = readRequestIp(request);
  const limit = beaconLimiter.hit(`res-time:${ip}`, {
    max: MAX_BEACONS_PER_IP,
    windowMs: BEACON_WINDOW_MS,
  });
  if (limit.limited) {
    return new Response(null, { status: 429 });
  }

  let bodyText: string;
  try {
    bodyText = await request.text();
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!bodyText || bodyText.length > 2048) {
    return new Response(null, { status: bodyText ? 413 : 400 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return new Response(null, { status: 400 });
  }

  const payload = validateResourceTimePayload(parsed);
  if (!payload) {
    return new Response(null, { status: 204 });
  }

  const db = getDb(typeof env === "object" && env !== null ? (env as { DB?: never }) : undefined);
  if (!db) {
    return new Response(null, { status: 204 });
  }

  const metadata = await resolveFileMetadata(payload.fileId);
  if (!metadata) {
    return new Response(null, { status: 204 });
  }

  const nowDate = new Date();
  const now = nowIso(nowDate);
  const day = todayIST(nowDate);
  const hour = hourBucketIso(nowDate);
  const sessionInc = payload.isSessionStart ? 1 : 0;

  const upsertDaily = db
    .prepare(
      `INSERT INTO resource_daily_time
         (file_id, day, active_ms, sessions, last_active_at, class_slug, subject, source, file_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (file_id, day) DO UPDATE SET
         active_ms = resource_daily_time.active_ms + excluded.active_ms,
         sessions = resource_daily_time.sessions + excluded.sessions,
         last_active_at = excluded.last_active_at,
         class_slug = COALESCE(excluded.class_slug, resource_daily_time.class_slug),
         subject = COALESCE(excluded.subject, resource_daily_time.subject),
         source = COALESCE(excluded.source, resource_daily_time.source),
         file_name = COALESCE(excluded.file_name, resource_daily_time.file_name)`
    )
    .bind(
      payload.fileId,
      day,
      payload.activeMs,
      sessionInc,
      now,
      metadata.classSlug,
      metadata.subject,
      metadata.source,
      metadata.name
    );

  const upsertHourly = db
    .prepare(
      `INSERT INTO resource_hourly_time (file_id, hour, active_ms, sessions, last_active_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (file_id, hour) DO UPDATE SET
         active_ms = resource_hourly_time.active_ms + excluded.active_ms,
         sessions = resource_hourly_time.sessions + excluded.sessions,
         last_active_at = excluded.last_active_at`
    )
    .bind(payload.fileId, hour, payload.activeMs, sessionInc, now);

  try {
    await db.batch([upsertDaily, upsertHourly]);
  } catch (error) {
    // Graceful fallback if resource_hourly_time hasn't been created yet.
    try {
      await upsertDaily.run();
    } catch (dailyError) {
      console.error("[resource-time] beacon write failed", error, dailyError);
    }
  }

  return new Response(null, { status: 204 });
}

// ---------------------------------------------------------------------
// Admin reader (passcode-gated)
// ---------------------------------------------------------------------

export type EngagementDailyPoint = {
  day: string;
  pageViews: number;
  sessions: number;
  bounceSessions: number;
  activeMs: number;
  scrollPctSum: number;
  scrolled50Views: number;
  resourceOpens: number;
  searches: number;
  outboundClicks: number;
};

export type EngagementPageRow = {
  path: string;
  section: string;
  pageViews: number;
  entrySessions: number;
  bounceSessions: number;
  activeMs: number;
  scrollPctSum: number;
  scrolled50Views: number;
  resourceOpens: number;
  searches: number;
  outboundClicks: number;
};

export type EngagementDimensionRow = {
  value: string;
  views: number;
  sessions: number;
  activeMs: number;
};

export type EngagementSearchTermRow = {
  term: string;
  searches: number;
  lastSearchedAt: string;
};

export type EngagementSocialActions = {
  ratings: number;
  shares: number;
  comments: number;
  catalogResourceViews: number;
  outboundClicksTable: number;
};

export type AdminSiteEngagementResult =
  | {
      configured: true;
      days: EngagementDailyPoint[];
      pages: EngagementPageRow[];
      devices: EngagementDimensionRow[];
      countries: EngagementDimensionRow[];
      referrers: EngagementDimensionRow[];
      sections: EngagementDimensionRow[];
      searchTerms: EngagementSearchTermRow[];
      socialActions: EngagementSocialActions;
      todayWritesEstimate: number;
    }
  | { configured: false; reason: string };

/** Reads daily engagement rollups from D1 for the selected analytics window. */
export const getAdminSiteEngagement = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    const window = resolveAnalyticsWindow(
      range,
      d.from as string | undefined,
      d.to as string | undefined
    );
    return { range, from: d.from as string | undefined, to: d.to as string | undefined, window };
  })
  .handler(async ({ data }): Promise<AdminSiteEngagementResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) {
      return {
        configured: false,
        reason: "Database isn't configured (missing D1 DB binding).",
      };
    }

    const bounds = analyticsDayBounds(data.range, data.window, data.from, data.to);
    const since = data.window.since.toISOString();
    const until = data.window.until.toISOString();
    const today = todayIST();

    try {
      const [
        dailyRes,
        pagesRes,
        dimsRes,
        searchRes,
        socialRow,
        todayStatsRow,
      ] = await Promise.all([
        db
          .prepare(
            `SELECT day, page_views, sessions, bounce_sessions, active_ms, scroll_pct_sum, scrolled_50_views, resource_opens, searches, outbound_clicks
             FROM site_daily_stats
             WHERE day >= ? AND day <= ?
             ORDER BY day ASC`
          )
          .bind(bounds.from, bounds.to)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT path, MAX(section) AS section,
                    SUM(page_views) AS page_views,
                    SUM(entry_sessions) AS entry_sessions,
                    SUM(bounce_sessions) AS bounce_sessions,
                    SUM(active_ms) AS active_ms,
                    SUM(scroll_pct_sum) AS scroll_pct_sum,
                    SUM(scrolled_50_views) AS scrolled_50_views,
                    SUM(resource_opens) AS resource_opens,
                    SUM(searches) AS searches,
                    SUM(outbound_clicks) AS outbound_clicks
             FROM page_daily_engagement
             WHERE day >= ? AND day <= ?
             GROUP BY path
             ORDER BY page_views DESC, active_ms DESC
             LIMIT 200`
          )
          .bind(bounds.from, bounds.to)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT dim_type, dim_value, SUM(views) AS views, SUM(sessions) AS sessions, SUM(active_ms) AS active_ms
             FROM site_daily_dimensions
             WHERE day >= ? AND day <= ?
             GROUP BY dim_type, dim_value
             ORDER BY views DESC, active_ms DESC`
          )
          .bind(bounds.from, bounds.to)
          .all<{ dim_type: string; dim_value: string; views: number; sessions: number; active_ms: number }>(),
        db
          .prepare(
            `SELECT term, SUM(searches) AS searches, MAX(last_searched_at) AS last_searched_at
             FROM search_daily_terms
             WHERE day >= ? AND day <= ?
             GROUP BY term
             ORDER BY searches DESC, last_searched_at DESC
             LIMIT 50`
          )
          .bind(bounds.from, bounds.to)
          .all<{ term: string; searches: number; last_searched_at: string }>(),
        db
          .prepare(
            `SELECT
               (SELECT COUNT(*) FROM resource_ratings WHERE updated_at >= ? AND updated_at < ?) AS ratings,
               (SELECT COUNT(*) FROM resource_shares WHERE last_shared_at >= ? AND last_shared_at < ?) AS shares,
               (SELECT COUNT(*) FROM resource_comments WHERE created_at >= ? AND created_at < ?) AS comments,
               (SELECT COALESCE(SUM(view_count), 0) FROM resource_daily_views WHERE day >= ? AND day <= ?) AS catalog_views,
               (SELECT COUNT(*) FROM outbound_clicks WHERE created_at >= ? AND created_at < ?) AS outbound_clicks`
          )
          .bind(since, until, since, until, since, until, bounds.from, bounds.to, since, until)
          .first<{
            ratings?: number;
            shares?: number;
            comments?: number;
            catalog_views?: number;
            outbound_clicks?: number;
          }>(),
        db
          .prepare(
            `SELECT page_views, sessions, searches FROM site_daily_stats WHERE day = ? LIMIT 1`
          )
          .bind(today)
          .first<{ page_views?: number; sessions?: number; searches?: number }>(),
      ]);

      const days: EngagementDailyPoint[] = dailyRes.results.map((r) => ({
        day: String(r["day"]),
        pageViews: Number(r["page_views"] ?? 0),
        sessions: Number(r["sessions"] ?? 0),
        bounceSessions: Number(r["bounce_sessions"] ?? 0),
        activeMs: Number(r["active_ms"] ?? 0),
        scrollPctSum: Number(r["scroll_pct_sum"] ?? 0),
        scrolled50Views: Number(r["scrolled_50_views"] ?? 0),
        resourceOpens: Number(r["resource_opens"] ?? 0),
        searches: Number(r["searches"] ?? 0),
        outboundClicks: Number(r["outbound_clicks"] ?? 0),
      }));

      const pages: EngagementPageRow[] = pagesRes.results.map((r) => ({
        path: String(r["path"]),
        section: String(r["section"] ?? "other"),
        pageViews: Number(r["page_views"] ?? 0),
        entrySessions: Number(r["entry_sessions"] ?? 0),
        bounceSessions: Number(r["bounce_sessions"] ?? 0),
        activeMs: Number(r["active_ms"] ?? 0),
        scrollPctSum: Number(r["scroll_pct_sum"] ?? 0),
        scrolled50Views: Number(r["scrolled_50_views"] ?? 0),
        resourceOpens: Number(r["resource_opens"] ?? 0),
        searches: Number(r["searches"] ?? 0),
        outboundClicks: Number(r["outbound_clicks"] ?? 0),
      }));

      const devices: EngagementDimensionRow[] = [];
      const countries: EngagementDimensionRow[] = [];
      const referrers: EngagementDimensionRow[] = [];
      const sections: EngagementDimensionRow[] = [];

      for (const row of dimsRes.results) {
        const entry: EngagementDimensionRow = {
          value: String(row.dim_value),
          views: Number(row.views ?? 0),
          sessions: Number(row.sessions ?? 0),
          activeMs: Number(row.active_ms ?? 0),
        };
        if (row.dim_type === "device") devices.push(entry);
        else if (row.dim_type === "country") countries.push(entry);
        else if (row.dim_type === "referrer") referrers.push(entry);
        else if (row.dim_type === "section") sections.push(entry);
      }

      const searchTerms: EngagementSearchTermRow[] = searchRes.results.map((r) => ({
        term: String(r.term),
        searches: Number(r.searches ?? 0),
        lastSearchedAt: String(r.last_searched_at),
      }));

      // Conservative estimate of daily D1 row writes (including index updates)
      // from engagement tracking today so admins can see headroom vs 100K/day.
      const todayPv = Number(todayStatsRow?.page_views ?? 0);
      const todaySess = Number(todayStatsRow?.sessions ?? 0);
      const todaySearches = Number(todayStatsRow?.searches ?? 0);
      const todayWritesEstimate = todayPv * 8 + todaySess * 3 + todaySearches * 2;

      return {
        configured: true,
        days,
        pages,
        devices,
        countries,
        referrers,
        sections,
        searchTerms,
        socialActions: {
          ratings: Number(socialRow?.ratings ?? 0),
          shares: Number(socialRow?.shares ?? 0),
          comments: Number(socialRow?.comments ?? 0),
          catalogResourceViews: Number(socialRow?.catalog_views ?? 0),
          outboundClicksTable: Number(socialRow?.outbound_clicks ?? 0),
        },
        todayWritesEstimate,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/no such table/i.test(msg)) {
        return {
          configured: false,
          reason:
            "Engagement rollup tables aren't created yet. Run the updated schema.sql against your D1 database to start collecting metrics.",
        };
      }
      return {
        configured: false,
        reason: `Could not load site engagement from D1: ${msg}`,
      };
    }
  });

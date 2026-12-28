import { createServerFn } from "@tanstack/react-start";
import { getDb, hourBucketIso, todayIST } from "./db";
import {
  ADMIN_DEFAULT_RANGE,
  analyticsDayBounds,
  isAnalyticsRange,
  isSubdayRange,
  resolveAnalyticsWindow,
  resolvePreviousAnalyticsWindow,
  type AnalyticsRange,
} from "./admin-ranges";
import { requirePasscode } from "./admin-server";

// ---------------------------------------------------------------------
// Admin engagement reader (passcode-gated, pure createServerFn module)
//
// Kept separate from `engagement-server.ts` (which also exports raw
// Worker beacon handlers) so TanStack Start strips all server-only D1
// imports from the client bundle when `/admin` imports this function.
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

export type EngagementHourlyPoint = {
  hour: string;
  pageViews: number;
  sessions: number;
  bounceSessions: number;
  activeMs: number;
  resourceOpens: number;
  searches: number;
  outboundClicks: number;
};

export type EngagementPreviousSummary = {
  pageViews: number;
  sessions: number;
  bounceSessions: number;
  activeMs: number;
  resourceOpens: number;
  searches: number;
  outboundClicks: number;
};

export type AdminSiteEngagementResult =
  | {
      configured: true;
      range?: AnalyticsRange;
      days: EngagementDailyPoint[];
      hourly: EngagementHourlyPoint[];
      previousSummary: EngagementPreviousSummary | null;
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
    const sinceHour = hourBucketIso(data.window.since);
    const untilHour = hourBucketIso(data.window.until);
    const useRollingHourly = data.range === "24h" || isSubdayRange(data.range);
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
             LIMIT 100`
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

      // Rolling 24h / sub-day windows should sum catalog views from hourly UTC
      // buckets so they don't silently reset to midnight IST.
      let catalogResourceViews = Number(socialRow?.catalog_views ?? 0);
      if (useRollingHourly) {
        try {
          const hourlyViewsRow = await db
            .prepare(
              `SELECT COALESCE(SUM(view_count), 0) AS catalog_views
               FROM resource_hourly_views
               WHERE hour >= ? AND hour <= ?`
            )
            .bind(sinceHour, untilHour)
            .first<{ catalog_views?: number }>();
          catalogResourceViews = Number(hourlyViewsRow?.catalog_views ?? 0);
        } catch {
          // Graceful fallback to daily catalog views when hourly table is missing.
        }
      }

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

      // Optional hourly rows (for real 24h / sub-day curves without flat-line stamping)
      let hourly: EngagementHourlyPoint[] = [];
      try {
        const hourlyRes = await db
          .prepare(
            `SELECT hour, page_views, sessions, bounce_sessions, active_ms, resource_opens, searches, outbound_clicks
             FROM site_hourly_stats
             WHERE hour >= ? AND hour <= ?
             ORDER BY hour ASC`
          )
          .bind(sinceHour, untilHour)
          .all<Record<string, unknown>>();
        hourly = hourlyRes.results.map((r) => ({
          hour: String(r["hour"]),
          pageViews: Number(r["page_views"] ?? 0),
          sessions: Number(r["sessions"] ?? 0),
          bounceSessions: Number(r["bounce_sessions"] ?? 0),
          activeMs: Number(r["active_ms"] ?? 0),
          resourceOpens: Number(r["resource_opens"] ?? 0),
          searches: Number(r["searches"] ?? 0),
          outboundClicks: Number(r["outbound_clicks"] ?? 0),
        }));
      } catch {
        // site_hourly_stats not yet applied — chart gracefully avoids flat-line daily stamping.
      }

      // Compute matching previous window rollup for period-over-period KPI deltas.
      let previousSummary: EngagementPreviousSummary | null = null;
      const prevWin = resolvePreviousAnalyticsWindow(data.range, data.window);
      if (prevWin) {
        try {
          if (data.window.bucket === "hour" && hourly.length > 0) {
            const hourUpperOp = data.range === "today" ? "<=" : "<";
            const prevRow = await db
              .prepare(
                `SELECT
                   COALESCE(SUM(page_views), 0) AS page_views,
                   COALESCE(SUM(sessions), 0) AS sessions,
                   COALESCE(SUM(bounce_sessions), 0) AS bounce_sessions,
                   COALESCE(SUM(active_ms), 0) AS active_ms,
                   COALESCE(SUM(resource_opens), 0) AS resource_opens,
                   COALESCE(SUM(searches), 0) AS searches,
                   COALESCE(SUM(outbound_clicks), 0) AS outbound_clicks
                 FROM site_hourly_stats
                 WHERE hour >= ? AND hour ${hourUpperOp} ?`
              )
              .bind(hourBucketIso(prevWin.since), hourBucketIso(prevWin.until))
              .first<Record<string, unknown>>();
            const pv = Number(prevRow?.["page_views"] ?? 0);
            const sess = Number(prevRow?.["sessions"] ?? 0);
            if (pv > 0 || sess > 0) {
              previousSummary = {
                pageViews: pv,
                sessions: sess,
                bounceSessions: Number(prevRow?.["bounce_sessions"] ?? 0),
                activeMs: Number(prevRow?.["active_ms"] ?? 0),
                resourceOpens: Number(prevRow?.["resource_opens"] ?? 0),
                searches: Number(prevRow?.["searches"] ?? 0),
                outboundClicks: Number(prevRow?.["outbound_clicks"] ?? 0),
              };
            }
          }

          if (!previousSummary && !isSubdayRange(data.range)) {
            const fromMs = Date.parse(`${bounds.from}T00:00:00Z`);
            const toMs = Date.parse(`${bounds.to}T00:00:00Z`);
            const daySpan = Math.max(1, Math.round((toMs - fromMs) / 86_400_000) + 1);
            const prevTo = new Date(fromMs - 86_400_000).toISOString().slice(0, 10);
            const prevFrom = new Date(fromMs - daySpan * 86_400_000).toISOString().slice(0, 10);
            const prevRow = await db
              .prepare(
                `SELECT
                   COALESCE(SUM(page_views), 0) AS page_views,
                   COALESCE(SUM(sessions), 0) AS sessions,
                   COALESCE(SUM(bounce_sessions), 0) AS bounce_sessions,
                   COALESCE(SUM(active_ms), 0) AS active_ms,
                   COALESCE(SUM(resource_opens), 0) AS resource_opens,
                   COALESCE(SUM(searches), 0) AS searches,
                   COALESCE(SUM(outbound_clicks), 0) AS outbound_clicks
                 FROM site_daily_stats
                 WHERE day >= ? AND day <= ?`
              )
              .bind(prevFrom, prevTo)
              .first<Record<string, unknown>>();
            const pv = Number(prevRow?.["page_views"] ?? 0);
            const sess = Number(prevRow?.["sessions"] ?? 0);
            if (pv > 0 || sess > 0) {
              previousSummary = {
                pageViews: pv,
                sessions: sess,
                bounceSessions: Number(prevRow?.["bounce_sessions"] ?? 0),
                activeMs: Number(prevRow?.["active_ms"] ?? 0),
                resourceOpens: Number(prevRow?.["resource_opens"] ?? 0),
                searches: Number(prevRow?.["searches"] ?? 0),
                outboundClicks: Number(prevRow?.["outbound_clicks"] ?? 0),
              };
            }
          }
        } catch {
          // Leave previousSummary null when prior period cannot be queried.
        }
      }

      const todayPv = Number(todayStatsRow?.page_views ?? 0);
      const todaySess = Number(todayStatsRow?.sessions ?? 0);
      const todaySearches = Number(todayStatsRow?.searches ?? 0);
      const todayWritesEstimate = todayPv * 9 + todaySess * 3 + todaySearches * 2;

      return {
        configured: true,
        range: data.range,
        days,
        hourly,
        previousSummary,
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
          catalogResourceViews,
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

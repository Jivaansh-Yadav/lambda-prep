import { getDb, hourBucketIso, nowIso, todayIST, twoHourBucketIso, type D1Database, type D1PreparedStatement } from "./db";
import {
  MAX_BEACON_BYTES,
  classifyDeviceType,
  isBotUserAgent,
  validateBeaconPayload,
  validateResourceTimePayload,
  type ResourceTimeBeaconPayload,
} from "./engagement-metrics";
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
const MAX_BEACONS_PER_IP = 360;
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

async function buildResourceTimeStatements(
  db: D1Database,
  payload: ResourceTimeBeaconPayload,
  nowDate: Date,
): Promise<{ upsertDaily: D1PreparedStatement; upsertHourly: D1PreparedStatement } | null> {
  const metadata = await resolveFileMetadata(payload.fileId);
  if (!metadata) return null;

  const now = nowIso(nowDate);
  const day = todayIST(nowDate);
  const twoHour = twoHourBucketIso(nowDate);
  const sessionInc = payload.isSessionStart ? 1 : 0;

  const upsertDaily = db
    .prepare(
      `INSERT INTO resource_daily_time
         (file_id, day, active_ms, sessions, last_active_at, class_slug, subject, source, file_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (file_id, day) DO UPDATE SET
         active_ms = resource_daily_time.active_ms + excluded.active_ms,
         sessions = resource_daily_time.sessions + excluded.sessions,
         last_active_at = excluded.last_active_at`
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
    .bind(payload.fileId, twoHour, payload.activeMs, sessionInc, now);

  return { upsertDaily, upsertHourly };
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

  const nowDate = new Date();
  const day = todayIST(nowDate);
  const hour = hourBucketIso(nowDate);
  const now = nowIso(nowDate);
  const pv = payload.isPageView ? 1 : 0;
  const entry = payload.isEntrySession ? 1 : 0;
  const scrolled50 = payload.isPageView && payload.scrollPct >= 50 ? 1 : 0;
  const scrollPct = payload.isPageView ? payload.scrollPct : 0;
  const searches = payload.searchTerms.length;
  const device = classifyDeviceType(userAgent);
  const country = readCountry(request);
  const isLightweight = payload.isCheckpoint === true && pv === 0 && entry === 0 && searches === 0 && payload.resourceOpens === 0 && payload.outboundClicks === 0;

  const upsertHourly = db
    .prepare(
      `INSERT INTO site_hourly_stats
         (hour, page_views, sessions, bounce_sessions, active_ms, resource_opens, searches, outbound_clicks, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (hour) DO UPDATE SET
         page_views = site_hourly_stats.page_views + excluded.page_views,
         sessions = site_hourly_stats.sessions + excluded.sessions,
         bounce_sessions = site_hourly_stats.bounce_sessions + excluded.bounce_sessions,
         active_ms = site_hourly_stats.active_ms + excluded.active_ms,
         resource_opens = site_hourly_stats.resource_opens + excluded.resource_opens,
         searches = site_hourly_stats.searches + excluded.searches,
         outbound_clicks = site_hourly_stats.outbound_clicks + excluded.outbound_clicks,
         updated_at = excluded.updated_at`
    )
    .bind(
      hour,
      pv,
      entry,
      entry,
      payload.activeMs,
      payload.resourceOpens,
      searches,
      payload.outboundClicks,
      now
    );

  const bundledResourceTime = payload.resourceTime
    ? await buildResourceTimeStatements(db, payload.resourceTime, nowDate)
    : null;

  // Lightweight time-only checkpoint: updates only site_daily_stats + page_daily_engagement + site_hourly_stats
  // (plus bundled resource_daily_time / resource_hourly_time when present) so flushes stay lean.
  if (isLightweight) {
    const checkpointStatements: D1PreparedStatement[] = [];
    if (payload.activeMs > 0) {
      checkpointStatements.push(
        db
          .prepare(
            `INSERT INTO site_daily_stats (day, active_ms, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT (day) DO UPDATE SET
               active_ms = site_daily_stats.active_ms + excluded.active_ms,
               updated_at = excluded.updated_at`
          )
          .bind(day, payload.activeMs, now),
        db
          .prepare(
            `INSERT INTO page_daily_engagement (day, path, section, active_ms)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (day, path) DO UPDATE SET
               active_ms = page_daily_engagement.active_ms + excluded.active_ms`
          )
          .bind(day, payload.path, payload.section, payload.activeMs),
      );
    }
    if (bundledResourceTime) {
      checkpointStatements.push(bundledResourceTime.upsertDaily);
    }
    const checkpointHourly: D1PreparedStatement[] = [];
    if (payload.activeMs > 0) {
      checkpointHourly.push(upsertHourly);
    }
    if (bundledResourceTime) {
      checkpointHourly.push(bundledResourceTime.upsertHourly);
    }
    if (checkpointStatements.length === 0) {
      return new Response(null, { status: 204 });
    }
    try {
      await db.batch([...checkpointStatements, ...checkpointHourly]);
    } catch {
      // Fallback if hourly rollup tables haven't been created yet.
      try {
        await db.batch(checkpointStatements);
      } catch (error) {
        console.error("[engagement] checkpoint batch failed", error);
      }
    }
    return new Response(null, { status: 204 });
  }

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
  const hourlyStatements: D1PreparedStatement[] = [upsertHourly];
  if (payload.isSecondPage) {
    const bounceDay = payload.entryDay ?? day;
    const bounceHour = payload.entryHour ?? hour;
    statements.push(
      db
        .prepare(
          `UPDATE site_daily_stats
           SET bounce_sessions = MAX(0, bounce_sessions - 1), updated_at = ?
           WHERE day = ?`
        )
        .bind(now, bounceDay)
    );
    if (payload.entryPath) {
      statements.push(
        db
          .prepare(
            `UPDATE page_daily_engagement
             SET bounce_sessions = MAX(0, bounce_sessions - 1)
             WHERE day = ? AND path = ?`
          )
          .bind(bounceDay, payload.entryPath)
      );
    }
    hourlyStatements.push(
      db
        .prepare(
          `UPDATE site_hourly_stats
           SET bounce_sessions = MAX(0, bounce_sessions - 1), updated_at = ?
           WHERE hour = ?`
        )
        .bind(now, bounceHour)
    );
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

  if (bundledResourceTime) {
    statements.push(bundledResourceTime.upsertDaily);
    hourlyStatements.push(bundledResourceTime.upsertHourly);
  }

  try {
    await db.batch([...statements, ...hourlyStatements]);
  } catch (error) {
    // Graceful fallback when hourly rollup tables haven't been migrated yet.
    try {
      await db.batch(statements);
    } catch (fallbackErr) {
      console.error("[engagement] beacon batch failed", error, fallbackErr);
    }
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

  const stmts = await buildResourceTimeStatements(db, payload, new Date());
  if (!stmts) {
    return new Response(null, { status: 204 });
  }

  try {
    await db.batch([stmts.upsertDaily, stmts.upsertHourly]);
  } catch (error) {
    // Graceful fallback if resource_hourly_time hasn't been created yet.
    try {
      await stmts.upsertDaily.run();
    } catch (dailyError) {
      console.error("[resource-time] beacon write failed", error, dailyError);
    }
  }

  return new Response(null, { status: 204 });
}

export type {
  AdminSiteEngagementResult,
  EngagementDailyPoint,
  EngagementDimensionRow,
  EngagementHourlyPoint,
  EngagementPageRow,
  EngagementPreviousSummary,
  EngagementSearchTermRow,
  EngagementSocialActions,
} from "./admin-engagement-server";

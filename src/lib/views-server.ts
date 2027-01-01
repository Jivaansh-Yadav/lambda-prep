import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { chunkArray, daysAgoIST, getDb, hourBucketIso, nowIso, placeholders, todayIST } from "./db";
import { parseFileIdBatch } from "./file-id-batch";
import { resolveFileMetadata } from "./resource-lookup-server";
import { RateLimiter } from "./rate-limit";
import { rateLimitKey } from "./client-ip";
import { isBotUserAgent } from "./engagement-metrics";

// ---------------------------------------------------------------------
// Resource file views: a lean aggregate counter per file (table:
// resource_views), incremented once per Resource Watch pane load — not a
// per-event log, matching the existing resource_ratings/resource_comments
// pattern of one small table per concern. There's no sign-in system in
// this app, so this is a simple "how many times was this file opened"
// counter, not a unique-visitor count; a viewer reloading the same file
// repeatedly increments it each time, same as a Drive view counter would.
// ---------------------------------------------------------------------

export type ResourceViewSummary = { count: number };

const VIEW_COUNT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const VIEW_COUNT_CACHE_MAX = 1000;
const viewCountCache = new Map<string, { count: number; expiresAt: number }>();

function getCachedViewCount(fileId: string): number | null {
  const hit = viewCountCache.get(fileId);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    viewCountCache.delete(fileId);
    return null;
  }
  return hit.count;
}

function setCachedViewCount(fileId: string, count: number): void {
  if (viewCountCache.size >= VIEW_COUNT_CACHE_MAX && !viewCountCache.has(fileId)) {
    const oldest = viewCountCache.keys().next().value;
    if (oldest !== undefined) viewCountCache.delete(oldest);
  }
  viewCountCache.set(fileId, { count, expiresAt: Date.now() + VIEW_COUNT_CACHE_TTL_MS });
}

/** Current lifetime count for one file (0 when unknown or unconfigured). Cached 1h in memory. */
async function readViewCount(fileId: string): Promise<number> {
  const cached = getCachedViewCount(fileId);
  if (cached !== null) return cached;
  const db = getDb();
  if (!db) return 0;
  try {
    const row = await db
      .prepare(`SELECT view_count FROM resource_views WHERE file_id = ?`)
      .bind(fileId)
      .first<{ view_count: number }>();
    const count = Number(row?.view_count ?? 0);
    setCachedViewCount(fileId, count);
    return count;
  } catch {
    return 0;
  }
}

/** Calendar day bucketing for Trending uses `todayIST()` / `daysAgoIST()` in
 * Asia/Kolkata so days roll over at midnight IST rather than midnight UTC. */

// View writes are anonymous and public, so they need a brake: one IP could
// otherwise inflate a file's counters (and its Trending rank) in a loop.
// Two buckets — per IP+file, and per IP across all files — because the first
// alone still lets one client walk the whole catalogue.
const VIEW_WINDOW_MS = 10 * 60 * 1000;
const MAX_VIEWS_PER_FILE = 30;
const MAX_VIEWS_PER_IP = 150;
const viewLimiter = new RateLimiter();

export type TrendingFile = {
  fileId: string;
  name: string;
  subject: string;
  source: "cisce" | "community";
  views: number;
};

/** Increments the view counter for a file and returns the new count, used
 * when the Resource Watch pane loads a file. Always resolves (never
 * throws) so a DB hiccup never blocks the viewer from seeing the file. */
export const recordResourceView = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown };
    if (typeof d?.fileId !== "string" || !d.fileId.trim()) throw new Error("Missing fileId");
    const fileId = d.fileId.trim();
    // Drive ids are 28-44 characters; anything wildly longer is not an id and
    // would only bloat the row. Provenance (class, subject, name) is *not*
    // accepted from the caller any more — it is resolved server-side from the
    // catalogue below, because those columns are rendered publicly (GH #1).
    if (fileId.length > 128) throw new Error("Invalid fileId");
    return { fileId };
  })
  .handler(async ({ data }): Promise<ResourceViewSummary> => {
    const db = getDb();
    if (!db) return { count: 0 };

    const metadata = await resolveFileMetadata(data.fileId);
    if (!metadata) return { count: 0 };

    // Ignore automated crawlers/previews so bots never consume D1 write quota
    // or skew Trending counts; return the real stored count read-only.
    let userAgent: string | undefined;
    try {
      userAgent = getRequestHeader("user-agent") ?? undefined;
    } catch {
      userAgent = undefined;
    }
    if (isBotUserAgent(userAgent)) {
      return { count: await readViewCount(data.fileId) };
    }

    const perFile = viewLimiter.hit(rateLimitKey("view", data.fileId), {
      max: MAX_VIEWS_PER_FILE,
      windowMs: VIEW_WINDOW_MS,
    });
    const perIp = viewLimiter.hit(rateLimitKey("view-ip"), {
      max: MAX_VIEWS_PER_IP,
      windowMs: VIEW_WINDOW_MS,
    });
    if (perFile.limited || perIp.limited) {
      // Over the limit: don't write, but still answer with the stored count so
      // a real viewer who simply reloaded does not see the badge drop to 0.
      return { count: await readViewCount(data.fileId) };
    }

    const nowDate = new Date();
    const now = nowIso(nowDate);
    const day = todayIST(nowDate);
    const hour = hourBucketIso(nowDate);
    const upsertLifetime = db
      .prepare(
        `INSERT INTO resource_views (file_id, view_count, last_viewed_at)
         VALUES (?, 1, ?)
         ON CONFLICT (file_id) DO UPDATE SET view_count = resource_views.view_count + 1, last_viewed_at = excluded.last_viewed_at
         RETURNING view_count`
      )
      .bind(data.fileId, now);
    const upsertDaily = db
      .prepare(
        `INSERT INTO resource_daily_views (file_id, day, view_count, class_slug, subject, source, file_name)
         VALUES (?, ?, 1, ?, ?, ?, ?)
         ON CONFLICT (file_id, day) DO UPDATE SET
           view_count = resource_daily_views.view_count + 1`
      )
      .bind(data.fileId, day, metadata.classSlug, metadata.subject, metadata.source, metadata.name);
    const upsertHourly = db
      .prepare(
        `INSERT INTO resource_hourly_views (file_id, hour, view_count)
         VALUES (?, ?, 1)
         ON CONFLICT (file_id, hour) DO UPDATE SET view_count = resource_hourly_views.view_count + 1`
      )
      .bind(data.fileId, hour);

    try {
      const [viewsResult] = await db.batch<{ view_count: number }>([
        upsertLifetime,
        upsertDaily,
        upsertHourly,
      ]);
      const nextCount = Number(viewsResult?.results[0]?.view_count ?? 0);
      setCachedViewCount(data.fileId, nextCount);
      return { count: nextCount };
    } catch (error) {
      // Fallback if resource_hourly_views hasn't been created in D1 yet.
      try {
        const [viewsResult] = await db.batch<{ view_count: number }>([upsertLifetime, upsertDaily]);
        const nextCount = Number(viewsResult?.results[0]?.view_count ?? 0);
        setCachedViewCount(data.fileId, nextCount);
        return { count: nextCount };
      } catch (dailyError) {
        // Trending is a nice-to-have; fall back to recording the lifetime counter alone
        // if the daily bucket write fails unexpectedly.
        console.error("[resource-views] batch write failed, retrying lifetime view only", error, dailyError);
        try {
          const row = await upsertLifetime.first<{ view_count: number }>();
          const nextCount = Number(row?.view_count ?? 0);
          setCachedViewCount(data.fileId, nextCount);
          return { count: nextCount };
        } catch (fallbackError) {
          console.error("[resource-views] failed to record view", fallbackError);
          return { count: 0 };
        }
      }
    }
  });

/** Widest window the Trending section will widen to. It starts with today
 * alone and, only while the list is still short of `limit`, keeps adding a
 * day — 1, 2, 3 ... 7 — so a quiet class borrows yesterday's traffic rather
 * than showing a one-line band. The step is capped at a week so the label
 * can never claim more than "the last 7 days". */
const TRENDING_MAX_DAYS = 7;
const TRENDING_DEFAULT_LIMIT = 5;
const TRENDING_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const TRENDING_CACHE_MAX = 100;
const trendingCache = new Map<string, { value: TrendingResult; expiresAt: number }>();

export type TrendingResult = {
  files: TrendingFile[];
  /** How many days the returned ranking actually covers (1 = today only). */
  days: number;
};

/** Top files opened in one class (optionally one subject), most-viewed first.
 *
 * The window widens until the list is full: today first, then the last 2
 * days, 3, and so on up to a week. Sums are per file across the window, so a
 * file opened on three separate days outranks one opened twice today. The
 * returned `days` tells the caller which label to use and whether to render
 * at all — an empty list means nothing in that class was opened in the past
 * week, and the section is genuinely absent rather than an empty shell. Rows
 * written before this feature (or from a viewer with no class context) don't
 * participate: they have no `class_slug`/`subject`, so they can neither be
 * ranked for a class nor deep-linked back into it. */
export const getTrendingFiles = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { classSlug?: unknown; subject?: unknown; limit?: unknown };
    if (typeof d?.classSlug !== "string" || !d.classSlug) throw new Error("Missing classSlug");
    const limit = typeof d.limit === "number" && Number.isFinite(d.limit)
      ? Math.min(Math.max(Math.trunc(d.limit), 1), 25)
      : TRENDING_DEFAULT_LIMIT;
    const subject = typeof d.subject === "string" && d.subject.trim() ? d.subject.trim().slice(0, 120) : null;
    return { classSlug: d.classSlug, subject, limit };
  })
  .handler(async ({ data }): Promise<TrendingResult> => {
    const db = getDb();
    if (!db) return { files: [], days: 1 };
    const today = todayIST();
    const cacheKey = `${today}|${data.classSlug}|${data.subject ?? ""}|${data.limit}`;
    const cached = trendingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    try {
      const cutoffDay = daysAgoIST(TRENDING_MAX_DAYS);
      const hasSubject = data.subject !== null;
      const subjectClause = hasSubject ? "AND subject = ?" : "";
      const bindParams = hasSubject
        ? [cutoffDay, data.classSlug, data.subject]
        : [cutoffDay, data.classSlug];

      type Row = {
        file_id: string;
        file_name: string | null;
        subject: string;
        source: string;
        day: string;
        view_count: number;
      };
      const result = await db
        .prepare(
          `SELECT file_id, file_name, subject, source, day, view_count
           FROM resource_daily_views
           WHERE day > ?
             AND class_slug = ?
             ${subjectClause}
             AND subject IS NOT NULL
             AND source IS NOT NULL`
        )
        .bind(...bindParams)
        .all<Row>();
      const all = result.results;
      if (all.length === 0) return { files: [], days: 1 };

      const DAY_MS = 86_400_000;
      const todayMs = Date.parse(`${today}T00:00:00Z`);
      const daysAgo = (day: string) => Math.round((todayMs - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);

      let files: TrendingFile[] = [];
      let days = 1;
      for (let window = 1; window <= TRENDING_MAX_DAYS; window += 1) {
        const totals = new Map<string, TrendingFile>();
        for (const row of all) {
          if (daysAgo(row.day) > window - 1) continue;
          const viewCount = Number(row.view_count);
          const seen = totals.get(row.file_id);
          if (seen) {
            seen.views += viewCount;
            continue;
          }
          totals.set(row.file_id, {
            fileId: row.file_id,
            name: row.file_name ?? "Untitled file",
            subject: row.subject,
            source: row.source === "cisce" ? ("cisce" as const) : ("community" as const),
            views: viewCount,
          });
        }
        files = [...totals.values()]
          .sort((a, b) => b.views - a.views || a.name.localeCompare(b.name))
          .slice(0, data.limit);
        days = window;
        if (files.length >= data.limit) break;
      }
      const value: TrendingResult = { files, days };
      if (trendingCache.size >= TRENDING_CACHE_MAX) {
        const oldestKey = trendingCache.keys().next().value;
        if (oldestKey !== undefined) trendingCache.delete(oldestKey);
      }
      trendingCache.set(cacheKey, { value, expiresAt: Date.now() + TRENDING_CACHE_TTL_MS });
      return value;
    } catch (error) {
      console.error("[resource-views] failed to load trending files", error);
      return { files: [], days: 1 };
    }
  });


/** Fetches the current view count for a single file, without incrementing
 * it — used to show the count before any increment happens, if ever
 * needed separately from recordResourceView's own return value. */
export const getResourceViewCount = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown };
    if (typeof d?.fileId !== "string" || !d.fileId) throw new Error("Missing fileId");
    return { fileId: d.fileId };
  })
  .handler(async ({ data }): Promise<ResourceViewSummary> => {
    return { count: await readViewCount(data.fileId) };
  });

/** Batch view-count lookup for a set of file ids, mirroring
 * getResourceRatingsBatch — served from 1-hour memory cache first so
 * repeated grid/sidebar loads avoid unnecessary D1 reads. */
export const getResourceViewsBatch = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileIds?: unknown };
    // Capped, de-duplicated and length-checked: see file-id-batch.ts.
    return { fileIds: parseFileIdBatch(d?.fileIds) };
  })
  .handler(async ({ data }): Promise<Record<string, number>> => {
    const db = getDb();
    if (!db || data.fileIds.length === 0) return {};
    const out: Record<string, number> = {};
    const missing: string[] = [];
    for (const id of data.fileIds) {
      const cached = getCachedViewCount(id);
      if (cached !== null) {
        if (cached > 0) out[id] = cached;
      } else {
        missing.push(id);
      }
    }
    for (const chunk of chunkArray(missing)) {
      const result = await db
        .prepare(
          `SELECT file_id, view_count FROM resource_views WHERE file_id IN (${placeholders(chunk.length)})`
        )
        .bind(...chunk)
        .all<{ file_id: string; view_count: number }>();
      const seen = new Set<string>();
      for (const row of result.results) {
        const count = Number(row.view_count);
        out[row.file_id] = count;
        setCachedViewCount(row.file_id, count);
        seen.add(row.file_id);
      }
      for (const id of chunk) {
        if (!seen.has(id)) setCachedViewCount(id, 0);
      }
    }
    return out;
  });

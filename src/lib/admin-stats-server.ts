import { createServerFn } from "@tanstack/react-start";
import { chunkArray, getDb, hourBucketIso, todayIST, twoHourBucketIso } from "./db";
import {
  ADMIN_DEFAULT_RANGE,
  analyticsDayBounds,
  isAnalyticsRange,
  isSubdayRange,
  resolveAnalyticsWindow,
  type AnalyticsRange,
} from "./admin-ranges";
import {
  getGithubIntegrationConfig,
  dispatchWorkflow,
  getWorkflowRunStatus,
  listWorkflowRuns,
  getActiveWorkflowRun,
  getLatestCommits,
  getWorkflowResourceCatalogue,
  getLatestCrawlReport,
  getCrawlScheduleInfo,
  type CrawlReport,
  type CrawlScheduleInfo,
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
import { classes } from "./lambda-prep";
import {
  getCatalogMd5Coverage,
  resolveFileByMetadataHint,
  resolveFileKeyMeta,
  resolveFileLocations,
  type CatalogMd5Coverage,
  type FileKeySource,
} from "./resource-lookup-server";
import { requirePasscode } from "./admin-auth-server";

export type TriggerDatasetUpdateResult =
  | { ok: true; runId: number; htmlUrl: string }
  | {
      ok: false;
      reason: string;
      activeRunId?: number;
      activeRunNumber?: number;
    };

export const triggerDatasetUpdate = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<TriggerDatasetUpdateResult> => {
    await requirePasscode();

    const config = await getGithubIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "GitHub integration isn't configured yet (missing github_integration row in Neon)." };
    }

    try {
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

export type AdminRatingRow = {
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  keySource?: FileKeySource;
  altKey?: string | null;
  duplicateCount?: number;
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
  keySource?: FileKeySource;
  altKey?: string | null;
  duplicateCount?: number;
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
  keySource?: FileKeySource;
  altKey?: string | null;
  duplicateCount?: number;
  driveUrl: string;
  viewCount: number;
  allTimeViewCount: number;
  lastViewedOn: string;
  lastViewedAt: string | null;
};

export type AdminShareRow = {
  fileId: string;
  fileName: string;
  classLabel: string;
  classSlug?: string | null;
  subject?: string | null;
  md5Checksum?: string | null;
  keySource?: FileKeySource;
  altKey?: string | null;
  duplicateCount?: number;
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
  keySource?: FileKeySource;
  altKey?: string | null;
  duplicateCount?: number;
  driveUrl: string;
  activeMs: number;
  sessions: number;
  avgActiveMs: number;
  lastActiveOn: string;
  lastActiveAt: string | null;
};

export type ResourceTimeTwoHourPoint = {
  bucket: string;
  activeMs: number;
  sessions: number;
};

export type AdminResourceStatsResult =
  | {
      configured: true;
      range: AnalyticsRange;
      ratings: AdminRatingRow[];
      comments: AdminCommentRow[];
      views: AdminViewRow[];
      shares: AdminShareRow[];
      time: AdminResourceTimeRow[];
      /** Aggregated 2-hour reading-time frames (UTC even-hour starts, rendered in IST). */
      timeSeries2h: ResourceTimeTwoHourPoint[];
      allTimeFileCounts: Record<"ratings" | "comments" | "views" | "shares" | "time", number>;
    }
  | { configured: false; reason: string };

const COMMENT_ROW_LIMIT = 200;
const ADMIN_ALL_TIME_VIEWS_TTL_MS = 5 * 60 * 1000;
const ADMIN_ROLLUP_COUNTS_TTL_MS = 10 * 60 * 1000;

let adminAllTimeViewsCache: {
  value: Map<string, { count: number; lastViewedAt: string | null }>;
  expiresAt: number;
} | null = null;
let adminTimeFilesCountCache: { value: number; expiresAt: number } | null = null;
let adminAllTimeRowCache: {
  value: { ratings: number; comments: number; views: number; shares: number };
  expiresAt: number;
} | null = null;

function driveFileUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

export const getAdminResourceStats = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    if (d.from !== undefined && typeof d.from !== "string") throw new Error("Invalid start date");
    if (d.to !== undefined && typeof d.to !== "string") throw new Error("Invalid end date");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    const from = d.from as string | undefined;
    const to = d.to as string | undefined;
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
      let allTimeViews: Map<string, { count: number; lastViewedAt: string | null }>;
      if (adminAllTimeViewsCache && adminAllTimeViewsCache.expiresAt > Date.now()) {
        allTimeViews = adminAllTimeViewsCache.value;
      } else {
        const allTimeViewResult = await db
          .prepare(`SELECT file_id, view_count, last_viewed_at FROM resource_views`)
          .all<{ file_id: string; view_count: number; last_viewed_at: string | null }>();
        allTimeViews = new Map<string, { count: number; lastViewedAt: string | null }>(
          allTimeViewResult.results.map((r) => [
            r.file_id,
            { count: Number(r.view_count), lastViewedAt: r.last_viewed_at },
          ])
        );
        adminAllTimeViewsCache = { value: allTimeViews, expiresAt: Date.now() + ADMIN_ALL_TIME_VIEWS_TTL_MS };
      }
      const shareResult = await db
        .prepare(
          `SELECT file_id, share_count, last_shared_at
           FROM resource_shares
           WHERE last_shared_at >= ? AND last_shared_at < ?
           ORDER BY last_shared_at DESC`
        )
        .bind(since, until)
        .all<{ file_id: string; share_count: number; last_shared_at: string }>();

      let timeRowsRaw: Array<{
        file_id: string;
        active_ms: number;
        sessions: number;
        last_active_on: string;
        last_active_at: string | null;
      }> = [];
      let timeSeries2h: ResourceTimeTwoHourPoint[] = [];
      let allTimeTimeFiles = 0;
      try {
        if (useHourlyBuckets) {
          const sinceTwoHour = twoHourBucketIso(data.window.since);
          const untilTwoHour = twoHourBucketIso(data.window.until);
          const [hourlyTime, seriesRows] = await Promise.all([
            db
              .prepare(
                `SELECT file_id, SUM(active_ms) AS active_ms, SUM(sessions) AS sessions,
                        MAX(hour) AS last_hour, MAX(last_active_at) AS last_active_at
                 FROM resource_hourly_time
                 WHERE hour >= ? AND hour <= ?
                 GROUP BY file_id
                 ORDER BY active_ms DESC, last_active_at DESC`
              )
              .bind(sinceTwoHour, untilTwoHour)
              .all<{
                file_id: string;
                active_ms: number;
                sessions: number;
                last_hour: string;
                last_active_at: string | null;
              }>(),
            db
              .prepare(
                `SELECT hour, SUM(active_ms) AS active_ms, SUM(sessions) AS sessions
                 FROM resource_hourly_time
                 WHERE hour >= ? AND hour <= ?
                 GROUP BY hour
                 ORDER BY hour ASC`
              )
              .bind(sinceTwoHour, untilTwoHour)
              .all<{ hour: string; active_ms: number; sessions: number }>(),
          ]);
          timeRowsRaw = hourlyTime.results.map((r) => ({
            file_id: r.file_id,
            active_ms: Number(r.active_ms ?? 0),
            sessions: Number(r.sessions ?? 0),
            last_active_on: todayIST(new Date(r.last_hour)),
            last_active_at: r.last_active_at ?? null,
          }));

          // Fold legacy 1-hour rows + new 2-hour rows cleanly into even 2-hour UTC frames.
          const buckets = new Map<string, ResourceTimeTwoHourPoint>();
          for (const row of seriesRows.results) {
            const parsed = new Date(row.hour);
            if (Number.isNaN(parsed.getTime())) continue;
            const key = twoHourBucketIso(parsed);
            const cur = buckets.get(key) ?? { bucket: key, activeMs: 0, sessions: 0 };
            cur.activeMs += Number(row.active_ms ?? 0);
            cur.sessions += Number(row.sessions ?? 0);
            buckets.set(key, cur);
          }
          timeSeries2h = [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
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
        if (adminTimeFilesCountCache && adminTimeFilesCountCache.expiresAt > Date.now()) {
          allTimeTimeFiles = adminTimeFilesCountCache.value;
        } else {
          const timeCountRow = await db
            .prepare(`SELECT COUNT(DISTINCT file_id) AS count FROM resource_daily_time WHERE active_ms > 0`)
            .first<{ count?: number }>();
          allTimeTimeFiles = Number(timeCountRow?.count ?? 0);
          adminTimeFilesCountCache = {
            value: allTimeTimeFiles,
            expiresAt: Date.now() + ADMIN_ROLLUP_COUNTS_TTL_MS,
          };
        }
      } catch (timeError) {
        const msg = timeError instanceof Error ? timeError.message : String(timeError);
        if (!/no such table/i.test(msg)) {
          throw timeError;
        }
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

      const allFileIds = new Set<string>();
      for (const r of ratingResult.results) allFileIds.add(r.file_id);
      for (const r of commentResult.results) allFileIds.add(r.file_id);
      for (const r of viewRows) allFileIds.add(r.file_id);
      for (const r of shareResult.results) allFileIds.add(r.file_id);
      for (const r of timeRowsRaw) allFileIds.add(r.file_id);
      const locations = await resolveFileLocations([...allFileIds]);
      const unknownIds = [...allFileIds].filter((id) => !locations.get(id)?.classSlug);
      if (unknownIds.length > 0) {
        const savedMeta = new Map<
          string,
          { file_name: string | null; class_slug: string | null; subject: string | null; source: string | null }
        >();
        for (const chunk of chunkArray(unknownIds)) {
          const placeholders = chunk.map(() => "?").join(", ");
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
                .bind(...chunk)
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
        }
        const classBySlug = new Map<string, string>(classes.map((c) => [c.slug, `${c.board} Class ${c.grade}`]));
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

      const keyMetaById = new Map<string, { keySource: FileKeySource; altKey: string | null; duplicateCount: number }>();
      await Promise.all(
        Array.from(locations.keys()).map(async (id) => {
          keyMetaById.set(id, await resolveFileKeyMeta(id));
        }),
      );
      const getKeyMeta = (id: string) =>
        keyMetaById.get(id) ?? { keySource: "file_id" as FileKeySource, altKey: null, duplicateCount: 1 };

      const ratings: AdminRatingRow[] = ratingResult.results.map((r) => {
        const loc = locate(r.file_id);
        const km = getKeyMeta(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          keySource: km.keySource,
          altKey: km.altKey,
          duplicateCount: km.duplicateCount,
          driveUrl: driveFileUrl(r.file_id),
          average: Number(r.average),
          count: Number(r.count),
          lastRatedAt: r.last_rated_at,
        };
      });

      const comments: AdminCommentRow[] = commentResult.results.map((r) => {
        const loc = locate(r.file_id);
        const km = getKeyMeta(r.file_id);
        return {
          id: Number(r.id),
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          keySource: km.keySource,
          altKey: km.altKey,
          duplicateCount: km.duplicateCount,
          driveUrl: driveFileUrl(r.file_id),
          body: r.body,
          createdAt: r.created_at,
        };
      });

      const views: AdminViewRow[] = viewRows.map((r) => {
        const loc = locate(r.file_id);
        const km = getKeyMeta(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          keySource: km.keySource,
          altKey: km.altKey,
          duplicateCount: km.duplicateCount,
          driveUrl: driveFileUrl(r.file_id),
          viewCount: Number(r.view_count),
          allTimeViewCount: allTimeViews.get(r.file_id)?.count ?? Number(r.view_count),
          lastViewedOn: r.last_day,
          lastViewedAt: allTimeViews.get(r.file_id)?.lastViewedAt ?? null,
        };
      });

      const shares: AdminShareRow[] = shareResult.results.map((r) => {
        const loc = locate(r.file_id);
        const km = getKeyMeta(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          keySource: km.keySource,
          altKey: km.altKey,
          duplicateCount: km.duplicateCount,
          driveUrl: driveFileUrl(r.file_id),
          shareCount: Number(r.share_count),
          lastSharedAt: r.last_shared_at,
        };
      });

      const time: AdminResourceTimeRow[] = timeRowsRaw.map((r) => {
        const loc = locate(r.file_id);
        const km = getKeyMeta(r.file_id);
        return {
          fileId: r.file_id,
          fileName: loc.name,
          classLabel: loc.classLabel,
          classSlug: loc.classSlug,
          subject: loc.subject,
          md5Checksum: loc.md5Checksum ?? null,
          keySource: km.keySource,
          altKey: km.altKey,
          duplicateCount: km.duplicateCount,
          driveUrl: driveFileUrl(r.file_id),
          activeMs: r.active_ms,
          sessions: r.sessions,
          avgActiveMs: r.sessions > 0 ? Math.round(r.active_ms / r.sessions) : r.active_ms,
          lastActiveOn: r.last_active_on,
          lastActiveAt: r.last_active_at,
        };
      });

      let allTimeCounts: { ratings: number; comments: number; views: number; shares: number };
      if (adminAllTimeRowCache && adminAllTimeRowCache.expiresAt > Date.now()) {
        allTimeCounts = adminAllTimeRowCache.value;
      } else {
        const allTimeRow = await db
          .prepare(
            `SELECT
               (SELECT COUNT(DISTINCT file_id) FROM resource_ratings) AS ratings,
               (SELECT COUNT(DISTINCT file_id) FROM resource_comments) AS comments,
               (SELECT COUNT(*) FROM resource_views WHERE view_count > 0) AS views,
               (SELECT COUNT(*) FROM resource_shares WHERE share_count > 0) AS shares`
          )
          .first<{ ratings?: number; comments?: number; views?: number; shares?: number }>();
        allTimeCounts = {
          ratings: Number(allTimeRow?.ratings ?? 0),
          comments: Number(allTimeRow?.comments ?? 0),
          views: Number(allTimeRow?.views ?? 0),
          shares: Number(allTimeRow?.shares ?? 0),
        };
        adminAllTimeRowCache = {
          value: allTimeCounts,
          expiresAt: Date.now() + ADMIN_ROLLUP_COUNTS_TTL_MS,
        };
      }
      const allTimeFileCounts: Record<"ratings" | "comments" | "views" | "shares" | "time", number> = {
        ...allTimeCounts,
        time: allTimeTimeFiles,
      };

      return { configured: true, range: data.range, ratings, comments, views, shares, time, timeSeries2h, allTimeFileCounts };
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
      active: WorkflowRunStatus | null;
      latest: WorkflowRunStatus | null;
      history: WorkflowRunSummary[];
      repo: string;
      workflowFile: string;
      ref: string;
      md5Coverage: CatalogMd5Coverage;
      crawlReport: CrawlReport | null;
      schedule: CrawlScheduleInfo | null;
    }
  | { ok: false; reason: string; md5Coverage: CatalogMd5Coverage };

export const getDatasetUpdateOverview = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<DatasetUpdateOverviewResult> => {
    await requirePasscode();

    const md5Coverage = await getCatalogMd5Coverage();
    const config = await getGithubIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "GitHub integration isn't configured yet.", md5Coverage };
    }

    try {
      const [history, crawlReport] = await Promise.all([
        listWorkflowRuns(config, 10),
        getLatestCrawlReport(config).catch(() => null),
      ]);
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
          crawlReport,
          schedule: null,
        };
      }

      const activeRow =
        history.find((run) => run.status === "queued" || run.status === "in_progress") ?? null;

      const [latest, schedule] = await Promise.all([
        getWorkflowRunStatus(config, newest.runId),
        getCrawlScheduleInfo(config, history).catch(() => null),
      ]);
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
        crawlReport,
        schedule,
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

export type AdminLatestCommitResult =
  | { ok: true; commit: LatestCommit; commits: LatestCommit[] }
  | { ok: false; reason: string };

export const getAdminLatestCommit = createServerFn({ method: "POST" })
  .validator(() => ({}))
  .handler(async (): Promise<AdminLatestCommitResult> => {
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

import { createServerFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';
import { isBotUserAgent } from './engagement-metrics';
import { rateLimitKey } from './client-ip';
import type { ResourceComment } from './comments-server';
import { getDb, hourBucketIso, nowIso, todayIST } from './db';
import { isKnownFileId, resolveFileMetadata } from './resource-lookup-server';
import { RateLimiter } from './rate-limit';
import type { ResourceRatingSummary } from './ratings-server';

const MAX_FILE_ID_LEN = 128;
const PUBLIC_COMMENT_LIMIT = 50;
const VIEW_WINDOW_MS = 10 * 60 * 1000;
const MAX_VIEWS_PER_FILE = 4;
const MAX_VIEWS_PER_IP = 60;
const viewLimiter = new RateLimiter();

export interface ResourceWatchBundle {
  views: number;
  rating: ResourceRatingSummary;
  shares: number;
  bookmarks: { saves: number; unsaves: number };
  comments: ResourceComment[];
  commentsOk: boolean;
}

const EMPTY_BUNDLE: ResourceWatchBundle = {
  views: 0,
  rating: { average: null, count: 0, myRating: null },
  shares: 0,
  bookmarks: { saves: 0, unsaves: 0 },
  comments: [],
  commentsOk: true,
};

async function readViewCount(db: D1Database, fileId: string): Promise<number> {
  try {
    const row = await db
      .prepare('SELECT view_count FROM resource_views WHERE file_id = ? LIMIT 1')
      .bind(fileId)
      .first<{ view_count: number }>();
    return Number(row?.view_count ?? 0);
  } catch {
    return 0;
  }
}

async function maybeRecordView(
  db: D1Database,
  fileId: string,
): Promise<number> {
  const metadata = await resolveFileMetadata(fileId);
  if (!metadata) return 0;

  let userAgent: string | undefined;
  try {
    userAgent = getRequestHeader('user-agent') ?? undefined;
  } catch {
    userAgent = undefined;
  }
  if (isBotUserAgent(userAgent)) {
    return readViewCount(db, fileId);
  }

  const perFile = viewLimiter.hit(rateLimitKey('view', fileId), {
    max: MAX_VIEWS_PER_FILE,
    windowMs: VIEW_WINDOW_MS,
  });
  const perIp = viewLimiter.hit(rateLimitKey('view-ip'), {
    max: MAX_VIEWS_PER_IP,
    windowMs: VIEW_WINDOW_MS,
  });
  if (perFile.limited || perIp.limited) {
    return readViewCount(db, fileId);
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
       RETURNING view_count`,
    )
    .bind(fileId, now);
  const upsertDaily = db
    .prepare(
      `INSERT INTO resource_daily_views (file_id, day, view_count, class_slug, subject, source, file_name)
       VALUES (?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT (file_id, day) DO UPDATE SET
         view_count = resource_daily_views.view_count + 1`,
    )
    .bind(fileId, day, metadata.classSlug, metadata.subject, metadata.source, metadata.name);
  const upsertHourly = db
    .prepare(
      `INSERT INTO resource_hourly_views (file_id, hour, view_count)
       VALUES (?, ?, 1)
       ON CONFLICT (file_id, hour) DO UPDATE SET view_count = resource_hourly_views.view_count + 1`,
    )
    .bind(fileId, hour);

  try {
    const [viewsResult] = await db.batch<{ view_count: number }>([
      upsertLifetime,
      upsertDaily,
      upsertHourly,
    ]);
    return Number(viewsResult?.results[0]?.view_count ?? 0);
  } catch {
    try {
      const [viewsResult] = await db.batch<{ view_count: number }>([
        upsertLifetime,
        upsertDaily,
      ]);
      return Number(viewsResult?.results[0]?.view_count ?? 0);
    } catch {
      try {
        const row = await upsertLifetime.first<{ view_count: number }>();
        return Number(row?.view_count ?? 0);
      } catch {
        return readViewCount(db, fileId);
      }
    }
  }
}

async function readRatingSummary(
  db: D1Database,
  fileId: string,
  voterId?: string,
): Promise<ResourceRatingSummary> {
  try {
    const aggRow = await db
      .prepare(
        `SELECT COUNT(*) AS count, AVG(rating) AS average
         FROM resource_ratings
         WHERE file_id = ?`,
      )
      .bind(fileId)
      .first<{ count: number; average: number | null }>();
    const count = Number(aggRow?.count ?? 0);
    const average =
      count > 0 && aggRow?.average !== null && aggRow?.average !== undefined
        ? Number(aggRow.average)
        : null;

    let myRating: number | null = null;
    if (voterId) {
      const mine = await db
        .prepare(
          'SELECT rating FROM resource_ratings WHERE file_id = ? AND voter_id = ? LIMIT 1',
        )
        .bind(fileId, voterId)
        .first<{ rating: number }>();
      myRating =
        mine?.rating !== undefined && mine?.rating !== null
          ? Number(mine.rating)
          : null;
    }

    return { average, count, myRating };
  } catch {
    return { average: null, count: 0, myRating: null };
  }
}

async function readShareCount(db: D1Database, fileId: string): Promise<number> {
  try {
    const row = await db
      .prepare('SELECT share_count FROM resource_shares WHERE file_id = ? LIMIT 1')
      .bind(fileId)
      .first<{ share_count: number }>();
    return Number(row?.share_count ?? 0);
  } catch {
    return 0;
  }
}

async function readBookmarkCounts(
  db: D1Database,
  fileId: string,
): Promise<{ saves: number; unsaves: number }> {
  try {
    const row = await db
      .prepare(
        'SELECT save_count, unsave_count FROM resource_bookmarks WHERE file_id = ? LIMIT 1',
      )
      .bind(fileId)
      .first<{ save_count: number; unsave_count: number }>();
    return {
      saves: Number(row?.save_count ?? 0),
      unsaves: Number(row?.unsave_count ?? 0),
    };
  } catch {
    return { saves: 0, unsaves: 0 };
  }
}

async function readComments(
  db: D1Database,
  fileId: string,
): Promise<{ ok: boolean; comments: ResourceComment[] }> {
  try {
    const result = await db
      .prepare(
        `SELECT id, body, created_at
         FROM resource_comments
         WHERE file_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .bind(fileId, PUBLIC_COMMENT_LIMIT)
      .all<{ id: string | number; body: string; created_at: string }>();
    return {
      ok: true,
      comments: result.results.map((r) => ({
        id: Number(r.id),
        body: r.body,
        createdAt: r.created_at,
      })),
    };
  } catch {
    return { ok: false, comments: [] };
  }
}

/**
 * Fetches views, ratings, shares, bookmarks, and comments for one resource
 * in a **single** HTTP RPC call (optionally recording a view on open).
 */
export const getResourceWatchBundle = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = data as {
      fileId?: unknown;
      voterId?: unknown;
      recordView?: unknown;
    };
    const fileId = typeof d?.fileId === 'string' ? d.fileId.trim() : '';
    if (!fileId || fileId.length > MAX_FILE_ID_LEN) {
      throw new Error('Invalid fileId');
    }
    const voterId =
      typeof d?.voterId === 'string' && d.voterId.trim()
        ? d.voterId.trim().slice(0, 128)
        : undefined;
    const recordView = Boolean(d?.recordView);
    return { fileId, voterId, recordView };
  })
  .handler(async ({ data }): Promise<ResourceWatchBundle> => {
    const db = getDb();
    if (!db) return EMPTY_BUNDLE;

    const known = await isKnownFileId(data.fileId);
    if (!known) return EMPTY_BUNDLE;

    const [views, rating, shares, bookmarks, commentsRes] = await Promise.all([
      data.recordView
        ? maybeRecordView(db, data.fileId)
        : readViewCount(db, data.fileId),
      readRatingSummary(db, data.fileId, data.voterId),
      readShareCount(db, data.fileId),
      readBookmarkCounts(db, data.fileId),
      readComments(db, data.fileId),
    ]);

    return {
      views,
      rating,
      shares,
      bookmarks,
      comments: commentsRes.comments,
      commentsOk: commentsRes.ok,
    };
  });

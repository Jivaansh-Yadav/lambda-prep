import { createServerFn } from '@tanstack/react-start';
import { chunkArray, getDb, nowIso, placeholders, todayIST } from './db';
import { parseFileIdBatch } from './file-id-batch';
import { isKnownFileId } from './resource-lookup-server';
import { RateLimiter } from './rate-limit';
import { rateLimitKey } from './client-ip';

// ---------------------------------------------------------------------
// Privacy-safe aggregate bookmark analytics stored in Cloudflare D1:
//   - resource_bookmarks: per-file save/unsave counters (like resource_shares)
//   - bookmark_daily_stats: daily IST rollup of bookmark actions
// Zero personal data or per-user bookmark lists are stored server-side.
// ---------------------------------------------------------------------

export const BOOKMARK_EVENTS = [
  'save',
  'unsave',
  'label_create',
  'share_export',
  'share_import',
  'backup_export',
  'backup_import',
] as const;
export type BookmarkEventType = (typeof BOOKMARK_EVENTS)[number];

const EVENT_WINDOW_MS = 10 * 60 * 1000;
const MAX_EVENTS_PER_IP = 160;
const bookmarkLimiter = new RateLimiter();

function isBookmarkEvent(value: unknown): value is BookmarkEventType {
  return (
    typeof value === 'string' &&
    (BOOKMARK_EVENTS as readonly string[]).includes(value)
  );
}

/**
 * Records a lightweight aggregate bookmark analytics event in D1.
 * Always resolves (never throws) so a DB hiccup or un-applied migration
 * never interrupts saving, labeling, or importing bookmarks locally.
 */
export const recordBookmarkEvent = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { event?: unknown; fileId?: unknown };
    if (!isBookmarkEvent(d.event)) throw new Error('Invalid bookmark event');
    const fileId =
      typeof d.fileId === 'string' && d.fileId.trim()
        ? d.fileId.trim().slice(0, 128)
        : undefined;
    return { event: d.event, fileId };
  })
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const db = getDb();
    if (!db) return { ok: false };

    const perIp = bookmarkLimiter.hit(rateLimitKey('bookmark-ip'), {
      max: MAX_EVENTS_PER_IP,
      windowMs: EVENT_WINDOW_MS,
    });
    if (perIp.limited) return { ok: false };

    const now = nowIso();
    const day = todayIST();

    const saveDelta = data.event === 'save' ? 1 : 0;
    const unsaveDelta = data.event === 'unsave' ? 1 : 0;
    const labelDelta = data.event === 'label_create' ? 1 : 0;
    const shareDelta = data.event === 'share_export' || data.event === 'backup_export' ? 1 : 0;
    const importDelta = data.event === 'share_import' || data.event === 'backup_import' ? 1 : 0;

    try {
      const statements = [
        db
          .prepare(
            `INSERT INTO bookmark_daily_stats
               (day, saves, unsaves, labels_created, share_links_created, imports, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (day) DO UPDATE SET
               saves = bookmark_daily_stats.saves + excluded.saves,
               unsaves = bookmark_daily_stats.unsaves + excluded.unsaves,
               labels_created = bookmark_daily_stats.labels_created + excluded.labels_created,
               share_links_created = bookmark_daily_stats.share_links_created + excluded.share_links_created,
               imports = bookmark_daily_stats.imports + excluded.imports,
               updated_at = excluded.updated_at`,
          )
          .bind(day, saveDelta, unsaveDelta, labelDelta, shareDelta, importDelta, now),
      ];

      if (data.fileId && (data.event === 'save' || data.event === 'unsave')) {
        const known = await isKnownFileId(data.fileId);
        if (known) {
          statements.push(
            db
              .prepare(
                `INSERT INTO resource_bookmarks (file_id, save_count, unsave_count, last_bookmarked_at)
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT (file_id) DO UPDATE SET
                   save_count = resource_bookmarks.save_count + excluded.save_count,
                   unsave_count = resource_bookmarks.unsave_count + excluded.unsave_count,
                   last_bookmarked_at = excluded.last_bookmarked_at`,
              )
              .bind(data.fileId, saveDelta, unsaveDelta, now),
          );
        }
      }

      await db.batch(statements);
      return { ok: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!/no such table/i.test(msg)) {
        console.error('[bookmarks-analytics] failed to record event', error);
      }
      return { ok: false };
    }
  });

/** Batch lookup of net bookmark counts per file ID. Missing IDs have 0. */
export const getResourceBookmarksBatch = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = data as { fileIds?: unknown };
    return { fileIds: parseFileIdBatch(d?.fileIds) };
  })
  .handler(async ({ data }): Promise<Record<string, { saves: number; unsaves: number }>> => {
    const db = getDb();
    if (!db || data.fileIds.length === 0) return {};
    const out: Record<string, { saves: number; unsaves: number }> = {};
    try {
      for (const chunk of chunkArray(data.fileIds)) {
        const result = await db
          .prepare(
            `SELECT file_id, save_count, unsave_count
             FROM resource_bookmarks
             WHERE file_id IN (${placeholders(chunk.length)})`,
          )
          .bind(...chunk)
          .all<{ file_id: string; save_count: number; unsave_count: number }>();
        for (const row of result.results) {
          out[row.file_id] = {
            saves: Number(row.save_count ?? 0),
            unsaves: Number(row.unsave_count ?? 0),
          };
        }
      }
    } catch {
      // Gracefully return empty if migration hasn't been applied yet.
    }
    return out;
  });

/** Fire-and-forget client helper for reporting bookmark analytics without blocking UX. */
export function trackBookmarkAnalytics(event: BookmarkEventType, fileId?: string): void {
  if (typeof window === 'undefined') return;
  void recordBookmarkEvent({ data: { event, fileId } }).catch(() => {
    // Analytics failure must never interrupt local bookmarks.
  });
}

import { createServerFn } from "@tanstack/react-start";
import { chunkArray, getDb, nowIso, placeholders } from "./db";
import { parseFileIdBatch } from "./file-id-batch";
import { isKnownFileId } from "./resource-lookup-server";
import { RateLimiter } from "./rate-limit";
import { rateLimitKey } from "./client-ip";

// ---------------------------------------------------------------------
// Resource file shares: a lean aggregate counter per file (table:
// resource_shares), incremented whenever a viewer completes a share
// action from the Resource Watch pane's ShareWidget — copying the link,
// opening a WhatsApp/Discord/Telegram/Reddit/email/SMS target, or using
// the native share sheet. Same "one counter row per file" shape as
// resource_views/resource_ratings, not a per-event log.
// ---------------------------------------------------------------------

export type ResourceShareSummary = { count: number };

// A share is a user action, not a page view: a handful per file per window is
// generous, and the per-IP cap stops one client from walking the catalogue.
const SHARE_WINDOW_MS = 10 * 60 * 1000;
const MAX_SHARES_PER_FILE = 20;
const MAX_SHARES_PER_IP = 100;
const shareLimiter = new RateLimiter();

/** Increments the share counter for a file and returns the new count.
 * Always resolves (never throws) so a DB hiccup never blocks the actual
 * share action the viewer just performed. */
export const recordResourceShare = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown };
    if (typeof d?.fileId !== "string" || !d.fileId.trim()) throw new Error("Missing fileId");
    const fileId = d.fileId.trim();
    if (fileId.length > 128) throw new Error("Invalid fileId");
    return { fileId };
  })
  .handler(async ({ data }): Promise<ResourceShareSummary> => {
    const db = getDb();
    if (!db) return { count: 0 };

    // A share for a file nobody can open is either a bug or an attempt to
    // inflate a counter (GH issue #1).
    if (!(await isKnownFileId(data.fileId))) return { count: 0 };

    const perFile = shareLimiter.hit(rateLimitKey("share", data.fileId), {
      max: MAX_SHARES_PER_FILE,
      windowMs: SHARE_WINDOW_MS,
    });
    const perIp = shareLimiter.hit(rateLimitKey("share-ip"), {
      max: MAX_SHARES_PER_IP,
      windowMs: SHARE_WINDOW_MS,
    });
    if (perFile.limited || perIp.limited) {
      const row = await db
        .prepare(`SELECT share_count FROM resource_shares WHERE file_id = ?`)
        .bind(data.fileId)
        .first<{ share_count: number }>()
        .catch(() => null);
      return { count: Number(row?.share_count ?? 0) };
    }

    try {
      const now = nowIso();
      const row = await db
        .prepare(
          `INSERT INTO resource_shares (file_id, share_count, last_shared_at)
           VALUES (?, 1, ?)
           ON CONFLICT (file_id) DO UPDATE SET share_count = resource_shares.share_count + 1, last_shared_at = excluded.last_shared_at
           RETURNING share_count`
        )
        .bind(data.fileId, now)
        .first<{ share_count: number }>();
      return { count: Number(row?.share_count ?? 0) };
    } catch (error) {
      console.error("[resource-shares] failed to record share", error);
      return { count: 0 };
    }
  });

/** Batch share-count lookup for a set of file ids. Missing ids simply
 * have 0 shares. */
export const getResourceSharesBatch = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileIds?: unknown };
    // Capped, de-duplicated and length-checked: see file-id-batch.ts.
    return { fileIds: parseFileIdBatch(d?.fileIds) };
  })
  .handler(async ({ data }): Promise<Record<string, number>> => {
    const db = getDb();
    if (!db || data.fileIds.length === 0) return {};
    const out: Record<string, number> = {};
    for (const chunk of chunkArray(data.fileIds)) {
      const result = await db
        .prepare(
          `SELECT file_id, share_count FROM resource_shares WHERE file_id IN (${placeholders(chunk.length)})`
        )
        .bind(...chunk)
        .all<{ file_id: string; share_count: number }>();
      for (const row of result.results) {
        out[row.file_id] = Number(row.share_count);
      }
    }
    return out;
  });

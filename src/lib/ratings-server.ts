import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { chunkArray, getDb, nowIso, placeholders } from "./db";
import { parseFileIdBatch } from "./file-id-batch";
import { isKnownFileId } from "./resource-lookup-server";

// ---------------------------------------------------------------------
// Resource file ratings: students can rate a resource file 1-5 stars from
// its detail pane in the Resource Watch modal. Only files that have
// actually received at least one rating ever get a row here — there's no
// bulk-seeded "0 ratings" row per file, so the table only grows with real
// activity (table: resource_ratings in the same Neon database as the rest
// of the admin integrations, see db.ts).
//
// There's no sign-in system in this app, so "one vote per student" is
// approximated with a random per-browser voter id generated client-side
// and persisted in localStorage (see use-resource-rating.ts) — not a
// strong identity guarantee, but enough to let a student see/update their
// own rating and to prevent trivial accidental double-submits from the
// same browser.
//
// Abuse protection (GH issue #6): submitResourceRating previously accepted
// any client-supplied voterId + fileId with no throttling and no check
// that fileId was a real file, which made it trivial to script thousands
// of fake votes (brigading) or pollute the table with junk fileIds. Two
// mitigations, same shape as the other public write endpoints
// (comments-server.ts, contact-server.ts, contribute-server.ts):
//   1. A light per-IP+voterId rate limit — not a hard security boundary
//      (in-memory, resets on deploy/restart, and a determined attacker can
//      rotate IPs), but it blunts naive scripted brigading from a single
//      source, which is the realistic threat here.
//   2. Reject any fileId that isn't found in the real resource dataset
//      (resolveFileLocation's index — the same data the public
//      Resources pages render from), so junk/made-up ids never
//      reach the table at all.
// ---------------------------------------------------------------------

const MAX_SUBMISSIONS = 10;
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const submissionsByKey = new Map<string, { count: number; windowStart: number }>();

function getClientIp(): string {
  try {
    return getRequestIP({ xForwardedFor: true }) ?? "unknown";
  } catch {
    return "unknown";
  }
}

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const rec = submissionsByKey.get(key);
  if (!rec || now - rec.windowStart > WINDOW_MS) {
    submissionsByKey.set(key, { count: 1, windowStart: now });
    return false;
  }
  rec.count += 1;
  return rec.count > MAX_SUBMISSIONS;
}

export type ResourceRatingSummary = {
  average: number | null;
  count: number;
  myRating: number | null;
};

const RATINGS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const RATINGS_ENTRY_CACHE_MAX = 1000;
const ratingSummaryCache = new Map<string, { average: number | null; count: number; expiresAt: number }>();

function getCachedRatingAgg(fileId: string): { average: number | null; count: number } | null {
  const hit = ratingSummaryCache.get(fileId);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    ratingSummaryCache.delete(fileId);
    return null;
  }
  return { average: hit.average, count: hit.count };
}

function setCachedRatingAgg(fileId: string, average: number | null, count: number): void {
  if (ratingSummaryCache.size >= RATINGS_ENTRY_CACHE_MAX && !ratingSummaryCache.has(fileId)) {
    const oldest = ratingSummaryCache.keys().next().value;
    if (oldest !== undefined) ratingSummaryCache.delete(oldest);
  }
  ratingSummaryCache.set(fileId, { average, count, expiresAt: Date.now() + RATINGS_CACHE_TTL_MS });
}

async function fetchSummary(fileId: string, voterId: string | undefined, bypassCache = false): Promise<ResourceRatingSummary> {
  const db = getDb();
  if (!db) return { average: null, count: 0, myRating: null };

  let agg = bypassCache ? null : getCachedRatingAgg(fileId);
  if (!agg && !bypassCache && ratingsIndexCache && ratingsIndexCache.expiresAt > Date.now()) {
    const idxEntry = ratingsIndexCache.value[fileId];
    agg = idxEntry ? { average: idxEntry.average, count: idxEntry.count } : { average: null, count: 0 };
    setCachedRatingAgg(fileId, agg.average, agg.count);
  }
  if (!agg) {
    const row = await db
      .prepare(`SELECT AVG(rating) AS average, COUNT(*) AS count FROM resource_ratings WHERE file_id = ?`)
      .bind(fileId)
      .first<{ average: number | null; count: number }>();
    agg = {
      average: row?.average !== undefined && row?.average !== null ? Number(row.average) : null,
      count: Number(row?.count ?? 0),
    };
    setCachedRatingAgg(fileId, agg.average, agg.count);
  }

  let myRating: number | null = null;
  if (voterId) {
    const mine = await db
      .prepare(`SELECT rating FROM resource_ratings WHERE file_id = ? AND voter_id = ? LIMIT 1`)
      .bind(fileId, voterId)
      .first<{ rating: number }>();
    myRating = mine?.rating !== undefined && mine?.rating !== null ? Number(mine.rating) : null;
  }

  return {
    average: agg.average,
    count: agg.count,
    myRating,
  };
}

/** Fetches the aggregate rating (average + count) for a single resource
 * file, plus the current voter's own rating if a voterId is supplied. */
export const getResourceRating = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown; voterId?: unknown };
    if (typeof d?.fileId !== "string" || !d.fileId) throw new Error("Missing fileId");
    if (d.voterId !== undefined && typeof d.voterId !== "string") throw new Error("Invalid voterId");
    return { fileId: d.fileId, voterId: d.voterId as string | undefined };
  })
  .handler(async ({ data }): Promise<ResourceRatingSummary> => {
    return fetchSummary(data.fileId, data.voterId);
  });

/** One file's aggregate rating, as it travels to the client in the index
 * below (no voter identity, so it's safe to serve to everyone). */
export type FileRatingEntry = { average: number; count: number };
export type FileRatingIndex = Record<string, FileRatingEntry>;

// Upper bound on how many rated files the index serves. Every entry is a
// file that has actually been rated at least once (no seeded 0-vote rows),
// so in practice this stays in the hundreds; the cap is just a guard
// against an unbounded payload if the table ever grows unexpectedly.
const MAX_INDEX_FILES = 5000;
const RATINGS_INDEX_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
let ratingsIndexCache: { value: FileRatingIndex; expiresAt: number } | null = null;

/** Every file that has at least one rating, keyed by Google Drive file id,
 * in a single round trip. This is what puts the rating badge on the file
 * grid: requesting ratings for the visible cards one batch at a time would
 * mean re-querying on every scroll/expand of a virtualized grid, whereas the
 * whole rated set is tiny (only rated files appear in it) and can be fetched
 * once per page load. Shaped like getResourceRatingsBatch's result so the
 * two are interchangeable on the client. Cached 1 hour per isolate to slash
 * repeated D1 full-table aggregation scans. */
export const getResourceRatingsIndex = createServerFn({ method: "POST" })
  .handler(async (): Promise<FileRatingIndex> => {
    const now = Date.now();
    if (ratingsIndexCache && ratingsIndexCache.expiresAt > now) {
      return ratingsIndexCache.value;
    }
    const db = getDb();
    if (!db) return {};
    const result = await db
      .prepare(
        `SELECT file_id, AVG(rating) AS average, COUNT(*) AS count
         FROM resource_ratings GROUP BY file_id ORDER BY count DESC LIMIT ?`
      )
      .bind(MAX_INDEX_FILES)
      .all<{ file_id: string; average: number; count: number }>();
    const out: FileRatingIndex = {};
    for (const row of result.results) {
      out[row.file_id] = { average: Number(row.average), count: Number(row.count) };
    }
    ratingsIndexCache = { value: out, expiresAt: now + RATINGS_INDEX_CACHE_TTL_MS };
    return out;
  });

/** Fetches aggregate ratings for a batch of file ids in one round trip —
 * used by the sidebar/file-grid views so each visible file can show its
 * rating without one request per card. Only returns rows for files that
 * actually have at least one rating; the caller treats a missing id as
 * "no ratings yet". */
export const getResourceRatingsBatch = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileIds?: unknown };
    // Capped, de-duplicated and length-checked: see file-id-batch.ts.
    return { fileIds: parseFileIdBatch(d?.fileIds) };
  })
  .handler(async ({ data }): Promise<Record<string, { average: number; count: number }>> => {
    const db = getDb();
    if (!db || data.fileIds.length === 0) return {};
    const out: Record<string, { average: number; count: number }> = {};
    if (ratingsIndexCache && ratingsIndexCache.expiresAt > Date.now()) {
      for (const id of data.fileIds) {
        const hit = ratingsIndexCache.value[id];
        if (hit) out[id] = hit;
      }
      return out;
    }
    const missing: string[] = [];
    for (const id of data.fileIds) {
      const cached = getCachedRatingAgg(id);
      if (cached) {
        if (cached.count > 0 && cached.average !== null) {
          out[id] = { average: cached.average, count: cached.count };
        }
      } else {
        missing.push(id);
      }
    }
    for (const chunk of chunkArray(missing)) {
      const result = await db
        .prepare(
          `SELECT file_id, AVG(rating) AS average, COUNT(*) AS count
           FROM resource_ratings WHERE file_id IN (${placeholders(chunk.length)}) GROUP BY file_id`
        )
        .bind(...chunk)
        .all<{ file_id: string; average: number; count: number }>();
      const seen = new Set<string>();
      for (const row of result.results) {
        const entry = { average: Number(row.average), count: Number(row.count) };
        out[row.file_id] = entry;
        setCachedRatingAgg(row.file_id, entry.average, entry.count);
        seen.add(row.file_id);
      }
      for (const id of chunk) {
        if (!seen.has(id)) setCachedRatingAgg(id, null, 0);
      }
    }
    return out;
  });

/** Upserts the current voter's 1-5 star rating for a file, then returns
 * the refreshed aggregate (so the UI can update in place without a
 * second round trip). Silently no-ops (returns the current aggregate
 * unchanged) when rate-limited or when fileId isn't a real resource,
 * rather than throwing — a dropped vote shouldn't surface as a visible
 * error to a well-behaved caller that's just unlucky with timing. */
export const submitResourceRating = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { fileId?: unknown; voterId?: unknown; rating?: unknown };
    if (typeof d?.fileId !== "string" || !d.fileId) throw new Error("Missing fileId");
    if (typeof d?.voterId !== "string" || !d.voterId) throw new Error("Missing voterId");
    if (typeof d?.rating !== "number" || !Number.isInteger(d.rating) || d.rating < 1 || d.rating > 5) {
      throw new Error("Rating must be an integer from 1 to 5");
    }
    return { fileId: d.fileId, voterId: d.voterId, rating: d.rating };
  })
  .handler(async ({ data }): Promise<ResourceRatingSummary> => {
    const db = getDb();
    if (!db) return { average: null, count: 0, myRating: null };

    if (isRateLimited(`${getClientIp()}:${data.voterId}`)) {
      return fetchSummary(data.fileId, data.voterId);
    }

    if (!(await isKnownFileId(data.fileId))) {
      return fetchSummary(data.fileId, data.voterId);
    }

    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO resource_ratings (file_id, voter_id, rating, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (file_id, voter_id)
         DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at`
      )
      .bind(data.fileId, data.voterId, data.rating, now, now)
      .run();

    ratingsIndexCache = null;
    ratingSummaryCache.delete(data.fileId);
    return fetchSummary(data.fileId, data.voterId, true);
  });

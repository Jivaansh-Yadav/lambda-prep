import type { AdminResourceStatsResult } from './admin-stats-server';
import { formatFileSize } from './format';
import { classes, SITE_URL } from './lambda-prep';
import {
  buildResourceShareUrl,
  getFileKind,
  getNormalizedItemMd5,
  type FileKind,
  type ResourceSearchHit,
  type SourceId,
} from './resources-data';

export type AdminSearchSortKey =
  | 'updated'
  | 'views'
  | 'rating'
  | 'size'
  | 'name'
  | 'shares'
  | 'comments';

export type AdminSearchSortDir = 'asc' | 'desc';

export interface AdminResourceSearchRow {
  id: string;
  name: string;
  kind: FileKind;
  source: SourceId;
  classSlug: string;
  classLabel: string;
  subject: string;
  folderPath: string[];
  sizeBytes: number;
  sizeLabel: string | null;
  md5Checksum: string | null;
  modifiedTime: string | null;
  modifiedMs: number;
  lambdaPath: string;
  lambdaUrl: string;
  driveUrl: string;
  views: number;
  allTimeViews: number;
  ratingAvg: number;
  ratingCount: number;
  comments: number;
  shares: number;
  activeMs: number;
}

const DRIVE_FILE_URL_PATTERNS: readonly RegExp[] = [
  /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/i,
  /docs\.google\.com\/(?:document|spreadsheets|presentation|drawings)\/d\/([A-Za-z0-9_-]{10,})/i,
  /drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})/i,
];

const MD5_EXACT_RE = /^[a-f0-9]{32}$/i;
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{18,64}$/;

/** Extracts a 32-character hex MD5 checksum if the query is one. */
export function extractMd5FromQuery(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  return MD5_EXACT_RE.test(cleaned) ? cleaned : null;
}

/** Extracts a Google Drive file ID from a full Drive/Docs URL or raw file ID. */
export function extractDriveFileIdFromQuery(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  for (const pattern of DRIVE_FILE_URL_PATTERNS) {
    const match = pattern.exec(cleaned);
    if (match?.[1]) return match[1];
  }
  if (!MD5_EXACT_RE.test(cleaned) && DRIVE_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return null;
}

function parseBytes(size: string | number | null | undefined): number {
  if (size === null || size === undefined || size === '') return 0;
  const n = typeof size === 'number' ? size : Number(size);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function buildClassLabelMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const c of classes) {
    map.set(c.slug, `${c.board} Class ${c.grade}`);
  }
  return map;
}

/** Combines full library catalog hits with D1 resource stats (views, ratings, comments, shares, time). */
export function buildAdminResourceSearchRows(
  hits: readonly ResourceSearchHit[],
  resourceStats?: AdminResourceStatsResult | null,
): AdminResourceSearchRow[] {
  const classLabels = buildClassLabelMap();

  const viewByKey = new Map<string, { views: number; allTimeViews: number }>();
  const ratingByKey = new Map<string, { avg: number; count: number }>();
  const commentCountByKey = new Map<string, number>();
  const shareByKey = new Map<string, number>();
  const timeByKey = new Map<string, number>();

  const registerKeys = (row: { fileId: string; md5Checksum?: string | null; altKey?: string | null }): string[] => {
    const keys = [row.fileId];
    const md5 = row.md5Checksum?.trim().toLowerCase();
    if (md5) keys.push(md5);
    if (row.altKey) keys.push(row.altKey.trim());
    return keys;
  };

  if (resourceStats?.configured) {
    for (const v of resourceStats.views) {
      for (const k of registerKeys(v)) {
        const cur = viewByKey.get(k);
        if (!cur || v.allTimeViewCount > cur.allTimeViews || v.viewCount > cur.views) {
          viewByKey.set(k, {
            views: Math.max(cur?.views ?? 0, v.viewCount),
            allTimeViews: Math.max(cur?.allTimeViews ?? 0, v.allTimeViewCount),
          });
        }
      }
    }
    for (const r of resourceStats.ratings) {
      for (const k of registerKeys(r)) {
        const cur = ratingByKey.get(k);
        if (!cur || r.count > cur.count) {
          ratingByKey.set(k, { avg: r.average, count: r.count });
        }
      }
    }
    for (const c of resourceStats.comments) {
      const seen = new Set(registerKeys(c));
      for (const k of seen) {
        commentCountByKey.set(k, (commentCountByKey.get(k) ?? 0) + 1);
      }
    }
    for (const s of resourceStats.shares) {
      for (const k of registerKeys(s)) {
        shareByKey.set(k, Math.max(shareByKey.get(k) ?? 0, s.shareCount));
      }
    }
    for (const t of resourceStats.time) {
      for (const k of registerKeys(t)) {
        timeByKey.set(k, Math.max(timeByKey.get(k) ?? 0, t.activeMs));
      }
    }
  }

  const pickStat = <T>(map: Map<string, T>, id: string, md5: string | null): T | undefined => {
    if (md5 && map.has(md5)) return map.get(md5);
    return map.get(id);
  };

  const rows: AdminResourceSearchRow[] = [];
  for (const hit of hits) {
    const source: SourceId = hit.source === 'cisce' ? 'cisce' : 'community';
    const sourcePath = source === 'cisce' ? '/resources/cisce' : '/resources/community';
    const md5 = getNormalizedItemMd5(hit.item);
    const sizeBytes = parseBytes(hit.item.size);
    const modifiedTime = hit.item.modifiedTime || hit.item.createdTime || null;
    const modifiedMs = modifiedTime ? Date.parse(modifiedTime) || 0 : 0;
    const lambdaUrl = buildResourceShareUrl({
      origin: SITE_URL,
      sourcePath,
      classSlug: hit.classSlug,
      subject: hit.subject,
      item: hit.item,
    });
    const lambdaPath = lambdaUrl.startsWith(SITE_URL) ? lambdaUrl.slice(SITE_URL.length) : lambdaUrl;
    const viewStat = pickStat(viewByKey, hit.item.id, md5);
    const ratingStat = pickStat(ratingByKey, hit.item.id, md5);

    rows.push({
      id: hit.item.id,
      name: hit.item.name,
      kind: getFileKind(hit.item.name),
      source,
      classSlug: hit.classSlug,
      classLabel: classLabels.get(hit.classSlug) ?? hit.classSlug,
      subject: hit.subject,
      folderPath: hit.folderPath ?? [],
      sizeBytes,
      sizeLabel: sizeBytes > 0 ? formatFileSize(sizeBytes) : null,
      md5Checksum: md5,
      modifiedTime,
      modifiedMs,
      lambdaPath,
      lambdaUrl,
      driveUrl: `https://drive.google.com/file/d/${encodeURIComponent(hit.item.id)}/view`,
      views: viewStat?.views ?? 0,
      allTimeViews: viewStat?.allTimeViews ?? 0,
      ratingAvg: ratingStat?.avg ?? 0,
      ratingCount: ratingStat?.count ?? 0,
      comments: pickStat(commentCountByKey, hit.item.id, md5) ?? 0,
      shares: pickStat(shareByKey, hit.item.id, md5) ?? 0,
      activeMs: pickStat(timeByKey, hit.item.id, md5) ?? 0,
    });
  }
  return rows;
}

export interface AdminResourceFilterParams {
  query: string;
  source: 'all' | SourceId;
  classSlug: string;
  sortBy: AdminSearchSortKey;
  sortDir: AdminSearchSortDir;
}

/** Filters rows by Drive link/ID, MD5 checksum, or multi-token text, then sorts cleanly. */
export function filterAndSortAdminResources(
  rows: readonly AdminResourceSearchRow[],
  params: AdminResourceFilterParams,
): { rows: AdminResourceSearchRow[]; matchedMode: 'drive-id' | 'md5' | 'text' | 'all' } {
  const rawQuery = params.query.trim();
  const detectedMd5 = rawQuery ? extractMd5FromQuery(rawQuery) : null;
  const detectedDriveId = rawQuery && !detectedMd5 ? extractDriveFileIdFromQuery(rawQuery) : null;
  const tokens =
    rawQuery && !detectedMd5 && !detectedDriveId
      ? rawQuery
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean)
      : [];

  const matchedMode: 'drive-id' | 'md5' | 'text' | 'all' = detectedDriveId
    ? 'drive-id'
    : detectedMd5
      ? 'md5'
      : tokens.length > 0
        ? 'text'
        : 'all';

  const filtered = rows.filter((row) => {
    if (params.source !== 'all' && row.source !== params.source) return false;
    if (params.classSlug !== 'all' && row.classSlug !== params.classSlug) return false;

    if (detectedMd5) {
      return row.md5Checksum === detectedMd5;
    }
    if (detectedDriveId) {
      const target = detectedDriveId.toLowerCase();
      return row.id.toLowerCase() === target || row.id.toLowerCase().includes(target);
    }
    if (tokens.length > 0) {
      const haystack = [
        row.name,
        row.subject,
        row.classLabel,
        row.classSlug,
        row.source,
        row.folderPath.join(' '),
        row.id,
        row.md5Checksum ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    }
    return true;
  });

  const dir = params.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    let diff = 0;
    switch (params.sortBy) {
      case 'name':
        diff = a.name.localeCompare(b.name);
        break;
      case 'size':
        diff = a.sizeBytes - b.sizeBytes;
        break;
      case 'views':
        diff = a.allTimeViews - b.allTimeViews || a.views - b.views;
        break;
      case 'rating':
        diff = a.ratingAvg - b.ratingAvg || a.ratingCount - b.ratingCount;
        break;
      case 'comments':
        diff = a.comments - b.comments;
        break;
      case 'shares':
        diff = a.shares - b.shares;
        break;
      case 'updated':
      default:
        diff = a.modifiedMs - b.modifiedMs;
        break;
    }
    if (diff !== 0) return diff * dir;
    return a.name.localeCompare(b.name);
  });

  return { rows: filtered, matchedMode };
}

/**
 * Pure classification & quota math for Cloudflare D1 usage analytics.
 * Zero I/O, zero DB writes — safe to unit test and reuse across admin UI.
 */

export const D1_FREE_DAILY_WRITES_LIMIT = 100_000;
export const D1_FREE_DAILY_READS_LIMIT = 5_000_000;

export type D1UsageCategoryKey =
  | 'views'
  | 'reading_time'
  | 'engagement'
  | 'dimensions'
  | 'search'
  | 'comments'
  | 'ratings'
  | 'shares'
  | 'bookmarks'
  | 'flicky_prompts'
  | 'streaks'
  | 'attribution'
  | 'moderation'
  | 'admin_cache'
  | 'other';

export interface D1UsageCategoryMeta {
  key: D1UsageCategoryKey;
  label: string;
  hint: string;
}

export const D1_CATEGORY_META: Record<D1UsageCategoryKey, D1UsageCategoryMeta> = {
  views: {
    key: 'views',
    label: 'Resource Views & Trending',
    hint: 'resource_views, resource_daily_views, resource_hourly_views',
  },
  reading_time: {
    key: 'reading_time',
    label: 'PDF Reading Time',
    hint: 'resource_daily_time, resource_hourly_time',
  },
  engagement: {
    key: 'engagement',
    label: 'Page & Site Engagement',
    hint: 'site_daily_stats, site_hourly_stats, page_daily_engagement',
  },
  dimensions: {
    key: 'dimensions',
    label: 'Devices, Countries & Referrers',
    hint: 'site_daily_dimensions',
  },
  search: {
    key: 'search',
    label: 'Search Queries',
    hint: 'search_daily_terms',
  },
  comments: {
    key: 'comments',
    label: 'Comments',
    hint: 'resource_comments',
  },
  ratings: {
    key: 'ratings',
    label: 'Ratings',
    hint: 'resource_ratings',
  },
  shares: {
    key: 'shares',
    label: 'Shares',
    hint: 'resource_shares',
  },
  bookmarks: {
    key: 'bookmarks',
    label: 'Bookmark Analytics',
    hint: 'resource_bookmarks, bookmark_daily_stats',
  },
  flicky_prompts: {
    key: 'flicky_prompts',
    label: 'Fliky Talkie Prompt Logs',
    hint: 'flicky_student_prompts',
  },
  streaks: {
    key: 'streaks',
    label: 'Study Streak Leaderboard',
    hint: 'student_streaks',
  },
  attribution: {
    key: 'attribution',
    label: 'Campaign & Outbound',
    hint: 'campaign_visits, outbound_clicks',
  },
  moderation: {
    key: 'moderation',
    label: 'Reports, Messages & Uploads',
    hint: 'resource_issues, contact_messages, resource_contributions',
  },
  admin_cache: {
    key: 'admin_cache',
    label: 'Admin Analytics Cache & Config',
    hint: 'cloudflare_*_cache, *_integration, schema_version',
  },
  other: {
    key: 'other',
    label: 'Other / System',
    hint: 'Schema checks, metadata, or unclassified SQL',
  },
};

export interface RawD1QueryMetric {
  query: string;
  count: number;
  rowsRead: number;
  rowsWritten: number;
}

export interface D1CategoryBreakdownRow {
  key: D1UsageCategoryKey;
  label: string;
  hint: string;
  queryCount: number;
  rowsRead: number;
  rowsWritten: number;
  readSharePct: number;
  writeSharePct: number;
  avgWritesPerCall: number;
  avgReadsPerCall: number;
}

export function classifyD1QueryCategory(sql: string): D1UsageCategoryKey {
  const normalized = sql.toLowerCase();
  if (/resource_daily_time|resource_hourly_time/.test(normalized)) return 'reading_time';
  if (/resource_views|resource_daily_views|resource_hourly_views/.test(normalized)) return 'views';
  if (/site_daily_stats|site_hourly_stats|page_daily_engagement/.test(normalized)) return 'engagement';
  if (/site_daily_dimensions/.test(normalized)) return 'dimensions';
  if (/search_daily_terms/.test(normalized)) return 'search';
  if (/resource_comments/.test(normalized)) return 'comments';
  if (/resource_ratings/.test(normalized)) return 'ratings';
  if (/resource_shares/.test(normalized)) return 'shares';
  if (/resource_bookmarks|bookmark_daily_stats/.test(normalized)) return 'bookmarks';
  if (/flicky_student_prompts/.test(normalized)) return 'flicky_prompts';
  if (/student_streaks/.test(normalized)) return 'streaks';
  if (/campaign_visits|outbound_clicks/.test(normalized)) return 'attribution';
  if (/resource_issues|contact_messages|resource_contributions/.test(normalized)) return 'moderation';
  if (/cloudflare_analytics_cache|cloudflare_rum_cache|drive_integration|github_integration|cloudflare_integration|schema_version/.test(normalized)) {
    return 'admin_cache';
  }
  return 'other';
}

export function aggregateD1QueriesByCategory(
  queries: readonly RawD1QueryMetric[],
): D1CategoryBreakdownRow[] {
  const map = new Map<
    D1UsageCategoryKey,
    { queryCount: number; rowsRead: number; rowsWritten: number }
  >();

  let totalRead = 0;
  let totalWritten = 0;

  for (const item of queries) {
    const key = classifyD1QueryCategory(item.query);
    const count = Math.max(0, Number(item.count) || 0);
    const rowsRead = Math.max(0, Number(item.rowsRead) || 0);
    const rowsWritten = Math.max(0, Number(item.rowsWritten) || 0);

    totalRead += rowsRead;
    totalWritten += rowsWritten;

    const existing = map.get(key);
    if (existing) {
      existing.queryCount += count;
      existing.rowsRead += rowsRead;
      existing.rowsWritten += rowsWritten;
    } else {
      map.set(key, { queryCount: count, rowsRead, rowsWritten });
    }
  }

  const rows: D1CategoryBreakdownRow[] = [];
  for (const [key, acc] of map.entries()) {
    const meta = D1_CATEGORY_META[key];
    rows.push({
      key,
      label: meta.label,
      hint: meta.hint,
      queryCount: acc.queryCount,
      rowsRead: acc.rowsRead,
      rowsWritten: acc.rowsWritten,
      readSharePct: totalRead > 0 ? Math.round((acc.rowsRead / totalRead) * 1000) / 10 : 0,
      writeSharePct: totalWritten > 0 ? Math.round((acc.rowsWritten / totalWritten) * 1000) / 10 : 0,
      avgWritesPerCall: acc.queryCount > 0 ? Math.round((acc.rowsWritten / acc.queryCount) * 100) / 100 : 0,
      avgReadsPerCall: acc.queryCount > 0 ? Math.round((acc.rowsRead / acc.queryCount) * 10) / 10 : 0,
    });
  }

  return rows.sort((a, b) => b.rowsWritten - a.rowsWritten || b.rowsRead - a.rowsRead);
}

/**
 * Computes next UTC midnight ISO timestamp and human countdown string for
 * Cloudflare D1's daily free-tier reset window (00:00:00 UTC).
 */
export function computeUtcResetInfo(now: Date = new Date()): {
  resetAtIso: string;
  countdownLabel: string;
  todayUtcDay: string;
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const todayUtcDay = now.toISOString().slice(0, 10);
  const nextResetMs = Date.UTC(year, month, day + 1, 0, 0, 0, 0);
  const remainingMs = Math.max(0, nextResetMs - now.getTime());
  const totalMinutes = Math.floor(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return {
    resetAtIso: new Date(nextResetMs).toISOString(),
    countdownLabel: `${hours}h ${minutes}m`,
    todayUtcDay,
  };
}

export function computeQuotaPct(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0;
  return Math.min(100, Math.round((Math.max(0, used) / limit) * 1000) / 10);
}

import { describe, expect, it } from 'vitest';
import {
  aggregateD1QueriesByCategory,
  classifyD1QueryCategory,
  computeQuotaPct,
  computeUtcResetInfo,
} from './d1-usage-categories';

describe('d1-usage-categories', () => {
  it('classifies real Cloudflare D1 queries accurately', () => {
    expect(
      classifyD1QueryCategory('SELECT file_id, file_name, subject FROM resource_daily_views WHERE day > ?'),
    ).toBe('views');
    expect(
      classifyD1QueryCategory('INSERT INTO resource_daily_time (file_id, day, active_ms) VALUES (?, ?, ?)'),
    ).toBe('reading_time');
    expect(
      classifyD1QueryCategory('INSERT INTO page_daily_engagement (day, path) VALUES (?, ?)'),
    ).toBe('engagement');
    expect(
      classifyD1QueryCategory('INSERT INTO site_daily_dimensions (day, dim_type) VALUES (?, ?)'),
    ).toBe('dimensions');
    expect(
      classifyD1QueryCategory('SELECT id, body FROM resource_comments WHERE file_id = ?'),
    ).toBe('comments');
    expect(
      classifyD1QueryCategory('SELECT payload FROM cloudflare_rum_cache WHERE range = ?'),
    ).toBe('admin_cache');
    expect(classifyD1QueryCategory('PRAGMA table_info(foo)')).toBe('other');
  });

  it('aggregates categories, computes shares, and sorts by rowsWritten descending', () => {
    const rows = aggregateD1QueriesByCategory([
      { query: 'INSERT INTO resource_daily_time VALUES (1)', count: 100, rowsRead: 200, rowsWritten: 220 },
      { query: 'INSERT INTO resource_hourly_time VALUES (1)', count: 100, rowsRead: 100, rowsWritten: 210 },
      { query: 'SELECT * FROM resource_daily_views', count: 10, rowsRead: 900, rowsWritten: 0 },
      { query: 'INSERT INTO page_daily_engagement VALUES (1)', count: 50, rowsRead: 50, rowsWritten: 150 },
    ]);

    expect(rows[0]?.key).toBe('reading_time');
    expect(rows[0]?.rowsWritten).toBe(430);
    expect(rows[0]?.avgWritesPerCall).toBe(2.15);
    expect(rows[0]?.writeSharePct).toBeCloseTo(74.1, 1);

    const viewsRow = rows.find((r) => r.key === 'views');
    expect(viewsRow?.rowsRead).toBe(900);
    expect(viewsRow?.avgReadsPerCall).toBe(90);
    expect(viewsRow?.readSharePct).toBe(72);
  });

  it('computes UTC midnight reset countdown and quota percentages', () => {
    const info = computeUtcResetInfo(new Date('2026-12-29T18:30:00.000Z'));
    expect(info.todayUtcDay).toBe('2026-12-29');
    expect(info.resetAtIso).toBe('2026-12-30T00:00:00.000Z');
    expect(info.countdownLabel).toBe('5h 30m');

    expect(computeQuotaPct(99_000, 100_000)).toBe(99);
    expect(computeQuotaPct(120_000, 100_000)).toBe(100);
    expect(computeQuotaPct(0, 5_000_000)).toBe(0);
  });
});

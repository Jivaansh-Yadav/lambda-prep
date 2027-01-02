import { describe, expect, it } from 'vitest';
import { groupRecentCrawlUpdates } from './study-companion';

describe('groupRecentCrawlUpdates', () => {
  it('groups by IST day and returns files from the last two distinct crawl updates', () => {
    const entries = [
      { id: '1', ts: '2026-12-27T13:05:00.000Z' },
      { id: '2', ts: '2026-12-27T12:59:00.000Z' },
      { id: '3', ts: '2026-12-27T12:50:00.000Z' },
      { id: '4', ts: '2026-12-18T10:00:00.000Z' },
      { id: '5', ts: '2026-12-18T09:00:00.000Z' },
      { id: '6', ts: '2026-12-03T08:00:00.000Z' },
    ];
    const groups = groupRecentCrawlUpdates(entries, (e) => e.ts, {
      maxUpdates: 2,
      maxPerUpdate: 2,
    });
    expect(groups).toHaveLength(2);
    expect(groups[0]?.dayKey).toBe('2026-12-27');
    expect(groups[0]?.totalCount).toBe(3);
    expect(groups[0]?.items.map((x) => x.id)).toEqual(['1', '2']);
    expect(groups[0]?.allItems.map((x) => x.id)).toEqual(['1', '2', '3']);
    expect(groups[1]?.dayKey).toBe('2026-12-18');
    expect(groups[1]?.totalCount).toBe(2);
    expect(groups[1]?.items.map((x) => x.id)).toEqual(['4', '5']);
    expect(groups[1]?.allItems.map((x) => x.id)).toEqual(['4', '5']);
  });
});

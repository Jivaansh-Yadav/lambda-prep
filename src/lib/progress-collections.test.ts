import { describe, expect, it } from 'vitest';
import { groupProgressCollections } from './progress-collections';
import type { UniqueBookmarkEntry } from './study-storage';
import type { ResourceSearchHit } from './resources-data';

describe('groupProgressCollections', () => {
  const bookmarks: UniqueBookmarkEntry[] = [
    {
      fileId: 'bm-1',
      fileName: 'Physics - 2026 - Main.pdf',
      classLabel: 'ICSE 10',
      href: '/resources/cisce?class=icse-10&subject=Physics&md5=aaa111&file=bm-1',
      addedAt: 100,
      labelIds: ['l1'],
    },
    {
      fileId: 'bm-2',
      fileName: 'Chemistry - 2025 - Main.pdf',
      classLabel: 'ICSE 10',
      href: '/resources/cisce?class=icse-10&subject=Chemistry&file=bm-2',
      addedAt: 200,
      labelIds: ['l1'],
    },
  ];

  const libraryHits: ResourceSearchHit[] = [
    {
      source: 'community',
      classSlug: 'isc-12',
      subject: 'Mathematics',
      item: {
        id: 'lib-3',
        name: 'Maths Formula Sheet.pdf',
        group: 'Notes',
        size: 102400,
        md5Checksum: 'ccc333',
      },
    },
  ];

  it('groups bookmarked and non-bookmarked files by status without duplicating', () => {
    const res = groupProgressCollections({
      checklist: {
        'bm-1': 'will_do',
        'aaa111': 'will_do', // duplicate via md5 of bm-1
        'bm-2': 'in_progress',
        'lib-3': 'done',
      },
      bookmarks,
      libraryHits,
      classLabelBySlug: new Map([['isc-12', 'ISC 12']]),
    });

    expect(res.total).toBe(3);
    expect(res.will_do).toHaveLength(1);
    expect(res.will_do[0]?.fileName).toBe('Physics - 2026 - Main.pdf');
    expect(res.in_progress).toHaveLength(1);
    expect(res.in_progress[0]?.fileName).toBe('Chemistry - 2025 - Main.pdf');
    expect(res.done).toHaveLength(1);
    expect(res.done[0]?.classLabel).toBe('ISC 12 · Mathematics');
    expect(res.done[0]?.href).toContain('/resources/community?');
    expect(res.done[0]?.isBookmarked).toBe(false);
  });

  it('filters across all three sections with search query', () => {
    const res = groupProgressCollections({
      checklist: {
        'bm-1': 'will_do',
        'bm-2': 'in_progress',
        'lib-3': 'done',
      },
      bookmarks,
      libraryHits,
      query: 'formula',
    });

    expect(res.total).toBe(1);
    expect(res.will_do).toHaveLength(0);
    expect(res.in_progress).toHaveLength(0);
    expect(res.done[0]?.fileName).toBe('Maths Formula Sheet.pdf');
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildAdminResourceSearchRows,
  extractDriveFileIdFromQuery,
  extractMd5FromQuery,
  filterAndSortAdminResources,
} from './admin-resource-search';
import type { AdminResourceStatsResult } from './admin-stats-server';
import type { ResourceSearchHit } from './resources-data';

const SAMPLE_MD5_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SAMPLE_MD5_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const SAMPLE_HITS: ResourceSearchHit[] = [
  {
    item: {
      id: '1AbCdEfGhIjKlMnOpQrStUvWxYz123456',
      name: 'Physics_Prelims_2026.pdf',
      mimeType: 'application/pdf',
      size: '2048000',
      md5Checksum: SAMPLE_MD5_A,
      modifiedTime: '2026-12-20T08:00:00.000Z',
    },
    classSlug: 'icse-10',
    subject: 'Physics',
    source: 'community',
    folderPath: ['Prelims'],
  },
  {
    item: {
      id: '1ZyXwVuTsRqPoNmLkJiHgFeDcBa654321',
      name: 'Mathematics_Specimen_2027.pdf',
      mimeType: 'application/pdf',
      size: '512000',
      md5Checksum: SAMPLE_MD5_B,
      modifiedTime: '2026-12-29T12:00:00.000Z',
    },
    classSlug: 'icse-10',
    subject: 'Mathematics',
    source: 'cisce',
    folderPath: ['Specimen'],
  },
];

const SAMPLE_STATS: AdminResourceStatsResult = {
  configured: true,
  range: '30d',
  views: [
    {
      fileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz123456',
      fileName: 'Physics_Prelims_2026.pdf',
      classLabel: 'ICSE Class 10',
      md5Checksum: SAMPLE_MD5_A,
      driveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view',
      viewCount: 40,
      allTimeViewCount: 150,
      lastViewedOn: '2026-12-30',
      lastViewedAt: '2026-12-30T10:00:00.000Z',
    },
  ],
  ratings: [
    {
      fileId: '1ZyXwVuTsRqPoNmLkJiHgFeDcBa654321',
      fileName: 'Mathematics_Specimen_2027.pdf',
      classLabel: 'ICSE Class 10',
      md5Checksum: SAMPLE_MD5_B,
      driveUrl: 'https://drive.google.com/file/d/1ZyXwVuTsRqPoNmLkJiHgFeDcBa654321/view',
      average: 4.8,
      count: 14,
      lastRatedAt: '2026-12-29T18:00:00.000Z',
    },
  ],
  comments: [],
  shares: [],
  time: [],
  timeSeries2h: [],
  allTimeFileCounts: { ratings: 1, comments: 0, views: 1, shares: 0, time: 0 },
};

describe('admin-resource-search', () => {
  it('extracts Google Drive IDs from all common URL formats and raw IDs', () => {
    expect(extractDriveFileIdFromQuery('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    expect(extractDriveFileIdFromQuery('https://drive.google.com/open?id=1ZyXwVuTsRqPoNmLkJiHgFeDcBa654321')).toBe('1ZyXwVuTsRqPoNmLkJiHgFeDcBa654321');
    expect(extractDriveFileIdFromQuery('https://docs.google.com/document/d/1DocIdExample123456789/edit')).toBe('1DocIdExample123456789');
    expect(extractDriveFileIdFromQuery('1AbCdEfGhIjKlMnOpQrStUvWxYz123456')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
    expect(extractDriveFileIdFromQuery(SAMPLE_MD5_A)).toBeNull();
  });

  it('detects 32-char hex MD5 checksums case-insensitively', () => {
    expect(extractMd5FromQuery(SAMPLE_MD5_A.toUpperCase())).toBe(SAMPLE_MD5_A);
    expect(extractMd5FromQuery('physics')).toBeNull();
  });

  it('builds both Lambda Prep and Google Drive links and merges D1 stats', () => {
    const rows = buildAdminResourceSearchRows(SAMPLE_HITS, SAMPLE_STATS);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.lambdaUrl).toContain('https://lambda-prep.pages.dev/resources/community?');
    expect(rows[0]!.lambdaUrl).toContain(`md5=${SAMPLE_MD5_A}`);
    expect(rows[0]!.driveUrl).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view');
    expect(rows[0]!.allTimeViews).toBe(150);
    expect(rows[1]!.ratingAvg).toBe(4.8);
    expect(rows[1]!.ratingCount).toBe(14);
  });

  it('filters by Drive link, MD5 checksum, and text, and sorts by views/rating/size/updated', () => {
    const rows = buildAdminResourceSearchRows(SAMPLE_HITS, SAMPLE_STATS);

    const byDrive = filterAndSortAdminResources(rows, {
      query: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing',
      source: 'all',
      classSlug: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    });
    expect(byDrive.matchedMode).toBe('drive-id');
    expect(byDrive.rows.map((r) => r.name)).toEqual(['Physics_Prelims_2026.pdf']);

    const byMd5 = filterAndSortAdminResources(rows, {
      query: SAMPLE_MD5_B,
      source: 'all',
      classSlug: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    });
    expect(byMd5.matchedMode).toBe('md5');
    expect(byMd5.rows.map((r) => r.name)).toEqual(['Mathematics_Specimen_2027.pdf']);

    const byViews = filterAndSortAdminResources(rows, {
      query: '',
      source: 'all',
      classSlug: 'all',
      sortBy: 'views',
      sortDir: 'desc',
    });
    expect(byViews.rows[0]!.name).toBe('Physics_Prelims_2026.pdf');

    const byRating = filterAndSortAdminResources(rows, {
      query: '',
      source: 'all',
      classSlug: 'all',
      sortBy: 'rating',
      sortDir: 'desc',
    });
    expect(byRating.rows[0]!.name).toBe('Mathematics_Specimen_2027.pdf');

    const bySize = filterAndSortAdminResources(rows, {
      query: '',
      source: 'all',
      classSlug: 'all',
      sortBy: 'size',
      sortDir: 'desc',
    });
    expect(bySize.rows[0]!.name).toBe('Physics_Prelims_2026.pdf');

    const byUpdated = filterAndSortAdminResources(rows, {
      query: '',
      source: 'all',
      classSlug: 'all',
      sortBy: 'updated',
      sortDir: 'desc',
    });
    expect(byUpdated.rows[0]!.name).toBe('Mathematics_Specimen_2027.pdf');
  });
});

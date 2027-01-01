import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildExportFilename,
  buildResourceStatsExportSections,
  fitPdfTextToWidth,
  formatExportFileTimestamp,
  formatExportRangeSlug,
  prepareSvgLogoForRaster,
  resolveExportMetadata,
} from './admin-export';

describe('admin-export branding & metadata', () => {
  it('patches lambda-prep-logo.svg to explicit 512x512 square dimensions without empty bgGlow rect', () => {
    const svgPath = resolve(process.cwd(), 'public/lambda-prep-logo.svg');
    const rawSvg = readFileSync(svgPath, 'utf8');
    const patched = prepareSvgLogoForRaster(rawSvg);

    expect(patched).toContain('width="512"');
    expect(patched).toContain('height="512"');
    expect(patched).not.toMatch(/width="100%"/i);
    expect(patched).not.toMatch(/height="100%"/i);
    expect(patched).not.toContain('url(#bgGlow)');
    expect(patched).toContain('viewBox="0 0 512 512"');
  });

  it('adds width and height attributes even when an SVG lacks them', () => {
    const bareSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><circle cx="256" cy="256" r="200"/></svg>';
    const patched = prepareSvgLogoForRaster(bareSvg);
    expect(patched).toContain('width="512"');
    expect(patched).toContain('height="512"');
  });

  it('resolves export metadata with format suffix, analytic range, data sources, and counts', () => {
    const sections = [
      {
        id: 'sec-1',
        title: 'Overview',
        headers: ['Metric', 'Value'],
        rows: [
          ['Views', 100],
          ['Sessions', 50],
        ],
      },
      {
        id: 'sec-2',
        title: 'Pages',
        headers: ['Page', 'Views'],
        rows: [['/', 80]],
      },
    ];

    const pdfMeta = resolveExportMetadata('PDF', 'Detailed Analytics', 'Last 24 hours', sections, {
      reportType: 'Complete Detailed Analytics',
      analyticRange: 'Last 24 hours (Rolling 24h hourly rollup)',
      dataSources: ['Cloudflare Edge', 'Cloudflare RUM', 'D1 Engagement'],
      trackedHost: 'lambdaprep.org',
    });

    expect(pdfMeta.reportType).toBe('Complete Detailed Analytics (PDF)');
    expect(pdfMeta.analyticRange).toBe('Last 24 hours (Rolling 24h hourly rollup)');
    expect(pdfMeta.dataSummary).toBe('Cloudflare Edge, Cloudflare RUM, D1 Engagement');
    expect(pdfMeta.trackedHost).toBe('lambdaprep.org');
    expect(pdfMeta.totalSections).toBe(2);
    expect(pdfMeta.totalRows).toBe(3);

    const csvMeta = resolveExportMetadata('CSV', 'Top Pages', 'Last 7 days', sections, {
      reportType: 'Top Pages Breakdown',
    });
    expect(csvMeta.reportType).toBe('Top Pages Breakdown (CSV)');
    expect(csvMeta.analyticRange).toBe('Last 7 days');
    expect(csvMeta.dataSummary).toBe('Overview, Pages');
  });

  it('builds export filenames containing the normalized analytic range and IST export date & time', () => {
    const sampleDate = new Date('2026-12-24T16:46:30.000Z'); // 22:16:30 IST
    expect(formatExportFileTimestamp(sampleDate)).toBe('2026-12-24_22-16-30-ist');

    expect(formatExportRangeSlug('last 24 hours')).toBe('last-24h');
    expect(formatExportRangeSlug('Last 24 hours (Rolling 24h hourly rollup)')).toBe('last-24h');
    expect(formatExportRangeSlug('today')).toBe('today');
    expect(formatExportRangeSlug('Last 7 days')).toBe('last-7d');
    expect(formatExportRangeSlug('all time')).toBe('all-time');

    expect(
      buildExportFilename('Detailed Analytics', {
        rangeLabel: 'Last 24 hours (Rolling 24h hourly rollup)',
        ext: 'pdf',
        date: sampleDate,
      }),
    ).toBe('lambda-detailed-analytics-last-24h-2026-12-24_22-16-30-ist.pdf');

    expect(
      buildExportFilename('lambda-prep-search-terms', {
        rangeLabel: 'today',
        ext: 'csv',
        date: sampleDate,
      }),
    ).toBe('lambda-search-terms-today-2026-12-24_22-16-30-ist.csv');

    expect(
      buildExportFilename('lambda-subject-analytics-icse-10-last-7-days', {
        rangeLabel: 'last 7 days',
        ext: 'csv',
        date: sampleDate,
      }),
    ).toBe('lambda-subject-analytics-icse-10-last-7d-2026-12-24_22-16-30-ist.csv');

    expect(
      buildExportFilename('Summary Analytics', {
        rangeLabel: 'all time',
        ext: 'md',
        date: sampleDate,
      }),
    ).toBe('lambda-summary-analytics-all-time-2026-12-24_22-16-30-ist.md');

    expect(
      buildExportFilename('pending-contributions', {
        ext: 'csv',
        date: sampleDate,
      }),
    ).toBe('lambda-pending-contributions-2026-12-24_22-16-30-ist.csv');
  });

  it('truncates long PDF labels strictly within measured pt bounds', () => {
    const measure = (s: string) => s.length * 5;
    const fitted = fitPdfTextToWidth('ICSE Class 10 Specimen Paper Mathematics 2027 Solution.pdf', 80, measure);
    expect(fitted.endsWith('...')).toBe(true);
    expect(measure(fitted)).toBeLessThanOrEqual(80);

    expect(fitPdfTextToWidth('Short', 80, measure)).toBe('Short');
  });

  it('builds resource stats export sections with vector charts and un-truncated tables', () => {
    const sections = buildResourceStatsExportSections(
      {
        configured: true,
        allTimeFileCounts: { views: 2, time: 1, ratings: 1, comments: 1, shares: 1 },
        views: [
          {
            fileId: 'f1',
            fileName: 'Physics Specimen Paper 2027.pdf',
            classSlug: 'icse-10',
            classLabel: 'ICSE 10',
            subject: 'physics',
            md5Checksum: null,
            driveUrl: 'https://drive.google.com/file/d/f1/view',
            viewCount: 42,
            allTimeViewCount: 110,
            lastViewedAt: '2026-12-30T10:00:00Z',
            lastViewedOn: '2026-12-30',
          },
        ],
        time: [
          {
            fileId: 'f1',
            fileName: 'Physics Specimen Paper 2027.pdf',
            classSlug: 'icse-10',
            classLabel: 'ICSE 10',
            subject: 'physics',
            md5Checksum: null,
            driveUrl: 'https://drive.google.com/file/d/f1/view',
            activeMs: 420_000,
            sessions: 6,
            avgActiveMs: 70_000,
            lastActiveAt: '2026-12-30T10:00:00Z',
            lastActiveOn: '2026-12-30',
          },
        ],
        timeSeries2h: [
          { bucket: '2026-12-30T08:00:00Z', activeMs: 180_000, sessions: 3 },
          { bucket: '2026-12-30T10:00:00Z', activeMs: 240_000, sessions: 3 },
        ],
        ratings: [
          {
            fileId: 'f1',
            fileName: 'Physics Specimen Paper 2027.pdf',
            classSlug: 'icse-10',
            classLabel: 'ICSE 10',
            subject: 'physics',
            md5Checksum: null,
            driveUrl: 'https://drive.google.com/file/d/f1/view',
            average: 4.8,
            count: 5,
            lastRatedAt: '2026-12-30T10:00:00Z',
          },
        ],
        comments: [
          {
            id: 1,
            fileId: 'f1',
            fileName: 'Physics Specimen Paper 2027.pdf',
            classSlug: 'icse-10',
            classLabel: 'ICSE 10',
            subject: 'physics',
            md5Checksum: null,
            driveUrl: 'https://drive.google.com/file/d/f1/view',
            body: 'Super helpful derivations!',
            createdAt: '2026-12-30T10:00:00Z',
          },
        ],
        shares: [
          {
            fileId: 'f1',
            fileName: 'Physics Specimen Paper 2027.pdf',
            classSlug: 'icse-10',
            classLabel: 'ICSE 10',
            subject: 'physics',
            md5Checksum: null,
            driveUrl: 'https://drive.google.com/file/d/f1/view',
            shareCount: 9,
            lastSharedAt: '2026-12-30T10:00:00Z',
          },
        ],
      },
      'Last 24 hours',
      { range: '24h' },
    );

    const viewsSec = sections.find((s) => s.id === 'resource-views');
    const timeSec = sections.find((s) => s.id === 'resource-time');
    expect(viewsSec?.charts?.length).toBe(2);
    expect(viewsSec?.rows.length).toBe(1);
    expect(timeSec?.charts?.length).toBe(2);
    expect(timeSec?.charts?.[1]?.type).toBe('line');
    expect(sections.some((s) => s.id === 'resource-ratings-shares')).toBe(true);
    expect(sections.some((s) => s.id === 'resource-comments')).toBe(true);
  });
});


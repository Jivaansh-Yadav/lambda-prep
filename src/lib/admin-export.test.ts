import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildExportFilename,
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
});

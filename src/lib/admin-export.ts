import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminResourceStatsResult,
  AnalyticsRange,
} from './admin-server';
import type { AdminFlickyPromptsResult } from './admin-flicky-prompts-server';
import type { ClassSubjectAnalytics } from './analytics-breakdown';
import type { MergedDeepAnalytics } from './analytics-merge';
import { formatDurationMs } from './engagement-metrics';
import { formatMomentLabel, SITE_TIMEZONE, SITE_TIMEZONE_LABEL } from './time-labels';
import { escapeCsvCell } from './csv-escape';

export type ExportFormat = 'pdf' | 'md' | 'csv';

export type ExportBarItem = {
  label: string;
  value: number;
  displayValue: string;
  color?: [number, number, number];
};

export type ExportBarChart = {
  type?: 'bar';
  title: string;
  items: ExportBarItem[];
};

export type ExportLineSeries = {
  label: string;
  color: [number, number, number];
  values: number[];
};

export type ExportLineChart = {
  type: 'line';
  title: string;
  subtitle?: string;
  labels: string[];
  series: ExportLineSeries[];
};

export type ExportChart = ExportBarChart | ExportLineChart;

export type ExportSectionPayload = {
  id: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryNotes?: Array<{ label: string; value: string }>;
  /** Optional native vector chart(s) rendered above the table in PDF exports. */
  charts?: ExportChart[];
  /** Accent RGB color used for section numbers, chart cues, and header rules in PDF exports. */
  accent?: [number, number, number];
};

export type ExportAnalyticsExtras = {
  breakdown?: ClassSubjectAnalytics;
  campaign?: AdminCampaignResult | null;
  doxx?: AdminOutboundResult | null;
  resourceStats?: AdminResourceStatsResult | null;
  flickyPrompts?: AdminFlickyPromptsResult | null;
};

export type ExportMeta = {
  /** Report / export type label (e.g. 'Complete Detailed Analytics (PDF)'). */
  reportType?: string;
  /** Selected analytic range & rollup window (e.g. 'Last 24 hours (Rolling hourly)'). */
  analyticRange?: string;
  /** Active data pipelines & datasets included in this export. */
  dataSources?: string[];
  /** Optional tracked host domain for scoped analytics. */
  trackedHost?: string | null;
};

const BRAND_NAME = 'lambda.';
const BRAND_FILE_PREFIX = 'lambda';
const LOGO_URL = '/lambda-prep-logo.svg';

const ACCENT_INDIGO: [number, number, number] = [59, 102, 245];
const ACCENT_EMERALD: [number, number, number] = [34, 139, 93];
const ACCENT_VIOLET: [number, number, number] = [124, 77, 204];
const ACCENT_AMBER: [number, number, number] = [201, 138, 28];
const ACCENT_TEAL: [number, number, number] = [30, 138, 138];
const ACCENT_ROSE: [number, number, number] = [201, 74, 88];
const ACCENT_SLATE: [number, number, number] = [51, 65, 85];

const BAR_PALETTE: Array<[number, number, number]> = [
  ACCENT_INDIGO,
  ACCENT_EMERALD,
  ACCENT_VIOLET,
  ACCENT_AMBER,
  ACCENT_TEAL,
  ACCENT_ROSE,
];

/**
 * Normalizes Unicode glyphs to crisp WinAnsi-safe equivalents so jsPDF's
 * built-in Helvetica never renders weird character gaps, missing symbols,
 * or broken line wraps.
 */
function sanitizePdfText(raw: unknown): string {
  if (raw === null || raw === undefined) return '-';
  return String(raw)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2014\u2013\u2212]/g, '-')
    .replace(/\u00B7/g, ' | ')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u00F7/g, '/')
    .replace(/\u2026/g, '...')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2605/g, ' stars')
    .replace(/\s*\|\s*\|\s*/g, ' | ')
    .replace(/[ \t]{2,}/g, ' ')
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || (code >= 161 && code <= 255);
    })
    .join('')
    .trim();
}

/**
 * Truncates text to fit strictly inside `maxWidth` points using the provided
 * width measurer (e.g. `doc.getTextWidth`), preventing hard overflows or overlaps.
 */
export function fitPdfTextToWidth(
  raw: unknown,
  maxWidth: number,
  measureWidth: (text: string) => number,
): string {
  const clean = sanitizePdfText(raw);
  if (!clean || maxWidth <= 0) return clean;
  if (measureWidth(clean) <= maxWidth) return clean;
  const suffix = '...';
  if (measureWidth(suffix) > maxWidth) return '';
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${clean.slice(0, mid).trimEnd()}${suffix}`;
    if (measureWidth(candidate) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo <= 0 ? suffix : `${clean.slice(0, lo).trimEnd()}${suffix}`;
}

/**
 * Builds PDF/MD/CSV export sections (with native vector charts + full tables)
 * for Resource Activity & Resource Tops (`views`, `time`, `2h frames`,
 * `activity distribution`, `ratings`, `shares`, `comments`).
 */
export function buildResourceStatsExportSections(
  resourceStats: Extract<AdminResourceStatsResult, { configured: true }>,
  rangeLabel: string,
  options: { range?: AnalyticsRange } = {},
): ExportSectionPayload[] {
  const out: ExportSectionPayload[] = [];
  const totalTimeMs = resourceStats.time.reduce((sum, r) => sum + r.activeMs, 0);
  const totalSessions = resourceStats.time.reduce((sum, r) => sum + r.sessions, 0);
  const totalViews = resourceStats.views.reduce((sum, r) => sum + r.viewCount, 0);

  const activityDistributionItems: ExportBarItem[] = [
    {
      label: 'Views',
      value: resourceStats.views.length,
      displayValue: `${resourceStats.views.length.toLocaleString()} files (${totalViews.toLocaleString()} views)`,
      color: ACCENT_INDIGO,
    },
    {
      label: 'Time spent',
      value: resourceStats.time.length,
      displayValue: `${resourceStats.time.length.toLocaleString()} files (${formatDurationMs(totalTimeMs)})`,
      color: ACCENT_TEAL,
    },
    {
      label: 'Ratings',
      value: resourceStats.ratings.length,
      displayValue: `${resourceStats.ratings.length.toLocaleString()} files`,
      color: ACCENT_AMBER,
    },
    {
      label: 'Comments',
      value: resourceStats.comments.length,
      displayValue: `${resourceStats.comments.length.toLocaleString()} comments`,
      color: [14, 165, 233],
    },
    {
      label: 'Shares',
      value: resourceStats.shares.length,
      displayValue: `${resourceStats.shares.length.toLocaleString()} files`,
      color: ACCENT_VIOLET,
    },
  ];

  const topViewsChartItems: ExportBarItem[] = [...resourceStats.views]
    .sort((a, b) => b.viewCount - a.viewCount || b.allTimeViewCount - a.allTimeViewCount)
    .slice(0, 12)
    .map((v, idx) => ({
      label: v.fileName,
      value: v.viewCount,
      displayValue: `${v.viewCount.toLocaleString()} (${v.allTimeViewCount.toLocaleString()} all)`,
      color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
    }));

  const viewsSectionCharts: ExportChart[] = [];
  if (topViewsChartItems.length > 0) {
    viewsSectionCharts.push({
      type: 'bar',
      title: `Top resources by views (${rangeLabel})`,
      items: topViewsChartItems,
    });
  }
  if (activityDistributionItems.some((item) => item.value > 0)) {
    viewsSectionCharts.push({
      type: 'bar',
      title: `Activity distribution across signals (${rangeLabel})`,
      items: activityDistributionItems,
    });
  }

  if (resourceStats.views.length > 0 || viewsSectionCharts.length > 0) {
    out.push({
      id: 'resource-views',
      title: `Resource File Views - All Files (${resourceStats.views.length})`,
      subtitle: 'Every viewed resource file in this window, ranked by views with class, subject, and all-time totals.',
      accent: ACCENT_INDIGO,
      summaryNotes: [
        { label: 'Window Views', value: totalViews.toLocaleString() },
        { label: 'Active Files', value: resourceStats.views.length.toLocaleString() },
        { label: 'Study Time', value: totalTimeMs > 0 ? formatDurationMs(totalTimeMs) : '-' },
        { label: 'Sessions', value: totalSessions.toLocaleString() },
      ],
      charts: viewsSectionCharts,
      headers: ['File Name', 'Class', 'Subject', 'Window Views', 'All-Time Views', 'Last Viewed'],
      rows: resourceStats.views.map((v) => [
        v.fileName,
        v.classLabel,
        v.subject ?? '-',
        v.viewCount,
        v.allTimeViewCount,
        v.lastViewedAt ? formatMomentLabel(v.lastViewedAt) : v.lastViewedOn,
      ]),
    });
  }

  const topTimeChartItems: ExportBarItem[] = [...resourceStats.time]
    .sort((a, b) => b.activeMs - a.activeMs)
    .slice(0, 12)
    .map((t, idx) => ({
      label: t.fileName,
      value: Math.round(t.activeMs / 1000),
      displayValue: `${formatDurationMs(t.activeMs)} (${t.sessions} sess)`,
      color: BAR_PALETTE[(idx + 2) % BAR_PALETTE.length]!,
    }));

  const timeCharts: ExportChart[] = [];
  if (topTimeChartItems.length > 0) {
    timeCharts.push({
      type: 'bar',
      title: `Top resources by reading time (${rangeLabel})`,
      items: topTimeChartItems,
    });
  }
  if (options.range === '24h' && resourceStats.timeSeries2h.length >= 2) {
    timeCharts.push({
      type: 'line',
      title: 'Reading time (2-hour frames)',
      subtitle: 'Visible study minutes grouped into 2-hour windows',
      labels: resourceStats.timeSeries2h.map((b) => b.bucket),
      series: [
        {
          label: 'Minutes',
          color: ACCENT_TEAL,
          values: resourceStats.timeSeries2h.map((b) => Number((b.activeMs / 60000).toFixed(1))),
        },
      ],
    });
  }

  if (resourceStats.time.length > 0) {
    out.push({
      id: 'resource-time',
      title: `Resource Reading Time - All Files (${resourceStats.time.length})`,
      subtitle: 'Cumulative active reading time measured per file, sorted longest first.',
      accent: ACCENT_AMBER,
      charts: timeCharts,
      headers: ['File Name', 'Class', 'Subject', 'Total Time', 'Sessions', 'Avg / Session', 'Last Active'],
      rows: resourceStats.time.map((t) => [
        t.fileName,
        t.classLabel,
        t.subject ?? '-',
        formatDurationMs(t.activeMs),
        t.sessions,
        formatDurationMs(t.avgActiveMs),
        t.lastActiveAt ? formatMomentLabel(t.lastActiveAt) : t.lastActiveOn,
      ]),
    });
  }

  if (resourceStats.ratings.length > 0 || resourceStats.shares.length > 0) {
    out.push({
      id: 'resource-ratings-shares',
      title: `Resource Ratings (${resourceStats.ratings.length}) & Shares (${resourceStats.shares.length})`,
      subtitle: 'Community quality ratings and share activity in the selected window.',
      accent: ACCENT_EMERALD,
      headers: ['Type', 'File Name', 'Class', 'Subject', 'Metric', `Last Activity (${SITE_TIMEZONE_LABEL})`],
      rows: [
        ...resourceStats.ratings.map((r) => [
          'Rating',
          r.fileName,
          r.classLabel,
          r.subject ?? '-',
          `${r.average.toFixed(2)} stars (${r.count} votes)`,
          formatMomentLabel(r.lastRatedAt),
        ]),
        ...resourceStats.shares.map((s) => [
          'Share',
          s.fileName,
          s.classLabel,
          s.subject ?? '-',
          `${s.shareCount} total shares`,
          formatMomentLabel(s.lastSharedAt),
        ]),
      ],
    });
  }

  if (resourceStats.comments.length > 0) {
    out.push({
      id: 'resource-comments',
      title: `Resource Comments (${resourceStats.comments.length})`,
      subtitle: 'All student comments posted during the selected window.',
      accent: ACCENT_VIOLET,
      headers: ['File Name', 'Class', 'Subject', 'Comment', `Posted (${SITE_TIMEZONE_LABEL})`],
      rows: resourceStats.comments.map((c) => [
        c.fileName,
        c.classLabel,
        c.subject ?? '-',
        c.body.replace(/\s+/g, ' ').trim(),
        formatMomentLabel(c.createdAt),
      ]),
    });
  }

  return out;
}

// escapeCsvCell imported from ./csv-escape

/**
 * Normalizes the raw `lambda-prep-logo.svg` markup so headless/DOM `<canvas>`
 * rasterization always gets an exact 512x512 square image with transparent
 * background instead of collapsing to Chromium's asymmetric `300x150` default.
 */
export function prepareSvgLogoForRaster(svgText: string): string {
  const withWidth = /\bwidth\s*=\s*["'][^"']*["']/i.test(svgText)
    ? svgText.replace(/\bwidth\s*=\s*["'][^"']*["']/i, 'width="512"')
    : svgText.replace(/<svg\b/i, '<svg width="512"');
  const withHeight = /\bheight\s*=\s*["'][^"']*["']/i.test(withWidth)
    ? withWidth.replace(/\bheight\s*=\s*["'][^"']*["']/i, 'height="512"')
    : withWidth.replace(/<svg\b/i, '<svg height="512"');
  return withHeight.replace(/<rect[^>]*url\(#bgGlow\)[^>]*\/>/i, '');
}

/**
 * Rasterizes `/lambda-prep-logo.svg` into a pixel-exact 1:1 transparent PNG.
 * Explicitly patches `width="512" height="512"` on the SVG before loading so
 * Chrome/Safari never report asymmetric default `300x150` intrinsic dimensions.
 */
async function loadLogoPngDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  let blobUrl: string | null = null;
  try {
    const res = await fetch(LOGO_URL);
    if (!res.ok) throw new Error('Logo fetch failed');
    const svgText = prepareSvgLogoForRaster(await res.text());

    const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    blobUrl = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.width = 512;
    img.height = 512;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG blob image load failed'));
      img.src = blobUrl!;
    });

    const size = 512;
    const pad = 16;
    const drawSide = size - pad * 2;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, pad, pad, drawSide, drawSide);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}

function triggerTextDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8;` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function slugifyFile(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

const RANGE_SLUG_MAP: Record<string, string> = {
  '30m': 'last-30m',
  'last 30 mins': 'last-30m',
  'last 30 minutes': 'last-30m',
  '1h': 'last-1h',
  'last 1 hour': 'last-1h',
  '6h': 'last-6h',
  'last 6 hours': 'last-6h',
  '12h': 'last-12h',
  'last 12 hours': 'last-12h',
  '24h': 'last-24h',
  'last 24 hours': 'last-24h',
  'last 24 hrs': 'last-24h',
  today: 'today',
  '7d': 'last-7d',
  'last 7 days': 'last-7d',
  '14d': 'last-14d',
  'last 14 days': 'last-14d',
  '30d': 'last-30d',
  'last 30 days': 'last-30d',
  all: 'all-time',
  'all time': 'all-time',
};

/** Converts an analytic range label (e.g. "last 24 hours", "today") into a compact file slug. */
export function formatExportRangeSlug(rangeLabel?: string | undefined): string {
  if (!rangeLabel) return '';
  const cleaned = rangeLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (RANGE_SLUG_MAP[lower]) return RANGE_SLUG_MAP[lower]!;
  if (lower === 'custom' || lower === 'the selected dates') return 'custom-range';
  return slugifyFile(cleaned).slice(0, 36);
}

const fileTimestampFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: SITE_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Formats an export date & time in IST for filenames (`YYYY-MM-DD_HH-mm-ss-ist`). */
export function formatExportFileTimestamp(date: Date = new Date()): string {
  const parts = fileTimestampFormatter.formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')}_${part('hour')}-${part('minute')}-${part('second')}-${SITE_TIMEZONE_LABEL.toLowerCase()}`;
}

/** Builds a clean, branded, range-tagged, IST-timestamped export filename. */
export function buildExportFilename(
  title: string,
  options?: { rangeLabel?: string | undefined; ext?: ExportFormat | undefined; date?: Date | undefined },
): string {
  const rawSlug = slugifyFile(title).replace(/^(?:lambda-prep-|lambda-)+/, '');
  const rangeSlug = formatExportRangeSlug(options?.rangeLabel);
  const cleanedRawRange = options?.rangeLabel
    ? slugifyFile(options.rangeLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim())
    : '';
  let baseSlug = rawSlug;
  for (const candidate of [rangeSlug, cleanedRawRange]) {
    if (candidate && baseSlug.endsWith(`-${candidate}`)) {
      baseSlug = baseSlug.slice(0, baseSlug.length - candidate.length - 1);
      break;
    }
  }
  const timestamp = formatExportFileTimestamp(options?.date);
  const parts = [BRAND_FILE_PREFIX, baseSlug || 'analytics', ...(rangeSlug ? [rangeSlug] : []), timestamp];
  const stem = parts.join('-');
  return options?.ext ? `${stem}.${options.ext}` : stem;
}

function formatDeltaText(val: number | null, unit: '%' | 'pt' = '%'): string {
  if (val === null || !Number.isFinite(val)) return '-';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}${Math.abs(val).toFixed(unit === 'pt' ? 1 : 0)}${unit}`;
}

function capitalize(raw: string): string {
  if (!raw) return raw;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function shortBucketLabel(rawKey: string, isHourly: boolean): string {
  if (isHourly && rawKey.length >= 16) {
    // 'YYYY-MM-DDTHH:00:00.000Z' -> 'HH:00'
    return `${rawKey.slice(11, 13)}:00`;
  }
  if (rawKey.length >= 10) {
    // 'YYYY-MM-DD' -> 'MM-DD'
    return rawKey.slice(5, 10);
  }
  return rawKey.slice(0, 10);
}

const NUMERIC_HEADER_HINT =
  /(views?|loads?|visits?|sessions?|count|share|%|delta|change|rate|time|active|scroll|bounce|opens?|search(es)?|clicks?|exits?|rating|comments?|shares?|files?|metric|value|writes?)/i;

function isNumericColumnHeader(header: string, colIdx: number): boolean {
  if (colIdx === 0) return false;
  return NUMERIC_HEADER_HINT.test(header);
}

function isLikelyNumericValue(raw: string): boolean {
  const s = sanitizePdfText(raw);
  if (!s || s === '-') return true;
  if (s.length > 26) return false;
  return (
    /^[~+-]?[\d.,]+(?:\s*(?:%|pt|s|m|h|ms|stars|votes|total shares))?(?:\s*\([\d.,\s]+\))?$/i.test(s) ||
    /^\d+(?:\.\d+)?\s*(?:h|m|s|ms)(?:\s+\d+\s*(?:m|s|ms))*$/i.test(s) ||
    /^\d+\s*\/\s*\d+(?:\s*\/\s*\d+)?$/.test(s)
  );
}

/** Builds complete, un-truncated structured sections with vector charts for PDF / MD / CSV exports. */
export function buildAnalyticsExportSections(
  merged: MergedDeepAnalytics,
  mode: 'summary' | 'detailed',
  extras: ExportAnalyticsExtras = {},
): ExportSectionPayload[] {
  const { summary, deltas } = merged;
  const { breakdown, campaign, doxx, resourceStats, flickyPrompts } = extras;
  const isDetailed = mode === 'detailed';

  const windowAuditNote =
    merged.range === '24h'
      ? `Rolling 24-hour window (hourly UTC buckets for Cloudflare Traffic/RUM, D1 hourly rollups, and exact timestamps for ratings, comments, shares, campaigns, and exits).`
      : merged.range === 'today'
        ? `Current calendar day in ${SITE_TIMEZONE_LABEL} (from 00:00 ${SITE_TIMEZONE_LABEL} to export time across all cards and tables).`
        : `Selected window (${merged.bucket === 'hour' ? 'hourly' : 'daily'} aggregation).`;

  const pagesPerSession =
    summary.visitsSource === 'cloudflare' && summary.cfPageLoads > 0 && summary.cfVisits > 0
      ? (summary.cfPageLoads / summary.cfVisits).toFixed(2)
      : summary.visitsSource === 'd1' && summary.d1Views > 0 && summary.d1Sessions > 0
        ? (summary.d1Views / summary.d1Sessions).toFixed(2)
        : '-';

  const pagesPerSessionNote =
    summary.visitsSource === 'cloudflare'
      ? 'Cloudflare Edge loads / Cloudflare visits'
      : summary.visitsSource === 'd1'
        ? 'D1 views / D1 sessions'
        : 'Requires matching view and session source';

  const kpiSection: ExportSectionPayload = {
    id: 'kpis',
    title: 'Executive KPI Snapshot',
    subtitle: windowAuditNote,
    accent: ACCENT_INDIGO,
    summaryNotes: [
      { label: 'Total Views', value: summary.pageViews.toLocaleString() },
      { label: 'Sessions', value: summary.visits.toLocaleString() },
      { label: 'Avg Read Time', value: summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '-' },
      { label: 'Bounce Rate', value: summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '-' },
    ],
    headers: ['Metric', 'Value', 'Prior Delta', 'Details & Source'],
    rows: [
      ['Total page views', summary.pageViews.toLocaleString(), formatDeltaText(deltas.viewsPct), `Primary: ${summary.pageViewsSource} (Edge ${summary.cfPageLoads.toLocaleString()} | D1 ${summary.d1Views.toLocaleString()})`],
      ['Sessions / visits', summary.visits.toLocaleString(), formatDeltaText(deltas.sessionsPct), `Primary: ${summary.visitsSource} (CF ${summary.cfVisits.toLocaleString()} | RUM ${summary.rumVisits.toLocaleString()} | D1 ${summary.d1Sessions.toLocaleString()})`],
      ['Pages per session', pagesPerSession, '-', pagesPerSessionNote],
      ['Avg active reading time', summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '-', formatDeltaText(deltas.avgActivePct), `${formatDurationMs(summary.totalActiveMs)} total visible active time`],
      ['Avg session reading time', summary.avgSessionMs > 0 ? formatDurationMs(summary.avgSessionMs) : '-', '-', 'Total active reading time / D1 sessions'],
      ['Avg scroll depth', summary.avgScrollPct !== null ? `${summary.avgScrollPct.toFixed(1)}%` : '-', '-', `${summary.scrolled50Views.toLocaleString()} views reached >= 50% scroll depth`],
      ['Deep scroll rate (50%+)', summary.scrolled50Pct !== null ? `${summary.scrolled50Pct.toFixed(1)}%` : '-', '-', 'Share of daily views scrolled at least halfway'],
      ['Bounce rate', summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '-', formatDeltaText(deltas.bounceRatePts, 'pt'), `${summary.bounceSessions.toLocaleString()} single-page of ${summary.d1Sessions.toLocaleString()} D1 sessions`],
      ['Total student actions', summary.totalActions.toLocaleString(), formatDeltaText(deltas.actionsPct), `${summary.resourceOpens} opens | ${summary.searches} searches | ${summary.socialActions} social | ${summary.outboundClicks} exits`],
      ['Resource opens', summary.resourceOpens.toLocaleString(), '-', `Catalog file views: ${summary.catalogResourceViews.toLocaleString()}`],
      ['Searches', summary.searches.toLocaleString(), '-', 'Privacy-safe normalized queries (2s pause or result click)'],
      ['Ratings / Shares / Comments', `${summary.ratings} / ${summary.shares} / ${summary.comments}`, '-', `${summary.socialActions.toLocaleString()} total community actions`],
      ['Doxxmarks outbound exits', summary.outboundClicks.toLocaleString(), '-', 'Tracked outbound study sessions'],
      ['D1 daily writes estimate', `~${summary.todayWritesEstimate.toLocaleString()}`, '-', `${((summary.todayWritesEstimate / 100_000) * 100).toFixed(1)}% of 100,000/day free-tier limit`],
    ],
  };

  const sections: ExportSectionPayload[] = [kpiSection];

  // 2. Source comparison
  if (isDetailed) {
    sections.push({
      id: 'source-comparison',
      title: 'D1 vs RUM vs Edge Source Comparison',
      subtitle: 'Compares tracking coverage, ad-blocker gaps, and SPA navigation capture across all three pipelines.',
      accent: ACCENT_VIOLET,
      charts: [
        {
          type: 'bar',
          title: 'Headline volume by tracker',
          items: [
            { label: 'Cloudflare Edge loads', value: summary.cfPageLoads, displayValue: summary.cfPageLoads.toLocaleString(), color: ACCENT_INDIGO },
            { label: 'D1 tracked views', value: summary.d1Views, displayValue: summary.d1Views.toLocaleString(), color: ACCENT_EMERALD },
            { label: 'Cloudflare Edge visits', value: summary.cfVisits, displayValue: summary.cfVisits.toLocaleString(), color: ACCENT_INDIGO },
            { label: 'Cloudflare RUM visits', value: summary.rumVisits, displayValue: summary.rumVisits.toLocaleString(), color: ACCENT_VIOLET },
            { label: 'D1 anonymous sessions', value: summary.d1Sessions, displayValue: summary.d1Sessions.toLocaleString(), color: ACCENT_EMERALD },
          ],
        },
      ],
      headers: ['Data Source', 'Views / Loads', 'Visits / Sessions', 'Coverage vs Edge', 'Primary Role'],
      rows: [
        ['In-site D1 Tracker', summary.d1Views.toLocaleString(), summary.d1Sessions.toLocaleString(), summary.d1VsCfRatioPct !== null ? `${summary.d1VsCfRatioPct.toFixed(1)}%` : '-', 'SPA route switches, reading time, scroll, bounce, searches'],
        ['Cloudflare Web Analytics (RUM)', '-', summary.rumVisits.toLocaleString(), summary.rumCoveragePct !== null ? `${summary.rumCoveragePct.toFixed(1)}%` : '-', 'Browsers, devices, countries, referrers at zero D1 cost'],
        ['Cloudflare Edge (Zone HTTP)', summary.cfPageLoads.toLocaleString(), summary.cfVisits.toLocaleString(), '100.0%', 'Primary ad-blocker-proof views and sessions baseline'],
        ['Window methodology', merged.usesRollingHourlyTotals ? 'Hourly D1 rollup' : 'Daily IST rollup', merged.bucket === 'hour' ? 'Hourly buckets' : 'Daily buckets', '-', merged.trackedHost ? `Host: ${merged.trackedHost}` : 'Default zone'],
      ],
    });
  }

  // 3. Trend series with native vector line chart!
  const trendCharts: ExportChart[] = [];
  if (merged.trendSeries.length >= 2) {
    trendCharts.push({
      type: 'line',
      title: merged.bucket === 'hour' ? 'Hourly traffic trend' : 'Daily traffic trend',
      subtitle: 'Page views vs sessions across all buckets in the selected window.',
      labels: merged.trendSeries.map((pt) => shortBucketLabel(pt.key, merged.bucket === 'hour')),
      series: [
        {
          label: 'Views',
          color: ACCENT_INDIGO,
          values: merged.trendSeries.map((pt) => pt.cfPageLoads ?? pt.d1PageViews ?? 0),
        },
        {
          label: 'Sessions',
          color: ACCENT_EMERALD,
          values: merged.trendSeries.map((pt) => pt.cfVisits ?? pt.d1Sessions ?? 0),
        },
      ],
    });
  }

  sections.push({
    id: 'trend',
    title: 'Traffic & Engagement Trend',
    subtitle:
      merged.bucket === 'hour'
        ? `All ${merged.trendSeries.length} hourly buckets (UTC ISO timestamps; dashboard displays ${SITE_TIMEZONE_LABEL}).`
        : `All ${merged.trendSeries.length} daily buckets across the selected window.`,
    accent: ACCENT_INDIGO,
    charts: trendCharts,
    headers: ['Bucket', 'Edge Loads', 'CF Visits', 'D1 Views', 'D1 Sessions', 'Avg Read (s)', 'Bounce %', 'Opens', 'Searches', 'Exits'],
    rows: merged.trendSeries.map((pt) => [
      pt.key,
      pt.cfPageLoads ?? '-',
      pt.cfVisits ?? '-',
      pt.d1PageViews ?? '-',
      pt.d1Sessions ?? '-',
      pt.d1AvgActiveSec ?? '-',
      pt.d1BounceRatePct !== null ? `${pt.d1BounceRatePct.toFixed(1)}%` : '-',
      pt.d1ResourceOpens ?? '-',
      pt.d1Searches ?? '-',
      pt.d1OutboundClicks ?? '-',
    ]),
  });

  // 4. Engagement Funnel
  sections.push({
    id: 'funnel',
    title: 'Engagement Funnel',
    subtitle: 'Progression from top-level page views through deep reading, resource opens, searches, and community activity.',
    accent: ACCENT_TEAL,
    charts: [
      {
        type: 'bar',
        title: 'Funnel stage counts',
        items: merged.funnel.map((f, idx) => ({
          label: f.label,
          value: f.count,
          displayValue: `${f.count.toLocaleString()}${f.rateFromTopPct !== null ? ` (${f.rateFromTopPct.toFixed(1)}%)` : ''}`,
          color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
        })),
      },
    ],
    headers: ['Stage', 'Count', 'Rate vs Top Views', 'Source'],
    rows: merged.funnel.map((f) => [
      f.label,
      f.count.toLocaleString(),
      f.rateFromTopPct !== null ? `${f.rateFromTopPct.toFixed(1)}%` : '-',
      f.source.toUpperCase(),
    ]),
  });

  // 5. Portal Sections
  sections.push({
    id: 'sections',
    title: 'Portal Section Performance',
    subtitle: 'Traffic and reading engagement across major portal areas (Home, Class hubs, Resource library, Timetables, Contribute).',
    accent: ACCENT_INDIGO,
    charts:
      merged.sections.length > 0
        ? [
            {
              type: 'bar',
              title: 'Views by portal section',
              items: merged.sections.map((s, idx) => ({
                label: s.label,
                value: Math.max(s.d1Views, s.cfPageViews),
                displayValue: Math.max(s.d1Views, s.cfPageViews).toLocaleString(),
                color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
              })),
            },
          ]
        : [],
    headers: ['Section', 'Edge Views', 'D1 Views', 'Total Active Time', 'Avg Active Time'],
    rows: merged.sections.map((s) => [
      s.label,
      s.cfPageViews.toLocaleString(),
      s.d1Views.toLocaleString(),
      s.activeMs > 0 ? formatDurationMs(s.activeMs) : '-',
      s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '-',
    ]),
  });

  // 6. Class-Sorted and Subject-Sorted (SEPARATE, unmerged tables!)
  if (breakdown) {
    const classesByViews = [...breakdown.byClass].sort(
      (a, b) =>
        b.pageViews + b.resourceViews - (a.pageViews + a.resourceViews) ||
        b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs),
    );
    sections.push({
      id: 'by-class',
      title: 'Class-Sorted Analytics (All Classes)',
      subtitle: 'Class-level metrics across ICSE 9, ICSE 10, ISC 11, and ISC 12 combining route engagement, resource activity, ratings, and exits.',
      accent: ACCENT_INDIGO,
      summaryNotes: [
        { label: 'Class Page Views', value: breakdown.totals.classPageViews.toLocaleString() },
        { label: 'Resource Views', value: breakdown.totals.resourceViews.toLocaleString() },
        { label: 'File Study Time', value: breakdown.totals.resourceTimeMs > 0 ? formatDurationMs(breakdown.totals.resourceTimeMs) : '-' },
        { label: 'Doxx Exits', value: breakdown.totals.doxxClicks.toLocaleString() },
      ],
      charts: [
        {
          type: 'bar',
          title: 'Combined views by class (Page + Resource)',
          items: classesByViews.map((c, idx) => ({
            label: c.classLabel,
            value: c.pageViews + c.resourceViews,
            displayValue: `${(c.pageViews + c.resourceViews).toLocaleString()} (${c.pageViews} pg | ${c.resourceViews} file)`,
            color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
          })),
        },
        {
          type: 'bar',
          title: 'Total active study time by class (Page + Resource)',
          items: [...breakdown.byClass]
            .sort((a, b) => b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs))
            .map((c, idx) => ({
              label: c.classLabel,
              value: c.activeMs + c.resourceTimeMs,
              displayValue: formatDurationMs(c.activeMs + c.resourceTimeMs),
              color: BAR_PALETTE[(idx + 2) % BAR_PALETTE.length]!,
            })),
        },
      ],
      headers: ['Class', 'Page Views', 'D1', 'RUM', 'Page Time', 'Scroll', 'Bounce', 'Res. Views', 'Res. Time', 'Avg Rating', 'C / S / Exits'],
      rows: classesByViews.map((c) => [
        c.classLabel,
        c.pageViews.toLocaleString(),
        c.d1Views.toLocaleString(),
        c.rumVisits.toLocaleString(),
        c.activeMs > 0 ? formatDurationMs(c.activeMs) : '-',
        c.avgScrollPct !== null ? `${c.avgScrollPct.toFixed(0)}%` : '-',
        c.bounceRatePct !== null ? `${c.bounceRatePct.toFixed(0)}%` : '-',
        c.resourceViews.toLocaleString(),
        c.resourceTimeMs > 0 ? formatDurationMs(c.resourceTimeMs) : '-',
        c.resourceAvgRating !== null ? `${c.resourceAvgRating.toFixed(2)} (${c.resourceRatingsCount})` : '-',
        `${c.resourceComments} / ${c.resourceShares} / ${c.doxxClicks}`,
      ]),
    });

    if (breakdown.bySubject.length > 0) {
      sections.push({
        id: 'by-subject-views',
        title: 'Subject-Sorted Analytics (By Combined Views)',
        subtitle: `All ${breakdown.bySubject.length} recorded subjects ranked by combined page visits and resource file views.`,
        accent: ACCENT_EMERALD,
        charts: [
          {
            type: 'bar',
            title: 'Top subjects by combined views',
            items: breakdown.bySubject.slice(0, 14).map((s, idx) => ({
              label: s.subjectLabel,
              value: s.pageViews + s.resourceViews,
              displayValue: `${(s.pageViews + s.resourceViews).toLocaleString()} (${s.pageViews} pg | ${s.resourceViews} file)`,
              color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
            })),
          },
        ],
        headers: ['Subject', 'Page Views', 'Page Time', 'Scroll', 'Bounce', 'Res. Views', 'Res. Time', 'Rating', 'C / S / Exits'],
        rows: breakdown.bySubject.map((s) => [
          s.subjectLabel,
          s.pageViews.toLocaleString(),
          s.activeMs > 0 ? formatDurationMs(s.activeMs) : '-',
          s.avgScrollPct !== null ? `${s.avgScrollPct.toFixed(0)}%` : '-',
          s.bounceRatePct !== null ? `${s.bounceRatePct.toFixed(0)}%` : '-',
          s.resourceViews.toLocaleString(),
          s.resourceTimeMs > 0 ? formatDurationMs(s.resourceTimeMs) : '-',
          s.resourceAvgRating !== null ? `${s.resourceAvgRating.toFixed(2)} (${s.resourceRatingsCount})` : '-',
          `${s.resourceComments} / ${s.resourceShares} / ${s.doxxClicks}`,
        ]),
      });

      if (isDetailed) {
        const subjectsByTime = [...breakdown.bySubject].sort(
          (a, b) => b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs) || b.pageViews - a.pageViews,
        );
        sections.push({
          id: 'by-subject-time',
          title: 'Subject-Sorted Analytics (By Reading Time)',
          subtitle: `All ${subjectsByTime.length} recorded subjects re-ranked by total active reading and study duration.`,
          accent: ACCENT_AMBER,
          charts: [
            {
              type: 'bar',
              title: 'Top subjects by total reading time',
              items: subjectsByTime.slice(0, 14).map((s, idx) => ({
                label: s.subjectLabel,
                value: s.activeMs + s.resourceTimeMs,
                displayValue: formatDurationMs(s.activeMs + s.resourceTimeMs),
                color: BAR_PALETTE[(idx + 3) % BAR_PALETTE.length]!,
              })),
            },
          ],
          headers: ['Subject', 'Total Time', 'Page Active', 'File Study', 'Avg Page Read', 'Avg File Read', 'Active Files'],
          rows: subjectsByTime.map((s) => [
            s.subjectLabel,
            formatDurationMs(s.activeMs + s.resourceTimeMs),
            s.activeMs > 0 ? formatDurationMs(s.activeMs) : '-',
            s.resourceTimeMs > 0 ? formatDurationMs(s.resourceTimeMs) : '-',
            s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '-',
            s.resourceAvgTimeMs > 0 ? formatDurationMs(s.resourceAvgTimeMs) : '-',
            s.activeResourceFiles.toLocaleString(),
          ]),
        });
      }
    }
  }

  // 7. Complete Pages Matrix
  sections.push({
    id: 'pages-by-views',
    title: isDetailed ? `All Pages - Sorted by Views (${merged.pages.length})` : 'Top Pages Summary (By Views)',
    subtitle: 'Full outer join of Cloudflare RUM paths and D1 engagement rollups across every recorded route.',
    accent: ACCENT_SLATE,
    charts:
      merged.pages.length > 0
        ? [
            {
              type: 'bar',
              title: 'Top routes by combined views',
              items: merged.pages.slice(0, 12).map((p, idx) => ({
                label: p.path,
                value: p.mergedViews,
                displayValue: `${p.mergedViews.toLocaleString()}${p.avgActiveMs > 0 ? ` (${formatDurationMs(p.avgActiveMs)})` : ''}`,
                color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
              })),
            },
          ]
        : [],
    headers: ['Path', 'Section', 'Views', 'D1', 'RUM', 'Total Time', 'Avg Time', 'Scroll', 'Bounce', 'Opens / Srch'],
    rows: (isDetailed ? merged.pages : merged.pages.slice(0, 30)).map((p) => [
      p.path,
      p.sectionLabel,
      p.mergedViews,
      p.d1Views,
      p.rumVisits,
      p.totalActiveMs > 0 ? formatDurationMs(p.totalActiveMs) : '-',
      p.avgActiveMs > 0 ? formatDurationMs(p.avgActiveMs) : '-',
      p.avgScrollPct !== null ? `${Math.round(p.avgScrollPct)}%` : '-',
      p.bounceRatePct !== null ? `${p.bounceRatePct.toFixed(0)}%` : '-',
      `${p.resourceOpens} / ${p.searches}`,
    ]),
  });

  if (isDetailed) {
    const pagesByTime = [...merged.pages]
      .filter((p) => p.totalActiveMs > 0)
      .sort((a, b) => b.totalActiveMs - a.totalActiveMs || b.avgActiveMs - a.avgActiveMs);
    if (pagesByTime.length > 0) {
      sections.push({
        id: 'pages-by-time',
        title: `All Pages - Sorted by Active Reading Time (${pagesByTime.length})`,
        subtitle: 'Routes where students spent the most total visible reading time, ranked highest first.',
        accent: ACCENT_AMBER,
        charts: [
          {
            type: 'bar',
            title: 'Top routes by active reading time',
            items: pagesByTime.slice(0, 12).map((p, idx) => ({
              label: p.path,
              value: Math.round(p.totalActiveMs / 1000),
              displayValue: `${formatDurationMs(p.totalActiveMs)} (${p.d1Views.toLocaleString()} views)`,
              color: BAR_PALETTE[(idx + 1) % BAR_PALETTE.length]!,
            })),
          },
        ],
        headers: ['Path', 'Section', 'Total Active', 'Avg Active', 'D1 Views', 'Avg Scroll', 'Bounce %'],
        rows: pagesByTime.map((p) => [
          p.path,
          p.sectionLabel,
          formatDurationMs(p.totalActiveMs),
          formatDurationMs(p.avgActiveMs),
          p.d1Views,
          p.avgScrollPct !== null ? `${Math.round(p.avgScrollPct)}%` : '-',
          p.bounceRatePct !== null ? `${p.bounceRatePct.toFixed(0)}%` : '-',
        ]),
      });
    }
  }

  // 8. Audience Breakdown
  sections.push({
    id: 'audience-countries',
    title: `Audience - Countries (${merged.countries.length})`,
    subtitle: 'Complete geographic distribution combining Cloudflare RUM and D1 country tags.',
    accent: ACCENT_INDIGO,
    charts:
      merged.countries.length > 0
        ? [
            {
              type: 'bar',
              title: 'Top countries by volume',
              items: merged.countries.slice(0, 12).map((c, idx) => ({
                label: c.value,
                value: c.primaryCount,
                displayValue: `${c.primaryCount.toLocaleString()} (${c.sharePct.toFixed(1)}%)`,
                color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
              })),
            },
          ]
        : [],
    headers: ['Country', 'Primary Vol.', 'Share %', 'RUM Visits', 'D1 Views', 'D1 Sessions', 'Avg Time'],
    rows: merged.countries.map((c) => [
      c.value,
      c.primaryCount,
      `${c.sharePct.toFixed(1)}%`,
      c.rumVisits,
      c.d1Views,
      c.d1Sessions,
      c.avgActiveMs > 0 ? formatDurationMs(c.avgActiveMs) : '-',
    ]),
  });

  sections.push({
    id: 'audience-devices',
    title: `Audience - Devices (${merged.devices.length}) & Browsers (${merged.browsers.length})`,
    subtitle: 'Device categories merged from RUM and D1, followed by browser share from Cloudflare Web Analytics.',
    accent: ACCENT_VIOLET,
    charts:
      merged.devices.length > 0
        ? [
            {
              type: 'bar',
              title: 'Device split',
              items: merged.devices.map((d, idx) => ({
                label: capitalize(d.value),
                value: d.primaryCount,
                displayValue: `${d.primaryCount.toLocaleString()} (${d.sharePct.toFixed(1)}%)`,
                color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
              })),
            },
          ]
        : [],
    headers: ['Type', 'Name', 'Primary / Visits', 'Share %', 'RUM Visits', 'D1 Views', 'Avg Time'],
    rows: [
      ...merged.devices.map((d) => [
        'Device',
        capitalize(d.value),
        d.primaryCount,
        `${d.sharePct.toFixed(1)}%`,
        d.rumVisits,
        d.d1Views,
        d.avgActiveMs > 0 ? formatDurationMs(d.avgActiveMs) : '-',
      ]),
      ...merged.browsers.map((b) => {
        const totalB = merged.browsers.reduce((s, r) => s + r.visits, 0);
        return [
          'Browser',
          b.label,
          b.visits,
          totalB > 0 ? `${((b.visits / totalB) * 100).toFixed(1)}%` : '-',
          b.visits,
          '-',
          '-',
        ];
      }),
    ],
  });

  sections.push({
    id: 'audience-referrers',
    title: `Audience - Referrers (${merged.referrers.length})`,
    subtitle: 'All referring hosts captured across Cloudflare RUM and D1 entry sessions.',
    accent: ACCENT_TEAL,
    charts:
      merged.referrers.length > 0
        ? [
            {
              type: 'bar',
              title: 'Top referrers',
              items: merged.referrers.slice(0, 12).map((r, idx) => ({
                label: r.value,
                value: r.primaryCount,
                displayValue: `${r.primaryCount.toLocaleString()} (${r.sharePct.toFixed(1)}%)`,
                color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
              })),
            },
          ]
        : [],
    headers: ['Referrer Host', 'Primary Vol.', 'Share %', 'RUM Visits', 'D1 Views', 'D1 Sessions', 'Avg Time'],
    rows: merged.referrers.map((r) => [
      r.value,
      r.primaryCount,
      `${r.sharePct.toFixed(1)}%`,
      r.rumVisits,
      r.d1Views,
      r.d1Sessions,
      r.avgActiveMs > 0 ? formatDurationMs(r.avgActiveMs) : '-',
    ]),
  });

  // 9. Search Queries
  if (merged.searchTerms.length > 0) {
    sections.push({
      id: 'searches',
      title: `All Search Queries (${merged.searchTerms.length})`,
      subtitle: 'Normalized student search terms logged after a 2-second typing pause or result click.',
      accent: ACCENT_AMBER,
      charts: [
        {
          type: 'bar',
          title: 'Top searched terms',
          items: merged.searchTerms.slice(0, 12).map((t, idx) => ({
            label: t.term,
            value: t.searches,
            displayValue: `${t.searches.toLocaleString()} (${t.sharePct.toFixed(1)}%)`,
            color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
          })),
        },
      ],
      headers: ['Query', 'Searches', 'Share %', `Last Searched (${SITE_TIMEZONE_LABEL})`],
      rows: merged.searchTerms.map((t) => [
        t.term,
        t.searches,
        `${t.sharePct.toFixed(1)}%`,
        formatMomentLabel(t.lastSearchedAt),
      ]),
    });
  }

  // 10. Campaign Attribution (UTM)
  if (isDetailed && campaign?.configured && campaign.rows.length > 0) {
    sections.push({
      id: 'campaigns',
      title: `Campaign Attribution - UTM Sources (${campaign.rows.length})`,
      subtitle: `${campaign.total.toLocaleString()} attributed sessions in this window (${campaign.allTimeTotal.toLocaleString()} all time).`,
      accent: ACCENT_INDIGO,
      headers: ['Source', 'Medium', 'Campaign', 'Sessions', `Last Seen (${SITE_TIMEZONE_LABEL})`],
      rows: campaign.rows.map((r) => [
        r.source,
        r.medium ?? '-',
        r.campaign ?? '-',
        r.sessions,
        formatMomentLabel(r.lastSeenAt),
      ]),
    });
  }

  // 11. Doxxmarks Outbound Exits
  if (isDetailed && doxx?.configured && doxx.rows.length > 0) {
    sections.push({
      id: 'doxxmarks',
      title: `Doxxmarks Outbound Exits (${doxx.rows.length})`,
      subtitle: `${doxx.total.toLocaleString()} outbound study sessions in this window (${doxx.allTimeTotal.toLocaleString()} all time).`,
      accent: ACCENT_ROSE,
      headers: ['Entry Point', 'Board', 'Class', 'Subject', 'Clicks', `Last Seen (${SITE_TIMEZONE_LABEL})`],
      rows: doxx.rows.map((r) => [
        r.entry,
        r.board ?? '-',
        r.classSlug ?? '-',
        r.subject ?? '-',
        r.clicks,
        formatMomentLabel(r.lastSeenAt),
      ]),
    });
  }

  // 12. Resource Stats (with top views, reading time & activity charts)
  if (isDetailed && resourceStats?.configured) {
    sections.push(...buildResourceStatsExportSections(resourceStats, merged.rangeLabel));
  }

  // 13. Student Fliky Talkie Prompts
  if (flickyPrompts?.configured && flickyPrompts.prompts.length > 0) {
    sections.push({
      id: 'flicky-prompts',
      title: `Fliky Talkie Student Prompts (${flickyPrompts.totalPrompts})`,
      subtitle: `${flickyPrompts.uniqueUsers} distinct students · ${flickyPrompts.withAttachmentCount} file-attached prompts (attachment signaller only; files are never stored).`,
      accent: ACCENT_INDIGO,
      summaryNotes: [
        { label: 'Total Prompts', value: flickyPrompts.totalPrompts.toLocaleString() },
        { label: 'Distinct Users', value: flickyPrompts.uniqueUsers.toLocaleString() },
        { label: 'File-Attached', value: flickyPrompts.withAttachmentCount.toLocaleString() },
      ],
      headers: ['User ID', 'Prompt', 'File Signal', `Date & Time (${SITE_TIMEZONE_LABEL})`],
      rows: flickyPrompts.prompts.map((p) => [
        p.userId,
        p.prompt ? p.prompt.replace(/\s+/g, ' ').trim() : '[Attachment only - no text prompt]',
        p.hasAttachment ? p.attachmentSignal ?? 'File attached' : 'Text only',
        formatMomentLabel(p.createdAt),
      ]),
    });
  }

  return sections;
}

export function resolveExportMetadata(
  formatLabel: string,
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
  meta?: ExportMeta,
) {
  const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0);
  const baseType = meta?.reportType?.trim()
    ? meta.reportType.trim()
    : sections.length > 2
      ? `${title} - Complete Report`
      : title;
  const formatSuffix = `(${formatLabel})`;
  const reportType = baseType.toLowerCase().includes(formatLabel.toLowerCase())
    ? baseType
    : `${baseType} ${formatSuffix}`;
  const analyticRange = meta?.analyticRange?.trim() ? meta.analyticRange.trim() : rangeLabel;
  const dataSummary =
    meta?.dataSources && meta.dataSources.length > 0
      ? meta.dataSources.join(', ')
      : `${sections.map((s) => s.title).slice(0, 3).join(', ')}${sections.length > 3 ? ` (+${sections.length - 3} more)` : ''}`;
  return {
    reportType: sanitizePdfText(reportType),
    analyticRange: sanitizePdfText(analyticRange),
    dataSummary: sanitizePdfText(dataSummary),
    trackedHost: meta?.trackedHost ? sanitizePdfText(meta.trackedHost) : null,
    totalSections: sections.length,
    totalRows,
  };
}

function formatExportMoment(iso = new Date().toISOString()): string {
  const formatted = formatMomentLabel(iso);
  return formatted.includes(SITE_TIMEZONE_LABEL) ? formatted : `${formatted} (${SITE_TIMEZONE_LABEL})`;
}

/** Exports one or many analytics sections to well-formatted, aligned Markdown (.md). */
export function exportSectionsAsMarkdown(
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
  meta?: ExportMeta,
) {
  const exportedAt = formatExportMoment();
  const resolved = resolveExportMetadata('Markdown', title, rangeLabel, sections, meta);
  const lines: string[] = [
    `# ${BRAND_NAME} - ${title}`,
    '',
    '> Analytics export generated directly from the admin dashboard with zero row truncation.',
    '',
    '| Property | Value |',
    '| :--- | :--- |',
    `| Brand | ${BRAND_NAME} |`,
    `| Export Type | ${resolved.reportType} |`,
    `| Analytic Range | ${resolved.analyticRange} |`,
    `| Data Included | ${resolved.dataSummary} |`,
    ...(resolved.trackedHost ? [`| Tracked Host | ${resolved.trackedHost} |`] : []),
    `| Exported | ${exportedAt} |`,
    `| Volume | ${resolved.totalSections} sections, ${resolved.totalRows.toLocaleString()} total rows |`,
    '',
    '## Contents',
    '',
    ...sections.map((s, i) => {
      const num = String(i + 1).padStart(2, '0');
      return `${num}. [${s.title}](#${slugifyFile(`${num}-${s.title}`)})`;
    }),
    '',
    '---',
    '',
  ];

  sections.forEach((section, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    lines.push(`<a id="${slugifyFile(`${num}-${section.title}`)}"></a>`);
    lines.push(`## ${num}. ${section.title}`, '');
    if (section.subtitle) lines.push(`*${section.subtitle}*`, '');
    if (section.summaryNotes?.length) {
      lines.push(
        '| ' + section.summaryNotes.map((n) => n.label).join(' | ') + ' |',
        '| ' + section.summaryNotes.map(() => ':---:').join(' | ') + ' |',
        '| ' + section.summaryNotes.map((n) => `**${n.value}**`).join(' | ') + ' |',
        '',
      );
    }
    if (section.rows.length > 0) {
      const alignments = section.headers.map((h, colIdx) =>
        isNumericColumnHeader(h, colIdx) ? '---:' : ':---',
      );
      lines.push(`| ${section.headers.join(' | ')} |`);
      lines.push(`| ${alignments.join(' | ')} |`);
      for (const row of section.rows) {
        const escaped = row.map((cell) =>
          String(cell ?? '-')
            .replace(/\|/g, '\\|')
            .replace(/\r?\n/g, ' ')
            .trim(),
        );
        lines.push(`| ${escaped.join(' | ')} |`);
      }
      lines.push('');
    } else {
      lines.push('*No data recorded for this window.*', '');
    }
    lines.push('---', '');
  });

  lines.push(`*Generated by ${BRAND_NAME} on ${exportedAt}.*`, '');

  triggerTextDownload(
    buildExportFilename(title, { rangeLabel: meta?.analyticRange ?? rangeLabel, ext: 'md' }),
    lines.join('\n'),
    'text/markdown',
  );
}

/** Exports one or many analytics sections to a clean, UTF-8 BOM-tagged CSV (.csv). */
export function exportSectionsAsCsv(
  title: string,
  sections: ExportSectionPayload[],
  rangeLabel?: string,
  meta?: ExportMeta,
) {
  const exportedAt = formatExportMoment();
  const resolved = resolveExportMetadata('CSV', title, rangeLabel ?? 'Custom', sections, meta);
  const rows: string[] = [];

  rows.push(['Brand', BRAND_NAME].map(escapeCsvCell).join(','));
  rows.push(['Export Type', resolved.reportType].map(escapeCsvCell).join(','));
  if (rangeLabel || meta?.analyticRange) {
    rows.push(['Analytic Range', resolved.analyticRange].map(escapeCsvCell).join(','));
  }
  rows.push(['Data Included', resolved.dataSummary].map(escapeCsvCell).join(','));
  if (resolved.trackedHost) {
    rows.push(['Tracked Host', resolved.trackedHost].map(escapeCsvCell).join(','));
  }
  rows.push(['Exported', exportedAt].map(escapeCsvCell).join(','));
  rows.push(['Total Sections / Rows', `${resolved.totalSections} sections / ${resolved.totalRows} rows`].map(escapeCsvCell).join(','));
  rows.push('');

  if (sections.length === 1) {
    const s = sections[0]!;
    rows.push(s.headers.map(escapeCsvCell).join(','));
    for (const r of s.rows) {
      rows.push(r.map(escapeCsvCell).join(','));
    }
    triggerTextDownload(
      buildExportFilename(title, { rangeLabel: meta?.analyticRange ?? rangeLabel, ext: 'csv' }),
      `\uFEFF${rows.join('\r\n')}\r\n`,
      'text/csv',
    );
    return;
  }

  sections.forEach((section, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    rows.push([`SECTION ${num}`, section.title].map(escapeCsvCell).join(','));
    if (section.subtitle) {
      rows.push(['Note', section.subtitle].map(escapeCsvCell).join(','));
    }
    rows.push(section.headers.map(escapeCsvCell).join(','));
    if (section.rows.length > 0) {
      for (const r of section.rows) {
        rows.push(r.map(escapeCsvCell).join(','));
      }
    } else {
      rows.push(escapeCsvCell('No data recorded for this window.'));
    }
    rows.push('');
  });

  triggerTextDownload(
    buildExportFilename(title, { rangeLabel: meta?.analyticRange ?? rangeLabel, ext: 'csv' }),
    `\uFEFF${rows.join('\r\n')}\r\n`,
    'text/csv',
  );
}

/**
 * Renders a crisp, clean, publication-grade multi-page PDF with:
 * - NO dark/colored header strip — clean editorial white header with `lambda.` branding & aspect-locked logo
 * - Sanitized WinAnsi-safe typography preventing weird character gaps or wraps
 * - Clickable internal hyperlinks on every Report Index entry jumping to its section page
 * - Native vector horizontal bar charts AND vector line trend chart
 * - Rounded table outer frames with clean horizontal row rules and right/left data alignment
 * - Exact footer on every page showing `XX - Section Name` and `Page X of Y`
 */
export async function exportSectionsAsPdf(
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
  options: { includeIndex?: boolean; meta?: ExportMeta } = {},
) {
  const [{ jsPDF }, autoTableMod, logoDataUrl] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadLogoPngDataUrl(),
  ]);
  const autoTable = autoTableMod.default;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 36;
  const contentWidth = pageWidth - marginX * 2;
  const exportedAt = formatExportMoment();
  const cleanTitle = sanitizePdfText(title);
  const cleanRange = sanitizePdfText(rangeLabel);
  const cleanExported = sanitizePdfText(exportedAt);
  const includeIndex = options.includeIndex ?? sections.length > 2;
  const resolvedMeta = resolveExportMetadata('PDF', title, rangeLabel, sections, options.meta);

  const pageSectionMeta = new Map<number, { number: number; title: string }>();
  const registerPageMeta = (pageNum: number, sectionNumber: number, sectionTitle: string) => {
    pageSectionMeta.set(pageNum, { number: sectionNumber, title: sanitizePdfText(sectionTitle) });
  };

  /** Clean white running header with square 1:1 logo emblem and `lambda.` wordmark — NO colored strip. */
  const drawRunningHeader = (accent: [number, number, number]) => {
    const logoSize = 18;
    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', marginX, 23, logoSize, logoSize);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    const brandEndX = (logoDataUrl ? marginX + logoSize + 7 : marginX) + doc.getTextWidth(BRAND_NAME);
    doc.text(BRAND_NAME, logoDataUrl ? marginX + logoSize + 7 : marginX, 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    const maxMetaW = Math.max(160, pageWidth - marginX - brandEndX - 18);
    const headerMeta = fitPdfTextToWidth(
      `${resolvedMeta.reportType}  |  ${resolvedMeta.analyticRange}`,
      maxMetaW,
      (s) => doc.getTextWidth(s),
    );
    doc.text(headerMeta, pageWidth - marginX, 30, { align: 'right' });
    doc.setFontSize(7.2);
    doc.setTextColor(148, 163, 184);
    const exportedLine = fitPdfTextToWidth(`Exported ${cleanExported}`, maxMetaW, (s) => doc.getTextWidth(s));
    doc.text(exportedLine, pageWidth - marginX, 41, { align: 'right' });

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.7);
    doc.line(marginX, 50, pageWidth - marginX, 50);

    // Subtle tiny accent tick on left end of rule (never a full strip)
    doc.setDrawColor(accent[0], accent[1], accent[2]);
    doc.setLineWidth(1.6);
    doc.line(marginX, 50, marginX + 34, 50);
  };

  const drawSectionHeading = (
    heading: string,
    subtitle: string | undefined,
    sectionNumber: number,
    accent: [number, number, number],
  ): number => {
    drawRunningHeader(accent);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.text(`SECTION ${String(sectionNumber).padStart(2, '0')}`, marginX, 72);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    const titleLines = doc.splitTextToSize(sanitizePdfText(heading), contentWidth) as string[];
    doc.text(titleLines, marginX, 90);

    let nextY = 90 + Math.max(0, titleLines.length - 1) * 19 + 14;
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      const subLines = doc.splitTextToSize(sanitizePdfText(subtitle), contentWidth) as string[];
      doc.text(subLines, marginX, nextY);
      nextY += subLines.length * 11.5 + 8;
    } else {
      nextY += 4;
    }

    doc.setDrawColor(241, 245, 249);
    doc.setLineWidth(0.75);
    doc.line(marginX, nextY, pageWidth - marginX, nextY);

    // On standalone section PDFs (no cover page), include compact Export Metadata ribbon right below header
    if (!includeIndex && sectionNumber === 1) {
      const metaY = nextY + 8;
      const col1X = marginX + 10;
      const col2X = marginX + 174;
      const col3X = marginX + 332;
      const col1W = 152;
      const col2W = 146;
      const col3W = Math.max(100, pageWidth - marginX - col3X - 10);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      const splitLimited = (val: string, w: number) => {
        const lines = doc.splitTextToSize(sanitizePdfText(val), w) as string[];
        if (lines.length <= 2) return lines;
        return [lines[0]!, fitPdfTextToWidth(lines.slice(1).join(' '), w, (s) => doc.getTextWidth(s))];
      };
      const tLines = splitLimited(resolvedMeta.reportType, col1W);
      const rLines = splitLimited(resolvedMeta.analyticRange, col2W);
      const dLines = splitLimited(resolvedMeta.dataSummary, col3W);
      const maxMetaLines = Math.max(tLines.length, rLines.length, dLines.length, 1);
      const metaBoxH = 22 + maxMetaLines * 10.5 + 6;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.65);
      doc.roundedRect(marginX, metaY, contentWidth, metaBoxH, 6, 6, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(100, 116, 139);
      doc.text('TYPE', col1X, metaY + 12);
      doc.text('ANALYTIC RANGE', col2X, metaY + 12);
      doc.text('DATA', col3X, metaY + 12);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(15, 23, 42);
      doc.text(tLines, col1X, metaY + 24);
      doc.text(rLines, col2X, metaY + 24);
      doc.text(dLines, col3X, metaY + 24);

      return metaY + metaBoxH + 12;
    }

    return nextY + 14;
  };

  /** Draws a clean vector horizontal bar chart inside a rounded light card, automatically paginating if tall. */
  const drawBarChart = (
    chart: ExportBarChart,
    startY: number,
    sectionNumber: number,
    sectionTitle: string,
    accent: [number, number, number],
  ): number => {
    const valid = chart.items.filter((i) => Number.isFinite(i.value) && i.value >= 0);
    if (valid.length === 0) return startY;

    const maxVal = Math.max(1, ...valid.map((i) => i.value));
    const rowHeight = 19;
    const footerSafeBottom = pageHeight - 58;

    // Measure label & display-value column bounds using jsPDF font metrics so text never overlaps tracks
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const maxDisplayMeasured = valid.reduce(
      (best, it) => Math.max(best, doc.getTextWidth(sanitizePdfText(it.displayValue))),
      0,
    );
    const valColW = Math.min(Math.round(contentWidth * 0.32), Math.max(76, Math.ceil(maxDisplayMeasured) + 12));
    const labelColW = Math.min(182, Math.max(122, Math.round(contentWidth * 0.31)));
    const barTrackX = marginX + 14 + labelColW + 8;
    const barTrackW = Math.max(72, contentWidth - 28 - labelColW - 8 - valColW);

    let y = startY;
    let cursor = 0;

    while (cursor < valid.length) {
      const minNeeded = 32 + Math.min(4, valid.length - cursor) * rowHeight + 12;
      if (y + minNeeded > footerSafeBottom) {
        doc.addPage();
        registerPageMeta(doc.getNumberOfPages(), sectionNumber, sectionTitle);
        drawRunningHeader(accent);
        y = 64;
      }

      const maxRowsThatFit = Math.max(1, Math.floor((footerSafeBottom - y - 44) / rowHeight));
      const chunk = valid.slice(cursor, cursor + maxRowsThatFit);
      const cardHeight = 32 + chunk.length * rowHeight + 10;
      const chunkTitle =
        cursor === 0
          ? sanitizePdfText(chart.title)
          : `${sanitizePdfText(chart.title)} (cont.)`;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.65);
      doc.roundedRect(marginX, y, contentWidth, cardHeight, 7, 7, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      const safeChartTitle = fitPdfTextToWidth(chunkTitle, contentWidth - 28, (s) => doc.getTextWidth(s));
      doc.text(safeChartTitle, marginX + 14, y + 18);

      let barY = y + 32;
      for (const item of chunk) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.9);
        doc.setTextColor(51, 65, 85);
        const fittedLabel = fitPdfTextToWidth(item.label, labelColW, (s) => doc.getTextWidth(s));
        doc.text(fittedLabel, marginX + 14, barY + 7);

        doc.setFillColor(226, 232, 240);
        doc.roundedRect(barTrackX, barY, barTrackW, 8, 2.5, 2.5, 'F');

        const color = item.color ?? accent;
        const pct = Math.max(0, Math.min(1, item.value / maxVal));
        if (item.value > 0) {
          doc.setFillColor(color[0], color[1], color[2]);
          doc.roundedRect(barTrackX, barY, Math.max(5, barTrackW * pct), 8, 2.5, 2.5, 'F');
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        const fittedVal = fitPdfTextToWidth(item.displayValue, valColW - 6, (s) => doc.getTextWidth(s));
        doc.text(fittedVal, marginX + contentWidth - 14, barY + 7, { align: 'right' });

        barY += rowHeight;
      }

      y += cardHeight + 14;
      cursor += chunk.length;
    }

    return y;
  };

  /** Draws a crisp native vector line chart (trend lines, grid, ticks, legend) inside a rounded frame. */
  const drawLineChart = (
    chart: ExportLineChart,
    startY: number,
    sectionNumber: number,
    sectionTitle: string,
    accent: [number, number, number],
  ): number => {
    const count = chart.labels.length;
    if (count < 2 || chart.series.length === 0) return startY;

    // Measure legend width beforehand to decide whether it shares the top row or drops cleanly to row 2
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const legendWidth = chart.series.reduce((sum, s) => sum + doc.getTextWidth(sanitizePdfText(s.label)) + 22, 0);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    const titleStr = sanitizePdfText(chart.title);
    const titleWidth = doc.getTextWidth(titleStr);
    const legendDropsToRow2 = marginX + 14 + titleWidth + 18 + legendWidth > marginX + contentWidth - 14;

    const cardH = legendDropsToRow2 ? 182 : 170;
    let y = startY;
    if (y + cardH > pageHeight - 58) {
      doc.addPage();
      registerPageMeta(doc.getNumberOfPages(), sectionNumber, sectionTitle);
      drawRunningHeader(accent);
      y = 64;
    }

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.65);
    doc.roundedRect(marginX, y, contentWidth, cardH, 7, 7, 'FD');

    // Title & optional subtitle
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    const maxTitleW = legendDropsToRow2 ? contentWidth - 28 : Math.max(140, contentWidth - 28 - legendWidth - 12);
    doc.text(fitPdfTextToWidth(titleStr, maxTitleW, (s) => doc.getTextWidth(s)), marginX + 14, y + 18);

    let subY = y + 29;
    if (legendDropsToRow2) {
      // Draw legend aligned cleanly from left under title
      let lx = marginX + 20;
      const ly = y + 32;
      for (const s of chart.series) {
        const lbl = sanitizePdfText(s.label);
        doc.setFillColor(s.color[0], s.color[1], s.color[2]);
        doc.circle(lx, ly - 2.5, 2.8, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(51, 65, 85);
        doc.text(lbl, lx + 7, ly);
        lx += doc.getTextWidth(lbl) + 22;
      }
      subY = y + 43;
    } else {
      let legendX = marginX + contentWidth - 14;
      for (let i = chart.series.length - 1; i >= 0; i--) {
        const s = chart.series[i]!;
        const lbl = sanitizePdfText(s.label);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        const tw = doc.getTextWidth(lbl);
        doc.setTextColor(51, 65, 85);
        doc.text(lbl, legendX, y + 18, { align: 'right' });
        doc.setFillColor(s.color[0], s.color[1], s.color[2]);
        doc.circle(legendX - tw - 6, y + 15.5, 2.8, 'F');
        legendX -= tw + 22;
      }
    }

    if (chart.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const subFit = fitPdfTextToWidth(chart.subtitle, contentWidth - 28, (s) => doc.getTextWidth(s));
      doc.text(subFit, marginX + 14, subY);
    }

    const plotLeft = marginX + 44;
    const plotRight = marginX + contentWidth - 16;
    const plotTop = legendDropsToRow2 ? y + (chart.subtitle ? 56 : 44) : y + 42;
    const plotBottom = y + cardH - 26;
    const plotW = plotRight - plotLeft;
    const plotH = plotBottom - plotTop;

    const allVals = chart.series.flatMap((s) => s.values);
    const maxVal = Math.max(1, ...allVals);
    const gridSteps = 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    for (let g = 0; g <= gridSteps; g++) {
      const ratio = g / gridSteps;
      const gy = plotBottom - ratio * plotH;
      const tickVal = Math.round(maxVal * ratio);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(g === 0 ? 0.7 : 0.45);
      doc.line(plotLeft, gy, plotRight, gy);
      doc.setTextColor(100, 116, 139);
      doc.text(tickVal.toLocaleString(), plotLeft - 6, gy + 2.5, { align: 'right' });
    }

    // X-axis tick labels (evenly spaced up to 7 labels so labels never collide)
    const maxTicks = Math.min(7, count);
    const tickIndices = new Set<number>();
    for (let i = 0; i < maxTicks; i++) {
      tickIndices.add(Math.round((i * (count - 1)) / Math.max(1, maxTicks - 1)));
    }
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    for (const ti of tickIndices) {
      const tx = plotLeft + (ti / (count - 1)) * plotW;
      const align = ti === 0 ? 'left' : ti === count - 1 ? 'right' : 'center';
      const tickText = fitPdfTextToWidth(chart.labels[ti] ?? '', 68, (s) => doc.getTextWidth(s));
      doc.text(tickText, tx, plotBottom + 13, { align });
    }

    // Series lines & point markers
    for (const s of chart.series) {
      doc.setDrawColor(s.color[0], s.color[1], s.color[2]);
      doc.setLineWidth(1.65);
      const pts: Array<[number, number]> = s.values.map((v, idx) => {
        const px = plotLeft + (idx / (count - 1)) * plotW;
        const py = plotBottom - (Math.max(0, v) / maxVal) * plotH;
        return [px, py];
      });
      for (let i = 1; i < pts.length; i++) {
        doc.line(pts[i - 1]![0], pts[i - 1]![1], pts[i]![0], pts[i]![1]);
      }
      if (pts.length <= 28) {
        doc.setFillColor(255, 255, 255);
        doc.setLineWidth(1.2);
        for (const [px, py] of pts) {
          doc.circle(px, py, 2.2, 'FD');
        }
      }
    }

    return y + cardH + 14;
  };

  const sectionStartPages: number[] = [];

  // Render every section cleanly on its own starting page
  sections.forEach((sec, idx) => {
    if (includeIndex || idx > 0) {
      doc.addPage();
    }
    const accent = sec.accent ?? BAR_PALETTE[idx % BAR_PALETTE.length]!;
    const startPage = doc.getNumberOfPages();
    sectionStartPages.push(startPage);
    registerPageMeta(startPage, idx + 1, sec.title);

    let y = drawSectionHeading(sec.title, sec.subtitle, idx + 1, accent);

    if (sec.summaryNotes && sec.summaryNotes.length > 0) {
      const gap = 10;
      const boxW = (contentWidth - (sec.summaryNotes.length - 1) * gap) / sec.summaryNotes.length;
      sec.summaryNotes.forEach((note, i) => {
        const x = marginX + i * (boxW + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.7);
        doc.roundedRect(x, y, boxW, 48, 7, 7, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(sanitizePdfText(note.label), x + 11, y + 17, { maxWidth: boxW - 22 });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13.5);
        doc.setTextColor(15, 23, 42);
        doc.text(sanitizePdfText(note.value), x + 11, y + 36, { maxWidth: boxW - 22 });
      });
      y += 62;
    }

    if (sec.charts && sec.charts.length > 0) {
      for (const chart of sec.charts) {
        if (chart.type === 'line') {
          y = drawLineChart(chart, y, idx + 1, sec.title, accent);
        } else {
          y = drawBarChart(chart, y, idx + 1, sec.title, accent);
        }
      }
    }

    if (y > pageHeight - 108) {
      doc.addPage();
      registerPageMeta(doc.getNumberOfPages(), idx + 1, sec.title);
      drawRunningHeader(accent);
      y = 64;
    }

    const colCount = sec.headers.length;
    const fontSize = colCount >= 10 ? 7 : colCount >= 8 ? 7.5 : 8.2;
    const cellPadding = colCount >= 10 ? 4.2 : 5.5;
    const cleanHeaders = sec.headers.map((h) => sanitizePdfText(h));
    const cleanBody =
      sec.rows.length > 0
        ? sec.rows.map((r) => r.map((v) => sanitizePdfText(v)))
        : [['No data recorded for this window.']];

    // Track per-page table bounds so we can wrap each table fragment in a crisp rounded border!
    const pageTableBounds = new Map<number, { top: number; bottom: number }>();

    autoTable(doc, {
      startY: y,
      head: [cleanHeaders],
      body: cleanBody,
      margin: { left: marginX, right: marginX, top: 62, bottom: 52 },
      tableLineWidth: 0,
      styles: {
        font: 'helvetica',
        fontSize,
        cellPadding,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: { top: 0, right: 0, bottom: 0.4, left: 0 },
        overflow: 'linebreak',
        valign: 'middle',
      },
      headStyles: {
        fillColor: [255, 255, 255],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize,
        cellPadding: cellPadding + 1,
        lineColor: accent,
        lineWidth: { top: 0, right: 0, bottom: 1.2, left: 0 },
      },
      alternateRowStyles: {
        fillColor: [250, 251, 253],
      },
      didParseCell: (hookData) => {
        const colIdx = hookData.column.index;
        const header = cleanHeaders[colIdx] ?? '';
        const shouldRightAlign =
          isNumericColumnHeader(header, colIdx) ||
          (hookData.section === 'body' && colIdx > 0 && isLikelyNumericValue(String(hookData.cell.raw ?? '')));
        if (hookData.section === 'head' || hookData.section === 'body') {
          hookData.cell.styles.halign = shouldRightAlign ? 'right' : 'left';
        }
      },
      didDrawCell: (hookData) => {
        const p = doc.getCurrentPageInfo().pageNumber;
        const prev = pageTableBounds.get(p);
        const cellTop = hookData.cell.y;
        const cellBottom = hookData.cell.y + hookData.cell.height;
        if (!prev) {
          pageTableBounds.set(p, { top: cellTop, bottom: cellBottom });
        } else {
          if (cellTop < prev.top) prev.top = cellTop;
          if (cellBottom > prev.bottom) prev.bottom = cellBottom;
        }
      },
      didDrawPage: () => {
        const p = doc.getCurrentPageInfo().pageNumber;
        registerPageMeta(p, idx + 1, sec.title);
        if (p !== startPage) {
          drawRunningHeader(accent);
        }
      },
    });

    // Draw crisp rounded outer border around each page's table segment!
    const currentPageAfter = doc.getNumberOfPages();
    for (const [p, bounds] of pageTableBounds.entries()) {
      doc.setPage(p);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.85);
      doc.roundedRect(marginX, bounds.top, contentWidth, bounds.bottom - bounds.top, 6, 6, 'S');
    }
    doc.setPage(currentPageAfter);
  });

  // Draw clean white editorial Cover, Export Metadata card, KPI tiles & Clickable Report Index on Page 1
  if (includeIndex) {
    doc.setPage(1);

    // Top row: crisp square 1:1 `lambda.` emblem + balanced wordmark + right-aligned meta
    const coverLogoSize = 36;
    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', marginX, 33, coverLogoSize, coverLogoSize);
    }
    const brandX = logoDataUrl ? marginX + coverLogoSize + 11 : marginX;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(21);
    doc.text(BRAND_NAME, brandX, 50);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('ANALYTICS & INSIGHTS REPORT', brandX, 63);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(cleanRange, pageWidth - marginX, 50, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`Exported ${cleanExported}`, pageWidth - marginX, 63, { align: 'right' });

    // Clean thin hairline rule
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.8);
    doc.line(marginX, 80, pageWidth - marginX, 80);

    // Report title block
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(15, 23, 42);
    doc.text(cleanTitle, marginX, 108, { maxWidth: contentWidth });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Complete un-truncated analytics report across ${resolvedMeta.totalSections} sections (${resolvedMeta.totalRows.toLocaleString()} rows) and ${doc.getNumberOfPages()} pages.`,
      marginX,
      125,
      { maxWidth: contentWidth },
    );

    // Structured Export Metadata card (Type, Analytic Range, Data Sources, Scope & Timestamp)
    const metaCardY = 138;
    const metaCardH = 74;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.roundedRect(marginX, metaCardY, contentWidth, metaCardH, 7, 7, 'FD');

    // Subtle accent bar on left edge of metadata card
    doc.setFillColor(ACCENT_INDIGO[0], ACCENT_INDIGO[1], ACCENT_INDIGO[2]);
    doc.roundedRect(marginX, metaCardY, 3.5, metaCardH, 2, 2, 'F');

    const halfColW = (contentWidth - 36) / 2;
    const col1X = marginX + 14;
    const col2X = marginX + 14 + halfColW + 10;

    // Row 1 inside metadata card: EXPORT TYPE & ANALYTIC RANGE
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text('EXPORT TYPE', col1X, metaCardY + 15);
    doc.text('ANALYTIC RANGE', col2X, metaCardY + 15);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(resolvedMeta.reportType, col1X, metaCardY + 26, { maxWidth: halfColW });
    doc.text(resolvedMeta.analyticRange, col2X, metaCardY + 26, { maxWidth: halfColW });

    // Row 2 inside metadata card: DATA INCLUDED & SCOPE / EXPORTED
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text('DATA INCLUDED', col1X, metaCardY + 42);
    doc.text('SCOPE & GENERATED', col2X, metaCardY + 42);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(51, 65, 85);
    const dataLines = (doc.splitTextToSize(resolvedMeta.dataSummary, halfColW) as string[]).slice(0, 2);
    doc.text(dataLines, col1X, metaCardY + 53);
    const scopeStr = `${resolvedMeta.totalSections} sections | ${resolvedMeta.totalRows.toLocaleString()} rows${resolvedMeta.trackedHost ? ` | ${resolvedMeta.trackedHost}` : ''} | ${cleanExported}`;
    const scopeLines = (doc.splitTextToSize(scopeStr, halfColW) as string[]).slice(0, 2);
    doc.text(scopeLines, col2X, metaCardY + 53);

    // Light KPI summary cards on white cover
    const coverNotes = sections[0]?.summaryNotes ?? [];
    if (coverNotes.length > 0) {
      const gap = 10;
      const boxW = (contentWidth - (coverNotes.length - 1) * gap) / coverNotes.length;
      const kpiY = metaCardY + metaCardH + 12;
      coverNotes.forEach((n, i) => {
        const x = marginX + i * (boxW + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.75);
        doc.roundedRect(x, kpiY, boxW, 44, 7, 7, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.3);
        doc.setTextColor(100, 116, 139);
        const fittedNoteLbl = fitPdfTextToWidth(n.label, boxW - 22, (s) => doc.getTextWidth(s));
        doc.text(fittedNoteLbl, x + 11, kpiY + 15);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.setTextColor(15, 23, 42);
        const fittedNoteVal = fitPdfTextToWidth(n.value, boxW - 22, (s) => doc.getTextWidth(s));
        doc.text(fittedNoteVal, x + 11, kpiY + 33);
      });
    }

    // Dynamic clickable Table of Contents (2-column layout for spaciousness)
    const indexTopY = 294;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.text('Report Index', marginX, indexTopY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text('Click any row to jump directly to that section', pageWidth - marginX, indexTopY, {
      align: 'right',
    });

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.line(marginX, indexTopY + 9, pageWidth - marginX, indexTopY + 9);

    const useTwoCols = sections.length > 9;
    const colGap = 24;
    const colWidth = useTwoCols ? (contentWidth - colGap) / 2 : contentWidth;
    const perCol = useTwoCols ? Math.ceil(sections.length / 2) : sections.length;

    sections.forEach((sec, idx) => {
      const col = useTwoCols && idx >= perCol ? 1 : 0;
      const rowInCol = col === 0 ? idx : idx - perCol;
      const x = marginX + col * (colWidth + colGap);
      const y = indexTopY + 30 + rowInCol * 40;
      if (y > pageHeight - 106) return;

      const targetPage = sectionStartPages[idx] ?? idx + 2;
      const accent = sec.accent ?? BAR_PALETTE[idx % BAR_PALETTE.length]!;
      const cleanSecTitle = sanitizePdfText(sec.title);
      const shortTitle =
        cleanSecTitle.length > (useTwoCols ? 36 : 70)
          ? `${cleanSecTitle.slice(0, useTwoCols ? 34 : 68)}...`
          : cleanSecTitle;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(accent[0], accent[1], accent[2]);
      doc.text(String(idx + 1).padStart(2, '0'), x, y);

      doc.setTextColor(15, 23, 42);
      doc.setFontSize(9);
      doc.text(shortTitle, x + 20, y, { maxWidth: colWidth - 58 });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(accent[0], accent[1], accent[2]);
      doc.text(`p.${targetPage}`, x + colWidth, y, { align: 'right' });

      if (sec.subtitle) {
        const cleanSub = sanitizePdfText(sec.subtitle);
        const brief =
          cleanSub.length > (useTwoCols ? 50 : 96)
            ? `${cleanSub.slice(0, useTwoCols ? 48 : 94)}...`
            : cleanSub;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(brief, x + 20, y + 12, { maxWidth: colWidth - 26 });
      }

      doc.setDrawColor(241, 245, 249);
      doc.setLineWidth(0.5);
      doc.line(x, y + 23, x + colWidth, y + 23);

      // Clickable internal PDF hyperlink jumping straight to targetPage!
      doc.link(x, y - 11, colWidth, 34, { pageNumber: targetPage });
    });

    // Bottom about box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.7);
    doc.roundedRect(marginX, pageHeight - 98, contentWidth, 48, 7, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('About this export', marginX + 12, pageHeight - 80);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Generated client-side by ${BRAND_NAME} on ${cleanExported}. Contains complete class-sorted, subject-sorted, route-level, audience, search, campaign, outbound exit, and resource activity tables with vector charts and clickable navigation.`,
      marginX + 12,
      pageHeight - 66,
      { maxWidth: contentWidth - 24 },
    );
  }

  // Patch footer on EVERY page with exact section number + section name and Page X of Y
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.55);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);

    const meta = pageSectionMeta.get(p);
    const leftFooter =
      p === 1 && includeIndex
        ? `${BRAND_NAME}  |  ${cleanTitle}  |  Report Index`
        : meta
          ? `${String(meta.number).padStart(2, '0')} - ${meta.title}`
          : `${BRAND_NAME}  |  ${cleanTitle}`;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text(leftFooter, marginX, pageHeight - 22, { maxWidth: contentWidth - 110 });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(`${BRAND_NAME}  |  Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 22, {
      align: 'right',
    });
  }

  doc.save(buildExportFilename(title, { rangeLabel: options.meta?.analyticRange ?? rangeLabel, ext: 'pdf' }));
}

export async function runAnalyticsExport(
  format: ExportFormat,
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
  options?: { includeIndex?: boolean; meta?: ExportMeta },
) {
  if (format === 'md') {
    exportSectionsAsMarkdown(title, rangeLabel, sections, options?.meta);
  } else if (format === 'csv') {
    exportSectionsAsCsv(title, sections, rangeLabel, options?.meta);
  } else {
    await exportSectionsAsPdf(title, rangeLabel, sections, options);
  }
}

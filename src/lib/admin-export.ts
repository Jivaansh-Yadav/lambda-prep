import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminResourceStatsResult,
} from './admin-server';
import type { ClassSubjectAnalytics } from './analytics-breakdown';
import type { MergedDeepAnalytics } from './analytics-merge';
import { formatDurationMs } from './engagement-metrics';
import { formatMomentLabel, SITE_TIMEZONE_LABEL } from './time-labels';
import { downloadCsv } from '@/components/lambda-prep/admin-analytics/admin-ui';

export type ExportFormat = 'pdf' | 'md' | 'csv';

export type ExportBarItem = {
  label: string;
  value: number;
  displayValue: string;
  color?: [number, number, number];
};

export type ExportBarChart = {
  title: string;
  items: ExportBarItem[];
};

export type ExportSectionPayload = {
  id: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryNotes?: Array<{ label: string; value: string }>;
  /** Optional native vector bar chart(s) rendered above the table in PDF exports. */
  charts?: ExportBarChart[];
  /** Accent RGB color used for table headers and section numbers in PDF exports. */
  accent?: [number, number, number];
};

export type ExportAnalyticsExtras = {
  breakdown?: ClassSubjectAnalytics;
  campaign?: AdminCampaignResult | null;
  doxx?: AdminOutboundResult | null;
  resourceStats?: AdminResourceStatsResult | null;
};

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

/** Rasterizes `/lambda-prep-logo.svg` into a PNG data URL for crisp embedding in jsPDF. */
async function loadLogoPngDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Logo load failed'));
      img.src = LOGO_URL;
    });
    const size = 200;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, 10, 10, size - 20, size - 20);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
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

function formatDeltaText(val: number | null, unit: '%' | 'pt' = '%'): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  return `${sign}${Math.abs(val).toFixed(unit === 'pt' ? 1 : 0)}${unit}`;
}

function capitalize(raw: string): string {
  if (!raw) return raw;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Builds complete, un-truncated structured sections with vector charts for PDF / MD / CSV exports. */
export function buildAnalyticsExportSections(
  merged: MergedDeepAnalytics,
  mode: 'summary' | 'detailed',
  extras: ExportAnalyticsExtras = {},
): ExportSectionPayload[] {
  const { summary, deltas } = merged;
  const { breakdown, campaign, doxx, resourceStats } = extras;
  const isDetailed = mode === 'detailed';

  const windowAuditNote =
    merged.range === '24h'
      ? 'Rolling 24-hour window (hourly UTC buckets for Cloudflare Traffic/RUM, D1 hourly site/resource rollups, and exact timestamps for ratings/comments/shares/campaigns/exits).'
      : merged.range === 'today'
        ? `Current calendar day in ${SITE_TIMEZONE_LABEL} (from 00:00 ${SITE_TIMEZONE_LABEL} to export time across all cards and tables).`
        : `Selected window (${merged.bucket === 'hour' ? 'hourly' : 'daily'} aggregation).`;

  const kpiSection: ExportSectionPayload = {
    id: 'kpis',
    title: 'Executive KPI Snapshot',
    subtitle: `${windowAuditNote}`,
    accent: ACCENT_INDIGO,
    summaryNotes: [
      { label: 'Total Views', value: summary.pageViews.toLocaleString() },
      { label: 'Sessions', value: summary.visits.toLocaleString() },
      { label: 'Avg Read Time', value: summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—' },
      { label: 'Bounce Rate', value: summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—' },
    ],
    headers: ['Metric', 'Value', 'Prior Period Delta', 'Details & Source'],
    rows: [
      ['Total page views', summary.pageViews.toLocaleString(), formatDeltaText(deltas.viewsPct), `Primary source: ${summary.pageViewsSource} (Edge ${summary.cfPageLoads.toLocaleString()} · D1 ${summary.d1Views.toLocaleString()})`],
      ['Sessions / visits', summary.visits.toLocaleString(), formatDeltaText(deltas.sessionsPct), `Primary source: ${summary.visitsSource} (CF ${summary.cfVisits.toLocaleString()} · RUM ${summary.rumVisits.toLocaleString()} · D1 ${summary.d1Sessions.toLocaleString()})`],
      ['Pages per session', summary.visits > 0 ? (summary.pageViews / summary.visits).toFixed(2) : '—', '—', 'Calculated from headline views ÷ sessions'],
      ['Avg active reading time', summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—', formatDeltaText(deltas.avgActivePct), `${formatDurationMs(summary.totalActiveMs)} total visible active time`],
      ['Avg session reading time', summary.avgSessionMs > 0 ? formatDurationMs(summary.avgSessionMs) : '—', '—', 'Total active reading time ÷ D1 sessions'],
      ['Avg scroll depth', summary.avgScrollPct !== null ? `${summary.avgScrollPct.toFixed(1)}%` : '—', '—', `${summary.scrolled50Views.toLocaleString()} views reached ≥ 50% scroll depth`],
      ['Deep scroll rate (50%+)', summary.scrolled50Pct !== null ? `${summary.scrolled50Pct.toFixed(1)}%` : '—', '—', 'Share of daily views scrolled at least halfway'],
      ['Bounce rate', summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—', formatDeltaText(deltas.bounceRatePts, 'pt'), `${summary.bounceSessions.toLocaleString()} single-page visits of ${summary.d1Sessions.toLocaleString()} sessions`],
      ['Total student actions', summary.totalActions.toLocaleString(), formatDeltaText(deltas.actionsPct), `${summary.resourceOpens} opens · ${summary.searches} searches · ${summary.socialActions} social · ${summary.outboundClicks} exits`],
      ['Resource opens', summary.resourceOpens.toLocaleString(), '—', `Catalog views: ${summary.catalogResourceViews.toLocaleString()}`],
      ['Searches', summary.searches.toLocaleString(), '—', 'Privacy-safe normalized search queries'],
      ['Ratings / Shares / Comments', `${summary.ratings} / ${summary.shares} / ${summary.comments}`, '—', `${summary.socialActions.toLocaleString()} total community actions`],
      ['Doxxmarks outbound exits', summary.outboundClicks.toLocaleString(), '—', 'Tracked outbound study sessions'],
      ['D1 daily writes estimate', `~${summary.todayWritesEstimate.toLocaleString()}`, '—', `${((summary.todayWritesEstimate / 100_000) * 100).toFixed(1)}% of 100,000/day free-tier limit`],
    ],
  };

  const sections: ExportSectionPayload[] = [kpiSection];

  // 2. Source comparison (always rich in detailed, concise in summary)
  if (isDetailed) {
    sections.push({
      id: 'source-comparison',
      title: 'D1 vs RUM vs Edge Source Comparison',
      subtitle: 'Diagnoses ad-blocker gaps, bot traffic, SPA navigations, and tracking coverage across all 3 data pipelines.',
      accent: ACCENT_VIOLET,
      charts: [
        {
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
        ['In-site D1 Tracker', summary.d1Views.toLocaleString(), summary.d1Sessions.toLocaleString(), summary.d1VsCfRatioPct !== null ? `${summary.d1VsCfRatioPct.toFixed(1)}%` : '—', 'SPA route switches, reading time, scroll, bounce, searches'],
        ['Cloudflare Web Analytics (RUM)', '—', summary.rumVisits.toLocaleString(), summary.rumCoveragePct !== null ? `${summary.rumCoveragePct.toFixed(1)}%` : '—', 'Browsers, devices, countries, referrers at zero D1 cost'],
        ['Cloudflare Edge (Zone HTTP)', summary.cfPageLoads.toLocaleString(), summary.cfVisits.toLocaleString(), '100.0%', 'Ad-blocker-proof server/edge page-load baseline'],
        ['Window methodology', merged.usesRollingHourlyTotals ? 'Hourly D1 rollup' : 'Daily IST rollup', merged.bucket === 'hour' ? 'Hourly buckets' : 'Daily buckets', '—', merged.trackedHost ? `Host: ${merged.trackedHost}` : 'Default zone'],
      ],
    });
  }

  // 3. Trend series (complete, zero truncation)
  sections.push({
    id: 'trend',
    title: 'Traffic & Engagement Trend',
    subtitle: merged.bucket === 'hour'
      ? `All ${merged.trendSeries.length} hourly buckets (UTC ISO timestamps; displayed in ${SITE_TIMEZONE_LABEL} inside the dashboard).`
      : `All ${merged.trendSeries.length} daily buckets across the selected window.`,
    accent: ACCENT_INDIGO,
    headers: ['Bucket', 'Edge Loads', 'CF Visits', 'D1 Views', 'D1 Sessions', 'Avg Read (s)', 'Bounce %', 'Opens', 'Searches', 'Exits'],
    rows: merged.trendSeries.map((pt) => [
      pt.key,
      pt.cfPageLoads ?? '—',
      pt.cfVisits ?? '—',
      pt.d1PageViews ?? '—',
      pt.d1Sessions ?? '—',
      pt.d1AvgActiveSec ?? '—',
      pt.d1BounceRatePct !== null ? `${pt.d1BounceRatePct.toFixed(1)}%` : '—',
      pt.d1ResourceOpens ?? '—',
      pt.d1Searches ?? '—',
      pt.d1OutboundClicks ?? '—',
    ]),
  });

  // 4. Engagement Funnel & Portal Sections
  sections.push({
    id: 'funnel',
    title: 'Engagement Funnel',
    subtitle: 'Complete progression from top-level page views through deep reading, resource opens, searches, and community activity.',
    accent: ACCENT_TEAL,
    charts: [
      {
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
      f.rateFromTopPct !== null ? `${f.rateFromTopPct.toFixed(1)}%` : '—',
      f.source.toUpperCase(),
    ]),
  });

  sections.push({
    id: 'sections',
    title: 'Portal Section Performance',
    subtitle: 'Traffic and reading engagement across major portal areas (Home, Class hubs, Resource library, Timetables, Contribute).',
    accent: ACCENT_INDIGO,
    charts: merged.sections.length > 0
      ? [
          {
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
      s.activeMs > 0 ? formatDurationMs(s.activeMs) : '—',
      s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '—',
    ]),
  });

  // 5. Class-Sorted, Subject-Sorted & Class × Subject Matrix (COMPLETE!)
  if (breakdown) {
    const classesByViews = [...breakdown.byClass].sort(
      (a, b) =>
        b.pageViews + b.resourceViews - (a.pageViews + a.resourceViews) ||
        b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs),
    );
    sections.push({
      id: 'by-class',
      title: 'Class-Sorted Analytics (All Classes)',
      subtitle: 'Unified breakdown across ICSE 9, ICSE 10, ISC 11, and ISC 12 combining route engagement, resource activity, ratings, and exits.',
      accent: ACCENT_INDIGO,
      summaryNotes: [
        { label: 'Class Page Views', value: breakdown.totals.classPageViews.toLocaleString() },
        { label: 'Resource Views', value: breakdown.totals.resourceViews.toLocaleString() },
        { label: 'File Study Time', value: breakdown.totals.resourceTimeMs > 0 ? formatDurationMs(breakdown.totals.resourceTimeMs) : '—' },
        { label: 'Doxx Exits', value: breakdown.totals.doxxClicks.toLocaleString() },
      ],
      charts: [
        {
          title: 'Combined views by class (Page + Resource)',
          items: classesByViews.map((c, idx) => ({
            label: c.classLabel,
            value: c.pageViews + c.resourceViews,
            displayValue: `${(c.pageViews + c.resourceViews).toLocaleString()} (${c.pageViews} pg · ${c.resourceViews} file)`,
            color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
          })),
        },
        {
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
        c.activeMs > 0 ? formatDurationMs(c.activeMs) : '—',
        c.avgScrollPct !== null ? `${c.avgScrollPct.toFixed(0)}%` : '—',
        c.bounceRatePct !== null ? `${c.bounceRatePct.toFixed(0)}%` : '—',
        c.resourceViews.toLocaleString(),
        c.resourceTimeMs > 0 ? formatDurationMs(c.resourceTimeMs) : '—',
        c.resourceAvgRating !== null ? `${c.resourceAvgRating.toFixed(2)} (${c.resourceRatingsCount})` : '—',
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
            title: 'Top subjects by combined views',
            items: breakdown.bySubject.slice(0, 14).map((s, idx) => ({
              label: s.subjectLabel,
              value: s.pageViews + s.resourceViews,
              displayValue: `${(s.pageViews + s.resourceViews).toLocaleString()} (${s.pageViews} pg · ${s.resourceViews} file)`,
              color: BAR_PALETTE[idx % BAR_PALETTE.length]!,
            })),
          },
        ],
        headers: ['Subject', 'Classes', 'Page Views', 'Page Time', 'Scroll', 'Bounce', 'Res. Views', 'Res. Time', 'Rating', 'C / S / Exits'],
        rows: breakdown.bySubject.map((s) => [
          s.subjectLabel,
          s.classes.join(', ') || '—',
          s.pageViews.toLocaleString(),
          s.activeMs > 0 ? formatDurationMs(s.activeMs) : '—',
          s.avgScrollPct !== null ? `${s.avgScrollPct.toFixed(0)}%` : '—',
          s.bounceRatePct !== null ? `${s.bounceRatePct.toFixed(0)}%` : '—',
          s.resourceViews.toLocaleString(),
          s.resourceTimeMs > 0 ? formatDurationMs(s.resourceTimeMs) : '—',
          s.resourceAvgRating !== null ? `${s.resourceAvgRating.toFixed(2)} (${s.resourceRatingsCount})` : '—',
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
          subtitle: `All ${subjectsByTime.length} recorded subjects re-ranked by total active reading & study duration.`,
          accent: ACCENT_AMBER,
          charts: [
            {
              title: 'Top subjects by total reading time',
              items: subjectsByTime.slice(0, 14).map((s, idx) => ({
                label: s.subjectLabel,
                value: s.activeMs + s.resourceTimeMs,
                displayValue: formatDurationMs(s.activeMs + s.resourceTimeMs),
                color: BAR_PALETTE[(idx + 3) % BAR_PALETTE.length]!,
              })),
            },
          ],
          headers: ['Subject', 'Classes', 'Total Time', 'Page Active', 'File Study', 'Avg Page Read', 'Avg File Read', 'Active Files'],
          rows: subjectsByTime.map((s) => [
            s.subjectLabel,
            s.classes.join(', ') || '—',
            formatDurationMs(s.activeMs + s.resourceTimeMs),
            s.activeMs > 0 ? formatDurationMs(s.activeMs) : '—',
            s.resourceTimeMs > 0 ? formatDurationMs(s.resourceTimeMs) : '—',
            s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '—',
            s.resourceAvgTimeMs > 0 ? formatDurationMs(s.resourceAvgTimeMs) : '—',
            s.activeResourceFiles.toLocaleString(),
          ]),
        });
      }
    }

    if (breakdown.matrix.length > 0) {
      sections.push({
        id: 'class-subject-matrix',
        title: 'Complete Class × Subject Matrix',
        subtitle: `Every recorded class-subject combination (${breakdown.matrix.length} rows) sorted by class and total activity.`,
        accent: ACCENT_TEAL,
        headers: ['Class', 'Subject', 'Page Views', 'D1', 'RUM', 'Page Time', 'Res. Views', 'Res. Time', 'Rating', 'C / S / Exits'],
        rows: breakdown.matrix.map((m) => [
          m.shortClassLabel,
          m.subjectLabel,
          m.pageViews.toLocaleString(),
          m.d1Views.toLocaleString(),
          m.rumVisits.toLocaleString(),
          m.activeMs > 0 ? formatDurationMs(m.activeMs) : '—',
          m.resourceViews.toLocaleString(),
          m.resourceTimeMs > 0 ? formatDurationMs(m.resourceTimeMs) : '—',
          m.resourceAvgRating !== null ? `${m.resourceAvgRating.toFixed(2)} (${m.resourceRatingsCount})` : '—',
          `${m.resourceComments} / ${m.resourceShares} / ${m.doxxClicks}`,
        ]),
      });
    }
  }

  // 6. Complete Pages Matrix (NO truncation in PDF!)
  sections.push({
    id: 'pages-by-views',
    title: isDetailed ? `All Pages Matrix — Sorted by Views (${merged.pages.length})` : 'Top Pages Summary (By Views)',
    subtitle: 'Full outer join of Cloudflare RUM paths and D1 engagement rollups across every recorded route.',
    accent: ACCENT_SLATE,
    headers: ['Path', 'Section', 'Views', 'D1', 'RUM', 'Total Time', 'Avg Time', 'Scroll', 'Bounce', 'Opens / Srch'],
    rows: (isDetailed ? merged.pages : merged.pages.slice(0, 30)).map((p) => [
      p.path,
      p.sectionLabel,
      p.mergedViews,
      p.d1Views,
      p.rumVisits,
      p.totalActiveMs > 0 ? formatDurationMs(p.totalActiveMs) : '—',
      p.avgActiveMs > 0 ? formatDurationMs(p.avgActiveMs) : '—',
      p.avgScrollPct !== null ? `${Math.round(p.avgScrollPct)}%` : '—',
      p.bounceRatePct !== null ? `${p.bounceRatePct.toFixed(0)}%` : '—',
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
        title: `All Pages — Sorted by Active Reading Time (${pagesByTime.length})`,
        subtitle: 'Routes where students spent the most total visible reading time, ranked highest first.',
        accent: ACCENT_AMBER,
        headers: ['Path', 'Section', 'Total Active', 'Avg Active', 'D1 Views', 'Avg Scroll', 'Bounce %'],
        rows: pagesByTime.map((p) => [
          p.path,
          p.sectionLabel,
          formatDurationMs(p.totalActiveMs),
          formatDurationMs(p.avgActiveMs),
          p.d1Views,
          p.avgScrollPct !== null ? `${Math.round(p.avgScrollPct)}%` : '—',
          p.bounceRatePct !== null ? `${p.bounceRatePct.toFixed(0)}%` : '—',
        ]),
      });
    }
  }

  // 7. Complete Audience Breakdown (Separate, clean, un-truncated tables + bar charts!)
  sections.push({
    id: 'audience-countries',
    title: `Audience — Countries (${merged.countries.length})`,
    subtitle: 'Complete geographic distribution combining Cloudflare RUM and D1 country tags.',
    accent: ACCENT_INDIGO,
    charts: merged.countries.length > 0
      ? [
          {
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
    headers: ['Country', 'Primary Vol.', 'Share %', 'RUM Visits', 'D1 Views', 'D1 Sessions', 'Avg Active Time'],
    rows: merged.countries.map((c) => [
      c.value,
      c.primaryCount,
      `${c.sharePct.toFixed(1)}%`,
      c.rumVisits,
      c.d1Views,
      c.d1Sessions,
      c.avgActiveMs > 0 ? formatDurationMs(c.avgActiveMs) : '—',
    ]),
  });

  sections.push({
    id: 'audience-devices',
    title: `Audience — Devices (${merged.devices.length}) & Browsers (${merged.browsers.length})`,
    subtitle: 'Device categories merged from RUM and D1, followed by browser share from Cloudflare Web Analytics.',
    accent: ACCENT_VIOLET,
    charts: merged.devices.length > 0
      ? [
          {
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
        d.avgActiveMs > 0 ? formatDurationMs(d.avgActiveMs) : '—',
      ]),
      ...merged.browsers.map((b) => {
        const totalB = merged.browsers.reduce((s, r) => s + r.visits, 0);
        return [
          'Browser',
          b.label,
          b.visits,
          totalB > 0 ? `${((b.visits / totalB) * 100).toFixed(1)}%` : '—',
          b.visits,
          '—',
          '—',
        ];
      }),
    ],
  });

  sections.push({
    id: 'audience-referrers',
    title: `Audience — Referrers (${merged.referrers.length})`,
    subtitle: 'All referring hosts captured across Cloudflare RUM and D1 entry sessions.',
    accent: ACCENT_TEAL,
    charts: merged.referrers.length > 0
      ? [
          {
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
    headers: ['Referrer Host', 'Primary Vol.', 'Share %', 'RUM Visits', 'D1 Views', 'D1 Sessions', 'Avg Active Time'],
    rows: merged.referrers.map((r) => [
      r.value,
      r.primaryCount,
      `${r.sharePct.toFixed(1)}%`,
      r.rumVisits,
      r.d1Views,
      r.d1Sessions,
      r.avgActiveMs > 0 ? formatDurationMs(r.avgActiveMs) : '—',
    ]),
  });

  // 8. Complete Search Queries (NO truncation!)
  if (merged.searchTerms.length > 0) {
    sections.push({
      id: 'searches',
      title: `All Search Queries (${merged.searchTerms.length})`,
      subtitle: 'Complete list of privacy-safe normalized student search terms committed in this window.',
      accent: ACCENT_AMBER,
      charts: [
        {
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

  // 9. Campaign Attribution (UTM) — complete!
  if (isDetailed && campaign?.configured && campaign.rows.length > 0) {
    sections.push({
      id: 'campaigns',
      title: `Campaign Attribution — UTM Sources (${campaign.rows.length})`,
      subtitle: `${campaign.total.toLocaleString()} attributed sessions in this window (${campaign.allTimeTotal.toLocaleString()} all time).`,
      accent: ACCENT_INDIGO,
      headers: ['Source', 'Medium', 'Campaign', 'Sessions', `Last Seen (${SITE_TIMEZONE_LABEL})`],
      rows: campaign.rows.map((r) => [
        r.source,
        r.medium ?? '—',
        r.campaign ?? '—',
        r.sessions,
        formatMomentLabel(r.lastSeenAt),
      ]),
    });
  }

  // 10. Doxxmarks Outbound Exits — complete!
  if (isDetailed && doxx?.configured && doxx.rows.length > 0) {
    sections.push({
      id: 'doxxmarks',
      title: `Doxxmarks Outbound Exits (${doxx.rows.length})`,
      subtitle: `${doxx.total.toLocaleString()} outbound study sessions in this window (${doxx.allTimeTotal.toLocaleString()} all time).`,
      accent: ACCENT_ROSE,
      headers: ['Entry Point', 'Board', 'Class', 'Subject', 'Clicks', `Last Seen (${SITE_TIMEZONE_LABEL})`],
      rows: doxx.rows.map((r) => [
        r.entry,
        r.board ?? '—',
        r.classSlug ?? '—',
        r.subject ?? '—',
        r.clicks,
        formatMomentLabel(r.lastSeenAt),
      ]),
    });
  }

  // 11. Complete Resource Stats (Views, Reading Time, Ratings, Comments, Shares!)
  if (isDetailed && resourceStats?.configured) {
    if (resourceStats.views.length > 0) {
      sections.push({
        id: 'resource-views',
        title: `Resource File Views — All Files (${resourceStats.views.length})`,
        subtitle: 'Every viewed resource file in this window, ranked by views with class, subject, and all-time totals.',
        accent: ACCENT_INDIGO,
        headers: ['File Name', 'Class', 'Subject', 'Window Views', 'All-Time Views', 'Last Viewed'],
        rows: resourceStats.views.map((v) => [
          v.fileName,
          v.classLabel,
          v.subject ?? '—',
          v.viewCount,
          v.allTimeViewCount,
          v.lastViewedAt ? formatMomentLabel(v.lastViewedAt) : v.lastViewedOn,
        ]),
      });
    }

    if (resourceStats.time.length > 0) {
      sections.push({
        id: 'resource-time',
        title: `Resource Reading Time — All Files (${resourceStats.time.length})`,
        subtitle: 'Cumulative active reading time measured per file, sorted longest first.',
        accent: ACCENT_AMBER,
        headers: ['File Name', 'Class', 'Subject', 'Total Time', 'Sessions', 'Avg / Session', 'Last Active'],
        rows: resourceStats.time.map((t) => [
          t.fileName,
          t.classLabel,
          t.subject ?? '—',
          formatDurationMs(t.activeMs),
          t.sessions,
          formatDurationMs(t.avgActiveMs),
          t.lastActiveAt ? formatMomentLabel(t.lastActiveAt) : t.lastActiveOn,
        ]),
      });
    }

    if (resourceStats.ratings.length > 0 || resourceStats.shares.length > 0) {
      sections.push({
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
            r.subject ?? '—',
            `${r.average.toFixed(2)}★ (${r.count} votes)`,
            formatMomentLabel(r.lastRatedAt),
          ]),
          ...resourceStats.shares.map((s) => [
            'Share',
            s.fileName,
            s.classLabel,
            s.subject ?? '—',
            `${s.shareCount} total shares`,
            formatMomentLabel(s.lastSharedAt),
          ]),
        ],
      });
    }

    if (resourceStats.comments.length > 0) {
      sections.push({
        id: 'resource-comments',
        title: `Resource Comments (${resourceStats.comments.length})`,
        subtitle: 'All student comments posted during the selected window.',
        accent: ACCENT_VIOLET,
        headers: ['File Name', 'Class', 'Subject', 'Comment', `Posted (${SITE_TIMEZONE_LABEL})`],
        rows: resourceStats.comments.map((c) => [
          c.fileName,
          c.classLabel,
          c.subject ?? '—',
          c.body.replace(/\s+/g, ' ').trim(),
          formatMomentLabel(c.createdAt),
        ]),
      });
    }
  }

  return sections;
}

/** Exports one or many analytics sections to Markdown (.md). */
export function exportSectionsAsMarkdown(
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
) {
  const exportedAt = formatMomentLabel(new Date().toISOString());
  const lines: string[] = [
    `# Lambda Prep — ${title}`,
    '',
    `- **Data window:** ${rangeLabel}`,
    `- **Exported:** ${exportedAt} (${SITE_TIMEZONE_LABEL})`,
    `- **Total sections:** ${sections.length}`,
    '',
    '## Contents',
    ...sections.map((s, i) => `${i + 1}. [${s.title}](#${slugifyFile(s.title)})`),
    '',
  ];

  for (const section of sections) {
    lines.push(`## ${section.title}`);
    if (section.subtitle) lines.push(`_${section.subtitle}_`, '');
    if (section.summaryNotes?.length) {
      lines.push(
        section.summaryNotes.map((n) => `**${n.label}:** ${n.value}`).join(' · '),
        '',
      );
    }
    if (section.rows.length > 0) {
      lines.push(`| ${section.headers.join(' | ')} |`);
      lines.push(`| ${section.headers.map(() => '---').join(' | ')} |`);
      for (const row of section.rows) {
        const escaped = row.map((cell) => String(cell ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '));
        lines.push(`| ${escaped.join(' | ')} |`);
      }
      lines.push('');
    } else {
      lines.push('_No data recorded for this window._', '');
    }
  }

  triggerTextDownload(
    `lambda-prep-${slugifyFile(title)}.md`,
    lines.join('\n'),
    'text/markdown',
  );
}

/** Exports one or many analytics sections to CSV (.csv). */
export function exportSectionsAsCsv(title: string, sections: ExportSectionPayload[]) {
  if (sections.length === 1) {
    const s = sections[0]!;
    downloadCsv(`lambda-prep-${slugifyFile(title)}`, s.headers, s.rows);
    return;
  }

  const maxCols = Math.max(8, ...sections.map((s) => s.headers.length));
  const combinedRows: Array<Array<string | number>> = [];
  for (const section of sections) {
    combinedRows.push([`=== ${section.title} ===`, ...Array.from({ length: Math.max(0, maxCols - 1) }, () => '')]);
    combinedRows.push(section.headers);
    for (const row of section.rows) {
      combinedRows.push(row);
    }
    combinedRows.push([]);
  }
  const colHeaders = ['Section / Field', ...Array.from({ length: maxCols - 1 }, (_, i) => `Col ${i + 2}`)];
  downloadCsv(`lambda-prep-${slugifyFile(title)}`, colHeaders, combinedRows);
}

/**
 * Renders a publication-grade multi-page branded PDF client-side:
 * - Cover page with Lambda Prep SVG logo, exact window & export timestamp, KPI tiles, and dynamic 2-column Table of Contents
 * - Dedicated section pages with native vector bar charts, accent headers, generous whitespace, and complete un-truncated tables
 * - Accurate "Page X of Y" footers and exact Index page numbers patched across all pages
 */
export async function exportSectionsAsPdf(
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
  options: { includeIndex?: boolean } = {},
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
  const exportedAt = formatMomentLabel(new Date().toISOString());
  const includeIndex = options.includeIndex ?? sections.length > 2;

  const drawHeader = (
    heading: string,
    subtitle: string | undefined,
    sectionNumber: number,
    accent: [number, number, number],
  ) => {
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 56, 'F');
    // Crisp accent rule under top bar
    doc.setFillColor(accent[0], accent[1], accent[2]);
    doc.rect(0, 56, pageWidth, 3, 'F');

    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', marginX, 12, 32, 32);
    }
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('lambda prep.', logoDataUrl ? marginX + 42 : marginX, 28);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(190, 204, 226);
    doc.text(`${title}  ·  ${rangeLabel}`, logoDataUrl ? marginX + 42 : marginX, 42);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`Exported ${exportedAt} (${SITE_TIMEZONE_LABEL})`, pageWidth - marginX, 34, { align: 'right' });

    // Section index numeral + heading
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.text(`SECTION ${String(sectionNumber).padStart(2, '0')}`, marginX, 82);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.text(heading, marginX, 102, { maxWidth: contentWidth });

    let nextY = 116;
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      const subLines = doc.splitTextToSize(subtitle, contentWidth) as string[];
      doc.text(subLines, marginX, nextY);
      nextY += subLines.length * 12 + 4;
    }

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.line(marginX, nextY, pageWidth - marginX, nextY);
    return nextY + 14;
  };

  /** Draws a clean, crisp vector horizontal bar chart inside the current page. */
  const drawBarChart = (chart: ExportBarChart, startY: number, accent: [number, number, number]): number => {
    const valid = chart.items.filter((i) => Number.isFinite(i.value) && i.value >= 0);
    if (valid.length === 0) return startY;

    const rowHeight = 17;
    const neededHeight = 28 + valid.length * rowHeight + 12;
    let y = startY;
    if (y + neededHeight > pageHeight - 60) {
      doc.addPage();
      y = 48;
    }

    // Light chart container frame
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, y, contentWidth, neededHeight, 6, 6, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(chart.title, marginX + 12, y + 17);

    const maxVal = Math.max(1, ...valid.map((i) => i.value));
    const labelColW = 148;
    const valColW = 112;
    const barTrackX = marginX + 12 + labelColW;
    const barTrackW = Math.max(60, contentWidth - 24 - labelColW - valColW);

    let barY = y + 31;
    for (const item of valid) {
      const lbl = item.label.length > 26 ? `${item.label.slice(0, 25)}…` : item.label;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(lbl, marginX + 12, barY + 7);

      // Track
      doc.setFillColor(226, 232, 240);
      doc.roundedRect(barTrackX, barY, barTrackW, 8, 2, 2, 'F');

      // Filled bar
      const color = item.color ?? accent;
      const pct = Math.max(0, Math.min(1, item.value / maxVal));
      if (item.value > 0) {
        doc.setFillColor(color[0], color[1], color[2]);
        doc.roundedRect(barTrackX, barY, Math.max(4, barTrackW * pct), 8, 2, 2, 'F');
      }

      // Value label
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text(item.displayValue, barTrackX + barTrackW + 8, barY + 7, { maxWidth: valColW - 4 });

      barY += rowHeight;
    }

    return y + neededHeight + 12;
  };

  // Reserve Page 1 for the cover & Table of Contents if includeIndex is enabled
  const sectionStartPages: number[] = [];

  // Render every section cleanly on its own page
  sections.forEach((sec, idx) => {
    if (includeIndex || idx > 0) {
      doc.addPage();
    }
    const accent = sec.accent ?? BAR_PALETTE[idx % BAR_PALETTE.length]!;
    sectionStartPages.push(doc.getNumberOfPages());

    let y = drawHeader(sec.title, sec.subtitle, idx + 1, accent);

    if (sec.summaryNotes && sec.summaryNotes.length > 0) {
      const gap = 10;
      const boxW = (contentWidth - (sec.summaryNotes.length - 1) * gap) / sec.summaryNotes.length;
      sec.summaryNotes.forEach((note, i) => {
        const x = marginX + i * (boxW + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.75);
        doc.roundedRect(x, y, boxW, 48, 6, 6, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(note.label, x + 10, y + 17, { maxWidth: boxW - 20 });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13.5);
        doc.setTextColor(15, 23, 42);
        doc.text(note.value, x + 10, y + 36, { maxWidth: boxW - 20 });
      });
      y += 64;
    }

    if (sec.charts && sec.charts.length > 0) {
      for (const chart of sec.charts) {
        y = drawBarChart(chart, y, accent);
      }
    }

    if (y > pageHeight - 100) {
      doc.addPage();
      y = 48;
    }

    const colCount = sec.headers.length;
    const fontSize = colCount >= 10 ? 7 : colCount >= 8 ? 7.5 : 8.5;
    const cellPadding = colCount >= 10 ? 4 : 5.5;

    autoTable(doc, {
      startY: y,
      head: [sec.headers],
      body:
        sec.rows.length > 0
          ? sec.rows.map((r) => r.map((v) => String(v ?? '—')))
          : [['No data recorded for this window.']],
      margin: { left: marginX, right: marginX, top: 44, bottom: 48 },
      styles: {
        fontSize,
        cellPadding,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.45,
        overflow: 'linebreak',
        valign: 'middle',
      },
      headStyles: {
        fillColor: accent,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize,
        cellPadding: cellPadding + 0.5,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      didParseCell: (hookData) => {
        if (hookData.section === 'body' && hookData.column.index > 0) {
          const text = String(hookData.cell.raw ?? '');
          if (/^[\d.,%+\-−~★()\s/]+[a-zA-Z]?$/.test(text) && text.length <= 24) {
            hookData.cell.styles.halign = 'right';
          }
        }
      },
    });
  });

  // Draw the Cover & EXACT Dynamic Table of Contents on Page 1
  if (includeIndex) {
    doc.setPage(1);

    // Top dark hero header
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 238, 'F');
    doc.setFillColor(59, 102, 245);
    doc.rect(0, 238, pageWidth, 4, 'F');

    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', marginX + 4, 44, 58, 58);
    }
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(27);
    doc.text('lambda prep.', logoDataUrl ? marginX + 76 : marginX + 4, 78);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(148, 163, 184);
    doc.text('COMPLETE ANALYTICS & INSIGHTS REPORT', logoDataUrl ? marginX + 76 : marginX + 4, 98);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(255, 255, 255);
    doc.text(title, marginX + 4, 152, { maxWidth: contentWidth - 8 });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(203, 213, 225);
    doc.text(`Data window: ${rangeLabel}`, marginX + 4, 180);
    doc.text(
      `Exported on: ${exportedAt} (${SITE_TIMEZONE_LABEL})`,
      pageWidth - marginX - 4,
      180,
      { align: 'right' },
    );

    // Executive snapshot cards inside cover footer band
    const coverNotes = sections[0]?.summaryNotes ?? [];
    if (coverNotes.length > 0) {
      const gap = 10;
      const boxW = (contentWidth - 8 - (coverNotes.length - 1) * gap) / coverNotes.length;
      coverNotes.forEach((n, i) => {
        const x = marginX + 4 + i * (boxW + gap);
        doc.setFillColor(30, 41, 59);
        doc.roundedRect(x, 194, boxW, 34, 5, 5, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(n.label, x + 8, 206);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(255, 255, 255);
        doc.text(n.value, x + 8, 221);
      });
    }

    // Dynamic Table of Contents (2-column layout so 16+ sections stay spacious and balanced!)
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('Report Index', marginX + 4, 274);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${sections.length} complete sections  ·  ${doc.getNumberOfPages()} total pages  ·  Zero row truncation`,
      pageWidth - marginX - 4,
      274,
      { align: 'right' },
    );

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.line(marginX + 4, 284, pageWidth - marginX - 4, 284);

    const useTwoCols = sections.length > 9;
    const colGap = 24;
    const colWidth = useTwoCols ? (contentWidth - 8 - colGap) / 2 : contentWidth - 8;
    const perCol = useTwoCols ? Math.ceil(sections.length / 2) : sections.length;

    sections.forEach((sec, idx) => {
      const col = useTwoCols && idx >= perCol ? 1 : 0;
      const rowInCol = col === 0 ? idx : idx - perCol;
      const x = marginX + 4 + col * (colWidth + colGap);
      const y = 308 + rowInCol * 42;
      if (y > pageHeight - 115) return;

      const targetPage = sectionStartPages[idx] ?? idx + 2;
      const accent = sec.accent ?? BAR_PALETTE[idx % BAR_PALETTE.length]!;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(accent[0], accent[1], accent[2]);
      doc.text(String(idx + 1).padStart(2, '0'), x, y);

      doc.setTextColor(15, 23, 42);
      doc.setFontSize(9.2);
      doc.text(sec.title, x + 20, y, { maxWidth: colWidth - 62 });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`p.${targetPage}`, x + colWidth, y, { align: 'right' });

      if (sec.subtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        const brief = sec.subtitle.length > 68 ? `${sec.subtitle.slice(0, 67)}…` : sec.subtitle;
        doc.text(brief, x + 20, y + 12, { maxWidth: colWidth - 26 });
      }

      doc.setDrawColor(241, 245, 249);
      doc.setLineWidth(0.5);
      doc.line(x, y + 24, x + colWidth, y + 24);
    });

    // Bottom about-this-export box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.roundedRect(marginX + 4, pageHeight - 102, contentWidth - 8, 54, 6, 6, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('About this report', marginX + 16, pageHeight - 82);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Generated client-side on ${exportedAt} (${SITE_TIMEZONE_LABEL}). Includes every recorded row without truncation across class-sorted, subject-sorted, route-level, audience, search, campaign, outbound exit, and resource activity tables.`,
      marginX + 16,
      pageHeight - 68,
      { maxWidth: contentWidth - 32 },
    );
  }

  // Patch accurate "Page X of Y" footers on every single page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Lambda Prep  ·  ${title}  ·  ${rangeLabel}  ·  Exported ${exportedAt}`,
      marginX,
      pageHeight - 22,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 22, {
      align: 'right',
    });
  }

  doc.save(`lambda-prep-${slugifyFile(title)}.pdf`);
}

export async function runAnalyticsExport(
  format: ExportFormat,
  title: string,
  rangeLabel: string,
  sections: ExportSectionPayload[],
  options?: { includeIndex?: boolean },
) {
  if (format === 'md') {
    exportSectionsAsMarkdown(title, rangeLabel, sections);
  } else if (format === 'csv') {
    exportSectionsAsCsv(title, sections);
  } else {
    await exportSectionsAsPdf(title, rangeLabel, sections, options);
  }
}

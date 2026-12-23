import {
  Activity,
  BarChart3,
  Clock,
  Cloud,
  Database,
  Eye,
  Gauge,
  GitCompareArrows,
  Globe2,
  Layers,
  Loader2,
  MousePointerClick,
  Radio,
  Search as SearchIcon,
  Smartphone,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminRumResult,
  AdminTrafficResult,
} from '@/lib/admin-server';
import { mergeDeepAnalytics, type MergedDimensionRow } from '@/lib/analytics-merge';
import { formatDurationMs } from '@/lib/engagement-metrics';
import type { AdminSiteEngagementResult } from '@/lib/engagement-server';
import {
  formatBucketTooltip,
  formatDayLabel,
  formatHourLabel,
  formatMomentLabel,
  SITE_TIMEZONE_LABEL,
} from '@/lib/time-labels';
import {
  ADMIN_TONE_STYLES,
  AdminChartTooltip,
  AdminPanel,
  type AdminTone,
  ExportCsvButton,
  downloadCsv,
} from './admin-ui';
import { AdminCardInfo, AdminInfoNote } from './info-popover';
import { DetailedPagesMatrix, SummaryTopPagesTable } from './pages-matrix';

export type AnalyticsDashboardMode = 'summary' | 'detailed';

const DEVICE_COLORS: Record<string, string> = {
  mobile: '#6366f1',
  desktop: '#10b981',
  tablet: '#f59e0b',
};

const PALETTE = ['#6366f1', '#14b8a6', '#f59e0b', '#0ea5e9', '#a855f7', '#f43f5e'];
const D1_DAILY_WRITE_LIMIT = 100_000;

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function MetricTile({
  label,
  value,
  sublabel,
  icon,
  tone,
  infoTitle,
  infoBody,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  tone: AdminTone;
  infoTitle: string;
  infoBody: ReactNode;
}) {
  const styles = ADMIN_TONE_STYLES[tone];
  return (
    <div
      className={`rounded-3xl border p-5 shadow-sm transition-all duration-200 hover:shadow-md ${styles.border} ${styles.hoverBorder} ${styles.surface}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${styles.iconBg}`}
          >
            {icon}
          </span>
          <span className="text-sm font-medium text-muted-foreground">{label}</span>
        </div>
        <AdminCardInfo title={infoTitle}>{infoBody}</AdminCardInfo>
      </div>
      <div className="mt-4 font-mono text-3xl font-bold tracking-tight tabular-nums text-foreground">
        {value}
      </div>
      <p className="mt-1.5 truncate text-xs text-muted-foreground">{sublabel}</p>
    </div>
  );
}

function MiniStatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: AdminTone;
}) {
  const styles = ADMIN_TONE_STYLES[tone];
  return (
    <div className={`rounded-2xl border p-4 ${styles.border} ${styles.surface}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-foreground">{value}</p>
      {hint && <p className="mt-1 truncate text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function describeSourceGap(
  primary: number,
  secondary: number,
  primaryLabel: string,
  secondaryLabel: string,
): { label: string; detail: string; tone: AdminTone } {
  if (primary === 0 && secondary === 0) {
    return { label: 'No data yet', detail: 'Waiting for traffic in this window.', tone: 'neutral' };
  }
  if (primary === 0) {
    return {
      label: `${primaryLabel} inactive`,
      detail: `Only ${secondaryLabel} recorded data in this window.`,
      tone: 'amber',
    };
  }
  if (secondary === 0) {
    return {
      label: `${secondaryLabel} inactive`,
      detail: `Only ${primaryLabel} recorded data in this window.`,
      tone: 'amber',
    };
  }
  const ratio = (secondary / primary) * 100;
  const diffPct = Math.abs(100 - ratio);
  if (diffPct <= 15) {
    return {
      label: 'Close match',
      detail: `${secondaryLabel} is within ${diffPct.toFixed(0)}% of ${primaryLabel} — tracking looks healthy.`,
      tone: 'emerald',
    };
  }
  if (secondary < primary) {
    return {
      label: `${primaryLabel} higher (+${(100 - ratio).toFixed(0)}%)`,
      detail:
        primaryLabel === 'Edge'
          ? 'Often caused by bots, crawlers, or ad blockers dropping client beacons.'
          : `${primaryLabel} captured more visits than ${secondaryLabel} — check blockers, hostname filter, or sampling.`,
      tone: ratio >= 55 ? 'amber' : 'rose',
    };
  }
  return {
    label: `${secondaryLabel} higher (+${(ratio - 100).toFixed(0)}%)`,
    detail:
      secondaryLabel === 'D1'
        ? 'Normal in SPAs: D1 counts every in-app route change, while Edge/RUM can count fewer full loads.'
        : `${secondaryLabel} recorded more volume than ${primaryLabel} in this window.`,
    tone: 'sky',
  };
}

function formatSignedDelta(a: number, b: number): string {
  const diff = a - b;
  if (diff === 0) return '0';
  return diff > 0 ? `+${diff.toLocaleString()}` : `−${Math.abs(diff).toLocaleString()}`;
}

function SourceComparisonPanel({
  rangeLabel,
  hasTraffic,
  hasRum,
  hasEngagement,
  cfPageLoads,
  cfVisits,
  rumVisits,
  d1Views,
  d1Sessions,
  d1VsCfRatioPct,
  rumCoveragePct,
}: {
  rangeLabel: string;
  hasTraffic: boolean;
  hasRum: boolean;
  hasEngagement: boolean;
  cfPageLoads: number;
  cfVisits: number;
  rumVisits: number;
  d1Views: number;
  d1Sessions: number;
  d1VsCfRatioPct: number | null;
  rumCoveragePct: number | null;
}) {
  const d1VsRumGap = hasEngagement && hasRum ? describeSourceGap(rumVisits, d1Sessions, 'RUM', 'D1') : null;
  const d1VsEdgeGap = hasEngagement && hasTraffic ? describeSourceGap(cfPageLoads, d1Views, 'Edge', 'D1') : null;
  const rumVsEdgeGap = hasRum && hasTraffic ? describeSourceGap(cfVisits, rumVisits, 'Edge', 'RUM') : null;

  const comparisonChart = [
    {
      metric: 'Views / loads',
      d1: hasEngagement ? d1Views : 0,
      rum: hasRum ? rumVisits : 0,
      edge: hasTraffic ? cfPageLoads : 0,
    },
    {
      metric: 'Visits / sessions',
      d1: hasEngagement ? d1Sessions : 0,
      rum: hasRum ? rumVisits : 0,
      edge: hasTraffic ? cfVisits : 0,
    },
  ];

  const sourceCards: Array<{
    key: 'd1' | 'rum' | 'edge';
    name: string;
    subtitle: string;
    active: boolean;
    tone: AdminTone;
    icon: ReactNode;
    primaryLabel: string;
    primaryValue: string;
    secondaryLabel: string;
    secondaryValue: string;
    captures: string;
    misses: string;
  }> = [
    {
      key: 'd1',
      name: 'In-site D1 Tracker',
      subtitle: 'App database rollups',
      active: hasEngagement,
      tone: 'emerald',
      icon: <Database size={18} />,
      primaryLabel: 'Tracked page views',
      primaryValue: hasEngagement ? d1Views.toLocaleString() : '—',
      secondaryLabel: 'Anonymous sessions',
      secondaryValue: hasEngagement ? d1Sessions.toLocaleString() : '—',
      captures: 'SPA navigations, reading time, scroll depth, bounce rate, searches, resource opens.',
      misses: 'Can be blocked by strict ad blockers or cancelled on instant tab closes.',
    },
    {
      key: 'rum',
      name: 'Cloudflare RUM',
      subtitle: 'Web Analytics beacon',
      active: hasRum,
      tone: 'violet',
      icon: <Radio size={18} />,
      primaryLabel: 'RUM visits',
      primaryValue: hasRum ? rumVisits.toLocaleString() : '—',
      secondaryLabel: 'Coverage vs Edge',
      secondaryValue: rumCoveragePct !== null ? `${rumCoveragePct.toFixed(1)}%` : '—',
      captures: 'Browsers, devices, countries, referrers, and real-user visits at zero D1 write cost.',
      misses: 'Filtered by hostname; may sample high traffic and miss privacy-browser sessions.',
    },
    {
      key: 'edge',
      name: 'Cloudflare Edge',
      subtitle: 'Zone HTTP baseline',
      active: hasTraffic,
      tone: 'indigo',
      icon: <Cloud size={18} />,
      primaryLabel: 'Edge page loads',
      primaryValue: hasTraffic ? cfPageLoads.toLocaleString() : '—',
      secondaryLabel: 'Edge visits',
      secondaryValue: hasTraffic ? cfVisits.toLocaleString() : '—',
      captures: 'Server/edge requests that no ad blocker or disabled JavaScript can hide.',
      misses: 'Includes some bots/prefetchers and does not see client-side SPA route switches.',
    },
  ];

  const comparisonRows = [
    {
      label: 'D1 vs RUM (sessions)',
      left: hasEngagement ? d1Sessions.toLocaleString() : '—',
      right: hasRum ? rumVisits.toLocaleString() : '—',
      delta: hasEngagement && hasRum ? formatSignedDelta(d1Sessions, rumVisits) : '—',
      ratio: hasEngagement && hasRum && rumVisits > 0 ? `${((d1Sessions / rumVisits) * 100).toFixed(1)}%` : '—',
      diagnosis: d1VsRumGap,
    },
    {
      label: 'D1 vs Edge (views / loads)',
      left: hasEngagement ? d1Views.toLocaleString() : '—',
      right: hasTraffic ? cfPageLoads.toLocaleString() : '—',
      delta: hasEngagement && hasTraffic ? formatSignedDelta(d1Views, cfPageLoads) : '—',
      ratio: d1VsCfRatioPct !== null ? `${d1VsCfRatioPct.toFixed(1)}%` : '—',
      diagnosis: d1VsEdgeGap,
    },
    {
      label: 'RUM vs Edge (visits)',
      left: hasRum ? rumVisits.toLocaleString() : '—',
      right: hasTraffic ? cfVisits.toLocaleString() : '—',
      delta: hasRum && hasTraffic ? formatSignedDelta(rumVisits, cfVisits) : '—',
      ratio: hasRum && hasTraffic && cfVisits > 0 ? `${((rumVisits / cfVisits) * 100).toFixed(1)}%` : '—',
      diagnosis: rumVsEdgeGap,
    },
  ];

  return (
    <AdminPanel tone="violet" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
            <GitCompareArrows size={19} />
          </span>
          <div>
            <h3 className="text-lg font-semibold text-foreground">
              D1 vs RUM vs Edge — Side by side ({rangeLabel})
            </h3>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Distinguishes your in-site tracker, Cloudflare Web Analytics (RUM), and raw Edge traffic with live gap diagnostics.
            </p>
          </div>
        </div>
        <AdminCardInfo title="What differences between D1, RUM, and Edge mean">
          <AdminInfoNote lead="Ad blockers & privacy browsers (Edge highest, D1/RUM lower)">
            Tools like uBlock Origin, Brave Shields, and Safari tracking protection often drop client-side analytics requests. Edge still sees the HTTP page load, so a gap where Edge exceeds D1/RUM usually reflects privacy-conscious visitors.
          </AdminInfoNote>
          <AdminInfoNote lead="Bots, crawlers & link previews (Edge higher)">
            Search engine bots and messaging link previews fetch HTML without executing JavaScript. Edge counts them, while D1 and RUM only count real JS-enabled browsers.
          </AdminInfoNote>
          <AdminInfoNote lead="SPA route navigation (D1 higher than Edge/RUM)">
            Clicking between classes and subjects inside the app does not trigger a full HTML reload. D1 logs every route change, so active students can push D1 views above Edge page loads.
          </AdminInfoNote>
          <AdminInfoNote lead="Hostname filter & sampling (RUM lower or different)">
            RUM queries filter strictly by the active hostname and Cloudflare can apply sampling at higher volume. Opening the panel from a preview domain shows that host&apos;s RUM slice only.
          </AdminInfoNote>
          <AdminInfoNote lead="Instant exits & beacon timing (D1 slightly lower)">
            If someone closes a tab within a second, the browser may cancel the pending engagement beacon before it reaches D1.
          </AdminInfoNote>
          <AdminInfoNote lead="Timezone & rollup windows">
            D1 daily rollups follow {SITE_TIMEZONE_LABEL} calendar days, while Cloudflare GraphQL uses UTC buckets and can lag by a few minutes. Small end-of-day differences are normal.
          </AdminInfoNote>
        </AdminCardInfo>
      </div>

      {/* 3 side-by-side color-coded source cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {sourceCards.map((card) => {
          const styles = ADMIN_TONE_STYLES[card.tone];
          return (
            <div
              key={card.key}
              className={`flex flex-col justify-between rounded-3xl border p-5 ${styles.border} ${styles.surface}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${styles.iconBg}`}>
                      {card.icon}
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{card.name}</p>
                      <p className="text-xs text-muted-foreground">{card.subtitle}</p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      card.active
                        ? styles.badge
                        : 'border-border bg-muted/60 text-muted-foreground'
                    }`}
                  >
                    {card.active ? 'Live' : 'No data'}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-border/60 bg-background/70 p-3.5">
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground">{card.primaryLabel}</p>
                    <p className={`mt-1 font-mono text-2xl font-bold tabular-nums ${styles.accentText}`}>
                      {card.primaryValue}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground">{card.secondaryLabel}</p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-foreground">
                      {card.secondaryValue}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 space-y-1.5 text-xs leading-relaxed text-muted-foreground">
                <p>
                  <span className="font-semibold text-foreground">Captures:</span> {card.captures}
                </p>
                <p>
                  <span className="font-semibold text-foreground">Why it differs:</span> {card.misses}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Paired visual comparison + delta diagnosis table */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
        <div className="rounded-2xl border border-border/70 bg-background/60 p-4 xl:col-span-2">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Side-by-side volume
          </p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparisonChart} margin={{ top: 6, right: 10, left: 0, bottom: 2 }}>
                <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/40" />
                <XAxis dataKey="metric" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                <Bar dataKey="d1" name="D1 In-site" fill="#10b981" radius={[8, 8, 0, 0]} maxBarSize={32} />
                <Bar dataKey="rum" name="CF RUM" fill="#8b5cf6" radius={[8, 8, 0, 0]} maxBarSize={32} />
                <Bar dataKey="edge" name="CF Edge" fill="#6366f1" radius={[8, 8, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-border/70 bg-background/60 xl:col-span-3">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="px-4 py-2.5 text-xs font-semibold">Comparison</TableHead>
                <TableHead className="px-3 py-2.5 text-right text-xs font-semibold">Diff</TableHead>
                <TableHead className="px-3 py-2.5 text-right text-xs font-semibold">Ratio</TableHead>
                <TableHead className="px-4 py-2.5 text-xs font-semibold">What it likely means</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {comparisonRows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="px-4 py-3">
                    <p className="text-sm font-medium text-foreground">{row.label}</p>
                    <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {row.left} vs {row.right}
                    </p>
                  </TableCell>
                  <TableCell className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-foreground">
                    {row.delta}
                  </TableCell>
                  <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                    {row.ratio}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    {row.diagnosis ? (
                      <div className="space-y-1">
                        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${ADMIN_TONE_STYLES[row.diagnosis.tone].badge}`}>
                          {row.diagnosis.label}
                        </span>
                        <p className="text-xs text-muted-foreground">{row.diagnosis.detail}</p>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Enable both sources to compare.</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </AdminPanel>
  );
}

function MergedDimensionBars({
  title,
  items,
  order,
  tone = 'indigo',
  formatLabel = (v) => v,
  emptyText = 'No data recorded yet.',
}: {
  title: string;
  items: MergedDimensionRow[];
  order: 'visits' | 'activeTime' | 'label';
  tone?: AdminTone;
  formatLabel?: (value: string) => string;
  emptyText?: string;
}) {
  const styles = ADMIN_TONE_STYLES[tone];
  const sorted = useMemo(() => {
    const copy = [...items];
    if (order === 'label') {
      copy.sort((a, b) => formatLabel(a.value).localeCompare(formatLabel(b.value)));
    } else if (order === 'activeTime') {
      copy.sort((a, b) => b.activeMs - a.activeMs || b.primaryCount - a.primaryCount);
    } else {
      copy.sort((a, b) => b.primaryCount - a.primaryCount || b.rumVisits - a.rumVisits);
    }
    return copy.slice(0, 12);
  }, [items, order, formatLabel]);

  const maxMetric = useMemo(() => {
    if (sorted.length === 0) return 1;
    if (order === 'activeTime') return Math.max(1, ...sorted.map((r) => r.activeMs));
    return Math.max(1, ...sorted.map((r) => r.primaryCount));
  }, [sorted, order]);

  return (
    <div className="space-y-3">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h4>
      {sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="space-y-3">
          {sorted.map((row) => {
            const metricVal = order === 'activeTime' ? row.activeMs : row.primaryCount;
            const widthPct = Math.max(4, Math.round((metricVal / maxMetric) * 100));
            return (
              <li key={row.value} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium text-foreground" title={formatLabel(row.value)}>
                    {formatLabel(row.value)}
                  </span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    {order === 'activeTime'
                      ? formatDurationMs(row.activeMs)
                      : row.primaryCount.toLocaleString()}
                    <span className="opacity-70"> · {row.sharePct.toFixed(0)}%</span>
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className={`h-full rounded-full ${styles.barBg}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function BrowserMiniBars({
  items,
  order,
}: {
  items: Array<{ label: string; visits: number }>;
  order: 'visits' | 'activeTime' | 'label';
}) {
  const sorted = useMemo(() => {
    const copy = [...items];
    if (order === 'label') {
      copy.sort((a, b) => a.label.localeCompare(b.label));
    } else {
      copy.sort((a, b) => b.visits - a.visits);
    }
    return copy.slice(0, 12);
  }, [items, order]);

  const total = items.reduce((sum, b) => sum + b.visits, 0);
  const max = sorted.length > 0 ? Math.max(1, ...sorted.map((b) => b.visits)) : 1;

  return (
    <div className="space-y-3">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Browsers
      </h4>
      {sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">No browser data yet.</p>
      ) : (
        <ul className="space-y-3">
          {sorted.map((b) => {
            const pct = total > 0 ? ((b.visits / total) * 100).toFixed(0) : '0';
            return (
              <li key={b.label} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium text-foreground">{b.label}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    {b.visits.toLocaleString()}
                    <span className="opacity-70"> · {pct}%</span>
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className={`h-full rounded-full ${ADMIN_TONE_STYLES.emerald.barBg}`}
                    style={{ width: `${Math.max(4, Math.round((b.visits / max) * 100))}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export interface DeepAnalyticsViewProps {
  mode: AnalyticsDashboardMode;
  rangeLabel: string;
  traffic: AdminTrafficResult | null;
  rum: AdminRumResult | null;
  engagement: AdminSiteEngagementResult | null;
  campaign: AdminCampaignResult | null;
  doxx: AdminOutboundResult | null;
  loading: boolean;
  campaignSection: ReactNode;
  doxxSection: ReactNode;
}

export function DeepAnalyticsView({
  mode,
  rangeLabel,
  traffic,
  rum,
  engagement,
  campaign,
  doxx,
  loading,
  campaignSection,
  doxxSection,
}: DeepAnalyticsViewProps) {
  const [detailedTrendMode, setDetailedTrendMode] = useState<
    'combined' | 'compare' | 'actions' | 'bounce'
  >('combined');
  const [routeSearch, setRouteSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [deviceFilter, setDeviceFilter] = useState('all');
  const [audienceOrder, setAudienceOrder] = useState<'visits' | 'activeTime' | 'label'>('visits');
  const [audienceView, setAudienceView] = useState<'bars' | 'table'>('bars');
  const [searchTermQuery, setSearchTermQuery] = useState('');

  const merged = useMemo(
    () => mergeDeepAnalytics({ traffic, rum, engagement, campaign, doxx }),
    [traffic, rum, engagement, campaign, doxx],
  );

  const { sources, summary } = merged;
  const anyConfigured = sources.hasTraffic || sources.hasRum || sources.hasEngagement;
  const isInitialLoading = loading && !traffic && !rum && !engagement;

  const summaryTrend = useMemo(
    () =>
      merged.trendSeries.map((pt) => ({
        key: pt.key,
        views: pt.cfPageLoads ?? pt.d1PageViews ?? 0,
        sessions: pt.d1Sessions ?? pt.cfVisits ?? 0,
        readingSec: pt.d1AvgActiveSec ?? 0,
      })),
    [merged.trendSeries],
  );

  const hasReadingTrend = useMemo(
    () => summaryTrend.some((pt) => pt.readingSec > 0),
    [summaryTrend],
  );

  const deviceChartData = useMemo(
    () =>
      merged.devices
        .filter((d) => d.primaryCount > 0)
        .map((d) => ({
          name: capitalize(d.value),
          key: d.value,
          value: d.primaryCount,
          sharePct: d.sharePct,
          avgActiveMs: d.avgActiveMs,
        })),
    [merged.devices],
  );

  const sectionChartData = useMemo(
    () =>
      merged.sections.slice(0, 8).map((s) => ({
        name: s.label,
        views: Math.max(s.d1Views, s.cfPageViews),
        edgeViews: s.cfPageViews,
        d1Views: s.d1Views,
        avgReadSec: s.avgActiveMs > 0 ? Math.round(s.avgActiveMs / 1000) : 0,
      })),
    [merged.sections],
  );

  const keyActionsChart = useMemo(
    () => [
      { label: 'Resource opens', count: summary.resourceOpens, color: '#6366f1' },
      { label: 'Searches', count: summary.searches, color: '#8b5cf6' },
      { label: 'Ratings', count: summary.ratings, color: '#f59e0b' },
      { label: 'Shares', count: summary.shares, color: '#14b8a6' },
      { label: 'Comments', count: summary.comments, color: '#0ea5e9' },
      { label: 'Doxxmarks exits', count: summary.outboundClicks, color: '#f43f5e' },
    ],
    [summary],
  );

  const filteredDevices = useMemo(() => {
    if (deviceFilter === 'all') return merged.devices;
    return merged.devices.filter((d) => d.value === deviceFilter);
  }, [merged.devices, deviceFilter]);

  const filteredSearchTerms = useMemo(() => {
    const q = searchTermQuery.trim().toLowerCase();
    if (!q) return merged.searchTerms;
    return merged.searchTerms.filter((t) => t.term.toLowerCase().includes(q));
  }, [merged.searchTerms, searchTermQuery]);

  const d1WritePct = Math.min(
    100,
    Math.round((summary.todayWritesEstimate / D1_DAILY_WRITE_LIMIT) * 1000) / 10,
  );

  const detailedDimensionRows = useMemo(() => {
    return [
      { title: 'Countries', rows: merged.countries, format: (v: string) => v },
      { title: 'Devices', rows: filteredDevices, format: capitalize },
      { title: 'Referrers', rows: merged.referrers, format: (v: string) => v },
    ];
  }, [merged.countries, filteredDevices, merged.referrers]);

  function exportSearchTermsCsv() {
    downloadCsv(
      `lambda-prep-search-terms-${rangeLabel.toLowerCase().replace(/\s+/g, '-')}`,
      ['Query', 'Searches', 'Share %', 'Last searched'],
      filteredSearchTerms.map((t) => [t.term, t.searches, t.sharePct, t.lastSearchedAt]),
    );
  }

  function exportTopPagesCsv() {
    downloadCsv(
      `lambda-prep-top-pages-${rangeLabel.toLowerCase().replace(/\s+/g, '-')}`,
      ['Page', 'Section', 'Views', 'Avg reading ms', 'Avg scroll %', 'Bounce %', 'Actions'],
      merged.pages.slice(0, 20).map((p) => [
        p.path,
        p.sectionLabel,
        p.mergedViews,
        p.avgActiveMs,
        p.avgScrollPct ?? '',
        p.bounceRatePct ?? '',
        p.resourceOpens + p.searches + p.outboundClicks,
      ]),
    );
  }

  if (isInitialLoading) {
    return (
      <div className="flex items-center justify-center gap-2.5 rounded-3xl border border-border/70 bg-card py-24 text-sm text-muted-foreground">
        <Loader2 size={18} className="animate-spin text-indigo-500" />
        Loading analytics…
      </div>
    );
  }

  if (!anyConfigured && !loading) {
    return (
      <AdminPanel tone="amber">
        <p className="text-base font-semibold text-foreground">Analytics sources aren&apos;t configured yet</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Connect your analytics credentials and apply the latest <span className="font-mono">schema.sql</span> to enable reporting.
        </p>
      </AdminPanel>
    );
  }

  // ==================== SUMMARY VIEW (JARGON-FREE, MERGED VISUAL CRUX) ====================
  if (mode === 'summary') {
    const topReferrers = merged.referrers.slice(0, 6);
    const topCountries = merged.countries.slice(0, 6);
    const maxRef = Math.max(1, ...topReferrers.map((r) => r.primaryCount));
    const maxCountry = Math.max(1, ...topCountries.map((c) => c.primaryCount));
    const topSearches = merged.searchTerms.slice(0, 8);
    const maxSearch = Math.max(1, ...topSearches.map((t) => t.searches));

    return (
      <div className="space-y-6">
        {/* Clean 5-metric executive strip — zero D1 / Edge / RUM jargon */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <MetricTile
            label="Total views"
            value={summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
            sublabel={rangeLabel}
            icon={<Eye size={18} />}
            tone="indigo"
            infoTitle="Total views"
            infoBody={
              <AdminInfoNote lead="Total page views during this timeframe.">
                Reflects all page visits recorded across the site. Switch to Full Detailed for source-by-source comparisons.
              </AdminInfoNote>
            }
          />
          <MetricTile
            label="Sessions"
            value={summary.visits > 0 ? summary.visits.toLocaleString() : '—'}
            sublabel={
              summary.pageViews > 0 && summary.visits > 0
                ? `${(summary.pageViews / summary.visits).toFixed(1)} pages / session`
                : rangeLabel
            }
            icon={<Users size={18} />}
            tone="violet"
            infoTitle="Sessions"
            infoBody={
              <AdminInfoNote lead="Estimated unique browsing sessions.">
                Privacy-friendly visit grouping with no cookies or personal data stored.
              </AdminInfoNote>
            }
          />
          <MetricTile
            label="Avg read time"
            value={summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—'}
            sublabel={
              summary.avgScrollPct !== null
                ? `${Math.round(summary.avgScrollPct)}% avg scroll depth`
                : 'Active visible time'
            }
            icon={<Clock size={18} />}
            tone="amber"
            infoTitle="Average reading time"
            infoBody={
              <AdminInfoNote lead="Time students actively spent reading each page.">
                Excludes idle time and hidden browser tabs.
              </AdminInfoNote>
            }
          />
          <MetricTile
            label="Bounce rate"
            value={summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—'}
            sublabel={
              summary.bounceRatePct !== null
                ? `${(100 - summary.bounceRatePct).toFixed(0)}% explored 2+ pages`
                : 'Single-page visits'
            }
            icon={<Gauge size={18} />}
            tone="rose"
            infoTitle="Bounce rate"
            infoBody={
              <AdminInfoNote lead="Share of sessions that exited after a single page.">
                A lower rate means visitors are navigating deeper into subjects and resources.
              </AdminInfoNote>
            }
          />
          <MetricTile
            label="Total actions"
            value={summary.totalActions > 0 ? summary.totalActions.toLocaleString() : '—'}
            sublabel={`${summary.resourceOpens.toLocaleString()} opens · ${summary.searches.toLocaleString()} searches`}
            icon={<MousePointerClick size={18} />}
            tone="emerald"
            infoTitle="Total actions"
            infoBody={
              <AdminInfoNote lead="Combined student interactions across the site.">
                Includes resource opens, searches, ratings, shares, comments, and outbound exits.
              </AdminInfoNote>
            }
          />
        </div>

        {/* Hero merged trend chart */}
        <AdminPanel tone="indigo">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-foreground">
                Traffic &amp; engagement pulse — {rangeLabel}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Smooth views curve overlaid with sessions and active reading time
              </p>
            </div>
            <AdminCardInfo title="Traffic & engagement pulse">
              <AdminInfoNote lead="Merged trend of volume and reading quality.">
                Left axis plots views and sessions; right axis plots average active reading duration in seconds.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          {summaryTrend.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              No trend data recorded for this window yet.
            </p>
          ) : (
            <div className="h-80 sm:h-96">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={summaryTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="summaryGradViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={0.34} />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                  <XAxis
                    dataKey="key"
                    tickFormatter={(v: string) =>
                      merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v)
                    }
                    tick={{ fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fontSize: 12 }}
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                  />
                  {hasReadingTrend && (
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 12 }}
                      tickFormatter={(v: number) => `${v}s`}
                      axisLine={false}
                      tickLine={false}
                    />
                  )}
                  <Tooltip
                    content={
                      <AdminChartTooltip
                        labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')}
                        valueFormatter={(val, name) =>
                          name.includes('Read') ? `${val}s` : val.toLocaleString()
                        }
                      />
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: 13, paddingTop: 10 }} iconType="circle" />
                  <Area
                    yAxisId="left"
                    type="natural"
                    dataKey="views"
                    name="Views"
                    stroke="#6366f1"
                    fill="url(#summaryGradViews)"
                    strokeWidth={3}
                    connectNulls
                  />
                  <Line
                    yAxisId="left"
                    type="natural"
                    dataKey="sessions"
                    name="Sessions"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    dot={false}
                    connectNulls
                  />
                  {hasReadingTrend && (
                    <Line
                      yAxisId="right"
                      type="natural"
                      dataKey="readingSec"
                      name="Read time (s)"
                      stroke="#f59e0b"
                      strokeWidth={2.5}
                      strokeDasharray="6 4"
                      dot={false}
                      connectNulls
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </AdminPanel>

        {/* 3-chart merged crux row: Engagement Journey + Section Mix + Devices */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <AdminPanel tone="teal">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-foreground">Engagement journey</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">From landing to active study</p>
              </div>
              <AdminCardInfo title="Engagement journey">
                <AdminInfoNote lead="Visual progression across student actions.">
                  Shows how page views translate into deep scrolls, resource opens, searches, and community activity.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={merged.funnel}
                  layout="vertical"
                  margin={{ left: 4, right: 20, top: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/40" />
                  <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="label" width={128} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={
                      <AdminChartTooltip valueFormatter={(val) => val.toLocaleString()} />
                    }
                  />
                  <Bar dataKey="count" name="Count" radius={[0, 12, 12, 0]} barSize={22}>
                    {merged.funnel.map((entry, idx) => (
                      <Cell key={entry.id} fill={PALETTE[idx % PALETTE.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </AdminPanel>

          <AdminPanel tone="sky">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-foreground">Top sections</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">Views across portal areas</p>
              </div>
              <AdminCardInfo title="Top sections">
                <AdminInfoNote lead="Traffic distribution by major area of the site.">
                  Switch to Full Detailed to inspect reading times and individual route breakdowns per section.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {sectionChartData.length === 0 ? (
              <p className="flex h-72 items-center justify-center text-sm text-muted-foreground">
                No section data yet.
              </p>
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sectionChartData} margin={{ left: 0, right: 8, top: 8, bottom: 16 }}>
                    <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/40" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={52} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                    <Tooltip content={<AdminChartTooltip />} />
                    <Bar dataKey="views" name="Views" radius={[10, 10, 0, 0]} maxBarSize={38}>
                      {sectionChartData.map((entry, idx) => (
                        <Cell key={entry.name} fill={PALETTE[idx % PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </AdminPanel>

          <AdminPanel tone="violet">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <Smartphone size={16} className="text-violet-500" />
                  Device split
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">Share &amp; average read time</p>
              </div>
              <AdminCardInfo title="Device split">
                <AdminInfoNote lead="Visitor breakdown across Mobile, Desktop, and Tablet.">
                  Hover the donut slices for exact visit counts.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {deviceChartData.length === 0 ? (
              <p className="flex h-72 items-center justify-center text-sm text-muted-foreground">
                No device data yet.
              </p>
            ) : (
              <div className="flex h-72 flex-col items-center justify-center gap-4">
                <div className="h-44 w-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={deviceChartData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={46}
                        outerRadius={72}
                        paddingAngle={4}
                        cornerRadius={10}
                      >
                        {deviceChartData.map((entry, idx) => (
                          <Cell
                            key={entry.key}
                            fill={DEVICE_COLORS[entry.key] ?? PALETTE[idx % PALETTE.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip content={<AdminChartTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex w-full flex-wrap items-center justify-center gap-4 text-sm">
                  {deviceChartData.map((d, idx) => (
                    <div key={d.key} className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{
                          backgroundColor: DEVICE_COLORS[d.key] ?? PALETTE[idx % PALETTE.length],
                        }}
                      />
                      <span className="font-medium text-foreground">{d.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {d.sharePct.toFixed(0)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </AdminPanel>
        </div>

        {/* Merged Top Pages table with CSV export */}
        <AdminPanel tone="neutral">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-foreground">Top pages — {rangeLabel}</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Most-visited pages with reading pace, scroll depth, and bounce rate
              </p>
            </div>
            <div className="flex items-center gap-2">
              <ExportCsvButton onClick={exportTopPagesCsv} disabled={merged.pages.length === 0} />
              <AdminCardInfo title="Top pages">
                <AdminInfoNote lead="Top 10 pages ranked by total views.">
                  Switch to Full Detailed to search, filter by section or engagement, and inspect every route.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
          </div>
          <SummaryTopPagesTable pages={merged.pages} limit={10} />
        </AdminPanel>

        {/* Bottom crux row: Key actions chart + Audience bars + Popular searches */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <AdminPanel tone="emerald">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Activity size={17} className="text-emerald-500" />
                Action mix
              </h3>
              <AdminCardInfo title="Action mix">
                <AdminInfoNote lead="Meaningful student interactions in one visual breakdown.">
                  Combines resource opens, searches, ratings, shares, comments, and outbound visits.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={keyActionsChart} margin={{ left: 0, right: 8, top: 8, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/40" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={54} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<AdminChartTooltip />} />
                  <Bar dataKey="count" name="Actions" radius={[10, 10, 0, 0]} maxBarSize={36}>
                    {keyActionsChart.map((entry) => (
                      <Cell key={entry.label} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </AdminPanel>

          <AdminPanel tone="sky">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Globe2 size={17} className="text-sky-500" />
                Regions &amp; referrers
              </h3>
              <AdminCardInfo title="Regions & referrers">
                <AdminInfoNote lead="Where visitors are coming from.">
                  Top countries and referring websites side by side.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div className="space-y-2.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Countries</p>
                {topCountries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">—</p>
                ) : (
                  topCountries.map((c) => (
                    <div key={c.value} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-mono font-semibold text-foreground">{c.value}</span>
                        <span className="font-mono tabular-nums text-muted-foreground">{c.primaryCount.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-500"
                          style={{ width: `${Math.max(6, Math.round((c.primaryCount / maxCountry) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="space-y-2.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Referrers</p>
                {topReferrers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">—</p>
                ) : (
                  topReferrers.map((r) => (
                    <div key={r.value} className="space-y-1">
                      <div className="flex justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-foreground" title={r.value}>{r.value}</span>
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">{r.primaryCount.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-500"
                          style={{ width: `${Math.max(6, Math.round((r.primaryCount / maxRef) * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </AdminPanel>

          <AdminPanel tone="amber">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <SearchIcon size={17} className="text-amber-500" />
                Top searches
              </h3>
              <AdminCardInfo title="Top searches">
                <AdminInfoNote lead="Most common search terms typed by students.">
                  Switch to Full Detailed to search and export the full query table.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {topSearches.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No searches recorded yet.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {topSearches.map((t) => (
                  <li key={t.term} className="space-y-1">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="truncate font-mono text-foreground">{t.term}</span>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                        {t.searches.toLocaleString()}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${ADMIN_TONE_STYLES.amber.barBg}`}
                        style={{ width: `${Math.max(6, Math.round((t.searches / maxSearch) * 100))}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </AdminPanel>
        </div>
      </div>
    );
  }

  // ==================== FULL DETAILED VIEW (LITERALLY EVERYTHING) ====================
  const statusItems = [
    { label: 'Cloudflare Traffic', active: sources.hasTraffic },
    { label: 'Web Analytics (RUM)', active: sources.hasRum },
    { label: 'D1 Engagement', active: sources.hasEngagement },
    { label: 'Campaigns (UTM)', active: sources.hasCampaign },
    { label: 'Doxxmarks Exits', active: sources.hasDoxx },
  ];

  return (
    <div className="space-y-6">
      {/* Complete source coverage & metadata ribbon */}
      <AdminPanel tone="neutral" className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm">
            {merged.trackedHost && (
              <span className="font-mono font-semibold text-foreground">{merged.trackedHost}</span>
            )}
            <span className="text-muted-foreground">Times in {SITE_TIMEZONE_LABEL}</span>
            <span className="text-muted-foreground">·</span>
            <div className="flex flex-wrap items-center gap-2">
              {statusItems.map((s) => (
                <span
                  key={s.label}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    s.active
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-border/70 bg-muted/50 text-muted-foreground'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${s.active ? 'bg-emerald-500' : 'bg-muted-foreground/50'}`}
                    aria-hidden="true"
                  />
                  {s.label}
                </span>
              ))}
            </div>
          </div>
          {sources.hasEngagement && sources.hasTraffic && summary.d1VsCfRatioPct !== null && (
            <span className="font-mono text-xs font-semibold tabular-nums text-indigo-600 dark:text-indigo-300">
              D1 vs CF coverage: {summary.d1VsCfRatioPct.toFixed(1)}%
            </span>
          )}
        </div>
      </AdminPanel>

      {engagement && !engagement.configured && (
        <div className="rounded-3xl border border-amber-500/40 bg-amber-500/10 px-6 py-4 text-sm text-foreground">
          <strong className="font-semibold">D1 engagement tracking notice:</strong>{' '}
          <span className="text-muted-foreground">{engagement.reason}</span>
        </div>
      )}

      {/* Primary 5 KPI tiles */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <MetricTile
          label="Page views"
          value={summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
          sublabel={`Edge ${summary.cfPageLoads.toLocaleString()} · D1 ${summary.d1Views.toLocaleString()}`}
          icon={<Eye size={18} />}
          tone="indigo"
          infoTitle="Page views"
          infoBody={
            <AdminInfoNote lead="Prefers Cloudflare edge page loads, with D1 views and RUM visits as fallbacks.">
              Comparing Edge vs D1 helps quantify ad-blocker and tracking-protection gaps.
            </AdminInfoNote>
          }
        />
        <MetricTile
          label="Visits / sessions"
          value={summary.visits > 0 ? summary.visits.toLocaleString() : '—'}
          sublabel={`CF ${summary.cfVisits.toLocaleString()} · RUM ${summary.rumVisits.toLocaleString()} · D1 ${summary.d1Sessions.toLocaleString()}`}
          icon={<Users size={18} />}
          tone="violet"
          infoTitle="Visits & sessions"
          infoBody={
            <AdminInfoNote lead="All three session counters shown side by side.">
              D1 sessions use tab-scoped anonymous IDs; CF visits and RUM visits come from Cloudflare GraphQL.
            </AdminInfoNote>
          }
        />
        <MetricTile
          label="Avg active time"
          value={summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—'}
          sublabel={`${formatDurationMs(summary.totalActiveMs)} total · ${summary.avgSessionMs > 0 ? `${formatDurationMs(summary.avgSessionMs)} / session` : '—'}`}
          icon={<Clock size={18} />}
          tone="amber"
          infoTitle="Active reading time"
          infoBody={
            <AdminInfoNote lead="Total visible reading time divided by D1 page views.">
              Average session time divides total active time by D1 sessions.
            </AdminInfoNote>
          }
        />
        <MetricTile
          label="Bounce rate"
          value={summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—'}
          sublabel={`${summary.bounceSessions.toLocaleString()} of ${summary.d1Sessions.toLocaleString()} single-page`}
          icon={<Gauge size={18} />}
          tone="rose"
          infoTitle="Bounce rate"
          infoBody={
            <AdminInfoNote lead="Single-page sessions divided by total D1 sessions.">
              Entry page increments bounce_sessions; navigating to a second page decrements it atomically in D1.
            </AdminInfoNote>
          }
        />
        <MetricTile
          label="Key actions"
          value={summary.totalActions > 0 ? summary.totalActions.toLocaleString() : '—'}
          sublabel={`${summary.resourceOpens.toLocaleString()} opens · ${summary.searches.toLocaleString()} searches · ${summary.socialActions.toLocaleString()} social`}
          icon={<MousePointerClick size={18} />}
          tone="emerald"
          infoTitle="Key actions"
          infoBody={
            <AdminInfoNote lead="Sum of every tracked student action in the selected window.">
              Includes resource opens, searches, ratings, shares, comments, and Doxxmarks outbound exits.
            </AdminInfoNote>
          }
        />
      </div>

      {/* Exhaustive secondary metrics grid (everything mergeDeepAnalytics computes) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MiniStatTile
          label="Avg scroll depth"
          value={summary.avgScrollPct !== null ? `${summary.avgScrollPct.toFixed(1)}%` : '—'}
          hint={`${summary.scrolled50Views.toLocaleString()} views ≥ 50%`}
          tone="teal"
        />
        <MiniStatTile
          label="Deep scroll rate"
          value={summary.scrolled50Pct !== null ? `${summary.scrolled50Pct.toFixed(1)}%` : '—'}
          hint="Reached halfway down"
          tone="indigo"
        />
        <MiniStatTile
          label="RUM coverage"
          value={summary.rumCoveragePct !== null ? `${summary.rumCoveragePct.toFixed(1)}%` : '—'}
          hint="RUM visits / CF loads"
          tone="violet"
        />
        <MiniStatTile
          label="D1 vs CF ratio"
          value={summary.d1VsCfRatioPct !== null ? `${summary.d1VsCfRatioPct.toFixed(1)}%` : '—'}
          hint="Client beacon capture"
          tone="sky"
        />
        <MiniStatTile
          label="Catalog vs D1 opens"
          value={`${summary.catalogResourceViews.toLocaleString()}`}
          hint={`${summary.resourceOpens.toLocaleString()} max opens`}
          tone="amber"
        />
        <MiniStatTile
          label="Social & exits"
          value={`${summary.socialActions.toLocaleString()} / ${summary.outboundClicks.toLocaleString()}`}
          hint={`${summary.ratings}R · ${summary.shares}S · ${summary.comments}C`}
          tone="rose"
        />
      </div>

      {/* Side-by-side D1 vs RUM vs Edge breakdown + live gap diagnosis */}
      <SourceComparisonPanel
        rangeLabel={rangeLabel}
        hasTraffic={sources.hasTraffic}
        hasRum={sources.hasRum}
        hasEngagement={sources.hasEngagement}
        cfPageLoads={summary.cfPageLoads}
        cfVisits={summary.cfVisits}
        rumVisits={summary.rumVisits}
        d1Views={summary.d1Views}
        d1Sessions={summary.d1Sessions}
        d1VsCfRatioPct={summary.d1VsCfRatioPct}
        rumCoveragePct={summary.rumCoveragePct}
      />

      {/* 4-mode Detailed Trend Chart */}
      <AdminPanel tone="indigo">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-foreground">
              {detailedTrendMode === 'combined' && `Traffic & engagement — ${rangeLabel}`}
              {detailedTrendMode === 'compare' && `Cloudflare Edge vs D1 vs RUM — ${rangeLabel}`}
              {detailedTrendMode === 'actions' && `Daily actions breakdown — ${rangeLabel}`}
              {detailedTrendMode === 'bounce' && `Bounce rate trend — ${rangeLabel}`}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Switch chart modes to inspect volume, source coverage, daily actions, or bounce volatility.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className="inline-flex flex-wrap items-center rounded-2xl border border-border/80 bg-muted/40 p-1"
              role="group"
              aria-label="Detailed chart mode"
            >
              {(
                [
                  ['combined', 'Combined'],
                  ['compare', 'D1 vs Edge'],
                  ['actions', 'Actions'],
                  ['bounce', 'Bounce %'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDetailedTrendMode(key)}
                  aria-pressed={detailedTrendMode === key}
                  className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold transition-all sm:text-sm ${
                    detailedTrendMode === key
                      ? 'bg-background text-indigo-700 shadow-sm dark:text-indigo-300'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <AdminCardInfo title="Multi-mode trend chart">
              <AdminInfoNote lead="Combined:">Page loads, sessions, and average active reading time.</AdminInfoNote>
              <AdminInfoNote lead="CF vs D1:">Spot ad-blocker or tracking-protection gaps between edge requests and browser beacons.</AdminInfoNote>
              <AdminInfoNote lead="Actions:">Daily resource opens, searches, and outbound Doxxmarks clicks.</AdminInfoNote>
              <AdminInfoNote lead="Bounce %:">Daily single-page session percentage over time.</AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>

        {merged.trendSeries.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            No trend data recorded for this window yet.
          </p>
        ) : (
          <div className="h-80 sm:h-96">
            <ResponsiveContainer width="100%" height="100%">
              {detailedTrendMode === 'compare' ? (
                <ComposedChart data={merged.trendSeries}>
                  <defs>
                    <linearGradient id="detCfFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                  <XAxis dataKey="key" tickFormatter={(v: string) => (merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v))} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<AdminChartTooltip labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')} />} />
                  <Legend wrapperStyle={{ fontSize: 13 }} iconType="circle" />
                  {sources.hasTraffic && (
                    <Area type="natural" dataKey="cfPageLoads" name="CF page loads" stroke="#6366f1" fill="url(#detCfFill)" strokeWidth={2.5} connectNulls />
                  )}
                  {sources.hasEngagement && (
                    <Line type="natural" dataKey="d1PageViews" name="D1 tracked views" stroke="#10b981" strokeWidth={2.5} dot={false} connectNulls />
                  )}
                  {sources.hasTraffic && (
                    <Line type="natural" dataKey="cfVisits" name="CF visits" stroke="#94a3b8" strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls />
                  )}
                  {sources.hasEngagement && (
                    <Line type="natural" dataKey="d1Sessions" name="D1 sessions" stroke="#f59e0b" strokeWidth={2} dot={false} connectNulls />
                  )}
                </ComposedChart>
              ) : detailedTrendMode === 'actions' ? (
                <BarChart data={merged.trendSeries}>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                  <XAxis dataKey="key" tickFormatter={(v: string) => (merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v))} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<AdminChartTooltip labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')} />} />
                  <Legend wrapperStyle={{ fontSize: 13 }} iconType="circle" />
                  <Bar dataKey="d1ResourceOpens" name="Resource opens" fill="#6366f1" radius={[8, 8, 0, 0]} />
                  <Bar dataKey="d1Searches" name="Searches" fill="#14b8a6" radius={[8, 8, 0, 0]} />
                  <Bar dataKey="d1OutboundClicks" name="Doxxmarks exits" fill="#f43f5e" radius={[8, 8, 0, 0]} />
                </BarChart>
              ) : detailedTrendMode === 'bounce' ? (
                <AreaChart data={merged.trendSeries}>
                  <defs>
                    <linearGradient id="detBounceFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#f43f5e" stopOpacity={0.32} />
                      <stop offset="100%" stopColor="#f43f5e" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                  <XAxis dataKey="key" tickFormatter={(v: string) => (merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v))} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} tickFormatter={(v: number) => `${v}%`} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={
                      <AdminChartTooltip
                        labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')}
                        valueFormatter={(val) => `${val.toFixed(1)}%`}
                      />
                    }
                  />
                  <Area type="natural" dataKey="d1BounceRatePct" name="Bounce rate" stroke="#f43f5e" fill="url(#detBounceFill)" strokeWidth={2.5} connectNulls />
                </AreaChart>
              ) : (
                <ComposedChart data={merged.trendSeries}>
                  <defs>
                    <linearGradient id="detCombinedFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                  <XAxis dataKey="key" tickFormatter={(v: string) => (merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v))} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="left" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  {sources.hasEngagement && (
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 12 }} tickFormatter={(v: number) => `${v}s`} axisLine={false} tickLine={false} />
                  )}
                  <Tooltip
                    content={
                      <AdminChartTooltip
                        labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')}
                        valueFormatter={(val, name) => (name.includes('(s)') ? `${val}s` : val.toLocaleString())}
                      />
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: 13 }} iconType="circle" />
                  {sources.hasTraffic ? (
                    <Area yAxisId="left" type="natural" dataKey="cfPageLoads" name="Edge page loads" stroke="#6366f1" fill="url(#detCombinedFill)" strokeWidth={2.5} connectNulls />
                  ) : (
                    <Area yAxisId="left" type="natural" dataKey="d1PageViews" name="D1 page views" stroke="#6366f1" fill="url(#detCombinedFill)" strokeWidth={2.5} connectNulls />
                  )}
                  <Line yAxisId="left" type="natural" dataKey={sources.hasEngagement ? 'd1Sessions' : 'cfVisits'} name={sources.hasEngagement ? 'Sessions (D1)' : 'Visits (CF)'} stroke="#10b981" strokeWidth={2.5} dot={false} connectNulls />
                  {sources.hasEngagement && (
                    <Line yAxisId="right" type="natural" dataKey="d1AvgActiveSec" name="Avg active (s)" stroke="#f59e0b" strokeWidth={2.5} dot={false} connectNulls />
                  )}
                </ComposedChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </AdminPanel>

      {/* Engagement funnel + Section performance (chart + table) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <AdminPanel tone="teal">
          <div className="mb-4 flex items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                <Sparkles size={17} className="text-teal-500" />
                Engagement funnel
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Every funnel stage with exact counts and conversion % from top-level views
              </p>
            </div>
            <AdminCardInfo title="Engagement funnel">
              <AdminInfoNote lead="Relative progression across key actions.">
                Tooltip displays the exact count, percentage of top-level views, and underlying data source.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          <div className="h-72 sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={merged.funnel} layout="vertical" margin={{ left: 6, right: 20, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/40" />
                <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="label" width={165} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip valueFormatter={(val) => val.toLocaleString()} />} />
                <Bar dataKey="count" name="Count" radius={[0, 12, 12, 0]} barSize={24}>
                  {merged.funnel.map((entry, idx) => (
                    <Cell key={entry.id} fill={PALETTE[idx % PALETTE.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-border/60">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="px-3 py-2 text-xs">Stage</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Count</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Rate</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {merged.funnel.map((stage) => (
                  <TableRow key={stage.id}>
                    <TableCell className="px-3 py-2 text-sm font-medium">{stage.label}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums">{stage.count.toLocaleString()}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {stage.rateFromTopPct !== null ? `${stage.rateFromTopPct.toFixed(1)}%` : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right text-xs uppercase text-muted-foreground">{stage.source}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </AdminPanel>

        <AdminPanel tone="sky">
          <div className="mb-4 flex items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                <Layers size={17} className="text-sky-500" />
                Section performance
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Edge vs D1 views plus total and average active reading time per section
              </p>
            </div>
            <AdminCardInfo title="Section performance">
              <AdminInfoNote lead="Complete portal-area comparison.">
                Overlays Cloudflare edge requests and D1 tracked views alongside cumulative study time.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          {merged.sections.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">No section data recorded yet.</p>
          ) : (
            <div className="space-y-4">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sectionChartData} margin={{ left: 0, right: 8, top: 8, bottom: 16 }}>
                    <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/40" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={52} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                    <Tooltip content={<AdminChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                    <Bar dataKey="edgeViews" name="Edge views" fill="#6366f1" radius={[8, 8, 0, 0]} />
                    <Bar dataKey="d1Views" name="D1 views" fill="#10b981" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-border/60">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="px-3 py-2 text-xs">Section</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Edge</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">D1</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Total time</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Avg active</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {merged.sections.map((s) => (
                      <TableRow key={s.key}>
                        <TableCell className="px-3 py-2 text-sm font-medium">{s.label}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-muted-foreground">
                          {s.cfPageViews > 0 ? s.cfPageViews.toLocaleString() : '—'}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-indigo-600 dark:text-indigo-300">
                          {s.d1Views > 0 ? s.d1Views.toLocaleString() : '—'}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-muted-foreground">
                          {s.activeMs > 0 ? formatDurationMs(s.activeMs) : '—'}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-teal-600 dark:text-teal-400">
                          {s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </AdminPanel>
      </div>

      {/* Full searchable, filterable, exportable All Pages Matrix */}
      <AdminPanel tone="neutral">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <BarChart3 size={18} className="text-indigo-500" />
              All pages matrix — {rangeLabel}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Complete outer join of Cloudflare RUM paths and D1 daily engagement rollups. Click any header to sort.
            </p>
          </div>
          <AdminCardInfo title="All pages matrix">
            <AdminInfoNote lead="Every recorded route across both sources.">
              Includes quick engagement filters, click-to-copy paths, and one-click CSV export.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
        <DetailedPagesMatrix
          pages={merged.pages}
          searchQuery={routeSearch}
          onSearchQueryChange={setRouteSearch}
          sectionFilter={sectionFilter}
          onSectionFilterChange={setSectionFilter}
        />
      </AdminPanel>

      {/* Complete Audience Breakdown: Bars OR Full Multi-Column Tables */}
      <AdminPanel tone="violet">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-foreground">Audience breakdown — {rangeLabel}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Countries, devices, browsers, and referrers with RUM visits, D1 views, sessions, and reading time.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-2xl border border-border/80 bg-muted/40 p-1" role="group" aria-label="Audience view">
              {(['bars', 'table'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setAudienceView(v)}
                  className={`rounded-xl px-3 py-1 text-xs font-semibold capitalize transition-all ${
                    audienceView === v ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-2xl border border-border/80 bg-muted/40 p-1" role="group" aria-label="Filter device type">
              {(['all', 'mobile', 'desktop', 'tablet'] as const).map((dev) => (
                <button
                  key={dev}
                  type="button"
                  onClick={() => setDeviceFilter(dev)}
                  aria-pressed={deviceFilter === dev}
                  className={`rounded-xl px-2.5 py-1 text-xs font-semibold capitalize transition-all ${
                    deviceFilter === dev ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {dev}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-2xl border border-border/80 bg-muted/40 p-1" role="group" aria-label="Sort audience lists">
              {(
                [
                  ['visits', 'Visits'],
                  ['activeTime', 'Time'],
                  ['label', 'A–Z'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAudienceOrder(key)}
                  aria-pressed={audienceOrder === key}
                  className={`rounded-xl px-2.5 py-1 text-xs font-semibold transition-all ${
                    audienceOrder === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <AdminCardInfo title="Audience breakdown">
              <AdminInfoNote lead="Toggle between visual Bars and raw Tables.">
                Table mode places Cloudflare RUM (violet) and in-site D1 (emerald) side by side alongside share %, total time, and average active time per row.
              </AdminInfoNote>
              <AdminInfoNote lead="Why can RUM and D1 differ on a single row?">
                Ad blockers can drop D1 client beacons on privacy-focused browsers, while SPA navigations can push D1 counts higher than RUM visits.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>

        {audienceView === 'bars' ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            <MergedDimensionBars title="Countries" items={merged.countries} order={audienceOrder} tone="sky" />
            <MergedDimensionBars title="Devices" items={filteredDevices} order={audienceOrder} tone="violet" formatLabel={capitalize} />
            <BrowserMiniBars items={merged.browsers} order={audienceOrder} />
            <MergedDimensionBars title="Referrers" items={merged.referrers} order={audienceOrder} tone="teal" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {detailedDimensionRows.map((group) => (
              <div key={group.title} className="overflow-x-auto rounded-2xl border border-border/70">
                <div className="border-b border-border/60 bg-muted/35 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.title} ({group.rows.length})
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-3 py-2 text-xs">Value</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs text-violet-600 dark:text-violet-400">RUM</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs text-emerald-600 dark:text-emerald-400">D1</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Share</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Avg time</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.rows.slice(0, 20).map((r) => (
                      <TableRow key={r.value}>
                        <TableCell className="max-w-[180px] truncate px-3 py-2 font-mono text-xs font-medium">{group.format(r.value)}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-violet-600 dark:text-violet-400">{r.rumVisits.toLocaleString()}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-emerald-600 dark:text-emerald-400">{r.d1Views.toLocaleString()}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">{r.sharePct.toFixed(1)}%</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-teal-600 dark:text-teal-400">
                          {r.avgActiveMs > 0 ? formatDurationMs(r.avgActiveMs) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}

            <div className="overflow-x-auto rounded-2xl border border-border/70">
              <div className="border-b border-border/60 bg-muted/35 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Browsers (RUM) ({merged.browsers.length})
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Browser</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Visits</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {merged.browsers.slice(0, 20).map((b) => (
                    <TableRow key={b.label}>
                      <TableCell className="px-3 py-2 text-sm font-medium">{b.label}</TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums">{b.visits.toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </AdminPanel>

      {/* Top search queries with filter + CSV export */}
      <AdminPanel tone="amber">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <SearchIcon size={17} className="text-amber-500" />
              All search queries — {rangeLabel}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Privacy-safe normalized terms committed across quick search and the resource library.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-56">
              <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchTermQuery}
                onChange={(e) => setSearchTermQuery(e.target.value)}
                placeholder="Filter terms…"
                className="h-9 rounded-xl pl-8 pr-8 text-xs"
              />
              {searchTermQuery && (
                <button
                  type="button"
                  onClick={() => setSearchTermQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Clear term filter"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <ExportCsvButton onClick={exportSearchTermsCsv} disabled={filteredSearchTerms.length === 0} />
            <AdminCardInfo title="Search queries">
              <AdminInfoNote lead="Scrubbed of emails and long numbers before storage.">
                Filter terms live or export the full list to CSV.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>

        {filteredSearchTerms.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {searchTermQuery ? 'No search terms match your filter.' : 'No searches recorded for this window yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border/70">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="px-4 py-2.5 text-xs font-semibold uppercase">Query</TableHead>
                  <TableHead className="px-4 py-2.5 text-right text-xs font-semibold uppercase">Searches</TableHead>
                  <TableHead className="px-4 py-2.5 text-right text-xs font-semibold uppercase">Share</TableHead>
                  <TableHead className="px-4 py-2.5 text-right text-xs font-semibold uppercase">Last searched</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSearchTerms.slice(0, 50).map((t) => (
                  <TableRow key={t.term} className="hover:bg-amber-500/[0.04]">
                    <TableCell className="px-4 py-2.5 font-mono text-sm font-medium text-foreground">{t.term}</TableCell>
                    <TableCell className="px-4 py-2.5 text-right font-mono text-sm tabular-nums">{t.searches.toLocaleString()}</TableCell>
                    <TableCell className="px-4 py-2.5 text-right font-mono text-sm tabular-nums text-muted-foreground">{t.sharePct.toFixed(1)}%</TableCell>
                    <TableCell className="px-4 py-2.5 text-right text-sm text-muted-foreground">{formatMomentLabel(t.lastSearchedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </AdminPanel>

      {/* Campaign attribution & Doxxmarks outbound sections */}
      {campaignSection}
      {doxxSection}

      {/* D1 write headroom gauge */}
      {sources.hasEngagement && (
        <AdminPanel tone={d1WritePct > 75 ? 'rose' : d1WritePct > 40 ? 'amber' : 'emerald'} className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
            <div>
              <p className="font-semibold text-foreground">
                D1 engagement write headroom (today, IST)
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Daily rollups and send-on-leave batching keep writes well below the 100,000/day free-tier limit.
              </p>
            </div>
            <div className="flex items-center gap-3.5">
              <div className="h-3 w-36 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className={`h-full rounded-full ${
                    d1WritePct > 75
                      ? ADMIN_TONE_STYLES.rose.barBg
                      : d1WritePct > 40
                        ? ADMIN_TONE_STYLES.amber.barBg
                        : ADMIN_TONE_STYLES.emerald.barBg
                  }`}
                  style={{ width: `${Math.max(3, d1WritePct)}%` }}
                />
              </div>
              <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                ~{summary.todayWritesEstimate.toLocaleString()} / 100,000 ({d1WritePct.toFixed(1)}%)
              </span>
            </div>
          </div>
        </AdminPanel>
      )}
    </div>
  );
}

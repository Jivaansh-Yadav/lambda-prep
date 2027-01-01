import {
  BarChart3,
  Cloud,
  Database,
  GitCompareArrows,
  Radio,
  Search as SearchIcon,
  X,
} from 'lucide-react';
import { memo, type ReactNode, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { MergedDimensionRow, MergedPageRow } from '@/lib/analytics-merge';
import { formatDurationMs } from '@/lib/engagement-metrics';
import { formatMomentLabel, SITE_TIMEZONE_LABEL } from '@/lib/time-labels';
import {
  ADMIN_TONE_STYLES,
  AdminChartTooltip,
  AdminPanel,
  type AdminTone,
  ExportCsvButton,
  PeriodDeltaBadge,
  downloadCsv,
} from './admin-ui';
import { AdminCardInfo, AdminInfoNote } from './info-popover';
import { DetailedPagesMatrix } from './pages-matrix';

export function capitalizeWord(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export const MetricTile = memo(function MetricTile({
  label,
  value,
  sublabel,
  icon,
  tone,
  delta,
  deltaUnit = '%',
  deltaInvert = false,
  deltaComparisonLabel,
  infoTitle,
  infoBody,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  tone: AdminTone;
  delta?: number | null;
  deltaUnit?: '%' | 'pt';
  deltaInvert?: boolean;
  deltaComparisonLabel?: string | null | undefined;
  infoTitle: string;
  infoBody: ReactNode;
}) {
  const styles = ADMIN_TONE_STYLES[tone];
  return (
    <div
      className={`rounded-2xl border p-5 ${styles.border} ${styles.surface}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${styles.iconBg}`}
          >
            {icon}
          </span>
          <span className="text-sm font-medium text-muted-foreground">{label}</span>
        </div>
        <AdminCardInfo title={infoTitle}>{infoBody}</AdminCardInfo>
      </div>
      <div className="mt-4 flex flex-wrap items-baseline gap-2">
        <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-foreground">
          {value}
        </span>
        <PeriodDeltaBadge
          value={delta}
          unit={deltaUnit}
          invertColors={deltaInvert}
          comparisonLabel={deltaComparisonLabel}
        />
      </div>
      <p className="mt-1.5 truncate text-xs text-muted-foreground">{sublabel}</p>
    </div>
  );
});

export const MiniStatTile = memo(function MiniStatTile({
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
    <div className={`rounded-xl border p-4 ${styles.border} ${styles.surface}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${styles.accentText}`}>{value}</p>
      {hint && <p className="mt-1 truncate text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
});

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

export const SourceComparisonPanel = memo(function SourceComparisonPanel({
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
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {sourceCards.map((card) => {
          const styles = ADMIN_TONE_STYLES[card.tone];
          return (
            <div
              key={card.key}
              className="flex flex-col justify-between rounded-xl border border-border bg-background p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${styles.iconBg}`}>
                      {card.icon}
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{card.name}</p>
                      <p className="text-xs text-muted-foreground">{card.subtitle}</p>
                    </div>
                  </div>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      card.active
                        ? styles.badge
                        : 'border-border bg-muted text-muted-foreground'
                    }`}
                  >
                    {card.active ? 'Live' : 'No data'}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-3.5">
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

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
        <div className="rounded-xl border border-border bg-background p-4 xl:col-span-2">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Side-by-side volume
          </p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              <BarChart data={comparisonChart} margin={{ top: 6, right: 10, left: 0, bottom: 2 }}>
                <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                <XAxis dataKey="metric" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                <Bar dataKey="d1" name="D1 In-site" fill="#228b5d" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
                <Bar dataKey="rum" name="CF RUM" fill="#7c4dcc" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
                <Bar dataKey="edge" name="CF Edge" fill="#3b66f5" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-background xl:col-span-3">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted hover:bg-muted">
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
                        <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${ADMIN_TONE_STYLES[row.diagnosis.tone].badge}`}>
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
});

export const MergedDimensionBars = memo(function MergedDimensionBars({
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
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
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
});

export const BrowserMiniBars = memo(function BrowserMiniBars({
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
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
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
});

/** Isolated leaf component so route search/filter typing never re-renders charts. */
export const PagesMatrixPanel = memo(function PagesMatrixPanel({
  pages,
  rangeLabel,
}: {
  pages: MergedPageRow[];
  rangeLabel: string;
}) {
  const [routeSearch, setRouteSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('all');

  return (
    <AdminPanel tone="neutral">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <BarChart3 size={18} className="text-primary" />
            All pages matrix — {rangeLabel}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Complete outer join of Cloudflare RUM paths and D1 daily engagement rollups. Click any header to sort.
          </p>
        </div>
        <AdminCardInfo title="All pages matrix">
          <AdminInfoNote lead="Every recorded route across both sources.">
            Includes quick engagement filters and one-click CSV export.
          </AdminInfoNote>
        </AdminCardInfo>
      </div>
      <DetailedPagesMatrix
        pages={pages}
        rangeLabel={rangeLabel}
        searchQuery={routeSearch}
        onSearchQueryChange={setRouteSearch}
        sectionFilter={sectionFilter}
        onSectionFilterChange={setSectionFilter}
      />
    </AdminPanel>
  );
});

/** Isolated leaf component displaying a compact summary card that opens the search-terms popup table. */
export const SearchQueriesPanel = memo(function SearchQueriesPanel({
  searchTerms,
  rangeLabel,
}: {
  searchTerms: Array<{ term: string; searches: number; sharePct: number; lastSearchedAt: string }>;
  rangeLabel: string;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [searchTermQuery, setSearchTermQuery] = useState('');
  const [showAllTerms, setShowAllTerms] = useState(false);

  const totalSearches = useMemo(
    () => searchTerms.reduce((sum, t) => sum + t.searches, 0),
    [searchTerms],
  );
  const topTerm = searchTerms[0] ?? null;
  const latestTermAt = useMemo(() => {
    let best = '';
    for (const t of searchTerms) {
      if (t.lastSearchedAt > best) best = t.lastSearchedAt;
    }
    return best;
  }, [searchTerms]);

  const filteredSearchTerms = useMemo(() => {
    const q = searchTermQuery.trim().toLowerCase();
    if (!q) return searchTerms;
    return searchTerms.filter((t) => t.term.toLowerCase().includes(q));
  }, [searchTerms, searchTermQuery]);

  const visibleTerms = showAllTerms ? filteredSearchTerms : filteredSearchTerms.slice(0, 50);

  function exportSearchTermsCsv() {
    downloadCsv(
      'search-terms',
      ['Query', 'Searches', 'Share %', 'Last searched'],
      filteredSearchTerms.map((t) => [t.term, t.searches, t.sharePct, t.lastSearchedAt]),
      { rangeLabel },
    );
  }

  return (
    <>
      <AdminPanel tone="amber">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.amber.iconBg}`}>
              <SearchIcon size={17} aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-foreground">
                Search queries — {rangeLabel}
              </h3>
              <p className="text-xs text-muted-foreground">
                Click to filter and export normalized student search terms.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={searchTerms.length === 0}
            onClick={() => setModalOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] px-3 text-xs font-semibold text-[var(--amber-ink)] transition-colors hover:border-[var(--amber-ink)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            View table
          </button>
        </div>

        {searchTerms.length === 0 ? (
          <p className="mt-4 py-4 text-center text-xs text-muted-foreground">
            No searches recorded for this window yet.
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-4 block w-full rounded-xl text-left transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label={`Open search queries table (${searchTerms.length} terms, ${totalSearches} searches)`}
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MiniStatTile
                label="Unique terms"
                value={searchTerms.length.toLocaleString()}
                hint="Click to open table"
                tone="amber"
              />
              <MiniStatTile
                label="Total searches"
                value={totalSearches.toLocaleString()}
                hint={rangeLabel}
                tone="indigo"
              />
              <MiniStatTile
                label="Top term"
                value={topTerm ? topTerm.term : '—'}
                hint={topTerm ? `${topTerm.searches.toLocaleString()} searches` : undefined}
                tone="teal"
              />
              <MiniStatTile
                label="Last searched"
                value={latestTermAt ? formatMomentLabel(latestTermAt) : '—'}
                hint="Privacy scrubbed"
                tone="neutral"
              />
            </div>
          </button>
        )}
      </AdminPanel>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="flex max-h-[88dvh] max-w-4xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
          <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pr-7 text-left">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <SearchIcon size={16} className="text-[var(--amber-ink)]" aria-hidden="true" />
                All search queries — {rangeLabel}
              </DialogTitle>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {searchTerms.length.toLocaleString()} unique terms · {totalSearches.toLocaleString()} total searches
              </p>
            </div>
            <ExportCsvButton onClick={exportSearchTermsCsv} disabled={filteredSearchTerms.length === 0} />
          </DialogHeader>

          <div className="relative w-full sm:w-64">
            <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              data-admin-search="true"
              value={searchTermQuery}
              onChange={(e) => {
                setSearchTermQuery(e.target.value);
                setShowAllTerms(false);
              }}
              placeholder="Filter terms…"
              className="h-8 rounded-lg border-border pl-8 pr-8 text-xs"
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

          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border">
            {filteredSearchTerms.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                No search terms match your filter.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted hover:bg-muted">
                    <TableHead className="px-4 py-2 text-xs font-semibold uppercase">Query</TableHead>
                    <TableHead className="px-4 py-2 text-right text-xs font-semibold uppercase">Searches</TableHead>
                    <TableHead className="px-4 py-2 text-right text-xs font-semibold uppercase">Share</TableHead>
                    <TableHead className="px-4 py-2 text-right text-xs font-semibold uppercase">Last searched</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleTerms.map((t) => (
                    <TableRow key={t.term} className="transition-colors hover:bg-muted/60">
                      <TableCell className="px-4 py-2 font-mono text-xs font-medium text-foreground">{t.term}</TableCell>
                      <TableCell className="px-4 py-2 text-right font-mono text-xs tabular-nums">{t.searches.toLocaleString()}</TableCell>
                      <TableCell className="px-4 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">{t.sharePct.toFixed(1)}%</TableCell>
                      <TableCell className="px-4 py-2 text-right text-xs text-muted-foreground">{formatMomentLabel(t.lastSearchedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>

          {filteredSearchTerms.length > 50 && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setShowAllTerms((prev) => !prev)}
                className="rounded-lg border border-border bg-card px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                {showAllTerms ? 'Show top 50 terms' : `View more (${filteredSearchTerms.length - 50} more)`}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
});

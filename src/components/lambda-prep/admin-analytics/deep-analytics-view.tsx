import {
  Activity,
  Clock,
  Eye,
  Gauge,
  Globe2,
  Loader2,
  MousePointerClick,
  Search as SearchIcon,
  Smartphone,
  Users,
} from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import {
  Area,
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminRumResult,
  AdminTrafficResult,
} from '@/lib/admin-server';
import {
  mergeDeepAnalytics,
  type MergedDimensionRow,
} from '@/lib/analytics-merge';
import type { AdminSiteEngagementResult } from '@/lib/engagement-server';
import { formatDurationMs } from '@/lib/engagement-metrics';
import {
  formatBucketTooltip,
  formatDayLabel,
  formatHourLabel,
  formatMomentLabel,
  SITE_TIMEZONE_LABEL,
} from '@/lib/time-labels';
import { AdminCardInfo, AdminInfoNote } from './info-popover';
import { DetailedPagesMatrix, SummaryTopPagesTable } from './pages-matrix';

export type AnalyticsDashboardMode = 'summary' | 'detailed';

const DEVICE_COLORS: Record<string, string> = {
  mobile: '#6366f1',
  desktop: '#10b981',
  tablet: '#f59e0b',
};

const FALLBACK_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#0ea5e9', '#a855f7'];
const D1_DAILY_WRITE_LIMIT = 100_000;

function formatSourceLabel(source: 'cloudflare' | 'd1' | 'rum' | 'none'): string {
  if (source === 'cloudflare') return 'Cloudflare edge';
  if (source === 'd1') return 'D1 tracker';
  if (source === 'rum') return 'Cloudflare RUM';
  return 'Waiting for data';
}

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function KpiTile({
  label,
  value,
  sublabel,
  icon,
  iconClass = 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
  infoTitle,
  infoBody,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  iconClass?: string;
  infoTitle: string;
  infoBody: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-border">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${iconClass}`}>
            {icon}
          </span>
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
        </div>
        <AdminCardInfo title={infoTitle}>{infoBody}</AdminCardInfo>
      </div>
      <div className="mt-2.5 font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
        {value}
      </div>
      <p className="mt-1 truncate text-[11px] text-muted-foreground">{sublabel}</p>
    </div>
  );
}

function MergedDimensionCard({
  title,
  items,
  order,
  formatLabel = (v) => v,
  emptyText = 'No data recorded yet.',
}: {
  title: string;
  items: MergedDimensionRow[];
  order: 'visits' | 'activeTime' | 'label';
  formatLabel?: (value: string) => string;
  emptyText?: string;
}) {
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
    <div className="space-y-2.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h4>
      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="space-y-2">
          {sorted.map((row) => {
            const metricVal = order === 'activeTime' ? row.activeMs : row.primaryCount;
            const widthPct = Math.max(3, Math.round((metricVal / maxMetric) * 100));
            return (
              <li key={row.value} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-foreground" title={formatLabel(row.value)}>
                    {formatLabel(row.value)}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {order === 'activeTime'
                      ? formatDurationMs(row.activeMs)
                      : row.primaryCount.toLocaleString()}
                    {row.avgActiveMs > 0 && order !== 'activeTime' && (
                      <span className="text-muted-foreground/70"> · {formatDurationMs(row.avgActiveMs)}</span>
                    )}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-indigo-500/80 dark:bg-indigo-400/80"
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

function BrowserMiniList({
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

  const max = sorted.length > 0 ? Math.max(1, ...sorted.map((b) => b.visits)) : 1;

  return (
    <div className="space-y-2.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Browsers (RUM)
      </h4>
      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">No RUM browser data yet.</p>
      ) : (
        <ul className="space-y-2">
          {sorted.map((b) => (
            <li key={b.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate font-medium text-foreground">{b.label}</span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {b.visits.toLocaleString()}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-emerald-500/80 dark:bg-emerald-400/80"
                  style={{ width: `${Math.max(3, Math.round((b.visits / max) * 100))}%` }}
                />
              </div>
            </li>
          ))}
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
  /** Rendered at the bottom of Full Detailed mode so existing tables stay untouched. */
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
  const [trendMode, setTrendMode] = useState<'combined' | 'compare'>('combined');
  const [routeSearch, setRouteSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [deviceFilter, setDeviceFilter] = useState('all');
  const [audienceOrder, setAudienceOrder] = useState<'visits' | 'activeTime' | 'label'>('visits');

  const merged = useMemo(
    () => mergeDeepAnalytics({ traffic, rum, engagement, campaign, doxx }),
    [traffic, rum, engagement, campaign, doxx]
  );

  const { sources, summary } = merged;
  const anyConfigured = sources.hasTraffic || sources.hasRum || sources.hasEngagement;
  const isInitialLoading = loading && !traffic && !rum && !engagement;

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
    [merged.devices]
  );

  const filteredDevices = useMemo(() => {
    if (deviceFilter === 'all') return merged.devices;
    return merged.devices.filter((d) => d.value === deviceFilter);
  }, [merged.devices, deviceFilter]);

  const statusParts: string[] = [];
  if (merged.trackedHost) statusParts.push(`Host: ${merged.trackedHost}`);
  statusParts.push(sources.hasTraffic ? 'Cloudflare traffic live' : 'Cloudflare traffic off');
  statusParts.push(sources.hasRum ? 'RUM live' : 'RUM off');
  statusParts.push(sources.hasEngagement ? 'D1 engagement live' : 'D1 engagement pending schema');
  statusParts.push(`Times in ${SITE_TIMEZONE_LABEL}`);

  const d1WritePct = Math.min(
    100,
    Math.round((summary.todayWritesEstimate / D1_DAILY_WRITE_LIMIT) * 1000) / 10
  );

  if (isInitialLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
        <Loader2 size={16} className="animate-spin" />
        Loading unified analytics…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Inline provenance line — zero static pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p className="leading-relaxed">{statusParts.join(' · ')}</p>
        {sources.hasEngagement && sources.hasTraffic && summary.d1VsCfRatioPct !== null && (
          <p className="font-mono tabular-nums">
            Tracker coverage {summary.d1VsCfRatioPct.toFixed(0)}% vs edge
          </p>
        )}
      </div>

      {/* Setup guidance when D1 rollup tables haven't been created yet */}
      {engagement && !engagement.configured && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-xs text-foreground">
          <span className="font-medium">D1 engagement tracking notice:</span>{' '}
          <span className="text-muted-foreground">{engagement.reason}</span>
        </div>
      )}

      {/* Setup notice when none of the analytics sources are configured */}
      {!anyConfigured && !loading && (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm font-medium text-foreground">Analytics sources aren&apos;t configured yet</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Connect Cloudflare credentials in <span className="font-mono">cloudflare_integration</span> and
              apply the latest <span className="font-mono">schema.sql</span> to D1 to enable unified reporting.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Unified 5-tile KPI strip (shown in both Summary and Full Detailed) */}
      {anyConfigured && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <KpiTile
            label="Page views"
            value={summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
            sublabel={
              sources.hasTraffic && sources.hasEngagement
                ? `Edge ${summary.cfPageLoads.toLocaleString()} · D1 ${summary.d1Views.toLocaleString()}`
                : formatSourceLabel(summary.pageViewsSource)
            }
            icon={<Eye size={14} />}
            iconClass="bg-indigo-500/12 text-indigo-600 dark:text-indigo-400"
            infoTitle="Page views"
            infoBody={
              <AdminInfoNote lead="Total page loads in the selected window.">
                Prefers Cloudflare edge totals when available, with D1 tracked views and RUM visits as fallbacks. Comparing edge vs D1 reveals ad-blocker coverage.
              </AdminInfoNote>
            }
          />
          <KpiTile
            label="Visits / sessions"
            value={summary.visits > 0 ? summary.visits.toLocaleString() : '—'}
            sublabel={
              summary.rumVisits > 0
                ? `RUM ${summary.rumVisits.toLocaleString()} · ${formatSourceLabel(summary.visitsSource)}`
                : formatSourceLabel(summary.visitsSource)
            }
            icon={<Users size={14} />}
            iconClass="bg-violet-500/12 text-violet-600 dark:text-violet-400"
            infoTitle="Visits & sessions"
            infoBody={
              <AdminInfoNote lead="Estimated browsing sessions.">
                Uses D1 tab-scoped session counts when populated, otherwise Cloudflare edge or RUM visits. Zero cookies or PII stored.
              </AdminInfoNote>
            }
          />
          <KpiTile
            label="Avg active time"
            value={summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—'}
            sublabel={
              summary.totalActiveMs > 0
                ? `${formatDurationMs(summary.totalActiveMs)} total · ${summary.avgScrollPct !== null ? `${Math.round(summary.avgScrollPct)}% avg scroll` : 'scroll tracking'}`
                : 'Measured on page leave'
            }
            icon={<Clock size={14} />}
            iconClass="bg-amber-500/12 text-amber-600 dark:text-amber-400"
            infoTitle="Average active reading time"
            infoBody={
              <AdminInfoNote lead="Total active reading time divided by D1 page views.">
                Counts only visible tab time with user activity within the last 45 seconds, flushed once on leave or route change.
              </AdminInfoNote>
            }
          />
          <KpiTile
            label="Bounce rate"
            value={summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—'}
            sublabel={
              summary.d1Sessions > 0
                ? `${summary.bounceSessions.toLocaleString()} of ${summary.d1Sessions.toLocaleString()} single-page`
                : 'Single-page session share'
            }
            icon={<Gauge size={14} />}
            iconClass="bg-rose-500/12 text-rose-600 dark:text-rose-400"
            infoTitle="Bounce rate"
            infoBody={
              <AdminInfoNote lead="Share of sessions that viewed only one page.">
                Entry page increments bounce_sessions; advancing to a second page decrements it atomically in D1.
              </AdminInfoNote>
            }
          />
          <KpiTile
            label="Key actions"
            value={summary.totalActions > 0 ? summary.totalActions.toLocaleString() : '—'}
            sublabel={`${summary.resourceOpens.toLocaleString()} opens · ${summary.searches.toLocaleString()} searches · ${summary.outboundClicks.toLocaleString()} exits`}
            icon={<MousePointerClick size={14} />}
            iconClass="bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
            infoTitle="Key actions"
            infoBody={
              <AdminInfoNote lead="Combined meaningful interactions in this window.">
                Sums resource opens, committed searches, outbound Doxxmarks clicks, plus ratings, shares, and comments.
              </AdminInfoNote>
            }
          />
        </div>
      )}

      {/* Main Trend Chart */}
      {anyConfigured && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">
                {trendMode === 'compare'
                  ? `Cloudflare vs D1 coverage — ${rangeLabel}`
                  : `Traffic & engagement — ${rangeLabel}`}
              </CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                {trendMode === 'compare'
                  ? 'Highlights requests captured at Cloudflare edge versus beacons sent by browsers (shows ad-blocker gap).'
                  : 'Combines page volume with daily average active reading time per view.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {mode === 'detailed' && (
                <div
                  className="inline-flex items-center rounded-md border border-border/70 p-0.5"
                  role="group"
                  aria-label="Chart mode"
                >
                  {(
                    [
                      ['combined', 'Combined'],
                      ['compare', 'CF vs D1'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTrendMode(key)}
                      aria-pressed={trendMode === key}
                      className={`rounded px-2.5 py-1 text-xs transition-colors ${
                        trendMode === key
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <AdminCardInfo title="Traffic & engagement chart">
                <AdminInfoNote lead="Combined view:">
                  Merges Cloudflare edge page loads (or D1 views when Cloudflare is off) with sessions and average active reading time per view.
                </AdminInfoNote>
                <AdminInfoNote lead="CF vs D1 view (Full Detailed):">
                  Overlays Cloudflare edge counts against client-sent D1 views to spot ad-blocker or tracking-protection gaps.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
          </CardHeader>
          <CardContent>
            {merged.trendSeries.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No trend data recorded for this window yet.
              </p>
            ) : (
              <div className="h-72 sm:h-80">
                <ResponsiveContainer width="100%" height="100%">
                  {mode === 'detailed' && trendMode === 'compare' ? (
                    <ComposedChart data={merged.trendSeries}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" />
                      <XAxis
                        dataKey="key"
                        tickFormatter={(v: string) =>
                          merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v)
                        }
                        tick={{ fontSize: 11 }}
                      />
                      <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                      <Tooltip
                        labelFormatter={(v: string) =>
                          formatBucketTooltip(v, merged.bucket === 'hour')
                        }
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {sources.hasTraffic && (
                        <Area
                          type="monotone"
                          dataKey="cfPageLoads"
                          name="Cloudflare page loads"
                          stroke="#6366f1"
                          fill="#6366f1"
                          fillOpacity={0.14}
                          strokeWidth={2}
                          connectNulls
                        />
                      )}
                      {sources.hasEngagement && (
                        <Line
                          type="monotone"
                          dataKey="d1PageViews"
                          name="D1 tracked views"
                          stroke="#10b981"
                          strokeWidth={2}
                          dot={false}
                          connectNulls
                        />
                      )}
                      {sources.hasTraffic && (
                        <Line
                          type="monotone"
                          dataKey="cfVisits"
                          name="Cloudflare visits"
                          stroke="#94a3b8"
                          strokeWidth={1.5}
                          strokeDasharray="4 4"
                          dot={false}
                          connectNulls
                        />
                      )}
                    </ComposedChart>
                  ) : (
                    <ComposedChart data={merged.trendSeries}>
                      <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" />
                      <XAxis
                        dataKey="key"
                        tickFormatter={(v: string) =>
                          merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v)
                        }
                        tick={{ fontSize: 11 }}
                      />
                      <YAxis yAxisId="left" tick={{ fontSize: 11 }} allowDecimals={false} />
                      {sources.hasEngagement && (
                        <YAxis
                          yAxisId="right"
                          orientation="right"
                          tick={{ fontSize: 11 }}
                          tickFormatter={(v: number) => `${v}s`}
                        />
                      )}
                      <Tooltip
                        labelFormatter={(v: string) =>
                          formatBucketTooltip(v, merged.bucket === 'hour')
                        }
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {sources.hasTraffic && (
                        <Area
                          yAxisId="left"
                          type="monotone"
                          dataKey="cfPageLoads"
                          name="Edge page loads"
                          stroke="#6366f1"
                          fill="#6366f1"
                          fillOpacity={0.12}
                          strokeWidth={2}
                          connectNulls
                        />
                      )}
                      {sources.hasEngagement && !sources.hasTraffic && (
                        <Area
                          yAxisId="left"
                          type="monotone"
                          dataKey="d1PageViews"
                          name="D1 page views"
                          stroke="#6366f1"
                          fill="#6366f1"
                          fillOpacity={0.12}
                          strokeWidth={2}
                          connectNulls
                        />
                      )}
                      <Line
                        yAxisId="left"
                        type="monotone"
                        dataKey={sources.hasEngagement ? 'd1Sessions' : 'cfVisits'}
                        name={sources.hasEngagement ? 'Sessions (D1)' : 'Visits (CF)'}
                        stroke="#10b981"
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                      />
                      {sources.hasEngagement && (
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="d1AvgActiveSec"
                          name="Avg active (s)"
                          stroke="#f59e0b"
                          strokeWidth={2}
                          dot={false}
                          connectNulls
                        />
                      )}
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------------- SUMMARY MODE ---------------- */}
      {mode === 'summary' && anyConfigured && (
        <>
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
              <div>
                <CardTitle className="text-base">Top pages — {rangeLabel}</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Joined from Cloudflare RUM and D1 engagement rollups. Switch to Full Detailed for all routes, filters, and search terms.
                </p>
              </div>
              <AdminCardInfo title="Top pages">
                <AdminInfoNote lead="Outer join of Cloudflare RUM paths and D1 daily page engagement.">
                  Query strings and trailing slashes are normalized so paths match cleanly across both sources.
                </AdminInfoNote>
              </AdminCardInfo>
            </CardHeader>
            <CardContent>
              <SummaryTopPagesTable pages={merged.pages} limit={8} />
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Device split donut */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Smartphone size={14} className="text-indigo-500" />
                  Device split
                </CardTitle>
                <AdminCardInfo title="Device split">
                  <AdminInfoNote lead="Traffic breakdown across Mobile, Desktop, and Tablet.">
                    Merges Cloudflare RUM device types with D1 User-Agent classification.
                  </AdminInfoNote>
                </AdminCardInfo>
              </CardHeader>
              <CardContent>
                {deviceChartData.length === 0 ? (
                  <p className="py-6 text-xs text-muted-foreground">No device data yet.</p>
                ) : (
                  <div className="flex items-center gap-4">
                    <div className="h-36 w-36 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={deviceChartData}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={38}
                            outerRadius={60}
                            paddingAngle={2}
                          >
                            {deviceChartData.map((entry, idx) => (
                              <Cell
                                key={entry.key}
                                fill={DEVICE_COLORS[entry.key] ?? FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(val: number, name: string) => [val.toLocaleString(), name]}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <ul className="min-w-0 flex-1 space-y-2 text-xs">
                      {deviceChartData.map((d, idx) => (
                        <li key={d.key} className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 truncate text-foreground">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor:
                                  DEVICE_COLORS[d.key] ?? FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
                              }}
                              aria-hidden="true"
                            />
                            {d.name}
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {d.sharePct.toFixed(0)}%
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Countries & referrers snapshot */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Globe2 size={14} className="text-sky-500" />
                  Countries &amp; referrers
                </CardTitle>
                <AdminCardInfo title="Countries & referrers">
                  <AdminInfoNote lead="Top visitor locations and entry hosts.">
                    Country codes come from Cloudflare&apos;s edge header (cf-ipcountry) and RUM; referrers strip www. and group direct visits together.
                  </AdminInfoNote>
                </AdminCardInfo>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Countries
                  </p>
                  {merged.countries.length === 0 ? (
                    <p className="text-xs text-muted-foreground">—</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {merged.countries.slice(0, 4).map((c) => (
                        <li key={c.value} className="flex justify-between gap-2">
                          <span className="truncate font-mono text-foreground">{c.value}</span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {c.primaryCount.toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Referrers
                  </p>
                  {merged.referrers.length === 0 ? (
                    <p className="text-xs text-muted-foreground">—</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {merged.referrers.slice(0, 4).map((r) => (
                        <li key={r.value} className="flex justify-between gap-2">
                          <span className="truncate text-foreground" title={r.value}>
                            {r.value}
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {r.primaryCount.toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Key Actions snapshot */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Activity size={14} className="text-emerald-500" />
                  Key actions
                </CardTitle>
                <AdminCardInfo title="Key actions">
                  <AdminInfoNote lead="High-signal student actions tracked across the site.">
                    Combines D1 engagement counters with catalog totals for ratings, shares, comments, and Doxxmarks outbound exits.
                  </AdminInfoNote>
                </AdminCardInfo>
              </CardHeader>
              <CardContent>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Resource opens</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {summary.resourceOpens.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Searches committed</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {summary.searches.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Scrolled past 50%</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {summary.scrolled50Pct !== null ? `${summary.scrolled50Pct.toFixed(0)}%` : '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Ratings · shares · comments</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {summary.socialActions.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Doxxmarks exits</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {summary.outboundClicks.toLocaleString()}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* ---------------- FULL DETAILED MODE ---------------- */}
      {mode === 'detailed' && (
        <>
          {/* Engagement funnel + Section breakdown */}
          {anyConfigured && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                  <div>
                    <CardTitle className="text-base">Engagement funnel — {rangeLabel}</CardTitle>
                    <p className="text-xs text-muted-foreground">
                      How page views progress into reading depth, resource opens, searches, and community actions.
                    </p>
                  </div>
                  <AdminCardInfo title="Engagement funnel">
                    <AdminInfoNote lead="Relative volume across key engagement stages.">
                      Each bar shows its count and percentage relative to top-level page views in the selected window.
                    </AdminInfoNote>
                  </AdminCardInfo>
                </CardHeader>
                <CardContent>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={merged.funnel}
                        layout="vertical"
                        margin={{ left: 8, right: 20, top: 4, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border/40" />
                        <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                        <YAxis
                          type="category"
                          dataKey="label"
                          width={150}
                          tick={{ fontSize: 11 }}
                        />
                        <Tooltip
                          formatter={(val: number, _name, item: { payload?: { rateFromTopPct?: number | null } }) => {
                            const rate = item.payload?.rateFromTopPct;
                            return [
                              rate !== null && rate !== undefined
                                ? `${val.toLocaleString()} (${rate.toFixed(1)}%)`
                                : val.toLocaleString(),
                              'Count',
                            ];
                          }}
                        />
                        <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                          {merged.funnel.map((entry, idx) => (
                            <Cell
                              key={entry.id}
                              fill={FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                  <div>
                    <CardTitle className="text-base">Section performance — {rangeLabel}</CardTitle>
                    <p className="text-xs text-muted-foreground">
                      Merged portal section totals from Cloudflare edge requests and D1 active-time rollups.
                    </p>
                  </div>
                  <AdminCardInfo title="Section performance">
                    <AdminInfoNote lead="Compares top-level areas of the site.">
                      Shows Cloudflare edge views alongside D1 tracked views and average active reading time per view.
                    </AdminInfoNote>
                  </AdminCardInfo>
                </CardHeader>
                <CardContent>
                  {merged.sections.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No section data recorded yet.
                    </p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Section</TableHead>
                          <TableHead className="text-right">Edge views</TableHead>
                          <TableHead className="text-right">D1 views</TableHead>
                          <TableHead className="text-right">Avg active</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {merged.sections.map((s) => (
                          <TableRow key={s.key}>
                            <TableCell className="text-xs font-medium text-foreground">
                              {s.label}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                              {s.cfPageViews > 0 ? s.cfPageViews.toLocaleString() : '—'}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">
                              {s.d1Views > 0 ? s.d1Views.toLocaleString() : '—'}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                              {s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* Full Pages Performance Matrix */}
          {anyConfigured && (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                <div>
                  <CardTitle className="text-base">All pages matrix — {rangeLabel}</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Outer join of Cloudflare RUM paths and D1 daily page engagement. Click any column header to sort.
                  </p>
                </div>
                <AdminCardInfo title="All pages matrix">
                  <AdminInfoNote lead="Complete route-level breakdown.">
                    Filter by path substring or section, and sort by views, active time, scroll depth, bounce rate, resource opens, searches, or outbound exits.
                  </AdminInfoNote>
                </AdminCardInfo>
              </CardHeader>
              <CardContent>
                <DetailedPagesMatrix
                  pages={merged.pages}
                  searchQuery={routeSearch}
                  onSearchQueryChange={setRouteSearch}
                  sectionFilter={sectionFilter}
                  onSectionFilterChange={setSectionFilter}
                />
              </CardContent>
            </Card>
          )}

          {/* Merged Audience Breakdown */}
          {anyConfigured && (
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">Audience breakdown — {rangeLabel}</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Cloudflare RUM visitor dimensions enriched with D1 view counts and average active time.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex items-center rounded-md border border-border/70 p-0.5"
                    role="group"
                    aria-label="Filter device type"
                  >
                    {(['all', 'mobile', 'desktop', 'tablet'] as const).map((dev) => (
                      <button
                        key={dev}
                        type="button"
                        onClick={() => setDeviceFilter(dev)}
                        aria-pressed={deviceFilter === dev}
                        className={`rounded px-2 py-1 text-xs capitalize transition-colors ${
                          deviceFilter === dev
                            ? 'bg-muted font-medium text-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {dev}
                      </button>
                    ))}
                  </div>
                  <div
                    className="inline-flex items-center rounded-md border border-border/70 p-0.5"
                    role="group"
                    aria-label="Sort audience lists"
                  >
                    {(
                      [
                        ['visits', 'Visits'],
                        ['activeTime', 'Active time'],
                        ['label', 'A–Z'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setAudienceOrder(key)}
                        aria-pressed={audienceOrder === key}
                        className={`rounded px-2 py-1 text-xs transition-colors ${
                          audienceOrder === key
                            ? 'bg-muted font-medium text-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <AdminCardInfo title="Audience breakdown">
                    <AdminInfoNote lead="Combined demographic & acquisition dimensions.">
                      Joins Cloudflare RUM breakdowns with D1 active-time rollups. Use the sort switch to rank all four lists by volume, total active time, or alphabetically.
                    </AdminInfoNote>
                  </AdminCardInfo>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                <MergedDimensionCard
                  title="Countries"
                  items={merged.countries}
                  order={audienceOrder}
                  emptyText="No country data recorded yet."
                />
                <MergedDimensionCard
                  title="Devices"
                  items={filteredDevices}
                  order={audienceOrder}
                  formatLabel={capitalize}
                  emptyText="No device data matching filter."
                />
                <BrowserMiniList items={merged.browsers} order={audienceOrder} />
                <MergedDimensionCard
                  title="Referrers"
                  items={merged.referrers}
                  order={audienceOrder}
                  emptyText="No referrer data recorded yet."
                />
              </CardContent>
            </Card>
          )}

          {/* Top search queries */}
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <SearchIcon size={15} className="text-violet-500" />
                  Top search queries — {rangeLabel}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  Normalized aggregate terms committed in the quick search dialog and resource library filter bar.
                </p>
              </div>
              <AdminCardInfo title="Top search queries">
                <AdminInfoNote lead="Privacy-safe aggregate search terms.">
                  Lowercased, trimmed, and scrubbed of email addresses or long numeric strings before storing daily counts in D1.
                </AdminInfoNote>
              </AdminCardInfo>
            </CardHeader>
            <CardContent>
              {merged.searchTerms.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">
                  No searches recorded for this window yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Query</TableHead>
                        <TableHead className="text-right">Searches</TableHead>
                        <TableHead className="text-right">Share</TableHead>
                        <TableHead className="text-right">Last searched</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {merged.searchTerms.slice(0, 30).map((t) => (
                        <TableRow key={t.term}>
                          <TableCell className="font-mono text-xs text-foreground">{t.term}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {t.searches.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                            {t.sharePct.toFixed(1)}%
                          </TableCell>
                          <TableCell className="text-right text-xs text-muted-foreground">
                            {formatMomentLabel(t.lastSearchedAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Existing attribution & outbound sections kept intact */}
          {campaignSection}
          {doxxSection}

          {/* Quiet D1 free-tier headroom footer */}
          {sources.hasEngagement && (
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4 text-xs">
                <div className="space-y-0.5">
                  <p className="font-medium text-foreground">
                    D1 engagement write headroom (today, IST)
                  </p>
                  <p className="text-muted-foreground">
                    Daily rollups with send-on-leave batching keep row writes far below the 100,000/day free-tier ceiling.
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-2 w-28 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className={`h-full rounded-full ${
                        d1WritePct > 75
                          ? 'bg-rose-500'
                          : d1WritePct > 40
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.max(2, d1WritePct)}%` }}
                    />
                  </div>
                  <span className="font-mono tabular-nums text-foreground">
                    ~{summary.todayWritesEstimate.toLocaleString()} / 100,000 ({d1WritePct.toFixed(1)}%)
                  </span>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

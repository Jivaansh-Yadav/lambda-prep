import {
  Activity,
  ArrowRight,
  Clock,
  Eye,
  FolderOpen,
  Gauge,
  HeartHandshake,
  Loader2,
  Mail,
  Smartphone,
  Star,
  TrendingUp,
  Users,
} from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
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
import type {
  AdminResourceStatsResult,
  AdminRumResult,
  AdminTrafficResult,
} from '@/lib/admin-server';
import { mergeDeepAnalytics } from '@/lib/analytics-merge';
import type { AdminSiteEngagementResult } from '@/lib/engagement-server';
import { formatDurationMs } from '@/lib/engagement-metrics';
import { formatBucketTooltip, formatDayLabel, formatHourLabel } from '@/lib/time-labels';
import { AdminCardInfo, AdminInfoNote } from './info-popover';

type OverviewDestination = 'analytics' | 'stats' | 'manage' | 'contributions' | 'messages';

const DEVICE_COLORS: Record<string, string> = {
  mobile: '#6366f1',
  desktop: '#10b981',
  tablet: '#f59e0b',
};

const ACTIVITY_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#8b5cf6', '#f43f5e'];

function OverviewKpi({
  label,
  value,
  sublabel,
  icon,
  iconClass,
  infoTitle,
  infoBody,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  iconClass: string;
  infoTitle: string;
  infoBody: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-border">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconClass}`}>
            {icon}
          </span>
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
        </div>
        <AdminCardInfo title={infoTitle}>{infoBody}</AdminCardInfo>
      </div>
      <div className="mt-3 font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
        {value}
      </div>
      <p className="mt-1 truncate text-[11px] text-muted-foreground">{sublabel}</p>
    </div>
  );
}

export function AdminOverview({
  rangeLabel,
  traffic,
  rum,
  engagement,
  resourceStats,
  loading,
  latestCommitSlot,
  onNavigate,
}: {
  rangeLabel: string;
  traffic: AdminTrafficResult | null;
  rum: AdminRumResult | null;
  engagement: AdminSiteEngagementResult | null;
  resourceStats: AdminResourceStatsResult | null;
  loading: boolean;
  latestCommitSlot: ReactNode;
  onNavigate: (section: OverviewDestination) => void;
}) {
  const merged = useMemo(
    () =>
      mergeDeepAnalytics({
        traffic,
        rum,
        engagement,
        campaign: null,
        doxx: null,
      }),
    [traffic, rum, engagement]
  );

  const resData = resourceStats?.configured ? resourceStats : null;
  const totalResourceTimeMs = useMemo(
    () => (resData ? resData.time.reduce((sum, r) => sum + r.activeMs, 0) : 0),
    [resData]
  );
  const totalResourceViews = useMemo(
    () => (resData ? resData.views.reduce((sum, r) => sum + r.viewCount, 0) : 0),
    [resData]
  );

  const activityChartData = useMemo(() => {
    if (!resData) return [];
    return [
      { label: 'Views', count: resData.views.length },
      { label: 'Time tracked', count: resData.time.length },
      { label: 'Ratings', count: resData.ratings.length },
      { label: 'Comments', count: resData.comments.length },
      { label: 'Shares', count: resData.shares.length },
    ];
  }, [resData]);

  const topResourcesByTime = useMemo(() => {
    if (!resData) return [];
    return [...resData.time].sort((a, b) => b.activeMs - a.activeMs).slice(0, 5);
  }, [resData]);

  const maxResTime = useMemo(
    () => Math.max(1, ...topResourcesByTime.map((r) => r.activeMs)),
    [topResourcesByTime]
  );

  const deviceChartData = useMemo(
    () =>
      merged.devices
        .filter((d) => d.primaryCount > 0)
        .map((d) => ({
          name: d.value.charAt(0).toUpperCase() + d.value.slice(1),
          key: d.value,
          value: d.primaryCount,
          sharePct: d.sharePct,
        })),
    [merged.devices]
  );

  const { summary, sources } = merged;

  const quickLinks: Array<{
    key: OverviewDestination;
    title: string;
    desc: string;
    icon: ReactNode;
    accent: string;
  }> = [
    {
      key: 'analytics',
      title: 'Deep analytics',
      desc: 'Merged traffic, RUM, D1 engagement & search terms',
      icon: <Activity size={17} />,
      accent: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400',
    },
    {
      key: 'stats',
      title: 'Resource stats',
      desc: 'Views, reading time, ratings, comments & shares',
      icon: <Star size={17} />,
      accent: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
    },
    {
      key: 'manage',
      title: 'Manage resources',
      desc: 'Upload, rename, organize Drive files & sync datasets',
      icon: <FolderOpen size={17} />,
      accent: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
    },
    {
      key: 'contributions',
      title: 'Contributions',
      desc: 'Review community-submitted notes and papers',
      icon: <HeartHandshake size={17} />,
      accent: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
    },
    {
      key: 'messages',
      title: 'Contact messages',
      desc: 'Read and triage incoming feedback messages',
      icon: <Mail size={17} />,
      accent: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI row */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <OverviewKpi
          label="Page views"
          value={summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
          sublabel={
            sources.hasTraffic && sources.hasEngagement
              ? `Edge ${summary.cfPageLoads.toLocaleString()} · D1 ${summary.d1Views.toLocaleString()}`
              : rangeLabel
          }
          icon={<TrendingUp size={15} />}
          iconClass="bg-indigo-500/12 text-indigo-600 dark:text-indigo-400"
          infoTitle="Page views"
          infoBody={
            <>
              <AdminInfoNote lead="Total page loads in the selected window.">
                Prefers Cloudflare edge page loads when configured, with D1 engagement views and RUM visits as fallbacks.
              </AdminInfoNote>
              <AdminInfoNote lead="Why edge and D1 can differ:">
                Ad blockers and privacy browsers can block client beacons, so Cloudflare edge totals are usually higher than D1 tracker counts.
              </AdminInfoNote>
            </>
          }
        />
        <OverviewKpi
          label="Visits / sessions"
          value={summary.visits > 0 ? summary.visits.toLocaleString() : '—'}
          sublabel={
            summary.rumVisits > 0
              ? `RUM ${summary.rumVisits.toLocaleString()} · ${rangeLabel}`
              : rangeLabel
          }
          icon={<Users size={15} />}
          iconClass="bg-violet-500/12 text-violet-600 dark:text-violet-400"
          infoTitle="Visits & sessions"
          infoBody={
            <AdminInfoNote lead="Estimated unique browsing sessions.">
              Uses D1 tab-scoped session counts when available, falling back to Cloudflare edge visits or RUM visits. Zero cookies or personal identifiers are stored.
            </AdminInfoNote>
          }
        />
        <OverviewKpi
          label="Avg site time"
          value={summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—'}
          sublabel={
            summary.avgScrollPct !== null
              ? `${Math.round(summary.avgScrollPct)}% avg scroll · ${rangeLabel}`
              : 'Measured on page leave'
          }
          icon={<Clock size={15} />}
          iconClass="bg-amber-500/12 text-amber-600 dark:text-amber-400"
          infoTitle="Average active time per page"
          infoBody={
            <AdminInfoNote lead="Only counts visible, non-idle reading time.">
              Pauses when the tab is hidden or after 45 seconds of inactivity, then flushes once on leave via sendBeacon so D1 stays far inside the free tier.
            </AdminInfoNote>
          }
        />
        <OverviewKpi
          label="Resource study time"
          value={totalResourceTimeMs > 0 ? formatDurationMs(totalResourceTimeMs) : '—'}
          sublabel={
            resData
              ? `${resData.time.length.toLocaleString()} files · ${totalResourceViews.toLocaleString()} views`
              : loading
                ? 'Loading…'
                : 'No resource time yet'
          }
          icon={<Eye size={15} />}
          iconClass="bg-teal-500/12 text-teal-600 dark:text-teal-400"
          infoTitle="Resource study time"
          infoBody={
            <AdminInfoNote lead="Cumulative time students spent with PDFs/resources open.">
              Measured while the browser tab is visible inside the Resource Watch preview (even when scrolling inside Google Drive&apos;s iframe). Last 24h uses rolling hourly buckets; Today and longer ranges use IST day buckets.
            </AdminInfoNote>
          }
        />
        <OverviewKpi
          label="Bounce rate"
          value={summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—'}
          sublabel={
            summary.d1Sessions > 0
              ? `${summary.bounceSessions.toLocaleString()} single-page sessions`
              : 'Estimated single-page share'
          }
          icon={<Gauge size={15} />}
          iconClass="bg-rose-500/12 text-rose-600 dark:text-rose-400"
          infoTitle="Bounce rate"
          infoBody={
            <AdminInfoNote lead="Percentage of sessions that left after viewing only one page.">
              Tracked anonymously in sessionStorage: page 1 increments bounce_sessions and navigating to page 2 decrements it atomically in D1.
            </AdminInfoNote>
          }
        />
      </div>

      {/* Main charts row */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-base">Traffic &amp; engagement — {rangeLabel}</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Edge page loads, sessions, and average active reading time
              </p>
            </div>
            <AdminCardInfo title="Traffic & engagement trend">
              <AdminInfoNote lead="Unified time series from Cloudflare and D1.">
                Plots request volume (left axis) alongside average active reading time in seconds (right axis). Open Deep analytics for the CF vs D1 coverage comparison.
              </AdminInfoNote>
            </AdminCardInfo>
          </CardHeader>
          <CardContent>
            {loading && merged.trendSeries.length === 0 ? (
              <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 size={15} className="animate-spin" /> Loading trend…
              </div>
            ) : merged.trendSeries.length === 0 ? (
              <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">
                No trend data recorded for {rangeLabel}.
              </p>
            ) : (
              <div className="h-64 sm:h-72">
                <ResponsiveContainer width="100%" height="100%">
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
                    {sources.hasTraffic ? (
                      <Area
                        yAxisId="left"
                        type="monotone"
                        dataKey="cfPageLoads"
                        name="Edge page loads"
                        stroke="#6366f1"
                        fill="#6366f1"
                        fillOpacity={0.14}
                        strokeWidth={2}
                        connectNulls
                      />
                    ) : (
                      <Area
                        yAxisId="left"
                        type="monotone"
                        dataKey="d1PageViews"
                        name="D1 page views"
                        stroke="#6366f1"
                        fill="#6366f1"
                        fillOpacity={0.14}
                        strokeWidth={2}
                        connectNulls
                      />
                    )}
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey={sources.hasEngagement ? 'd1Sessions' : 'cfVisits'}
                      name={sources.hasEngagement ? 'Sessions' : 'Visits'}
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
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle className="text-base">Resource activity</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Active items in {rangeLabel}</p>
            </div>
            <AdminCardInfo title="Resource activity snapshot">
              <AdminInfoNote lead="Count of distinct files (and comments) with activity.">
                Uses rolling hourly buckets for Last 24 hours and IST calendar days for Today and multi-day windows. Click Resource stats to inspect full sortable tables.
              </AdminInfoNote>
            </AdminCardInfo>
          </CardHeader>
          <CardContent>
            {!resData ? (
              <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">
                {loading ? 'Loading resource stats…' : 'No resource activity loaded yet.'}
              </p>
            ) : (
              <div className="h-64 sm:h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={activityChartData}
                    layout="vertical"
                    margin={{ left: 4, right: 16, top: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border/40" />
                    <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                    <YAxis type="category" dataKey="label" width={88} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(val: number) => [val.toLocaleString(), 'Items']} />
                    <Bar dataKey="count" radius={[0, 5, 5, 0]}>
                      {activityChartData.map((entry, idx) => (
                        <Cell
                          key={entry.label}
                          fill={ACTIVITY_COLORS[idx % ACTIVITY_COLORS.length]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Middle row: Top resources by time + Device split + Dataset status */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Clock size={14} className="text-teal-500" />
              Most-studied resources
            </CardTitle>
            <AdminCardInfo title="Most-studied resources">
              <AdminInfoNote lead="Top 5 files ranked by total visible reading time.">
                Powered by the resource_daily_time and resource_hourly_time D1 rollup tables. Apply the latest schema.sql if empty.
              </AdminInfoNote>
            </AdminCardInfo>
          </CardHeader>
          <CardContent>
            {topResourcesByTime.length === 0 ? (
              <p className="py-6 text-xs text-muted-foreground">
                No reading time recorded for {rangeLabel} yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {topResourcesByTime.map((item) => {
                  const pct = Math.max(4, Math.round((item.activeMs / maxResTime) * 100));
                  return (
                    <li key={item.fileId} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-foreground" title={item.fileName}>
                          {item.fileName}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-teal-600 dark:text-teal-400">
                          {formatDurationMs(item.activeMs)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-teal-500 dark:bg-teal-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[10px] text-muted-foreground">
                        <span className="truncate">{item.classLabel}</span>
                        <span className="shrink-0 tabular-nums">
                          {item.sessions} {item.sessions === 1 ? 'session' : 'sessions'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <button
              type="button"
              onClick={() => onNavigate('stats')}
              className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              View full resource stats <ArrowRight size={13} />
            </button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Smartphone size={14} className="text-indigo-500" />
              Device split
            </CardTitle>
            <AdminCardInfo title="Device split">
              <AdminInfoNote lead="Share of traffic by device category.">
                Joins Cloudflare RUM device types with D1 tracker User-Agent classification across Mobile, Desktop, and Tablet.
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
                            fill={
                              DEVICE_COLORS[entry.key] ??
                              ACTIVITY_COLORS[idx % ACTIVITY_COLORS.length]
                            }
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val: number, name: string) => [val.toLocaleString(), name]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ul className="min-w-0 flex-1 space-y-2.5 text-xs">
                  {deviceChartData.map((d, idx) => (
                    <li key={d.key} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 truncate text-foreground">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor:
                              DEVICE_COLORS[d.key] ??
                              ACTIVITY_COLORS[idx % ACTIVITY_COLORS.length],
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

        <div className="flex flex-col justify-between gap-4">{latestCommitSlot}</div>
      </div>

      {/* Quick navigation grid */}
      <div>
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Jump to workspace
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {quickLinks.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.key)}
              className="group flex flex-col items-start rounded-xl border border-border/70 bg-card p-4 text-left transition-colors hover:border-border hover:bg-muted/30"
            >
              <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${item.accent}`}>
                {item.icon}
              </span>
              <span className="mt-3 flex w-full items-center justify-between text-sm font-semibold text-foreground">
                {item.title}
                <ArrowRight
                  size={14}
                  className="text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                />
              </span>
              <span className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Clock,
  Eye,
  Flag,
  FolderSync,
  Gauge,
  Globe2,
  Loader2,
  Mail,
  Smartphone,
  Star,
  TrendingDown,
  TrendingUp,
  UploadCloud,
  Users,
} from 'lucide-react';
import { memo, type ReactNode, useMemo } from 'react';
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
import type {
  AdminResourceStatsResult,
  AdminRumResult,
  AdminTrafficResult,
} from '@/lib/admin-server';
import { mergeDeepAnalytics } from '@/lib/analytics-merge';
import { formatDurationMs } from '@/lib/engagement-metrics';
import type { AdminSiteEngagementResult } from '@/lib/engagement-server';
import type { SchemaStatus } from '@/lib/schema-version';
import {
  RESOURCE_ISSUE_TYPE_LABELS,
  type ResourceIssueRow,
} from '@/lib/resource-issues-server';
import { formatBucketTooltip, formatDayLabel, formatHourLabel, formatMomentLabel } from '@/lib/time-labels';
import {
  ADMIN_TONE_STYLES,
  AdminChartTooltip,
  AdminPanel,
  type AdminTone,
  type AnomalyAlert,
  AnomalyAlertsStrip,
  PeriodDeltaBadge,
} from './admin-ui';
import { AdminCardInfo, AdminInfoNote } from './info-popover';

type OverviewDestination = 'analytics' | 'stats' | 'manage' | 'contributions' | 'messages' | 'issues';

const DEVICE_COLORS: Record<string, string> = {
  mobile: '#3b66f5',
  desktop: '#228b5d',
  tablet: '#c98a1c',
};

const PULSE_COLORS = ['#3b66f5', '#1e8a8a', '#c98a1c', '#7c4dcc', '#c94a58'];

const OverviewKpiCard = memo(function OverviewKpiCard({
  label,
  value,
  sublabel,
  icon,
  tone,
  delta,
  deltaUnit = '%',
  deltaInvert = false,
  infoTitle,
  infoBody,
  onClick,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  tone: AdminTone;
  delta?: number | null;
  deltaUnit?: '%' | 'pt';
  deltaInvert?: boolean;
  infoTitle: string;
  infoBody: ReactNode;
  onClick?: () => void;
}) {
  const styles = ADMIN_TONE_STYLES[tone];
  const inner = (
    <>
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
        <PeriodDeltaBadge value={delta} unit={deltaUnit} invertColors={deltaInvert} />
      </div>
      <p className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{sublabel}</span>
        {onClick && (
          <ArrowUpRight
            size={14}
            className={`shrink-0 opacity-0 transition-opacity group-hover:opacity-100 ${styles.iconText}`}
          />
        )}
      </p>
    </>
  );

  if (onClick) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick();
          }
        }}
        className={`group cursor-pointer rounded-2xl border p-5 transition-colors hover:bg-muted/35 ${styles.border} ${styles.hoverBorder} ${styles.surface}`}
      >
        {inner}
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border p-5 ${styles.border} ${styles.surface}`}
    >
      {inner}
    </div>
  );
});

export const AdminOverview = memo(function AdminOverview({
  rangeLabel,
  traffic,
  rum,
  engagement,
  resourceStats,
  loading,
  latestCommitSlot,
  schemaStatus,
  openIssuesCount = 0,
  recentReports = [],
  pendingContributionsCount = 0,
  unreadMessagesCount = 0,
  lastCrawlSummary = null,
  onNavigate,
}: {
  rangeLabel: string;
  traffic: AdminTrafficResult | null;
  rum: AdminRumResult | null;
  engagement: AdminSiteEngagementResult | null;
  resourceStats: AdminResourceStatsResult | null;
  loading: boolean;
  latestCommitSlot: ReactNode;
  schemaStatus?: SchemaStatus | null;
  openIssuesCount?: number;
  recentReports?: ResourceIssueRow[];
  pendingContributionsCount?: number;
  unreadMessagesCount?: number;
  lastCrawlSummary?: {
    delta: number | null;
    grandTotal: number | null;
    runNumber?: number | null;
    createdAt?: string | null;
  } | null;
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
    [traffic, rum, engagement],
  );

  const resData = resourceStats?.configured ? resourceStats : null;
  const totalResourceTimeMs = useMemo(
    () => (resData ? resData.time.reduce((sum, r) => sum + r.activeMs, 0) : 0),
    [resData],
  );
  const totalResourceViews = useMemo(
    () => (resData ? resData.views.reduce((sum, r) => sum + r.viewCount, 0) : 0),
    [resData],
  );

  // Unified chart series — uses clean reader-friendly keys without exposing data source internals.
  const flowSeries = useMemo(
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
    () => flowSeries.some((pt) => pt.readingSec > 0),
    [flowSeries],
  );

  const resourcePulseData = useMemo(() => {
    if (!resData) return [];
    return [
      { label: 'Viewed', count: resData.views.length, color: PULSE_COLORS[0] },
      { label: 'Studied', count: resData.time.length, color: PULSE_COLORS[1] },
      { label: 'Rated', count: resData.ratings.length, color: PULSE_COLORS[2] },
      { label: 'Commented', count: resData.comments.length, color: PULSE_COLORS[3] },
      { label: 'Shared', count: resData.shares.length, color: PULSE_COLORS[4] },
    ];
  }, [resData]);

  const topResourcesByTime = useMemo(() => {
    if (!resData) return [];
    return [...resData.time].sort((a, b) => b.activeMs - a.activeMs).slice(0, 5);
  }, [resData]);

  const maxResTime = useMemo(
    () => Math.max(1, ...topResourcesByTime.map((r) => r.activeMs)),
    [topResourcesByTime],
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
    [merged.devices],
  );

  const topCountries = useMemo(() => merged.countries.slice(0, 5), [merged.countries]);
  const maxCountry = Math.max(1, ...topCountries.map((c) => c.primaryCount));

  const { summary, deltas } = merged;

  const anomalyAlerts = useMemo<AnomalyAlert[]>(() => {
    const list: AnomalyAlert[] = [];
    if (schemaStatus && !schemaStatus.upToDate) {
      const missingText =
        schemaStatus.missingTables.length > 0
          ? ` Missing tables: ${schemaStatus.missingTables.join(', ')}.`
          : '';
      list.push({
        id: 'schema-drift',
        severity: 'critical',
        title: `D1 schema out of date (v${schemaStatus.currentVersion ?? 1} vs expected v${schemaStatus.expectedVersion})`,
        detail: `Apply the latest schema.sql to enable hourly engagement rollups and issue reports.${missingText}`,
      });
    }
    if (openIssuesCount > 0) {
      list.push({
        id: 'open-issues',
        severity: 'warn',
        title: `${openIssuesCount} open file ${openIssuesCount === 1 ? 'report' : 'reports'}`,
        detail: 'Students flagged broken links, typos, or wrong papers waiting for review.',
        actionLabel: 'Open Reports',
        onAction: () => onNavigate('issues'),
      });
    }
    if (summary.bounceRatePct !== null && summary.d1Sessions >= 5 && summary.bounceRatePct >= 60) {
      list.push({
        id: 'high-bounce',
        severity: summary.bounceRatePct >= 75 ? 'critical' : 'warn',
        title: `Elevated bounce rate (${summary.bounceRatePct.toFixed(1)}%)`,
        detail: `Based on ${summary.d1Sessions.toLocaleString()} tracked sessions. A high share of single-page visits may indicate confusing landing paths or slow previews.`,
        actionLabel: 'Inspect pages',
        onAction: () => onNavigate('analytics'),
      });
    } else if (deltas.bounceRatePts !== null && summary.d1Sessions >= 5 && deltas.bounceRatePts >= 10) {
      list.push({
        id: 'bounce-spike',
        severity: 'warn',
        title: `Bounce rate jumped +${deltas.bounceRatePts.toFixed(1)}pt vs prior window`,
        detail: 'Check top entry pages to see which route saw more immediate exits.',
        actionLabel: 'Open analytics',
        onAction: () => onNavigate('analytics'),
      });
    }
    if (deltas.viewsPct !== null && deltas.viewsPct <= -25) {
      list.push({
        id: 'traffic-drop',
        severity: deltas.viewsPct <= -45 ? 'critical' : 'warn',
        title: `Traffic dipped ${deltas.viewsPct.toFixed(0)}% vs previous period`,
        detail: 'Compare D1, RUM, and Edge side by side to confirm whether it is seasonal or tracking-related.',
        actionLabel: 'Compare sources',
        onAction: () => onNavigate('analytics'),
      });
    }
    if (summary.todayWritesEstimate >= 60_000) {
      list.push({
        id: 'd1-writes',
        severity: summary.todayWritesEstimate >= 80_000 ? 'critical' : 'warn',
        title: `D1 write usage high (~${summary.todayWritesEstimate.toLocaleString()} / 100,000 today)`,
        detail: 'Checkpoint backoff protects your free tier, but keep an eye on peak traffic days.',
      });
    }
    return list;
  }, [schemaStatus, openIssuesCount, summary.bounceRatePct, summary.d1Sessions, summary.todayWritesEstimate, deltas.bounceRatePts, deltas.viewsPct, onNavigate]);

  return (
    <div className="space-y-6">
      {/* Clean hero snapshot card — flat Lambda Prep surface with crisp trend curve */}
      <section className="rounded-2xl border border-border bg-card p-6 sm:p-7">
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              <span>Performance snapshot</span>
              <span aria-hidden="true">·</span>
              <span className="text-muted-foreground">{rangeLabel}</span>
            </div>
            <div>
              <h2 className="text-balance font-mono text-4xl font-bold tracking-tight tabular-nums text-foreground sm:text-5xl">
                {summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
                <span className="ml-3 font-sans text-lg font-medium text-muted-foreground sm:text-xl">
                  total views
                </span>
              </h2>
              <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                {summary.visits > 0 ? (
                  <>
                    <strong className="font-semibold text-foreground tabular-nums">
                      {summary.visits.toLocaleString()}
                    </strong>{' '}
                    sessions recorded with{' '}
                    <strong className="font-semibold text-foreground tabular-nums">
                      {summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—'}
                    </strong>{' '}
                    average active reading time
                    {totalResourceTimeMs > 0 && (
                      <>
                        {' '}
                        and{' '}
                        <strong className="font-semibold text-[var(--teal-ink)] tabular-nums">
                          {formatDurationMs(totalResourceTimeMs)}
                        </strong>{' '}
                        total PDF study time
                      </>
                    )}
                    .
                  </>
                ) : loading ? (
                  'Loading your latest traffic and engagement highlights…'
                ) : (
                  'Your workspace overview brings traffic, reading depth, and resource activity together in one place.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Explore analytics <ArrowRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('stats')}
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-secondary/50 px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-secondary"
              >
                <BookOpen size={15} className="text-[var(--teal-ink)]" />
                Resource stats
              </button>
            </div>
          </div>

          <div className="h-44 w-full sm:h-52 lg:col-span-6">
            {flowSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <AreaChart data={flowSeries} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="overviewHeroViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b66f5" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#3b66f5" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="overviewHeroSessions" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#228b5d" stopOpacity={0.16} />
                      <stop offset="100%" stopColor="#228b5d" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="key" hide />
                  <Tooltip
                    content={
                      <AdminChartTooltip
                        labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')}
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="views"
                    name="Views"
                    stroke="#3b66f5"
                    strokeWidth={2.5}
                    fill="url(#overviewHeroViews)"
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="sessions"
                    name="Sessions"
                    stroke="#228b5d"
                    strokeWidth={2}
                    fill="url(#overviewHeroSessions)"
                    connectNulls
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 text-sm text-muted-foreground">
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 size={16} className="animate-spin text-primary" /> Loading trend curve…
                  </span>
                ) : (
                  'Traffic curve will appear as visits arrive.'
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Live anomalies & alert highlights */}
      <AnomalyAlertsStrip alerts={anomalyAlerts} />

      {/* Vibrant 5-KPI Strip — clean, jargon-free executive metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <OverviewKpiCard
          label="Total views"
          value={summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
          sublabel={
            summary.totalActions > 0
              ? `${summary.totalActions.toLocaleString()} student actions`
              : rangeLabel
          }
          icon={<TrendingUp size={20} />}
          tone="indigo"
          delta={deltas.viewsPct}
          onClick={() => onNavigate('analytics')}
          infoTitle="Total views"
          infoBody={
            <AdminInfoNote lead="Combined page views in the selected timeframe.">
              Reflects how often students opened pages across the site. Click this card to explore page-by-page trends.
            </AdminInfoNote>
          }
        />
        <OverviewKpiCard
          label="Sessions"
          value={summary.visits > 0 ? summary.visits.toLocaleString() : '—'}
          sublabel={
            summary.visitsSource === 'cloudflare' && summary.cfPageLoads > 0 && summary.cfVisits > 0
              ? `${(summary.cfPageLoads / summary.cfVisits).toFixed(1)} pages / session`
              : summary.visitsSource === 'd1' && summary.d1Views > 0 && summary.d1Sessions > 0
                ? `${(summary.d1Views / summary.d1Sessions).toFixed(1)} pages / session`
                : rangeLabel
          }
          icon={<Users size={20} />}
          tone="violet"
          delta={deltas.sessionsPct}
          onClick={() => onNavigate('analytics')}
          infoTitle="Sessions"
          infoBody={
            <AdminInfoNote lead="Estimated unique browsing sessions.">
              Groups consecutive page loads within a single visit without storing cookies or personal details.
            </AdminInfoNote>
          }
        />
        <OverviewKpiCard
          label="Avg reading time"
          value={summary.avgActiveMs > 0 ? formatDurationMs(summary.avgActiveMs) : '—'}
          sublabel={
            summary.avgScrollPct !== null
              ? `${Math.round(summary.avgScrollPct)}% average scroll depth`
              : 'Active visible time'
          }
          icon={<Clock size={20} />}
          tone="amber"
          delta={deltas.avgActivePct}
          infoTitle="Average reading time"
          infoBody={
            <AdminInfoNote lead="Only counts active, visible time spent reading.">
              Automatically pauses when the tab is hidden or inactive, giving a clean measure of genuine engagement.
            </AdminInfoNote>
          }
        />
        <OverviewKpiCard
          label="Study time"
          value={totalResourceTimeMs > 0 ? formatDurationMs(totalResourceTimeMs) : '—'}
          sublabel={
            resData
              ? `${resData.time.length.toLocaleString()} files · ${totalResourceViews.toLocaleString()} opens`
              : loading
                ? 'Loading…'
                : 'No study time yet'
          }
          icon={<Eye size={20} />}
          tone="teal"
          onClick={() => onNavigate('stats')}
          infoTitle="Resource study time"
          infoBody={
            <AdminInfoNote lead="Total time students spent studying inside resource previews.">
              Tracks visible PDF reading time across all classes and subjects. Click to view top studied files.
            </AdminInfoNote>
          }
        />
        <OverviewKpiCard
          label="Bounce rate"
          value={summary.bounceRatePct !== null ? `${summary.bounceRatePct.toFixed(1)}%` : '—'}
          sublabel={
            summary.bounceRatePct !== null
              ? `${(100 - summary.bounceRatePct).toFixed(0)}% continued exploring`
              : 'Single-page visits'
          }
          icon={<Gauge size={20} />}
          tone="rose"
          delta={deltas.bounceRatePts}
          deltaUnit="pt"
          deltaInvert
          infoTitle="Bounce rate"
          infoBody={
            <AdminInfoNote lead="Percentage of sessions that left after viewing one page.">
              Lower is generally better—it means students clicked through to more subjects, notes, or resources.
            </AdminInfoNote>
          }
        />
      </div>

      {/* Main curvy charts row */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <AdminPanel tone="indigo" className="xl:col-span-2">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-foreground">
                Traffic &amp; reading rhythm
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Smooth view volume paired with sessions and average reading pace — {rangeLabel}
              </p>
              {merged.bucket === 'hour' && !merged.hasHourlyEngagement && (
                <p className="mt-1 text-xs text-[var(--amber-ink)]">
                  Hourly D1 sessions &amp; read-time curves populate once schema.sql v2 (site_hourly_stats) is applied.
                </p>
              )}
            </div>
            <AdminCardInfo title="Traffic & reading rhythm">
              <AdminInfoNote lead="Unified view of visitor momentum and depth.">
                Compare page views and sessions (left axis) against average active reading duration in seconds (right axis).
              </AdminInfoNote>
            </AdminCardInfo>
          </div>

          {loading && flowSeries.length === 0 ? (
            <div className="flex h-80 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={17} className="animate-spin" /> Loading trend…
            </div>
          ) : flowSeries.length === 0 ? (
            <p className="flex h-80 items-center justify-center text-sm text-muted-foreground">
              No trend data recorded for {rangeLabel}.
            </p>
          ) : (
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <ComposedChart data={flowSeries} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="overviewTrendViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b66f5" stopOpacity={0.2} />
                      <stop offset="100%" stopColor="#3b66f5" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/60" />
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
                          name.includes('Reading') ? `${val}s` : val.toLocaleString()
                        }
                      />
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: 13, paddingTop: 10 }} iconType="circle" />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="views"
                    name="Views"
                    stroke="#3b66f5"
                    fill="url(#overviewTrendViews)"
                    strokeWidth={2.5}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="sessions"
                    name="Sessions"
                    stroke="#228b5d"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  {hasReadingTrend && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="readingSec"
                      name="Reading time (s)"
                      stroke="#c98a1c"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </AdminPanel>

        <AdminPanel tone="teal">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-foreground">Resource pulse</h3>
              <p className="mt-1 text-sm text-muted-foreground">Active items across {rangeLabel}</p>
            </div>
            <AdminCardInfo title="Resource pulse">
              <AdminInfoNote lead="Distinct resources showing student interaction.">
                Highlights how many files were viewed, actively studied, rated, commented on, or shared.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          {!resData ? (
            <p className="flex h-80 items-center justify-center text-sm text-muted-foreground">
              {loading ? 'Loading resource pulse…' : 'No resource activity yet.'}
            </p>
          ) : (
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <BarChart
                  data={resourcePulseData}
                  layout="vertical"
                  margin={{ left: 4, right: 20, top: 8, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/50" />
                  <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="label" width={92} tick={{ fontSize: 13 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={
                      <AdminChartTooltip valueFormatter={(val) => `${val.toLocaleString()} items`} />
                    }
                  />
                  <Bar dataKey="count" name="Active items" radius={[0, 8, 8, 0]} barSize={22} isAnimationActive={false}>
                    {resourcePulseData.map((entry) => (
                      <Cell key={entry.label} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </AdminPanel>
      </div>

      {/* Middle row: Most-studied resources + Audience snapshot + Latest commit */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <AdminPanel tone="teal">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2.5 text-base font-semibold text-foreground">
              <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
                <Clock size={17} />
              </span>
              Most-studied files
            </h3>
            <AdminCardInfo title="Most-studied files">
              <AdminInfoNote lead="Top 5 resources ranked by total study time.">
                Click &ldquo;View all stats&rdquo; to open the full sortable breakdown of every active resource.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          {topResourcesByTime.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No reading time recorded for {rangeLabel} yet.
            </p>
          ) : (
            <ul className="space-y-4">
              {topResourcesByTime.map((item) => {
                const pct = Math.max(6, Math.round((item.activeMs / maxResTime) * 100));
                return (
                  <li key={item.fileId} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate font-medium text-foreground" title={item.fileName}>
                        {item.fileName}
                      </span>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-[var(--teal-ink)]">
                        {formatDurationMs(item.activeMs)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={`h-full rounded-full ${ADMIN_TONE_STYLES.teal.barBg}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground">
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
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
          >
            View all stats <ArrowRight size={15} />
          </button>
        </AdminPanel>

        <AdminPanel tone="violet">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2.5 text-base font-semibold text-foreground">
              <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
                <Smartphone size={17} />
              </span>
              Audience snapshot
            </h3>
            <AdminCardInfo title="Audience snapshot">
              <AdminInfoNote lead="Quick view of devices and top regions.">
                Combines device categories and leading countries across your active visitors.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          {deviceChartData.length === 0 && topCountries.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No audience data yet.</p>
          ) : (
            <div className="space-y-5">
              {deviceChartData.length > 0 && (
                <div className="flex items-center gap-4">
                  <div className="h-36 w-36 shrink-0">
                    <ResponsiveContainer width="100%" height="100%" debounce={120}>
                      <PieChart>
                        <Pie
                          data={deviceChartData}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={38}
                          outerRadius={60}
                          paddingAngle={3}
                          cornerRadius={6}
                          isAnimationActive={false}
                        >
                          {deviceChartData.map((entry, idx) => (
                            <Cell
                              key={entry.key}
                              fill={DEVICE_COLORS[entry.key] ?? PULSE_COLORS[idx % PULSE_COLORS.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip content={<AdminChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="min-w-0 flex-1 space-y-2.5 text-sm">
                    {deviceChartData.map((d, idx) => (
                      <li key={d.key} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 truncate font-medium text-foreground">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor:
                                DEVICE_COLORS[d.key] ?? PULSE_COLORS[idx % PULSE_COLORS.length],
                            }}
                            aria-hidden="true"
                          />
                          {d.name}
                        </span>
                        <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                          {d.sharePct.toFixed(0)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {topCountries.length > 0 && (
                <div className="border-t border-border pt-4">
                  <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <Globe2 size={13} /> Top regions
                  </p>
                  <ul className="space-y-2">
                    {topCountries.map((c) => (
                      <li key={c.value} className="flex items-center gap-3 text-xs">
                        <span className="w-10 shrink-0 font-mono font-semibold text-foreground">
                          {c.value}
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${Math.max(5, Math.round((c.primaryCount / maxCountry) * 100))}%` }}
                          />
                        </div>
                        <span className="w-12 shrink-0 text-right font-mono tabular-nums text-muted-foreground">
                          {c.primaryCount.toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </AdminPanel>

        <div className="flex flex-col">{latestCommitSlot}</div>
      </div>

      {/* Reports summary card — latest student-flagged file reports */}
      <AdminPanel tone="amber">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2.5 text-base font-semibold text-foreground">
            <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.amber.iconBg}`}>
              <Flag size={17} />
            </span>
            Reports
            {openIssuesCount > 0 && (
              <span className="rounded-full border border-[var(--amber-ink)]/30 bg-[var(--amber-soft)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--amber-ink)]">
                {openIssuesCount} open
              </span>
            )}
          </h3>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('issues')}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
            >
              Open Reports <ArrowRight size={15} />
            </button>
            <AdminCardInfo title="Reports">
              <AdminInfoNote lead="Central inbox for student-flagged files.">
                Shows recent reports for broken links, wrong papers, typos, or missing pages submitted from any resource preview.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>

        {recentReports.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-muted/25 px-4 py-6 text-center text-sm text-muted-foreground">
            No file reports yet. When students flag a broken link, typo, or wrong paper, it appears here automatically.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-background">
            {recentReports.slice(0, 5).map((report) => {
              const statusTone =
                report.status === 'open'
                  ? 'border-[var(--amber-ink)]/30 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                  : report.status === 'reviewing'
                    ? 'border-primary/30 bg-[var(--blue-soft)] text-primary'
                    : report.status === 'resolved'
                      ? 'border-[var(--green-ink)]/30 bg-[var(--green-soft)] text-[var(--green-ink)]'
                      : 'border-border bg-muted text-muted-foreground';
              return (
                <li key={report.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate('issues')}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {report.fileName}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {RESOURCE_ISSUE_TYPE_LABELS[report.issueType]}
                        {report.classLabel ? ` · ${report.classLabel}` : ''}
                        {' · '}
                        {formatMomentLabel(report.createdAt)}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${statusTone}`}>
                      {report.status}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </AdminPanel>

      {/* Bottom 4-card Operational Pulse strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('manage')}
          className="group rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
                <FolderSync size={19} />
              </span>
              <span className="text-sm font-medium text-muted-foreground">Last resource crawl</span>
            </div>
            <ArrowUpRight size={15} className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-4 flex flex-wrap items-baseline gap-2.5">
            {lastCrawlSummary?.delta !== null && lastCrawlSummary?.delta !== undefined ? (
              <span
                className={`inline-flex items-center gap-1 font-mono text-2xl font-bold tracking-tight tabular-nums ${
                  lastCrawlSummary.delta > 0
                    ? 'text-[var(--green-ink)]'
                    : lastCrawlSummary.delta < 0
                      ? 'text-destructive'
                      : 'text-foreground'
                }`}
              >
                {lastCrawlSummary.delta > 0 ? (
                  <TrendingUp size={18} aria-hidden="true" />
                ) : lastCrawlSummary.delta < 0 ? (
                  <TrendingDown size={18} aria-hidden="true" />
                ) : null}
                {lastCrawlSummary.delta > 0 ? `+${lastCrawlSummary.delta.toLocaleString()}` : lastCrawlSummary.delta.toLocaleString()}
              </span>
            ) : (
              <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {lastCrawlSummary?.grandTotal !== null && lastCrawlSummary?.grandTotal !== undefined
                  ? lastCrawlSummary.grandTotal.toLocaleString()
                  : '—'}
              </span>
            )}
            <span className="text-xs font-medium text-muted-foreground">
              {lastCrawlSummary?.delta !== null && lastCrawlSummary?.delta !== undefined ? 'files delta' : 'total files'}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {lastCrawlSummary?.grandTotal !== null && lastCrawlSummary?.grandTotal !== undefined
              ? `${lastCrawlSummary.grandTotal.toLocaleString()} indexed${lastCrawlSummary.runNumber ? ` · Run #${lastCrawlSummary.runNumber}` : ''}${lastCrawlSummary.createdAt ? ` · ${formatMomentLabel(lastCrawlSummary.createdAt)}` : ''}`
              : 'Open Manage resources to inspect crawl history'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('contributions')}
          className="group rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:border-[var(--amber-ink)]/40 hover:bg-muted/30"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.amber.iconBg}`}>
                <UploadCloud size={19} />
              </span>
              <span className="text-sm font-medium text-muted-foreground">Pending contributions</span>
            </div>
            <ArrowUpRight size={15} className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${
                pendingContributionsCount > 0 ? 'text-[var(--amber-ink)]' : 'text-foreground'
              }`}
            >
              {pendingContributionsCount.toLocaleString()}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {pendingContributionsCount === 1 ? 'submission awaiting review' : 'submissions awaiting review'}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {pendingContributionsCount > 0 ? 'Click to review student uploads' : 'All contributions reviewed'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('messages')}
          className="group rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.indigo.iconBg}`}>
                <Mail size={19} />
              </span>
              <span className="text-sm font-medium text-muted-foreground">Unread messages</span>
            </div>
            <ArrowUpRight size={15} className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${
                unreadMessagesCount > 0 ? 'text-primary' : 'text-foreground'
              }`}
            >
              {unreadMessagesCount.toLocaleString()}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {unreadMessagesCount === 1 ? 'message unread' : 'messages unread'}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {unreadMessagesCount > 0 ? 'Click to open inbox' : 'Inbox caught up'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('issues')}
          className="group rounded-2xl border border-border bg-card p-5 text-left transition-colors hover:border-destructive/40 hover:bg-muted/30"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.rose.iconBg}`}>
                <Flag size={19} />
              </span>
              <span className="text-sm font-medium text-muted-foreground">Open reports</span>
            </div>
            <ArrowUpRight size={15} className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span
              className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${
                openIssuesCount > 0 ? 'text-[var(--rose-ink)]' : 'text-foreground'
              }`}
            >
              {openIssuesCount.toLocaleString()}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {openIssuesCount === 1 ? 'flagged file open' : 'flagged files open'}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {openIssuesCount > 0 ? 'Click to inspect file reports' : 'No open file issues'}
          </p>
        </button>
      </div>
    </div>
  );
});

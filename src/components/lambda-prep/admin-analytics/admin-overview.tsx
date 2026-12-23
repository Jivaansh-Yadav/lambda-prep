import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Clock,
  Eye,
  FolderOpen,
  Gauge,
  Globe2,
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
import { formatBucketTooltip, formatDayLabel, formatHourLabel } from '@/lib/time-labels';
import { ADMIN_TONE_STYLES, AdminChartTooltip, AdminPanel, type AdminTone } from './admin-ui';
import { AdminCardInfo, AdminInfoNote } from './info-popover';

type OverviewDestination = 'analytics' | 'stats' | 'manage' | 'contributions' | 'messages';

const DEVICE_COLORS: Record<string, string> = {
  mobile: '#6366f1',
  desktop: '#10b981',
  tablet: '#f59e0b',
};

const PULSE_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#0ea5e9', '#a855f7'];

function OverviewKpiCard({
  label,
  value,
  sublabel,
  icon,
  tone,
  infoTitle,
  infoBody,
  onClick,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  tone: AdminTone;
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
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${styles.iconBg}`}
          >
            {icon}
          </span>
          <span className="text-sm font-medium text-muted-foreground">{label}</span>
        </div>
        <AdminCardInfo title={infoTitle}>{infoBody}</AdminCardInfo>
      </div>
      <div className="mt-5 font-mono text-3xl font-bold tracking-tight tabular-nums text-foreground">
        {value}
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
        className={`group cursor-pointer rounded-3xl border p-5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${styles.border} ${styles.hoverBorder} ${styles.surface}`}
      >
        {inner}
      </div>
    );
  }

  return (
    <div
      className={`rounded-3xl border p-5 shadow-sm transition-colors ${styles.border} ${styles.surface}`}
    >
      {inner}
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

  const { summary } = merged;

  const quickLinks: Array<{
    key: OverviewDestination;
    title: string;
    desc: string;
    stat: string;
    icon: ReactNode;
    tone: AdminTone;
    shortcut: string;
  }> = [
    {
      key: 'analytics',
      title: 'Deep analytics',
      desc: 'Traffic flow, audience mix, top pages & searches',
      stat: summary.pageViews > 0 ? `${summary.pageViews.toLocaleString()} views` : 'Open reports',
      icon: <Activity size={20} />,
      tone: 'violet',
      shortcut: '2',
    },
    {
      key: 'stats',
      title: 'Resource stats',
      desc: 'Study time, views, ratings, comments & shares',
      stat: totalResourceViews > 0 ? `${totalResourceViews.toLocaleString()} opens` : 'Open stats',
      icon: <Star size={20} />,
      tone: 'amber',
      shortcut: '3',
    },
    {
      key: 'manage',
      title: 'Manage resources',
      desc: 'Drive files, uploads & dataset sync workflow',
      stat: 'Library & sync',
      icon: <FolderOpen size={20} />,
      tone: 'emerald',
      shortcut: '4',
    },
    {
      key: 'contributions',
      title: 'Contributions',
      desc: 'Review and approve student submissions',
      stat: 'Review queue',
      icon: <HeartHandshake size={20} />,
      tone: 'rose',
      shortcut: '5',
    },
    {
      key: 'messages',
      title: 'Contact messages',
      desc: 'Read and respond to incoming feedback',
      stat: 'Inbox',
      icon: <Mail size={20} />,
      tone: 'sky',
      shortcut: '6',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Vibrant curvy hero pulse band — focal anchor with live trend spark curve */}
      <section className="relative overflow-hidden rounded-3xl border border-indigo-500/25 bg-gradient-to-br from-indigo-500/[0.11] via-violet-500/[0.06] to-teal-500/[0.09] p-6 shadow-sm sm:p-7 dark:border-indigo-400/25 dark:from-indigo-500/[0.16] dark:via-violet-500/[0.09] dark:to-teal-500/[0.12]">
        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              <span>Performance snapshot</span>
              <span aria-hidden="true">·</span>
              <span>{rangeLabel}</span>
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
                        <strong className="font-semibold text-teal-700 tabular-nums dark:text-teal-300">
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
                className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-indigo-500 hover:shadow-md dark:bg-indigo-500 dark:hover:bg-indigo-400"
              >
                Explore analytics <ArrowRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('stats')}
                className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-background/80 px-5 py-2.5 text-sm font-semibold text-foreground backdrop-blur-sm transition-colors hover:border-teal-500/40 hover:bg-teal-500/10"
              >
                <BookOpen size={15} className="text-teal-600 dark:text-teal-400" />
                Resource stats
              </button>
            </div>
          </div>

          <div className="h-44 w-full sm:h-52 lg:col-span-6">
            {flowSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={flowSeries} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="overviewHeroViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={0.38} />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="overviewHeroSessions" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#14b8a6" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#14b8a6" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <Tooltip
                    content={
                      <AdminChartTooltip
                        labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')}
                      />
                    }
                  />
                  <Area
                    type="natural"
                    dataKey="views"
                    name="Views"
                    stroke="#6366f1"
                    strokeWidth={3}
                    fill="url(#overviewHeroViews)"
                    connectNulls
                  />
                  <Area
                    type="natural"
                    dataKey="sessions"
                    name="Sessions"
                    stroke="#14b8a6"
                    strokeWidth={2.5}
                    fill="url(#overviewHeroSessions)"
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-border/60 bg-background/40 text-sm text-muted-foreground">
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 size={16} className="animate-spin" /> Loading trend curve…
                  </span>
                ) : (
                  'Traffic curve will appear as visits arrive.'
                )}
              </div>
            )}
          </div>
        </div>
      </section>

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
            summary.pageViews > 0 && summary.visits > 0
              ? `${(summary.pageViews / summary.visits).toFixed(1)} pages / session`
              : rangeLabel
          }
          icon={<Users size={20} />}
          tone="violet"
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
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={flowSeries} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="overviewTrendViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={0.32} />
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
                          name.includes('Reading') ? `${val}s` : val.toLocaleString()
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
                    fill="url(#overviewTrendViews)"
                    strokeWidth={2.5}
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
                      name="Reading time (s)"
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
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={resourcePulseData}
                  layout="vertical"
                  margin={{ left: 4, right: 20, top: 8, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/40" />
                  <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="label" width={92} tick={{ fontSize: 13 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={
                      <AdminChartTooltip valueFormatter={(val) => `${val.toLocaleString()} items`} />
                    }
                  />
                  <Bar dataKey="count" name="Active items" radius={[0, 12, 12, 0]} barSize={24}>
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
              <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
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
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-teal-600 dark:text-teal-300">
                        {formatDurationMs(item.activeMs)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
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
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-teal-600 hover:underline dark:text-teal-300"
          >
            View all stats <ArrowRight size={15} />
          </button>
        </AdminPanel>

        <AdminPanel tone="violet">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2.5 text-base font-semibold text-foreground">
              <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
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
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={deviceChartData}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={38}
                          outerRadius={60}
                          paddingAngle={4}
                          cornerRadius={8}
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
                <div className="border-t border-border/60 pt-4">
                  <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <Globe2 size={13} /> Top regions
                  </p>
                  <ul className="space-y-2">
                    {topCountries.map((c) => (
                      <li key={c.value} className="flex items-center gap-3 text-xs">
                        <span className="w-10 shrink-0 font-mono font-semibold text-foreground">
                          {c.value}
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500"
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

      {/* Quick workspace cards with keyboard shortcut hints */}
      <div>
        <div className="mb-3 flex items-center justify-between gap-2 px-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Jump to workspace
          </p>
          <p className="hidden text-xs text-muted-foreground/80 sm:block">
            Tip: press <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">1</kbd>–
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">6</kbd> to switch views ·{' '}
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px]">R</kbd> to refresh
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {quickLinks.map((item) => {
            const styles = ADMIN_TONE_STYLES[item.tone];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                className={`group flex flex-col items-start rounded-3xl border p-5 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${styles.border} ${styles.hoverBorder} ${styles.surface}`}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-2xl ${styles.iconBg}`}
                  >
                    {item.icon}
                  </span>
                  <kbd className="hidden rounded-lg border border-border/70 bg-background/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline-block">
                    {item.shortcut}
                  </kbd>
                </div>
                <span className="mt-4 flex w-full items-center justify-between text-[15px] font-semibold text-foreground">
                  {item.title}
                  <ArrowRight
                    size={16}
                    className={`transition-transform group-hover:translate-x-0.5 ${styles.iconText}`}
                  />
                </span>
                <span className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {item.desc}
                </span>
                <span className={`mt-3 font-mono text-xs font-semibold ${styles.accentText}`}>
                  {item.stat}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

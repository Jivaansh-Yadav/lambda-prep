import {
  Activity,
  Clock,
  Eye,
  Gauge,
  Globe2,
  Layers,
  MousePointerClick,
  Search as SearchIcon,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminResourceStatsResult,
  AdminRumResult,
  AdminTrafficResult,
} from '@/lib/admin-server';
import { computeClassSubjectAnalytics } from '@/lib/analytics-breakdown';
import { mergeDeepAnalytics } from '@/lib/analytics-merge';
import { formatDurationMs } from '@/lib/engagement-metrics';
import type { AdminSiteEngagementResult } from '@/lib/engagement-server';
import {
  formatBucketTooltip,
  formatDayLabel,
  formatHourLabel,
  SITE_TIMEZONE_LABEL,
} from '@/lib/time-labels';
import {
  ADMIN_TONE_STYLES,
  AdminChartTooltip,
  AdminPanel,
  ExportCsvButton,
  downloadCsv,
} from './admin-ui';
import { ClassSubjectDetailedPanel, ClassSubjectSummaryRow } from './class-subject-panel';
import { DeepAnalyticsSkeleton } from './admin-skeleton';
import { AnalyticsExportMenu } from './export-menu';
import { buildAnalyticsExportSections, type ExportMeta } from '@/lib/admin-export';
import { AdminCardInfo, AdminInfoNote } from './info-popover';
import type { AdminD1UsageResult } from '@/lib/admin-d1-usage-server';
import type { AdminFunctionsUsageResult } from '@/lib/admin-functions-usage-server';
import type { AdminFlickyPromptsResult } from '@/lib/admin-flicky-prompts-server';
import { D1UsagePanel } from './d1-usage-panel';
import { FunctionStatusPanel } from './function-status-panel';
import { FlickyPromptsPanel } from './flicky-prompts-panel';
import { SummaryTopPagesTable } from './pages-matrix';
import {
  BrowserMiniBars,
  MergedDimensionBars,
  MetricTile,
  MiniStatTile,
  PagesMatrixPanel,
  SearchQueriesPanel,
  SourceComparisonPanel,
  capitalizeWord as capitalize,
} from './deep-analytics-panels';

export type AnalyticsDashboardMode = 'summary' | 'detailed';

const DEVICE_COLORS: Record<string, string> = {
  mobile: '#3b66f5',
  desktop: '#228b5d',
  tablet: '#c98a1c',
};

const PALETTE = ['#3b66f5', '#228b5d', '#7c4dcc', '#c98a1c', '#1e8a8a', '#c94a58'];



export interface DeepAnalyticsViewProps {
  mode: AnalyticsDashboardMode;
  rangeLabel: string;
  traffic: AdminTrafficResult | null;
  rum: AdminRumResult | null;
  engagement: AdminSiteEngagementResult | null;
  campaign: AdminCampaignResult | null;
  doxx: AdminOutboundResult | null;
  resourceStats?: AdminResourceStatsResult | null;
  d1Usage?: AdminD1UsageResult | null;
  d1UsageLoading?: boolean;
  onRefreshD1Usage?: () => void;
  functionsUsage?: AdminFunctionsUsageResult | null;
  functionsUsageLoading?: boolean;
  onRefreshFunctionsUsage?: () => void;
  flickyPrompts?: AdminFlickyPromptsResult | null;
  flickyPromptsLoading?: boolean;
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
  resourceStats = null,
  d1Usage = null,
  d1UsageLoading = false,
  onRefreshD1Usage,
  functionsUsage = null,
  functionsUsageLoading = false,
  onRefreshFunctionsUsage,
  flickyPrompts = null,
  flickyPromptsLoading = false,
  loading,
  campaignSection,
  doxxSection,
}: DeepAnalyticsViewProps) {
  const [detailedTrendMode, setDetailedTrendMode] = useState<
    'combined' | 'compare' | 'actions' | 'bounce'
  >('combined');
  const [deviceFilter, setDeviceFilter] = useState('all');
  const [audienceOrder, setAudienceOrder] = useState<'visits' | 'activeTime' | 'label'>('visits');
  const [audienceView, setAudienceView] = useState<'bars' | 'table'>('bars');
  const [showAllSections, setShowAllSections] = useState(false);
  const [showAllSummarySearches, setShowAllSummarySearches] = useState(false);
  const [expandedAudienceTables, setExpandedAudienceTables] = useState<Record<string, boolean>>({});

  const merged = useMemo(
    () => mergeDeepAnalytics({ traffic, rum, engagement, campaign, doxx }),
    [traffic, rum, engagement, campaign, doxx],
  );

  const classSubjectBreakdown = useMemo(
    () =>
      computeClassSubjectAnalytics({
        pages: merged.pages,
        resourceStats,
        doxx,
      }),
    [merged.pages, resourceStats, doxx],
  );

  const { sources, summary, deltas } = merged;
  const anyConfigured = sources.hasTraffic || sources.hasRum || sources.hasEngagement;
  const isInitialLoading = loading;

  const analyticRangeMeta = useMemo(() => {
    const rollup =
      merged.range === '24h'
        ? merged.usesRollingHourlyTotals
          ? 'Rolling 24h hourly rollup'
          : 'Rolling 24h hourly resolution'
        : merged.range === 'today'
          ? `Since 00:00 ${SITE_TIMEZONE_LABEL}`
          : merged.bucket === 'hour'
            ? `Hourly (${SITE_TIMEZONE_LABEL})`
            : `Daily (${SITE_TIMEZONE_LABEL})`;
    return `${rangeLabel} (${rollup})`;
  }, [rangeLabel, merged.range, merged.usesRollingHourlyTotals, merged.bucket]);

  const activeDataSources = useMemo(() => {
    const list: string[] = [];
    if (sources.hasTraffic) list.push('Cloudflare Edge');
    if (sources.hasRum) list.push('Cloudflare RUM');
    if (sources.hasEngagement) list.push('D1 Engagement');
    list.push('Class & Subject Breakdown');
    if (resourceStats?.configured) list.push('Resource Stats');
    if (sources.hasCampaign) list.push('UTM Campaigns');
    if (sources.hasDoxx) list.push('Doxxmarks Exits');
    if (flickyPrompts?.configured) list.push('Fliky Prompts');
    return list;
  }, [sources, resourceStats, flickyPrompts]);

  const makeExportMeta = (reportType: string, customSources?: string[]): ExportMeta => ({
    reportType,
    analyticRange: analyticRangeMeta,
    dataSources: customSources && customSources.length > 0 ? customSources : activeDataSources,
    trackedHost: merged.trackedHost,
  });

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
      { label: 'Resource opens', count: summary.resourceOpens, color: '#3b66f5' },
      { label: 'Searches', count: summary.searches, color: '#7c4dcc' },
      { label: 'Ratings', count: summary.ratings, color: '#c98a1c' },
      { label: 'Shares', count: summary.shares, color: '#1e8a8a' },
      { label: 'Comments', count: summary.comments, color: '#228b5d' },
      { label: 'Doxxmarks exits', count: summary.outboundClicks, color: '#c94a58' },
    ],
    [summary],
  );

  const filteredDevices = useMemo(() => {
    if (deviceFilter === 'all') return merged.devices;
    return merged.devices.filter((d) => d.value === deviceFilter);
  }, [merged.devices, deviceFilter]);

  const detailedDimensionRows = useMemo(() => {
    return [
      { title: 'Countries', rows: merged.countries, format: (v: string) => v },
      { title: 'Devices', rows: filteredDevices, format: capitalize },
      { title: 'Referrers', rows: merged.referrers, format: (v: string) => v },
    ];
  }, [merged.countries, filteredDevices, merged.referrers]);

  function exportTopPagesCsv() {
    downloadCsv(
      'top-pages',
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
      { rangeLabel },
    );
  }

  if (isInitialLoading) {
    return <DeepAnalyticsSkeleton rangeLabel={rangeLabel} mode={mode} />;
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
    const topSearches = showAllSummarySearches ? merged.searchTerms.slice(0, 12) : merged.searchTerms.slice(0, 5);
    const maxSearch = Math.max(1, ...merged.searchTerms.slice(0, 12).map((t) => t.searches));

    return (
      <div className="space-y-6">
        {/* Clean executive export bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-medium text-muted-foreground">
            Executive summary · {rangeLabel}
            {merged.range === '24h' && merged.usesRollingHourlyTotals && (
              <span> · Rolling 24h hourly D1 rollup</span>
            )}
            {merged.range === 'today' && (
              <span> · Since 00:00 {SITE_TIMEZONE_LABEL}</span>
            )}
            {merged.bucket === 'hour' && !merged.hasHourlyEngagement && (
              <span className="ml-2 text-[var(--amber-ink)]">
                · Hourly D1 curves activate after applying schema.sql v2
              </span>
            )}
          </p>
          <AnalyticsExportMenu
            title="Summary Analytics"
            rangeLabel={rangeLabel}
            label="Export report"
            includeIndex
            exportMeta={() => makeExportMeta('Executive Summary Analytics')}
            getSections={() =>
              buildAnalyticsExportSections(merged, 'summary', {
                breakdown: classSubjectBreakdown,
                campaign,
                doxx,
                resourceStats,
                flickyPrompts,
              })
            }
          />
        </div>

        {/* Clean 5-metric executive strip — zero D1 / Edge / RUM jargon */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <MetricTile
            label="Total views"
            value={summary.pageViews > 0 ? summary.pageViews.toLocaleString() : '—'}
            sublabel={rangeLabel}
            icon={<Eye size={18} />}
            tone="indigo"
            delta={deltas.viewsPct}
            deltaComparisonLabel={deltas.comparisonLabel}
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
              summary.visitsSource === 'cloudflare' && summary.cfPageLoads > 0 && summary.cfVisits > 0
                ? `${(summary.cfPageLoads / summary.cfVisits).toFixed(1)} pages / session`
                : summary.visitsSource === 'd1' && summary.d1Views > 0 && summary.d1Sessions > 0
                  ? `${(summary.d1Views / summary.d1Sessions).toFixed(1)} pages / session`
                  : rangeLabel
            }
            icon={<Users size={18} />}
            tone="violet"
            delta={deltas.sessionsPct}
            deltaComparisonLabel={deltas.comparisonLabel}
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
            delta={deltas.avgActivePct}
            deltaComparisonLabel={deltas.comparisonLabel}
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
            delta={deltas.bounceRatePts}
            deltaUnit="pt"
            deltaInvert
            deltaComparisonLabel={deltas.comparisonLabel}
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
            delta={deltas.actionsPct}
            deltaComparisonLabel={deltas.comparisonLabel}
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
            <div className="flex items-center gap-2">
              <AnalyticsExportMenu
                title="Traffic & Engagement Trend"
                rangeLabel={rangeLabel}
                label="Export trend section"
                iconOnly
                includeIndex={false}
                exportMeta={() =>
                  makeExportMeta(
                    'Traffic & Engagement Trend',
                    [
                      ...(sources.hasTraffic ? ['Cloudflare Edge'] : []),
                      ...(sources.hasEngagement ? ['D1 Engagement'] : []),
                    ],
                  )
                }
                getSections={() => [
                  {
                    id: 'trend',
                    title: 'Traffic & Engagement Trend',
                    subtitle: merged.bucket === 'hour' ? 'Hourly bucket breakdown.' : 'Daily bucket breakdown.',
                    accent: [59, 102, 245],
                    charts:
                      summaryTrend.length >= 2
                        ? [
                            {
                              type: 'line',
                              title: 'Views & Sessions Trend',
                              subtitle: merged.bucket === 'hour' ? 'Hourly trajectory' : 'Daily trajectory',
                              labels: summaryTrend.map((pt) =>
                                merged.bucket === 'hour' ? formatHourLabel(pt.key) : formatDayLabel(pt.key),
                              ),
                              series: [
                                {
                                  label: 'Views',
                                  color: [59, 102, 245],
                                  values: summaryTrend.map((pt) => pt.views),
                                },
                                {
                                  label: 'Sessions',
                                  color: [34, 139, 93],
                                  values: summaryTrend.map((pt) => pt.sessions),
                                },
                              ],
                            },
                          ]
                        : [],
                    headers: ['Bucket', 'Views', 'Sessions', 'Avg Read (s)'],
                    rows: summaryTrend.map((pt) => [pt.key, pt.views, pt.sessions, pt.readingSec]),
                  },
                ]}
              />
              <AdminCardInfo title="Traffic & engagement pulse">
                <AdminInfoNote lead="Merged trend of volume and reading quality.">
                  Left axis plots views and sessions; right axis plots average active reading duration in seconds.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
          </div>
          {summaryTrend.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              No trend data recorded for this window yet.
            </p>
          ) : (
            <div className="h-80 sm:h-96">
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <ComposedChart data={summaryTrend} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="summaryGradViews" x1="0" y1="0" x2="0" y2="1">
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
                          name.includes('Read') ? `${val}s` : val.toLocaleString()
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
                    fill="url(#summaryGradViews)"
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
                      name="Read time (s)"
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
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <BarChart
                  data={merged.funnel}
                  layout="vertical"
                  margin={{ left: 4, right: 20, top: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/50" />
                  <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="label" width={128} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={
                      <AdminChartTooltip valueFormatter={(val) => val.toLocaleString()} />
                    }
                  />
                  <Bar dataKey="count" name="Count" radius={[0, 8, 8, 0]} barSize={20} isAnimationActive={false}>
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
                <ResponsiveContainer width="100%" height="100%" debounce={120}>
                  <BarChart data={sectionChartData} margin={{ left: 0, right: 8, top: 8, bottom: 16 }}>
                    <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={52} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                    <Tooltip content={<AdminChartTooltip />} />
                    <Bar dataKey="views" name="Views" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false}>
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
                  <Smartphone size={16} className="text-[var(--purple-ink)]" />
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
                  <ResponsiveContainer width="100%" height="100%" debounce={120}>
                    <PieChart>
                      <Pie
                        data={deviceChartData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={46}
                        outerRadius={72}
                        paddingAngle={3}
                        cornerRadius={6}
                        isAnimationActive={false}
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
                        className="h-2.5 w-2.5 rounded-full"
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

        {/* Class-sorted & Subject-sorted visual summary */}
        <ClassSubjectSummaryRow breakdown={classSubjectBreakdown} rangeLabel={rangeLabel} />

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
              <AnalyticsExportMenu
                title="Top Pages Summary"
                rangeLabel={rangeLabel}
                label="Export top pages"
                iconOnly
                includeIndex={false}
                exportMeta={() =>
                  makeExportMeta(
                    'Top Pages Breakdown',
                    [
                      ...(sources.hasTraffic ? ['Cloudflare Edge'] : []),
                      ...(sources.hasEngagement ? ['D1 Engagement'] : []),
                    ],
                  )
                }
                getSections={() => [
                  {
                    id: 'top-pages',
                    title: 'Top Pages Summary',
                    subtitle: `Top 20 routes ranked by views (${rangeLabel}).`,
                    accent: [51, 65, 85],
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
                                color: (
                                  [
                                    [59, 102, 245],
                                    [34, 139, 93],
                                    [124, 77, 204],
                                    [201, 138, 28],
                                    [30, 138, 138],
                                    [201, 74, 88],
                                  ] as const
                                )[idx % 6] as [number, number, number],
                              })),
                            },
                          ]
                        : [],
                    headers: ['Page', 'Section', 'Views', 'Avg reading', 'Avg scroll %', 'Bounce %'],
                    rows: merged.pages.slice(0, 20).map((p) => [
                      p.path,
                      p.sectionLabel,
                      p.mergedViews,
                      p.avgActiveMs > 0 ? formatDurationMs(p.avgActiveMs) : '—',
                      p.avgScrollPct !== null ? `${Math.round(p.avgScrollPct)}%` : '—',
                      p.bounceRatePct !== null ? `${p.bounceRatePct.toFixed(0)}%` : '—',
                    ]),
                  },
                ]}
              />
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
                <Activity size={17} className="text-[var(--green-ink)]" />
                Action mix
              </h3>
              <AdminCardInfo title="Action mix">
                <AdminInfoNote lead="Meaningful student interactions in one visual breakdown.">
                  Combines resource opens, searches, ratings, shares, comments, and outbound visits.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <BarChart data={keyActionsChart} margin={{ left: 0, right: 8, top: 8, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={54} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<AdminChartTooltip />} />
                  <Bar dataKey="count" name="Actions" radius={[6, 6, 0, 0]} maxBarSize={34} isAnimationActive={false}>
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
                <Globe2 size={17} className="text-primary" />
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
                      <div className="h-1.5 rounded-full bg-secondary">
                        <div
                          className="h-full rounded-full bg-primary"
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
                      <div className="h-1.5 rounded-full bg-secondary">
                        <div
                          className="h-full rounded-full bg-[var(--teal-ink)]"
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
                <SearchIcon size={17} className="text-[var(--amber-ink)]" />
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
                    <div className="h-1.5 rounded-full bg-secondary">
                      <div
                        className={`h-full rounded-full ${ADMIN_TONE_STYLES.amber.barBg}`}
                        style={{ width: `${Math.max(6, Math.round((t.searches / maxSearch) * 100))}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {merged.searchTerms.length > 5 && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowAllSummarySearches((prev) => !prev)}
                  className="rounded-lg border border-border bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {showAllSummarySearches
                    ? 'Show top 5'
                    : `View more (${Math.min(merged.searchTerms.length, 12) - 5} more)`}
                </button>
              </div>
            )}
          </AdminPanel>
        </div>

        <FlickyPromptsPanel
          result={flickyPrompts}
          loading={flickyPromptsLoading}
          rangeLabel={rangeLabel}
          compact
        />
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
            <span className="text-muted-foreground">
              Times in {SITE_TIMEZONE_LABEL}
              {merged.range === '24h' && (merged.usesRollingHourlyTotals ? ' · Rolling 24h hourly' : ' · Rolling 24h (CF/hourly res.)')}
              {merged.range === 'today' && ` · Since 00:00 ${SITE_TIMEZONE_LABEL}`}
            </span>
            <span className="text-muted-foreground">·</span>
            <div className="flex flex-wrap items-center gap-2">
              {statusItems.map((s) => (
                <span
                  key={s.label}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-medium ${
                    s.active
                      ? 'border-[var(--green-ink)]/25 bg-[var(--green-soft)] text-[var(--green-ink)]'
                      : 'border-border bg-muted text-muted-foreground'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${s.active ? 'bg-[var(--green-ink)]' : 'bg-muted-foreground/50'}`}
                    aria-hidden="true"
                  />
                  {s.label}
                </span>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            {sources.hasEngagement && sources.hasTraffic && summary.d1VsCfRatioPct !== null && (
              <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                D1 vs CF coverage: {summary.d1VsCfRatioPct.toFixed(1)}%
              </span>
            )}
            <AnalyticsExportMenu
              title="Detailed Analytics"
              rangeLabel={rangeLabel}
              label="Export complete analytics"
              includeIndex
              exportMeta={() => makeExportMeta('Complete Detailed Analytics')}
              getSections={() =>
                buildAnalyticsExportSections(merged, 'detailed', {
                  breakdown: classSubjectBreakdown,
                  campaign,
                  doxx,
                  resourceStats,
                  flickyPrompts,
                })
              }
            />
          </div>
        </div>
      </AdminPanel>

      {engagement && !engagement.configured && (
        <div className="rounded-2xl border border-[var(--amber-ink)]/30 bg-[var(--amber-soft)] px-6 py-4 text-sm text-foreground">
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
          delta={deltas.viewsPct}
          deltaComparisonLabel={deltas.comparisonLabel}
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
          delta={deltas.sessionsPct}
          deltaComparisonLabel={deltas.comparisonLabel}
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
          delta={deltas.avgActivePct}
          deltaComparisonLabel={deltas.comparisonLabel}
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
          delta={deltas.bounceRatePts}
          deltaUnit="pt"
          deltaInvert
          deltaComparisonLabel={deltas.comparisonLabel}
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
          delta={deltas.actionsPct}
          deltaComparisonLabel={deltas.comparisonLabel}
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
          label="Catalog file views"
          value={`${summary.catalogResourceViews.toLocaleString()}`}
          hint={`${summary.resourceOpens.toLocaleString()} combined opens`}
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
              className="inline-flex flex-wrap items-center rounded-xl border border-border bg-muted p-1"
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
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                    detailedTrendMode === key
                      ? 'bg-card text-primary shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <AnalyticsExportMenu
              title="Detailed Trend"
              rangeLabel={rangeLabel}
              label="Export trend section"
              iconOnly
              includeIndex={false}
              exportMeta={() =>
                makeExportMeta(
                  'Detailed Multi-Source Trend',
                  [
                    ...(sources.hasTraffic ? ['Cloudflare Edge'] : []),
                    ...(sources.hasRum ? ['Cloudflare RUM'] : []),
                    ...(sources.hasEngagement ? ['D1 Engagement'] : []),
                  ],
                )
              }
              getSections={() => [
                {
                  id: 'detailed-trend',
                  title: 'Detailed Trend Series',
                  subtitle: merged.bucket === 'hour' ? 'Hourly buckets (UTC ISO).' : 'Daily buckets.',
                  accent: [59, 102, 245],
                  charts:
                    merged.trendSeries.length >= 2
                      ? [
                          {
                            type: 'line',
                            title: 'Edge Page Loads vs D1 In-site Views',
                            subtitle: merged.bucket === 'hour' ? 'Hourly comparison' : 'Daily comparison',
                            labels: merged.trendSeries.map((pt) =>
                              merged.bucket === 'hour' ? formatHourLabel(pt.key) : formatDayLabel(pt.key),
                            ),
                            series: [
                              {
                                label: 'Edge Loads',
                                color: [59, 102, 245],
                                values: merged.trendSeries.map((pt) => pt.cfPageLoads ?? 0),
                              },
                              {
                                label: 'D1 Views',
                                color: [34, 139, 93],
                                values: merged.trendSeries.map((pt) => pt.d1PageViews ?? 0),
                              },
                              {
                                label: 'D1 Sessions',
                                color: [124, 77, 204],
                                values: merged.trendSeries.map((pt) => pt.d1Sessions ?? 0),
                              },
                            ],
                          },
                        ]
                      : [],
                  headers: ['Bucket', 'Edge Loads', 'D1 Views', 'CF Visits', 'D1 Sessions', 'Avg Read (s)', 'Bounce %'],
                  rows: merged.trendSeries.map((pt) => [
                    pt.key,
                    pt.cfPageLoads ?? '—',
                    pt.d1PageViews ?? '—',
                    pt.cfVisits ?? '—',
                    pt.d1Sessions ?? '—',
                    pt.d1AvgActiveSec ?? '—',
                    pt.d1BounceRatePct !== null ? `${pt.d1BounceRatePct.toFixed(1)}%` : '—',
                  ]),
                },
              ]}
            />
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
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              {detailedTrendMode === 'compare' ? (
                <ComposedChart data={merged.trendSeries}>
                  <defs>
                    <linearGradient id="detCfFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b66f5" stopOpacity={0.2} />
                      <stop offset="100%" stopColor="#3b66f5" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/60" />
                  <XAxis dataKey="key" tickFormatter={(v: string) => (merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v))} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<AdminChartTooltip labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')} />} />
                  <Legend wrapperStyle={{ fontSize: 13 }} iconType="circle" />
                  {sources.hasTraffic && (
                    <Area type="monotone" dataKey="cfPageLoads" name="CF page loads" stroke="#3b66f5" fill="url(#detCfFill)" strokeWidth={2.5} connectNulls isAnimationActive={false} />
                  )}
                  {sources.hasEngagement && (
                    <Line type="monotone" dataKey="d1PageViews" name="D1 tracked views" stroke="#228b5d" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  )}
                  {sources.hasTraffic && (
                    <Line type="monotone" dataKey="cfVisits" name="CF visits" stroke="#7c4dcc" strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls isAnimationActive={false} />
                  )}
                  {sources.hasEngagement && (
                    <Line type="monotone" dataKey="d1Sessions" name="D1 sessions" stroke="#c98a1c" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  )}
                </ComposedChart>
              ) : detailedTrendMode === 'actions' ? (
                <BarChart data={merged.trendSeries}>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/60" />
                  <XAxis dataKey="key" tickFormatter={(v: string) => (merged.bucket === 'hour' ? formatHourLabel(v) : formatDayLabel(v))} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                  <Tooltip content={<AdminChartTooltip labelFormatter={(v) => formatBucketTooltip(v, merged.bucket === 'hour')} />} />
                  <Legend wrapperStyle={{ fontSize: 13 }} iconType="circle" />
                  <Bar dataKey="d1ResourceOpens" name="Resource opens" fill="#3b66f5" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="d1Searches" name="Searches" fill="#1e8a8a" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="d1OutboundClicks" name="Doxxmarks exits" fill="#c94a58" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              ) : detailedTrendMode === 'bounce' ? (
                <AreaChart data={merged.trendSeries}>
                  <defs>
                    <linearGradient id="detBounceFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#c94a58" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#c94a58" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/60" />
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
                  <Area type="monotone" dataKey="d1BounceRatePct" name="Bounce rate" stroke="#c94a58" fill="url(#detBounceFill)" strokeWidth={2.5} connectNulls isAnimationActive={false} />
                </AreaChart>
              ) : (
                <ComposedChart data={merged.trendSeries}>
                  <defs>
                    <linearGradient id="detCombinedFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b66f5" stopOpacity={0.2} />
                      <stop offset="100%" stopColor="#3b66f5" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/60" />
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
                    <Area yAxisId="left" type="monotone" dataKey="cfPageLoads" name="Edge page loads" stroke="#3b66f5" fill="url(#detCombinedFill)" strokeWidth={2.5} connectNulls isAnimationActive={false} />
                  ) : (
                    <Area yAxisId="left" type="monotone" dataKey="d1PageViews" name="D1 page views" stroke="#3b66f5" fill="url(#detCombinedFill)" strokeWidth={2.5} connectNulls isAnimationActive={false} />
                  )}
                  <Line yAxisId="left" type="monotone" dataKey={sources.hasEngagement ? 'd1Sessions' : 'cfVisits'} name={sources.hasEngagement ? 'Sessions (D1)' : 'Visits (CF)'} stroke="#228b5d" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  {sources.hasEngagement && (
                    <Line yAxisId="right" type="monotone" dataKey="d1AvgActiveSec" name="Avg active (s)" stroke="#c98a1c" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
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
                <Sparkles size={17} className="text-[var(--teal-ink)]" />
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
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              <BarChart data={merged.funnel} layout="vertical" margin={{ left: 6, right: 20, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/50" />
                <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="label" width={165} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip valueFormatter={(val) => val.toLocaleString()} />} />
                <Bar dataKey="count" name="Count" radius={[0, 8, 8, 0]} barSize={22} isAnimationActive={false}>
                  {merged.funnel.map((entry, idx) => (
                    <Cell key={entry.id} fill={PALETTE[idx % PALETTE.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted hover:bg-muted">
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
                <Layers size={17} className="text-primary" />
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
                <ResponsiveContainer width="100%" height="100%" debounce={120}>
                  <BarChart data={sectionChartData} margin={{ left: 0, right: 8, top: 8, bottom: 16 }}>
                    <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={52} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                    <Tooltip content={<AdminChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                    <Bar dataKey="edgeViews" name="Edge views" fill="#3b66f5" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="d1Views" name="D1 views" fill="#228b5d" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto rounded-xl border border-border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted hover:bg-muted">
                      <TableHead className="px-3 py-2 text-xs">Section</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Edge</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">D1</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Total time</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Avg active</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(showAllSections ? merged.sections : merged.sections.slice(0, 6)).map((s) => (
                      <TableRow key={s.key}>
                        <TableCell className="px-3 py-2 text-sm font-medium">{s.label}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-primary">
                          {s.cfPageViews > 0 ? s.cfPageViews.toLocaleString() : '—'}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-[var(--green-ink)]">
                          {s.d1Views > 0 ? s.d1Views.toLocaleString() : '—'}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-muted-foreground">
                          {s.activeMs > 0 ? formatDurationMs(s.activeMs) : '—'}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums text-[var(--teal-ink)]">
                          {s.avgActiveMs > 0 ? formatDurationMs(s.avgActiveMs) : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {merged.sections.length > 6 && (
                  <div className="flex justify-center border-t border-border py-2">
                    <button
                      type="button"
                      onClick={() => setShowAllSections((prev) => !prev)}
                      className="rounded-lg border border-border bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                    >
                      {showAllSections ? 'Show less' : `View more (${merged.sections.length - 6} more)`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </AdminPanel>
      </div>

      {/* Complete Class-sorted, Subject-sorted & Class × Subject matrix analytics */}
      <ClassSubjectDetailedPanel breakdown={classSubjectBreakdown} rangeLabel={rangeLabel} />

      {/* Full searchable, filterable, exportable All Pages Matrix (isolated state) */}
      <PagesMatrixPanel pages={merged.pages} rangeLabel={rangeLabel} />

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
            <div className="inline-flex rounded-xl border border-border bg-muted p-1" role="group" aria-label="Audience view">
              {(['bars', 'table'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setAudienceView(v)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                    audienceView === v ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-xl border border-border bg-muted p-1" role="group" aria-label="Filter device type">
              {(['all', 'mobile', 'desktop', 'tablet'] as const).map((dev) => (
                <button
                  key={dev}
                  type="button"
                  onClick={() => setDeviceFilter(dev)}
                  aria-pressed={deviceFilter === dev}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize transition-colors ${
                    deviceFilter === dev ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {dev}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-xl border border-border bg-muted p-1" role="group" aria-label="Sort audience lists">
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
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    audienceOrder === key ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <AdminCardInfo title="Audience breakdown">
              <AdminInfoNote lead="Toggle between visual Bars and raw Tables.">
                Table mode places Cloudflare RUM (purple) and in-site D1 (green) side by side alongside share %, total time, and average active time per row.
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
            {detailedDimensionRows.map((group) => {
              const isExpanded = Boolean(expandedAudienceTables[group.title]);
              const visibleRows = isExpanded ? group.rows.slice(0, 20) : group.rows.slice(0, 6);
              return (
                <div key={group.title} className="overflow-x-auto rounded-xl border border-border">
                  <div className="border-b border-border bg-muted px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {group.title} ({group.rows.length})
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="px-3 py-2 text-xs">Value</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs text-[var(--purple-ink)]">RUM</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs text-[var(--green-ink)]">D1</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">Share</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">Avg time</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleRows.map((r) => (
                        <TableRow key={r.value}>
                          <TableCell className="max-w-[180px] truncate px-3 py-2 font-mono text-xs font-medium">{group.format(r.value)}</TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-[var(--purple-ink)]">{r.rumVisits.toLocaleString()}</TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-[var(--green-ink)]">{r.d1Views.toLocaleString()}</TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">{r.sharePct.toFixed(1)}%</TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-[var(--teal-ink)]">
                            {r.avgActiveMs > 0 ? formatDurationMs(r.avgActiveMs) : '—'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {group.rows.length > 6 && (
                    <div className="flex justify-center border-t border-border py-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAudienceTables((prev) => ({
                            ...prev,
                            [group.title]: !isExpanded,
                          }))
                        }
                        className="rounded-lg border border-border bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                      >
                        {isExpanded
                          ? 'Show less'
                          : `View more (${Math.min(group.rows.length, 20) - 6} more)`}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            <div className="overflow-x-auto rounded-xl border border-border">
              <div className="border-b border-border bg-muted px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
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
                  {(expandedAudienceTables['Browsers']
                    ? merged.browsers.slice(0, 20)
                    : merged.browsers.slice(0, 6)
                  ).map((b) => (
                    <TableRow key={b.label}>
                      <TableCell className="px-3 py-2 text-sm font-medium">{b.label}</TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-sm tabular-nums">{b.visits.toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {merged.browsers.length > 6 && (
                <div className="flex justify-center border-t border-border py-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedAudienceTables((prev) => ({
                        ...prev,
                        Browsers: !prev['Browsers'],
                      }))
                    }
                    className="rounded-lg border border-border bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    {expandedAudienceTables['Browsers']
                      ? 'Show less'
                      : `View more (${Math.min(merged.browsers.length, 20) - 6} more)`}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </AdminPanel>

      {/* Top search queries with isolated filter + CSV export */}
      <SearchQueriesPanel searchTerms={merged.searchTerms} rangeLabel={rangeLabel} />

      {/* Per-user student Fliky Talkie prompt summary */}
      <FlickyPromptsPanel
        result={flickyPrompts}
        loading={flickyPromptsLoading}
        rangeLabel={rangeLabel}
      />

      {/* Campaign attribution & Doxxmarks outbound sections */}
      {campaignSection}
      {doxxSection}

      {/* D1 quota & category-wise usage breakdown (UTC, zero extra D1 writes) */}
      {(sources.hasEngagement || d1Usage !== null) && (
        <D1UsagePanel
          d1Usage={d1Usage}
          loading={d1UsageLoading}
          fallbackWritesEstimate={summary.todayWritesEstimate}
          {...(onRefreshD1Usage ? { onRefresh: onRefreshD1Usage } : {})}
        />
      )}

      {/* Cloudflare Functions daily quota & API endpoint invocation breakdown */}
      <FunctionStatusPanel
        functionsUsage={functionsUsage}
        loading={functionsUsageLoading}
        {...(onRefreshFunctionsUsage ? { onRefresh: onRefreshFunctionsUsage } : {})}
      />
    </div>
  );
}

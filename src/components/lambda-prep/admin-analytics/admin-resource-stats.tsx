import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  MessageSquareText,
  Search,
  Share2,
  Star,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type {
  AdminResourceStatsResult,
  AnalyticsRange,
} from '@/lib/admin-server';
import { formatDurationMs } from '@/lib/engagement-metrics';
import { formatHourLabel, formatTwoHourRangeLabel } from '@/lib/time-labels';
import { ResourceStatsSkeleton } from '@/components/lambda-prep/admin-analytics/admin-skeleton';
import {
  ADMIN_TONE_STYLES,
  AdminChartTooltip,
  AdminPanel,
  type AdminTone,
  ExportCsvButton,
  Md5CopyCell,
  downloadCsv,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import { buildResourceStatsExportSections } from '@/lib/admin-export';
import { sortRows, timeValue } from '@/lib/table-sort';
import {
  SITE_TIMEZONE_LABEL,
  formatDayLabel,
  formatMomentLabel,
} from '@/lib/time-labels';
import { SortableHead, useSortState } from './admin-table-sort';
import { AnalyticsExportMenu } from './export-menu';

export type StatsTab = 'views' | 'time' | 'ratings' | 'comments' | 'shares';

export const STATS_TABS: Array<{
  key: StatsTab;
  label: string;
  noun: string;
  icon: typeof Star;
  tone: AdminTone;
  barColor: string;
}> = [
  { key: 'views', label: 'Views', noun: 'files', icon: Eye, tone: 'indigo', barColor: '#6366f1' },
  { key: 'time', label: 'Time spent', noun: 'files', icon: Clock, tone: 'teal', barColor: '#14b8a6' },
  { key: 'ratings', label: 'Ratings', noun: 'files', icon: Star, tone: 'amber', barColor: '#f59e0b' },
  { key: 'comments', label: 'Comments', noun: 'comments', icon: MessageSquareText, tone: 'sky', barColor: '#0ea5e9' },
  { key: 'shares', label: 'Shares', noun: 'files', icon: Share2, tone: 'violet', barColor: '#8b5cf6' },
];

export function ResourceStatsCard({
  range,
  rangeLabel,
  state,
  loading,
  error,
}: {
  range: AnalyticsRange;
  rangeLabel: string;
  state: AdminResourceStatsResult | null;
  loading: boolean;
  error: string | null;
}) {
  const [openTab, setOpenTab] = useState<StatsTab | null>(null);

  const totalTimeMs = useMemo(
    () => (state?.configured ? state.time.reduce((sum, r) => sum + r.activeMs, 0) : 0),
    [state],
  );
  const totalSessions = useMemo(
    () => (state?.configured ? state.time.reduce((sum, r) => sum + r.sessions, 0) : 0),
    [state],
  );
  const totalViews = useMemo(
    () => (state?.configured ? state.views.reduce((sum, r) => sum + r.viewCount, 0) : 0),
    [state],
  );

  const topTimeChart = useMemo(() => {
    if (!state?.configured) return [];
    return [...state.time]
      .sort((a, b) => b.activeMs - a.activeMs)
      .slice(0, 10)
      .map((r) => ({
        name: r.fileName.length > 26 ? `${r.fileName.slice(0, 25)}…` : r.fileName,
        fullName: r.fileName,
        minutes: Number((r.activeMs / 60000).toFixed(2)),
        activeMs: r.activeMs,
        sessions: r.sessions,
      }));
  }, [state]);

  const topViewsChart = useMemo(() => {
    if (!state?.configured) return [];
    return [...state.views]
      .sort((a, b) => b.viewCount - a.viewCount)
      .slice(0, 10)
      .map((r) => ({
        name: r.fileName.length > 26 ? `${r.fileName.slice(0, 25)}…` : r.fileName,
        fullName: r.fileName,
        views: r.viewCount,
        allTime: r.allTimeViewCount,
      }));
  }, [state]);

  const activityDistribution = useMemo(() => {
    if (!state?.configured) return [];
    return STATS_TABS.map((t) => ({
      label: t.label,
      count: state[t.key].length,
      color: t.barColor,
      key: t.key,
    }));
  }, [state]);

  return (
    <div className="space-y-6">
      <AdminPanel tone="indigo">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xl font-bold tracking-tight text-foreground">
              Activity summary — {rangeLabel}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {range === '24h' ? 'Rolling 2-hour buckets' : 'IST calendar day buckets'} · Click any card to inspect its searchable, exportable table
            </p>
          </div>
          <div className="flex items-center gap-2">
            {state?.configured && (
              <AnalyticsExportMenu
                title="Resource Activity & Tops"
                rangeLabel={rangeLabel}
                label="Export report"
                includeIndex={false}
                exportMeta={{
                  reportType: 'Resource Tops, Activity Charts & Tables',
                  analyticRange: rangeLabel,
                  dataSources: ['Resource Views', 'Reading Time', 'Ratings', 'Comments', 'Shares'],
                }}
                getSections={() => buildResourceStatsExportSections(state, rangeLabel, { range })}
              />
            )}
            <AdminCardInfo title="Resource activity summary">
              <AdminInfoNote lead="Five signals tracked per resource file.">
                Views, Time spent, Ratings, Comments, and Shares are scoped to {rangeLabel}. Last 24 hours uses rolling 2-hour frames for reading time (halving D1 writes) and hourly buckets for views; Today uses the current IST calendar day.
              </AdminInfoNote>
              <AdminInfoNote lead="Time spent measures visible reading time.">
                Flushes on tab switch, page hide, or closing the preview (even inside the cross-origin Drive PDF iframe).
              </AdminInfoNote>
              <AdminInfoNote lead="Shares keep a running total only.">
                The window selects which files were shared recently while the count stays all-time.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading && !state && (
          <ResourceStatsSkeleton rangeLabel={rangeLabel} />
        )}

        {state && !state.configured && (
          <div className="rounded-2xl border border-border/80 bg-muted/30 p-5">
            <p className="text-base font-semibold text-foreground">{state.reason}</p>
          </div>
        )}

        {state?.configured && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STATS_TABS.map(({ key, label, noun, icon: Icon, tone }) => {
              const s = ADMIN_TONE_STYLES[tone];
              const count = state[key].length;
              const allTime = state.allTimeFileCounts[key];
              const headline =
                key === 'time'
                  ? formatDurationMs(totalTimeMs)
                  : key === 'views'
                    ? totalViews.toLocaleString()
                    : count.toLocaleString();
              const sub =
                key === 'time'
                  ? `${count.toLocaleString()} files · ${totalSessions.toLocaleString()} sessions`
                  : key === 'views'
                    ? `${count.toLocaleString()} active files`
                    : `${noun} · click to open`;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOpenTab(key)}
                  className={`group flex flex-col items-start rounded-2xl border p-5 text-left transition-colors hover:bg-muted/35 ${s.border} ${s.hoverBorder} ${s.surface}`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${s.iconBg}`}>
                      <Icon size={20} />
                    </span>
                    <ChevronRight
                      size={16}
                      className="text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                    />
                  </div>
                  <span className="mt-4 text-sm font-medium text-muted-foreground">{label}</span>
                  <span className="mt-1 font-mono text-3xl font-bold tracking-tight tabular-nums text-foreground">
                    {headline}
                  </span>
                  <span className="mt-1.5 text-xs text-muted-foreground">
                    {sub}
                    {allTime > count && (
                      <span className="block opacity-80">{allTime.toLocaleString()} all time</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </AdminPanel>

      {state?.configured && range === '24h' && state.timeSeries2h.length > 0 && (
        <AdminPanel tone="teal">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-foreground">
                <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
                  <Clock size={18} />
                </span>
                Reading time (2-hour frames)
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Visible PDF study minutes grouped in 2-hour windows — {rangeLabel} (IST)
              </p>
            </div>
            <AdminCardInfo title="2-hour reading time frames">
              <AdminInfoNote lead="Each bar covers a 2-hour UTC window displayed in IST.">
                Batching reading time into 2-hour frames halves D1 row writes while keeping the daily study curve readable.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={state.timeSeries2h.map((p) => ({
                  bucket: p.bucket,
                  label: formatHourLabel(p.bucket),
                  rangeLabel: formatTwoHourRangeLabel(p.bucket),
                  minutes: Number((p.activeMs / 60000).toFixed(2)),
                  activeMs: p.activeMs,
                  sessions: p.sessions,
                }))}
                margin={{ left: 0, right: 12, top: 6, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/60" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12 }} axisLine={false} tickLine={false} unit="m" />
                <Tooltip
                  content={
                    <AdminChartTooltip
                      labelFormatter={(v) => {
                        const hit = state.timeSeries2h.find((p) => formatHourLabel(p.bucket) === v);
                        return hit ? `${formatTwoHourRangeLabel(hit.bucket)} IST` : v;
                      }}
                      valueFormatter={(val) => `${val} min`}
                    />
                  }
                />
                <Bar dataKey="minutes" name="Reading time" fill="#14b8a6" radius={[6, 6, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </AdminPanel>
      )}

      {state?.configured && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <AdminPanel tone="teal">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-foreground">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
                    <Clock size={18} />
                  </span>
                  Top resources by reading time
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Total visible minutes spent per file in {rangeLabel}
                </p>
              </div>
              <AdminCardInfo title="Top resources by reading time">
                <AdminInfoNote lead="Ranks the 10 most-studied files in the selected window.">
                  Bars show cumulative visible reading time in minutes. Click &ldquo;Open table&rdquo; to search, sort, or export exact sessions and Drive links.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {topTimeChart.length === 0 ? (
              <div className="flex h-72 flex-col items-center justify-center gap-1.5 text-center text-sm text-muted-foreground">
                <p className="text-base font-medium text-foreground/80">No reading time recorded for {rangeLabel} yet.</p>
                <p className="text-xs opacity-80">Time tracking updates automatically as students read previews.</p>
              </div>
            ) : (
              <>
                <div className="h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topTimeChart}
                      layout="vertical"
                      margin={{ left: 8, right: 20, top: 4, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="statsTimeGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#14b8a6" />
                          <stop offset="100%" stopColor="#06b6d4" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border/40" />
                      <XAxis type="number" tick={{ fontSize: 12 }} tickFormatter={(v: number) => `${v}m`} />
                      <YAxis type="category" dataKey="name" width={165} tick={{ fontSize: 12 }} />
                      <Tooltip
                        cursor={{ fill: 'rgba(20, 184, 166, 0.08)' }}
                        content={
                          <AdminChartTooltip
                            valueFormatter={(val) => `${val.toFixed(1)} min`}
                          />
                        }
                      />
                      <Bar dataKey="minutes" name="Reading time" fill="url(#statsTimeGrad)" radius={[0, 12, 12, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button
                    variant="outline"
                    onClick={() => setOpenTab('time')}
                    className="h-9 rounded-2xl border-teal-500/25 bg-teal-500/[0.05] text-xs font-semibold text-teal-700 hover:bg-teal-500/10 dark:text-teal-300"
                  >
                    Open reading-time table →
                  </Button>
                </div>
              </>
            )}
          </AdminPanel>

          <AdminPanel tone="indigo">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-foreground">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.indigo.iconBg}`}>
                    <Eye size={18} />
                  </span>
                  Top resources by views
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Most opened resource files in {rangeLabel}
                </p>
              </div>
              <AdminCardInfo title="Top resources by views">
                <AdminInfoNote lead="Ranks the 10 most-opened files in the selected window.">
                  Open the full table to compare recent views against all-time totals and jump straight to the file on Drive.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            {topViewsChart.length === 0 ? (
              <div className="flex h-72 flex-col items-center justify-center text-sm text-muted-foreground">
                No file views recorded in {rangeLabel}.
              </div>
            ) : (
              <>
                <div className="h-80">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topViewsChart}
                      layout="vertical"
                      margin={{ left: 8, right: 20, top: 4, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="statsViewsGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#6366f1" />
                          <stop offset="100%" stopColor="#8b5cf6" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} className="stroke-border/40" />
                      <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} />
                      <YAxis type="category" dataKey="name" width={165} tick={{ fontSize: 12 }} />
                      <Tooltip
                        cursor={{ fill: 'rgba(99, 102, 241, 0.08)' }}
                        content={<AdminChartTooltip />}
                      />
                      <Bar dataKey="views" name="Views" fill="url(#statsViewsGrad)" radius={[0, 12, 12, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button
                    variant="outline"
                    onClick={() => setOpenTab('views')}
                    className="h-9 rounded-2xl border-indigo-500/25 bg-indigo-500/[0.05] text-xs font-semibold text-indigo-700 hover:bg-indigo-500/10 dark:text-indigo-300"
                  >
                    Open views table →
                  </Button>
                </div>
              </>
            )}
          </AdminPanel>

          <AdminPanel tone="violet" className="xl:col-span-2">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold tracking-tight text-foreground">Activity distribution</h3>
                <p className="mt-1 text-sm text-muted-foreground">Active items per signal in {rangeLabel}</p>
              </div>
              <AdminCardInfo title="Activity distribution">
                <AdminInfoNote lead="Side-by-side count of active files or comments across all five resource signals.">
                  Helps spot whether students are mostly viewing PDFs, reading deeply, rating, commenting, or sharing.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityDistribution} margin={{ left: 0, right: 12, top: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/40" />
                  <XAxis dataKey="label" tick={{ fontSize: 13 }} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(139, 92, 246, 0.08)' }}
                    content={<AdminChartTooltip />}
                  />
                  <Bar dataKey="count" name="Active items" radius={[12, 12, 0, 0]} maxBarSize={68}>
                    {activityDistribution.map((entry) => (
                      <Cell key={entry.key} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </AdminPanel>
        </div>
      )}

      {state?.configured && openTab && (
        <StatsModal tab={openTab} state={state} rangeLabel={rangeLabel} onClose={() => setOpenTab(null)} />
      )}
    </div>
  );
}

export function StatsModal({
  tab,
  state,
  rangeLabel,
  onClose,
}: {
  tab: StatsTab;
  state: Extract<AdminResourceStatsResult, { configured: true }>;
  rangeLabel: string;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const tabMeta = STATS_TABS.find((t) => t.key === tab)!;
  const Icon = tabMeta.icon;
  const toneStyles = ADMIN_TONE_STYLES[tabMeta.tone];

  const [ratingSort, sortRatings] = useSortState<'file' | 'average' | 'count' | 'last'>('last');
  const [commentSort, sortComments] = useSortState<'file' | 'submitted'>('submitted');
  const [viewSort, sortViews] = useSortState<'file' | 'views' | 'allTime' | 'last'>('last');
  const [timeSort, sortTime] = useSortState<'file' | 'total' | 'sessions' | 'avg' | 'last'>('total', {
    textKeys: ['file'],
  });
  const [shareSort, sortShares] = useSortState<'file' | 'shares' | 'last'>('last');

  const q = search.trim().toLowerCase();

  const ratingRows = useMemo(() => {
    const filtered = q
      ? state.ratings.filter(
          (r) => r.fileName.toLowerCase().includes(q) || r.classLabel.toLowerCase().includes(q),
        )
      : state.ratings;
    return sortRows(filtered, ratingSort, {
      file: (r) => r.fileName,
      average: (r) => r.average,
      count: (r) => r.count,
      last: (r) => timeValue(r.lastRatedAt),
    });
  }, [state.ratings, q, ratingSort]);

  const commentRows = useMemo(() => {
    const filtered = q
      ? state.comments.filter(
          (c) =>
            c.fileName.toLowerCase().includes(q) ||
            c.classLabel.toLowerCase().includes(q) ||
            c.body.toLowerCase().includes(q),
        )
      : state.comments;
    return sortRows(filtered, commentSort, {
      file: (c) => c.fileName,
      submitted: (c) => timeValue(c.createdAt),
    });
  }, [state.comments, q, commentSort]);

  const viewRows = useMemo(() => {
    const filtered = q
      ? state.views.filter(
          (v) => v.fileName.toLowerCase().includes(q) || v.classLabel.toLowerCase().includes(q),
        )
      : state.views;
    return sortRows(filtered, viewSort, {
      file: (v) => v.fileName,
      views: (v) => v.viewCount,
      allTime: (v) => v.allTimeViewCount,
      last: (v) => timeValue(v.lastViewedAt, v.lastViewedOn),
    });
  }, [state.views, q, viewSort]);

  const timeRows = useMemo(() => {
    const filtered = q
      ? state.time.filter(
          (t) => t.fileName.toLowerCase().includes(q) || t.classLabel.toLowerCase().includes(q),
        )
      : state.time;
    return sortRows(filtered, timeSort, {
      file: (t) => t.fileName,
      total: (t) => t.activeMs,
      sessions: (t) => t.sessions,
      avg: (t) => t.avgActiveMs,
      last: (t) => timeValue(t.lastActiveAt, t.lastActiveOn),
    });
  }, [state.time, q, timeSort]);

  const shareRows = useMemo(() => {
    const filtered = q
      ? state.shares.filter(
          (s) => s.fileName.toLowerCase().includes(q) || s.classLabel.toLowerCase().includes(q),
        )
      : state.shares;
    return sortRows(filtered, shareSort, {
      file: (s) => s.fileName,
      shares: (s) => s.shareCount,
      last: (s) => timeValue(s.lastSharedAt),
    });
  }, [state.shares, q, shareSort]);

  const activeCount =
    tab === 'ratings'
      ? ratingRows.length
      : tab === 'comments'
        ? commentRows.length
        : tab === 'views'
          ? viewRows.length
          : tab === 'time'
            ? timeRows.length
            : shareRows.length;

  const handleExport = () => {
    if (tab === 'ratings') {
      downloadCsv(
        'resource-ratings',
        ['File', 'Class', 'MD5', 'Average', 'Ratings', 'Last rated', 'Drive URL'],
        ratingRows.map((r) => [r.fileName, r.classLabel, r.md5Checksum ?? '', r.average.toFixed(2), r.count, r.lastRatedAt, r.driveUrl]),
        { rangeLabel },
      );
    } else if (tab === 'comments') {
      downloadCsv(
        'resource-comments',
        ['File', 'Class', 'MD5', 'Comment', 'Submitted', 'Drive URL'],
        commentRows.map((c) => [c.fileName, c.classLabel, c.md5Checksum ?? '', c.body, c.createdAt, c.driveUrl]),
        { rangeLabel },
      );
    } else if (tab === 'views') {
      downloadCsv(
        'resource-views',
        ['File', 'Class', 'MD5', 'Views', 'All time', 'Last viewed', 'Drive URL'],
        viewRows.map((v) => [v.fileName, v.classLabel, v.md5Checksum ?? '', v.viewCount, v.allTimeViewCount, v.lastViewedAt ?? v.lastViewedOn, v.driveUrl]),
        { rangeLabel },
      );
    } else if (tab === 'time') {
      downloadCsv(
        'resource-reading-time',
        ['File', 'Class', 'MD5', 'Total time', 'Total ms', 'Sessions', 'Avg / session', 'Last active', 'Drive URL'],
        timeRows.map((t) => [t.fileName, t.classLabel, t.md5Checksum ?? '', formatDurationMs(t.activeMs), t.activeMs, t.sessions, formatDurationMs(t.avgActiveMs), t.lastActiveAt ?? t.lastActiveOn, t.driveUrl]),
        { rangeLabel },
      );
    } else {
      downloadCsv(
        'resource-shares',
        ['File', 'Class', 'MD5', 'Shares (all time)', 'Last shared', 'Drive URL'],
        shareRows.map((s) => [s.fileName, s.classLabel, s.md5Checksum ?? '', s.shareCount, s.lastSharedAt, s.driveUrl]),
        { rangeLabel: 'all time' },
      );
    }
  };

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tabMeta.label}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/50 px-6 py-5">
          <div className="flex items-center gap-3">
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${toneStyles.iconBg}`}>
              <Icon size={20} />
            </span>
            <div>
              <h3 className="flex flex-wrap items-center gap-2 text-lg font-bold text-foreground">
                {tabMeta.label}
                <span className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${toneStyles.badge}`}>
                  {activeCount.toLocaleString()}
                </span>
              </h3>
              <p className="text-xs text-muted-foreground">Showing activity for {rangeLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-background/80 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-6 py-3">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'comments' ? 'Filter by file, class, or comment…' : 'Filter by file or class…'}
              className="h-9 w-full rounded-2xl border border-border/80 bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-indigo-500/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <ExportCsvButton onClick={handleExport} disabled={activeCount === 0} />
        </div>

        <div className="flex-1 overflow-auto p-6">
          {tab === 'ratings' && (
            ratingRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No ratings match “${search.trim()}”.` : `No ratings in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={ratingSort} onSort={sortRatings} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Average" column="average" sort={ratingSort} onSort={sortRatings} className="text-right" />
                      <SortableHead label="Ratings" column="count" sort={ratingSort} onSort={sortRatings} className="text-right" />
                      <SortableHead label="Last rated" column="last" sort={ratingSort} onSort={sortRatings} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ratingRows.map((r) => (
                      <TableRow key={r.fileId} className="hover:bg-amber-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={r.fileName}>{r.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{r.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={r.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={r.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--amber-ink)]">
                          {r.average.toFixed(1)} / 5
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums">{r.count}</TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground">{formatMomentLabel(r.lastRatedAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'comments' && (
            commentRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No comments match “${search.trim()}”.` : `No comments in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={commentSort} onSort={sortComments} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <TableHead>Comment</TableHead>
                      <SortableHead label="Submitted" column="submitted" sort={commentSort} onSort={sortComments} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {commentRows.map((c) => (
                      <TableRow key={c.id} className="hover:bg-sky-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5 align-top">
                          <div className="truncate font-medium text-foreground" title={c.fileName}>{c.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{c.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5 align-top"><Md5CopyCell md5={c.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5 align-top">
                          <a href={c.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="max-w-sm whitespace-pre-wrap break-words py-2.5 text-sm">{c.body}</TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right align-top text-xs text-muted-foreground">{formatMomentLabel(c.createdAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'views' && (
            viewRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No views match “${search.trim()}”.` : `No views in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={viewSort} onSort={sortViews} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Views" column="views" sort={viewSort} onSort={sortViews} className="text-right" />
                      <SortableHead label="All time" column="allTime" sort={viewSort} onSort={sortViews} className="text-right" />
                      <SortableHead label="Last viewed" column="last" sort={viewSort} onSort={sortViews} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewRows.map((v) => (
                      <TableRow key={v.fileId} className="hover:bg-indigo-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={v.fileName}>{v.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{v.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={v.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={v.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-primary">
                          {v.viewCount.toLocaleString()}
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums text-muted-foreground">{v.allTimeViewCount.toLocaleString()}</TableCell>
                        <TableCell
                          className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground"
                          title={v.lastViewedAt ? `Exact view time (${SITE_TIMEZONE_LABEL})` : 'Day only — no timestamp recorded'}
                        >
                          {v.lastViewedAt ? formatMomentLabel(v.lastViewedAt) : `${formatDayLabel(v.lastViewedOn)} (day)`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'time' && (
            timeRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No reading time rows match “${search.trim()}”.` : `No reading time recorded in ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={timeSort} onSort={sortTime} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Total time" column="total" sort={timeSort} onSort={sortTime} className="text-right" />
                      <SortableHead label="Sessions" column="sessions" sort={timeSort} onSort={sortTime} className="text-right" />
                      <SortableHead label="Avg / session" column="avg" sort={timeSort} onSort={sortTime} className="text-right" />
                      <SortableHead label="Last active" column="last" sort={timeSort} onSort={sortTime} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {timeRows.map((t) => (
                      <TableRow key={t.fileId} className="hover:bg-teal-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={t.fileName}>{t.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{t.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={t.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={t.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--teal-ink)]">
                          {formatDurationMs(t.activeMs)}
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums">{t.sessions.toLocaleString()}</TableCell>
                        <TableCell className="py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                          {formatDurationMs(t.avgActiveMs)}
                        </TableCell>
                        <TableCell
                          className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground"
                          title={t.lastActiveAt ? `Exact active time (${SITE_TIMEZONE_LABEL})` : 'Day only — no timestamp recorded'}
                        >
                          {t.lastActiveAt ? formatMomentLabel(t.lastActiveAt) : `${formatDayLabel(t.lastActiveOn)} (day)`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}

          {tab === 'shares' && (
            shareRows.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {q ? `No shares match “${search.trim()}”.` : `No shares in the ${rangeLabel}.`}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/80">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-muted">
                    <TableRow>
                      <SortableHead label="File" column="file" sort={shareSort} onSort={sortShares} />
                      <TableHead>MD5</TableHead>
                      <TableHead>Link</TableHead>
                      <SortableHead label="Shares (all time)" column="shares" sort={shareSort} onSort={sortShares} className="text-right" />
                      <SortableHead label="Last shared" column="last" sort={shareSort} onSort={sortShares} className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shareRows.map((s) => (
                      <TableRow key={s.fileId} className="hover:bg-violet-500/[0.04]">
                        <TableCell className="max-w-xs py-2.5">
                          <div className="truncate font-medium text-foreground" title={s.fileName}>{s.fileName}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">{s.classLabel}</div>
                        </TableCell>
                        <TableCell className="py-2.5"><Md5CopyCell md5={s.md5Checksum} /></TableCell>
                        <TableCell className="py-2.5">
                          <a href={s.driveUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline">
                            Open <ExternalLink size={12} />
                          </a>
                        </TableCell>
                        <TableCell className="py-2.5 text-right font-mono font-semibold tabular-nums text-[var(--purple-ink)]">
                          {s.shareCount.toLocaleString()}
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right text-xs text-muted-foreground">{formatMomentLabel(s.lastSharedAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : null;
}

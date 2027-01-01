import { BookOpen, GraduationCap, Search as SearchIcon, X } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { ClassSubjectAnalytics } from '@/lib/analytics-breakdown';
import { formatDurationMs } from '@/lib/engagement-metrics';
import {
  AdminChartTooltip,
  AdminPanel,
  ExportCsvButton,
  downloadCsv,
} from './admin-ui';
import { AnalyticsExportMenu } from './export-menu';
import { AdminCardInfo, AdminInfoNote } from './info-popover';

const CLASS_COLORS: Record<string, string> = {
  'icse-9': '#3b66f5',
  'icse-10': '#228b5d',
  'isc-11': '#7c4dcc',
  'isc-12': '#c98a1c',
};

const SUBJECT_PALETTE = [
  '#3b66f5',
  '#228b5d',
  '#7c4dcc',
  '#c98a1c',
  '#1e8a8a',
  '#c94a58',
];

type SortKey = 'views' | 'resourceViews' | 'readTime' | 'name';

function formatShortMinutes(ms: number): number {
  if (ms <= 0) return 0;
  return Math.round((ms / 1000) * 10) / 10;
}

/** Compact class & subject visual strip shown in Summary Analytics. */
export const ClassSubjectSummaryRow = memo(function ClassSubjectSummaryRow({
  breakdown,
  rangeLabel,
}: {
  breakdown: ClassSubjectAnalytics;
  rangeLabel: string;
}) {
  const classChartData = useMemo(
    () =>
      breakdown.byClass.map((c) => ({
        name: c.shortLabel,
        slug: c.classSlug,
        pageViews: c.pageViews,
        resourceViews: c.resourceViews,
        totalTimeSec: formatShortMinutes(c.activeMs + c.resourceTimeMs),
      })),
    [breakdown.byClass],
  );

  const topSubjectsData = useMemo(
    () =>
      breakdown.bySubject.slice(0, 8).map((s) => ({
        name: s.subjectLabel.length > 18 ? `${s.subjectLabel.slice(0, 17)}…` : s.subjectLabel,
        fullName: s.subjectLabel,
        views: s.pageViews + s.resourceViews,
        pageViews: s.pageViews,
        resourceViews: s.resourceViews,
      })),
    [breakdown.bySubject],
  );

  const hasAnyClassData = breakdown.byClass.some(
    (c) => c.pageViews > 0 || c.resourceViews > 0 || c.activeMs > 0 || c.resourceTimeMs > 0,
  );

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <AdminPanel tone="indigo">
        <div className="mb-4 flex items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <GraduationCap size={17} className="text-primary" />
              By class — {rangeLabel}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Class hub &amp; subject page views alongside opened resource files
            </p>
          </div>
          <div className="flex items-center gap-2">
            <AnalyticsExportMenu
              title="Class Breakdown"
              rangeLabel={rangeLabel}
              label="Export classes"
              iconOnly
              includeIndex={false}
              exportMeta={{
                reportType: 'Class Tops & Summary Breakdown',
                analyticRange: rangeLabel,
                dataSources: ['Page Views', 'Resource Stats', 'Doxxmarks Exits'],
              }}
              getSections={() => [
                {
                  id: 'by-class',
                  title: 'Class-Sorted Analytics',
                  subtitle: `ICSE 9, ICSE 10, ISC 11, and ISC 12 ranked by combined page and resource views (${rangeLabel}).`,
                  accent: [59, 102, 245],
                  charts: [
                    {
                      type: 'bar',
                      title: 'Combined views by class (Page + Resource)',
                      items: breakdown.byClass.map((c, idx) => ({
                        label: c.classLabel,
                        value: c.pageViews + c.resourceViews,
                        displayValue: `${(c.pageViews + c.resourceViews).toLocaleString()} (${c.pageViews} pg | ${c.resourceViews} file)`,
                        color: (
                          [
                            [59, 102, 245],
                            [34, 139, 93],
                            [124, 77, 204],
                            [201, 138, 28],
                          ] as const
                        )[idx % 4] as [number, number, number],
                      })),
                    },
                    {
                      type: 'bar',
                      title: 'Total active reading time by class',
                      items: [...breakdown.byClass]
                        .sort((a, b) => b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs))
                        .map((c) => ({
                          label: c.classLabel,
                          value: c.activeMs + c.resourceTimeMs,
                          displayValue: formatDurationMs(c.activeMs + c.resourceTimeMs),
                          color: [30, 138, 138] as [number, number, number],
                        })),
                    },
                  ],
                  headers: ['Class', 'Page Views', 'Resource Views', 'Total Time', 'Doxx Exits'],
                  rows: breakdown.byClass.map((c) => [
                    c.classLabel,
                    c.pageViews,
                    c.resourceViews,
                    formatDurationMs(c.activeMs + c.resourceTimeMs),
                    c.doxxClicks,
                  ]),
                },
              ]}
            />
            <AdminCardInfo title="Analytics by class">
              <AdminInfoNote lead="Combines route views and resource activity.">
                Counts every /classes/* page view plus file views attributed to ICSE 9, ICSE 10, ISC 11, and ISC 12.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>
        {!hasAnyClassData ? (
          <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            No class activity recorded for this window yet.
          </p>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              <BarChart data={classChartData} margin={{ top: 8, right: 10, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                <Bar dataKey="pageViews" name="Page views" fill="#3b66f5" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
                <Bar dataKey="resourceViews" name="Resource views" fill="#228b5d" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </AdminPanel>

      <AdminPanel tone="teal">
        <div className="mb-4 flex items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <BookOpen size={17} className="text-[var(--teal-ink)]" />
              Top subjects — {rangeLabel}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Highest-demand subjects across page visits and resource opens
            </p>
          </div>
          <div className="flex items-center gap-2">
            <AnalyticsExportMenu
              title="Subjects Breakdown"
              rangeLabel={rangeLabel}
              label="Export subjects"
              iconOnly
              includeIndex={false}
              exportMeta={{
                reportType: 'Subjects Summary Breakdown',
                analyticRange: rangeLabel,
                dataSources: ['Page Views', 'Resource Stats', 'Doxxmarks Exits'],
              }}
              getSections={() => [
                {
                  id: 'subjects',
                  title: 'Subject-Sorted Analytics',
                  subtitle: `All subjects ranked by combined page and resource views (${rangeLabel}).`,
                  accent: [34, 139, 93],
                  charts:
                    breakdown.bySubject.length > 0
                      ? [
                          {
                            type: 'bar',
                            title: 'Top subjects by combined views',
                            items: breakdown.bySubject.slice(0, 12).map((s, idx) => ({
                              label: s.subjectLabel,
                              value: s.pageViews + s.resourceViews,
                              displayValue: `${(s.pageViews + s.resourceViews).toLocaleString()} (${s.pageViews} pg | ${s.resourceViews} file)`,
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
                  headers: ['Subject', 'Page Views', 'Resource Views', 'Total Time', 'Doxx Exits'],
                  rows: breakdown.bySubject.map((s) => [
                    s.subjectLabel,
                    s.pageViews,
                    s.resourceViews,
                    formatDurationMs(s.activeMs + s.resourceTimeMs),
                    s.doxxClicks,
                  ]),
                },
              ]}
            />
            <AdminCardInfo title="Top subjects">
              <AdminInfoNote lead="Ranked by combined page views and resource views.">
                Switch to Full Detailed to inspect all subjects, reading times, ratings, and filter subjects by class.
              </AdminInfoNote>
            </AdminCardInfo>
          </div>
        </div>
        {topSubjectsData.length === 0 ? (
          <p className="flex h-64 items-center justify-center text-sm text-muted-foreground">
            No subject activity recorded for this window yet.
          </p>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              <BarChart
                data={topSubjectsData}
                layout="vertical"
                margin={{ top: 4, right: 18, left: 4, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/50" />
                <XAxis type="number" tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={126} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip />} />
                <Bar dataKey="views" name="Combined views" radius={[0, 6, 6, 0]} barSize={18} isAnimationActive={false}>
                  {topSubjectsData.map((entry, idx) => (
                    <Cell key={entry.fullName} fill={SUBJECT_PALETTE[idx % SUBJECT_PALETTE.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </AdminPanel>
    </div>
  );
});

/** Complete Class-sorted and Subject-sorted analytics panel for Full Detailed mode. */
export const ClassSubjectDetailedPanel = memo(function ClassSubjectDetailedPanel({
  breakdown,
  rangeLabel,
}: {
  breakdown: ClassSubjectAnalytics;
  rangeLabel: string;
}) {
  const [sortKey, setSortKey] = useState<SortKey>('views');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [subjectQuery, setSubjectQuery] = useState('');
  const [showAllSubjects, setShowAllSubjects] = useState(false);

  const activeClassLabel = useMemo(
    () =>
      classFilter === 'all'
        ? 'All classes'
        : breakdown.byClass.find((c) => c.classSlug === classFilter)?.shortLabel ?? classFilter,
    [classFilter, breakdown.byClass],
  );

  const sortedClasses = useMemo(() => {
    const copy = [...breakdown.byClass];
    if (sortKey === 'name') {
      copy.sort((a, b) => a.classLabel.localeCompare(b.classLabel));
    } else if (sortKey === 'resourceViews') {
      copy.sort((a, b) => b.resourceViews - a.resourceViews || b.pageViews - a.pageViews);
    } else if (sortKey === 'readTime') {
      copy.sort(
        (a, b) =>
          b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs) ||
          b.pageViews - a.pageViews,
      );
    } else {
      copy.sort(
        (a, b) =>
          b.pageViews + b.resourceViews - (a.pageViews + a.resourceViews) ||
          b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs),
      );
    }
    return copy;
  }, [breakdown.byClass, sortKey]);

  const filteredAndSortedSubjects = useMemo(() => {
    const q = subjectQuery.trim().toLowerCase();

    // When a specific class is selected, derive subject rows strictly from
    // breakdown.matrix so charts and tables show ONLY that class's metrics
    // rather than aggregated totals across all classes.
    const baseList =
      classFilter === 'all'
        ? breakdown.bySubject.map((s) => ({
            subjectSlug: s.subjectSlug,
            subjectLabel: s.subjectLabel,
            pageViews: s.pageViews,
            d1Views: s.d1Views,
            rumVisits: s.rumVisits,
            activeMs: s.activeMs,
            avgScrollPct: s.avgScrollPct,
            bounceRatePct: s.bounceRatePct,
            resourceViews: s.resourceViews,
            resourceTimeMs: s.resourceTimeMs,
            resourceAvgRating: s.resourceAvgRating,
            resourceRatingsCount: s.resourceRatingsCount,
            resourceComments: s.resourceComments,
            resourceShares: s.resourceShares,
            doxxClicks: s.doxxClicks,
          }))
        : breakdown.matrix
            .filter((m) => m.classSlug === classFilter)
            .map((m) => ({
              subjectSlug: m.subjectSlug,
              subjectLabel: m.subjectLabel,
              pageViews: m.pageViews,
              d1Views: m.d1Views,
              rumVisits: m.rumVisits,
              activeMs: m.activeMs,
              avgScrollPct: m.avgScrollPct,
              bounceRatePct: m.bounceRatePct,
              resourceViews: m.resourceViews,
              resourceTimeMs: m.resourceTimeMs,
              resourceAvgRating: m.resourceAvgRating,
              resourceRatingsCount: m.resourceRatingsCount,
              resourceComments: m.resourceComments,
              resourceShares: m.resourceShares,
              doxxClicks: m.doxxClicks,
            }));

    const list = baseList.filter((s) => {
      if (q && !s.subjectLabel.toLowerCase().includes(q)) return false;
      return true;
    });

    const copy = [...list];
    if (sortKey === 'name') {
      copy.sort((a, b) => a.subjectLabel.localeCompare(b.subjectLabel));
    } else if (sortKey === 'resourceViews') {
      copy.sort((a, b) => b.resourceViews - a.resourceViews || b.pageViews - a.pageViews);
    } else if (sortKey === 'readTime') {
      copy.sort(
        (a, b) =>
          b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs) ||
          b.pageViews - a.pageViews,
      );
    } else {
      copy.sort(
        (a, b) =>
          b.pageViews + b.resourceViews - (a.pageViews + a.resourceViews) ||
          b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs),
      );
    }
    return copy;
  }, [breakdown.bySubject, breakdown.matrix, classFilter, subjectQuery, sortKey]);

  const classViewsChart = useMemo(
    () =>
      sortedClasses.map((c) => ({
        name: c.shortLabel,
        slug: c.classSlug,
        pageViews: c.pageViews,
        resourceViews: c.resourceViews,
        doxxClicks: c.doxxClicks,
      })),
    [sortedClasses],
  );

  const classTimeChart = useMemo(
    () =>
      sortedClasses.map((c) => ({
        name: c.shortLabel,
        slug: c.classSlug,
        pageTimeSec: formatShortMinutes(c.activeMs),
        resourceTimeSec: formatShortMinutes(c.resourceTimeMs),
      })),
    [sortedClasses],
  );

  const subjectChartData = useMemo(
    () =>
      filteredAndSortedSubjects.slice(0, 14).map((s) => ({
        name: s.subjectLabel.length > 20 ? `${s.subjectLabel.slice(0, 19)}…` : s.subjectLabel,
        fullName: s.subjectLabel,
        pageViews: s.pageViews,
        resourceViews: s.resourceViews,
        totalTimeSec: formatShortMinutes(s.activeMs + s.resourceTimeMs),
      })),
    [filteredAndSortedSubjects],
  );

  function exportSubjectsCsv() {
    const scopeSuffix = classFilter === 'all' ? 'all-classes' : classFilter;
    downloadCsv(
      `subject-analytics-${scopeSuffix}`,
      [
        'Subject',
        'Page Views',
        'D1 Views',
        'RUM Visits',
        'Page Active ms',
        'Avg Scroll %',
        'Bounce %',
        'Resource Views',
        'Resource Time ms',
        'Avg Rating',
        'Ratings Count',
        'Comments',
        'Shares',
        'Doxxmarks Exits',
      ],
      filteredAndSortedSubjects.map((s) => [
        s.subjectLabel,
        s.pageViews,
        s.d1Views,
        s.rumVisits,
        s.activeMs,
        s.avgScrollPct ?? '',
        s.bounceRatePct ?? '',
        s.resourceViews,
        s.resourceTimeMs,
        s.resourceAvgRating ?? '',
        s.resourceRatingsCount,
        s.resourceComments,
        s.resourceShares,
        s.doxxClicks,
      ]),
      { rangeLabel },
    );
  }

  return (
    <AdminPanel tone="sky" className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <GraduationCap size={19} className="text-primary" />
            Class &amp; subject analytics — {rangeLabel}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Unified class-sorted and subject-sorted charts combining page traffic, reading time, resource views, ratings, shares, comments, and Doxxmarks exits.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-muted p-1" role="group" aria-label="Sort class and subject analytics">
            {(
              [
                ['views', 'Views'],
                ['resourceViews', 'Files'],
                ['readTime', 'Read time'],
                ['name', 'A–Z'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortKey(key)}
                aria-pressed={sortKey === key}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  sortKey === key ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <AnalyticsExportMenu
            title="Class & Subject Analytics"
            rangeLabel={rangeLabel}
            label="Export section"
            includeIndex={false}
            exportMeta={() => ({
              reportType: `Class & Subject Analytics (${activeClassLabel})`,
              analyticRange: rangeLabel,
              dataSources: ['Class Hubs', 'Subject Pages', 'Resource Stats', 'Doxxmarks Exits'],
            })}
            getSections={() => [
              {
                id: 'by-class',
                title: 'Class-Sorted Analytics',
                subtitle: `Complete breakdown across ICSE 9, ICSE 10, ISC 11, and ISC 12 (${rangeLabel}).`,
                accent: [59, 102, 245],
                charts: [
                  {
                    type: 'bar',
                    title: 'Class tops by combined views (Page + Resource)',
                    items: sortedClasses.map((c, idx) => ({
                      label: c.classLabel,
                      value: c.pageViews + c.resourceViews,
                      displayValue: `${(c.pageViews + c.resourceViews).toLocaleString()} (${c.pageViews} pg | ${c.resourceViews} file)`,
                      color: (
                        [
                          [59, 102, 245],
                          [34, 139, 93],
                          [124, 77, 204],
                          [201, 138, 28],
                        ] as const
                      )[idx % 4] as [number, number, number],
                    })),
                  },
                  {
                    type: 'bar',
                    title: 'Total active reading time by class (Page + File)',
                    items: [...sortedClasses]
                      .sort((a, b) => b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs))
                      .map((c) => ({
                        label: c.classLabel,
                        value: c.activeMs + c.resourceTimeMs,
                        displayValue: formatDurationMs(c.activeMs + c.resourceTimeMs),
                        color: [30, 138, 138] as [number, number, number],
                      })),
                  },
                ],
                headers: ['Class', 'Page Views', 'D1', 'RUM', 'Page Time', 'Scroll %', 'Bounce %', 'Res. Views', 'Res. Time', 'Rating', 'Comments', 'Shares', 'Exits'],
                rows: sortedClasses.map((c) => [
                  c.classLabel,
                  c.pageViews,
                  c.d1Views,
                  c.rumVisits,
                  formatDurationMs(c.activeMs),
                  c.avgScrollPct !== null ? `${c.avgScrollPct.toFixed(0)}%` : '—',
                  c.bounceRatePct !== null ? `${c.bounceRatePct.toFixed(0)}%` : '—',
                  c.resourceViews,
                  formatDurationMs(c.resourceTimeMs),
                  c.resourceAvgRating !== null ? `${c.resourceAvgRating.toFixed(2)} (${c.resourceRatingsCount})` : '—',
                  c.resourceComments,
                  c.resourceShares,
                  c.doxxClicks,
                ]),
              },
              {
                id: 'by-subject',
                title: `Subject-Sorted Analytics (${activeClassLabel})`,
                subtitle: `All subjects (${filteredAndSortedSubjects.length}) sorted by ${sortKey}${subjectQuery.trim() ? ` matching "${subjectQuery.trim()}"` : ''}.`,
                accent: [34, 139, 93],
                charts:
                  filteredAndSortedSubjects.length > 0
                    ? [
                        {
                          type: 'bar',
                          title: `Top subjects in ${activeClassLabel}`,
                          items: filteredAndSortedSubjects.slice(0, 14).map((s, idx) => ({
                            label: s.subjectLabel,
                            value:
                              sortKey === 'readTime'
                                ? s.activeMs + s.resourceTimeMs
                                : sortKey === 'resourceViews'
                                  ? s.resourceViews
                                  : s.pageViews + s.resourceViews,
                            displayValue:
                              sortKey === 'readTime'
                                ? formatDurationMs(s.activeMs + s.resourceTimeMs)
                                : `${(s.pageViews + s.resourceViews).toLocaleString()} (${s.pageViews} pg | ${s.resourceViews} file)`,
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
                headers: ['Subject', 'Page Views', 'Page Time', 'Res. Views', 'Res. Time', 'Rating', 'Comments', 'Shares', 'Exits'],
                rows: filteredAndSortedSubjects.map((s) => [
                  s.subjectLabel,
                  s.pageViews,
                  formatDurationMs(s.activeMs),
                  s.resourceViews,
                  formatDurationMs(s.resourceTimeMs),
                  s.resourceAvgRating !== null ? `${s.resourceAvgRating.toFixed(2)} (${s.resourceRatingsCount})` : '—',
                  s.resourceComments,
                  s.resourceShares,
                  s.doxxClicks,
                ]),
              },
            ]}
          />
          <AdminCardInfo title="Class & subject analytics">
            <AdminInfoNote lead="Two complementary data streams side by side.">
              Page views &amp; page time come from route analytics (/classes/* and /timetables/*). Resource views, reading time, ratings, comments, and shares come from individual Drive files indexed in that class/subject.
            </AdminInfoNote>
            <AdminInfoNote lead="Unattributed resource files">
              {breakdown.totals.unattributedResourceViews > 0
                ? `${breakdown.totals.unattributedResourceViews.toLocaleString()} resource views belonged to orphaned/legacy file IDs outside the current curriculum catalogue.`
                : 'All recorded resource views in this window matched a known class in the catalogue.'}
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {/* Row 1: Class Charts (Views & Reading Time) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-background p-4">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">Class volume comparison</p>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {breakdown.totals.classPageViews.toLocaleString()} page · {breakdown.totals.resourceViews.toLocaleString()} files
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              <BarChart data={classViewsChart} margin={{ top: 6, right: 10, left: 0, bottom: 2 }}>
                <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                <Bar dataKey="pageViews" name="Page views" fill="#3b66f5" radius={[6, 6, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                <Bar dataKey="resourceViews" name="Resource views" fill="#228b5d" radius={[6, 6, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                <Bar dataKey="doxxClicks" name="Doxxmarks exits" fill="#c94a58" radius={[6, 6, 0, 0]} maxBarSize={28} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-background p-4">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">Active reading time by class (s)</p>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {formatDurationMs(breakdown.totals.resourceTimeMs)} resource study
            </span>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%" debounce={120}>
              <BarChart data={classTimeChart} margin={{ top: 6, right: 10, left: 0, bottom: 2 }}>
                <CartesianGrid strokeDasharray="4 4" vertical={false} className="stroke-border/50" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12 }} tickFormatter={(v: number) => `${v}s`} axisLine={false} tickLine={false} />
                <Tooltip content={<AdminChartTooltip valueFormatter={(v) => formatDurationMs(v * 1000)} />} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                <Bar dataKey="pageTimeSec" name="Page active (s)" fill="#7c4dcc" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
                <Bar dataKey="resourceTimeSec" name="PDF/File reading (s)" fill="#c98a1c" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 2: Complete Class-Sorted Table */}
      <div className="overflow-x-auto rounded-xl border border-border bg-background">
        <div className="flex items-center justify-between border-b border-border bg-muted px-4 py-2.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            All classes breakdown (4)
          </span>
          <span className="text-xs text-muted-foreground">Sorted by {sortKey}</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="px-4 py-2.5 text-xs">Class</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs">Page views</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs text-[var(--green-ink)]">D1</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs text-[var(--purple-ink)]">RUM</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs">Page time</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs">Scroll</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs">Bounce</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs text-primary">Res. views</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs text-[var(--amber-ink)]">Res. time</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs">Rating</TableHead>
              <TableHead className="px-3 py-2.5 text-right text-xs">C / S / Exits</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedClasses.map((c) => (
              <TableRow key={c.classSlug} className="hover:bg-muted/50">
                <TableCell className="px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: CLASS_COLORS[c.classSlug] ?? '#3b66f5' }}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-foreground">{c.classLabel}</span>
                    <span className="text-xs text-muted-foreground">· {c.sharePct.toFixed(0)}%</span>
                  </div>
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-sm font-semibold tabular-nums">
                  {c.pageViews.toLocaleString()}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[var(--green-ink)]">
                  {c.d1Views.toLocaleString()}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[var(--purple-ink)]">
                  {c.rumVisits.toLocaleString()}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {c.activeMs > 0 ? formatDurationMs(c.activeMs) : '—'}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {c.avgScrollPct !== null ? `${c.avgScrollPct.toFixed(0)}%` : '—'}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {c.bounceRatePct !== null ? `${c.bounceRatePct.toFixed(0)}%` : '—'}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-sm font-semibold tabular-nums text-primary">
                  {c.resourceViews.toLocaleString()}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[var(--amber-ink)]">
                  {c.resourceTimeMs > 0 ? formatDurationMs(c.resourceTimeMs) : '—'}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {c.resourceAvgRating !== null ? `${c.resourceAvgRating.toFixed(2)} (${c.resourceRatingsCount})` : '—'}
                </TableCell>
                <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {c.resourceComments} / {c.resourceShares} / {c.doxxClicks}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Row 3: Subject filter toolbar + Horizontal bar chart + Subject-only Table */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-border bg-muted p-1" role="group" aria-label="Filter subjects by class">
              {(
                [
                  ['all', 'All classes'],
                  ['icse-9', 'ICSE 9'],
                  ['icse-10', 'ICSE 10'],
                  ['isc-11', 'ISC 11'],
                  ['isc-12', 'ISC 12'],
                ] as const
              ).map(([slug, label]) => (
                <button
                  key={slug}
                  type="button"
                  onClick={() => setClassFilter(slug)}
                  aria-pressed={classFilter === slug}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    classFilter === slug ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {(classFilter !== 'all' || subjectQuery.trim()) && (
              <span className="text-xs text-muted-foreground">
                Showing {filteredAndSortedSubjects.length} subject{filteredAndSortedSubjects.length === 1 ? '' : 's'} for{' '}
                <strong className="font-medium text-foreground">{activeClassLabel}</strong>
                {subjectQuery.trim() ? ` matching "${subjectQuery.trim()}"` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-52">
              <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                data-admin-search="true"
                value={subjectQuery}
                onChange={(e) => setSubjectQuery(e.target.value)}
                placeholder="Filter subjects… (/)"
                className="h-9 rounded-lg border-border pl-8 pr-8 text-xs"
              />
              {subjectQuery && (
                <button
                  type="button"
                  onClick={() => setSubjectQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Clear subject filter"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <ExportCsvButton
              onClick={exportSubjectsCsv}
              disabled={filteredAndSortedSubjects.length === 0}
            />
          </div>
        </div>

        {/* Subject Chart */}
        {subjectChartData.length > 0 && (
          <div className="rounded-xl border border-border bg-background p-4">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">
                {sortKey === 'readTime' ? 'Top subjects by reading time (s)' : 'Top subjects by page & resource views'}
                {classFilter !== 'all' ? ` — ${activeClassLabel}` : ''}
              </p>
              <span className="text-xs text-muted-foreground">
                Showing top {subjectChartData.length} of {filteredAndSortedSubjects.length}
              </span>
            </div>
            <div style={{ height: Math.max(220, subjectChartData.length * 28) }}>
              <ResponsiveContainer width="100%" height="100%" debounce={120}>
                <BarChart
                  data={subjectChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 6, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="4 4" horizontal={false} className="stroke-border/50" />
                  <XAxis
                    type="number"
                    domain={[0, (dataMax: number) => Math.max(1, dataMax)]}
                    tick={{ fontSize: 11 }}
                    allowDecimals={false}
                    tickFormatter={(v: number) => (sortKey === 'readTime' ? `${v}s` : String(v))}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis type="category" dataKey="name" width={144} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={
                      <AdminChartTooltip
                        valueFormatter={(val, name) =>
                          name.includes('(s)') ? formatDurationMs(val * 1000) : val.toLocaleString()
                        }
                      />
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
                  {sortKey === 'readTime' && (
                    <Bar key="totalTimeSec" dataKey="totalTimeSec" name="Total time (s)" fill="#7c4dcc" radius={[0, 6, 6, 0]} barSize={16} isAnimationActive={false} />
                  )}
                  {sortKey !== 'readTime' && (
                    <Bar key="pageViews" dataKey="pageViews" name="Page views" stackId="s" fill="#3b66f5" barSize={16} isAnimationActive={false} />
                  )}
                  {sortKey !== 'readTime' && (
                    <Bar key="resourceViews" dataKey="resourceViews" name="Resource views" stackId="s" fill="#228b5d" radius={[0, 6, 6, 0]} barSize={16} isAnimationActive={false} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Subject-Only Table (unmerged) */}
        {filteredAndSortedSubjects.length === 0 ? (
          <p className="rounded-xl border border-border bg-background py-10 text-center text-sm text-muted-foreground">
            No subject activity matches this filter.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-background">
            <div className="flex items-center justify-between border-b border-border bg-muted px-4 py-2.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                All subjects breakdown ({filteredAndSortedSubjects.length}){classFilter !== 'all' ? ` · ${activeClassLabel}` : ''}
              </span>
              <span className="text-xs text-muted-foreground">Sorted by {sortKey}</span>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="px-4 py-2.5 text-xs">Subject</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs">Page views</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs">Page time</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs">Scroll / Bounce</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs text-primary">Res. views</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs text-[var(--amber-ink)]">Res. time</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs">Rating</TableHead>
                  <TableHead className="px-3 py-2.5 text-right text-xs">C / S / Exits</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(showAllSubjects
                  ? filteredAndSortedSubjects
                  : filteredAndSortedSubjects.slice(0, 8)
                ).map((s) => (
                  <TableRow key={`${classFilter}:${s.subjectSlug}`} className="hover:bg-muted/50">
                    <TableCell className="px-4 py-2.5 font-medium text-foreground">
                      {s.subjectLabel}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-sm font-semibold tabular-nums">
                      {s.pageViews.toLocaleString()}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {s.activeMs > 0 ? formatDurationMs(s.activeMs) : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {s.avgScrollPct !== null ? `${s.avgScrollPct.toFixed(0)}%` : '—'} /{' '}
                      {s.bounceRatePct !== null ? `${s.bounceRatePct.toFixed(0)}%` : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-sm font-semibold tabular-nums text-primary">
                      {s.resourceViews.toLocaleString()}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[var(--amber-ink)]">
                      {s.resourceTimeMs > 0 ? formatDurationMs(s.resourceTimeMs) : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {s.resourceAvgRating !== null ? `${s.resourceAvgRating.toFixed(2)} (${s.resourceRatingsCount})` : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {s.resourceComments} / {s.resourceShares} / {s.doxxClicks}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {filteredAndSortedSubjects.length > 8 && (
              <div className="flex justify-center border-t border-border py-2.5">
                <button
                  type="button"
                  onClick={() => setShowAllSubjects((prev) => !prev)}
                  className="rounded-lg border border-border bg-card px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {showAllSubjects
                    ? 'Show top 8 subjects'
                    : `View more (${filteredAndSortedSubjects.length - 8} more)`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </AdminPanel>
  );
});

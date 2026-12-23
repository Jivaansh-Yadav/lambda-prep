import { ArrowDown, ArrowUp, ArrowUpDown, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { MergedPageRow } from '@/lib/analytics-merge';
import { formatDurationMs } from '@/lib/engagement-metrics';
import { CopyButton, ExportCsvButton, downloadCsv } from './admin-ui';

type SortKey =
  | 'mergedViews'
  | 'd1Views'
  | 'rumVisits'
  | 'totalActiveMs'
  | 'avgActiveMs'
  | 'avgScrollPct'
  | 'bounceRatePct'
  | 'entrySessions'
  | 'resourceOpens'
  | 'searches'
  | 'outboundClicks'
  | 'path';

type QuickFilter = 'all' | 'deep' | 'highBounce' | 'actions' | 'bothSources';

function ScrollBar({ value, tone = 'indigo' }: { value: number | null; tone?: 'indigo' | 'teal' }) {
  if (value === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  const pct = Math.max(0, Math.min(100, value));
  const barClass =
    tone === 'teal'
      ? 'bg-gradient-to-r from-teal-500 to-cyan-500 dark:from-teal-400 dark:to-cyan-400'
      : 'bg-gradient-to-r from-indigo-500 to-violet-500 dark:from-indigo-400 dark:to-violet-400';
  return (
    <div className="flex items-center justify-end gap-2.5">
      <div className="h-2 w-20 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-10 text-right font-mono text-xs font-medium tabular-nums sm:text-[13px]">
        {Math.round(pct)}%
      </span>
    </div>
  );
}

/** Compact, jargon-free top-pages table shown in Summary mode (top 10 routes). */
export function SummaryTopPagesTable({
  pages,
  limit = 10,
}: {
  pages: MergedPageRow[];
  limit?: number;
}) {
  const top = pages.slice(0, limit);
  const maxViews = Math.max(1, ...top.map((r) => r.mergedViews));

  if (top.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No page-level views recorded yet for this window.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-border/70">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="px-4 py-3 text-xs font-semibold uppercase tracking-wide">Page</TableHead>
              <TableHead className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide">Views</TableHead>
              <TableHead className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide">Avg read time</TableHead>
              <TableHead className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide">Scroll depth</TableHead>
              <TableHead className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide">Bounce</TableHead>
              <TableHead className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {top.map((row) => {
              const actions = row.resourceOpens + row.searches + row.outboundClicks;
              const viewPct = Math.max(4, Math.round((row.mergedViews / maxViews) * 100));
              return (
                <TableRow
                  key={row.path}
                  className="transition-colors hover:bg-indigo-500/[0.04] dark:hover:bg-indigo-400/[0.06]"
                >
                  <TableCell className="max-w-[320px] px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-sm font-medium text-foreground" title={row.path}>
                          {row.path}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                          <span>{row.sectionLabel}</span>
                          <span className="h-1 w-16 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                            <span
                              className="block h-full rounded-full bg-indigo-500/70"
                              style={{ width: `${viewPct}%` }}
                            />
                          </span>
                        </div>
                      </div>
                      <CopyButton value={row.path} label={`Copy ${row.path}`} iconOnly />
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right font-mono text-sm font-semibold tabular-nums text-foreground">
                    {row.mergedViews.toLocaleString()}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right font-mono text-sm tabular-nums text-teal-600 dark:text-teal-400">
                    {row.avgActiveMs > 0 ? formatDurationMs(row.avgActiveMs) : '—'}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right">
                    <ScrollBar value={row.avgScrollPct} tone="teal" />
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                    {row.bounceRatePct !== null ? `${row.bounceRatePct.toFixed(0)}%` : '—'}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right font-mono text-sm tabular-nums text-foreground">
                    {actions > 0 ? actions.toLocaleString() : '—'}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

/** Full searchable, filterable, sortable, exportable route matrix for Full Detailed mode. */
export function DetailedPagesMatrix({
  pages,
  searchQuery,
  onSearchQueryChange,
  sectionFilter,
  onSectionFilterChange,
}: {
  pages: MergedPageRow[];
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  sectionFilter: string;
  onSectionFilterChange: (value: string) => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>('mergedViews');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [showAll, setShowAll] = useState(false);

  const sectionOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of pages) {
      map.set(p.section, p.sectionLabel);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [pages]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = pages.filter((row) => {
      if (sectionFilter !== 'all' && row.section !== sectionFilter) return false;
      if (q && !row.path.toLowerCase().includes(q) && !row.sectionLabel.toLowerCase().includes(q)) {
        return false;
      }
      if (quickFilter === 'deep' && (row.avgScrollPct ?? 0) < 50 && row.avgActiveMs < 30_000) {
        return false;
      }
      if (quickFilter === 'highBounce' && (row.bounceRatePct ?? 0) < 60) {
        return false;
      }
      if (quickFilter === 'actions' && row.resourceOpens + row.searches + row.outboundClicks === 0) {
        return false;
      }
      if (quickFilter === 'bothSources' && !row.inBothSources) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortKey === 'path') {
        const cmp = a.path.localeCompare(b.path);
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const av = a[sortKey] ?? -1;
      const bv = b[sortKey] ?? -1;
      if (av === bv) return a.path.localeCompare(b.path);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
  }, [pages, searchQuery, sectionFilter, quickFilter, sortKey, sortDir]);

  const visible = showAll ? filtered : filtered.slice(0, 30);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'path' ? 'asc' : 'desc');
    }
  }

  function handleExport() {
    downloadCsv(
      'lambda-prep-all-pages',
      [
        'Path',
        'Section',
        'Merged views',
        'D1 views',
        'RUM visits',
        'Both sources',
        'Total active ms',
        'Avg active ms',
        'Avg scroll %',
        '50%+ scroll views',
        '50%+ scroll %',
        'Entry sessions',
        'Bounce sessions',
        'Bounce rate %',
        'Resource opens',
        'Searches',
        'Outbound exits',
      ],
      filtered.map((r) => [
        r.path,
        r.sectionLabel,
        r.mergedViews,
        r.d1Views,
        r.rumVisits,
        r.inBothSources ? 'Yes' : 'No',
        r.totalActiveMs,
        r.avgActiveMs,
        r.avgScrollPct ?? '',
        r.scrolled50Views,
        r.scrolled50Pct ?? '',
        r.entrySessions,
        r.bounceSessions,
        r.bounceRatePct ?? '',
        r.resourceOpens,
        r.searches,
        r.outboundClicks,
      ]),
    );
  }

  function renderSortHeader(label: string, key: SortKey, align: 'left' | 'right' = 'right') {
    const active = sortKey === key;
    const Icon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <TableHead className={align === 'right' ? 'px-3 py-3 text-right' : 'px-4 py-3 text-left'}>
        <button
          type="button"
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold uppercase tracking-wide transition-colors hover:text-foreground ${
            active ? 'text-indigo-600 dark:text-indigo-300' : 'text-muted-foreground'
          }`}
        >
          {align === 'right' && <Icon size={13} className="shrink-0 opacity-75" />}
          <span>{label}</span>
          {align === 'left' && <Icon size={13} className="shrink-0 opacity-75" />}
        </button>
      </TableHead>
    );
  }

  const quickFilters: Array<{ key: QuickFilter; label: string }> = [
    { key: 'all', label: 'All routes' },
    { key: 'deep', label: 'Deep reads' },
    { key: 'highBounce', label: 'Bounce ≥ 60%' },
    { key: 'actions', label: 'Has actions' },
    { key: 'bothSources', label: 'Matched in both' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Filter routes (e.g. /classes, /resources)"
              className="h-10 rounded-2xl border-border/80 pl-10 pr-9 text-sm"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Clear route search"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <Select value={sectionFilter} onValueChange={onSectionFilterChange}>
            <SelectTrigger className="h-10 w-[195px] rounded-2xl text-sm">
              <SelectValue placeholder="All sections" />
            </SelectTrigger>
            <SelectContent className="rounded-2xl">
              <SelectItem value="all">All sections</SelectItem>
              {sectionOptions.map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {filtered.length.toLocaleString()} {filtered.length === 1 ? 'route' : 'routes'}
          </span>
          <ExportCsvButton onClick={handleExport} disabled={filtered.length === 0} />
        </div>
      </div>

      {/* Quick filter segmented bar */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick route filters">
        {quickFilters.map((f) => {
          const active = quickFilter === f.key;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setQuickFilter(f.key)}
              aria-pressed={active}
              className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                active
                  ? 'border-indigo-500/40 bg-indigo-500/12 text-indigo-700 dark:border-indigo-400/40 dark:bg-indigo-400/18 dark:text-indigo-300'
                  : 'border-border/70 bg-background text-muted-foreground hover:border-indigo-500/25 hover:text-foreground'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border/70 py-10 text-center text-sm text-muted-foreground">
          No routes match your current filter.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl border border-border/70">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/45 hover:bg-muted/45">
                  {renderSortHeader('Route', 'path', 'left')}
                  {renderSortHeader('Merged', 'mergedViews')}
                  {renderSortHeader('D1 views', 'd1Views')}
                  {renderSortHeader('RUM visits', 'rumVisits')}
                  {renderSortHeader('Total time', 'totalActiveMs')}
                  {renderSortHeader('Avg active', 'avgActiveMs')}
                  {renderSortHeader('Avg scroll', 'avgScrollPct')}
                  {renderSortHeader('Bounce', 'bounceRatePct')}
                  {renderSortHeader('Entries', 'entrySessions')}
                  {renderSortHeader('Opens', 'resourceOpens')}
                  {renderSortHeader('Searches', 'searches')}
                  {renderSortHeader('Exits', 'outboundClicks')}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((row) => (
                  <TableRow
                    key={row.path}
                    className="transition-colors hover:bg-indigo-500/[0.04] dark:hover:bg-indigo-400/[0.06]"
                  >
                    <TableCell className="max-w-[310px] px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-sm font-medium text-foreground" title={row.path}>
                            {row.path}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {row.sectionLabel}
                            {row.inBothSources && (
                              <span className="ml-2 text-emerald-600 dark:text-emerald-400">· both</span>
                            )}
                          </div>
                        </div>
                        <CopyButton value={row.path} label={`Copy ${row.path}`} iconOnly />
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-foreground">
                      {row.mergedViews > 0 ? row.mergedViews.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-indigo-600 dark:text-indigo-300">
                      {row.d1Views > 0 ? row.d1Views.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.rumVisits > 0 ? row.rumVisits.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.totalActiveMs > 0 ? formatDurationMs(row.totalActiveMs) : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-teal-600 dark:text-teal-400">
                      {row.avgActiveMs > 0 ? formatDurationMs(row.avgActiveMs) : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right">
                      <ScrollBar value={row.avgScrollPct} />
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.bounceRatePct !== null ? `${row.bounceRatePct.toFixed(0)}%` : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.entrySessions > 0 ? row.entrySessions.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.resourceOpens > 0 ? row.resourceOpens.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.searches > 0 ? row.searches.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono text-sm tabular-nums text-muted-foreground">
                      {row.outboundClicks > 0 ? row.outboundClicks.toLocaleString() : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {filtered.length > 30 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="rounded-full border border-indigo-500/30 bg-indigo-500/[0.06] px-5 py-2 text-sm font-medium text-indigo-700 transition-colors hover:bg-indigo-500/12 dark:border-indigo-400/30 dark:text-indigo-300"
              >
                {showAll ? 'Show top 30 routes' : `Show all ${filtered.length.toLocaleString()} routes`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

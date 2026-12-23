import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { MergedPageRow } from '@/lib/analytics-merge';
import { formatDurationMs } from '@/lib/engagement-metrics';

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

function ScrollBar({ value }: { value: number | null }) {
  if (value === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div
          className="h-full rounded-full bg-indigo-500 dark:bg-indigo-400"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-10 text-right tabular-nums text-xs">{Math.round(pct)}%</span>
    </div>
  );
}

/** Compact top-pages table shown in Summary mode (top 8 routes). */
export function SummaryTopPagesTable({
  pages,
  limit = 8,
}: {
  pages: MergedPageRow[];
  limit?: number;
}) {
  const top = pages.slice(0, limit);

  if (top.length === 0) {
    return (
      <p className="py-4 text-sm text-muted-foreground">
        No page-level views recorded yet for this window.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Route</TableHead>
            <TableHead className="text-right">Views</TableHead>
            <TableHead className="text-right">Avg active</TableHead>
            <TableHead className="text-right">Avg scroll</TableHead>
            <TableHead className="text-right">Bounce</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {top.map((row) => (
            <TableRow key={row.path}>
              <TableCell className="max-w-[260px]">
                <div className="truncate font-mono text-xs text-foreground" title={row.path}>
                  {row.path}
                </div>
                <div className="text-[11px] text-muted-foreground">{row.sectionLabel}</div>
              </TableCell>
              <TableCell className="text-right font-mono text-xs tabular-nums">
                {row.mergedViews.toLocaleString()}
              </TableCell>
              <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                {row.avgActiveMs > 0 ? formatDurationMs(row.avgActiveMs) : '—'}
              </TableCell>
              <TableCell className="text-right">
                <ScrollBar value={row.avgScrollPct} />
              </TableCell>
              <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                {row.bounceRatePct !== null ? `${row.bounceRatePct.toFixed(0)}%` : '—'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Full searchable, section-filterable, sortable route matrix for Full Detailed mode. */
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
      return true;
    });

    const sorted = [...list].sort((a, b) => {
      if (sortKey === 'path') {
        const cmp = a.path.localeCompare(b.path);
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const av = a[sortKey] ?? -1;
      const bv = b[sortKey] ?? -1;
      if (av === bv) return a.path.localeCompare(b.path);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
    return sorted;
  }, [pages, searchQuery, sectionFilter, sortKey, sortDir]);

  const visible = showAll ? filtered : filtered.slice(0, 25);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'path' ? 'asc' : 'desc');
    }
  }

  function renderSortHeader(label: string, key: SortKey, align: 'left' | 'right' = 'right') {
    const active = sortKey === key;
    const Icon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <TableHead className={align === 'right' ? 'text-right' : 'text-left'}>
        <button
          type="button"
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium transition-colors hover:text-foreground ${
            active ? 'text-foreground' : 'text-muted-foreground'
          }`}
        >
          {align === 'right' && <Icon size={12} className="shrink-0 opacity-70" />}
          <span>{label}</span>
          {align === 'left' && <Icon size={12} className="shrink-0 opacity-70" />}
        </button>
      </TableHead>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Filter routes (e.g. /classes, /resources)"
              className="h-8 pl-8 text-xs"
            />
          </div>
          <Select value={sectionFilter} onValueChange={onSectionFilterChange}>
            <SelectTrigger className="h-8 w-[170px] text-xs">
              <SelectValue placeholder="All sections" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sections</SelectItem>
              {sectionOptions.map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <span className="text-xs tabular-nums text-muted-foreground">
          {filtered.length.toLocaleString()} {filtered.length === 1 ? 'route' : 'routes'}
        </span>
      </div>

      {filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No routes match your current filter.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {renderSortHeader('Route', 'path', 'left')}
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
                  <TableRow key={row.path}>
                    <TableCell className="max-w-[260px]">
                      <div className="truncate font-mono text-xs text-foreground" title={row.path}>
                        {row.path}
                      </div>
                      <div className="text-[11px] text-muted-foreground">{row.sectionLabel}</div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {row.d1Views > 0 ? row.d1Views.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.rumVisits > 0 ? row.rumVisits.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.totalActiveMs > 0 ? formatDurationMs(row.totalActiveMs) : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {row.avgActiveMs > 0 ? formatDurationMs(row.avgActiveMs) : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <ScrollBar value={row.avgScrollPct} />
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.bounceRatePct !== null ? `${row.bounceRatePct.toFixed(0)}%` : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.entrySessions > 0 ? row.entrySessions.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.resourceOpens > 0 ? row.resourceOpens.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.searches > 0 ? row.searches.toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {row.outboundClicks > 0 ? row.outboundClicks.toLocaleString() : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {filtered.length > 25 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className="rounded-md border border-border/70 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {showAll ? 'Show top 25' : `Show all ${filtered.length.toLocaleString()} routes`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

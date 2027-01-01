import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  HardDrive,
  Link2,
  Loader2,
  Search,
  Star,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  buildAdminResourceSearchRows,
  filterAndSortAdminResources,
  type AdminResourceSearchRow,
  type AdminSearchSortDir,
  type AdminSearchSortKey,
} from '@/lib/admin-resource-search';
import type { AdminResourceStatsResult } from '@/lib/admin-stats-server';
import { classes } from '@/lib/lambda-prep';
import { loadAllLibraryFiles, type ResourceSearchHit, type SourceId } from '@/lib/resources-data';
import { formatDayLabel } from '@/lib/time-labels';
import { ADMIN_TONE_STYLES, Md5CopyCell } from './admin-ui';
import { AdminCardInfo, AdminInfoNote } from './info-popover';
import { FILE_KIND_ICON } from './admin-table-sort';

const PAGE_STEP = 50;

const SORT_OPTIONS: ReadonlyArray<{ key: AdminSearchSortKey; label: string }> = [
  { key: 'updated', label: 'Last updated' },
  { key: 'views', label: 'Views' },
  { key: 'rating', label: 'Rating' },
  { key: 'size', label: 'Size' },
  { key: 'name', label: 'Name' },
  { key: 'shares', label: 'Shares' },
  { key: 'comments', label: 'Comments' },
];

export interface AdminResourceSearchPanelProps {
  active: boolean;
  resourceStats?: AdminResourceStatsResult | null | undefined;
}

export function AdminResourceSearchPanel({
  active,
  resourceStats,
}: AdminResourceSearchPanelProps) {
  const [hits, setHits] = useState<ResourceSearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [source, setSource] = useState<'all' | SourceId>('all');
  const [classSlug, setClassSlug] = useState<string>('all');
  const [sortBy, setSortBy] = useState<AdminSearchSortKey>('updated');
  const [sortDir, setSortDir] = useState<AdminSearchSortDir>('desc');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!active || hits !== null || loading) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void loadAllLibraryFiles(classes.map((c) => c.slug))
      .then((all) => {
        if (!cancelled) setHits(all);
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load the resource catalogue right now.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, hits, loading]);

  const rows = useMemo(
    () => (hits ? buildAdminResourceSearchRows(hits, resourceStats) : []),
    [hits, resourceStats],
  );

  const { rows: filteredRows, matchedMode } = useMemo(
    () =>
      filterAndSortAdminResources(rows, {
        query,
        source,
        classSlug,
        sortBy,
        sortDir,
      }),
    [rows, query, source, classSlug, sortBy, sortDir],
  );

  useEffect(() => {
    setVisibleLimit(PAGE_STEP);
  }, [query, source, classSlug, sortBy, sortDir]);

  const visibleRows = filteredRows.slice(0, visibleLimit);
  const hasMore = filteredRows.length > visibleRows.length;

  function copyValue(key: string, value: string) {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1500);
    });
  }

  function handleSortChange(nextKey: AdminSearchSortKey) {
    if (nextKey === sortBy) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(nextKey);
      setSortDir(nextKey === 'name' ? 'asc' : 'desc');
    }
  }

  const modeHint =
    matchedMode === 'drive-id'
      ? 'Matched by Google Drive file ID'
      : matchedMode === 'md5'
        ? 'Matched by MD5 checksum'
        : null;

  return (
    <div className="space-y-4">
      <div className="manage-resources-header">
        <div className="manage-resources-title-group">
          <h2 className="manage-resources-title flex items-center gap-2.5">
            <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.sky.iconBg}`}>
              <Search size={18} strokeWidth={1.8} />
            </span>
            Resource search
          </h2>
          <p className="manage-resources-subtitle text-sm">
            {hits
              ? `${filteredRows.length.toLocaleString()} of ${rows.length.toLocaleString()} indexed files`
              : 'Search the full catalogue by Drive link, MD5 checksum, or name'}
            {resourceStats?.configured ? ' · live views & ratings linked' : ''}
          </p>
        </div>
        <AdminCardInfo title="Resource search">
          <AdminInfoNote lead="Paste a full Google Drive link or raw ID.">
            Instantly locates the matching file in the catalogue and displays both its Lambda Prep deep link and its Google Drive URL.
          </AdminInfoNote>
          <AdminInfoNote lead="Paste a 32-character MD5 checksum.">
            Jumps straight to the exact binary copy regardless of filename or folder moves.
          </AdminInfoNote>
          <AdminInfoNote lead="Views, ratings, shares & comments.">
            Metrics are merged directly from the active Resource stats range with zero extra D1 reads.
          </AdminInfoNote>
        </AdminCardInfo>
      </div>

      <div className="space-y-2.5 rounded-2xl border border-border/80 bg-muted/20 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="manage-resources-filter mb-0 min-w-[240px] flex-1">
            <Search size={14} className="manage-resources-filter-icon" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Paste Google Drive link, Drive ID, MD5 checksum, or search name…"
              aria-label="Search resources by Google Drive link, MD5 checksum, or name"
            />
            {query && (
              <button
                type="button"
                className="manage-resources-filter-clear"
                onClick={() => setQuery('')}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background p-0.5" role="group" aria-label="Filter by source">
              {(
                [
                  ['all', 'All'],
                  ['community', 'Community'],
                  ['cisce', 'CISCE'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSource(value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    source === value
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              value={classSlug}
              onChange={(e) => setClassSlug(e.target.value)}
              aria-label="Filter by class"
              className="h-8 rounded-lg border border-border/80 bg-background px-2.5 text-xs font-medium text-foreground outline-none focus:border-primary"
            >
              <option value="all">All classes</option>
              {classes.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.board} Class {c.grade}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => handleSortChange(e.target.value as AdminSearchSortKey)}
              aria-label="Sort search results"
              className="h-8 rounded-lg border border-border/80 bg-background px-2.5 text-xs font-medium text-foreground outline-none focus:border-primary"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 w-8 rounded-lg p-0"
              onClick={() => setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              aria-label={`Sort direction: ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
              title={sortDir === 'asc' ? 'Ascending' : 'Descending'}
            >
              {sortDir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
            </Button>
          </div>
        </div>

        {modeHint && (
          <p className="text-xs font-medium text-sky-700 dark:text-sky-300">
            {modeHint}
          </p>
        )}
      </div>

      {loadError && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {loadError}
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-border/70 bg-card/60 py-12 text-sm text-muted-foreground">
          <Loader2 size={16} className="animate-spin" />
          Loading full resource catalogue…
        </div>
      )}

      {!loading && hits && filteredRows.length === 0 && (
        <div className="rounded-2xl border border-border/70 bg-card/60 px-4 py-10 text-center">
          <p className="text-sm font-medium text-foreground">No matching files found</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Try pasting a different Drive URL, checking the MD5 checksum, or clearing filters.
          </p>
        </div>
      )}

      {!loading && visibleRows.length > 0 && (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-2xl border border-border/80 bg-card">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border/80 bg-muted/30 text-muted-foreground">
                  <th className="px-3.5 py-2.5 font-semibold">File</th>
                  <th className="px-3 py-2.5 font-semibold">Size</th>
                  <th className="px-3 py-2.5 font-semibold">Views</th>
                  <th className="px-3 py-2.5 font-semibold">Rating</th>
                  <th className="px-3 py-2.5 font-semibold">Updated</th>
                  <th className="px-3 py-2.5 font-semibold">MD5</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold">Links</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {visibleRows.map((row: AdminResourceSearchRow) => {
                  const Icon = FILE_KIND_ICON[row.kind];
                  const lpCopyKey = `lp:${row.id}`;
                  const gdCopyKey = `gd:${row.id}`;
                  return (
                    <tr key={`${row.source}:${row.id}`} className="transition-colors hover:bg-muted/25">
                      <td className="max-w-[340px] px-3.5 py-2.5 align-top">
                        <div className="flex items-start gap-2.5">
                          <Icon size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-foreground" title={row.name}>
                              {row.name}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {row.classLabel} · {row.subject} · {row.source === 'cisce' ? 'CISCE' : 'Community'}
                              {row.folderPath.length > 0 ? ` · ${row.folderPath.join(' / ')}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top font-mono tabular-nums text-foreground/85">
                        {row.sizeLabel ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top font-mono tabular-nums text-foreground/85">
                        {row.allTimeViews > 0 ? row.allTimeViews.toLocaleString() : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top tabular-nums text-foreground/85">
                        {row.ratingCount > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            <Star size={11} className="fill-amber-500 text-amber-500" />
                            {row.ratingAvg.toFixed(1)}
                            <span className="text-muted-foreground">({row.ratingCount})</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top tabular-nums text-muted-foreground">
                        {row.modifiedTime ? formatDayLabel(row.modifiedTime.slice(0, 10)) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <Md5CopyCell md5={row.md5Checksum} />
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={row.lambdaPath}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/35 bg-primary/10 px-2 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/18"
                            title="Open Lambda Prep link"
                          >
                            <Link2 size={11} />
                            Lambda
                            <ExternalLink size={10} />
                          </a>
                          <button
                            type="button"
                            onClick={() => copyValue(lpCopyKey, row.lambdaUrl)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                            aria-label={`Copy Lambda Prep link for ${row.name}`}
                            title="Copy Lambda Prep link"
                          >
                            {copiedKey === lpCopyKey ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
                          </button>

                          <a
                            href={row.driveUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-muted/50 px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                            title="Open Google Drive link"
                          >
                            <HardDrive size={11} />
                            Drive
                            <ExternalLink size={10} />
                          </a>
                          <button
                            type="button"
                            onClick={() => copyValue(gdCopyKey, row.driveUrl)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                            aria-label={`Copy Google Drive link for ${row.name}`}
                            title="Copy Google Drive link"
                          >
                            {copiedKey === gdCopyKey ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {hasMore && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-lg text-xs"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_STEP)}
              >
                Show {Math.min(PAGE_STEP, filteredRows.length - visibleRows.length)} more ({(filteredRows.length - visibleRows.length).toLocaleString()} remaining)
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

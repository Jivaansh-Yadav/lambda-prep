import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  CalendarClock,
  Clock3,
  FileText,
  Search,
  X,
} from 'lucide-react';
import { classes } from '@/lib/lambda-prep';
import type { ResourceSearchHit } from '@/lib/resources-data';
import type { CrawlUpdateGroup } from '@/lib/study-companion';
import {
  formatClockLabel,
  formatDayLabel,
  formatMomentLabel,
} from '@/lib/time-labels';

interface CrawlUpdatesModalProps {
  open: boolean;
  groups: CrawlUpdateGroup<ResourceSearchHit>[];
  initialDayKey?: string | null;
  onClose: () => void;
}

const ALL_KEY = '__all__';

/**
 * Scrollable popup listing files added/updated across recent Drive crawl batches,
 * grouped by IST day with per-batch and per-file IST date & time labels.
 * Powered entirely by already-loaded client-side JSON catalogue shards (0 D1 / function calls).
 */
export function CrawlUpdatesModal({
  open,
  groups,
  initialDayKey,
  onClose,
}: CrawlUpdatesModalProps) {
  const [selectedDay, setSelectedDay] = useState<string>(initialDayKey || ALL_KEY);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedDay(initialDayKey || ALL_KEY);
    setQuery('');
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [open, initialDayKey]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const classLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cls of classes) {
      map.set(cls.slug, `${cls.board} ${cls.grade}`);
    }
    return map;
  }, []);

  const totalAcrossAll = useMemo(
    () => groups.reduce((acc, g) => acc + g.totalCount, 0),
    [groups],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    const scoped =
      selectedDay === ALL_KEY
        ? groups
        : groups.filter((g) => g.dayKey === selectedDay);

    if (!normalizedQuery) {
      return scoped.map((g) => ({
        group: g,
        items: g.allItems,
      }));
    }

    return scoped
      .map((g) => {
        const matched = g.allItems.filter((hit) => {
          const classLabel = classLabelMap.get(hit.classSlug) ?? hit.classSlug;
          const sourceLabel = hit.source === 'cisce' ? 'cisce official' : 'community';
          const haystack = [
            hit.item.name,
            classLabel,
            hit.classSlug,
            hit.subject,
            sourceLabel,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return haystack.includes(normalizedQuery);
        });
        return { group: g, items: matched };
      })
      .filter((entry) => entry.items.length > 0);
  }, [groups, selectedDay, normalizedQuery, classLabelMap]);

  const visibleFileCount = useMemo(
    () => visibleGroups.reduce((acc, entry) => acc + entry.items.length, 0),
    [visibleGroups],
  );

  const scopedTotalCount = useMemo(() => {
    const scoped =
      selectedDay === ALL_KEY
        ? groups
        : groups.filter((g) => g.dayKey === selectedDay);
    return scoped.reduce((acc, g) => acc + g.totalCount, 0);
  }, [groups, selectedDay]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lp-crawl-updates-title"
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border/80 bg-muted/35 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
              <CalendarClock size={18} />
            </span>
            <div className="min-w-0">
              <h2
                id="lp-crawl-updates-title"
                className="truncate text-base font-bold leading-snug text-foreground sm:text-lg"
              >
                Drive Crawl Updates
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground sm:text-[13px]">
                {totalAcrossAll.toLocaleString()} updated file{totalAcrossAll === 1 ? '' : 's'} across the last{' '}
                {groups.length} crawl update{groups.length === 1 ? '' : 's'} · all times in IST
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close crawl updates popup"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
          >
            <X size={16} />
          </button>
        </div>

        {/* Batch Tabs + Search */}
        <div className="flex flex-col gap-2.5 border-b border-border/70 bg-card px-4 py-3 sm:px-5">
          {groups.length > 1 && (
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="tablist"
              aria-label="Filter by crawl update date"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedDay === ALL_KEY}
                onClick={() => {
                  setSelectedDay(ALL_KEY);
                  if (scrollRef.current) scrollRef.current.scrollTop = 0;
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  selectedDay === ALL_KEY
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-muted/40 text-foreground hover:border-primary/50 hover:bg-primary/10'
                }`}
              >
                All updates
                <span className="tabular-nums opacity-85">{totalAcrossAll}</span>
              </button>
              {groups.map((group, idx) => {
                const active = selectedDay === group.dayKey;
                const prefix = idx === 0 ? 'Latest · ' : idx === 1 ? 'Prev · ' : '';
                return (
                  <button
                    key={group.dayKey}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setSelectedDay(group.dayKey);
                      if (scrollRef.current) scrollRef.current.scrollTop = 0;
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-muted/40 text-foreground hover:border-primary/50 hover:bg-primary/10'
                    }`}
                  >
                    {prefix}
                    {formatDayLabel(group.latestIso)}
                    <span className="tabular-nums opacity-85">{group.totalCount}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="relative flex items-center">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by file name, class, subject, or source…"
              aria-label="Filter updated files"
              className="h-9 w-full rounded-xl border border-border bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear filter"
                className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Crawl File Lists */}
        <div
          ref={scrollRef}
          className="min-h-[220px] flex-1 overflow-y-auto overscroll-contain bg-background/40"
        >
          {visibleGroups.length > 0 ? (
            <div className="divide-y divide-border/60">
              {visibleGroups.map(({ group, items }) => {
                const origIdx = groups.findIndex((g) => g.dayKey === group.dayKey);
                const batchTag =
                  origIdx === 0
                    ? 'Latest crawl'
                    : origIdx === 1
                      ? 'Previous crawl'
                      : 'Earlier crawl';
                return (
                  <section
                    key={group.dayKey}
                    aria-label={`${batchTag} on ${formatDayLabel(group.latestIso)}`}
                  >
                    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-card/95 px-4 py-2.5 backdrop-blur-sm sm:px-5">
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wide text-primary">
                          {batchTag} · {formatDayLabel(group.latestIso)}
                        </p>
                        <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Clock3 size={11} className="shrink-0" />
                          Latest update: {formatMomentLabel(group.latestIso)}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-primary">
                        {normalizedQuery
                          ? `${items.length} of ${group.totalCount}`
                          : `${group.totalCount}`}{' '}
                        file{(normalizedQuery ? items.length : group.totalCount) === 1 ? '' : 's'}
                      </span>
                    </div>

                    <ul className="divide-y divide-border/45">
                      {items.map((hit) => {
                        const updatedIso = hit.item.modifiedTime || hit.item.createdTime || '';
                        const classLabel = classLabelMap.get(hit.classSlug) ?? hit.classSlug;
                        const isCisce = hit.source === 'cisce';
                        const targetPath = isCisce ? '/resources/cisce' : '/resources/community';
                        return (
                          <li
                            key={`${group.dayKey}-${hit.source ?? 'community'}-${hit.classSlug}-${hit.item.id}`}
                          >
                            <Link
                              to={targetPath}
                              search={{
                                class: hit.classSlug,
                                subject: hit.subject,
                                md5: hit.item.md5Checksum,
                                file: hit.item.id,
                              }}
                              onClick={onClose}
                              className="group flex items-start justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none sm:px-5"
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <FileText
                                  size={15}
                                  className="mt-0.5 shrink-0 text-primary transition-transform group-hover:scale-105"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[13px] font-semibold leading-snug text-foreground group-hover:text-primary">
                                    {hit.item.name}
                                  </p>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <span
                                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                                        isCisce
                                          ? 'border-primary/30 bg-primary/10 text-primary'
                                          : 'border-border bg-muted text-foreground/80'
                                      }`}
                                    >
                                      {isCisce ? 'CISCE' : 'Community'}
                                    </span>
                                    <span>{classLabel}</span>
                                    {hit.subject && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="truncate">{hit.subject}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                              {updatedIso && (
                                <div className="shrink-0 text-right">
                                  <p className="text-[11px] font-semibold tabular-nums text-foreground/85">
                                    {formatDayLabel(updatedIso)}
                                  </p>
                                  <p className="text-[10.5px] tabular-nums text-muted-foreground">
                                    {formatClockLabel(updatedIso)} IST
                                  </p>
                                </div>
                              )}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <p className="text-sm font-semibold text-foreground">No matching updated files</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try clearing your search or switching to another crawl date.
              </p>
              {(query || selectedDay !== ALL_KEY) && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setSelectedDay(ALL_KEY);
                  }}
                  className="mt-3 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-semibold text-foreground hover:border-primary/50 hover:text-primary"
                >
                  Reset filters
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-muted/30 px-4 py-2.5 sm:px-5">
          <p className="text-xs text-muted-foreground tabular-nums">
            Showing <strong className="text-foreground">{visibleFileCount.toLocaleString()}</strong> of{' '}
            {scopedTotalCount.toLocaleString()} file{scopedTotalCount === 1 ? '' : 's'}
          </p>
          <div className="flex items-center gap-2">
            <Link
              to="/resources"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
            >
              Browse library
              <ArrowRight size={13} />
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-foreground/40"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

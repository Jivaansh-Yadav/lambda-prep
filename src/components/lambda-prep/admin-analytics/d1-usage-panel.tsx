import { Database, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { AdminD1UsageResult } from '@/lib/admin-d1-usage-server';
import {
  D1_FREE_DAILY_READS_LIMIT,
  D1_FREE_DAILY_WRITES_LIMIT,
  computeQuotaPct,
} from '@/lib/d1-usage-categories';
import { SortableHead, useSortState } from './admin-table-sort';
import { ADMIN_TONE_STYLES, AdminPanel } from './admin-ui';

type SortField = 'label' | 'queryCount' | 'rowsWritten' | 'writeSharePct' | 'avgWritesPerCall' | 'rowsRead' | 'readSharePct';

function barTone(pct: number) {
  if (pct >= 75) return ADMIN_TONE_STYLES.rose;
  if (pct >= 40) return ADMIN_TONE_STYLES.amber;
  return ADMIN_TONE_STYLES.emerald;
}

export function D1UsagePanel({
  d1Usage,
  loading,
  fallbackWritesEstimate,
  onRefresh,
}: {
  d1Usage: AdminD1UsageResult | null;
  loading: boolean;
  fallbackWritesEstimate: number;
  onRefresh?: () => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [sort, onSort] = useSortState<SortField>('rowsWritten', {
    textKeys: ['label'],
    initialDir: 'desc',
  });

  const sortedCategories = useMemo(() => {
    if (!d1Usage?.configured) return [];
    const mult = sort.dir === 'desc' ? -1 : 1;
    return [...d1Usage.categories].sort((a, b) => {
      if (sort.key === 'label') return a.label.localeCompare(b.label) * mult;
      return ((a[sort.key] - b[sort.key]) || (b.rowsWritten - a.rowsWritten)) * (sort.key === 'rowsWritten' && a.rowsWritten === b.rowsWritten ? 1 : mult);
    });
  }, [d1Usage, sort]);

  const writesUsed = d1Usage?.configured ? d1Usage.rowsWritten : fallbackWritesEstimate;
  const writesLimit = d1Usage?.writesLimit ?? D1_FREE_DAILY_WRITES_LIMIT;
  const writesPct = d1Usage?.configured
    ? d1Usage.writesPct
    : computeQuotaPct(fallbackWritesEstimate, writesLimit);

  const readsUsed = d1Usage?.configured ? d1Usage.rowsRead : 0;
  const readsLimit = d1Usage?.readsLimit ?? D1_FREE_DAILY_READS_LIMIT;
  const readsPct = d1Usage?.configured ? d1Usage.readsPct : 0;

  const hasTable = Boolean(d1Usage?.configured && sortedCategories.length > 0);
  const panelTone = writesPct >= 75 || readsPct >= 75 ? 'rose' : writesPct >= 40 || readsPct >= 40 ? 'amber' : 'emerald';
  const writeTone = barTone(writesPct);
  const readTone = barTone(readsPct);

  return (
    <>
      <AdminPanel tone={panelTone} className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${writeTone.iconBg}`}>
              <Database size={17} />
            </span>
            <div>
              <p className="font-semibold text-foreground">
                Cloudflare D1 daily quota (UTC)
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {d1Usage?.configured
                  ? `Live GraphQL (${d1Usage.todayUtcDay}) · Resets in ${d1Usage.resetCountdownLabel} (00:00 UTC) · ${sortedCategories.length} categories`
                  : `Resets daily at 00:00 UTC${d1Usage?.resetCountdownLabel ? ` (in ${d1Usage.resetCountdownLabel})` : ''} · Schema fallback estimate`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasTable}
              onClick={() => setModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/35 bg-[var(--blue-soft)] px-3 text-xs font-semibold text-primary transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              View logs
            </button>
            {onRefresh && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={loading}
                className="h-8 gap-1.5 text-xs"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                {loading ? 'Checking…' : 'Refresh D1'}
              </Button>
            )}
          </div>
        </div>

        {/* Dual UTC Quota Gauges */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-border/80 bg-background/60 p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">Rows written (free cap)</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {d1Usage?.configured ? '' : '~'}
                {writesUsed.toLocaleString()} / {writesLimit.toLocaleString()} ({writesPct.toFixed(1)}%)
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <div
                className={`h-full rounded-full transition-all ${writeTone.barBg}`}
                style={{ width: `${Math.max(2, writesPct)}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-border/80 bg-background/60 p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">Rows read (free cap)</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {d1Usage?.configured
                  ? `${readsUsed.toLocaleString()} / ${readsLimit.toLocaleString()} (${readsPct.toFixed(1)}%)`
                  : 'Awaiting GraphQL'}
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <div
                className={`h-full rounded-full transition-all ${readTone.barBg}`}
                style={{ width: `${d1Usage?.configured ? Math.max(2, readsPct) : 0}%` }}
              />
            </div>
          </div>
        </div>

        {!d1Usage?.configured && d1Usage?.reason && (
          <div className="rounded-xl border border-dashed border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            {d1Usage.reason}
          </div>
        )}
      </AdminPanel>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="flex max-h-[88dvh] max-w-5xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
          <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pr-7 text-left">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <Database size={16} className="text-primary" aria-hidden="true" />
                D1 logs &amp; feature category breakdown
              </DialogTitle>
              {d1Usage?.configured && (
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {d1Usage.todayUtcDay} · {writesUsed.toLocaleString()} writes ({writesPct.toFixed(1)}%) · {readsUsed.toLocaleString()} reads ({readsPct.toFixed(1)}%) · Resets in {d1Usage.resetCountdownLabel}
                </p>
              )}
            </div>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted hover:bg-muted">
                  <SortableHead label="Category" column="label" sort={sort} onSort={onSort} className="px-3 py-2 text-xs" />
                  <SortableHead label="Queries" column="queryCount" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                  <SortableHead label="Rows written" column="rowsWritten" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                  <SortableHead label="Write %" column="writeSharePct" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                  <SortableHead label="Writes/call" column="avgWritesPerCall" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                  <SortableHead label="Rows read" column="rowsRead" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                  <SortableHead label="Read %" column="readSharePct" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedCategories.map((cat) => (
                  <TableRow key={cat.key}>
                    <TableCell className="px-3 py-2">
                      <div className="text-xs font-semibold text-foreground">{cat.label}</div>
                      <div className="font-mono text-[10.5px] text-muted-foreground">{cat.hint}</div>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                      {cat.queryCount.toLocaleString()}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                      {cat.rowsWritten.toLocaleString()}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {cat.writeSharePct.toFixed(1)}%
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                      {cat.avgWritesPerCall.toFixed(2)}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                      {cat.rowsRead.toLocaleString()}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {cat.readSharePct.toFixed(1)}%
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

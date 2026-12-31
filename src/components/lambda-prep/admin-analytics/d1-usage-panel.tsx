import { Database, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { AdminD1UsageResult } from '@/lib/admin-d1-usage-server';
import {
  D1_FREE_DAILY_READS_LIMIT,
  D1_FREE_DAILY_WRITES_LIMIT,
  computeQuotaPct,
} from '@/lib/d1-usage-categories';
import { ADMIN_TONE_STYLES, AdminPanel } from './admin-ui';

type SortField = 'rowsWritten' | 'rowsRead' | 'queryCount' | 'avgWritesPerCall';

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
  const [sortBy, setSortBy] = useState<SortField>('rowsWritten');

  const sortedCategories = useMemo(() => {
    if (!d1Usage?.configured) return [];
    return [...d1Usage.categories].sort((a, b) => b[sortBy] - a[sortBy] || b.rowsWritten - a.rowsWritten);
  }, [d1Usage, sortBy]);

  const writesUsed = d1Usage?.configured ? d1Usage.rowsWritten : fallbackWritesEstimate;
  const writesLimit = d1Usage?.writesLimit ?? D1_FREE_DAILY_WRITES_LIMIT;
  const writesPct = d1Usage?.configured
    ? d1Usage.writesPct
    : computeQuotaPct(fallbackWritesEstimate, writesLimit);

  const readsUsed = d1Usage?.configured ? d1Usage.rowsRead : 0;
  const readsLimit = d1Usage?.readsLimit ?? D1_FREE_DAILY_READS_LIMIT;
  const readsPct = d1Usage?.configured ? d1Usage.readsPct : 0;

  const panelTone = writesPct >= 75 || readsPct >= 75 ? 'rose' : writesPct >= 40 || readsPct >= 40 ? 'amber' : 'emerald';
  const writeTone = barTone(writesPct);
  const readTone = barTone(readsPct);

  return (
    <AdminPanel tone={panelTone} className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${writeTone.iconBg}`}>
            <Database size={17} />
          </span>
          <div>
            <p className="font-semibold text-foreground">
              Cloudflare D1 daily quota & category breakdown (UTC)
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {d1Usage?.configured
                ? `Live Cloudflare GraphQL (${d1Usage.todayUtcDay}) · Resets in ${d1Usage.resetCountdownLabel} (00:00 UTC) · Cached 5m in Worker memory (0 D1 writes).`
                : `Resets daily at 00:00 UTC${d1Usage?.resetCountdownLabel ? ` (in ${d1Usage.resetCountdownLabel})` : ''} · Showing schema v4 fallback estimate until GraphQL returns live totals.`}
            </p>
          </div>
        </div>
        {onRefresh && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            {loading ? 'Checking…' : 'Refresh D1'}
          </Button>
        )}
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

      {d1Usage?.configured && sortedCategories.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Usage by feature category
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  ['rowsWritten', 'Writes'],
                  ['rowsRead', 'Reads'],
                  ['queryCount', 'Queries'],
                  ['avgWritesPerCall', 'Writes/call'],
                ] as const
              ).map(([field, label]) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => setSortBy(field)}
                  className={`rounded-md border px-2 py-1 font-medium transition-colors ${
                    sortBy === field
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border/80 bg-background/50">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-3 py-2 text-xs">Category</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Queries</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Rows written</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Write %</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Writes/call</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Rows read</TableHead>
                  <TableHead className="px-3 py-2 text-right text-xs">Read %</TableHead>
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
        </div>
      )}
    </AdminPanel>
  );
}

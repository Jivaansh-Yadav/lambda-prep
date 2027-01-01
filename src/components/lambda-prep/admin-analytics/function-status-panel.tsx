import { Activity, RefreshCw } from 'lucide-react';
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
import type { AdminFunctionsUsageResult } from '@/lib/admin-functions-usage-server';
import { CF_FUNCTIONS_FREE_DAILY_LIMIT } from '@/lib/function-status-categories';
import { computeQuotaPct } from '@/lib/d1-usage-categories';
import { SortableHead, useSortState } from './admin-table-sort';
import { ADMIN_TONE_STYLES, AdminPanel, ExportCsvButton, downloadCsv } from './admin-ui';

type EndpointSortField =
  | 'label'
  | 'invocations'
  | 'sharePct'
  | 'successCount'
  | 'error4xxCount'
  | 'error5xxCount'
  | 'avgLatencyMs'
  | 'errorRatePct';

function barTone(pct: number) {
  if (pct >= 75) return ADMIN_TONE_STYLES.rose;
  if (pct >= 40) return ADMIN_TONE_STYLES.amber;
  return ADMIN_TONE_STYLES.emerald;
}

export function FunctionStatusPanel({
  functionsUsage,
  loading,
  onRefresh,
}: {
  functionsUsage: AdminFunctionsUsageResult | null;
  loading: boolean;
  onRefresh?: () => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [sort, onSort] = useSortState<EndpointSortField>('invocations', {
    textKeys: ['label'],
    initialDir: 'desc',
  });

  const sortedEndpoints = useMemo(() => {
    const list = functionsUsage?.endpoints ?? [];
    const mult = sort.dir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sort.key === 'label') return a.label.localeCompare(b.label) * mult;
      return (a[sort.key] - b[sort.key] || b.invocations - a.invocations) * mult;
    });
  }, [functionsUsage, sort]);

  const totalRequests = functionsUsage?.totalRequests ?? 0;
  const dailyLimit = functionsUsage?.dailyLimit ?? CF_FUNCTIONS_FREE_DAILY_LIMIT;
  const quotaPct = functionsUsage?.quotaPct ?? computeQuotaPct(totalRequests, dailyLimit);
  const errorRatePct = functionsUsage?.errorRatePct ?? 0;
  const totalErrors = functionsUsage?.totalErrors ?? 0;
  const totalWorkerInvocations = useMemo(
    () => sortedEndpoints.reduce((s, r) => s + r.invocations, 0),
    [sortedEndpoints],
  );

  const panelTone =
    quotaPct >= 75 || errorRatePct >= 10
      ? 'rose'
      : quotaPct >= 40 || errorRatePct >= 3
        ? 'amber'
        : 'emerald';
  const reqTone = barTone(quotaPct);
  const errTone = errorRatePct >= 10 ? ADMIN_TONE_STYLES.rose : errorRatePct >= 3 ? ADMIN_TONE_STYLES.amber : ADMIN_TONE_STYLES.emerald;

  const hasRows = sortedEndpoints.length > 0 || (functionsUsage?.scripts.length ?? 0) > 0;

  const handleExportCsv = () => {
    if (!functionsUsage) return;
    downloadCsv(
      `lambda-prep-functions-status-${functionsUsage.todayUtcDay}.csv`,
      ['Endpoint Category', 'Path', 'Invocations', 'Share %', '2xx Success', '4xx Client Error', '5xx Server Error', 'Error %', 'Avg Latency (ms)'],
      sortedEndpoints.map((row) => [
        row.label,
        row.endpoint,
        row.invocations,
        row.sharePct.toFixed(1),
        row.successCount,
        row.error4xxCount,
        row.error5xxCount,
        row.errorRatePct.toFixed(1),
        row.avgLatencyMs.toFixed(1),
      ]),
    );
  };

  return (
    <>
      <AdminPanel tone={panelTone} className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${reqTone.iconBg}`}>
              <Activity size={17} />
            </span>
            <div>
              <p className="font-semibold text-foreground">
                Cloudflare Functions daily quota &amp; API invocations (UTC)
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {functionsUsage?.graphqlConfigured
                  ? `Live GraphQL (${functionsUsage.todayUtcDay}) · Resets in ${functionsUsage.resetCountdownLabel} (00:00 UTC) · ${sortedEndpoints.length} API buckets`
                  : `Resets daily at 00:00 UTC${functionsUsage?.resetCountdownLabel ? ` (in ${functionsUsage.resetCountdownLabel})` : ''} · Worker isolate endpoint tracking`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!hasRows}
              onClick={() => setModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/35 bg-[var(--blue-soft)] px-3 text-xs font-semibold text-primary transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              View functions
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
                {loading ? 'Checking…' : 'Refresh Functions'}
              </Button>
            )}
          </div>
        </div>

        {/* Dual UTC Function Quota & Error Gauges */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-border/80 bg-background/60 p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">Function invocations (free cap)</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {functionsUsage?.graphqlConfigured ? '' : '~'}
                {totalRequests.toLocaleString()} / {dailyLimit.toLocaleString()} ({quotaPct.toFixed(1)}%)
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <div
                className={`h-full rounded-full transition-all ${reqTone.barBg}`}
                style={{ width: `${Math.max(totalRequests > 0 ? 2 : 0, quotaPct)}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-border/80 bg-background/60 p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">Function errors &amp; Isolate calls</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {totalErrors.toLocaleString()} err ({errorRatePct.toFixed(1)}%) · {totalWorkerInvocations.toLocaleString()} live calls
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <div
                className={`h-full rounded-full transition-all ${errTone.barBg}`}
                style={{ width: `${Math.min(100, Math.max(errorRatePct > 0 ? 4 : 0, errorRatePct * 4))}%` }}
              />
            </div>
          </div>
        </div>

        {functionsUsage?.graphqlNote && (
          <div className="rounded-xl border border-dashed border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            {functionsUsage.graphqlNote}
          </div>
        )}
      </AdminPanel>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="flex max-h-[88dvh] max-w-5xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
          <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pr-7 text-left">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <Activity size={16} className="text-primary" aria-hidden="true" />
                Function invocations by API &amp; Cloudflare GraphQL workers
              </DialogTitle>
              {functionsUsage && (
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {functionsUsage.todayUtcDay} · {totalRequests.toLocaleString()} / {dailyLimit.toLocaleString()} daily calls ({quotaPct.toFixed(1)}%) · Resets in {functionsUsage.resetCountdownLabel}
                </p>
              )}
            </div>
            <ExportCsvButton onClick={handleExportCsv} />
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-auto pr-1">
            <div className="overflow-hidden rounded-xl border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted hover:bg-muted">
                    <SortableHead label="API Endpoint" column="label" sort={sort} onSort={onSort} className="px-3 py-2 text-xs" />
                    <SortableHead label="Calls" column="invocations" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                    <SortableHead label="Share %" column="sharePct" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                    <SortableHead label="2xx OK" column="successCount" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                    <SortableHead label="4xx" column="error4xxCount" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                    <SortableHead label="5xx / 1027" column="error5xxCount" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                    <SortableHead label="Latency" column="avgLatencyMs" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                    <SortableHead label="Err %" column="errorRatePct" sort={sort} onSort={onSort} className="px-3 py-2 text-right text-xs" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedEndpoints.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell className="px-3 py-2">
                        <div className="text-xs font-semibold text-foreground">{row.label}</div>
                        <div className="font-mono text-[10.5px] text-muted-foreground">{row.endpoint}</div>
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                        {row.invocations.toLocaleString()}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {row.sharePct.toFixed(1)}%
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                        {row.successCount.toLocaleString()}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                        {row.error4xxCount.toLocaleString()}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-rose-600 dark:text-rose-400">
                        {row.error5xxCount.toLocaleString()}
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                        {row.avgLatencyMs.toFixed(0)} ms
                      </TableCell>
                      <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {row.errorRatePct.toFixed(1)}%
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {functionsUsage && functionsUsage.scripts.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-border">
                <div className="border-b border-border bg-muted/60 px-3 py-2 text-xs font-semibold text-foreground">
                  Cloudflare GraphQL Edge Scripts (UTC Today)
                </div>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted hover:bg-muted">
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted-foreground">Script Name</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted-foreground">Requests</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted-foreground">Share %</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted-foreground">Errors</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted-foreground">Subrequests</th>
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted-foreground">CPU p50 / p99</th>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {functionsUsage.scripts.map((scr) => (
                      <TableRow key={scr.scriptName}>
                        <TableCell className="px-3 py-2 font-mono text-xs font-semibold text-foreground">
                          {scr.scriptName}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {scr.requests.toLocaleString()}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {scr.sharePct.toFixed(1)}%
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {scr.errors.toLocaleString()} ({scr.errorRatePct.toFixed(1)}%)
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {scr.subrequests.toLocaleString()}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {scr.cpuMsP50.toFixed(1)} / {scr.cpuMsP99.toFixed(1)} ms
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitCompareArrows,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ADMIN_TONE_STYLES,
  ExportCsvButton,
  ResourceDeltaBadge,
  downloadCsv,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import { Md5CoverageStrip } from '@/components/lambda-prep/admin-analytics/md5-coverage-strip';
import { Button } from '@/components/ui/button';
import {
  ModalClose,
  ModalDescription,
  ModalRoot,
  ModalSurface,
  ModalTitle,
} from '@/components/lambda-prep/modal';
import {
  getResourceCatalogueHistory,
  type ResourceCatalogueHistoryResult,
} from '@/lib/admin-server';
import {
  RESOURCE_CLASSES,
  RESOURCE_CLASS_LABELS,
  getClassSubjectBreakdown,
  isSafeGithubUrl,
  type CatalogueWorkflowRunRow,
  type ResourceClassSlug,
  type ResourceCountsSummary,
} from '@/lib/resource-catalogue';

type TableViewMode = 'types' | 'sums' | 'diff';

const INT_FORMATTER = new Intl.NumberFormat('en-IN');

function formatNum(n: number): string {
  return INT_FORMATTER.format(n);
}

function formatRunDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

function formatTrigger(event: string): string {
  if (event === 'schedule') return 'Scheduled';
  if (event === 'workflow_dispatch') return 'Manual';
  return event;
}

function DeltaLabel({ delta, compact = false }: { delta: number | null; compact?: boolean }) {
  if (delta === null) {
    return compact ? null : <span className="font-mono text-xs text-muted-foreground">—</span>;
  }
  return <ResourceDeltaBadge delta={delta} size="xs" />;
}

function SummaryStrip({
  label,
  counts,
  previousCounts,
  delta,
}: {
  label: string;
  counts: ResourceCountsSummary;
  previousCounts: ResourceCountsSummary | null;
  delta: number | null;
}) {
  const cisceIcse = counts.bySource.cisce['icse-9'].total + counts.bySource.cisce['icse-10'].total;
  const cisceIsc = counts.bySource.cisce['isc-11'].total + counts.bySource.cisce['isc-12'].total;
  const commIcse = counts.bySource.community['icse-9'].total + counts.bySource.community['icse-10'].total;
  const commIsc = counts.bySource.community['isc-11'].total + counts.bySource.community['isc-12'].total;
  const subjectsDelta = previousCounts ? counts.subjectsTotal - previousCounts.subjectsTotal : null;
  const miscDelta = previousCounts ? counts.miscTotal - previousCounts.miscTotal : null;

  const inlineDelta = (value: number | null) => {
    if (value === null || value === 0) return null;
    const tone = value > 0 ? 'text-[var(--green-ink)]' : 'text-[var(--rose-ink)]';
    const sign = value > 0 ? '+' : '';
    return <span className={`ml-0.5 font-mono font-medium ${tone}`}>({sign}{formatNum(value)})</span>;
  };

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
      <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.indigo.border} ${ADMIN_TONE_STYLES.indigo.surface}`}>
        <p className="text-xs font-medium text-muted-foreground">{label} · Grand total</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {formatNum(counts.grandTotal)}
          </span>
          {delta !== null && <DeltaLabel delta={delta} compact />}
        </div>
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">
          Subjects {formatNum(counts.subjectsTotal)}{inlineDelta(subjectsDelta)} · Misc {formatNum(counts.miscTotal)}{inlineDelta(miscDelta)}
        </p>
      </div>

      <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.teal.border} ${ADMIN_TONE_STYLES.teal.surface}`}>
        <p className="text-xs font-medium text-muted-foreground">Official CISCE sum</p>
        <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
          {formatNum(counts.sourceSums.cisce)}
        </p>
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">
          ICSE {formatNum(cisceIcse)} · ISC {formatNum(cisceIsc)}
        </p>
      </div>

      <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.violet.border} ${ADMIN_TONE_STYLES.violet.surface}`}>
        <p className="text-xs font-medium text-muted-foreground">Community sum</p>
        <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
          {formatNum(counts.sourceSums.community)}
        </p>
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">
          ICSE {formatNum(commIcse)} · ISC {formatNum(commIsc)}
        </p>
      </div>

      <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.amber.border} ${ADMIN_TONE_STYLES.amber.surface}`}>
        <p className="text-xs font-medium text-muted-foreground">Board sums</p>
        <p className="mt-1.5 font-mono text-lg font-bold tracking-tight tabular-nums text-foreground">
          ICSE {formatNum(counts.boardSums.icse)}
          <span className="mx-1.5 font-normal text-muted-foreground">/</span>
          ISC {formatNum(counts.boardSums.isc)}
        </p>
        <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
          9th {formatNum(counts.classSums['icse-9'])} · 10th {formatNum(counts.classSums['icse-10'])} · 11th{' '}
          {formatNum(counts.classSums['isc-11'])} · 12th {formatNum(counts.classSums['isc-12'])}
        </p>
      </div>
    </div>
  );
}

function RunSubjectDrawer({
  counts,
  previousCounts,
  snapshotSha,
  commitUrl,
  committedChanges,
}: {
  counts: ResourceCountsSummary;
  previousCounts: ResourceCountsSummary | null;
  snapshotSha: string | null;
  commitUrl: string | null;
  committedChanges: boolean;
}) {
  const [selectedClass, setSelectedClass] = useState<ResourceClassSlug>('icse-10');
  const breakdown = useMemo(
    () => getClassSubjectBreakdown(counts, previousCounts, selectedClass),
    [counts, previousCounts, selectedClass],
  );

  return (
    <div className="bg-muted/20 px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center gap-1 rounded-md border bg-background p-0.5"
          role="tablist"
          aria-label="Class breakdown"
        >
          {RESOURCE_CLASSES.map((cls) => {
            const active = selectedClass === cls;
            return (
              <button
                key={cls}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedClass(cls)}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {RESOURCE_CLASS_LABELS[cls]}{' '}
                <span className={`ml-1 font-mono tabular-nums ${active ? 'opacity-90' : 'opacity-70'}`}>
                  {formatNum(counts.classSums[cls])}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span>{committedChanges ? 'Committed dataset update' : 'Unchanged from previous snapshot'}</span>
          {snapshotSha && isSafeGithubUrl(commitUrl) ? (
            <a
              href={commitUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
            >
              {snapshotSha.slice(0, 7)}
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          ) : snapshotSha ? (
            <span className="font-mono">{snapshotSha.slice(0, 7)}</span>
          ) : null}
        </div>
      </div>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-border/70 bg-background">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/30 text-left text-muted-foreground">
              <th className="px-3 py-2 font-medium">Subject</th>
              <th className="px-3 py-2 text-right font-medium">Official CISCE</th>
              <th className="px-3 py-2 text-right font-medium">Community</th>
              <th className="px-3 py-2 text-right font-medium">Subject sum</th>
              <th className="px-3 py-2 text-right font-medium">Change</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {breakdown.rows.map((row) => (
              <tr key={row.subject} className="hover:bg-muted/20">
                <td className="px-3 py-1.5 font-medium text-foreground">{row.subject}</td>
                <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted-foreground">
                  {formatNum(row.cisce)}
                </td>
                <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted-foreground">
                  {formatNum(row.community)}
                </td>
                <td className="px-3 py-1.5 text-right font-mono font-medium tabular-nums text-foreground">
                  {formatNum(row.total)}
                </td>
                <td className="px-3 py-1.5 text-right">
                  <DeltaLabel delta={row.delta} />
                </td>
              </tr>
            ))}
            <tr className="bg-muted/10 text-muted-foreground">
              <td className="px-3 py-1.5 italic">Misc / uncategorised</td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                {formatNum(breakdown.misc.cisce)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                {formatNum(breakdown.misc.community)}
              </td>
              <td className="px-3 py-1.5 text-right font-mono font-medium tabular-nums text-foreground">
                {formatNum(breakdown.misc.total)}
              </td>
              <td className="px-3 py-1.5 text-right">
                <DeltaLabel delta={breakdown.misc.delta} />
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/30 font-semibold text-foreground">
              <td className="px-3 py-2">{RESOURCE_CLASS_LABELS[selectedClass]} sum</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNum(breakdown.totals.cisce)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNum(breakdown.totals.community)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNum(breakdown.totals.total)}
              </td>
              <td className="px-3 py-2 text-right">
                <DeltaLabel delta={breakdown.totals.delta} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function RunDiffViewer({
  runs,
  baseRunId,
  targetRunId,
  onBaseChange,
  onTargetChange,
}: {
  runs: CatalogueWorkflowRunRow[];
  baseRunId: number | null;
  targetRunId: number | null;
  onBaseChange: (id: number) => void;
  onTargetChange: (id: number) => void;
}) {
  const [selectedClass, setSelectedClass] = useState<ResourceClassSlug>('icse-10');
  const completedRuns = useMemo(() => runs.filter((r) => r.counts !== null), [runs]);

  const baseRun = useMemo(
    () => completedRuns.find((r) => r.runId === baseRunId) ?? completedRuns[1] ?? completedRuns[0] ?? null,
    [completedRuns, baseRunId],
  );
  const targetRun = useMemo(
    () => completedRuns.find((r) => r.runId === targetRunId) ?? completedRuns[0] ?? null,
    [completedRuns, targetRunId],
  );

  const breakdown = useMemo(() => {
    if (!targetRun?.counts) return null;
    return getClassSubjectBreakdown(targetRun.counts, baseRun?.counts ?? null, selectedClass);
  }, [targetRun, baseRun, selectedClass]);

  const changes = breakdown?.changes ?? null;

  if (completedRuns.length < 2 || !baseRun?.counts || !targetRun?.counts) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-muted/25 px-5 py-10 text-center text-sm text-muted-foreground">
        At least two completed workflow runs with captured counts are needed to compare differences.
      </div>
    );
  }

  const grandDelta = targetRun.counts.grandTotal - baseRun.counts.grandTotal;
  const cisceDelta = targetRun.counts.sourceSums.cisce - baseRun.counts.sourceSums.cisce;
  const commDelta = targetRun.counts.sourceSums.community - baseRun.counts.sourceSums.community;
  const miscDelta = targetRun.counts.miscTotal - baseRun.counts.miscTotal;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-border bg-muted/30 p-4">
        <label className="flex min-w-[210px] flex-1 flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          Baseline run (Before / Rollback target)
          <select
            value={baseRun.runId}
            onChange={(e) => onBaseChange(Number(e.target.value))}
            className="h-9 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground"
          >
            {completedRuns.map((r) => (
              <option key={r.runId} value={r.runId}>
                #{r.runNumber || r.runId} · {formatRunDate(r.createdAt)} ({formatNum(r.counts!.grandTotal)} files)
              </option>
            ))}
          </select>
        </label>

        <span className="hidden pb-2 text-muted-foreground sm:inline">→</span>

        <label className="flex min-w-[210px] flex-1 flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          Compare run (After)
          <select
            value={targetRun.runId}
            onChange={(e) => onTargetChange(Number(e.target.value))}
            className="h-9 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground"
          >
            {completedRuns.map((r) => (
              <option key={r.runId} value={r.runId}>
                #{r.runNumber || r.runId} · {formatRunDate(r.createdAt)} ({formatNum(r.counts!.grandTotal)} files)
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* High-level net delta strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Net change (Grand total)', val: grandDelta, base: baseRun.counts.grandTotal, next: targetRun.counts.grandTotal },
          { label: 'Official CISCE', val: cisceDelta, base: baseRun.counts.sourceSums.cisce, next: targetRun.counts.sourceSums.cisce },
          { label: 'Community', val: commDelta, base: baseRun.counts.sourceSums.community, next: targetRun.counts.sourceSums.community },
          { label: 'Misc / uncategorised', val: miscDelta, base: baseRun.counts.miscTotal, next: targetRun.counts.miscTotal },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">{item.label}</p>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                {formatNum(item.base)} → {formatNum(item.next)}
              </span>
              <ResourceDeltaBadge delta={item.val} size="xs" />
            </div>
          </div>
        ))}
      </div>

      {/* Rollback reference */}
      {baseRun.snapshotSha && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--amber-ink)]/30 bg-[var(--amber-soft)]/50 px-4 py-3 text-xs text-foreground">
          <div>
            <p className="font-semibold">Rollback reference · Run #{baseRun.runNumber || baseRun.runId}</p>
            <p className="mt-0.5 text-muted-foreground">
              Restore the dataset snapshot with <span className="font-mono text-foreground">git revert {baseRun.snapshotSha.slice(0, 7)}..HEAD</span> or open the commit in GitHub.
            </p>
          </div>
          {isSafeGithubUrl(baseRun.commitUrl) && (
            <a
              href={baseRun.commitUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 font-mono font-semibold text-primary hover:underline"
            >
              Inspect {baseRun.snapshotSha.slice(0, 7)} <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      {/* Per-class subject diff table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-md border bg-background p-0.5" role="tablist">
            {RESOURCE_CLASSES.map((cls) => {
              const active = selectedClass === cls;
              const classDelta = targetRun.counts!.classSums[cls] - baseRun.counts!.classSums[cls];
              return (
                <button
                  key={cls}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedClass(cls)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{RESOURCE_CLASS_LABELS[cls]}</span>
                  {classDelta !== 0 && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        active
                          ? 'opacity-90'
                          : classDelta > 0
                            ? 'text-[var(--green-ink)]'
                            : 'text-[var(--rose-ink)]'
                      }`}
                    >
                      {classDelta > 0 ? `+${formatNum(classDelta)}` : formatNum(classDelta)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {!changes || (changes.changedSubjects === 0 && changes.miscDelta === 0) ? (
              'No subject count changes in this class'
            ) : (
              <>
                <span>
                  {changes.changedSubjects === 0
                    ? 'Misc updated'
                    : `${changes.changedSubjects} subject${changes.changedSubjects === 1 ? '' : 's'} changed`}
                </span>
                {changes.addedResources > 0 && (
                  <span className="font-mono font-medium tabular-nums text-[var(--green-ink)]">
                    +{formatNum(changes.addedResources)} added
                  </span>
                )}
                {changes.removedResources > 0 && (
                  <span className="font-mono font-medium tabular-nums text-[var(--rose-ink)]">
                    −{formatNum(changes.removedResources)} removed
                  </span>
                )}
                {changes.addedResources > 0 && changes.removedResources > 0 && (
                  <ResourceDeltaBadge delta={changes.netResources} size="xs" />
                )}
              </>
            )}
          </span>
        </div>

        {breakdown && (
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Subject</th>
                  <th className="px-3 py-2 text-right font-medium">CISCE (after)</th>
                  <th className="px-3 py-2 text-right font-medium">Community (after)</th>
                  <th className="px-3 py-2 text-right font-medium">Total (after)</th>
                  <th className="px-4 py-2 text-right font-medium">Diff vs #{baseRun.runNumber || baseRun.runId}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {breakdown.rows.map((row) => {
                  const hasChange = row.delta !== null && row.delta !== 0;
                  return (
                    <tr
                      key={row.subject}
                      className={
                        row.delta && row.delta > 0
                          ? 'bg-[var(--green-soft)]/35'
                          : row.delta && row.delta < 0
                            ? 'bg-[var(--rose-soft)]/35'
                            : 'hover:bg-muted/20'
                      }
                    >
                      <td className={`px-4 py-2 ${hasChange ? 'font-semibold text-foreground' : 'font-medium text-foreground'}`}>
                        {row.subject}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{formatNum(row.cisce)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{formatNum(row.community)}</td>
                      <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-foreground">{formatNum(row.total)}</td>
                      <td className="px-4 py-2 text-right">
                        <DeltaLabel delta={row.delta} />
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-muted/15 text-muted-foreground">
                  <td className="px-4 py-2 italic">Misc / uncategorised</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatNum(breakdown.misc.cisce)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{formatNum(breakdown.misc.community)}</td>
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-foreground">{formatNum(breakdown.misc.total)}</td>
                  <td className="px-4 py-2 text-right">
                    <DeltaLabel delta={breakdown.misc.delta} />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function runStatusText(run: CatalogueWorkflowRunRow): string {
  if (run.status !== 'completed') {
    return run.status === 'queued' ? 'Queued' : 'In progress';
  }
  if (run.conclusion === 'success') {
    return run.committedChanges ? 'Committed' : 'No changes';
  }
  if (run.conclusion === 'cancelled') return 'Cancelled';
  if (run.conclusion === 'failure') return 'Failed';
  return run.conclusion ?? 'Done';
}

export function ResourceCatalogueModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [result, setResult] = useState<ResourceCatalogueHistoryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<TableViewMode>('types');
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [diffBaseRunId, setDiffBaseRunId] = useState<number | null>(null);
  const [diffTargetRunId, setDiffTargetRunId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getResourceCatalogueHistory({ data: { limit: 15 } });
      setResult(res);
    } catch {
      setResult({
        ok: false,
        reason: 'Could not reach the server to load the resource catalogue.',
        localSnapshot: null,
        md5Coverage: null,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  const runs = useMemo(() => (result?.ok ? result.runs : []), [result]);

  const latestCompletedRun = useMemo(
    () => runs.find((r) => r.counts !== null) ?? null,
    [runs],
  );

  // Map each runId to the preceding completed run's counts for subject-level deltas.
  const previousCountsByRunId = useMemo(() => {
    const map = new Map<number, ResourceCountsSummary | null>();
    let prev: ResourceCountsSummary | null = null;
    for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i]!;
      map.set(r.runId, prev);
      if (r.counts) prev = r.counts;
    }
    return map;
  }, [runs]);

  const summaryCounts = latestCompletedRun?.counts ?? result?.localSnapshot ?? null;
  const summaryLabel = latestCompletedRun
    ? `Latest run #${latestCompletedRun.runNumber || latestCompletedRun.runId}`
    : 'Current site build';

  function handleExportCatalogue() {
    downloadCsv(
      'lambda-prep-resource-catalogue',
      [
        'Run',
        'Date',
        'Event',
        'Status',
        'CISCE ICSE 9',
        'CISCE ICSE 10',
        'CISCE ISC 11',
        'CISCE ISC 12',
        'CISCE Sum',
        'Community ICSE 9',
        'Community ICSE 10',
        'Community ISC 11',
        'Community ISC 12',
        'Community Sum',
        'Misc',
        'Grand Total',
        'Delta',
      ],
      runs.map((r) => [
        `#${r.runNumber || r.runId}`,
        r.createdAt,
        formatTrigger(r.event),
        runStatusText(r),
        r.counts?.bySource.cisce['icse-9'].total ?? '',
        r.counts?.bySource.cisce['icse-10'].total ?? '',
        r.counts?.bySource.cisce['isc-11'].total ?? '',
        r.counts?.bySource.cisce['isc-12'].total ?? '',
        r.counts?.sourceSums.cisce ?? '',
        r.counts?.bySource.community['icse-9'].total ?? '',
        r.counts?.bySource.community['icse-10'].total ?? '',
        r.counts?.bySource.community['isc-11'].total ?? '',
        r.counts?.bySource.community['isc-12'].total ?? '',
        r.counts?.sourceSums.community ?? '',
        r.counts?.miscTotal ?? '',
        r.counts?.grandTotal ?? '',
        r.deltaFromPrevious ?? '',
      ]),
    );
  }

  return (
    <ModalRoot open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <ModalSurface
        overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-3 sm:p-5"
        className="flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-muted/50 px-6 py-5">
          <div className="min-w-0">
            <ModalTitle asChild>
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                Resource catalogue history
              </h2>
            </ModalTitle>
            <ModalDescription asChild>
              <p className="mt-1 text-sm text-muted-foreground">
                {result?.ok ? (
                  <>
                    <span className="font-mono">{result.repo}</span> ·{' '}
                    <span className="font-mono">{result.workflowFile}</span> · {runs.length} workflow run
                    {runs.length === 1 ? '' : 's'}
                  </>
                ) : (
                  'Per-run resource counts and deltas from the update-resources GitHub Actions workflow.'
                )}
              </p>
            </ModalDescription>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ExportCsvButton onClick={handleExportCatalogue} disabled={runs.length === 0} />
            <Button
              variant="outline"
              size="icon"
              onClick={() => void load()}
              disabled={loading}
              title="Refresh catalogue history"
              aria-label="Refresh catalogue history"
              className="h-9 w-9 rounded-xl"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            </Button>
            <ModalClose asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close resource catalogue"
                onClick={onClose}
                className="h-9 w-9 rounded-full"
              >
                <X size={18} />
              </Button>
            </ModalClose>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loading && !result && (
            <div className="space-y-4" aria-busy="true" aria-label="Loading resource catalogue">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[0, 1, 2, 3].map((k) => (
                  <div key={k} className="h-24 animate-pulse rounded-lg border bg-muted/30" />
                ))}
              </div>
              <div className="space-y-2 rounded-lg border p-3">
                {[0, 1, 2, 3, 4, 5].map((k) => (
                  <div key={k} className="h-9 animate-pulse rounded bg-muted/30" />
                ))}
              </div>
            </div>
          )}

          {result && !result.ok && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3">
              <p className="text-sm text-destructive">{result.reason}</p>
              <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
                Try again
              </Button>
            </div>
          )}

          {summaryCounts && (
            <SummaryStrip
              label={summaryLabel}
              counts={summaryCounts}
              previousCounts={
                latestCompletedRun ? (previousCountsByRunId.get(latestCompletedRun.runId) ?? null) : null
              }
              delta={latestCompletedRun?.deltaFromPrevious ?? null}
            />
          )}

          {result?.md5Coverage && <Md5CoverageStrip coverage={result.md5Coverage} />}

          {result?.ok && runs.length === 0 && (
            <div className="rounded-lg border bg-muted/20 px-4 py-8 text-center">
              <p className="text-sm font-medium text-foreground">No workflow runs recorded yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Run <span className="font-mono">{result.workflowFile}</span> once to populate per-run
                resource counts here.
              </p>
            </div>
          )}

          {result?.ok && runs.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="inline-flex items-center gap-1 rounded-xl border border-border bg-muted p-1"
                  role="tablist"
                  aria-label="Catalogue table view"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'types'}
                    onClick={() => setViewMode('types')}
                    className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                      viewMode === 'types'
                        ? 'bg-card text-primary shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    All resource types
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'sums'}
                    onClick={() => setViewMode('sums')}
                    className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                      viewMode === 'sums'
                        ? 'bg-card text-primary shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Class &amp; board sums
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'diff'}
                    onClick={() => setViewMode('diff')}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                      viewMode === 'diff'
                        ? 'bg-card text-primary shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <GitCompareArrows size={13} aria-hidden="true" />
                    Compare / Diff
                  </button>
                </div>

                <p className="text-xs text-muted-foreground sm:text-sm">
                  {viewMode === 'diff'
                    ? 'Compare any two workflow runs side by side with rollback commit reference.'
                    : 'Click any completed run to inspect its per-subject and misc breakdown.'}
                </p>
              </div>

              {viewMode === 'diff' ? (
                <RunDiffViewer
                  runs={runs}
                  baseRunId={diffBaseRunId}
                  targetRunId={diffTargetRunId}
                  onBaseChange={setDiffBaseRunId}
                  onTargetChange={setDiffTargetRunId}
                />
              ) : (
              <div className="overflow-x-auto rounded-2xl border border-border/70">
                {viewMode === 'types' ? (
                  <table className="w-full min-w-[920px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                        <th rowSpan={2} className="px-3 py-2 text-left font-medium align-bottom">
                          Workflow run
                        </th>
                        <th colSpan={5} className="border-l px-2 py-1.5 text-center font-medium text-foreground">
                          Official CISCE
                        </th>
                        <th colSpan={5} className="border-l px-2 py-1.5 text-center font-medium text-foreground">
                          Community
                        </th>
                        <th rowSpan={2} className="border-l px-3 py-2 text-right font-medium align-bottom text-foreground">
                          Grand total
                        </th>
                      </tr>
                      <tr className="border-b bg-muted/25 text-[11px] text-muted-foreground">
                        <th className="border-l px-2.5 py-1.5 text-right font-medium">ICSE 9</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">ICSE 10</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">ISC 11</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">ISC 12</th>
                        <th className="bg-muted/35 px-2.5 py-1.5 text-right font-semibold text-foreground">Sum</th>
                        <th className="border-l px-2.5 py-1.5 text-right font-medium">ICSE 9</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">ICSE 10</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">ISC 11</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">ISC 12</th>
                        <th className="bg-muted/35 px-2.5 py-1.5 text-right font-semibold text-foreground">Sum</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {runs.map((run) => {
                        const expanded = expandedRunId === run.runId;
                        const canExpand = Boolean(run.counts);
                        const c = run.counts;
                        return (
                          <Fragment key={run.runId}>
                            <tr
                              className={`transition-colors ${
                                canExpand ? 'cursor-pointer hover:bg-muted/25' : 'opacity-70'
                              } ${expanded ? 'bg-muted/30' : ''}`}
                              onClick={() => {
                                if (!canExpand) return;
                                setExpandedRunId((curr) => (curr === run.runId ? null : run.runId));
                              }}
                            >
                              <td className="px-3 py-2.5">
                                <div className="flex items-start gap-2">
                                  <button
                                    type="button"
                                    disabled={!canExpand}
                                    aria-expanded={expanded}
                                    aria-label={`Inspect run #${run.runNumber || run.runId} subject breakdown`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!canExpand) return;
                                      setExpandedRunId((curr) => (curr === run.runId ? null : run.runId));
                                    }}
                                    className="mt-0.5 text-muted-foreground disabled:opacity-30"
                                  >
                                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </button>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      {isSafeGithubUrl(run.htmlUrl) ? (
                                        <a
                                          href={run.htmlUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          className="font-mono font-semibold text-primary hover:underline"
                                        >
                                          #{run.runNumber || run.runId}
                                        </a>
                                      ) : (
                                        <span className="font-mono font-semibold">
                                          #{run.runNumber || run.runId}
                                        </span>
                                      )}
                                      <span className="text-[11px] text-muted-foreground">
                                        · {formatTrigger(run.event)} · {runStatusText(run)}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                                      {formatRunDate(run.createdAt)}
                                    </p>
                                  </div>
                                </div>
                              </td>

                              {c ? (
                                <>
                                  <td className="border-l px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.cisce['icse-9'].total)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.cisce['icse-10'].total)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.cisce['isc-11'].total)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.cisce['isc-12'].total)}
                                  </td>
                                  <td className="bg-muted/20 px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                                    {formatNum(c.sourceSums.cisce)}
                                  </td>

                                  <td className="border-l px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.community['icse-9'].total)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.community['icse-10'].total)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.community['isc-11'].total)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.bySource.community['isc-12'].total)}
                                  </td>
                                  <td className="bg-muted/20 px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                                    {formatNum(c.sourceSums.community)}
                                  </td>

                                  <td className="border-l px-3 py-2.5 text-right">
                                    <div className="font-mono font-semibold tabular-nums text-foreground">
                                      {formatNum(c.grandTotal)}
                                    </div>
                                    <div>
                                      <DeltaLabel delta={run.deltaFromPrevious} compact />
                                    </div>
                                  </td>
                                </>
                              ) : (
                                <td
                                  colSpan={11}
                                  className="border-l px-3 py-2.5 text-center text-muted-foreground"
                                >
                                  No counts captured ({runStatusText(run).toLowerCase()})
                                </td>
                              )}
                            </tr>

                            {expanded && c && (
                              <tr>
                                <td colSpan={12} className="p-0">
                                  <RunSubjectDrawer
                                    counts={c}
                                    previousCounts={previousCountsByRunId.get(run.runId) ?? null}
                                    snapshotSha={run.snapshotSha}
                                    commitUrl={run.commitUrl}
                                    committedChanges={run.committedChanges}
                                  />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full min-w-[880px] border-collapse text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                        <th className="px-3 py-2 text-left font-medium">Workflow run</th>
                        <th className="border-l px-2.5 py-2 text-right font-medium">ICSE 9</th>
                        <th className="px-2.5 py-2 text-right font-medium">ICSE 10</th>
                        <th className="bg-muted/35 px-2.5 py-2 text-right font-semibold text-foreground">
                          ICSE sum
                        </th>
                        <th className="border-l px-2.5 py-2 text-right font-medium">ISC 11</th>
                        <th className="px-2.5 py-2 text-right font-medium">ISC 12</th>
                        <th className="bg-muted/35 px-2.5 py-2 text-right font-semibold text-foreground">
                          ISC sum
                        </th>
                        <th className="border-l px-2.5 py-2 text-right font-medium">CISCE sum</th>
                        <th className="px-2.5 py-2 text-right font-medium">Community sum</th>
                        <th className="px-2.5 py-2 text-right font-medium">Misc</th>
                        <th className="border-l px-3 py-2 text-right font-semibold text-foreground">
                          Grand total
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {runs.map((run) => {
                        const expanded = expandedRunId === run.runId;
                        const canExpand = Boolean(run.counts);
                        const c = run.counts;
                        return (
                          <Fragment key={run.runId}>
                            <tr
                              className={`transition-colors ${
                                canExpand ? 'cursor-pointer hover:bg-muted/25' : 'opacity-70'
                              } ${expanded ? 'bg-muted/30' : ''}`}
                              onClick={() => {
                                if (!canExpand) return;
                                setExpandedRunId((curr) => (curr === run.runId ? null : run.runId));
                              }}
                            >
                              <td className="px-3 py-2.5">
                                <div className="flex items-start gap-2">
                                  <button
                                    type="button"
                                    disabled={!canExpand}
                                    aria-expanded={expanded}
                                    aria-label={`Inspect run #${run.runNumber || run.runId} subject breakdown`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!canExpand) return;
                                      setExpandedRunId((curr) => (curr === run.runId ? null : run.runId));
                                    }}
                                    className="mt-0.5 text-muted-foreground disabled:opacity-30"
                                  >
                                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </button>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      {isSafeGithubUrl(run.htmlUrl) ? (
                                        <a
                                          href={run.htmlUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          className="font-mono font-semibold text-primary hover:underline"
                                        >
                                          #{run.runNumber || run.runId}
                                        </a>
                                      ) : (
                                        <span className="font-mono font-semibold">
                                          #{run.runNumber || run.runId}
                                        </span>
                                      )}
                                      <span className="text-[11px] text-muted-foreground">
                                        · {formatTrigger(run.event)} · {runStatusText(run)}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                                      {formatRunDate(run.createdAt)}
                                    </p>
                                  </div>
                                </div>
                              </td>

                              {c ? (
                                <>
                                  <td className="border-l px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.classSums['icse-9'])}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.classSums['icse-10'])}
                                  </td>
                                  <td className="bg-muted/20 px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                                    {formatNum(c.boardSums.icse)}
                                  </td>
                                  <td className="border-l px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.classSums['isc-11'])}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.classSums['isc-12'])}
                                  </td>
                                  <td className="bg-muted/20 px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                                    {formatNum(c.boardSums.isc)}
                                  </td>
                                  <td className="border-l px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.sourceSums.cisce)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.sourceSums.community)}
                                  </td>
                                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                    {formatNum(c.miscTotal)}
                                  </td>
                                  <td className="border-l px-3 py-2.5 text-right">
                                    <div className="font-mono font-semibold tabular-nums text-foreground">
                                      {formatNum(c.grandTotal)}
                                    </div>
                                    <div>
                                      <DeltaLabel delta={run.deltaFromPrevious} compact />
                                    </div>
                                  </td>
                                </>
                              ) : (
                                <td
                                  colSpan={10}
                                  className="border-l px-3 py-2.5 text-center text-muted-foreground"
                                >
                                  No counts captured ({runStatusText(run).toLowerCase()})
                                </td>
                              )}
                            </tr>

                            {expanded && c && (
                              <tr>
                                <td colSpan={11} className="p-0">
                                  <RunSubjectDrawer
                                    counts={c}
                                    previousCounts={previousCountsByRunId.get(run.runId) ?? null}
                                    snapshotSha={run.snapshotSha}
                                    commitUrl={run.commitUrl}
                                    committedChanges={run.committedChanges}
                                  />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              )}
            </div>
          )}

          {/* Fallback breakdown when GitHub history isn't configured but localSnapshot exists */}
          {result && !result.ok && result.localSnapshot && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Current site build subject breakdown
              </p>
              <div className="overflow-hidden rounded-lg border">
                <RunSubjectDrawer
                  counts={result.localSnapshot}
                  previousCounts={null}
                  snapshotSha={null}
                  commitUrl={null}
                  committedChanges={false}
                />
              </div>
            </div>
          )}
        </div>
      </ModalSurface>
    </ModalRoot>
  );
}

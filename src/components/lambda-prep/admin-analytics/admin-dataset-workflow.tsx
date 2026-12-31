import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  ExternalLink,
  GitCommit,
  Layers,
  Loader2,
  MinusCircle,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { ResourceCatalogueModal } from '@/components/lambda-prep/resource-catalogue-modal';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  getAdminLatestCommit,
  getDatasetUpdateOverview,
  getDatasetUpdateStatus,
  getResourceCatalogueHistory,
  triggerDatasetUpdate,
  type AdminLatestCommitResult,
} from '@/lib/admin-server';
import {
  ADMIN_TONE_STYLES,
  AdminPanel,
  ResourceDeltaBadge,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import type { CatalogueWorkflowRunRow, ResourceCountsSummary } from '@/lib/resource-catalogue';
import type { CatalogMd5Coverage } from '@/lib/resource-lookup-server';
import { Md5CoverageStrip } from '@/components/lambda-prep/admin-analytics/md5-coverage-strip';
import {
  WORKFLOW_CATEGORIES,
  categorizeRun,
  formatDuration,
  runProgress,
  statusTone,
  type CategoryGroup,
  type WorkflowRunStatus,
  type WorkflowRunSummary,
  type WorkflowStep,
} from '@/lib/workflow-progress';
import { formatRelativeTime } from './admin-table-sort';

export function LatestCommitCard() {
  const [state, setState] = useState<AdminLatestCommitResult | null>(null);

  useEffect(() => {
    getAdminLatestCommit({ data: {} })
      .then(setState)
      .catch(() => setState({ ok: false, reason: 'Could not load the latest commits.' }));
  }, []);

  const commits = state?.ok
    ? (state.commits?.length ? state.commits : [state.commit]).slice(0, 3)
    : [];

  const fadeClasses = ['opacity-100', 'opacity-65 hover:opacity-100', 'opacity-40 hover:opacity-100'];

  return (
    <AdminPanel tone="sky" className="flex h-full flex-col">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2.5 text-base font-semibold text-foreground">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.sky.iconBg}`}>
            <GitCommit size={17} />
          </span>
          Latest deploy commits
        </h3>
        <AdminCardInfo title="Latest deploy commits">
          <AdminInfoNote lead="Three most recent commits on the linked GitHub repository.">
            Sorted newest on top so you can verify whether the latest resource sync or code change is live. Hover older rows to bring them into full focus.
          </AdminInfoNote>
        </AdminCardInfo>
      </div>
      <div className="flex flex-1 flex-col gap-2.5">
        {!state && (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 size={15} className="animate-spin text-primary" /> Loading commits…
          </p>
        )}
        {state && !state.ok && <p className="text-sm text-muted-foreground">{state.reason}</p>}
        {state?.ok &&
          commits.map((commit, idx) => {
            const isLatest = idx === 0;
            return (
              <div
                key={commit.sha}
                className={`rounded-xl border border-border transition-opacity duration-150 ${
                  isLatest ? 'bg-background p-3.5' : 'bg-muted/35 px-3.5 py-2.5'
                } ${fadeClasses[idx] ?? 'opacity-40 hover:opacity-100'}`}
              >
                <a
                  href={commit.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex items-start justify-between gap-2.5"
                  title={commit.message}
                >
                  <span
                    className={`min-w-0 flex-1 leading-snug text-foreground group-hover:underline ${
                      isLatest ? 'line-clamp-2 text-sm font-medium' : 'line-clamp-1 text-[13px] font-medium'
                    }`}
                  >
                    {commit.message}
                  </span>
                  <ExternalLink
                    size={isLatest ? 15 : 13}
                    className="mt-0.5 shrink-0 text-primary"
                  />
                </a>
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                  <a
                    href={commit.htmlUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono font-semibold text-primary hover:underline"
                  >
                    {commit.shortSha}
                  </a>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{commit.authorName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{formatRelativeTime(commit.authoredAt)}</span>
                </div>
              </div>
            );
          })}
      </div>
    </AdminPanel>
  );
}

export type WorkflowTabSummary = {
  isRunning: boolean;
  delta: number | null;
  grandTotal: number | null;
};

export type DatasetWorkflowPanelProps = {
  rootFolderUrl: string | null;
  onFinished: () => void;
  onWorkflowSummary?: (summary: WorkflowTabSummary) => void;
};

const WORKFLOW_TONE_CLASS: Record<ReturnType<typeof statusTone>, string> = {
  success: 'text-emerald-600 dark:text-emerald-400',
  running: 'text-indigo-600 dark:text-indigo-400',
  queued: 'text-muted-foreground',
  failed: 'text-rose-600 dark:text-rose-400',
  skipped: 'text-muted-foreground/70',
  neutral: 'text-muted-foreground',
};

const WORKFLOW_BADGE_CLASS: Record<ReturnType<typeof statusTone>, string> = {
  success: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
  running: 'border-indigo-500/30 bg-indigo-500/12 text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-400/15 dark:text-indigo-300',
  queued: 'border-border bg-muted/70 text-muted-foreground',
  failed: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300',
  skipped: 'border-border bg-muted/60 text-muted-foreground',
  neutral: 'border-border bg-muted/60 text-muted-foreground',
};

function WorkflowStatusIcon({ status, conclusion, size = 15 }: { status: string; conclusion: string | null; size?: number }) {
  const tone = statusTone(status, conclusion);
  if (tone === 'running') return <Loader2 size={size} className="animate-spin text-indigo-600 dark:text-indigo-400" />;
  if (tone === 'success') return <CheckCircle2 size={size} className="text-emerald-600 dark:text-emerald-400" />;
  if (tone === 'failed') return <XCircle size={size} className="text-rose-600 dark:text-rose-400" />;
  if (tone === 'skipped') return <MinusCircle size={size} className="text-muted-foreground/70" />;
  return <CircleDashed size={size} className="text-muted-foreground" />;
}

function workflowConclusionLabel(status: string, conclusion: string | null): string {
  if (status === 'queued') return 'Queued';
  if (status === 'in_progress') return 'Running';
  if (conclusion === 'success') return 'Completed';
  if (conclusion === 'skipped') return 'Skipped';
  if (conclusion === 'cancelled') return 'Cancelled';
  if (conclusion) return conclusion.replace(/_/g, ' ');
  return 'Finished';
}

function stepDuration(step: WorkflowStep, now: number): string {
  if (step.status === 'queued' || !step.startedAt) return '—';
  const start = new Date(step.startedAt).getTime();
  const end = step.completedAt ? new Date(step.completedAt).getTime() : now;
  if (Number.isNaN(start) || Number.isNaN(end)) return '—';
  return formatDuration(Math.max(0, end - start));
}

function CategoryRow({ group, now }: { group: CategoryGroup; now: number }) {
  const [open, setOpen] = useState(group.key !== 'runner');
  const completed = group.steps.filter((step) => step.status === 'completed').length;
  const hasFailure = group.steps.some(
    (step) => step.conclusion && !['success', 'skipped', 'neutral'].includes(step.conclusion)
  );
  const tone = statusTone(group.status, group.conclusion);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-violet-500/[0.04]"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown size={15} className="shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight size={15} className="shrink-0 text-muted-foreground" />
        )}
        <WorkflowStatusIcon status={group.status} conclusion={group.conclusion} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{group.label}</span>
        <span className={`shrink-0 font-mono text-xs tabular-nums ${hasFailure ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground'}`}>
          {completed}/{group.steps.length} · {formatDuration(group.durationMs)}
        </span>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${WORKFLOW_BADGE_CLASS[tone]}`}>
          {workflowConclusionLabel(group.status, group.conclusion)}
        </span>
      </button>

      {open && (
        <ul className="space-y-1.5 pb-3 pl-11 pr-4">
          {group.steps.map((step) => (
            <li key={`${step.categoryKey}-${step.number}-${step.name}`} className="flex items-center gap-2.5 text-xs">
              <WorkflowStatusIcon status={step.status} conclusion={step.conclusion} size={13} />
              <span
                className={
                  step.status === 'in_progress'
                    ? 'min-w-0 flex-1 truncate font-medium text-foreground'
                    : step.conclusion && !['success', 'skipped', 'neutral'].includes(step.conclusion)
                      ? 'min-w-0 flex-1 truncate text-rose-600 dark:text-rose-400'
                      : 'min-w-0 flex-1 truncate text-muted-foreground'
                }
                title={`${step.name}${step.conclusion ? ` — ${step.conclusion.replace(/_/g, ' ')}` : ''}`}
              >
                {step.displayName}
              </span>
              <span className={`shrink-0 font-mono tabular-nums ${WORKFLOW_TONE_CLASS[statusTone(step.status, step.conclusion)]}`}>
                {stepDuration(step, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function DatasetWorkflowPanel({ rootFolderUrl, onFinished, onWorkflowSummary }: DatasetWorkflowPanelProps) {
  const [run, setRun] = useState<WorkflowRunStatus | null>(null);
  const [history, setHistory] = useState<WorkflowRunSummary[]>([]);
  const [catalogueRuns, setCatalogueRuns] = useState<CatalogueWorkflowRunRow[]>([]);
  const [localSnapshot, setLocalSnapshot] = useState<ResourceCountsSummary | null>(null);
  const [md5Coverage, setMd5Coverage] = useState<CatalogMd5Coverage | null>(null);
  const [meta, setMeta] = useState<{ repo: string; workflowFile: string } | null>(null);
  const [trackedRunId, setTrackedRunId] = useState<number | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const finishedRunRef = useRef<number | null>(null);

  const isRunning = run ? run.status === 'queued' || run.status === 'in_progress' : false;
  const progress = run ? runProgress(run, now) : null;
  const groups = run ? categorizeRun(run) : [];

  const catalogueByRunId = useMemo(() => {
    const map = new Map<number, CatalogueWorkflowRunRow>();
    for (const row of catalogueRuns) map.set(row.runId, row);
    return map;
  }, [catalogueRuns]);

  const latestCatalogueRun = useMemo(
    () => catalogueRuns.find((row) => row.counts !== null) ?? null,
    [catalogueRuns],
  );
  const snapshotCounts = latestCatalogueRun?.counts ?? localSnapshot;
  const snapshotDelta = latestCatalogueRun?.deltaFromPrevious ?? null;

  useEffect(() => {
    onWorkflowSummary?.({
      isRunning,
      delta: snapshotDelta,
      grandTotal: snapshotCounts?.grandTotal ?? null,
    });
  }, [isRunning, snapshotDelta, snapshotCounts?.grandTotal, onWorkflowSummary]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  async function loadOverview() {
    setLoadingOverview(true);
    try {
      const [res, catRes] = await Promise.all([
        getDatasetUpdateOverview({ data: {} }).catch(() => null),
        getResourceCatalogueHistory({ data: { limit: 15 } }).catch(() => null),
      ]);
      if (catRes) {
        setMd5Coverage(catRes.md5Coverage);
        if (catRes.ok) {
          setCatalogueRuns(catRes.runs);
          setLocalSnapshot(catRes.localSnapshot);
        } else if (catRes.localSnapshot) {
          setLocalSnapshot(catRes.localSnapshot);
        }
      }
      if (!res) {
        setError('Could not reach the GitHub integration.');
        return;
      }
      setMd5Coverage(res.md5Coverage);
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setError(null);
      setHistory(res.history);
      setMeta({ repo: res.repo, workflowFile: res.workflowFile });
      const shown = res.active ?? res.latest;
      if (shown) {
        setRun(shown);
        setNow(Date.now());
      }
      setTrackedRunId(res.active ? res.active.runId : null);
    } finally {
      setLoadingOverview(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    if (trackedRunId === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      const res = await getDatasetUpdateStatus({
        data: { runId: trackedRunId },
      }).catch(() => null);
      if (cancelled) return;
      if (!res || !res.ok) {
        setError(res ? res.reason : 'Lost connection while checking workflow status.');
        setTrackedRunId(null);
        return;
      }
      setRun(res.status);
      setNow(Date.now());
      if (res.status.status === 'completed') {
        setTrackedRunId(null);
        if (finishedRunRef.current !== res.status.runId) {
          finishedRunRef.current = res.status.runId;
          onFinished();
        }
        void loadOverview();
        return;
      }
      timer = setTimeout(tick, 3000);
    };

    timer = setTimeout(tick, 1200);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedRunId]);

  async function handleTrigger() {
    setShowConfirm(false);
    setTriggering(true);
    setError(null);
    try {
      const res = await triggerDatasetUpdate({ data: {} });
      if (!res.ok) {
        setError(res.reason);
        if (res.activeRunId) {
          setTrackedRunId(res.activeRunId);
          const status = await getDatasetUpdateStatus({
            data: { runId: res.activeRunId },
          }).catch(() => null);
          if (status?.ok) setRun(status.status);
        }
        return;
      }
      setRun(null);
      setTrackedRunId(res.runId);
    } catch {
      setError('Could not trigger the workflow. Try again.');
    } finally {
      setTriggering(false);
    }
  }

  const overallTone = progress ? statusTone(run?.status ?? 'queued', run?.conclusion ?? null) : 'neutral';
  const activeCatalogue = run ? catalogueByRunId.get(run.runId) : undefined;
  const headline = !run
    ? null
    : progress?.isQueued
      ? 'Queued — waiting for a runner'
      : progress?.isRunning
        ? progress.currentStepName
          ? `${groups.find((group) => group.key === progress.currentCategoryKey)?.label ?? 'Working'}: ${progress.currentStepName}`
          : 'Starting…'
        : workflowConclusionLabel(run.status, run.conclusion);

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
            <GitCommit size={20} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-lg font-semibold tracking-tight text-foreground">Update resource datasets</p>
              <ResourceDeltaBadge delta={snapshotDelta} size="sm" showUnit />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Run and monitor the GitHub Actions workflow that crawls Google Drive and rebuilds JSON datasets.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setCatalogueOpen(true)}
            className="h-10 gap-2 whitespace-nowrap rounded-2xl border-violet-500/25 bg-violet-500/[0.06] text-sm font-medium text-violet-700 hover:border-violet-500/45 hover:bg-violet-500/12 dark:border-violet-400/25 dark:text-violet-300"
            title="View per-run resource counts and sums from the update-resources workflow"
          >
            <Layers size={16} />
            Resource catalogue
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => void loadOverview()}
            disabled={loadingOverview}
            className="h-10 w-10 rounded-2xl border-border/80 bg-background/80"
            title="Refresh workflow status"
            aria-label="Refresh workflow status"
          >
            {loadingOverview ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          </Button>
          <Button
            onClick={() => setShowConfirm(true)}
            disabled={triggering || isRunning}
            className="h-10 rounded-2xl bg-violet-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 dark:bg-violet-500 dark:hover:bg-violet-400 dark:text-slate-950"
          >
            {triggering ? 'Starting…' : isRunning ? 'Running…' : 'Update datasets'}
          </Button>
          <AdminCardInfo title="Update resource datasets">
            <AdminInfoNote lead="Re-crawls Drive, regenerates the committed JSON datasets and commits the result.">
              It runs as the <span className="font-mono">{meta?.workflowFile ?? 'update-resources.yml'}</span> GitHub Actions workflow, so it keeps running even if this page is closed.
            </AdminInfoNote>
            <AdminInfoNote lead="Up / down badges track total file count changes.">
              Each completed run compares its indexed total against the previous completed run so you can spot newly added or removed resources instantly.
            </AdminInfoNote>
            <AdminInfoNote lead="A run cannot be stopped from here.">
              It can take several minutes, and the site keeps serving the previous datasets until the new commit deploys.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.violet.border} ${ADMIN_TONE_STYLES.violet.surface}`}>
          <p className="text-xs font-medium text-muted-foreground">Total resources</p>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
              {snapshotCounts ? snapshotCounts.grandTotal.toLocaleString() : '—'}
            </span>
            <ResourceDeltaBadge delta={snapshotDelta} size="xs" />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {latestCatalogueRun ? `As of run #${latestCatalogueRun.runNumber}` : localSnapshot ? 'Local snapshot' : 'No snapshot yet'}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.indigo.border} ${ADMIN_TONE_STYLES.indigo.surface}`}>
          <p className="text-xs font-medium text-muted-foreground">Official CISCE</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {snapshotCounts ? snapshotCounts.sourceSums.cisce.toLocaleString() : '—'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {snapshotCounts ? `ICSE ${snapshotCounts.boardSums.icse.toLocaleString()} · ISC ${snapshotCounts.boardSums.isc.toLocaleString()}` : 'Board breakdown'}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${ADMIN_TONE_STYLES.emerald.border} ${ADMIN_TONE_STYLES.emerald.surface}`}>
          <p className="text-xs font-medium text-muted-foreground">Community</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {snapshotCounts ? snapshotCounts.sourceSums.community.toLocaleString() : '—'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {snapshotCounts ? `${snapshotCounts.miscTotal.toLocaleString()} misc files` : 'Student-shared files'}
          </p>
        </div>
        <div className={`rounded-2xl border p-4 ${isRunning ? ADMIN_TONE_STYLES.sky.border : ADMIN_TONE_STYLES.neutral.border} bg-background/70`}>
          <p className="text-xs font-medium text-muted-foreground">Latest run status</p>
          <div className="mt-1.5 flex items-center gap-2">
            {run ? (
              <>
                <WorkflowStatusIcon status={run.status} conclusion={run.conclusion} size={18} />
                <span className="text-lg font-semibold text-foreground">
                  {workflowConclusionLabel(run.status, run.conclusion)}
                </span>
              </>
            ) : (
              <span className="text-lg font-semibold text-muted-foreground">—</span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {run ? `Run #${run.runNumber || run.runId} · ${formatRelativeTime(run.startedAt ?? run.createdAt)}` : 'Waiting for history'}
          </p>
        </div>
      </div>

      <Md5CoverageStrip coverage={md5Coverage} className="mt-3" />

      {error && (
        <div className="mt-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {trackedRunId !== null && !run && (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={15} className="animate-spin text-violet-500" /> Dispatching run… waiting for GitHub to queue it.
        </p>
      )}

      {run && progress && (
        <div className="mt-5 overflow-hidden rounded-2xl border border-violet-500/20 bg-background/80 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/70 bg-violet-500/[0.04] px-4 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm">
              <a
                href={run.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono font-semibold text-violet-600 hover:underline dark:text-violet-300"
              >
                Run #{run.runNumber || run.runId}
              </a>
              <span className="rounded-full border border-border/70 bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {run.event === 'schedule' ? 'scheduled' : run.event === 'workflow_dispatch' ? 'manual' : run.event}
              </span>
              <ResourceDeltaBadge delta={activeCatalogue?.deltaFromPrevious} size="xs" />
              <span className="text-xs text-muted-foreground">
                started {formatRelativeTime(run.startedAt ?? run.createdAt)}
              </span>
            </div>
            <span className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${WORKFLOW_BADGE_CLASS[overallTone]}`}>
              {workflowConclusionLabel(run.status, run.conclusion)}
            </span>
          </div>

          <div className="space-y-2 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
              <span className={`min-w-0 truncate ${progress.isRunning ? 'font-medium text-foreground' : 'text-muted-foreground'}`} title={headline ?? ''}>
                {progress.isRunning && <Loader2 size={13} className="mr-1.5 inline animate-spin align-[-2px] text-violet-500" />}
                {headline}
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {progress.completedSteps}/{progress.totalSteps} steps · {formatDuration(progress.elapsedMs)}
                {progress.isRunning && progress.etaMs !== null ? ` · ~${formatDuration(progress.etaMs)} left` : ''}
              </span>
            </div>
            <Progress value={progress.percent} className="h-2 rounded-full" />
          </div>

          <ul className="divide-y divide-border/60 border-t border-border/70">
            {groups.map((group) => (
              <CategoryRow key={group.key} group={group} now={now} />
            ))}
          </ul>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            <a href={run.htmlUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-violet-600 hover:underline dark:text-violet-300">
              Open run on GitHub <ExternalLink size={12} />
            </a>
            <span className="font-mono">
              {meta ? `${meta.repo} · ${meta.workflowFile}` : `sha ${run.headSha.slice(0, 7)}`}
            </span>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent runs</p>
            <button
              type="button"
              onClick={() => setCatalogueOpen(true)}
              className="text-xs font-medium text-violet-600 hover:underline dark:text-violet-300"
            >
              Inspect full catalogue →
            </button>
          </div>
          <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/80 bg-background/70">
            {history.map((entry) => {
              const tone = statusTone(entry.status, entry.conclusion);
              const active = run?.runId === entry.runId;
              const cat = catalogueByRunId.get(entry.runId);
              return (
                <li
                  key={entry.runId}
                  className={`flex flex-wrap items-center gap-2.5 px-4 py-2.5 text-xs transition-colors hover:bg-violet-500/[0.04] sm:text-sm ${
                    active ? 'bg-violet-500/[0.06]' : ''
                  }`}
                >
                  <WorkflowStatusIcon status={entry.status} conclusion={entry.conclusion} size={14} />
                  <a href={entry.htmlUrl} target="_blank" rel="noreferrer" className="font-mono font-semibold text-violet-600 hover:underline dark:text-violet-300">
                    #{entry.runNumber || entry.runId}
                  </a>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {entry.event === 'schedule' ? 'scheduled' : entry.event === 'workflow_dispatch' ? 'manual' : entry.event} ·{' '}
                    {formatRelativeTime(entry.createdAt)}
                  </span>
                  {cat?.counts && (
                    <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
                      {cat.counts.grandTotal.toLocaleString()} files
                    </span>
                  )}
                  <ResourceDeltaBadge delta={cat?.deltaFromPrevious} size="xs" />
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${WORKFLOW_BADGE_CLASS[tone]}`}>
                    {workflowConclusionLabel(entry.status, entry.conclusion)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {showConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
          onClick={() => setShowConfirm(false)}
          role="presentation"
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm dataset update"
          >
            <div className="border-b border-border bg-muted/50 px-6 py-5">
              <h3 className="flex items-center gap-2.5 text-lg font-semibold text-foreground">
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.violet.iconBg}`}>
                  <GitCommit size={18} />
                </span>
                Update resource datasets?
              </h3>
            </div>
            <div className="space-y-4 p-6">
              <p className="text-sm leading-relaxed text-muted-foreground">
                This re-crawls the Google Drive folder below, regenerates every committed JSON dataset, and commits the result to the repo. It runs as a GitHub Actions workflow and is{' '}
                <span className="font-semibold text-foreground">not stoppable</span> once started — it can take several minutes.
              </p>
              <div className="rounded-2xl border border-border/80 bg-muted/30 p-3.5">
                <p className="text-xs font-medium text-muted-foreground">Drive folder to be crawled</p>
                {rootFolderUrl ? (
                  <a
                    href={rootFolderUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 flex items-center gap-1.5 break-all text-sm font-medium text-violet-600 hover:underline dark:text-violet-300"
                  >
                    {rootFolderUrl} <ExternalLink size={13} className="shrink-0" />
                  </a>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">Unknown — Drive isn't configured.</p>
                )}
              </div>
              {meta && (
                <div className="rounded-2xl border border-border/80 bg-muted/30 p-3.5">
                  <p className="text-xs font-medium text-muted-foreground">Workflow category breakdown</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {WORKFLOW_CATEGORIES.filter((category) => category.key !== 'runner' && category.key !== 'other')
                      .map((category) => category.label)
                      .join(' → ')}
                  </p>
                </div>
              )}
              <div className="flex justify-end gap-2.5 pt-2">
                <Button variant="outline" className="rounded-2xl" onClick={() => setShowConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  className="rounded-2xl bg-violet-600 text-white hover:bg-violet-700 dark:bg-violet-500 dark:text-slate-950"
                  onClick={() => void handleTrigger()}
                >
                  Start update
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ResourceCatalogueModal open={catalogueOpen} onClose={() => setCatalogueOpen(false)} />
    </div>
  );
}

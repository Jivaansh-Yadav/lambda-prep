/**
 * Pure helpers for turning a GitHub Actions run into the grouped,
 * per-category progress view the admin panel renders.
 *
 * GitHub's REST API is the only progress source we have: it reports live
 * step status while a run is in flight, but never live logs (those are
 * only downloadable once the run finishes). So the granularity the panel
 * can show is exactly the granularity of the workflow's steps — which is
 * why `.github/workflows/update-resources.yml` names every step with a
 * `[Category]` prefix. Keep this file free of server-only imports so the
 * same derivation can be unit-tested and reused client-side.
 */

export type WorkflowStep = {
  number: number;
  name: string;
  status: string; // queued | in_progress | completed
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
};

export type WorkflowJob = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  htmlUrl: string | null;
  steps: WorkflowStep[];
};

export type WorkflowRunStatus = {
  runId: number;
  runNumber: number;
  htmlUrl: string;
  event: string;
  headBranch: string;
  headSha: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  jobs: WorkflowJob[];
};

export type WorkflowRunSummary = {
  runId: number;
  runNumber: number;
  event: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  htmlUrl: string;
};

export type WorkflowCategoryKey =
  | "schedule"
  | "setup"
  | "crawl"
  | "datasets"
  | "commit"
  | "runner"
  | "other";

type CategoryDef = {
  key: WorkflowCategoryKey;
  label: string;
  description: string;
};

/** Display order + copy for each category. `runner` holds GitHub's own
 * "Set up job" / "Post …" / "Complete job" bookkeeping steps, which are
 * noise for the creator but still worth showing collapsed at the end. */
export const WORKFLOW_CATEGORIES: CategoryDef[] = [
  { key: "schedule", label: "Schedule gate", description: "Verifies 5 days have elapsed since the last crawl run" },
  { key: "setup", label: "Setup", description: "Checkout, Node/Python toolchains, Drive credentials" },
  { key: "crawl", label: "Drive crawl", description: "Walks the Drive folder tree and scans MD5 checksums" },
  { key: "datasets", label: "Datasets", description: "Transform, split, sort and count the resource JSON" },
  { key: "commit", label: "Commit", description: "Validates JSON, cleans up secrets, and commits changes" },
  { key: "runner", label: "Runner", description: "GitHub's own job setup and teardown steps" },
  { key: "other", label: "Other", description: "Steps without a category tag" },
];

const CATEGORY_ALIASES: Record<string, WorkflowCategoryKey> = {
  schedule: "schedule",
  gate: "schedule",
  setup: "setup",
  prepare: "setup",
  crawl: "crawl",
  drive: "crawl",
  dataset: "datasets",
  datasets: "datasets",
  data: "datasets",
  commit: "commit",
  verify: "commit",
  publish: "commit",
};

/** GitHub's bookkeeping steps that wrap every job. */
const RUNNER_STEP = /^(set up job|complete job|post .*|pre .*)$/i;

export type StepCategory = {
  key: WorkflowCategoryKey;
  label: string;
  /** Step name with the `[Category]` prefix removed. */
  displayName: string;
};

/**
 * Resolves a step to its category. A `[Tag]` prefix wins; otherwise the
 * legacy un-tagged workflow names are mapped by keyword, so a run started
 * before the workflow was split still renders sensibly.
 */
export function categorizeStep(rawName: string): StepCategory {
  const name = rawName.trim();
  const tagged = /^\[([^\]]+)\]\s*(.*)$/.exec(name);
  if (tagged) {
    const key = CATEGORY_ALIASES[tagged[1]!.trim().toLowerCase()] ?? "other";
    const def = WORKFLOW_CATEGORIES.find((c) => c.key === key)!;
    return { key, label: def.label, displayName: tagged[2] || name };
  }

  if (RUNNER_STEP.test(name)) {
    return { key: "runner", label: "Runner", displayName: name };
  }

  // Legacy (pre-`[Category]`) step names from earlier workflow revisions.
  // Order matters: the old pipeline collapsed crawl+transform into one
  // "Run full resource pipeline" step, and "Write … credentials" vs
  // "Remove … credentials" belong to opposite categories.
  if (/^commit\b|commit regenerated|remove .*credential/i.test(name)) {
    return { key: "commit", label: "Commit", displayName: name };
  }
  if (/^checkout|set up node|set up python|install .*dependenc|write .*credential/i.test(name)) {
    return { key: "setup", label: "Setup", displayName: name };
  }
  if (/transform|split|sort|count|pipeline|dataset/i.test(name)) {
    return { key: "datasets", label: "Datasets", displayName: name };
  }
  if (/crawl|drive/i.test(name)) {
    return { key: "crawl", label: "Drive crawl", displayName: name };
  }
  return { key: "other", label: "Other", displayName: name };
}

export type CategoryGroup = {
  key: WorkflowCategoryKey;
  label: string;
  description: string;
  steps: Array<WorkflowStep & { displayName: string; categoryKey: WorkflowCategoryKey }>;
  status: string; // queued | in_progress | completed
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
};

export type RunProgress = {
  totalSteps: number;
  completedSteps: number;
  failedSteps: number;
  skippedSteps: number;
  /** 0–100, based on completed steps (running steps count as started). */
  percent: number;
  /** Net elapsed time, i.e. now − run start for a live run, or the run's
   * own wall time for a finished one. */
  elapsedMs: number | null;
  /** Straight-line estimate from the average finished step; null when it
   * can't be estimated or the run already finished. */
  etaMs: number | null;
  isRunning: boolean;
  isQueued: boolean;
  currentStepName: string | null;
  currentCategoryKey: WorkflowCategoryKey | null;
};

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** Collapses every job's steps into ordered category groups. */
export function categorizeRun(run: WorkflowRunStatus): CategoryGroup[] {
  const buckets = new Map<WorkflowCategoryKey, CategoryGroup>();

  for (const def of WORKFLOW_CATEGORIES) {
    buckets.set(def.key, {
      key: def.key,
      label: def.label,
      description: def.description,
      steps: [],
      status: "queued",
      conclusion: null,
      startedAt: null,
      completedAt: null,
      durationMs: null,
    });
  }

  const steps = run.jobs.flatMap((job) => job.steps);
  for (const step of steps) {
    const { key, displayName } = categorizeStep(step.name);
    const bucket = buckets.get(key)!;
    bucket.steps.push({ ...step, displayName, categoryKey: key });
    const started = time(step.startedAt);
    if (started !== null && (bucket.startedAt === null || started < time(bucket.startedAt)!)) {
      bucket.startedAt = step.startedAt;
    }
    const finished = time(step.completedAt);
    if (finished !== null && (bucket.completedAt === null || finished > time(bucket.completedAt)!)) {
      bucket.completedAt = step.completedAt;
    }
  }

  for (const bucket of buckets.values()) {
    if (bucket.steps.length === 0) continue;

    // A category's own status is a roll-up of its steps: any failure →
    // failure, any still running → in_progress, all done → its conclusion.
    const failing = bucket.steps.find(
      (s) => s.status === "completed" && s.conclusion && !["success", "skipped", "neutral"].includes(s.conclusion)
    );
    const running = bucket.steps.find((s) => s.status === "in_progress");
    const queued = bucket.steps.find((s) => s.status === "queued");
    const allDone = bucket.steps.every((s) => s.status === "completed");
    const onlySkipped = allDone && bucket.steps.every((s) => s.conclusion === "skipped");

    if (failing) {
      bucket.status = "completed";
      bucket.conclusion = failing.conclusion;
    } else if (running) {
      bucket.status = "in_progress";
      bucket.conclusion = null;
    } else if (queued) {
      bucket.status = allDone ? "completed" : "queued";
      bucket.conclusion = allDone ? "success" : null;
    } else {
      bucket.status = "completed";
      bucket.conclusion = onlySkipped ? "skipped" : "success";
    }

    // Duration is the sum of the category's own step durations, not the
    // span from first start to last end — the runner's "Post …" teardown
    // steps sit at the very end of the run, so a span would claim the
    // teardown category took the whole job.
    let summed = 0;
    let anyTimed = false;
    for (const step of bucket.steps) {
      const start = time(step.startedAt);
      const end = time(step.completedAt);
      if (start !== null && end !== null) {
        summed += Math.max(0, end - start);
        anyTimed = true;
      }
    }
    bucket.durationMs = anyTimed ? summed : null;
  }

  return WORKFLOW_CATEGORIES.map((def) => buckets.get(def.key)!).filter((group) => group.steps.length > 0);
}

/** Overall progress numbers for the header bar. */
export function runProgress(run: WorkflowRunStatus, now: number = Date.now()): RunProgress {
  const steps = run.jobs.flatMap((job) => job.steps);
  const completedSteps = steps.filter((s) => s.status === "completed").length;
  const failedSteps = steps.filter(
    (s) => s.status === "completed" && s.conclusion && !["success", "skipped", "neutral"].includes(s.conclusion)
  ).length;
  const skippedSteps = steps.filter((s) => s.conclusion === "skipped").length;

  const isQueued = run.status === "queued";
  const isRunning = run.status === "in_progress" || run.status === "queued";

  // Overall percent: finished steps, with a running step counting as half
  // so the bar still moves during a long crawl.
  const runningSteps = steps.filter((s) => s.status === "in_progress").length;
  const percent = steps.length
    ? Math.min(100, Math.round(((completedSteps + runningSteps * 0.5) / steps.length) * 100))
    : 0;

  const start = time(run.startedAt) ?? time(run.createdAt);
  const end = run.status === "completed" ? time(run.updatedAt) : now;
  const elapsedMs = start !== null && end !== null ? Math.max(0, end - start) : null;

  let etaMs: number | null = null;
  if (isRunning && elapsedMs !== null && completedSteps > 0 && steps.length > completedSteps) {
    const perStep = elapsedMs / completedSteps;
    etaMs = Math.round(perStep * (steps.length - completedSteps));
  }

  const current = steps.find((s) => s.status === "in_progress") ?? null;
  const currentCategory = current ? categorizeStep(current.name).key : null;

  return {
    totalSteps: steps.length,
    completedSteps,
    failedSteps,
    skippedSteps,
    percent: run.status === "completed" && !failedSteps ? 100 : percent,
    elapsedMs,
    etaMs,
    isRunning,
    isQueued,
    currentStepName: current ? categorizeStep(current.name).displayName : null,
    currentCategoryKey: currentCategory,
  };
}

/** "2m 14s" / "48s" / "1h 03m" — short and readable in a dense row. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return "—";
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** Single glyph + tone used for a step/category status pill. */
export function statusTone(
  status: string,
  conclusion: string | null
): "success" | "running" | "queued" | "failed" | "skipped" | "neutral" {
  if (status === "in_progress") return "running";
  if (status === "queued") return "queued";
  if (status !== "completed") return "neutral";
  if (conclusion === "success") return "success";
  if (conclusion === "skipped") return "skipped";
  if (!conclusion) return "neutral";
  return "failed";
}

export const CRAWL_INTERVAL_DAYS = 5;
export const CRAWL_INTERVAL_MS = CRAWL_INTERVAL_DAYS * 24 * 60 * 60 * 1000;

const ACTUAL_CRAWL_JOB_NAMES = new Set([
  "drive crawl & md5 scan",
  "crawl",
  "update-resources",
]);

export function isActualCrawlJobName(name: string | null | undefined): boolean {
  if (!name) return false;
  return ACTUAL_CRAWL_JOB_NAMES.has(name.trim().toLowerCase());
}

export type JobSummary = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string | null;
  durationMs: number | null;
  completedSteps: number;
  totalSteps: number;
  failedSteps: number;
  activeStepName: string | null;
};

/** Produces compact per-job cards for multi-job workflow runs. */
export function summarizeRunJobs(run: WorkflowRunStatus, now: number = Date.now()): JobSummary[] {
  return run.jobs.map((job) => {
    const start = time(job.startedAt);
    const end = job.status === "completed" ? time(job.completedAt) : start !== null ? now : null;
    const durationMs = start !== null && end !== null ? Math.max(0, end - start) : null;
    const realSteps = job.steps.filter((s) => !RUNNER_STEP.test(s.name.trim()));
    const stepsToCount = realSteps.length > 0 ? realSteps : job.steps;
    const completedSteps = stepsToCount.filter((s) => s.status === "completed").length;
    const failedSteps = stepsToCount.filter(
      (s) => s.status === "completed" && s.conclusion && !["success", "skipped", "neutral"].includes(s.conclusion)
    ).length;
    const active = stepsToCount.find((s) => s.status === "in_progress") ?? null;
    return {
      id: job.id,
      name: job.name,
      status: job.status,
      conclusion: job.conclusion,
      htmlUrl: job.htmlUrl,
      durationMs,
      completedSteps,
      totalSteps: stepsToCount.length,
      failedSteps,
      activeStepName: active ? categorizeStep(active.name).displayName : null,
    };
  });
}

export type CrawlScheduleInfo = {
  intervalDays: number;
  lastCrawlAt: string | null;
  lastCrawlRunNumber: number | null;
  lastCrawlRunUrl: string | null;
  lastCrawlEvent: string | null;
  nextDueAt: string | null;
  elapsedMs: number | null;
  msRemaining: number | null;
  isDue: boolean;
};

/** Computes the next 5-day due date anchored to the last actual crawl job completion. */
export function buildCrawlScheduleInfo(
  last: {
    completedAt: string;
    runNumber: number | null;
    htmlUrl: string | null;
    event: string | null;
  } | null,
  now: number = Date.now()
): CrawlScheduleInfo {
  if (!last) {
    return {
      intervalDays: CRAWL_INTERVAL_DAYS,
      lastCrawlAt: null,
      lastCrawlRunNumber: null,
      lastCrawlRunUrl: null,
      lastCrawlEvent: null,
      nextDueAt: null,
      elapsedMs: null,
      msRemaining: null,
      isDue: true,
    };
  }
  const lastMs = time(last.completedAt);
  if (lastMs === null) {
    return {
      intervalDays: CRAWL_INTERVAL_DAYS,
      lastCrawlAt: null,
      lastCrawlRunNumber: last.runNumber,
      lastCrawlRunUrl: last.htmlUrl,
      lastCrawlEvent: last.event,
      nextDueAt: null,
      elapsedMs: null,
      msRemaining: null,
      isDue: true,
    };
  }
  const elapsedMs = Math.max(0, now - lastMs);
  const nextDueMs = lastMs + CRAWL_INTERVAL_MS;
  const msRemaining = Math.max(0, nextDueMs - now);
  return {
    intervalDays: CRAWL_INTERVAL_DAYS,
    lastCrawlAt: new Date(lastMs).toISOString(),
    lastCrawlRunNumber: last.runNumber,
    lastCrawlRunUrl: last.htmlUrl,
    lastCrawlEvent: last.event,
    nextDueAt: new Date(nextDueMs).toISOString(),
    elapsedMs,
    msRemaining,
    isDue: elapsedMs >= CRAWL_INTERVAL_MS - 60 * 60 * 1000,
  };
}

export type CrawlClassSourceStats = {
  folders: number;
  files: number;
  bytes: number;
  binaryFiles: number;
  binaryWithMd5: number;
  binaryCoveragePct: number;
};

export type CrawlReport = {
  schemaVersion: number;
  generatedAt: string;
  rootFolderId?: string;
  durationMs: number;
  throughputFilesPerSec: number;
  foldersVisited: number;
  filesDiscovered: number;
  filesTotal: number;
  duplicatesSkipped: number;
  totalBytes: number;
  apiCalls: {
    list: number;
    get: number;
    retries: number;
    rateLimitHits: number;
  };
  shortcuts: {
    total: number;
    folders: number;
    files: number;
    broken: number;
  };
  md5: {
    totalFiles: number;
    binaryFiles: number;
    binaryWithMd5: number;
    binaryMissingMd5: number;
    workspaceFiles: number;
    missingSize: number;
    binaryCoveragePct: number;
    backfillAttempted: number;
    backfillRecovered: number;
    backfillFailed: number;
  };
  byClass: Record<string, { cisce: CrawlClassSourceStats | null; community: CrawlClassSourceStats | null }>;
  topMimeTypes: Array<{ mimeType: string; count: number }>;
  warningsCount: number;
  warnings: string[];
};

export function parseCrawlReport(raw: unknown): CrawlReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r["filesTotal"] !== "number" || typeof r["foldersVisited"] !== "number") {
    return null;
  }
  const md5 = r["md5"] as Record<string, unknown> | undefined;
  if (!md5 || typeof md5["binaryFiles"] !== "number" || typeof md5["binaryWithMd5"] !== "number") {
    return null;
  }
  return r as unknown as CrawlReport;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 || idx === 0 ? 0 : 2)} ${units[idx]}`;
}


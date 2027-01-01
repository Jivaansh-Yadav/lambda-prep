// github-integration-server.ts
//
// Server-only GitHub Actions client for the admin "Manage Resources"
// panel's "Update resource datasets" button. Reads the PAT + target
// repo/workflow from Cloudflare D1 (table: github_integration) and talks to the
// GitHub REST API directly over fetch — no @octokit dependency needed for
// this narrow use case (dispatch a workflow, then poll its run status).

import { getDb } from "./db";

import { GITHUB_API, anonHeaders, authHeaders, githubGet } from "./github-fetch";
import {
  buildCatalogueRunRows,
  isValidCommitSha,
  matchRunToCountsCommit,
  summarizeResourceCounts,
  type CatalogueWorkflowRunRow,
  type ResourceCountsCommitInfo,
  type ResourceCountsSummary,
  type WorkflowRunSnapshotInput,
} from "./resource-catalogue";

export { anonHeaders, authHeaders, githubGet };

export type GithubIntegrationConfig = {
  pat: string;
  owner: string;
  repo: string;
  workflowFile: string;
  ref: string;
};

/**
 * Reads the single-row GitHub integration config (PAT + repo + workflow
 * file) from D1. Returns null if the row doesn't exist yet, or if the
 * D1 `DB` binding isn't configured.
 */
export async function getGithubIntegrationConfig(): Promise<GithubIntegrationConfig | null> {
  const db = getDb();
  if (!db) return null;
  const row = await db
    .prepare("SELECT pat, owner, repo, workflow_file, ref FROM github_integration WHERE id = 1 LIMIT 1")
    .first<{ pat: string; owner: string; repo: string; workflow_file: string; ref: string }>();
  if (!row) return null;
  return { pat: row.pat, owner: row.owner, repo: row.repo, workflowFile: row.workflow_file, ref: row.ref };
}


/**
 * Dispatches the configured workflow via workflow_dispatch, then polls
 * (briefly) for the newest matching run so the caller can return its id
 * right away rather than making the browser do a second round trip.
 * GitHub's dispatch endpoint doesn't return the created run's id directly
 * — we have to look it up by listing runs right after.
 */
export async function dispatchWorkflow(config: GithubIntegrationConfig): Promise<{ runId: number; htmlUrl: string }> {
  // Publishing a dataset refresh needs a real credential; say what is
  // missing instead of letting an empty header come back as a bare 401.
  if (!config.pat.trim()) {
    throw new Error(
      "No GitHub access token is stored. Add a fine-grained PAT to github_integration.pat (Actions: read and write, Contents: read) — the platform's own credentials are deliberately not used here."
    );
  }
  const dispatchUrl = `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/workflows/${config.workflowFile}/dispatches`;
  const beforeDispatch = new Date();

  const dispatchRes = await fetch(dispatchUrl, {
    method: "POST",
    headers: { ...authHeaders(config.pat), "Content-Type": "application/json" },
    body: JSON.stringify({ ref: config.ref }),
  });

  if (!dispatchRes.ok) {
    const bodyText = await dispatchRes.text().catch(() => "<unreadable>");
    // A revoked or expired PAT is the one failure that cannot be retried
    // by the person clicking the button, so name it instead of echoing
    // GitHub's JSON.
    if (dispatchRes.status === 401 || dispatchRes.status === 403) {
      throw new Error(
        `GitHub rejected the stored access token (HTTP ${dispatchRes.status}). It needs Actions: read and write on ${config.owner}/${config.repo} — replace it in the github_integration row, then try again.`
      );
    }
    throw new Error(`GitHub workflow dispatch failed (HTTP ${dispatchRes.status}): ${bodyText.slice(0, 300)}`);
  }

  // The run doesn't appear instantly — poll briefly for a run created at
  // or after the moment we dispatched it.
  const runsUrl = `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/workflows/${config.workflowFile}/runs?per_page=5`;
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((r) => setTimeout(r, 1000));
    const runsRes = await githubGet(runsUrl, config.pat);
    if (!runsRes.ok) continue;
    const json = (await runsRes.json()) as { workflow_runs: Array<{ id: number; created_at: string; html_url: string }> };
    const match = json.workflow_runs.find((r) => new Date(r.created_at) >= beforeDispatch);
    if (match) return { runId: match.id, htmlUrl: match.html_url };
  }

  throw new Error("Workflow was dispatched, but no matching run appeared within 10 seconds.");
}

// The run/job/step shapes are shared with the client-side progress
// helpers, so the admin panel and this server module can't drift apart.
export type {
  CrawlReport,
  CrawlScheduleInfo,
  WorkflowJob,
  WorkflowRunStatus,
  WorkflowRunSummary,
  WorkflowStep,
} from "./workflow-progress";
import {
  buildCrawlScheduleInfo,
  isActualCrawlJobName,
  parseCrawlReport,
  type CrawlReport,
  type CrawlScheduleInfo,
  type WorkflowJob,
  type WorkflowRunStatus,
  type WorkflowRunSummary,
} from "./workflow-progress";


type RawStep = {
  number?: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
};

type RawJob = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  html_url?: string;
  steps?: RawStep[];
};

type RawRun = {
  id: number;
  run_number?: number;
  html_url: string;
  event?: string;
  head_branch?: string;
  head_sha?: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  run_started_at?: string | null;
  updated_at?: string;
};


/**
 * Fetches a run's current status plus every job and its steps. Jobs are
 * kept separate (not flattened) because the admin panel groups the steps
 * into task categories and needs each job's own timing to show where the
 * run currently is.
 */
export async function getWorkflowRunStatus(
  config: GithubIntegrationConfig,
  runId: number
): Promise<WorkflowRunStatus> {
  const runUrl = `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/runs/${runId}`;
  const runRes = await githubGet(runUrl, config.pat);
  if (!runRes.ok) {
    const bodyText = await runRes.text().catch(() => "<unreadable>");
    throw new Error(`Could not fetch run status (HTTP ${runRes.status}): ${bodyText.slice(0, 300)}`);
  }
  const run = (await runRes.json()) as RawRun;

  const jobsUrl = `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/runs/${runId}/jobs?per_page=100`;
  const jobsRes = await githubGet(jobsUrl, config.pat);
  const jobs: WorkflowJob[] = [];
  if (jobsRes.ok) {
    const jobsJson = (await jobsRes.json()) as { jobs?: RawJob[] };
    for (const job of jobsJson.jobs ?? []) {
      jobs.push({
        id: job.id,
        name: job.name,
        status: job.status,
        conclusion: job.conclusion,
        startedAt: job.started_at ?? null,
        completedAt: job.completed_at ?? null,
        htmlUrl: job.html_url ?? null,
        steps: (job.steps ?? []).map((step, index) => ({
          number: step.number ?? index + 1,
          name: step.name,
          status: step.status,
          conclusion: step.conclusion,
          startedAt: step.started_at ?? null,
          completedAt: step.completed_at ?? null,
        })),
      });
    }
  }

  return {
    runId: run.id,
    runNumber: run.run_number ?? 0,
    htmlUrl: run.html_url,
    event: run.event ?? "unknown",
    headBranch: run.head_branch ?? "",
    headSha: run.head_sha ?? "",
    status: run.status,
    conclusion: run.conclusion,
    createdAt: run.created_at,
    startedAt: run.run_started_at ?? null,
    updatedAt: run.updated_at ?? run.created_at,
    jobs,
  };
}

/** Most recent run of the configured workflow, whatever triggered it
 * (schedule or a manual dispatch) — lets the admin panel attach to a run
 * that was started before the page was opened, or by the weekly cron. */
export async function getLatestWorkflowRun(
  config: GithubIntegrationConfig
): Promise<WorkflowRunStatus | null> {
  const url = `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/workflows/${config.workflowFile}/runs?per_page=1`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "<unreadable>");
    throw new Error(`Could not list workflow runs (HTTP ${res.status}): ${bodyText.slice(0, 300)}`);
  }
  const json = (await res.json()) as { workflow_runs?: RawRun[] };
  const latest = json.workflow_runs?.[0];
  if (!latest) return null;
  // The list payload already carries everything but the jobs; skip the
  // extra round trip and fetch the full status for this run only.
  return getWorkflowRunStatus(config, latest.id);
}

/** Recent run history (newest first) for the compact list in the admin
 * panel — one API call, no jobs. */
export async function listWorkflowRuns(
  config: GithubIntegrationConfig,
  limit = 6
): Promise<WorkflowRunSummary[]> {
  const url =
    `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/workflows/${config.workflowFile}/runs` +
    `?per_page=${Math.min(Math.max(limit, 1), 20)}`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "<unreadable>");
    throw new Error(`Could not list workflow runs (HTTP ${res.status}): ${bodyText.slice(0, 300)}`);
  }
  const json = (await res.json()) as { workflow_runs?: RawRun[] };
  return (json.workflow_runs ?? []).map((run) => ({
    runId: run.id,
    runNumber: run.run_number ?? 0,
    event: run.event ?? "unknown",
    status: run.status,
    conclusion: run.conclusion,
    createdAt: run.created_at,
    htmlUrl: run.html_url,
  }));
}

/**
 * Whether the workflow already has a run in flight. Used to refuse a
 * duplicate dispatch — GitHub would happily queue a second full crawl on
 * top of the one already running.
 */
export async function getActiveWorkflowRun(
  config: GithubIntegrationConfig
): Promise<WorkflowRunSummary | null> {
  const runs = await listWorkflowRuns(config, 5);
  return runs.find((run) => run.status === "queued" || run.status === "in_progress") ?? null;
}


export type LatestCommit = {
  sha: string;
  shortSha: string;
  message: string;
  authorName: string;
  authoredAt: string;
  htmlUrl: string;
};

/**
 * Fetches the most recent commits on the configured ref (newest first), for
 * the admin "Latest deploy commits" card. Uses the same PAT already stored for
 * workflow dispatch — no separate credential needed.
 */
export async function getLatestCommits(
  config: GithubIntegrationConfig,
  limit = 3
): Promise<LatestCommit[]> {
  const perPage = Math.min(Math.max(Math.floor(limit), 1), 10);
  const url =
    `${GITHUB_API}/repos/${config.owner}/${config.repo}/commits` +
    `?sha=${encodeURIComponent(config.ref)}&per_page=${perPage}`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "<unreadable>");
    throw new Error(`Could not fetch latest commits (HTTP ${res.status}): ${bodyText.slice(0, 300)}`);
  }
  const json = (await res.json()) as Array<{
    sha: string;
    html_url: string;
    commit: {
      message: string;
      author: { name: string; date: string };
    };
  }>;
  return json.map((item) => ({
    sha: item.sha,
    shortSha: item.sha.slice(0, 7),
    message: item.commit.message.split("\n")[0] ?? item.commit.message,
    authorName: item.commit.author.name,
    authoredAt: item.commit.author.date,
    htmlUrl: item.html_url,
  }));
}

/**
 * Fetches the most recent commit on the configured ref.
 */
export async function getLatestCommit(config: GithubIntegrationConfig): Promise<LatestCommit> {
  const commits = await getLatestCommits(config, 1);
  if (!commits[0]) {
    throw new Error("Could not fetch latest commit: repository returned no commits.");
  }
  return commits[0];
}

const RESOURCE_COUNTS_REPO_PATH = "src/data/resource-counts.json";

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function listWorkflowRunsDetailed(
  config: GithubIntegrationConfig,
  limit = 15
): Promise<WorkflowRunSnapshotInput[]> {
  const perPage = Math.min(Math.max(Math.floor(limit), 1), 25);
  const url =
    `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/workflows/${config.workflowFile}/runs` +
    `?per_page=${perPage}`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "<unreadable>");
    throw new Error(`Could not list workflow runs (HTTP ${res.status}): ${bodyText.slice(0, 300)}`);
  }
  const json = (await res.json()) as { workflow_runs?: RawRun[] };
  return (json.workflow_runs ?? []).map((run) => ({
    runId: run.id,
    runNumber: run.run_number ?? 0,
    event: run.event ?? "unknown",
    status: run.status,
    conclusion: run.conclusion,
    createdAt: run.created_at,
    updatedAt: run.updated_at ?? run.created_at,
    headSha: run.head_sha ?? "",
    htmlUrl: run.html_url,
  }));
}

type RawCommitListItem = {
  sha: string;
  html_url?: string;
  commit?: {
    message?: string;
    author?: { name?: string; date?: string };
    committer?: { name?: string; date?: string };
  };
};

async function listResourceCountsCommits(
  config: GithubIntegrationConfig,
  limit = 50
): Promise<ResourceCountsCommitInfo[]> {
  const perPage = Math.min(Math.max(Math.floor(limit), 1), 50);
  const url =
    `${GITHUB_API}/repos/${config.owner}/${config.repo}/commits` +
    `?path=${encodeURIComponent(RESOURCE_COUNTS_REPO_PATH)}&per_page=${perPage}`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) return [];
  const json = (await res.json()) as unknown;
  if (!Array.isArray(json)) return [];

  return (json as RawCommitListItem[])
    .filter((item) => typeof item?.sha === "string" && isValidCommitSha(item.sha))
    .map((item) => ({
      sha: item.sha,
      date: item.commit?.committer?.date ?? item.commit?.author?.date ?? "",
      authorName: item.commit?.author?.name ?? item.commit?.committer?.name ?? "",
      message: (item.commit?.message ?? "").split("\n")[0] ?? "",
      htmlUrl: item.html_url ?? "",
    }));
}

async function fetchResourceCountsAtSha(
  config: GithubIntegrationConfig,
  sha: string
): Promise<ResourceCountsSummary | null> {
  if (!isValidCommitSha(sha)) return null;
  const url =
    `${GITHUB_API}/repos/${config.owner}/${config.repo}/contents/${RESOURCE_COUNTS_REPO_PATH}` +
    `?ref=${encodeURIComponent(sha)}`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) return null;
  const payload = (await res.json().catch(() => null)) as
    | { content?: string; encoding?: string }
    | null;
  if (!payload || typeof payload.content !== "string" || payload.encoding !== "base64") {
    return null;
  }
  try {
    const parsed = JSON.parse(decodeBase64Utf8(payload.content)) as unknown;
    return summarizeResourceCounts(parsed);
  } catch {
    return null;
  }
}

/**
 * Fetches recent runs of the configured `update-resources.yml` workflow
 * alongside each run's corresponding `src/data/resource-counts.json` snapshot
 * (deduplicated by commit SHA so unchanged runs avoid duplicate API calls).
 */
export async function getWorkflowResourceCatalogue(
  config: GithubIntegrationConfig,
  limit = 15
): Promise<CatalogueWorkflowRunRow[]> {
  const [runs, commits] = await Promise.all([
    listWorkflowRunsDetailed(config, limit),
    listResourceCountsCommits(config, 50),
  ]);

  const uniqueShas = new Set<string>();
  for (const run of runs) {
    const matched = matchRunToCountsCommit(run, commits);
    if (matched?.snapshotSha && isValidCommitSha(matched.snapshotSha)) {
      uniqueShas.add(matched.snapshotSha);
    }
  }

  const snapshotsBySha = new Map<string, ResourceCountsSummary | null>();
  await Promise.all(
    Array.from(uniqueShas).map(async (sha) => {
      const summary = await fetchResourceCountsAtSha(config, sha).catch(() => null);
      snapshotsBySha.set(sha, summary);
    })
  );

  return buildCatalogueRunRows(runs, commits, snapshotsBySha);
}

const CRAWL_REPORT_REPO_PATH = "src/data/crawl-report.json";

/**
 * Fetches the latest verbose crawl telemetry snapshot (`src/data/crawl-report.json`)
 * committed by the dataset pipeline, or null when no crawl report has been
 * committed yet.
 */
export async function getLatestCrawlReport(
  config: GithubIntegrationConfig
): Promise<CrawlReport | null> {
  const url =
    `${GITHUB_API}/repos/${config.owner}/${config.repo}/contents/${CRAWL_REPORT_REPO_PATH}` +
    `?ref=${encodeURIComponent(config.ref)}`;
  const res = await githubGet(url, config.pat);
  if (!res.ok) return null;
  const payload = (await res.json().catch(() => null)) as
    | { content?: string; encoding?: string }
    | null;
  if (!payload || typeof payload.content !== "string" || payload.encoding !== "base64") {
    return null;
  }
  try {
    return parseCrawlReport(JSON.parse(decodeBase64Utf8(payload.content)) as unknown);
  } catch {
    return null;
  }
}

/**
 * Walks recent completed runs (newest first) to locate the newest run where
 * the actual crawl job succeeded — ignoring daily `check-schedule` gate runs
 * that skipped downstream jobs — and calculates the next 5-day due time.
 */
export async function getCrawlScheduleInfo(
  config: GithubIntegrationConfig,
  recentRuns?: WorkflowRunSummary[]
): Promise<CrawlScheduleInfo> {
  const runs = recentRuns ?? (await listWorkflowRuns(config, 15));
  const completed = runs.filter((run) => run.status === "completed");

  // Cap per-run job lookups so loading /admin stays snappy.
  for (const run of completed.slice(0, 12)) {
    const jobsUrl = `${GITHUB_API}/repos/${config.owner}/${config.repo}/actions/runs/${run.runId}/jobs?per_page=50`;
    const jobsRes = await githubGet(jobsUrl, config.pat).catch(() => null);
    if (!jobsRes?.ok) continue;
    const jobsJson = (await jobsRes.json().catch(() => null)) as { jobs?: RawJob[] } | null;
    const jobs = jobsJson?.jobs ?? [];
    const crawlJob = jobs.find(
      (job) => isActualCrawlJobName(job.name) && job.conclusion === "success"
    );
    if (crawlJob) {
      return buildCrawlScheduleInfo({
        completedAt: crawlJob.completed_at ?? run.createdAt,
        runNumber: run.runNumber || null,
        htmlUrl: run.htmlUrl || null,
        event: run.event || null,
      });
    }
  }

  return buildCrawlScheduleInfo(null);
}

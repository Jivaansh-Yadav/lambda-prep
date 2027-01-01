/**
 * Schedule gate for `.github/workflows/update-resources.yml`.
 *
 * GitHub Actions cron expressions cannot express "every 5 days from the last
 * crawl run" (month-day cron steps reset on the 1st of each month, and
 * manual dispatches don't shift the cron anchor). Instead, the workflow triggers
 * once daily and calls this gate first:
 *
 * - On `workflow_dispatch`: always proceeds (`should_run=true`).
 * - On `schedule`: inspects recent completed runs of the workflow, finds the
 *   newest run where the actual crawl job succeeded (skipping gate-only runs),
 *   and allows the crawl only when at least 5 days (120h minus 1h cron-jitter
 *   tolerance = 119h) have elapsed since that run completed.
 */

import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const CRAWL_INTERVAL_DAYS = 5;
export const CRAWL_INTERVAL_HOURS = CRAWL_INTERVAL_DAYS * 24; // 120h
export const CRAWL_JITTER_TOLERANCE_HOURS = 1; // avoids pushing to Day 6 on minor cron drift
export const CRAWL_THRESHOLD_HOURS = CRAWL_INTERVAL_HOURS - CRAWL_JITTER_TOLERANCE_HOURS;

const ACTUAL_CRAWL_JOB_NAMES = new Set([
  "drive crawl & md5 scan",
  "crawl",
  "update-resources",
]);

export function isActualCrawlJobName(name) {
  if (typeof name !== "string") return false;
  return ACTUAL_CRAWL_JOB_NAMES.has(name.trim().toLowerCase());
}

/**
 * Pure schedule decision helper (unit-tested in Vitest).
 *
 * @param {object} input
 * @param {string} input.eventName
 * @param {string | null} input.lastCrawlAt
 * @param {number | null} [input.lastCrawlRunNumber]
 * @param {string | null} [input.lastCrawlUrl]
 * @param {number} [input.nowMs]
 * @param {number} [input.intervalHours]
 * @param {number} [input.toleranceHours]
 */
export function evaluateCrawlSchedule({
  eventName,
  lastCrawlAt,
  lastCrawlRunNumber = null,
  lastCrawlUrl = null,
  nowMs = Date.now(),
  intervalHours = CRAWL_INTERVAL_HOURS,
  toleranceHours = CRAWL_JITTER_TOLERANCE_HOURS,
}) {
  const intervalMs = intervalHours * 3_600_000;
  const thresholdMs = Math.max(0, intervalHours - toleranceHours) * 3_600_000;

  if (!lastCrawlAt) {
    return {
      shouldRun: true,
      reason:
        eventName === "workflow_dispatch"
          ? "Manual trigger — no prior completed crawl found."
          : "No prior completed crawl found — running initial crawl.",
      lastCrawlAt: null,
      lastCrawlRunNumber,
      lastCrawlUrl,
      elapsedHours: null,
      remainingHours: 0,
      nextDueAt: new Date(nowMs).toISOString(),
    };
  }

  const lastMs = Date.parse(lastCrawlAt);
  if (!Number.isFinite(lastMs)) {
    return {
      shouldRun: true,
      reason: `Unparseable last crawl timestamp (${lastCrawlAt}) — running crawl to resync.`,
      lastCrawlAt: null,
      lastCrawlRunNumber,
      lastCrawlUrl,
      elapsedHours: null,
      remainingHours: 0,
      nextDueAt: new Date(nowMs).toISOString(),
    };
  }

  const elapsedMs = Math.max(0, nowMs - lastMs);
  const elapsedHours = Number((elapsedMs / 3_600_000).toFixed(2));
  const nextDueMs = lastMs + intervalMs;
  const remainingMs = Math.max(0, nextDueMs - nowMs);
  const remainingHours = Number((remainingMs / 3_600_000).toFixed(2));
  const nextDueAt = new Date(nextDueMs).toISOString();

  if (eventName === "workflow_dispatch") {
    return {
      shouldRun: true,
      reason: `Manual trigger overrides 5-day interval (last crawl was ${elapsedHours}h ago).`,
      lastCrawlAt: new Date(lastMs).toISOString(),
      lastCrawlRunNumber,
      lastCrawlUrl,
      elapsedHours,
      remainingHours,
      nextDueAt,
    };
  }

  const isDue = elapsedMs >= thresholdMs;
  return {
    shouldRun: isDue,
    reason: isDue
      ? `${elapsedHours}h elapsed since last crawl (threshold ${intervalHours - toleranceHours}h for 5-day cadence) — running crawl.`
      : `Only ${elapsedHours}h elapsed since last crawl (next due in ${remainingHours}h at ${nextDueAt}) — skipping.`,
    lastCrawlAt: new Date(lastMs).toISOString(),
    lastCrawlRunNumber,
    lastCrawlUrl,
    elapsedHours,
    remainingHours,
    nextDueAt,
  };
}

function formatIst(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(d) + " IST"
  );
}

function writeOutput(key, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  fs.appendFileSync(outputPath, `${key}=${String(value ?? "")}\n`, "utf8");
}

function writeSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  fs.appendFileSync(summaryPath, `${markdown}\n`, "utf8");
}

async function githubJson(url, token) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "lambda-prep-crawl-gate",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status} for ${url}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

async function findLastSuccessfulCrawl({ repo, workflowFile, token, currentRunId }) {
  const runsUrl = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(
    workflowFile
  )}/runs?status=completed&per_page=25`;
  const data = await githubJson(runsUrl, token);
  const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];

  console.log(`[gate] Inspecting up to ${runs.length} recent completed runs of ${workflowFile}`);

  for (const run of runs) {
    if (!run || String(run.id) === String(currentRunId)) continue;
    const jobsUrl = `https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs?per_page=50`;
    const jobsData = await githubJson(jobsUrl, token);
    const jobs = Array.isArray(jobsData?.jobs) ? jobsData.jobs : [];
    const crawlJob = jobs.find(
      (job) => isActualCrawlJobName(job?.name) && job?.conclusion === "success"
    );

    if (crawlJob) {
      const completedAt = crawlJob.completed_at || run.updated_at || run.created_at;
      console.log(
        `[gate] Found last successful crawl: run #${run.run_number} (${run.event}) · job "${crawlJob.name}" · completed ${completedAt}`
      );
      return {
        lastCrawlAt: completedAt,
        lastCrawlRunNumber: run.run_number ?? null,
        lastCrawlUrl: run.html_url ?? null,
      };
    }

    const jobSummary = jobs.map((j) => `${j.name}:${j.conclusion ?? j.status}`).join(", ");
    console.log(`[gate] Skipping run #${run.run_number} (${run.event}) — ${jobSummary || "no jobs"}`);
  }

  return { lastCrawlAt: null, lastCrawlRunNumber: null, lastCrawlUrl: null };
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME || "unknown";
  const repo = process.env.GITHUB_REPOSITORY || "";
  const token = process.env.GITHUB_TOKEN || "";
  const workflowFile = process.env.WORKFLOW_FILE || "update-resources.yml";
  const currentRunId = process.env.GITHUB_RUN_ID || "";

  console.log("============================================================");
  console.log("[gate] Lambda Prep Drive Crawl Schedule Gate (5-day cadence)");
  console.log(`[gate] Event: ${eventName} · Repo: ${repo || "local"} · Workflow: ${workflowFile}`);
  console.log(`[gate] Rule: Run every ${CRAWL_INTERVAL_DAYS} days (${CRAWL_INTERVAL_HOURS}h, -${CRAWL_JITTER_TOLERANCE_HOURS}h jitter) from last crawl run`);
  console.log("============================================================");

  let last = { lastCrawlAt: null, lastCrawlRunNumber: null, lastCrawlUrl: null };
  if (repo) {
    try {
      last = await findLastSuccessfulCrawl({ repo, workflowFile, token, currentRunId });
    } catch (err) {
      console.warn(`[gate] ⚠️ Could not query prior workflow runs: ${err.message}`);
      console.warn("[gate] Defaulting to should_run=true so scheduled refreshes are never silently stalled.");
    }
  } else {
    console.warn("[gate] GITHUB_REPOSITORY unset — skipping API lookup and allowing run.");
  }

  const decision = evaluateCrawlSchedule({
    eventName,
    lastCrawlAt: last.lastCrawlAt,
    lastCrawlRunNumber: last.lastCrawlRunNumber,
    lastCrawlUrl: last.lastCrawlUrl,
  });

  console.log(`[gate] Decision: should_run=${decision.shouldRun}`);
  console.log(`[gate] Reason: ${decision.reason}`);
  console.log(`[gate] Last crawl: ${decision.lastCrawlAt ? `${decision.lastCrawlAt} (${formatIst(decision.lastCrawlAt)})` : "none"}`);
  console.log(`[gate] Next due:   ${decision.nextDueAt} (${formatIst(decision.nextDueAt)})`);

  writeOutput("should_run", decision.shouldRun ? "true" : "false");
  writeOutput("last_crawl_at", decision.lastCrawlAt ?? "");
  writeOutput("next_due_at", decision.nextDueAt ?? "");
  writeOutput("elapsed_hours", decision.elapsedHours ?? "");
  writeOutput("reason", decision.reason);

  const summary = [
    "### Schedule Gate (Every 5 Days from Last Crawl)",
    "",
    "| Field | Value |",
    "| :--- | :--- |",
    `| Trigger event | \`${eventName}\` |`,
    `| Decision | **${decision.shouldRun ? "RUN CRAWL" : "SKIP (not due yet)"}** |`,
    `| Reason | ${decision.reason} |`,
    `| Last successful crawl | ${decision.lastCrawlAt ? `${formatIst(decision.lastCrawlAt)}${decision.lastCrawlRunNumber ? ` (Run #${decision.lastCrawlRunNumber})` : ""}` : "None found"} |`,
    `| Elapsed since last crawl | ${decision.elapsedHours !== null ? `${decision.elapsedHours}h (${(decision.elapsedHours / 24).toFixed(2)}d)` : "—"} |`,
    `| Next 5-day due time | ${formatIst(decision.nextDueAt)} |`,
    "",
  ].join("\n");
  writeSummary(summary);
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[gate] ❌ Fatal schedule gate error: ${err.message}`);
    process.exitCode = 1;
  });
}

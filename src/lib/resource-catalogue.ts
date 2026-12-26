/**
 * Pure aggregation, run-to-commit matching, and diff helpers for the admin
 * "Resource catalogue" popup inside Manage Resources -> Update resource datasets.
 *
 * Kept UI- and server-free so both server-side GitHub Actions snapshot
 * resolution and client-side table/subject breakdowns share one tested
 * source of truth.
 */

export const RESOURCE_SOURCES = ['cisce', 'community'] as const;
export type ResourceSourceKey = (typeof RESOURCE_SOURCES)[number];

export const RESOURCE_CLASSES = ['icse-9', 'icse-10', 'isc-11', 'isc-12'] as const;
export type ResourceClassSlug = (typeof RESOURCE_CLASSES)[number];

export const RESOURCE_CLASS_LABELS: Record<ResourceClassSlug, string> = {
  'icse-9': 'ICSE 9',
  'icse-10': 'ICSE 10',
  'isc-11': 'ISC 11',
  'isc-12': 'ISC 12',
};

export const RESOURCE_SOURCE_LABELS: Record<ResourceSourceKey, string> = {
  cisce: 'Official CISCE',
  community: 'Community',
};

export interface ClassResourceBucket {
  subjects: Record<string, number>;
  misc: number;
  total: number;
}

export interface ResourceCountsSummary {
  grandTotal: number;
  bySource: Record<ResourceSourceKey, Record<ResourceClassSlug, ClassResourceBucket>>;
  sourceSums: Record<ResourceSourceKey, number>;
  classSums: Record<ResourceClassSlug, number>;
  boardSums: { icse: number; isc: number };
  miscTotal: number;
  subjectsTotal: number;
}

export interface WorkflowRunSnapshotInput {
  runId: number;
  runNumber: number;
  event: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  headSha: string;
  htmlUrl: string;
}

export interface ResourceCountsCommitInfo {
  sha: string;
  date: string;
  authorName: string;
  message: string;
  htmlUrl: string;
}

export interface MatchedRunCommit {
  snapshotSha: string;
  commitUrl: string | null;
  committedChanges: boolean;
}

export interface CatalogueWorkflowRunRow {
  runId: number;
  runNumber: number;
  event: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
  snapshotSha: string | null;
  commitUrl: string | null;
  committedChanges: boolean;
  counts: ResourceCountsSummary | null;
  /** Difference in `grandTotal` compared to the preceding completed run with counts. */
  deltaFromPrevious: number | null;
}

export interface SubjectBreakdownRow {
  subject: string;
  cisce: number;
  community: number;
  total: number;
  delta: number | null;
}

export interface ClassSubjectChangeSummary {
  changedSubjects: number;
  subjectAddedResources: number;
  subjectRemovedResources: number;
  miscDelta: number;
  addedResources: number;
  removedResources: number;
  netResources: number;
}

export interface ClassSubjectBreakdown {
  rows: SubjectBreakdownRow[];
  misc: { cisce: number; community: number; total: number; delta: number | null };
  totals: { cisce: number; community: number; total: number; delta: number | null };
  changes: ClassSubjectChangeSummary | null;
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function parseBucket(raw: unknown): ClassResourceBucket {
  if (!raw || typeof raw !== 'object') {
    return { subjects: {}, misc: 0, total: 0 };
  }
  const obj = raw as Record<string, unknown>;
  const subjects: Record<string, number> = {};
  let subjectSum = 0;

  const rawSubjects = obj['subjects'];
  if (rawSubjects && typeof rawSubjects === 'object') {
    for (const [name, count] of Object.entries(rawSubjects as Record<string, unknown>)) {
      const n = toNonNegativeInt(count);
      subjects[name] = n;
      subjectSum += n;
    }
  }

  const misc = toNonNegativeInt(obj['misc']);
  const rawTotal = obj['total'];
  const declaredTotal = typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? Math.floor(rawTotal) : null;
  const total = declaredTotal !== null && declaredTotal >= 0 ? declaredTotal : subjectSum + misc;

  return { subjects, misc, total };
}

/**
 * Validates a raw `src/data/resource-counts.json` payload and derives all
 * per-source, per-class, per-board, misc, subject, and grand-total sums.
 */
export function summarizeResourceCounts(raw: unknown): ResourceCountsSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const rawBySourceUnknown = record['bySource'];
  if (!rawBySourceUnknown || typeof rawBySourceUnknown !== 'object') return null;

  const rawBySource = rawBySourceUnknown as Record<string, unknown>;

  const bySource = {} as Record<ResourceSourceKey, Record<ResourceClassSlug, ClassResourceBucket>>;
  const sourceSums: Record<ResourceSourceKey, number> = { cisce: 0, community: 0 };
  const classSums: Record<ResourceClassSlug, number> = {
    'icse-9': 0,
    'icse-10': 0,
    'isc-11': 0,
    'isc-12': 0,
  };
  let miscTotal = 0;
  let computedGrandTotal = 0;

  for (const source of RESOURCE_SOURCES) {
    const rawSourceObj =
      rawBySource[source] && typeof rawBySource[source] === 'object'
        ? (rawBySource[source] as Record<string, unknown>)
        : {};
    bySource[source] = {} as Record<ResourceClassSlug, ClassResourceBucket>;

    for (const cls of RESOURCE_CLASSES) {
      const bucket = parseBucket(rawSourceObj[cls]);
      bySource[source][cls] = bucket;
      sourceSums[source] += bucket.total;
      classSums[cls] += bucket.total;
      miscTotal += bucket.misc;
      computedGrandTotal += bucket.total;
    }
  }

  const rawGrandTotal = record['grandTotal'];
  const declaredGrand =
    typeof rawGrandTotal === 'number' && Number.isFinite(rawGrandTotal) && rawGrandTotal >= 0
      ? Math.floor(rawGrandTotal)
      : null;
  const grandTotal = declaredGrand !== null && computedGrandTotal === 0 ? declaredGrand : computedGrandTotal;
  const subjectsTotal = Math.max(0, grandTotal - miscTotal);

  return {
    grandTotal,
    bySource,
    sourceSums,
    classSums,
    boardSums: {
      icse: classSums['icse-9'] + classSums['icse-10'],
      isc: classSums['isc-11'] + classSums['isc-12'],
    },
    miscTotal,
    subjectsTotal,
  };
}

/**
 * Matches a single `update-resources.yml` workflow run to the exact commit SHA
 * whose `src/data/resource-counts.json` reflects that run's output:
 *
 * 1. Non-successful or unfinished runs return `null` (no reliable dataset snapshot).
 * 2. If `github-actions[bot]` committed `resource-counts.json` inside the run's
 *    execution window `[createdAt - 15s, updatedAt + 90s]`, that commit is the
 *    run's exact output (`committedChanges: true`).
 * 3. Otherwise the run succeeded with "No dataset changes — nothing to commit",
 *    so its output matches the latest commit on or before `run.updatedAt`
 *    (falling back to `run.headSha`), marked `committedChanges: false`.
 */
export function matchRunToCountsCommit(
  run: WorkflowRunSnapshotInput,
  commits: ResourceCountsCommitInfo[],
): MatchedRunCommit | null {
  if (run.status !== 'completed' || run.conclusion !== 'success') {
    return null;
  }

  const createdMs = Date.parse(run.createdAt);
  const updatedMs = Date.parse(run.updatedAt || run.createdAt);
  if (!Number.isFinite(createdMs) || !Number.isFinite(updatedMs)) {
    return run.headSha
      ? { snapshotSha: run.headSha, commitUrl: null, committedChanges: false }
      : null;
  }

  const windowStart = createdMs - 15_000;
  const windowEnd = Math.max(createdMs, updatedMs) + 90_000;

  let inWindowBotCommit: ResourceCountsCommitInfo | null = null;
  let inWindowAnyCommit: ResourceCountsCommitInfo | null = null;
  let latestPriorCommit: { commit: ResourceCountsCommitInfo; ms: number } | null = null;

  for (const commit of commits) {
    const commitMs = Date.parse(commit.date);
    if (!Number.isFinite(commitMs)) continue;

    if (commitMs >= windowStart && commitMs <= windowEnd) {
      const isBot =
        commit.authorName.toLowerCase().includes('github-actions') ||
        commit.message.toLowerCase().includes('regenerate resource datasets');
      if (isBot) {
        if (!inWindowBotCommit || commitMs > Date.parse(inWindowBotCommit.date)) {
          inWindowBotCommit = commit;
        }
      } else if (!inWindowAnyCommit || commitMs > Date.parse(inWindowAnyCommit.date)) {
        inWindowAnyCommit = commit;
      }
    }

    if (commitMs <= windowEnd) {
      if (!latestPriorCommit || commitMs > latestPriorCommit.ms) {
        latestPriorCommit = { commit, ms: commitMs };
      }
    }
  }

  const directCommit = inWindowBotCommit ?? inWindowAnyCommit;
  if (directCommit) {
    return {
      snapshotSha: directCommit.sha,
      commitUrl: directCommit.htmlUrl || null,
      committedChanges: true,
    };
  }

  if (latestPriorCommit) {
    return {
      snapshotSha: latestPriorCommit.commit.sha,
      commitUrl: latestPriorCommit.commit.htmlUrl || null,
      committedChanges: false,
    };
  }

  if (run.headSha) {
    return {
      snapshotSha: run.headSha,
      commitUrl: null,
      committedChanges: false,
    };
  }

  return null;
}

/**
 * Combines GitHub workflow runs (newest-first), `resource-counts.json` commit
 * history, and fetched snapshot summaries into display-ready rows with
 * chronological deltas against the previous completed run.
 */
export function buildCatalogueRunRows(
  runs: WorkflowRunSnapshotInput[],
  commits: ResourceCountsCommitInfo[],
  snapshotsBySha: Map<string, ResourceCountsSummary | null>,
): CatalogueWorkflowRunRow[] {
  const baseRows: CatalogueWorkflowRunRow[] = runs.map((run) => {
    const matched = matchRunToCountsCommit(run, commits);
    const counts = matched ? (snapshotsBySha.get(matched.snapshotSha) ?? null) : null;
    return {
      runId: run.runId,
      runNumber: run.runNumber,
      event: run.event,
      status: run.status,
      conclusion: run.conclusion,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      htmlUrl: run.htmlUrl,
      snapshotSha: matched?.snapshotSha ?? null,
      commitUrl: matched?.commitUrl ?? null,
      committedChanges: matched?.committedChanges ?? false,
      counts,
      deltaFromPrevious: null,
    };
  });

  // Runs are newest-first; walk oldest-to-newest to compute deltas vs the
  // immediately preceding run that actually produced counts.
  let previousTotal: number | null = null;
  for (let i = baseRows.length - 1; i >= 0; i--) {
    const row = baseRows[i]!;
    if (row.counts) {
      row.deltaFromPrevious = previousTotal !== null ? row.counts.grandTotal - previousTotal : null;
      previousTotal = row.counts.grandTotal;
    }
  }

  return baseRows;
}

/**
 * Builds the subject-by-subject breakdown for a given class inside a run,
 * pairing CISCE + Community counts, subject totals, misc row, class sum, and
 * deltas vs the previous completed run (when available).
 */
export function getClassSubjectBreakdown(
  counts: ResourceCountsSummary,
  previousCounts: ResourceCountsSummary | null,
  classSlug: ResourceClassSlug,
): ClassSubjectBreakdown {
  const cisceBucket = counts.bySource.cisce[classSlug];
  const communityBucket = counts.bySource.community[classSlug];
  const prevCisce = previousCounts?.bySource.cisce[classSlug] ?? null;
  const prevCommunity = previousCounts?.bySource.community[classSlug] ?? null;

  const subjectNames = new Set<string>([
    ...Object.keys(cisceBucket.subjects),
    ...Object.keys(communityBucket.subjects),
    ...(prevCisce ? Object.keys(prevCisce.subjects) : []),
    ...(prevCommunity ? Object.keys(prevCommunity.subjects) : []),
  ]);

  const sortedNames = Array.from(subjectNames).sort((a, b) => {
    if (a === 'Featured') return -1;
    if (b === 'Featured') return 1;
    return a.localeCompare(b);
  });

  const rows: SubjectBreakdownRow[] = sortedNames.map((subject) => {
    const cisce = cisceBucket.subjects[subject] ?? 0;
    const community = communityBucket.subjects[subject] ?? 0;
    const total = cisce + community;
    const prevTotal =
      prevCisce && prevCommunity
        ? (prevCisce.subjects[subject] ?? 0) + (prevCommunity.subjects[subject] ?? 0)
        : null;
    return {
      subject,
      cisce,
      community,
      total,
      delta: prevTotal !== null ? total - prevTotal : null,
    };
  });

  const miscTotal = cisceBucket.misc + communityBucket.misc;
  const prevMiscTotal = prevCisce && prevCommunity ? prevCisce.misc + prevCommunity.misc : null;
  const miscDelta = prevMiscTotal !== null ? miscTotal - prevMiscTotal : null;

  const classCisceTotal = cisceBucket.total;
  const classCommunityTotal = communityBucket.total;
  const classTotal = classCisceTotal + classCommunityTotal;
  const prevClassTotal = prevCisce && prevCommunity ? prevCisce.total + prevCommunity.total : null;

  let changes: ClassSubjectChangeSummary | null = null;
  if (prevCisce && prevCommunity) {
    let changedSubjects = 0;
    let subjectAddedResources = 0;
    let subjectRemovedResources = 0;
    for (const row of rows) {
      if (row.delta === null || row.delta === 0) continue;
      changedSubjects += 1;
      if (row.delta > 0) subjectAddedResources += row.delta;
      else subjectRemovedResources += Math.abs(row.delta);
    }
    const md = miscDelta ?? 0;
    const addedResources = subjectAddedResources + (md > 0 ? md : 0);
    const removedResources = subjectRemovedResources + (md < 0 ? Math.abs(md) : 0);
    changes = {
      changedSubjects,
      subjectAddedResources,
      subjectRemovedResources,
      miscDelta: md,
      addedResources,
      removedResources,
      netResources: addedResources - removedResources,
    };
  }

  return {
    rows,
    misc: {
      cisce: cisceBucket.misc,
      community: communityBucket.misc,
      total: miscTotal,
      delta: miscDelta,
    },
    totals: {
      cisce: classCisceTotal,
      community: classCommunityTotal,
      total: classTotal,
      delta: prevClassTotal !== null ? classTotal - prevClassTotal : null,
    },
    changes,
  };
}

/** Validates external GitHub URLs before rendering them in anchor tags. */
export function isSafeGithubUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com';
  } catch {
    return false;
  }
}

/** Validates a git commit SHA before interpolating it into a GitHub API query. */
export function isValidCommitSha(sha: string): boolean {
  return /^[0-9a-f]{7,40}$/i.test(sha);
}

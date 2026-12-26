import { describe, expect, it } from 'vitest';
import {
  buildCatalogueRunRows,
  getClassSubjectBreakdown,
  isSafeGithubUrl,
  isValidCommitSha,
  matchRunToCountsCommit,
  summarizeResourceCounts,
  type ResourceCountsCommitInfo,
  type WorkflowRunSnapshotInput,
} from './resource-catalogue';

const SAMPLE_RAW_COUNTS = {
  grandTotal: 150,
  bySource: {
    cisce: {
      'icse-9': { subjects: { Physics: 2, Chemistry: 2 }, misc: 1, total: 5 },
      'icse-10': { subjects: { Physics: 10, Chemistry: 12 }, misc: 3, total: 25 },
      'isc-11': { subjects: { Mathematics: 4 }, misc: 1, total: 5 },
      'isc-12': { subjects: { Accountancy: 15 }, misc: 0, total: 15 },
    },
    community: {
      'icse-9': { subjects: { Physics: 5 }, misc: 0, total: 5 },
      'icse-10': { subjects: { Featured: 6, Physics: 40, Chemistry: 20 }, misc: 14, total: 80 },
      'isc-11': { subjects: { Mathematics: 5 }, misc: 0, total: 5 },
      'isc-12': { subjects: { Accountancy: 10 }, misc: 0, total: 10 },
    },
  },
};

describe('summarizeResourceCounts', () => {
  it('computes source sums, class sums, board sums, misc/subject totals, and grand total', () => {
    const summary = summarizeResourceCounts(SAMPLE_RAW_COUNTS);
    expect(summary).not.toBeNull();
    expect(summary?.grandTotal).toBe(150);
    expect(summary?.sourceSums).toEqual({ cisce: 50, community: 100 });
    expect(summary?.classSums).toEqual({
      'icse-9': 10,
      'icse-10': 105,
      'isc-11': 10,
      'isc-12': 25,
    });
    expect(summary?.boardSums).toEqual({ icse: 115, isc: 35 });
    expect(summary?.miscTotal).toBe(19);
    expect(summary?.subjectsTotal).toBe(131);
  });

  it('returns null for malformed inputs and defaults missing classes to zero', () => {
    expect(summarizeResourceCounts(null)).toBeNull();
    expect(summarizeResourceCounts({})).toBeNull();

    const partial = summarizeResourceCounts({
      bySource: {
        cisce: { 'icse-10': { subjects: { Physics: 7 }, misc: 2 } },
      },
    });
    expect(partial?.grandTotal).toBe(9);
    expect(partial?.sourceSums).toEqual({ cisce: 9, community: 0 });
    expect(partial?.classSums['icse-10']).toBe(9);
    expect(partial?.classSums['isc-12']).toBe(0);
  });
});

describe('matchRunToCountsCommit & buildCatalogueRunRows', () => {
  const commits: ResourceCountsCommitInfo[] = [
    {
      sha: 'f9a55a6000000000000000000000000000000000',
      date: '2026-12-14T19:48:00Z',
      authorName: 'github-actions[bot]',
      message: 'chore: regenerate resource datasets',
      htmlUrl: 'https://github.com/org/repo/commit/f9a55a6',
    },
    {
      sha: '190e0ce000000000000000000000000000000000',
      date: '2026-11-22T05:34:40Z',
      authorName: 'github-actions[bot]',
      message: 'chore: regenerate resource datasets',
      htmlUrl: 'https://github.com/org/repo/commit/190e0ce',
    },
  ];

  const runs: WorkflowRunSnapshotInput[] = [
    {
      runId: 11,
      runNumber: 11,
      event: 'schedule',
      status: 'completed',
      conclusion: 'success',
      createdAt: '2026-12-14T19:45:43Z',
      updatedAt: '2026-12-14T19:48:05Z',
      headSha: 'c8e8f2c',
      htmlUrl: 'https://github.com/org/repo/actions/runs/11',
    },
    {
      runId: 10,
      runNumber: 10,
      event: 'workflow_dispatch',
      status: 'completed',
      conclusion: 'cancelled',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:02:00Z',
      headSha: '190e0ce',
      htmlUrl: 'https://github.com/org/repo/actions/runs/10',
    },
    {
      runId: 9,
      runNumber: 9,
      event: 'schedule',
      status: 'completed',
      conclusion: 'success',
      createdAt: '2026-11-23T13:20:07Z',
      updatedAt: '2026-11-23T13:22:09Z',
      headSha: '07b1371',
      htmlUrl: 'https://github.com/org/repo/actions/runs/9',
    },
    {
      runId: 8,
      runNumber: 8,
      event: 'workflow_dispatch',
      status: 'completed',
      conclusion: 'success',
      createdAt: '2026-11-22T05:32:47Z',
      updatedAt: '2026-11-22T05:34:47Z',
      headSha: 'c43aec4',
      htmlUrl: 'https://github.com/org/repo/actions/runs/8',
    },
  ];

  it('matches committed runs, no-change runs, and skips cancelled runs', () => {
    const run11 = matchRunToCountsCommit(runs[0]!, commits);
    expect(run11).toEqual({
      snapshotSha: commits[0]!.sha,
      commitUrl: commits[0]!.htmlUrl,
      committedChanges: true,
    });

    const run10 = matchRunToCountsCommit(runs[1]!, commits);
    expect(run10).toBeNull();

    const run9 = matchRunToCountsCommit(runs[2]!, commits);
    expect(run9).toEqual({
      snapshotSha: commits[1]!.sha,
      commitUrl: commits[1]!.htmlUrl,
      committedChanges: false,
    });
  });

  it('computes deltas chronologically while skipping cancelled runs in between', () => {
    const newer = summarizeResourceCounts(SAMPLE_RAW_COUNTS)!;
    const olderRaw = structuredClone(SAMPLE_RAW_COUNTS);
    olderRaw.bySource.community['icse-10'].subjects.Physics = 30;
    olderRaw.bySource.community['icse-10'].total = 70;
    olderRaw.grandTotal = 140;
    const older = summarizeResourceCounts(olderRaw)!;

    const snapshots = new Map([
      [commits[0]!.sha, newer],
      [commits[1]!.sha, older],
    ]);

    const rows = buildCatalogueRunRows(runs, commits, snapshots);
    expect(rows[0]?.deltaFromPrevious).toBe(10); // Run #11 (150) vs Run #9 (140), skipping cancelled Run #10
    expect(rows[1]?.counts).toBeNull(); // Cancelled Run #10
    expect(rows[1]?.deltaFromPrevious).toBeNull();
    expect(rows[2]?.deltaFromPrevious).toBe(0); // Run #9 (no changes vs Run #8)
    expect(rows[3]?.deltaFromPrevious).toBeNull(); // Oldest run has no prior baseline
  });
});

describe('getClassSubjectBreakdown', () => {
  it('puts Featured first, sorts remaining subjects A-Z, and calculates per-subject deltas', () => {
    const current = summarizeResourceCounts(SAMPLE_RAW_COUNTS)!;
    const prevRaw = structuredClone(SAMPLE_RAW_COUNTS);
    prevRaw.bySource.community['icse-10'].subjects.Physics = 35;
    prevRaw.bySource.community['icse-10'].total = 75;
    const previous = summarizeResourceCounts(prevRaw)!;

    const breakdown = getClassSubjectBreakdown(current, previous, 'icse-10');
    expect(breakdown.rows.map((r) => r.subject)).toEqual(['Featured', 'Chemistry', 'Physics']);
    expect(breakdown.rows[2]).toEqual({
      subject: 'Physics',
      cisce: 10,
      community: 40,
      total: 50,
      delta: 5,
    });
    expect(breakdown.misc).toEqual({ cisce: 3, community: 14, total: 17, delta: 0 });
    expect(breakdown.totals).toEqual({ cisce: 25, community: 80, total: 105, delta: 5 });
    expect(breakdown.changes).toEqual({
      changedSubjects: 1,
      subjectAddedResources: 5,
      subjectRemovedResources: 0,
      miscDelta: 0,
      addedResources: 5,
      removedResources: 0,
      netResources: 5,
    });
  });

  it('tracks added, removed, misc, and completely deleted subjects in change totals', () => {
    const prevRaw = structuredClone(SAMPLE_RAW_COUNTS);
    prevRaw.bySource.community['icse-10'].subjects.Physics = 35;
    (prevRaw.bySource.community['icse-10'].subjects as Record<string, number>)['Legacy'] = 4;
    prevRaw.bySource.community['icse-10'].misc = 16;
    const previous = summarizeResourceCounts(prevRaw)!;
    const current = summarizeResourceCounts(SAMPLE_RAW_COUNTS)!;

    const breakdown = getClassSubjectBreakdown(current, previous, 'icse-10');
    const legacyRow = breakdown.rows.find((r) => r.subject === 'Legacy');
    expect(legacyRow).toEqual({
      subject: 'Legacy',
      cisce: 0,
      community: 0,
      total: 0,
      delta: -4,
    });
    expect(breakdown.changes).toEqual({
      changedSubjects: 2,
      subjectAddedResources: 5,
      subjectRemovedResources: 4,
      miscDelta: -2,
      addedResources: 5,
      removedResources: 6,
      netResources: -1,
    });
  });
});

describe('URL and commit SHA validators', () => {
  it('accepts only https://github.com URLs and valid hex commit SHAs', () => {
    expect(isSafeGithubUrl('https://github.com/Jivaansh-Yadav/lambda-prep/actions/runs/1')).toBe(true);
    expect(isSafeGithubUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeGithubUrl('https://evil.example/actions')).toBe(false);
    expect(isValidCommitSha('f9a55a6')).toBe(true);
    expect(isValidCommitSha('f9a55a6000000000000000000000000000000000')).toBe(true);
    expect(isValidCommitSha('../etc/passwd')).toBe(false);
  });
});

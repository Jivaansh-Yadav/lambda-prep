import {
  getFirePhysics,
  getStreakRank,
  qualifiesStreakDay,
  shiftLocalDayKey,
} from './study-companion';

export interface StreakStatsRowInput {
  userId: string;
  currentStreak: number;
  bestStreak: number;
  activeDays: number;
  lastActiveDay?: string | null;
  updatedAt?: string | null;
}

export interface StreakLeaderboardEntry {
  rank: number;
  displayName: string;
  isYou: boolean;
  currentStreak: number;
  bestStreak: number;
  activeDays: number;
  rankLabel: string;
  fireLabel: string;
  fireColorHex: string;
  tempC: number;
  lastActiveDay: string | null;
}

export interface StreakLeaderboardResult {
  configured: boolean;
  totalRanked: number;
  entries: StreakLeaderboardEntry[];
  you: StreakLeaderboardEntry | null;
  reason?: string;
}

/** Deterministic 32-bit FNV-1a hash used strictly to derive anonymous "Student <N>" numbers. */
function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Generates a deterministic anonymous student number (`1..9999`) from the student's local ID.
 * Never reveals any substring of `stu_<id>`.
 */
export function deriveStudentNumber(localUserId: string): number {
  const clean = localUserId.trim();
  if (!clean) return 1;
  return 1 + (fnv1a32(clean) % 9999);
}

/** Formats an anonymous leaderboard label like `Student 1234` from a student's local ID. */
export function formatStudentAlias(localUserId: string): string {
  return `Student #${deriveStudentNumber(localUserId)}`;
}

/** Computes the all-time longest consecutive streak across recorded daily seconds. */
export function computeBestStreak(dailySeconds: Readonly<Record<string, number>>): number {
  const qualifiedDays = Object.entries(dailySeconds)
    .filter(([, sec]) => qualifiesStreakDay(sec))
    .map(([dayKey]) => dayKey)
    .sort();
  if (qualifiedDays.length === 0) return 0;

  let best = 1;
  let run = 1;
  for (let i = 1; i < qualifiedDays.length; i += 1) {
    const prev = qualifiedDays[i - 1]!;
    const curr = qualifiedDays[i]!;
    if (curr === prev) continue;
    if (shiftLocalDayKey(prev, 1) === curr) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }
  return best;
}

/** Counts how many distinct days qualified for a streak (`>= 10 min`). */
export function computeActiveQualifiedDays(dailySeconds: Readonly<Record<string, number>>): number {
  let count = 0;
  for (const seconds of Object.values(dailySeconds)) {
    if (qualifiesStreakDay(seconds)) count += 1;
  }
  return count;
}

/** Returns the most recent qualified `YYYY-MM-DD` day key, or null. */
export function getLastQualifiedDay(dailySeconds: Readonly<Record<string, number>>): string | null {
  let latest: string | null = null;
  for (const [dayKey, seconds] of Object.entries(dailySeconds)) {
    if (!qualifiesStreakDay(seconds)) continue;
    if (!latest || dayKey > latest) latest = dayKey;
  }
  return latest;
}

export function buildStreakLeaderboardEntry(
  row: StreakStatsRowInput,
  rank: number,
  currentUserId: string,
): StreakLeaderboardEntry {
  const currentStreak = Math.max(0, Math.floor(row.currentStreak));
  const bestStreak = Math.max(currentStreak, Math.floor(row.bestStreak));
  const activeDays = Math.max(0, Math.floor(row.activeDays));
  const tierRank = getStreakRank(currentStreak);
  const fire = getFirePhysics(currentStreak);
  return {
    rank,
    displayName: formatStudentAlias(row.userId),
    isYou: Boolean(currentUserId && row.userId === currentUserId),
    currentStreak,
    bestStreak,
    activeDays,
    rankLabel: tierRank.label,
    fireLabel: fire.label,
    fireColorHex: fire.colorHex,
    tempC: fire.tempC,
    lastActiveDay: row.lastActiveDay ?? null,
  };
}

/**
 * Pure sorter and sanitizer for streak leaderboard rows.
 * Guarantees raw `userId` never appears anywhere in the returned result.
 */
export function buildStreakLeaderboardResult(
  rows: readonly StreakStatsRowInput[],
  currentUserId: string,
  options: { limit?: number; totalRankedOverride?: number; youRankOverride?: number; youRowOverride?: StreakStatsRowInput | null } = {},
): StreakLeaderboardResult {
  const limit = Math.max(1, options.limit ?? 50);
  const sorted = [...rows].sort((a, b) => {
    const curDiff = Math.max(0, b.currentStreak) - Math.max(0, a.currentStreak);
    if (curDiff !== 0) return curDiff;
    const bestDiff = Math.max(b.bestStreak, b.currentStreak) - Math.max(a.bestStreak, a.currentStreak);
    if (bestDiff !== 0) return bestDiff;
    const daysDiff = Math.max(0, b.activeDays) - Math.max(0, a.activeDays);
    if (daysDiff !== 0) return daysDiff;
    return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
  });

  const entries = sorted
    .slice(0, limit)
    .map((row, idx) => buildStreakLeaderboardEntry(row, idx + 1, currentUserId));

  let you = entries.find((e) => e.isYou) ?? null;
  if (!you && currentUserId) {
    const foundIdx = sorted.findIndex((r) => r.userId === currentUserId);
    if (foundIdx >= 0) {
      you = buildStreakLeaderboardEntry(sorted[foundIdx]!, foundIdx + 1, currentUserId);
    } else if (options.youRowOverride) {
      you = buildStreakLeaderboardEntry(
        options.youRowOverride,
        Math.max(1, options.youRankOverride ?? sorted.length + 1),
        currentUserId,
      );
    }
  }

  return {
    configured: true,
    totalRanked: Math.max(sorted.length, options.totalRankedOverride ?? 0),
    entries,
    you,
  };
}

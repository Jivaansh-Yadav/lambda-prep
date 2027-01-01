import { describe, expect, it } from 'vitest';
import {
  buildStreakLeaderboardResult,
  computeActiveQualifiedDays,
  computeBestStreak,
  deriveStudentNumber,
  formatStudentAlias,
  getLastQualifiedDay,
} from './streak-leaderboard';

describe('streak-leaderboard pure helpers', () => {
  it('generates deterministic anonymous Student N labels without exposing raw stu_ IDs', () => {
    const a1 = formatStudentAlias('stu_alpha123456');
    const a2 = formatStudentAlias('stu_alpha123456');
    const b = formatStudentAlias('stu_beta999999');

    expect(a1).toBe(a2);
    expect(a1).toMatch(/^Student #\d+$/);
    expect(b).toMatch(/^Student #\d+$/);
    expect(a1).not.toBe(b);
    expect(deriveStudentNumber('stu_alpha123456')).toBeGreaterThanOrEqual(1);
    expect(deriveStudentNumber('stu_alpha123456')).toBeLessThanOrEqual(9999);
    expect(a1).not.toContain('stu_');
    expect(a1).not.toContain('alpha');
  });

  it('computes best streak, active qualified days, and last qualified day accurately', () => {
    const daily = {
      '2026-12-20': 700,
      '2026-12-21': 800,
      '2026-12-22': 650,
      '2026-12-24': 900,
      '2026-12-25': 120, // < 10 min, does not qualify
      '2026-12-26': 620,
      '2026-12-27': 640,
    };

    expect(computeBestStreak(daily)).toBe(3); // Dec 20-22
    expect(computeActiveQualifiedDays(daily)).toBe(6);
    expect(getLastQualifiedDay(daily)).toBe('2026-12-27');
  });

  it('ranks leaderboard entries, highlights You, and never exposes userId in serialized JSON', () => {
    const rows = [
      { userId: 'stu_second', currentStreak: 7, bestStreak: 10, activeDays: 14 },
      { userId: 'stu_leader', currentStreak: 18, bestStreak: 18, activeDays: 20 },
      { userId: 'stu_me_outside_top2', currentStreak: 2, bestStreak: 4, activeDays: 5 },
    ];

    const res = buildStreakLeaderboardResult(rows, 'stu_me_outside_top2', { limit: 2 });
    expect(res.totalRanked).toBe(3);
    expect(res.entries).toHaveLength(2);
    expect(res.entries[0]!.rank).toBe(1);
    expect(res.entries[0]!.currentStreak).toBe(18);
    expect(res.entries[0]!.isYou).toBe(false);
    expect(res.entries[1]!.rank).toBe(2);
    expect(res.you).not.toBeNull();
    expect(res.you!.rank).toBe(3);
    expect(res.you!.isYou).toBe(true);
    expect(res.you!.displayName).toMatch(/^Student #\d+$/);

    const json = JSON.stringify(res);
    expect(json).not.toContain('stu_leader');
    expect(json).not.toContain('stu_second');
    expect(json).not.toContain('stu_me_outside_top2');
  });
});

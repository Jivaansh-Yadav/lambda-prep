import { describe, expect, it } from 'vitest';
import {
  buildTimetableIcs,
  computeCurrentStreak,
  computeExamGapPlan,
  computeStudyBadges,
  cyclePaperChecklistStatus,
  diffManifestEntries,
  EMPTY_STUDY_COMPANION,
  formatCountdownFull,
  formatLocalDayKey,
  getCurrentWeekStreakDays,
  getFirePhysics,
  getStreakRank,
  isRecentlyUpdated,
  qualifiesStreakDay,
  shiftLocalDayKey,
} from './study-companion';

describe('study-companion', () => {
  it('requires at least 10 minutes (600s) for a day to count toward a streak', () => {
    expect(qualifiesStreakDay(599)).toBe(false);
    expect(qualifiesStreakDay(600)).toBe(true);
    expect(qualifiesStreakDay(1200)).toBe(true);
  });

  it('computes consecutive streaks and preserves yesterday streak before today hits 10m', () => {
    const today = new Date(2026, 11, 29, 12, 0, 0);
    const tKey = formatLocalDayKey(today);
    const y1 = shiftLocalDayKey(tKey, -1);
    const y2 = shiftLocalDayKey(tKey, -2);
    const y3 = shiftLocalDayKey(tKey, -3);

    expect(
      computeCurrentStreak({ [tKey]: 300, [y1]: 700, [y2]: 620, [y3]: 200 }, today),
    ).toBe(2);

    expect(
      computeCurrentStreak({ [tKey]: 650, [y1]: 700, [y2]: 620, [y3]: 600 }, today),
    ).toBe(4);
  });

  it('maps streak counts to rank tiers', () => {
    expect(getStreakRank(0).id).toBe('spark');
    expect(getStreakRank(3).id).toBe('rising');
    expect(getStreakRank(7).id).toBe('focused');
    expect(getStreakRank(14).id).toBe('relentless');
    expect(getStreakRank(35).id).toBe('legend');
  });

  it('cycles paper checklist states cleanly including reset to empty state', () => {
    expect(cyclePaperChecklistStatus(null)).toBe('will_do');
    expect(cyclePaperChecklistStatus('will_do')).toBe('in_progress');
    expect(cyclePaperChecklistStatus('in_progress')).toBe('done');
    expect(cyclePaperChecklistStatus('done')).toBeNull();
  });

  it('expires Recently Updated tags after 7 days', () => {
    const now = Date.parse('2026-12-29T12:00:00Z');
    expect(isRecentlyUpdated('2026-12-25T12:00:00Z', now)).toBe(true);
    expect(isRecentlyUpdated('2026-12-22T12:00:00Z', now)).toBe(true);
    expect(isRecentlyUpdated('2026-12-21T11:59:59Z', now)).toBe(false);
    expect(isRecentlyUpdated(null, now)).toBe(false);
  });

  it('unlocks badges based on activity', () => {
    const badges = computeStudyBadges(
      {
        ...EMPTY_STUDY_COMPANION,
        dailySeconds: { '2026-12-29': 650 },
        papersDoneCount: 5,
        annotationsCount: 12,
        hasNightOwl: true,
        hasEarlyBird: false,
        hasWeekendStudy: true,
      },
      3,
    );
    const unlocked = new Set(badges.filter((b) => b.unlocked).map((b) => b.id));
    expect(unlocked.has('first-step')).toBe(true);
    expect(unlocked.has('prelim-grinder')).toBe(true);
    expect(unlocked.has('formula-keeper')).toBe(true);
    expect(unlocked.has('night-owl')).toBe(true);
    expect(unlocked.has('weekend-warrior')).toBe(true);
    expect(unlocked.has('early-bird')).toBe(false);
  });

  it('generates valid .ics calendar files with morning alarms', () => {
    const ics = buildTimetableIcs('ICSE 2027', [
      {
        uid: 'icse-maths-2027',
        summary: 'ICSE Mathematics Exam',
        description: 'Bring geometry box',
        isoDate: '2027-02-20',
        startHour: 11,
        startMinute: 0,
        durationMinutes: 180,
      },
    ]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART;TZID=Asia/Kolkata:20270220T110000');
    expect(ics).toContain('DTEND;TZID=Asia/Kolkata:20270220T140000');
    expect(ics).toContain('TRIGGER:-PT2H');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('computes gap days between exams and flags tight back-to-back papers', () => {
    const plan = computeExamGapPlan([
      { id: '1', isoDate: '2027-02-20', dateLabel: '20 Feb', dayLabel: 'Sat', subjectLabel: 'English I', catalogueSubject: 'English' },
      { id: '2', isoDate: '2027-02-21', dateLabel: '21 Feb', dayLabel: 'Sun', subjectLabel: 'Hindi', catalogueSubject: 'Hindi' },
      { id: '3', isoDate: '2027-02-23', dateLabel: '23 Feb', dayLabel: 'Tue', subjectLabel: 'English II', catalogueSubject: 'English' },
      { id: '4', isoDate: '2027-02-28', dateLabel: '28 Feb', dayLabel: 'Sun', subjectLabel: 'Maths', catalogueSubject: 'Mathematics' },
    ]);
    expect(plan[0]?.gapDaysFromPrev).toBeNull();
    expect(plan[1]?.gapDaysFromPrev).toBe(1);
    expect(plan[1]?.isTight).toBe(true);
    expect(plan[2]?.gapDaysFromPrev).toBe(2);
    expect(plan[2]?.isTight).toBe(true);
    expect(plan[3]?.gapDaysFromPrev).toBe(5);
    expect(plan[3]?.isTight).toBe(false);
  });

  it('diffs two MD5 manifests into added, removed, changed, and unchanged', () => {
    const diff = diffManifestEntries(
      [
        { path: 'a.pdf', md5: '111' },
        { path: 'b.pdf', md5: '222' },
        { path: 'c.pdf', md5: '333' },
      ],
      [
        { path: 'a.pdf', md5: '111' },
        { path: 'b.pdf', md5: '999' },
        { path: 'd.pdf', md5: '444' },
      ],
    );
    expect(diff.unchangedCount).toBe(1);
    expect(diff.added.map((x) => x.path)).toEqual(['d.pdf']);
    expect(diff.removed.map((x) => x.path)).toEqual(['c.pdf']);
    expect(diff.changed.map((x) => x.path)).toEqual(['b.pdf']);
  });

  it('builds a Monday-to-Sunday week streak strip', () => {
    // Wed Dec 30, 2026
    const wed = new Date(2026, 11, 30, 12, 0, 0);
    const week = getCurrentWeekStreakDays({ '2026-12-28': 700, '2026-12-30': 650 }, wed);
    expect(week).toHaveLength(7);
    expect(week.map((d) => d.shortLabel)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(week[0]?.qualified).toBe(true);
    expect(week[2]?.isToday).toBe(true);
    expect(week[2]?.qualified).toBe(true);
    expect(week[3]?.isFuture).toBe(true);
  });

  it('maps streak days to increasing blackbody fire temperatures', () => {
    expect(getFirePhysics(0).tier).toBe('ember');
    expect(getFirePhysics(3).tier).toBe('orange');
    expect(getFirePhysics(5).tier).toBe('yellow');
    expect(getFirePhysics(9).tier).toBe('white');
    expect(getFirePhysics(16).tier).toBe('blue');
    expect(getFirePhysics(35).tier).toBe('violet');
    expect(getFirePhysics(35).tempC).toBeGreaterThan(getFirePhysics(3).tempC);
  });

  it('formats countdowns accurate to seconds', () => {
    const now = Date.UTC(2026, 11, 30, 0, 0, 0);
    const target = now + (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000;
    const c = formatCountdownFull(target, now);
    expect(c.formatted).toBe('2d 03h 04m 05s');
    expect(c.isPast).toBe(false);
    expect(formatCountdownFull(now - 1000, now).isPast).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { getSubjects } from './lambda-prep';
import {
  ICSE_2027_TIMETABLE,
  ISC_2027_TIMETABLE,
  TIMETABLES,
  TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS,
  countLinkedCatalogueSubjects,
  filterTimetableEntries,
  getSubjectExamSchedule,
  getTimetableBySlug,
  getTimetableForBoard,
  getUpcomingExam,
  parseExamDurationMinutes,
  parseExamStartEpochMs,
  parseTimetableStartTime,
  shouldShowTimetableAnnouncement,
  toIstIsoDate,
} from './timetables';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

describe('official 2027 timetables data integrity', () => {
  it('resolves both timetables by slug and returns null for unknown slugs', () => {
    expect(getTimetableBySlug('icse-2027')?.board).toBe('ICSE');
    expect(getTimetableBySlug('isc-2027')?.board).toBe('ISC');
    expect(getTimetableBySlug('icse-2026')).toBeNull();
    expect(getTimetableBySlug('')).toBeNull();
  });

  it('has complete exam day counts matching the official CISCE 2027 PDFs', () => {
    expect(ICSE_2027_TIMETABLE.entries).toHaveLength(19);
    expect(ISC_2027_TIMETABLE.entries).toHaveLength(32);
  });

  it('keeps every entry strictly sorted chronologically with exact calendar weekdays', () => {
    for (const timetable of TIMETABLES) {
      let prevIso = '';
      for (const entry of timetable.entries) {
        expect(entry.isoDate).toMatch(/^2027-\d{2}-\d{2}$/);
        expect(entry.isoDate > prevIso).toBe(true);
        prevIso = entry.isoDate;

        const [y, m, d] = entry.isoDate.split('-').map(Number);
        const utcDate = new Date(Date.UTC(y!, m! - 1, d!));
        expect(WEEKDAYS[utcDate.getUTCDay()]).toBe(entry.dayLabel);

        expect(entry.slots.length).toBeGreaterThan(0);
        for (const slot of entry.slots) {
          expect(slot.startTime.length).toBeGreaterThan(0);
          expect(slot.duration.length).toBeGreaterThan(0);
          expect(slot.subjects.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('links every catalogueSubject to an actual subject in the board registry and covers the full catalogue', () => {
    for (const timetable of TIMETABLES) {
      const validNames = new Set(getSubjects(timetable.board).map((s) => s.name));
      for (const entry of timetable.entries) {
        for (const slot of entry.slots) {
          for (const subject of slot.subjects) {
            if (subject.catalogueSubject) {
              expect(validNames.has(subject.catalogueSubject)).toBe(true);
            }
          }
        }
      }
      expect(countLinkedCatalogueSubjects(timetable)).toBe(validNames.size);
    }
  });

  it('includes complete official candidate instructions for both boards', () => {
    const icseDirections = ICSE_2027_TIMETABLE.instructionSections.find((s) => s.id === 'directions');
    const iscDirections = ISC_2027_TIMETABLE.instructionSections.find((s) => s.id === 'directions');
    expect(icseDirections?.items).toHaveLength(23);
    expect(iscDirections?.items).toHaveLength(24);
    expect(iscDirections?.items[20]?.text).toContain('Casio fx-82 MS');
  });
});

describe('getUpcomingExam', () => {
  it('converts UTC timestamps cleanly to IST calendar dates', () => {
    // 2027-02-14 19:00 UTC is 2027-02-15 00:30 IST (ICSE Day 1)
    expect(toIstIsoDate(new Date('2027-02-14T19:00:00Z'))).toBe('2027-02-15');
    // 2027-02-14 18:00 UTC is 2027-02-14 23:30 IST (day before ICSE Day 1)
    expect(toIstIsoDate(new Date('2027-02-14T18:00:00Z'))).toBe('2027-02-14');
  });

  it('returns the opening exam with exact days remaining before exams begin', () => {
    const now = new Date('2026-12-14T06:00:00Z');
    const icseNext = getUpcomingExam(ICSE_2027_TIMETABLE, now);
    const iscNext = getUpcomingExam(ISC_2027_TIMETABLE, now);

    expect(icseNext?.entry.isoDate).toBe('2027-02-15');
    expect(icseNext?.daysUntil).toBe(63);
    expect(icseNext?.isToday).toBe(false);
    expect(icseNext?.primarySubjects[0]?.catalogueSubject).toBe('English Language');

    expect(iscNext?.entry.isoDate).toBe('2027-02-09');
    expect(iscNext?.daysUntil).toBe(57);
    expect(iscNext?.isToday).toBe(false);
    expect(iscNext?.primarySubjects[0]?.catalogueSubject).toBe('Environmental Science');
  });

  it('marks an exam as today when current IST date matches an exam date', () => {
    const examDay = new Date('2027-03-08T04:00:00Z');
    const icseNext = getUpcomingExam(ICSE_2027_TIMETABLE, examDay);
    expect(icseNext?.entry.isoDate).toBe('2027-03-08');
    expect(icseNext?.isToday).toBe(true);
    expect(icseNext?.daysUntil).toBe(0);
    expect(icseNext?.primarySubjects[0]?.catalogueSubject).toBe('Physics');
  });

  it('advances to the next upcoming paper mid-season and returns null after the final exam', () => {
    const midSeason = new Date('2027-03-09T06:00:00Z');
    expect(getUpcomingExam(ICSE_2027_TIMETABLE, midSeason)?.entry.isoDate).toBe('2027-03-12');
    expect(getUpcomingExam(ISC_2027_TIMETABLE, midSeason)?.entry.isoDate).toBe('2027-03-09');

    const afterExams = new Date('2027-04-10T06:00:00Z');
    expect(getUpcomingExam(ICSE_2027_TIMETABLE, afterExams)).toBeNull();
    expect(getUpcomingExam(ISC_2027_TIMETABLE, afterExams)).toBeNull();
  });
});

describe('filterTimetableEntries', () => {
  it('filters by subject name case-insensitively and preserves date matches', () => {
    const physicsOnly = filterTimetableEntries(ICSE_2027_TIMETABLE.entries, 'physics', false);
    expect(physicsOnly).toHaveLength(1);
    expect(physicsOnly[0]?.isoDate).toBe('2027-03-08');

    const feb15 = filterTimetableEntries(ICSE_2027_TIMETABLE.entries, 'Feb 15', false);
    expect(feb15).toHaveLength(1);
    expect(feb15[0]?.isoDate).toBe('2027-02-15');
  });

  it('filters to only linked catalogue subjects when onlyCatalogue is enabled', () => {
    const icseCatalogue = filterTimetableEntries(ICSE_2027_TIMETABLE.entries, '', true);
    expect(icseCatalogue.every((e) => e.slots.every((s) => s.subjects.every((sub) => Boolean(sub.catalogueSubject))))).toBe(true);
    // Art dates and languages-only dates without catalogue subjects are excluded
    expect(icseCatalogue.some((e) => e.isoDate === '2027-02-16')).toBe(false);
    // Mar 17 keeps only the 3 catalogue electives (Commercial Applications, Computer Applications, Economic Applications)
    const mar17 = icseCatalogue.find((e) => e.isoDate === '2027-03-17');
    expect(mar17?.slots).toHaveLength(1);
    expect(mar17?.slots[0]?.subjects.map((s) => s.catalogueSubject)).toEqual([
      'Commercial Applications',
      'Computer Applications',
      'Economic Applications',
    ]);
  });
});

describe('getTimetableForBoard & getSubjectExamSchedule', () => {
  it('returns the matching 2027 timetable for ICSE and ISC boards', () => {
    expect(getTimetableForBoard('ICSE').slug).toBe('icse-2027');
    expect(getTimetableForBoard('ISC').slug).toBe('isc-2027');
  });

  it('finds exact exam date, time, and duration for catalogue subjects on both boards', () => {
    const icsePhysics = getSubjectExamSchedule('ICSE', 'Physics');
    expect(icsePhysics).toMatchObject({
      isoDate: '2027-03-08',
      dayLabel: 'Monday',
      dateLabel: 'Mar 8, 2027',
      startTime: '10:15 a.m.',
      duration: '2 hrs.',
    });

    const iscAccounts = getSubjectExamSchedule('ISC', 'Accountancy');
    expect(iscAccounts).toMatchObject({
      isoDate: '2027-02-26',
      dayLabel: 'Friday',
      dateLabel: 'Feb 26, 2027',
      startTime: '2:00 p.m.',
      duration: '3 hrs.',
    });
  });

  it('matches subject names case-insensitively and returns null for unscheduled subjects', () => {
    expect(getSubjectExamSchedule('ICSE', '  physics ')?.isoDate).toBe('2027-03-08');
    expect(getSubjectExamSchedule('ISC', 'Nonexistent Subject')).toBeNull();
  });
});

describe('shouldShowTimetableAnnouncement (weekly cooldown)', () => {
  const baseNow = Date.UTC(2026, 11, 15, 12, 0, 0);

  it('shows when never dismissed or when stored value is invalid', () => {
    expect(shouldShowTimetableAnnouncement(null, baseNow)).toBe(true);
    expect(shouldShowTimetableAnnouncement('', baseNow)).toBe(true);
    expect(shouldShowTimetableAnnouncement('invalid', baseNow)).toBe(true);
    expect(shouldShowTimetableAnnouncement('0', baseNow)).toBe(true);
  });

  it('stays hidden for less than 7 days after dismissal and reappears at 7 days', () => {
    const dismissedAt = String(baseNow);
    expect(shouldShowTimetableAnnouncement(dismissedAt, baseNow)).toBe(false);
    expect(
      shouldShowTimetableAnnouncement(dismissedAt, baseNow + TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS - 1000),
    ).toBe(false);
    expect(
      shouldShowTimetableAnnouncement(dismissedAt, baseNow + TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS),
    ).toBe(true);
    expect(
      shouldShowTimetableAnnouncement(dismissedAt, baseNow + TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS + 86_400_000),
    ).toBe(true);
  });

  it('shows again for legacy permanent "1" flag so returning users switch to the weekly cadence', () => {
    expect(shouldShowTimetableAnnouncement('1', baseNow)).toBe(true);
  });

  it('shows again if a stored timestamp is unexpectedly in the future (clock skew)', () => {
    const futureTs = String(baseNow + 30 * 86_400_000);
    expect(shouldShowTimetableAnnouncement(futureTs, baseNow)).toBe(true);
    const minorJitter = String(baseNow + 10_000);
    expect(shouldShowTimetableAnnouncement(minorJitter, baseNow)).toBe(false);
  });
});

describe('exact CISCE exam time and duration parsing', () => {
  it('parses dotted a.m./p.m. times and standard AM/PM times accurately', () => {
    expect(parseTimetableStartTime('10:15 a.m.')).toEqual({ hour: 10, minute: 15 });
    expect(parseTimetableStartTime('9:00 a.m.')).toEqual({ hour: 9, minute: 0 });
    expect(parseTimetableStartTime('2:00 p.m.')).toEqual({ hour: 14, minute: 0 });
    expect(parseTimetableStartTime('12:30 PM')).toEqual({ hour: 12, minute: 30 });
    expect(parseTimetableStartTime('12:00 AM')).toEqual({ hour: 0, minute: 0 });
    expect(parseTimetableStartTime('invalid')).toBeNull();
  });

  it('builds exact IST epoch timestamps for morning and afternoon papers', () => {
    expect(parseExamStartEpochMs('2027-02-15', '10:15 a.m.')).toBe(
      Date.parse('2027-02-15T10:15:00+05:30'),
    );
    expect(parseExamStartEpochMs('2027-02-16', '9:00 a.m.')).toBe(
      Date.parse('2027-02-16T09:00:00+05:30'),
    );
    expect(parseExamStartEpochMs('2027-02-26', '2:00 p.m.')).toBe(
      Date.parse('2027-02-26T14:00:00+05:30'),
    );
  });

  it('parses durations in hours and minutes', () => {
    expect(parseExamDurationMinutes('2 hrs.')).toBe(120);
    expect(parseExamDurationMinutes('3 hrs.')).toBe(180);
    expect(parseExamDurationMinutes('2 hrs. 30 min.')).toBe(150);
    expect(parseExamDurationMinutes('')).toBe(120);
  });
});



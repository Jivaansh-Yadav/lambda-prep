import { Link } from '@tanstack/react-router';
import { ArrowRight, CalendarDays } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  getSubjectExamSchedule,
  getTimetableForBoard,
  getUpcomingExam,
  type TimetableBoard,
} from '@/lib/timetables';

export interface TimetableHubBadgeProps {
  board: TimetableBoard;
  /** When rendered on a subject hub, displays that subject's exact 2027 exam date & time. */
  subject?: string;
}

/**
 * Interactive 2027 Timetable badge displayed above class hubs and subject hubs,
 * linking directly to the board's official 2027 examination timetable page.
 */
export function TimetableHubBadge({ board, subject }: TimetableHubBadgeProps) {
  const timetable = getTimetableForBoard(board);
  const subjectExam = subject ? getSubjectExamSchedule(board, subject) : null;
  const [nextExamSummary, setNextExamSummary] = useState<string | null>(null);

  useEffect(() => {
    if (subjectExam) return;
    const upcoming = getUpcomingExam(timetable, new Date());
    if (!upcoming) return;
    const first = upcoming.primarySubjects[0];
    const subjectName = first?.catalogueSubject ?? first?.label ?? upcoming.subjectSummary;
    setNextExamSummary(`Next: ${subjectName} on ${upcoming.entry.dateLabel}`);
  }, [subjectExam, timetable]);

  const detailText =
    subjectExam && subject
      ? `${subject} is on ${subjectExam.dayLabel.slice(0, 3)}, ${subjectExam.dateLabel} at ${subjectExam.startTime} (${subjectExam.duration})`
      : nextExamSummary ?? timetable.examWindow;

  return (
    <div className="timetable-hub-badge-row">
      <Link
        to="/timetables/$examSlug"
        params={{ examSlug: timetable.slug }}
        className="timetable-hub-badge"
      >
        <CalendarDays size={15} className="timetable-hub-badge-icon" aria-hidden="true" />
        <span className="timetable-hub-badge-title">{timetable.shortTitle} Timetable</span>
        <span className="timetable-hub-badge-sep" aria-hidden="true">·</span>
        <span className="timetable-hub-badge-detail">{detailText}</span>
        <ArrowRight size={14} className="timetable-hub-badge-arrow" aria-hidden="true" />
      </Link>
    </div>
  );
}

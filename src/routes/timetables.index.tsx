import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowRight, CalendarDays, Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BackLink } from '@/components/lambda-prep/back-link';
import { useI18n } from '@/lib/i18n';
import { pageHead } from '@/lib/lambda-prep';
import {
  TIMETABLES,
  countLinkedCatalogueSubjects,
  getUpcomingExam,
  type UpcomingExamInfo,
} from '@/lib/timetables';

export const Route = createFileRoute('/timetables/')({
  head: () =>
    pageHead(
      'ICSE & ISC 2027 Examination Timetables',
      'Official CISCE ICSE (Class 10) and ISC (Class 12) Year 2027 Examination Timetables, exam timings, candidate instructions, and subject study resources.',
      '/timetables',
    ),
  component: TimetablesIndexPage,
});

function formatDays(upcoming: UpcomingExamInfo, t: (key: string) => string): string {
  if (upcoming.isToday) return t('timetable.popup.today');
  if (upcoming.daysUntil === 1) return t('timetable.popup.inOneDay');
  return t('timetable.popup.inDays').replace('{n}', String(upcoming.daysUntil));
}

function TimetablesIndexPage() {
  const { t } = useI18n();
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
  }, []);

  return (
    <main className="hub-page timetable-page container">
      <BackLink to="/" label={t('timetable.page.backHome')} />
      <header className="timetable-head">
        <div>
          <p className="eyebrow">{t('timetable.index.eyebrow')}</p>
          <h1>
            {t('timetable.index.title')}
            <span className="text-primary">.</span>
          </h1>
          <p className="timetable-lead">{t('timetable.index.subtitle')}</p>
        </div>
      </header>

      <div className="timetable-index-grid">
        {TIMETABLES.map((timetable) => {
          const upcoming = now ? getUpcomingExam(timetable, now) : null;
          const linkedCount = countLinkedCatalogueSubjects(timetable);

          return (
            <article key={timetable.slug} className="timetable-index-card">
              <div className="timetable-index-card-top">
                <p className="eyebrow">
                  {timetable.board} · Class {timetable.grade}
                </p>
                <h2>{timetable.title}</h2>
                <p className="timetable-index-meta">
                  <span>{timetable.examWindow}</span>
                  <span aria-hidden="true">·</span>
                  <span>{timetable.entries.length} exam days</span>
                  <span aria-hidden="true">·</span>
                  <span>{linkedCount} linked subjects</span>
                </p>
              </div>

              {upcoming && (
                <div className="timetable-index-next">
                  <div className="timetable-popup-upcoming-meta">
                    <span>{t('timetable.popup.upcomingLabel')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="timetable-popup-countdown">{formatDays(upcoming, t)}</span>
                  </div>
                  <p className="timetable-popup-subject">{upcoming.subjectSummary}</p>
                  <div className="timetable-popup-datetime flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
                    <span className="timetable-popup-datetime-item inline-flex items-center gap-1.5 font-medium text-foreground">
                      <CalendarDays size={14} className="shrink-0 text-primary" aria-hidden="true" />
                      <span>{upcoming.entry.dayLabel}, {upcoming.entry.dateLabel}</span>
                    </span>
                    <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                    <span className="timetable-popup-datetime-item inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Clock size={14} className="shrink-0 text-primary" aria-hidden="true" />
                      <span>{upcoming.startTime} ({upcoming.duration})</span>
                    </span>
                  </div>
                </div>
              )}

              <div className="timetable-index-actions mt-auto pt-2">
                <Link
                  to="/timetables/$examSlug"
                  params={{ examSlug: timetable.slug }}
                  className="timetable-popup-cta flex items-center justify-between w-full rounded-2xl bg-primary px-5 py-3.5 font-extrabold text-primary-foreground shadow-sm hover:bg-primary/90 transition-all group"
                >
                  <span>Open {timetable.board} 2027 Timetable</span>
                  <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}

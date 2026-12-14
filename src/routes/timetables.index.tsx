import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowRight, CalendarDays, Clock, ExternalLink } from 'lucide-react';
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
          const ctaLabel =
            timetable.board === 'ICSE'
              ? t('timetable.popup.viewIcse')
              : t('timetable.popup.viewIsc');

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
                  <p className="timetable-popup-datetime">
                    <span>
                      <CalendarDays size={14} aria-hidden="true" /> {upcoming.entry.dayLabel},{' '}
                      {upcoming.entry.dateLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      <Clock size={14} aria-hidden="true" /> {upcoming.startTime} ({upcoming.duration})
                    </span>
                  </p>
                </div>
              )}

              <div className="timetable-index-actions">
                <Link
                  to="/timetables/$examSlug"
                  params={{ examSlug: timetable.slug }}
                  className="timetable-popup-cta"
                >
                  <span>{ctaLabel}</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
                <a
                  href={timetable.officialPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="timetable-pdf-link"
                >
                  <span>{t('timetable.page.viewPdf')}</span>
                  <ExternalLink size={15} aria-hidden="true" />
                </a>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}

import { Link, useRouterState } from '@tanstack/react-router';
import { ArrowRight, CalendarDays, Clock, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ModalClose, ModalRoot, ModalSurface, ModalTitle } from '@/components/lambda-prep/modal';
import { useI18n } from '@/lib/i18n';
import {
  ICSE_2027_TIMETABLE,
  ISC_2027_TIMETABLE,
  TIMETABLE_ANNOUNCEMENT_STORAGE_KEY,
  getUpcomingExam,
  shouldShowTimetableAnnouncement,
  type ExamTimetable,
  type UpcomingExamInfo,
} from '@/lib/timetables';

function formatCountdown(
  upcoming: UpcomingExamInfo,
  t: (key: string) => string,
): string {
  if (upcoming.isToday) return t('timetable.popup.today');
  if (upcoming.daysUntil === 1) return t('timetable.popup.inOneDay');
  return t('timetable.popup.inDays').replace('{n}', String(upcoming.daysUntil));
}

function BoardPreviewCard({
  timetable,
  upcoming,
  ctaLabel,
  onNavigate,
}: {
  timetable: ExamTimetable;
  upcoming: UpcomingExamInfo | null;
  ctaLabel: string;
  onNavigate: () => void;
}) {
  const { t } = useI18n();

  return (
    <section className="timetable-popup-card" aria-label={timetable.title}>
      <div className="timetable-popup-card-head">
        <h3>
          {timetable.board} 2027 <span className="timetable-popup-grade">Class {timetable.grade}</span>
        </h3>
        <p className="timetable-popup-window">{timetable.examWindow} · {timetable.entries.length} exam days</p>
      </div>

      {upcoming ? (
        <div className="timetable-popup-upcoming">
          <div className="timetable-popup-upcoming-meta">
            <span>{t('timetable.popup.upcomingLabel')}</span>
            <span aria-hidden="true">·</span>
            <span className="timetable-popup-countdown">{formatCountdown(upcoming, t)}</span>
          </div>
          <p className="timetable-popup-subject">{upcoming.subjectSummary}</p>
          <p className="timetable-popup-datetime">
            <span><CalendarDays size={14} aria-hidden="true" /> {upcoming.entry.dayLabel}, {upcoming.entry.dateLabel}</span>
            <span aria-hidden="true">·</span>
            <span><Clock size={14} aria-hidden="true" /> {upcoming.startTime} ({upcoming.duration})</span>
          </p>
          <p className="timetable-popup-note">
            {t('timetable.popup.readingNote')
              .replace('{reporting}', upcoming.reportingTime)
              .replace('{reading}', upcoming.readingTime)}
          </p>
        </div>
      ) : (
        <div className="timetable-popup-upcoming">
          <p className="timetable-popup-subject">{t('timetable.popup.completed')}</p>
          <p className="timetable-popup-note">Results window: {timetable.resultsWindow}</p>
        </div>
      )}

      <Link
        to="/timetables/$examSlug"
        params={{ examSlug: timetable.slug }}
        className="timetable-popup-cta"
        onClick={onNavigate}
      >
        <span>{ctaLabel}</span>
        <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </section>
  );
}

/**
 * Site-wide announcement dialog informing students that CISCE has released the
 * ICSE & ISC 2027 Examination Timetables, showing each board's next upcoming
 * paper and linking directly to the respective timetable page.
 */
export function TimetableAnnouncementModal() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<Date | null>(null);

  const isSuppressedRoute = pathname.startsWith('/timetables') || pathname.startsWith('/admin');

  useEffect(() => {
    const evaluate = () => {
      if (isSuppressedRoute) {
        setOpen(false);
        return;
      }
      const nowDate = new Date();
      try {
        const stored = window.localStorage.getItem(TIMETABLE_ANNOUNCEMENT_STORAGE_KEY);
        if (!shouldShowTimetableAnnouncement(stored, nowDate.getTime())) {
          setOpen(false);
          return;
        }
      } catch {
        // Storage unavailable (private browsing restrictions) — still show once per mount.
      }
      setNow(nowDate);
      setOpen(true);
    };

    evaluate();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') evaluate();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isSuppressedRoute]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const isVisible = open && !isSuppressedRoute;
    if (isVisible) {
      document.documentElement.dataset['timetablePopupOpen'] = 'true';
    } else {
      delete document.documentElement.dataset['timetablePopupOpen'];
    }
    window.dispatchEvent(new CustomEvent('lambda-prep:timetable-popup-change', { detail: { open: isVisible } }));
    return () => {
      if (isVisible) {
        delete document.documentElement.dataset['timetablePopupOpen'];
        window.dispatchEvent(new CustomEvent('lambda-prep:timetable-popup-change', { detail: { open: false } }));
      }
    };
  }, [open, isSuppressedRoute]);

  function dismiss() {
    setOpen(false);
    try {
      // Store epoch ms so the popup reappears once 7 days have elapsed.
      window.localStorage.setItem(TIMETABLE_ANNOUNCEMENT_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage write errors.
    }
  }

  if (!open || !now || isSuppressedRoute) return null;

  const icseUpcoming = getUpcomingExam(ICSE_2027_TIMETABLE, now);
  const iscUpcoming = getUpcomingExam(ISC_2027_TIMETABLE, now);

  return (
    <ModalRoot open={open} onOpenChange={(next) => { if (!next) dismiss(); }}>
      <ModalSurface overlayClassName="modal-backdrop" className="timetable-popup-dialog">
        <ModalClose asChild>
          <Button
            size="icon"
            variant="ghost"
            className="dialog-close"
            aria-label={t('timetable.popup.close')}
            onClick={dismiss}
          >
            <X />
          </Button>
        </ModalClose>

        <p className="eyebrow">{t('timetable.popup.eyebrow')}</p>
        <ModalTitle asChild>
          <h2 className="timetable-popup-title">
            {t('timetable.popup.title')}<span className="text-primary">.</span>
          </h2>
        </ModalTitle>
        <p className="timetable-popup-subtitle">{t('timetable.popup.subtitle')}</p>

        <div className="timetable-popup-grid">
          <BoardPreviewCard
            timetable={ICSE_2027_TIMETABLE}
            upcoming={icseUpcoming}
            ctaLabel={t('timetable.popup.viewIcse')}
            onNavigate={dismiss}
          />
          <BoardPreviewCard
            timetable={ISC_2027_TIMETABLE}
            upcoming={iscUpcoming}
            ctaLabel={t('timetable.popup.viewIsc')}
            onNavigate={dismiss}
          />
        </div>

        <div className="timetable-popup-footer">
          <p className="timetable-popup-hint">{t('timetable.popup.footerHint')}</p>
          <Button type="button" variant="ghost" className="timetable-popup-dismiss" onClick={dismiss}>
            {t('timetable.popup.dismiss')}
          </Button>
        </div>
      </ModalSurface>
    </ModalRoot>
  );
}

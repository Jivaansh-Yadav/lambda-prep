import { Link, useRouterState } from '@tanstack/react-router';
import { CalendarDays, Flame, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ModalClose, ModalRoot, ModalSurface, ModalTitle } from '@/components/lambda-prep/modal';
import { useI18n } from '@/lib/i18n';
import {
  STUDY_STREAK_MIN_SECONDS,
  formatLocalDayKey,
  loadStudyCompanion,
  subscribeStudyCompanion,
} from '@/lib/study-companion';
import {
  ICSE_2027_TIMETABLE,
  ISC_2027_TIMETABLE,
  TIMETABLE_ANNOUNCEMENT_COOKIE_NAME,
  TIMETABLE_ANNOUNCEMENT_STORAGE_KEY,
  getUpcomingExam,
  parseExamStartEpochMs,
  shouldShowTimetableAnnouncement,
  type ExamTimetable,
} from '@/lib/timetables';
import { playPopSound } from '@/lib/ui-sounds';

function formatCompactLiveCountdown(targetMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Compact site-wide 2027 Timetable popup styled to match the sleek Fliky exam
 * countdown card: segmented ICSE/ISC tabs, live ticking countdown, pill CTA,
 * and daily study goal bar.
 */
export function TimetableAnnouncementModal() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [activeBoard, setActiveBoard] = useState<'icse' | 'isc'>('icse');
  const [todaySeconds, setTodaySeconds] = useState(0);

  const isSuppressedRoute =
    pathname.startsWith('/timetables') ||
    pathname.startsWith('/admin') ||
    pathname === '/new-year';

  useEffect(() => {
    let pendingAfterNewYear = false;
    let queueTimer: number | undefined;

    const isNewYearPopupOpen = () =>
      typeof document !== 'undefined' &&
      document.documentElement.dataset['newYearPopupOpen'] === 'true';

    const evaluate = (ignoreCooldown = false) => {
      const previewTimetable =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('previewTimetable') === '1';
      const previewNewYear =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('previewNewYear') === '1';
      if (isSuppressedRoute || previewNewYear) {
        setOpen(false);
        return;
      }
      if (!previewTimetable && isNewYearPopupOpen()) {
        pendingAfterNewYear = true;
        setOpen(false);
        return;
      }
      const readStoredDismissed = (): string | null => {
        try {
          const ls = window.localStorage.getItem(TIMETABLE_ANNOUNCEMENT_STORAGE_KEY);
          if (ls) return ls;
        } catch {
          // ignore
        }
        try {
          const prefix = `${TIMETABLE_ANNOUNCEMENT_COOKIE_NAME}=`;
          const match = document.cookie
            .split(';')
            .map((c) => c.trim())
            .find((c) => c.startsWith(prefix));
          if (match) return decodeURIComponent(match.slice(prefix.length));
        } catch {
          // ignore
        }
        return null;
      };

      const nowDate = new Date();
      if (!previewTimetable && !ignoreCooldown) {
        const stored = readStoredDismissed();
        if (!shouldShowTimetableAnnouncement(stored, nowDate.getTime())) {
          setOpen(false);
          return;
        }
      } else if (!previewTimetable) {
        const stored = readStoredDismissed();
        if (!shouldShowTimetableAnnouncement(stored, nowDate.getTime())) {
          setOpen(false);
          return;
        }
      }
      pendingAfterNewYear = false;
      setNowMs(nowDate.getTime());
      setOpen(true);
    };

    // Wait one tick on mount so NewYear2027Popup sets dataset.newYearPopupOpen first if active.
    queueTimer = window.setTimeout(() => evaluate(), 120);

    const onNewYearChange = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      if (detail?.open === true) {
        pendingAfterNewYear = true;
        setOpen(false);
      } else if (detail?.open === false && pendingAfterNewYear) {
        if (queueTimer !== undefined) window.clearTimeout(queueTimer);
        queueTimer = window.setTimeout(() => evaluate(), 260);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') evaluate();
    };
    window.addEventListener('lambda-prep:new-year-popup-change', onNewYearChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (queueTimer !== undefined) window.clearTimeout(queueTimer);
      window.removeEventListener('lambda-prep:new-year-popup-change', onNewYearChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isSuppressedRoute]);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const sync = () => {
      const state = loadStudyCompanion();
      const key = formatLocalDayKey(new Date());
      setTodaySeconds(state.dailySeconds[key] ?? 0);
    };
    sync();
    return subscribeStudyCompanion(sync);
  }, [open]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const isVisible = open && !isSuppressedRoute;
    if (isVisible) {
      document.documentElement.dataset['timetablePopupOpen'] = 'true';
    } else {
      delete document.documentElement.dataset['timetablePopupOpen'];
    }
    window.dispatchEvent(
      new CustomEvent('lambda-prep:timetable-popup-change', { detail: { open: isVisible } }),
    );
    return () => {
      if (isVisible) {
        delete document.documentElement.dataset['timetablePopupOpen'];
        window.dispatchEvent(
          new CustomEvent('lambda-prep:timetable-popup-change', { detail: { open: false } }),
        );
      }
    };
  }, [open, isSuppressedRoute]);

  function dismiss() {
    setOpen(false);
    const stamp = String(Date.now());
    try {
      window.localStorage.setItem(TIMETABLE_ANNOUNCEMENT_STORAGE_KEY, stamp);
    } catch {
      // Ignore storage write errors.
    }
    try {
      document.cookie = `${TIMETABLE_ANNOUNCEMENT_COOKIE_NAME}=${encodeURIComponent(stamp)}; path=/; max-age=604800; SameSite=Lax`;
    } catch {
      // Ignore cookie write errors.
    }
  }

  if (!open || isSuppressedRoute) return null;

  const activeTimetable: ExamTimetable =
    activeBoard === 'icse' ? ICSE_2027_TIMETABLE : ISC_2027_TIMETABLE;
  const upcoming = getUpcomingExam(activeTimetable, new Date(nowMs));
  const countdownText = upcoming
    ? formatCompactLiveCountdown(
        parseExamStartEpochMs(upcoming.entry.isoDate, upcoming.startTime),
        nowMs,
      )
    : null;
  const todayPct = Math.min(100, Math.round((todaySeconds / STUDY_STREAK_MIN_SECONDS) * 100));

  return (
    <ModalRoot
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <ModalSurface overlayClassName="modal-backdrop" className="tt-compact-dialog">
        <ModalTitle className="sr-only">{t('timetable.popup.title')}</ModalTitle>

        <div className="tt-compact-header">
          <div className="tt-compact-tabs" role="tablist" aria-label="Choose board">
            <button
              type="button"
              role="tab"
              aria-selected={activeBoard === 'icse'}
              className={activeBoard === 'icse' ? 'is-active' : ''}
              onClick={() => {
                playPopSound('soft');
                setActiveBoard('icse');
              }}
            >
              <CalendarDays size={14} aria-hidden="true" />
              ICSE 10
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeBoard === 'isc'}
              className={activeBoard === 'isc' ? 'is-active' : ''}
              onClick={() => {
                playPopSound('soft');
                setActiveBoard('isc');
              }}
            >
              <CalendarDays size={14} aria-hidden="true" />
              ISC 12
            </button>
          </div>

          <ModalClose
            className="tt-compact-close"
            aria-label={t('timetable.popup.close')}
            onClick={() => {
              playPopSound('soft');
              dismiss();
            }}
          >
            <X size={15} />
          </ModalClose>
        </div>

        <div className="tt-compact-card">
          <p className="tt-compact-eyebrow">
            {upcoming ? `Your next paper · ${activeTimetable.board} 2027` : `${activeTimetable.board} 2027`}
          </p>
          {upcoming ? (
            <>
              <p className="tt-compact-subject">{upcoming.subjectSummary}</p>
              <p className="tt-compact-date">
                {upcoming.entry.dayLabel}, {upcoming.entry.dateLabel} · {upcoming.startTime}
              </p>
              {countdownText && (
                <div className="tt-compact-countdown" aria-live="polite">
                  {countdownText}
                </div>
              )}
            </>
          ) : (
            <p className="tt-compact-subject">{t('timetable.popup.completed')}</p>
          )}
        </div>

        <Link
          to="/timetables/$examSlug"
          params={{ examSlug: activeTimetable.slug }}
          className="tt-compact-cta"
          onClick={() => {
            playPopSound('bright');
            dismiss();
          }}
        >
          Open personalized timetable
        </Link>

        <div className="tt-compact-goal">
          <div className="tt-compact-goal-row">
            <span className="tt-compact-goal-label">
              <Flame size={13} className="text-amber-500" aria-hidden="true" />
              Daily 10 min goal
            </span>
            <span className="tabular-nums tt-compact-goal-val">
              {Math.min(10, Math.floor(todaySeconds / 60))}/10m
            </span>
          </div>
          <div className="tt-compact-goal-bar">
            <span style={{ width: `${todayPct}%` }} />
          </div>
        </div>
      </ModalSurface>
    </ModalRoot>
  );
}

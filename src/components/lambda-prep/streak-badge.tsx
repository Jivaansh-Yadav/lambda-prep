import { useEffect, useState } from 'react';
import { Award, Check, ChevronRight, Flame, Share2, X } from 'lucide-react';
import {
  EMPTY_STUDY_COMPANION,
  STUDY_STREAK_MIN_SECONDS,
  computeCurrentStreak,
  computeStudyBadges,
  formatStudyDurationShort,
  getCurrentWeekStreakDays,
  getFirePhysics,
  getStreakRank,
  loadStudyCompanion,
  subscribeStudyCompanion,
  type StudyCompanionStore,
} from '@/lib/study-companion';

export function StreakBadge() {
  const [open, setOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [store, setStore] = useState<StudyCompanionStore>(EMPTY_STUDY_COMPANION);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setStore(loadStudyCompanion());
    return subscribeStudyCompanion(() => setStore(loadStudyCompanion()));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const now = new Date();
  const streak = computeCurrentStreak(store.dailySeconds, now);
  const rank = getStreakRank(streak);
  const fire = getFirePhysics(streak);
  const weekDays = getCurrentWeekStreakDays(store.dailySeconds, now);
  const badges = computeStudyBadges(store, streak);
  const todaySeconds = weekDays.find((d) => d.isToday)?.seconds ?? 0;
  const todayPct = Math.min(100, Math.round((todaySeconds / STUDY_STREAK_MIN_SECONDS) * 100));
  const fireTooltip = `${fire.tempC}°C · ${fire.label} (${streak}-day streak)`;

  async function handleShare() {
    const unlockedCount = badges.filter((b) => b.unlocked).length;
    const text = `Lambda Prep Study Streak — ${streak} ${streak === 1 ? 'Day' : 'Days'} (${rank.label}, ${fire.tempC}°C ${fire.label})! ${unlockedCount}/${badges.length} badges unlocked. ${rank.pun} ${window.location.origin}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'My Lambda Prep Streak', text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Cancelled or clipboard blocked
    }
  }

  return (
    <div className="lp-streak-wrap">
      <button
        type="button"
        className={`lp-streak-badge is-${rank.tone} is-fire-${fire.tier}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={`Study streak: ${streak} days (${rank.label}, ${fire.tempC}°C ${fire.label})`}
        title={fireTooltip}
        style={
          {
            '--fire-color': fire.colorHex,
            '--fire-core': fire.coreHex,
            '--fire-glow': fire.glowHex,
            '--fire-speed': `${fire.flameSpeedSec}s`,
          } as React.CSSProperties
        }
      >
        <span className="lp-fire-icon-anim" aria-hidden="true">
          <Flame size={14} fill="currentColor" className="lp-streak-flame" />
        </span>
        <span className="lp-streak-count">{streak}</span>
      </button>

      {open && (
        <>
          <div className="lp-streak-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            className={`lp-streak-popover is-hero is-${rank.tone}`}
            role="dialog"
            aria-label="Study streak and badges"
            style={
              {
                '--fire-color': fire.colorHex,
                '--fire-core': fire.coreHex,
                '--fire-glow': fire.glowHex,
                '--fire-gradient': fire.gradientCss,
                '--fire-speed': `${fire.flameSpeedSec}s`,
              } as React.CSSProperties
            }
          >
            <div className="lp-streak-spotlight" aria-hidden="true" />

            <button
              type="button"
              className="lp-streak-close-btn"
              onClick={() => setOpen(false)}
              aria-label="Close streak card"
            >
              <X size={15} />
            </button>

            {/* Physics-colored animated hero flame icon */}
            <div className="lp-streak-hero-icon lp-streak-hero-fire" title={fireTooltip}>
              <span className="lp-streak-physics-flame" aria-hidden="true">
                <span className="lp-streak-flame-outer" />
                <span className="lp-streak-flame-mid" />
                <span className="lp-streak-flame-core" />
              </span>
              <span className="lp-streak-temp-pill">{fire.tempC}°C · {fire.label}</span>
            </div>

            <div className="lp-streak-hero-copy">
              <h3>
                {streak} {streak === 1 ? 'Day' : 'Days'} Streak
              </h3>
              <p>
                {streak > 0
                  ? `You're on fire — ${rank.label}! ${rank.pun}`
                  : `Read a PDF for 10 min today to spark your ${rank.label} streak!`}
              </p>
            </div>

            {/* Monday -> Sunday week strip */}
            <div className="lp-streak-strip" aria-label="Monday to Sunday weekly streak">
              {weekDays.map((day) => (
                <div
                  key={day.dayKey}
                  className={`lp-streak-strip-day${day.qualified ? ' is-done' : ''}${day.isToday ? ' is-today' : ''}${day.isFuture ? ' is-future' : ''}`}
                  title={
                    day.isToday
                      ? `${day.shortLabel} (Today): ${fire.tempC}°C · ${fire.label} · ${formatStudyDurationShort(day.seconds)}`
                      : `${day.shortLabel} (${day.dayKey}): ${formatStudyDurationShort(day.seconds)}${day.qualified ? ' · Counted!' : day.isFuture ? ' · Upcoming' : ' · Need 10m'}`
                  }
                >
                  <span className="lp-streak-strip-circle">
                    {day.isToday ? (
                      <span className="lp-fire-icon-anim" aria-hidden="true">
                        <Flame size={15} className="lp-streak-strip-flame" fill="currentColor" />
                      </span>
                    ) : day.qualified ? (
                      <Flame size={13} className="lp-streak-strip-flame is-past-done" fill="currentColor" />
                    ) : null}
                  </span>
                  <span className="lp-streak-strip-lbl">{day.shortLabel}</span>
                </div>
              ))}
            </div>

            <div className="lp-streak-hero-actions">
              <button
                type="button"
                className="lp-streak-details-link"
                onClick={() => setShowDetails((prev) => !prev)}
                aria-expanded={showDetails}
              >
                <span>{showDetails ? 'Hide Details' : 'See Details'}</span>
                <ChevronRight
                  size={14}
                  className={showDetails ? 'rotate-90 transition-transform' : 'transition-transform'}
                />
              </button>
              <button
                type="button"
                className="lp-streak-share-pill"
                onClick={() => void handleShare()}
              >
                {copied ? <Check size={13} /> : <Share2 size={13} />}
                <span>{copied ? 'Copied!' : 'Share'}</span>
              </button>
            </div>

            {showDetails && (
              <div className="lp-streak-details-drawer">
                <div className="lp-streak-goal-row">
                  <span>Today&apos;s 10 min goal</span>
                  <span>
                    {formatStudyDurationShort(todaySeconds)} / 10m ({todayPct}%)
                  </span>
                </div>
                <div className="lp-streak-goal-track">
                  <span style={{ width: `${todayPct}%` }} />
                </div>
                <div className="lp-streak-badges-list">
                  {badges.map((badge) => (
                    <span
                      key={badge.id}
                      className={`lp-streak-mini-badge${badge.unlocked ? ' is-unlocked' : ''}`}
                      title={badge.description}
                    >
                      <Award size={12} />
                      <span>{badge.label}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

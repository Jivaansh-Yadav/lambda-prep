import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Award, ChevronRight, Flame, Share2, Trophy, X } from 'lucide-react';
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
import { getOrCreateFlickyUserId } from '@/lib/flicky-prompt-log';
import {
  computeActiveQualifiedDays,
  computeBestStreak,
  formatStudentAlias,
  getLastQualifiedDay,
  type StreakLeaderboardResult,
} from '@/lib/streak-leaderboard';
import { syncAndGetStreakLeaderboard } from '@/lib/streak-leaderboard-server';
import { logDevEvent, logSilentError } from '@/lib/dev-console';
import { StreakLeaderboardModal } from './streak-leaderboard-modal';
import { StreakShareModal } from './streak-share-modal';

export function StreakBadge() {
  const [open, setOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [store, setStore] = useState<StudyCompanionStore>(EMPTY_STUDY_COMPANION);
  const [userId, setUserId] = useState('');
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [leaderboardData, setLeaderboardData] = useState<StreakLeaderboardResult | null>(null);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const lastSyncedSigRef = useRef<string>('');

  useEffect(() => {
    setStore(loadStudyCompanion());
    setUserId(getOrCreateFlickyUserId());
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
  const bestStreak = Math.max(streak, computeBestStreak(store.dailySeconds));
  const activeDays = computeActiveQualifiedDays(store.dailySeconds);
  const lastActiveDay = getLastQualifiedDay(store.dailySeconds);
  const rank = getStreakRank(streak);
  const fire = getFirePhysics(streak);
  const weekDays = getCurrentWeekStreakDays(store.dailySeconds, now);
  const badges = computeStudyBadges(store, streak);
  const unlockedBadges = badges.filter((b) => b.unlocked).length;
  const todaySeconds = weekDays.find((d) => d.isToday)?.seconds ?? 0;
  const todayPct = Math.min(100, Math.round((todaySeconds / STUDY_STREAK_MIN_SECONDS) * 100));
  const fireTooltip = `${fire.tempC}°C · ${fire.label} (${streak}-day streak)`;
  const displayName = useMemo(() => formatStudentAlias(userId || 'local'), [userId]);

  const loadLeaderboard = useCallback(
    async (forceSync = true) => {
      const uid = userId || getOrCreateFlickyUserId();
      setLeaderboardLoading(true);
      try {
        const res = await syncAndGetStreakLeaderboard({
          data: {
            userId: uid,
            currentStreak: streak,
            bestStreak,
            activeDays,
            lastActiveDay,
            sync: forceSync,
          },
        });
        setLeaderboardData(res);
        if (!res.configured && res.reason) {
          logDevEvent('storage', 'Streak leaderboard unavailable', {
            level: 'warn',
            detail: res.reason,
          });
        }
      } catch (err) {
        logSilentError('storage', 'Streak leaderboard fetch failed', err);
      } finally {
        setLeaderboardLoading(false);
      }
    },
    [userId, streak, bestStreak, activeDays, lastActiveDay],
  );

  // Sync student streak metrics into D1 once per distinct streak/activeDays transition
  useEffect(() => {
    if (!userId || (streak <= 0 && bestStreak <= 0 && activeDays <= 0)) return;
    const sig = `${userId}|${streak}|${bestStreak}|${activeDays}|${lastActiveDay ?? ''}`;
    if (lastSyncedSigRef.current === sig) return;
    lastSyncedSigRef.current = sig;

    void syncAndGetStreakLeaderboard({
      data: {
        userId,
        currentStreak: streak,
        bestStreak,
        activeDays,
        lastActiveDay,
        sync: true,
      },
    })
      .then((res) => {
        if (res.configured) setLeaderboardData(res);
      })
      .catch(() => {
        // Non-fatal background sync
      });
  }, [userId, streak, bestStreak, activeDays, lastActiveDay]);

  function openLeaderboard() {
    setOpen(false);
    setLeaderboardOpen(true);
    void loadLeaderboard(true);
  }

  function openShareModal() {
    setOpen(false);
    setLeaderboardOpen(false);
    if (!leaderboardData) {
      void loadLeaderboard(true);
    }
    setShareOpen(true);
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://lambda-prep.pages.dev';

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
                <span>{showDetails ? 'Hide Details' : 'Details'}</span>
                <ChevronRight
                  size={14}
                  className={showDetails ? 'rotate-90 transition-transform' : 'transition-transform'}
                />
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="lp-streak-share-pill"
                  onClick={openLeaderboard}
                >
                  <Trophy size={13} />
                  <span>{leaderboardData?.you ? `Ranks (#${leaderboardData.you.rank})` : 'Ranks'}</span>
                </button>
                <button
                  type="button"
                  className="lp-streak-share-pill"
                  onClick={openShareModal}
                >
                  <Share2 size={13} />
                  <span>Share</span>
                </button>
              </div>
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

      <StreakLeaderboardModal
        open={leaderboardOpen}
        onOpenChange={setLeaderboardOpen}
        data={leaderboardData}
        loading={leaderboardLoading}
        fallbackDisplayName={displayName}
        fallbackStreak={streak}
        fallbackBestStreak={bestStreak}
        fallbackActiveDays={activeDays}
        onRefresh={() => void loadLeaderboard(true)}
        onOpenShare={openShareModal}
      />

      <StreakShareModal
        open={shareOpen}
        onOpenChange={setShareOpen}
        payload={{
          displayName: leaderboardData?.you?.displayName ?? displayName,
          streak,
          bestStreak,
          activeDays,
          leaderboardRank: leaderboardData?.you?.rank ?? null,
          totalRanked: leaderboardData?.totalRanked ?? 1,
          rank,
          fire,
          unlockedBadges,
          totalBadges: badges.length,
          origin,
        }}
      />
    </div>
  );
}

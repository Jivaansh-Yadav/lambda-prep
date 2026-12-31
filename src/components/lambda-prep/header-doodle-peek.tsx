import { useEffect, useRef, useState } from 'react';
import {
  DoodleGraphic,
  FLIKY_LASER_EVENT,
  HEADER_PEEK_EVENT,
  type FlikyLaserEventDetail,
} from '@/components/lambda-prep/footer-doodles';
import { DoodleVoiceEngine } from '@/lib/doodle-voice';
import {
  DOODLE_SMALL_SCREEN_MEDIA,
  isDoodleQuietEnvironment,
  isSmallScreenDoodleViewport,
  subscribeDoodleQuietEnvironment,
} from '@/lib/doodle-prefs';
import type { DoodleId } from '@/lib/footer-doodles';

type PeekPhase =
  | 'hidden'
  | 'peek_behind'
  | 'jump_up'
  | 'walk_border'
  | 'hide_behind'
  | 'laugh'
  | 'alert'
  | 'hit_fall';

const ALL_IDS: readonly DoodleId[] = ['pencil', 'eraser', 'trophy', 'ruler'];
const MIN_PEEK_COOLDOWN_MS = 60_000;
const LAUGH_LINES = ['Heehee!', 'Ha ha!', 'Missed!'];

interface ScorchState {
  id: number;
  xPx: number;
}

/** Finds real visible header component centers (logo, Contribute button, nav links) to hide behind. */
function pickHeaderHideSpots(headerEl: HTMLElement): number[] {
  const hRect = headerEl.getBoundingClientRect();
  const candidates = headerEl.querySelectorAll<HTMLElement>(
    '.brand, .header-contribute-link, #primary-nav .nav-link',
  );
  const xs: number[] = [];
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    if (r.width >= 24 && r.height >= 16 && r.right > hRect.left + 40 && r.left < hRect.right - 90) {
      xs.push(r.left - hRect.left + r.width / 2);
    }
  }
  return xs;
}

/**
 * Playful top-of-page mini-story (at least 60s between visits, desktop only):
 * 1. A random doodle peeks from behind the header nav bar bottom border.
 * 2. It jumps UP above the bottom border and walks cheekily back and forth.
 * 3. Fliky locks on and fires discrete laser SHOTS (not a continuous beam!):
 *    - Some doodles get knocked down in 1 shot back toward the footer.
 *    - Others dodge by ducking behind real header items (Lambda logo, Contribute button,
 *      or nav links), laugh cheekily, and then Fliky blasts a 2nd shot to send them home!
 * Each laser shot leaves a charred black burnt patch that slowly heals over 3 seconds.
 */
export function HeaderDoodlePeek() {
  const railRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<DoodleVoiceEngine | null>(null);
  const timersRef = useRef<number[]>([]);
  const runningRef = useRef(false);
  const lastRunAtRef = useRef<number>(0);

  const [doodleId, setDoodleId] = useState<DoodleId>('pencil');
  const [phase, setPhase] = useState<PeekPhase>('hidden');
  const [xPx, setXPx] = useState(260);
  const [facing, setFacing] = useState<-1 | 1>(1);
  const [laughText, setLaughText] = useState('Heehee!');
  const [scorches, setScorches] = useState<ScorchState[]>([]);
  const [smallScreen, setSmallScreen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    setSmallScreen(isSmallScreenDoodleViewport());
    if (reduced) return;

    const isHeaderQuiet = () => isDoodleQuietEnvironment() || isSmallScreenDoodleViewport();

    const mq = typeof window.matchMedia === 'function' ? window.matchMedia(DOODLE_SMALL_SCREEN_MEDIA) : null;
    const syncSmallScreen = () => {
      const nextSmall = isSmallScreenDoodleViewport();
      setSmallScreen(nextSmall);
      if (nextSmall) {
        clearAllTimers();
        setPhase('hidden');
        setScorches([]);
        runningRef.current = false;
        voice.stopAll();
      }
    };
    mq?.addEventListener?.('change', syncSmallScreen);

    const voice = new DoodleVoiceEngine();
    voiceRef.current = voice;
    const unlock = () => voice.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });

    const clearAllTimers = () => {
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };

    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    const abortIfQuiet = () => {
      if (!isHeaderQuiet()) return false;
      clearAllTimers();
      setPhase('hidden');
      setScorches([]);
      runningRef.current = false;
      voice.stopAll();
      return true;
    };

    const addScorch = (targetXPx: number) => {
      if (isHeaderQuiet()) return;
      const id = Date.now() + Math.floor(Math.random() * 999);
      setScorches((prev) => [...prev, { id, xPx: targetXPx }]);
      later(() => {
        setScorches((prev) => prev.filter((s) => s.id !== id));
      }, 3050);
    };

    const fireShot = (targetLocalX: number, label = 'PEW!') => {
      if (abortIfQuiet()) return;
      const rail = railRef.current;
      if (!rail) return;
      const rect = rail.getBoundingClientRect();
      window.dispatchEvent(
        new CustomEvent<FlikyLaserEventDetail>(FLIKY_LASER_EVENT, {
          detail: {
            targetX: rect.left + targetLocalX,
            targetY: rect.top - 10,
            durationMs: 280,
            label,
          },
        }),
      );
      if (window.scrollY < 380 && !isHeaderQuiet()) voice.playLaserShot();
    };

    const startSequence = (force = false) => {
      if (runningRef.current) return;
      if (isHeaderQuiet()) return;
      if (!force && window.scrollY > 260) return;
      const now = Date.now();
      if (!force && now - lastRunAtRef.current < MIN_PEEK_COOLDOWN_MS) return;

      const rail = railRef.current;
      const headerEl = rail?.closest('header');
      if (!rail || !headerEl) return;

      const w = rail.clientWidth || window.innerWidth || 960;
      const hideSpots = pickHeaderHideSpots(headerEl);
      const safeMin = Math.min(80, w * 0.12);
      const safeMax = Math.max(safeMin + 80, w - Math.min(180, w * 0.22));
      const startX = safeMin + Math.random() * (safeMax - safeMin);
      const roamX = Math.min(safeMax, Math.max(safeMin, startX + (Math.random() < 0.5 ? 110 : -110)));
      const hideX =
        hideSpots.length > 0
          ? hideSpots[Math.floor(Math.random() * hideSpots.length) % hideSpots.length]!
          : Math.max(safeMin, roamX - 80);
      const chosen = ALL_IDS[Math.floor(Math.random() * ALL_IDS.length) % ALL_IDS.length]!;
      const dodgesOnce = Math.random() < 0.62; // ~62% dodge & laugh, ~38% knocked out in 1 shot!

      runningRef.current = true;
      lastRunAtRef.current = now;
      setDoodleId(chosen);
      setXPx(startX);
      setFacing(roamX >= startX ? 1 : -1);
      setLaughText(LAUGH_LINES[Math.floor(Math.random() * LAUGH_LINES.length) % LAUGH_LINES.length]!);

      // 1) Peek from BEHIND the header bottom border
      setPhase('peek_behind');

      // 2) Jump UP above the bottom border
      later(() => {
        if (abortIfQuiet()) return;
        setPhase('jump_up');
      }, 1450);

      // 3) Walk cheekily along the bottom border
      later(() => {
        if (abortIfQuiet()) return;
        setPhase('walk_border');
        setXPx(roamX);
        setFacing(roamX >= startX ? 1 : -1);
        if (window.scrollY < 320 && !isHeaderQuiet()) voice.maybeChirp(chosen, 'happy', false);
      }, 2250);

      // Look back right before Fliky spots it!
      later(() => {
        if (abortIfQuiet()) return;
        setFacing((prev) => (prev === 1 ? -1 : 1));
        setPhase('alert');
      }, 3950);

      // 4) Fliky fires Laser SHOT #1!
      later(() => {
        if (abortIfQuiet()) return;
        fireShot(roamX, 'ZAP!');

        if (!dodgesOnce) {
          // Knocked down in ONE shot!
          later(() => {
            if (abortIfQuiet()) return;
            addScorch(roamX);
            setPhase('hit_fall');
            if (window.scrollY < 360 && !isHeaderQuiet()) voice.playPretendDie();
          }, 190);
          later(() => {
            setPhase('hidden');
            runningRef.current = false;
          }, 1250);
          return;
        }

        // 5) Dodges behind a real header component (logo / Contribute button / nav link)!
        later(() => {
          if (abortIfQuiet()) return;
          addScorch(roamX);
          setXPx(hideX);
          setFacing(roamX >= hideX ? 1 : -1);
          setPhase('hide_behind');
        }, 120);

        // 6) Cheekily LAUGHS from behind the component!
        later(() => {
          if (abortIfQuiet()) return;
          setPhase('laugh');
          if (window.scrollY < 360 && !isHeaderQuiet()) voice.playDoodleLaugh(chosen);
        }, 1100);

        // 7) Fliky gets furious & fires Laser SHOT #2 at the hiding spot!
        later(() => {
          if (abortIfQuiet()) return;
          setPhase('alert');
          fireShot(hideX, 'GRR! ZAP!!');
          later(() => {
            if (abortIfQuiet()) return;
            addScorch(hideX);
            setPhase('hit_fall');
            if (window.scrollY < 360 && !isHeaderQuiet()) voice.playPretendDie();
          }, 200);
          later(() => {
            setPhase('hidden');
            runningRef.current = false;
          }, 1300);
        }, 2400);
      }, 4500);
    };

    // First cheeky visit ~12s after landing at the top, then at least 60s–74s between visits.
    const firstTimer = window.setTimeout(() => startSequence(false), 12_000);
    let nextTimer = 0;
    const scheduleNext = () => {
      const wait = MIN_PEEK_COOLDOWN_MS + Math.random() * 14_000;
      nextTimer = window.setTimeout(() => {
        startSequence(false);
        scheduleNext();
      }, wait);
    };
    scheduleNext();

    const unsubQuiet = subscribeDoodleQuietEnvironment((quiet) => {
      setSmallScreen(isSmallScreenDoodleViewport());
      if (!quiet) return;
      clearAllTimers();
      setPhase('hidden');
      setScorches([]);
      runningRef.current = false;
      voice.stopAll();
    });

    const onManualTrigger = (ev: Event) => {
      const detail = (ev as CustomEvent<{ forceDodge?: boolean }> | undefined)?.detail;
      void detail;
      startSequence(true);
    };
    window.addEventListener(HEADER_PEEK_EVENT, onManualTrigger);

    return () => {
      mq?.removeEventListener?.('change', syncSmallScreen);
      unsubQuiet();
      window.clearTimeout(firstTimer);
      window.clearTimeout(nextTimer);
      window.removeEventListener(HEADER_PEEK_EVENT, onManualTrigger);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      clearAllTimers();
      voice.dispose();
      voiceRef.current = null;
      runningRef.current = false;
    };
  }, []);

  if (smallScreen) return null;

  const isBehind = phase === 'peek_behind' || phase === 'hide_behind' || phase === 'laugh';

  return (
    <div
      ref={railRef}
      className={`lp-header-peek-rail${isBehind ? ' is-behind-chrome' : ' is-above-chrome'}`}
      aria-hidden="true"
    >
      {/* Charred black burnt scorch patches that slowly heal over 3 seconds */}
      {scorches.map((s) => (
        <div
          key={s.id}
          className="lp-header-scorch"
          style={{ left: `${s.xPx.toFixed(1)}px` }}
        >
          <span className="lp-header-scorch-core" />
          <span className="lp-header-scorch-ember is-1" />
          <span className="lp-header-scorch-ember is-2" />
          <span className="lp-header-scorch-smoke" />
        </div>
      ))}

      {/* Peeking / walking / hiding / laughing / falling doodle */}
      {phase !== 'hidden' && (
        <div
          className={`lp-header-doodle is-${phase}${facing === -1 ? ' is-flip' : ''}`}
          style={{ left: `${xPx.toFixed(1)}px` }}
        >
          {phase === 'alert' && <span className="lp-header-alert-bang">!</span>}
          {phase === 'laugh' && <span className="lp-header-laugh-bubble">{laughText}</span>}
          <div className="lp-header-doodle-fig">
            <DoodleGraphic
              id={doodleId}
              state={
                phase === 'walk_border'
                  ? 'walk'
                  : phase === 'hit_fall'
                    ? 'play_dead'
                    : phase === 'jump_up'
                      ? 'ramp'
                      : 'sit'
              }
              mood={
                phase === 'alert'
                  ? 'scolded'
                  : phase === 'hit_fall'
                    ? 'dead'
                    : 'happy'
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}

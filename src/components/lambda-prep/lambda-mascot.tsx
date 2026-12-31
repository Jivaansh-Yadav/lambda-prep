import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export type LambdaMascotMood = 'idle' | 'peek' | 'focus' | 'happy' | 'paused' | 'alarm' | 'angry' | 'excited';

/**
 * "Fliky" — Official Lambda Prep `λ` vector glyph (exact path from `/public/lambda-prep-logo.svg`)
 * with large expressive eyes that:
 * - smoothly follow the user's mouse cursor when moved,
 * - transition into an organic look-around + eye-roll loop when idle,
 * - drop downward when the study timer is paused,
 * - shake body & eyes when the Pomodoro timer alarms.
 */
export function LambdaMascot({
  size = 44,
  mood = 'idle',
  trackPointer = false,
  className,
}: {
  size?: number;
  mood?: LambdaMascotMood;
  trackPointer?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const gradId = `lp-lambda-grad-${uid}`;
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const [gaze, setGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [autoMode, setAutoMode] = useState<'idle' | 'glance' | 'roll'>('idle');
  const lastMoveRef = useRef<number>(0);

  useEffect(() => {
    if (!trackPointer || typeof window === 'undefined') {
      setGaze({ x: 0, y: 0 });
      setAutoMode('idle');
      return;
    }

    const onMove = (e: PointerEvent) => {
      if (mood === 'paused' || mood === 'alarm' || mood === 'angry') return;
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) return;
      // Follow cursor smoothly within eye bounds.
      const strength = Math.min(1, dist / 240);
      const maxX = 6.2;
      const maxY = 6.0;
      lastMoveRef.current = Date.now();
      setAutoMode('idle');
      setGaze({
        x: (dx / dist) * maxX * strength,
        y: (dy / dist) * maxY * strength,
      });
    };

    window.addEventListener('pointermove', onMove, { passive: true });

    // Rich interactive loop when idle: look here & there -> eye roll -> rest -> repeat.
    let phase = 0;
    const loopId = window.setInterval(() => {
      if (mood === 'paused' || mood === 'alarm' || mood === 'angry') return;
      const elapsed = Date.now() - lastMoveRef.current;
      if (elapsed < 3400) return; // keep tracking pointer for a bit after movement
      phase = (phase + 1) % 4;
      if (phase === 0) {
        setAutoMode('glance');
        setGaze({ x: 5.2, y: -1.4 });
      } else if (phase === 1) {
        setAutoMode('glance');
        setGaze({ x: -5.2, y: 0.8 });
      } else if (phase === 2) {
        setAutoMode('roll');
        setGaze({ x: 0, y: 0 });
      } else {
        setAutoMode('idle');
        setGaze({ x: 0, y: 0 });
      }
    }, 3200);

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.clearInterval(loopId);
    };
  }, [trackPointer, mood]);

  const pupilTransform =
    mood === 'paused'
      ? 'translate(0px, 6.2px)'
      : autoMode === 'roll'
        ? undefined
        : `translate(${gaze.x.toFixed(2)}px, ${gaze.y.toFixed(2)}px)`;

  return (
    <span
      ref={wrapRef}
      className={cn(
        'lp-mascot',
        mood === 'peek' && 'is-peek',
        mood === 'focus' && 'is-focus',
        mood === 'happy' && 'is-happy',
        mood === 'excited' && 'is-excited',
        mood === 'angry' && 'is-angry',
        mood === 'paused' && 'is-paused',
        mood === 'alarm' && 'is-alarm',
        autoMode === 'roll' && mood !== 'paused' && mood !== 'alarm' && mood !== 'angry' && 'is-rolling',
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 180 190"
        width={size}
        height={size}
        className="lp-mascot-svg"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#00D2FF" />
            <stop offset="48%" stopColor="#0066FF" />
            <stop offset="100%" stopColor="#003CD2" />
          </linearGradient>
        </defs>

        {/* Exact Half-Life authentic λ path from /public/lambda-prep-logo.svg */}
        <path
          d="M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z"
          fill={`url(#${gradId})`}
          className="lp-mascot-glyph-path"
        />

        {/* Larger, ultra-expressive interactive eyes sitting directly on the λ letter */}
        <g className="lp-mascot-eyes-group">
          <g className="lp-mascot-eye-svg" style={{ transformOrigin: '72px 68px' }}>
            <ellipse cx="72" cy="68" rx="16.5" ry="18.5" fill="#ffffff" stroke="#003CD2" strokeWidth="2.8" />
            <g
              className={cn('lp-mascot-pupil-svg', mood === 'alarm' && 'is-pupil-alarm')}
              style={pupilTransform ? { transform: pupilTransform } : undefined}
            >
              <circle cx="72" cy="68" r="8.2" fill="#0f172a" />
              <circle cx="75.2" cy="64.5" r="3.0" fill="#ffffff" />
            </g>
          </g>
          <g className="lp-mascot-eye-svg" style={{ transformOrigin: '108px 63px' }}>
            <ellipse cx="108" cy="63" rx="15.5" ry="17.5" fill="#ffffff" stroke="#003CD2" strokeWidth="2.8" />
            <g
              className={cn('lp-mascot-pupil-svg', mood === 'alarm' && 'is-pupil-alarm')}
              style={pupilTransform ? { transform: pupilTransform } : undefined}
            >
              <circle cx="108" cy="63" r="7.8" fill="#0f172a" />
              <circle cx="111.0" cy="59.8" r="2.8" fill="#ffffff" />
            </g>
          </g>
        {/* Expressive furrowed brows when Fliky is angry */}
        {mood === 'angry' && (
          <g className="lp-mascot-brows" stroke="#b91c1c" strokeWidth="6.5" strokeLinecap="round">
            <line x1="54" y1="45" x2="84" y2="55" />
            <line x1="126" y1="40" x2="96" y2="52" />
          </g>
        )}
        </g>
      </svg>
    </span>
  );
}

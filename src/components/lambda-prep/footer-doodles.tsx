import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  DOODLE_SCOLD_DURATION_S,
  createDoodleSim,
  endDoodleDrag,
  getRampX,
  getTrampolineX,
  moveDoodleDrag,
  resizeDoodleSim,
  spawnProp,
  startDoodleDrag,
  stepDoodleSim,
  tapDoodle,
  triggerAllWild,
  type DoodleBubble,
  type DoodleId,
  type DoodleMood,
  type DoodleProjectile,
  type DoodleSimState,
  type DoodleState,
} from '@/lib/footer-doodles';
import { DoodleVoiceEngine } from '@/lib/doodle-voice';
import {
  DOODLE_SMALL_SCREEN_MEDIA,
  isDoodleQuietEnvironment,
  isSmallScreenDoodleViewport,
  loadDoodlesEnabled,
  subscribeDoodleQuietEnvironment,
  subscribeDoodlesEnabled,
} from '@/lib/doodle-prefs';

export const FLIKY_SCOLD_EVENT = 'lp:fliky-scold';
export const FLIKY_LASER_EVENT = 'lp:fliky-laser';
export const HEADER_PEEK_EVENT = 'lp:header-doodle-peek';
export const DOODLES_ALL_WILD_EVENT = 'lp:doodles-all-wild';
export const DOODLES_SPAWN_PROPS_EVENT = 'lp:doodles-spawn-props';

export interface FlikyScoldEventDetail {
  targetX: number;
  targetY: number;
  durationMs: number;
  dramatic?: boolean;
}

export interface FlikyLaserEventDetail {
  targetX: number;
  targetY: number;
  durationMs?: number;
  label?: string;
}

interface DoodleSnapshot {
  id: DoodleId;
  name: string;
  state: DoodleState;
  mood: DoodleMood;
  bubble: DoodleBubble;
  swearText: string;
  facing: -1 | 1;
}

interface ProjectileSnapshot {
  id: number;
  x: number;
  dir: -1 | 1;
  color: string;
}

export function DoodleBubbleCue({
  bubble,
  swearText = '$@#%!',
}: {
  bubble: DoodleBubble;
  swearText?: string;
}) {
  if (!bubble) return null;
  if (bubble === 'laugh') {
    return (
      <span className="lp-doodle-bubble is-laugh" aria-hidden="true">
        <span className="lp-doodle-laugh-bubble">Heehee!</span>
      </span>
    );
  }
  if (bubble === 'swear') {
    return (
      <span className="lp-doodle-bubble is-swear" aria-hidden="true">
        <span className="lp-doodle-swear-cloud">{swearText}</span>
      </span>
    );
  }
  if (bubble === 'anger') {
    return (
      <span className="lp-doodle-bubble is-anger" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none">
          <path
            d="M12 3l1.6 4.4L18 6l-1.9 4.2L21 12l-4.6 1.8L18 18l-4.4-1.7L12 21l-1.7-4.5L6 18l1.7-4.2L3 12l4.7-1.8L6 6l4.3 1.4L12 3z"
            fill="#FF5B5B"
            stroke="#7F1D1D"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }
  if (bubble === 'stars') {
    return (
      <span className="lp-doodle-bubble is-stars" aria-hidden="true">
        <svg viewBox="0 0 36 16" width="26" height="12" fill="none">
          <path
            d="M7 2l1.2 3.1L11.4 6 8.2 7.2 7 10.4 5.8 7.2 2.6 6l3.2-.9L7 2z"
            fill="#FACC15"
            stroke="#92400E"
            strokeWidth="0.9"
          />
          <circle cx="18" cy="4.5" r="2.2" fill="#38BDF8" stroke="#0369A1" strokeWidth="0.9" />
          <path
            d="M29 3l1.2 3.1L33.4 7 30.2 8.2 29 11.4 27.8 8.2 24.6 7l3.2-.9L29 3z"
            fill="#FB7185"
            stroke="#9F1239"
            strokeWidth="0.9"
          />
        </svg>
      </span>
    );
  }
  if (bubble === 'heart') {
    return (
      <span className="lp-doodle-bubble is-heart" aria-hidden="true">
        <svg viewBox="0 0 20 20" width="12" height="12">
          <path
            d="M10 17.2s-6.3-3.9-7.8-7.4C.9 6.7 3 3.5 6.2 3.5c1.8 0 3.1 1 3.8 2.3.7-1.3 2-2.3 3.8-2.3 3.2 0 5.3 3.2 4 6.3-1.5 3.5-7.8 7.4-7.8 7.4z"
            fill="#FF6B9E"
            stroke="#BE185D"
            strokeWidth="1.1"
          />
        </svg>
      </span>
    );
  }
  if (bubble === 'zzz') {
    return (
      <span className="lp-doodle-bubble is-zzz" aria-hidden="true">
        <span className="lp-doodle-z1">z</span>
        <span className="lp-doodle-z2">Z</span>
      </span>
    );
  }
  if (bubble === 'sweat') {
    return (
      <span className="lp-doodle-bubble is-sweat" aria-hidden="true">
        <svg viewBox="0 0 16 18" width="10" height="12">
          <path
            d="M8 1.5C8 1.5 2.5 8 2.5 11.4a5.5 5.5 0 0 0 11 0C13.5 8 8 1.5 8 1.5z"
            fill="#7DD3FC"
            stroke="#0369A1"
            strokeWidth="1.2"
          />
          <circle cx="6.2" cy="11.2" r="1.2" fill="#E0F2FE" />
        </svg>
      </span>
    );
  }
  if (bubble === 'sparkle') {
    return (
      <span className="lp-doodle-bubble is-sparkle" aria-hidden="true">
        <svg viewBox="0 0 20 20" width="12" height="12">
          <path
            d="M10 1.5l1.9 5.9L18 9.3l-6.1 1.9L10 17.5l-1.9-6.3L2 9.3l6.1-1.9L10 1.5z"
            fill="#FDE047"
            stroke="#CA8A04"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }
  if (bubble === 'music') {
    return (
      <span className="lp-doodle-bubble is-music" aria-hidden="true">
        <svg viewBox="0 0 20 20" width="11" height="11" fill="none">
          <path
            d="M8 14.5V5l8-2v9.5"
            stroke="#10B981"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="6" cy="14.5" r="2.2" fill="#10B981" />
          <circle cx="14" cy="12.5" r="2.2" fill="#10B981" />
        </svg>
      </span>
    );
  }
  return null;
}

function ToyBlasterOverlay() {
  return (
    <g className="lp-doodle-blaster" transform="translate(42, 26)">
      <rect x="0" y="1" width="15" height="7" rx="2" fill="#FF6B2B" stroke="#7C2D12" strokeWidth="1.3" />
      <rect x="13" y="2.2" width="4" height="4.6" rx="1" fill="#FACC15" stroke="#854D0E" strokeWidth="1" />
      <rect x="2" y="7" width="4.5" height="6" rx="1.2" fill="#3B82F6" stroke="#1E3A8A" strokeWidth="1.1" />
      <circle cx="5.5" cy="4.2" r="1.4" fill="#FEF9C3" />
    </g>
  );
}

function DoodleEyes({
  mood,
  leftX,
  rightX,
  y,
  r = 2.1,
  blinkClass,
}: {
  mood: DoodleMood;
  leftX: number;
  rightX: number;
  y: number;
  r?: number;
  blinkClass: string;
}) {
  if (mood === 'dead') {
    return (
      <g stroke="#2B233D" strokeWidth="1.65" strokeLinecap="round">
        <path d={`M${leftX - 2.3} ${y - 2.2} l4.6 4.4 M${leftX + 2.3} ${y - 2.2} l-4.6 4.4`} />
        <path d={`M${rightX - 2.3} ${y - 2.2} l4.6 4.4 M${rightX + 2.3} ${y - 2.2} l-4.6 4.4`} />
      </g>
    );
  }
  if (mood === 'sleepy') {
    return (
      <g stroke="#2B233D" strokeWidth="1.6" strokeLinecap="round" fill="none">
        <path d={`M${leftX - 2.3} ${y + 0.2} q2.3 2.1 4.6 0`} />
        <path d={`M${rightX - 2.3} ${y + 0.2} q2.3 2.1 4.6 0`} />
      </g>
    );
  }
  if (mood === 'happy') {
    return (
      <g stroke="#2B233D" strokeWidth="1.7" strokeLinecap="round" fill="none">
        <path d={`M${leftX - 2.4} ${y + 1} q2.4 -2.8 4.8 0`} />
        <path d={`M${rightX - 2.4} ${y + 1} q2.4 -2.8 4.8 0`} />
      </g>
    );
  }
  if (mood === 'scolded') {
    return (
      <g stroke="#2B233D" strokeWidth="1.5" strokeLinecap="round" fill="none">
        <circle cx={leftX} cy={y + 0.4} r={r * 0.9} fill="#2B233D" stroke="none" />
        <circle cx={rightX} cy={y + 0.4} r={r * 0.9} fill="#2B233D" stroke="none" />
        <path d={`M${leftX - 2.6} ${y - 2.8} l4.2 -1.2`} />
        <path d={`M${rightX + 2.6} ${y - 2.8} l-4.2 -1.2`} />
      </g>
    );
  }
  return (
    <g className={blinkClass}>
      <circle cx={leftX} cy={y} r={r} fill="#2B233D" />
      <circle cx={leftX - r * 0.3} cy={y - r * 0.32} r={r * 0.36} fill="#FFFFFF" />
      <circle cx={rightX} cy={y} r={r} fill="#2B233D" />
      <circle cx={rightX - r * 0.3} cy={y - r * 0.32} r={r * 0.36} fill="#FFFFFF" />
      {mood === 'wild' && (
        <g stroke="#2B233D" strokeWidth="1.65" strokeLinecap="round">
          <path d={`M${leftX - 2.8} ${y - 3.6} l5 2`} />
          <path d={`M${rightX + 2.8} ${y - 3.6} l-5 2`} />
        </g>
      )}
    </g>
  );
}

function DoodleLegs({ state, stroke }: { state: DoodleState; stroke: string }) {
  const isSit = state === 'sit' || state === 'sleep' || state === 'work' || state === 'scolded';
  return (
    <g className={`lp-doodle-legs${isSit ? ' is-dangling' : state === 'walk' ? ' is-walking' : ''}`}>
      <g className="lp-doodle-leg-l">
        <path d="M25 46 L23 58.5" stroke="#FFFDF8" strokeWidth="5.4" strokeLinecap="round" fill="none" opacity="0.88" />
        <path d="M25 46 L23 58.5" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" fill="none" />
        <ellipse cx="21.8" cy="59.2" rx="3.2" ry="1.9" fill="#FFFDF8" stroke={stroke} strokeWidth="1.2" />
      </g>
      <g className="lp-doodle-leg-r">
        <path d="M37 46 L39 58.5" stroke="#FFFDF8" strokeWidth="5.4" strokeLinecap="round" fill="none" opacity="0.88" />
        <path d="M37 46 L39 58.5" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" fill="none" />
        <ellipse cx="40.2" cy="59.2" rx="3.2" ry="1.9" fill="#FFFDF8" stroke={stroke} strokeWidth="1.2" />
      </g>
    </g>
  );
}

function DoodleMouth({ mood, x, y }: { mood: DoodleMood; x: number; y: number }) {
  if (mood === 'dead') {
    return (
      <g>
        <path d={`M${x - 3} ${y} h6`} stroke="#4E2A12" strokeWidth="1.5" strokeLinecap="round" />
        <path d={`M${x + 0.5} ${y} q1.2 4.2 3.2 2.2 q0.8 -0.8 0 -2.2`} fill="#FB7185" stroke="#9F1239" strokeWidth="0.9" />
      </g>
    );
  }
  return (
    <path
      d={
        mood === 'wild'
          ? `M${x - 3.2} ${y + 1.4} q3.2 -2.6 6.4 0`
          : mood === 'scolded'
            ? `M${x - 2.5} ${y + 1.4} q2.5 -1.4 5 0`
            : `M${x - 2.8} ${y - 0.2} q2.8 2.6 5.6 0`
      }
      stroke="#4E2A12"
      strokeWidth="1.5"
      strokeLinecap="round"
      fill="none"
    />
  );
}

function PencilDoodle({ state, mood }: { state: DoodleState; mood: DoodleMood }) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width="44" height="44" overflow="visible" aria-hidden="true">
      <defs>
        <linearGradient id={`pb-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FFE461" />
          <stop offset="100%" stopColor="#FFB121" />
        </linearGradient>
        <linearGradient id={`pe-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FFC0D4" />
          <stop offset="100%" stopColor="#FF80AB" />
        </linearGradient>
        <linearGradient id={`pf-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#E8EDF8" />
          <stop offset="100%" stopColor="#CBD1EF" />
        </linearGradient>
        <linearGradient id={`pw-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFF3DC" />
          <stop offset="100%" stopColor="#FFCB9C" />
        </linearGradient>
        <linearGradient id={`pt-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#62579D" />
          <stop offset="100%" stopColor="#4D4074" />
        </linearGradient>
        <linearGradient id={`pi-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#AEA1FF" />
          <stop offset="100%" stopColor="#8861FF" />
        </linearGradient>
      </defs>
      {state === 'work' && (
        <path
          className="lp-doodle-ink"
          d="M6 48 Q12 43 18 48 T30 48 T42 48"
          fill="none"
          stroke={`url(#pi-${uid})`}
          strokeWidth="2.8"
          strokeLinecap="round"
        />
      )}
      <DoodleLegs state={state} stroke="#784B14" />
      <g className="lp-doodle-body">
        <path d="M21 15 C21 9.5 25.5 7 32 7 C38.5 7 43 9.5 43 15 L43 18 L21 18 Z" fill={`url(#pe-${uid})`} stroke="#6A3350" strokeWidth="1.5" />
        <rect x="20.5" y="16.5" width="23" height="5.5" rx="1.8" fill={`url(#pf-${uid})`} stroke="#575B8A" strokeWidth="1.4" />
        <rect x="20.5" y="21.5" width="23" height="20.5" rx="2" fill={`url(#pb-${uid})`} stroke="#8D5808" strokeWidth="1.5" />
        <rect x="24" y="23" width="3.8" height="17" rx="1.9" fill="#FFF7B3" opacity="0.58" />
        <path d="M20.8 41.5 L43.2 41.5 L34.6 51.6 C33.4 53 30.6 53 29.4 51.6 Z" fill={`url(#pw-${uid})`} stroke="#8B5A2B" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M29.4 48.2 L34.6 48.2 L32 52.8 Z" fill={`url(#pt-${uid})`} />
        <path className="lp-doodle-arm-l" d="M20.5 31 Q13 29 12 35" stroke="#8D5808" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <path className="lp-doodle-arm-r" d="M43.5 31 Q51 29 52 35" stroke="#8D5808" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <ellipse cx="25.2" cy="34.5" rx="2.7" ry="1.6" fill="#FF8AA8" opacity="0.72" />
        <ellipse cx="38.8" cy="34.5" rx="2.7" ry="1.6" fill="#FF8AA8" opacity="0.72" />
        <DoodleEyes mood={mood} leftX={27.5} rightX={36.5} y={30.5} blinkClass="lp-doodle-blink" />
        <DoodleMouth mood={mood} x={32} y={34.8} />
        {state === 'gun_shoot' && <ToyBlasterOverlay />}
      </g>
    </svg>
  );
}

function EraserDoodle({ state, mood }: { state: DoodleState; mood: DoodleMood }) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width="42" height="42" overflow="visible" aria-hidden="true">
      <defs>
        <linearGradient id={`et-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFE1EC" />
          <stop offset="100%" stopColor="#FF97B9" />
        </linearGradient>
        <linearGradient id={`es-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      <DoodleLegs state={state} stroke="#4C3048" />
      <g className="lp-doodle-body">
        <rect x="15" y="16" width="34" height="30" rx="8" fill={`url(#et-${uid})`} stroke="#88365A" strokeWidth="1.6" />
        <path d="M15 30 L49 30 L49 39 C49 43.2 45.6 46 41.2 46 L22.8 46 C18.4 46 15 43.2 15 39 Z" fill={`url(#es-${uid})`} stroke="#1D5C88" strokeWidth="1.4" />
        <rect x="16" y="30" width="32" height="3.2" fill="#FFFFFF" opacity="0.72" />
        <rect x="19" y="19.5" width="9" height="3" rx="1.5" fill="#FFFFFF" opacity="0.65" />
        <path className="lp-doodle-arm-l" d="M15 31 Q8 28 7 34" stroke="#6A3350" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <path className="lp-doodle-arm-r" d="M49 31 Q56 28 57 34" stroke="#6A3350" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <ellipse cx="22.8" cy="27.2" rx="2.6" ry="1.5" fill="#FF6F9F" opacity="0.65" />
        <ellipse cx="41.2" cy="27.2" rx="2.6" ry="1.5" fill="#FF6F9F" opacity="0.65" />
        <DoodleEyes mood={mood} leftX={26.5} rightX={37.5} y={24.5} blinkClass="lp-doodle-blink" />
        <DoodleMouth mood={mood} x={32} y={27.4} />
        {state === 'gun_shoot' && <ToyBlasterOverlay />}
      </g>
    </svg>
  );
}

function TrophyDoodle({ state, mood }: { state: DoodleState; mood: DoodleMood }) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width="44" height="44" overflow="visible" aria-hidden="true">
      <defs>
        <linearGradient id={`tg-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF07A" />
          <stop offset="55%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
        <linearGradient id={`tb-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#7C5230" />
          <stop offset="100%" stopColor="#4A2E1A" />
        </linearGradient>
      </defs>
      <DoodleLegs state={state} stroke="#5B3818" />
      <g className="lp-doodle-body">
        <path className="lp-doodle-arm-l" d="M18 16 C9 16 9 29 19 30" fill="none" stroke="#D97706" strokeWidth="3.2" strokeLinecap="round" />
        <path className="lp-doodle-arm-r" d="M46 16 C55 16 55 29 45 30" fill="none" stroke="#D97706" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M16.5 11 L47.5 11 L44.5 29 C43.5 35.5 38.4 39 32 39 C25.6 39 20.5 35.5 19.5 29 Z" fill={`url(#tg-${uid})`} stroke="#92400E" strokeWidth="1.5" strokeLinejoin="round" />
        <rect x="15" y="9.5" width="34" height="4" rx="2" fill="#FEF08A" stroke="#92400E" strokeWidth="1.3" />
        <rect x="28.5" y="38.5" width="7" height="5.5" fill="#D97706" stroke="#92400E" strokeWidth="1.2" />
        <rect x="21.5" y="43" width="21" height="5" rx="2" fill={`url(#tb-${uid})`} stroke="#3B2314" strokeWidth="1.3" />
        <path d="M21 15 L24 15 L22.8 29 L20.5 29 Z" fill="#FFFBEB" opacity="0.55" />
        <ellipse cx="24" cy="27.2" rx="2.5" ry="1.4" fill="#FB7185" opacity="0.65" />
        <ellipse cx="40" cy="27.2" rx="2.5" ry="1.4" fill="#FB7185" opacity="0.65" />
        <DoodleEyes mood={mood} leftX={26.8} rightX={37.2} y={23.2} blinkClass="lp-doodle-blink" />
        <DoodleMouth mood={mood} x={32} y={27} />
        {state === 'gun_shoot' && <ToyBlasterOverlay />}
      </g>
    </svg>
  );
}

function RulerDoodle({ state, mood }: { state: DoodleState; mood: DoodleMood }) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width="42" height="42" overflow="visible" aria-hidden="true">
      <defs>
        <linearGradient id={`rb-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#86EFAC" />
          <stop offset="100%" stopColor="#34D399" />
        </linearGradient>
      </defs>
      <DoodleLegs state={state} stroke="#065F46" />
      <g className="lp-doodle-body">
        <rect x="19.5" y="7" width="25" height="40" rx="5.5" fill={`url(#rb-${uid})`} stroke="#065F46" strokeWidth="1.6" />
        <g stroke="#065F46" strokeWidth="1.4" strokeLinecap="round" opacity="0.72">
          <line x1="19.8" y1="13" x2="25" y2="13" />
          <line x1="19.8" y1="18" x2="23.2" y2="18" />
          <line x1="19.8" y1="23" x2="25" y2="23" />
          <line x1="19.8" y1="28" x2="23.2" y2="28" />
          <line x1="19.8" y1="33" x2="25" y2="33" />
          <line x1="19.8" y1="38" x2="23.2" y2="38" />
        </g>
        <circle cx="32" cy="11.5" r="2.2" fill="#ECFDF5" stroke="#065F46" strokeWidth="1.1" />
        <rect x="38.5" y="10" width="3" height="33" rx="1.5" fill="#DCFCE7" opacity="0.6" />
        <path className="lp-doodle-arm-l" d="M19.5 29 Q12 26 11 33" stroke="#065F46" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <path className="lp-doodle-arm-r" d="M44.5 29 Q52 26 53 33" stroke="#065F46" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        <ellipse cx="26.5" cy="30.5" rx="2.3" ry="1.4" fill="#FB7185" opacity="0.58" />
        <ellipse cx="38.5" cy="30.5" rx="2.3" ry="1.4" fill="#FB7185" opacity="0.58" />
        <DoodleEyes mood={mood} leftX={28.5} rightX={36.5} y={26.2} blinkClass="lp-doodle-blink" />
        <DoodleMouth mood={mood} x={32} y={29.8} />
        {state === 'gun_shoot' && <ToyBlasterOverlay />}
      </g>
    </svg>
  );
}

export function DoodleGraphic({
  id,
  state,
  mood,
}: {
  id: DoodleId;
  state: DoodleState;
  mood: DoodleMood;
}) {
  if (id === 'pencil') return <PencilDoodle state={state} mood={mood} />;
  if (id === 'eraser') return <EraserDoodle state={state} mood={mood} />;
  if (id === 'trophy') return <TrophyDoodle state={state} mood={mood} />;
  return <RulerDoodle state={state} mood={mood} />;
}

/** Magical cartoon smoke/dust cloud that puffs when a prop appears or vanishes! */
function PropSmokeCloud({ x }: { x: number }) {
  return (
    <div
      className="lp-prop-smoke-cloud"
      style={{ left: `${x.toFixed(1)}px` }}
      aria-hidden="true"
    >
      <span className="lp-smoke-puff is-1" />
      <span className="lp-smoke-puff is-2" />
      <span className="lp-smoke-puff is-3" />
      <span className="lp-smoke-puff is-4" />
      <span className="lp-smoke-sparkle">✦</span>
    </div>
  );
}

/** Playful mini trampoline prop sitting on the success card bottom border. */
function TrampolineProp({ x, bouncing }: { x: number; bouncing: boolean }) {
  return (
    <div
      className={`lp-doodle-prop is-trampoline${bouncing ? ' is-bouncing' : ''}`}
      style={{ left: `${x.toFixed(1)}px` }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 26" width="50" height="20" overflow="visible">
        <path d="M10 13 L6 24 M54 13 L58 24 M32 14 L32 24" stroke="#E2E8F0" strokeWidth="2.8" strokeLinecap="round" />
        <path d="M10 13 L6 24 M54 13 L58 24 M32 14 L32 24" stroke="#334155" strokeWidth="1.4" strokeLinecap="round" />
        <ellipse cx="32" cy="11.5" rx="28" ry="6.2" fill="#2563EB" stroke="#93C5FD" strokeWidth="1.6" />
        <ellipse className="lp-trampoline-mat" cx="32" cy="11.2" rx="21.5" ry="3.8" fill="#0F172A" stroke="#60A5FA" strokeWidth="1.1" />
        <path d="M8 10 Q11 8 14 9" stroke="#FB7185" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M50 9 Q53 8 56 10" stroke="#FB7185" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/** Playful mini skate ramp wedge sitting on the success card bottom border. */
function RampProp({ x }: { x: number }) {
  return (
    <div
      className="lp-doodle-prop is-ramp"
      style={{ left: `${x.toFixed(1)}px` }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 28" width="50" height="22" overflow="visible">
        <path
          d="M3 26 Q26 24 60 4 L60 26 Z"
          fill="#F59E0B"
          stroke="#FEF3C7"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path d="M5 26 Q27 24 59 5" fill="none" stroke="#92400E" strokeWidth="2" strokeLinecap="round" />
        <path d="M40 26 V16 M50 26 V10" stroke="#B45309" strokeWidth="1.6" opacity="0.7" />
        <circle cx="53" cy="19" r="2.2" fill="#FEF08A" opacity="0.85" />
      </svg>
    </div>
  );
}

/**
 * Interactive animated study doodles (Pip, Mochi, Goldie, Remy) perched on the
 * bottom border of the Success Card (`.footer-statement`), revealed when scrolling
 * up the cover. Includes a trampoline, mini ramp, toy blasters + foam darts,
 * pretend-dead game, comic swear clouds, mobile tap-to-play voices, plumpy
 * cartoony footsteps, and dramatic Fliky scold when things get wild.
 */
export function FooterDoodles({ hasSuccessBanner = true }: { hasSuccessBanner?: boolean } = {}) {
  const railRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<DoodleSimState | null>(null);
  const nodeRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const voiceRef = useRef<DoodleVoiceEngine | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: -9999,
    y: -9999,
    active: false,
  });
  const dragRef = useRef<{ id: DoodleId; pointerId: number; startX: number; moved: boolean } | null>(null);
  const lastMetaKeyRef = useRef('');
  const visibleRef = useRef(false);
  const reducedMotionRef = useRef(false);

  const [snapshots, setSnapshots] = useState<DoodleSnapshot[]>([]);
  const [projectiles, setProjectiles] = useState<ProjectileSnapshot[]>([]);
  const [doodlesEnabled, setDoodlesEnabled] = useState(true);
  const [smallScreen, setSmallScreen] = useState(false);
  const [propView, setPropView] = useState({
    trampActive: false,
    trampX: 260,
    trampPuff: false,
    trampBouncing: false,
    rampActive: false,
    rampX: 700,
    rampPuff: false,
  });

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof window === 'undefined') return;

    reducedMotionRef.current = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    setSmallScreen(isSmallScreenDoodleViewport());

    const mq = typeof window.matchMedia === 'function' ? window.matchMedia(DOODLE_SMALL_SCREEN_MEDIA) : null;
    const syncSmallScreen = () => setSmallScreen(isSmallScreenDoodleViewport());
    mq?.addEventListener?.('change', syncSmallScreen);

    const initialW = rail.clientWidth || window.innerWidth || 960;
    const sim = createDoodleSim(initialW, { compact: initialW < 520 });
    simRef.current = sim;

    const syncSnapshots = () => {
      const next: DoodleSnapshot[] = sim.entities.map((e) => ({
        id: e.id,
        name: e.name,
        state: e.state,
        mood: e.mood,
        bubble: e.bubble,
        swearText: e.swearText,
        facing: e.facing,
      }));
      const key = next
        .map((n) => `${n.id}:${n.state}:${n.mood}:${n.bubble ?? ''}:${n.swearText}:${n.facing}`)
        .join('|');
      if (key !== lastMetaKeyRef.current) {
        lastMetaKeyRef.current = key;
        setSnapshots(next);
      }
      setProjectiles((prev) => {
        if (prev.length === 0 && sim.projectiles.length === 0) return prev;
        return sim.projectiles.map((p: DoodleProjectile) => ({
          id: p.id,
          x: p.x,
          dir: p.vx >= 0 ? 1 : -1,
          color: p.color,
        }));
      });
      setPropView((prev) => {
        const next = {
          trampActive: sim.trampoline.active,
          trampX: getTrampolineX(sim),
          trampPuff: sim.trampoline.puffTimer > 0.04,
          trampBouncing: sim.trampoline.bounce > 0.12,
          rampActive: sim.ramp.active,
          rampX: getRampX(sim),
          rampPuff: sim.ramp.puffTimer > 0.04,
        };
        if (
          prev.trampActive === next.trampActive &&
          Math.abs(prev.trampX - next.trampX) < 0.5 &&
          prev.trampPuff === next.trampPuff &&
          prev.trampBouncing === next.trampBouncing &&
          prev.rampActive === next.rampActive &&
          Math.abs(prev.rampX - next.rampX) < 0.5 &&
          prev.rampPuff === next.rampPuff
        ) {
          return prev;
        }
        return next;
      });
    };

    const applyTransforms = () => {
      for (const e of sim.entities) {
        const el = nodeRefs.current[e.id];
        if (!el) continue;
        const bob =
          e.state === 'walk'
            ? -Math.abs(Math.sin(e.bobPhase)) * 3.8
            : e.state === 'work'
              ? Math.sin(e.bobPhase * 1.9) * 1.4
              : 0;
        const tilt =
          e.state === 'play_dead'
            ? e.angleDeg
            : e.state === 'fight' || e.state === 'gun_shoot'
              ? Math.sin(e.bobPhase * 2.2) * 12
              : e.state === 'drag'
                ? -8
                : e.state === 'trampoline' || e.state === 'ramp'
                  ? e.angleDeg
                  : e.state === 'walk'
                    ? Math.sin(e.bobPhase) * 5.2
                    : e.state === 'sleep'
                      ? 7
                      : 0;
        el.style.transform = `translate3d(${e.x.toFixed(1)}px, ${(e.liftY + bob).toFixed(1)}px, 0) translateX(-50%) rotate(${tilt.toFixed(1)}deg)`;
      }
    };

    syncSnapshots();
    applyTransforms();

    const voice = new DoodleVoiceEngine();
    voiceRef.current = voice;

    const unlockAudio = () => voice.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });

    const onPointerMove = (ev: PointerEvent) => {
      pointerRef.current.x = ev.clientX;
      pointerRef.current.y = ev.clientY;
      pointerRef.current.active = true;
    };
    const onPointerLeave = () => {
      pointerRef.current.active = false;
      voice.stopAll();
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave);

    const onAllWild = () => {
      if (!simRef.current || isDoodleQuietEnvironment()) return;
      triggerAllWild(simRef.current);
      voice.unlock();
      syncSnapshots();
    };
    const onSpawnProps = () => {
      if (!simRef.current || isDoodleQuietEnvironment()) return;
      spawnProp(simRef.current, 'trampoline');
      spawnProp(simRef.current, 'ramp');
      voice.unlock();
      voice.playPropPoof();
      syncSnapshots();
    };
    window.addEventListener(DOODLES_ALL_WILD_EVENT, onAllWild);
    window.addEventListener(DOODLES_SPAWN_PROPS_EVENT, onSpawnProps);

    const ro = new ResizeObserver(() => {
      const nextW = rail.clientWidth;
      if (nextW <= 0 || !simRef.current) return;
      resizeDoodleSim(simRef.current, nextW);
      applyTransforms();
    });
    ro.observe(rail);

    let rafId = 0;
    let lastTs = performance.now();

    const isFooterUncovered = (): boolean => {
      const docH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
      const distFromBottom = docH - (window.scrollY + window.innerHeight);
      const railRect = rail.getBoundingClientRect();
      // Reveal audio & rAF only when the user actually scrolled down near the success card!
      return distFromBottom < Math.max(520, window.innerHeight * 0.72) && railRect.bottom > 0 && railRect.top < window.innerHeight + 120;
    };

    const tick = (ts: number) => {
      rafId = 0;
      if (!visibleRef.current || isDoodleQuietEnvironment()) {
        voice.stopAll();
        return;
      }
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;

      if (!reducedMotionRef.current) {
        const events = stepDoodleSim(sim, dt);
        applyTransforms();
        syncSnapshots();

        const uncovered = isFooterUncovered();
        if (!uncovered || isDoodleQuietEnvironment()) {
          voice.stopAll();
        } else {
          const railRect = rail.getBoundingClientRect();
          let minDist = Infinity;
          let closest = sim.entities[0];
          if (pointerRef.current.active) {
            for (const e of sim.entities) {
              const dx = pointerRef.current.x - (railRect.left + e.x);
              const dy = pointerRef.current.y - (railRect.top - 16);
              const d = Math.hypot(dx, dy);
              if (d < minDist) {
                minDist = d;
                closest = e;
              }
            }
          }
          const proximity = minDist < 340 ? Math.pow(Math.max(0, 1 - minDist / 340), 1.35) : 0;
          const fightBoost = events.isFighting ? 1.35 : 1;
          const quietScale = events.isPoliteQuiet ? 0.35 : 1;
          voice.setVolume(Math.min(1, proximity * fightBoost * quietScale));

          if (events.propSpawned) voice.playPropPoof();
          if (events.footstepIds.length > 0 && proximity > 0.08) {
            voice.playFootstep(events.footstepIds[0]!);
          }
          if (events.trampolineHit) voice.playBoing();
          if (events.rampLaunch) voice.playRampWhoosh();
          if (events.gunFired) voice.playToyPew();
          if (events.pretendDeathHit) voice.playPretendDie();

          if (closest && proximity > 0.08 && closest.state !== 'drag' && !events.isPoliteQuiet) {
            voice.maybeChirp(closest.id, closest.mood);
          }

          if (events.flikyScoldX !== null) {
            const targetX = railRect.left + events.flikyScoldX;
            const targetY = railRect.top - 18;
            voice.playFlikyGrr(events.flikyScoldDramatic);
            window.dispatchEvent(
              new CustomEvent<FlikyScoldEventDetail>(FLIKY_SCOLD_EVENT, {
                detail: {
                  targetX,
                  targetY,
                  durationMs: (DOODLE_SCOLD_DURATION_S + (events.flikyScoldDramatic ? 0.6 : 0)) * 1000,
                  dramatic: events.flikyScoldDramatic,
                },
              }),
            );
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId || !visibleRef.current) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };
    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      voice.stopAll();
    };

    const evaluateVisibility = () => {
      const nextVis = isFooterUncovered() && !isDoodleQuietEnvironment();
      if (nextVis !== visibleRef.current) {
        visibleRef.current = nextVis;
        if (nextVis) startLoop();
        else stopLoop();
      } else if (!nextVis) {
        voice.stopAll();
      }
    };

    setDoodlesEnabled(loadDoodlesEnabled());
    const unsubEnabled = subscribeDoodlesEnabled((enabled) => {
      setDoodlesEnabled(enabled);
      if (!enabled) {
        stopLoop();
        setProjectiles([]);
        setPropView((prev) => ({
          ...prev,
          trampActive: false,
          trampPuff: false,
          rampActive: false,
          rampPuff: false,
        }));
      }
      evaluateVisibility();
    });
    const unsubQuiet = subscribeDoodleQuietEnvironment((quiet) => {
      setSmallScreen(isSmallScreenDoodleViewport());
      if (quiet) {
        stopLoop();
        setProjectiles([]);
        setPropView((prev) => ({
          ...prev,
          trampActive: false,
          trampPuff: false,
          rampActive: false,
          rampPuff: false,
        }));
      }
      evaluateVisibility();
    });

    evaluateVisibility();
    window.addEventListener('scroll', evaluateVisibility, { passive: true });
    window.addEventListener('resize', evaluateVisibility, { passive: true });

    return () => {
      stopLoop();
      mq?.removeEventListener?.('change', syncSmallScreen);
      unsubEnabled();
      unsubQuiet();
      window.removeEventListener('scroll', evaluateVisibility);
      window.removeEventListener('resize', evaluateVisibility);
      window.removeEventListener(DOODLES_ALL_WILD_EVENT, onAllWild);
      window.removeEventListener(DOODLES_SPAWN_PROPS_EVENT, onSpawnProps);
      ro.disconnect();
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onPointerLeave);
      voice.dispose();
      voiceRef.current = null;
    };
  }, []);

  const syncFromSim = () => {
    const sim = simRef.current;
    if (!sim) return;
    setSnapshots(
      sim.entities.map((e) => ({
        id: e.id,
        name: e.name,
        state: e.state,
        mood: e.mood,
        bubble: e.bubble,
        swearText: e.swearText,
        facing: e.facing,
      })),
    );
  };

  const handlePointerDown = (id: DoodleId, ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const sim = simRef.current;
    const rail = railRef.current;
    if (!sim || !rail) return;
    ev.preventDefault();
    ev.stopPropagation();
    voiceRef.current?.unlock();
    dragRef.current = { id, pointerId: ev.pointerId, startX: ev.clientX, moved: false };
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic/non-active pointer capture errors.
    }
    startDoodleDrag(sim, id);
    const rect = rail.getBoundingClientRect();
    moveDoodleDrag(sim, id, ev.clientX - rect.left);
    ev.currentTarget.style.transform = `translate3d(${sim.entities.find((e) => e.id === id)?.x ?? 0}px, -12px, 0) translateX(-50%) rotate(-8deg)`;
    syncFromSim();
  };

  const handlePointerMove = (id: DoodleId, ev: ReactPointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    const sim = simRef.current;
    const rail = railRef.current;
    if (!active || active.id !== id || active.pointerId !== ev.pointerId || !sim || !rail) return;
    ev.preventDefault();
    if (Math.abs(ev.clientX - active.startX) > 6) active.moved = true;
    const rect = rail.getBoundingClientRect();
    moveDoodleDrag(sim, id, ev.clientX - rect.left);
    const ent = sim.entities.find((e) => e.id === id);
    if (ent) {
      ev.currentTarget.style.transform = `translate3d(${ent.x.toFixed(1)}px, -12px, 0) translateX(-50%) rotate(-8deg)`;
    }
  };

  const handlePointerUp = (id: DoodleId, ev: ReactPointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    const sim = simRef.current;
    if (!active || active.id !== id || active.pointerId !== ev.pointerId || !sim) return;
    const wasTap = !active.moved;
    dragRef.current = null;
    try {
      if (ev.currentTarget.hasPointerCapture(ev.pointerId)) {
        ev.currentTarget.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // Ignore release errors if pointer capture was already dropped.
    }
    if (wasTap) {
      // Tap on mobile or desktop plays their cartoon voice & hops happily!
      const mood = tapDoodle(sim, id);
      voiceRef.current?.unlock();
      voiceRef.current?.maybeChirp(id, mood, true);
    } else {
      endDoodleDrag(sim, id);
      voiceRef.current?.maybeChirp(id, 'happy', true);
    }
    syncFromSim();
  };

  if (smallScreen) {
    if (!hasSuccessBanner) return null;
    return (
      <div
        ref={railRef}
        className={`lp-footer-doodles-rail is-small-screen${doodlesEnabled ? '' : ' is-disabled'}`}
        aria-label="Success banner pen illustration"
      >
        <div
          role="img"
          aria-label="Pip the study pen sitting on the success banner"
          className="lp-doodle is-pencil is-sit is-static-pen"
        >
          <div className="lp-doodle-figure">
            <DoodleGraphic id="pencil" state="sit" mood="calm" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={railRef}
      className={`lp-footer-doodles-rail${doodlesEnabled ? '' : ' is-disabled'}`}
      aria-label="Playful study doodles sitting on the success card bottom border"
    >
      {doodlesEnabled && propView.trampActive && (
        <TrampolineProp x={propView.trampX} bouncing={propView.trampBouncing} />
      )}
      {doodlesEnabled && propView.trampPuff && <PropSmokeCloud x={propView.trampX} />}
      {doodlesEnabled && propView.rampActive && <RampProp x={propView.rampX} />}
      {doodlesEnabled && propView.rampPuff && <PropSmokeCloud x={propView.rampX} />}

      {doodlesEnabled &&
        projectiles.map((p) => (
          <span
            key={p.id}
            className={`lp-doodle-dart${p.dir === -1 ? ' is-flip' : ''}`}
            style={{
              transform: `translate3d(${p.x.toFixed(1)}px, -22px, 0)`,
              backgroundColor: p.color,
            }}
            aria-hidden="true"
          />
        ))}

      {snapshots.map((d) => (
        <div
          key={d.id}
          ref={(el) => {
            nodeRefs.current[d.id] = el;
          }}
          role="img"
          aria-label={`${d.name} (${doodlesEnabled ? d.state : 'paused'}) — tap to chirp or drag along the ledge`}
          title={doodlesEnabled ? `Tap or drag ${d.name}` : `${d.name} (paused)`}
          className={`lp-doodle is-${d.id} is-${doodlesEnabled ? d.state : 'sit'}${d.facing === -1 ? ' is-flip' : ''}`}
          onPointerDown={(ev) => {
            if (!doodlesEnabled) return;
            handlePointerDown(d.id, ev);
          }}
          onPointerMove={(ev) => {
            if (!doodlesEnabled) return;
            handlePointerMove(d.id, ev);
          }}
          onPointerUp={(ev) => {
            if (!doodlesEnabled) return;
            handlePointerUp(d.id, ev);
          }}
          onPointerCancel={(ev) => {
            if (!doodlesEnabled) return;
            handlePointerUp(d.id, ev);
          }}
        >
          {doodlesEnabled && <DoodleBubbleCue bubble={d.bubble} swearText={d.swearText} />}
          <div className="lp-doodle-figure">
            <DoodleGraphic
              id={d.id}
              state={doodlesEnabled ? d.state : 'sit'}
              mood={doodlesEnabled ? d.mood : 'calm'}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

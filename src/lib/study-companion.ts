/**
 * Pure study companion logic & localStorage helpers:
 * - Daily PDF reading time & 10-minute streak threshold
 * - Rank tiers & tasteful micro-badges
 * - Pomodoro timer state helpers (tab-visibility auto-pause)
 * - Paper 3-phase checklist status (will_do -> in_progress -> done)
 * - Recently Updated (7-day window) helper
 * - Local contribution receipts
 * - Timetable subject selection, gap-day planner, and .ics export
 * - Admin triage notes & manifest diff backtracing
 */

export const STUDY_STREAK_MIN_SECONDS = 600; // 10 minutes of open PDF reading
export const RECENTLY_UPDATED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type StreakRankId = 'spark' | 'rising' | 'focused' | 'relentless' | 'legend';

export interface StreakRank {
  id: StreakRankId;
  label: string;
  minDays: number;
  /** CSS tone key matched in styles.css */
  tone: 'blue' | 'teal' | 'amber' | 'violet' | 'rose';
  pun: string;
}

export const STREAK_RANKS: readonly StreakRank[] = [
  { id: 'spark', label: 'Fresh Sprout', minDays: 0, tone: 'blue', pun: 'Pawsitive start!' },
  { id: 'rising', label: 'Berry Consistent', minDays: 3, tone: 'teal', pun: 'Berry sweet momentum!' },
  { id: 'focused', label: 'Prelim Grinder', minDays: 7, tone: 'amber', pun: 'You are one in a melon!' },
  { id: 'relentless', label: 'Board Boss', minDays: 14, tone: 'violet', pun: 'Unstoppable energy!' },
  { id: 'legend', label: 'Lambda Legend', minDays: 30, tone: 'rose', pun: 'Absolute perfection!' },
];

export type StudyBadgeId =
  | 'first-step'
  | 'night-owl'
  | 'early-bird'
  | 'prelim-grinder'
  | 'formula-keeper'
  | 'weekend-warrior';

export interface StudyBadge {
  id: StudyBadgeId;
  label: string;
  description: string;
  unlocked: boolean;
}

export interface StudyCompanionStore {
  /** Map of local date key `YYYY-MM-DD` -> total PDF study seconds logged that day */
  dailySeconds: Record<string, number>;
  /** Total papers marked `done` */
  papersDoneCount: number;
  /** Total ink annotations saved */
  annotationsCount: number;
  /** Flags set when studying late night (22:00-04:59) or early morning (05:00-07:59) */
  hasNightOwl: boolean;
  hasEarlyBird: boolean;
  hasWeekendStudy: boolean;
  /** Map of resource key (md5 or fileId) -> checklist phase */
  checklist: Record<string, PaperChecklistStatus>;
}

export type PaperChecklistStatus = 'will_do' | 'in_progress' | 'done';

export const EMPTY_STUDY_COMPANION: StudyCompanionStore = {
  dailySeconds: {},
  papersDoneCount: 0,
  annotationsCount: 0,
  hasNightOwl: false,
  hasEarlyBird: false,
  hasWeekendStudy: false,
  checklist: {},
};

const STORE_KEY = 'lp:study-companion:v1';
const ISLAND_POS_KEY = 'lp:dynamic-island-pos:v1';
const TIMETABLE_SUBJECTS_KEY = 'lp:timetable-subjects:v1';
const CONTRIBUTION_RECEIPTS_KEY = 'lp:contribution-receipts:v1';
const ADMIN_TRIAGE_NOTES_KEY = 'lp:admin-triage-notes:v1';

export const STUDY_COMPANION_EVENT = 'lambda-prep:study-companion';

export function formatLocalDayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftLocalDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDayKey(dt);
}

export function qualifiesStreakDay(seconds: number): boolean {
  return Number.isFinite(seconds) && seconds >= STUDY_STREAK_MIN_SECONDS;
}

export function computeCurrentStreak(
  dailySeconds: Readonly<Record<string, number>>,
  today: Date = new Date(),
): number {
  const todayKey = formatLocalDayKey(today);
  const todayDone = qualifiesStreakDay(dailySeconds[todayKey] ?? 0);
  // If today hasn't reached 10 min yet, preserve the streak built through yesterday.
  let cursor = todayDone ? todayKey : shiftLocalDayKey(todayKey, -1);
  let streak = 0;
  for (let i = 0; i < 3660; i += 1) {
    if (!qualifiesStreakDay(dailySeconds[cursor] ?? 0)) break;
    streak += 1;
    cursor = shiftLocalDayKey(cursor, -1);
  }
  return streak;
}

export function getStreakRank(streakDays: number): StreakRank {
  let active = STREAK_RANKS[0]!;
  for (const rank of STREAK_RANKS) {
    if (streakDays >= rank.minDays) active = rank;
  }
  return active;
}

export function getRecentStreakCalendar(
  dailySeconds: Readonly<Record<string, number>>,
  days = 14,
  today: Date = new Date(),
): Array<{ dayKey: string; label: string; seconds: number; qualified: boolean; isToday: boolean }> {
  const todayKey = formatLocalDayKey(today);
  const out: Array<{ dayKey: string; label: string; seconds: number; qualified: boolean; isToday: boolean }> = [];
  for (let offset = -(days - 1); offset <= 0; offset += 1) {
    const key = shiftLocalDayKey(todayKey, offset);
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(y || 2026, (m || 1) - 1, d || 1);
    const label = dt.toLocaleDateString(undefined, { weekday: 'narrow' });
    const seconds = Math.max(0, Math.floor(dailySeconds[key] ?? 0));
    out.push({
      dayKey: key,
      label,
      seconds,
      qualified: qualifiesStreakDay(seconds),
      isToday: offset === 0,
    });
  }
  return out;
}

export interface WeekStreakDay {
  dayKey: string;
  label: string;
  shortLabel: string;
  seconds: number;
  qualified: boolean;
  isToday: boolean;
  isFuture: boolean;
}

/**
 * Returns the 7 days of the current ISO week starting on Monday and ending on Sunday.
 */
export function getCurrentWeekStreakDays(
  dailySeconds: Readonly<Record<string, number>>,
  today: Date = new Date(),
): WeekStreakDay[] {
  const todayKey = formatLocalDayKey(today);
  const [y, m, d] = todayKey.split('-').map(Number);
  const base = new Date(y || 2026, (m || 1) - 1, d || 1);
  // JS getDay(): 0 = Sun, 1 = Mon, ..., 6 = Sat -> convert to Mon=0..Sun=6
  const mondayOffset = (base.getDay() + 6) % 7;
  const mondayKey = shiftLocalDayKey(todayKey, -mondayOffset);
  const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

  return weekdayNames.map((shortLabel, idx) => {
    const key = shiftLocalDayKey(mondayKey, idx);
    const seconds = Math.max(0, Math.floor(dailySeconds[key] ?? 0));
    return {
      dayKey: key,
      label: shortLabel[0]!,
      shortLabel,
      seconds,
      qualified: qualifiesStreakDay(seconds),
      isToday: key === todayKey,
      isFuture: key > todayKey,
    };
  });
}

export interface FirePhysicsInfo {
  tempC: number;
  label: string;
  colorHex: string;
  coreHex: string;
  glowHex: string;
  gradientCss: string;
  flameSpeedSec: number;
  tier: 'ember' | 'orange' | 'yellow' | 'white' | 'blue' | 'violet';
}

/**
 * Maps consecutive streak days to blackbody / flame physics color and temperature.
 * Higher streaks burn hotter: Ember Red -> Orange -> Solar Yellow -> White-Yellow -> Cyan-Blue -> Plasma Violet.
 */
export function getFirePhysics(streakDays: number): FirePhysicsInfo {
  const days = Math.max(0, Math.floor(streakDays));
  if (days >= 30) {
    return {
      tempC: 2400 + Math.min(800, (days - 30) * 25),
      label: 'Plasma Violet',
      colorHex: '#8b5cf6',
      coreHex: '#f5f3ff',
      glowHex: 'rgba(139, 92, 246, 0.72)',
      gradientCss: 'linear-gradient(180deg, #f5f3ff 0%, #c084fc 38%, #7c3aed 78%, #4c1d95 100%)',
      flameSpeedSec: 0.72,
      tier: 'violet',
    };
  }
  if (days >= 14) {
    return {
      tempC: 1850 + (days - 14) * 32,
      label: 'Cyan-Blue Flame',
      colorHex: '#06b6d4',
      coreHex: '#ecfeff',
      glowHex: 'rgba(6, 182, 212, 0.7)',
      gradientCss: 'linear-gradient(180deg, #ecfeff 0%, #38bdf8 40%, #0284c7 80%, #0369a1 100%)',
      flameSpeedSec: 0.85,
      tier: 'blue',
    };
  }
  if (days >= 7) {
    return {
      tempC: 1550 + (days - 7) * 40,
      label: 'White-Yellow Flame',
      colorHex: '#facc15',
      coreHex: '#ffffff',
      glowHex: 'rgba(250, 204, 21, 0.72)',
      gradientCss: 'linear-gradient(180deg, #ffffff 0%, #fef08a 42%, #f59e0b 82%, #ea580c 100%)',
      flameSpeedSec: 0.98,
      tier: 'white',
    };
  }
  if (days >= 4) {
    return {
      tempC: 1300 + (days - 4) * 65,
      label: 'Solar Yellow',
      colorHex: '#f59e0b',
      coreHex: '#fef9c3',
      glowHex: 'rgba(245, 158, 11, 0.68)',
      gradientCss: 'linear-gradient(180deg, #fef9c3 0%, #facc15 44%, #f97316 86%, #ea580c 100%)',
      flameSpeedSec: 1.15,
      tier: 'yellow',
    };
  }
  if (days >= 2) {
    return {
      tempC: 1100 + (days - 2) * 80,
      label: 'Bright Orange',
      colorHex: '#f97316',
      coreHex: '#ffedd5',
      glowHex: 'rgba(249, 115, 22, 0.66)',
      gradientCss: 'linear-gradient(180deg, #ffedd5 0%, #fb923c 44%, #ea580c 84%, #c2410c 100%)',
      flameSpeedSec: 1.32,
      tier: 'orange',
    };
  }
  return {
    tempC: days === 1 ? 940 : 780,
    label: days === 1 ? 'Ember Red-Orange' : 'Warm Ember',
    colorHex: '#ef4444',
    coreHex: '#fee2e2',
    glowHex: 'rgba(239, 68, 68, 0.58)',
    gradientCss: 'linear-gradient(180deg, #fed7aa 0%, #f97316 42%, #dc2626 84%, #991b1b 100%)',
    flameSpeedSec: 1.55,
    tier: 'ember',
  };
}

export interface FullCountdown {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isPast: boolean;
  formatted: string;
}

/** Formats the remaining time until `targetMs` accurate down to seconds (`Xd XXh XXm XXs`). */
export function formatCountdownFull(targetMs: number, nowMs: number = Date.now()): FullCountdown {
  const diff = targetMs - nowMs;
  if (!Number.isFinite(diff) || diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, isPast: true, formatted: '0d 00h 00m 00s' };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return {
    days,
    hours,
    minutes,
    seconds,
    isPast: false,
    formatted: `${days}d ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`,
  };
}

export function computeStudyBadges(store: StudyCompanionStore, streakDays: number): StudyBadge[] {
  const totalQualifiedDays = Object.values(store.dailySeconds).filter(qualifiesStreakDay).length;
  return [
    {
      id: 'first-step',
      label: 'First Step',
      description: 'Read a PDF for 10+ minutes',
      unlocked: totalQualifiedDays >= 1,
    },
    {
      id: 'prelim-grinder',
      label: 'Prelim Grinder',
      description: 'Mark 5 papers as Done',
      unlocked: store.papersDoneCount >= 5,
    },
    {
      id: 'formula-keeper',
      label: 'Formula Keeper',
      description: 'Save 10+ annotations or notes',
      unlocked: store.annotationsCount >= 10,
    },
    {
      id: 'night-owl',
      label: 'Night Owl',
      description: 'Study after 10 PM',
      unlocked: store.hasNightOwl,
    },
    {
      id: 'early-bird',
      label: 'Early Bird',
      description: 'Study before 8 AM',
      unlocked: store.hasEarlyBird,
    },
    {
      id: 'weekend-warrior',
      label: 'Weekend Warrior',
      description: 'Hit a 3+ day streak including a weekend',
      unlocked: store.hasWeekendStudy && streakDays >= 3,
    },
  ];
}

export function cyclePaperChecklistStatus(
  current: PaperChecklistStatus | null | undefined,
): PaperChecklistStatus | null {
  if (current === 'will_do') return 'in_progress';
  if (current === 'in_progress') return 'done';
  if (current === 'done') return null;
  return 'will_do';
}

export const PAPER_CHECKLIST_META: Record<PaperChecklistStatus, { label: string; shortLabel: string }> = {
  will_do: { label: 'Will Do', shortLabel: 'Will Do' },
  in_progress: { label: 'In Progress', shortLabel: 'Doing' },
  done: { label: 'Done', shortLabel: 'Done' },
};

/**
 * Returns true if the resource's modifiedTime or createdTime is within the
 * last 7 days. Automatically expires after a week.
 */
export function isRecentlyUpdated(
  isoDate: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!isoDate) return false;
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return false;
  const age = nowMs - parsed;
  return age >= -86_400_000 && age <= RECENTLY_UPDATED_MAX_AGE_MS;
}

export interface CrawlUpdateGroup<T> {
  /** IST calendar day key (YYYY-MM-DD). */
  dayKey: string;
  /** Newest timestamp ISO string inside this crawl update batch. */
  latestIso: string;
  /** Total number of matching files crawled/updated in this batch. */
  totalCount: number;
  /** Capped list of files displayed inside Fliky's New tab. */
  items: T[];
  /** Complete list of files in this crawl batch (newest first) for the history popup. */
  allItems: T[];
}

function toIstDayKey(isoDate: string): string {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return '';
  // Format strictly in IST (Asia/Kolkata = UTC+05:30).
  const ist = new Date(ms + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

/**
 * Groups catalogue hits by IST update day and returns the latest `maxUpdates`
 * (default 2) distinct Drive crawl update batches so students never miss quick updates.
 */
export function groupRecentCrawlUpdates<T>(
  entries: readonly T[],
  getIso: (item: T) => string | null | undefined,
  options?: { maxUpdates?: number; maxPerUpdate?: number },
): CrawlUpdateGroup<T>[] {
  const maxUpdates = options?.maxUpdates ?? 2;
  const maxPerUpdate = options?.maxPerUpdate ?? 10;

  const dated: Array<{ item: T; iso: string; ms: number; dayKey: string }> = [];
  for (const item of entries) {
    const iso = getIso(item);
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) continue;
    const dayKey = toIstDayKey(iso);
    if (!dayKey) continue;
    dated.push({ item, iso, ms, dayKey });
  }

  dated.sort((a, b) => b.ms - a.ms);

  const grouped = new Map<string, { latestIso: string; items: T[] }>();
  for (const row of dated) {
    let bucket = grouped.get(row.dayKey);
    if (!bucket) {
      if (grouped.size >= maxUpdates) continue;
      bucket = { latestIso: row.iso, items: [] };
      grouped.set(row.dayKey, bucket);
    }
    bucket.items.push(row.item);
  }

  return Array.from(grouped.entries()).map(([dayKey, bucket]) => ({
    dayKey,
    latestIso: bucket.latestIso,
    totalCount: bucket.items.length,
    items: bucket.items.slice(0, maxPerUpdate),
    allItems: bucket.items,
  }));
}

export function formatStudyDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function formatCountdownMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function safeEmit() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STUDY_COMPANION_EVENT));
  }
}

export function loadStudyCompanion(): StudyCompanionStore {
  if (typeof window === 'undefined') return EMPTY_STUDY_COMPANION;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY_STUDY_COMPANION;
    const parsed = JSON.parse(raw) as Partial<StudyCompanionStore>;
    return {
      dailySeconds: parsed.dailySeconds && typeof parsed.dailySeconds === 'object' ? parsed.dailySeconds : {},
      papersDoneCount: Number.isFinite(parsed.papersDoneCount) ? Number(parsed.papersDoneCount) : 0,
      annotationsCount: Number.isFinite(parsed.annotationsCount) ? Number(parsed.annotationsCount) : 0,
      hasNightOwl: Boolean(parsed.hasNightOwl),
      hasEarlyBird: Boolean(parsed.hasEarlyBird),
      hasWeekendStudy: Boolean(parsed.hasWeekendStudy),
      checklist: parsed.checklist && typeof parsed.checklist === 'object' ? parsed.checklist : {},
    };
  } catch {
    return EMPTY_STUDY_COMPANION;
  }
}

export function saveStudyCompanion(store: StudyCompanionStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    safeEmit();
  } catch {
    // Ignore storage quota errors
  }
}

export function recordPdfStudySeconds(secondsToAdd: number, now: Date = new Date()): StudyCompanionStore {
  const store = loadStudyCompanion();
  const delta = Math.max(0, Math.floor(secondsToAdd));
  if (delta <= 0) return store;
  const key = formatLocalDayKey(now);
  const hour = now.getHours();
  const day = now.getDay();
  const next: StudyCompanionStore = {
    ...store,
    dailySeconds: {
      ...store.dailySeconds,
      [key]: (store.dailySeconds[key] ?? 0) + delta,
    },
    hasNightOwl: store.hasNightOwl || hour >= 22 || hour < 5,
    hasEarlyBird: store.hasEarlyBird || (hour >= 5 && hour < 8),
    hasWeekendStudy: store.hasWeekendStudy || day === 0 || day === 6,
  };
  saveStudyCompanion(next);
  return next;
}

export function recordAnnotationsSaved(totalStrokesAdded = 1): void {
  if (totalStrokesAdded <= 0) return;
  const store = loadStudyCompanion();
  saveStudyCompanion({
    ...store,
    annotationsCount: store.annotationsCount + Math.max(1, Math.floor(totalStrokesAdded)),
  });
}

export function togglePaperChecklist(resourceKey: string): PaperChecklistStatus | null {
  const store = loadStudyCompanion();
  const prev = store.checklist[resourceKey] ?? null;
  const nextStatus = cyclePaperChecklistStatus(prev);
  const doneDelta = (nextStatus === 'done' ? 1 : 0) - (prev === 'done' ? 1 : 0);
  const nextChecklist = { ...store.checklist };
  if (nextStatus === null) {
    delete nextChecklist[resourceKey];
  } else {
    nextChecklist[resourceKey] = nextStatus;
  }
  const next: StudyCompanionStore = {
    ...store,
    papersDoneCount: Math.max(0, store.papersDoneCount + doneDelta),
    checklist: nextChecklist,
  };
  saveStudyCompanion(next);
  return nextStatus;
}

export function subscribeStudyCompanion(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(STUDY_COMPANION_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(STUDY_COMPANION_EVENT, listener);
    window.removeEventListener('storage', listener);
  };
}

// --- Dynamic Island Position Persistence (edge-snapped) ---
export interface IslandEdgePosition {
  side: 'left' | 'right';
  /** Percentage from top (12..88) */
  topPct: number;
}

export function loadIslandPosition(): IslandEdgePosition {
  if (typeof window === 'undefined') return { side: 'right', topPct: 86 };
  try {
    const raw = window.localStorage.getItem(ISLAND_POS_KEY);
    if (!raw) return { side: 'right', topPct: 86 };
    const parsed = JSON.parse(raw) as Partial<IslandEdgePosition>;
    const side = parsed.side === 'left' ? 'left' : 'right';
    const topPct = Number.isFinite(parsed.topPct)
      ? Math.max(12, Math.min(88, Number(parsed.topPct)))
      : 86;
    return { side, topPct };
  } catch {
    return { side: 'right', topPct: 86 };
  }
}

export function saveIslandPosition(pos: IslandEdgePosition): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ISLAND_POS_KEY, JSON.stringify(pos));
  } catch {
    // ignore
  }
}

// --- Personalized Timetable Subjects ---
export function loadSelectedTimetableSubjects(examSlug: string): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TIMETABLE_SUBJECTS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string[]>;
    const list = map[examSlug];
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

export function saveSelectedTimetableSubjects(examSlug: string, subjects: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(TIMETABLE_SUBJECTS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    map[examSlug] = [...new Set(subjects)];
    window.localStorage.setItem(TIMETABLE_SUBJECTS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export interface IcsExamEvent {
  uid: string;
  summary: string;
  description: string;
  isoDate: string; // YYYY-MM-DD
  startHour: number;
  startMinute: number;
  durationMinutes: number;
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function toIcsDateTime(isoDate: string, hour: number, minute: number): string {
  const [y, m, d] = isoDate.split('-');
  return `${y}${m}${d}T${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}00`;
}

export function buildTimetableIcs(calendarName: string, events: readonly IcsExamEvent[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Lambda Prep//Exam Timetable//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    'X-WR-TIMEZONE:Asia/Kolkata',
  ];

  for (const ev of events) {
    const startTotal = ev.startHour * 60 + ev.startMinute;
    const endTotal = startTotal + Math.max(30, ev.durationMinutes);
    const endH = Math.floor(endTotal / 60) % 24;
    const endM = endTotal % 60;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeIcsText(ev.uid)}@lambdaprep`,
      `DTSTART;TZID=Asia/Kolkata:${toIcsDateTime(ev.isoDate, ev.startHour, ev.startMinute)}`,
      `DTEND;TZID=Asia/Kolkata:${toIcsDateTime(ev.isoDate, endH, endM)}`,
      `SUMMARY:${escapeIcsText(ev.summary)}`,
      `DESCRIPTION:${escapeIcsText(ev.description)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:Reminder: ${escapeIcsText(ev.summary)} today!`,
      'TRIGGER:-PT2H',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export interface GapPlanItem {
  id: string;
  isoDate: string;
  dateLabel: string;
  dayLabel: string;
  subjectLabel: string;
  catalogueSubject: string | null;
  gapDaysFromPrev: number | null;
  isTight: boolean;
}

export function computeExamGapPlan(
  items: ReadonlyArray<{
    id: string;
    isoDate: string;
    dateLabel: string;
    dayLabel: string;
    subjectLabel: string;
    catalogueSubject: string | null;
  }>,
): GapPlanItem[] {
  const sorted = [...items].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
  return sorted.map((item, idx) => {
    if (idx === 0) {
      return { ...item, gapDaysFromPrev: null, isTight: false };
    }
    const prevMs = Date.parse(`${sorted[idx - 1]!.isoDate}T00:00:00Z`);
    const curMs = Date.parse(`${item.isoDate}T00:00:00Z`);
    const diffDays = Math.max(0, Math.round((curMs - prevMs) / 86_400_000));
    return {
      ...item,
      gapDaysFromPrev: diffDays,
      isTight: diffDays <= 2,
    };
  });
}

// --- Local Contribution Receipts ---
export interface LocalContributionReceipt {
  id: string;
  fileName: string;
  classLabel: string;
  subject: string;
  method: 'upload' | 'link';
  submittedAt: string;
  status: 'received' | 'in_review' | 'published';
  md5?: string | null;
}

export function loadLocalContributionReceipts(): LocalContributionReceipt[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CONTRIBUTION_RECEIPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalContributionReceipt[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalContributionReceipt(receipt: LocalContributionReceipt): LocalContributionReceipt[] {
  const existing = loadLocalContributionReceipts();
  const next = [receipt, ...existing].slice(0, 30);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CONTRIBUTION_RECEIPTS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

// --- Admin Local Triage Notes ---
export function loadAdminTriageNotes(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ADMIN_TRIAGE_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveAdminTriageNote(key: string, note: string): Record<string, string> {
  const all = loadAdminTriageNotes();
  const next = { ...all };
  const trimmed = note.trim();
  if (trimmed) next[key] = trimmed;
  else delete next[key];
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ADMIN_TRIAGE_NOTES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

// --- Manifest Diff Backtracing ---
export interface ManifestEntryLike {
  path: string;
  md5: string | null;
  size?: number | null;
}

export interface ManifestDiffResult {
  added: ManifestEntryLike[];
  removed: ManifestEntryLike[];
  changed: Array<{ path: string; prevMd5: string | null; nextMd5: string | null }>;
  unchangedCount: number;
}

export function diffManifestEntries(
  prevEntries: readonly ManifestEntryLike[],
  nextEntries: readonly ManifestEntryLike[],
): ManifestDiffResult {
  const prevMap = new Map(prevEntries.map((e) => [e.path, e]));
  const nextMap = new Map(nextEntries.map((e) => [e.path, e]));
  const added: ManifestEntryLike[] = [];
  const removed: ManifestEntryLike[] = [];
  const changed: Array<{ path: string; prevMd5: string | null; nextMd5: string | null }> = [];
  let unchangedCount = 0;

  for (const [path, next] of nextMap) {
    const prev = prevMap.get(path);
    if (!prev) {
      added.push(next);
    } else if ((prev.md5 ?? '').toLowerCase() !== (next.md5 ?? '').toLowerCase()) {
      changed.push({ path, prevMd5: prev.md5 ?? null, nextMd5: next.md5 ?? null });
    } else {
      unchangedCount += 1;
    }
  }
  for (const [path, prev] of prevMap) {
    if (!nextMap.has(path)) removed.push(prev);
  }
  return { added, removed, changed, unchangedCount };
}

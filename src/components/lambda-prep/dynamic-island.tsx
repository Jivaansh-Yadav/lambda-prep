import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useRouterState } from '@tanstack/react-router';
import {
  Bell,
  CalendarDays,
  FileText,
  Flame,
  MessageSquareText,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AiChatPanel, type AiChatIncomingAction } from '@/components/lambda-prep/ai-chat-panel';
import { CrawlUpdatesModal } from '@/components/lambda-prep/crawl-updates-modal';
import { DigitStepper } from '@/components/lambda-prep/digit-stepper';
import { askFlickyTalkie, getFlickyTalkieStatus } from '@/lib/ai-chat-server';
import { FLICKY_STREAM_ENDPOINT, streamAiChatRequest } from '@/lib/ai-stream-client';
import { FLIKY_PROMPT_STARTERS } from '@/lib/fliky-starters';
import {
  readCachedFlikyStatus,
  readCachedStudentNotifications,
  writeCachedFlikyStatus,
  writeCachedStudentNotifications,
} from '@/lib/fliky-status-cache';
import { logDevEvent, logSilentError } from '@/lib/dev-console';
import {
  FLIKY_OPEN_CHAT_EVENT,
  buildAiPageContext,
  getActiveStudyPdf,
  type FlikyOpenChatDetail,
} from '@/lib/active-pdf-context';
import {
  getOrCreateFlickyUserId,
  hasStudentInboxActivity,
} from '@/lib/flicky-prompt-log';
import {
  getStudentNotifications,
  type StudentInboxNotification,
} from '@/lib/student-notifications-server';
import { LambdaMascot, type LambdaMascotMood } from '@/components/lambda-prep/lambda-mascot';
import { Toggle } from '@/components/ui/toggle';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  DoodleGraphic,
  FLIKY_LASER_EVENT,
  type FlikyLaserEventDetail,
} from '@/components/lambda-prep/footer-doodles';
import {
  FLIKY_ISLAND_CONTROL_EVENT,
  type FlikyIslandControlDetail,
} from '@/lib/ai-action-executor';
import {
  isDoodleQuietEnvironment,
  isSmallScreenDoodleViewport,
  loadDoodlesEnabled,
  saveDoodlesEnabled,
  subscribeDoodleQuietEnvironment,
  subscribeDoodlesEnabled,
} from '@/lib/doodle-prefs';
import { classes } from '@/lib/lambda-prep';
import { loadAllLibraryFiles, type ResourceSearchHit } from '@/lib/resources-data';
import {
  TIMETABLES,
  parseExamStartEpochMs,
  type ExamTimetable,
  type TimetableEntry,
} from '@/lib/timetables';
import {
  STUDY_STREAK_MIN_SECONDS,
  computeCurrentStreak,
  formatCountdownFull,
  formatCountdownMmSs,
  formatLocalDayKey,
  formatStudyDurationShort,
  groupRecentCrawlUpdates,
  loadIslandPosition,
  type CrawlUpdateGroup,
  loadSelectedTimetableSubjects,
  loadStudyCompanion,
  saveIslandPosition,
  subscribeStudyCompanion,
  type IslandEdgePosition,
} from '@/lib/study-companion';
import { clampOffsetToViewport } from '@/lib/resource-display';
import { formatDayLabel, formatMomentLabel } from '@/lib/time-labels';

/** Renders each character so digits perform a crisp 3D flip animation whenever they change. */
function FlipDigits({
  value,
  className = '',
  digitClassName = '',
}: {
  value: string;
  className?: string;
  digitClassName?: string;
}) {
  return (
    <span className={`lp-flip-group ${className}`} aria-label={value}>
      {value.split('').map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        return isDigit ? (
          <span
            key={`${idx}-${ch}`}
            className={`lp-flip-digit ${digitClassName}`}
            aria-hidden="true"
          >
            {ch}
          </span>
        ) : (
          <span key={`${idx}-${ch}`} className="lp-flip-sep" aria-hidden="true">
            {ch}
          </span>
        );
      })}
    </span>
  );
}

type PomodoroPreset = { id: string; label: string; studyMin: number; breakMin: number };

const PRESETS: readonly PomodoroPreset[] = [
  { id: '25-5', label: '25 / 5', studyMin: 25, breakMin: 5 },
  { id: '50-10', label: '50 / 10', studyMin: 50, breakMin: 10 },
  { id: '15-3', label: '15 / 3', studyMin: 15, breakMin: 3 },
];

const CUSTOM_POMODORO_KEY = 'lp:custom-pomodoro:v1';

function loadCustomPomodoro(): { studyMin: number; breakMin: number } {
  try {
    const raw = window.localStorage.getItem(CUSTOM_POMODORO_KEY);
    if (!raw) return { studyMin: 40, breakMin: 8 };
    const parsed = JSON.parse(raw) as { studyMin?: unknown; breakMin?: unknown };
    const studyMin = Math.max(1, Math.min(180, Math.round(Number(parsed.studyMin) || 40)));
    const breakMin = Math.max(1, Math.min(60, Math.round(Number(parsed.breakMin) || 8)));
    return { studyMin, breakMin };
  } catch {
    return { studyMin: 40, breakMin: 8 };
  }
}

function saveCustomPomodoro(studyMin: number, breakMin: number) {
  try {
    window.localStorage.setItem(CUSTOM_POMODORO_KEY, JSON.stringify({ studyMin, breakMin }));
  } catch {
    // ignore storage errors
  }
}

type IslandMode = 'chat' | 'countdown' | 'pomodoro' | 'updates';

const NOTIF_READ_AT_KEY = 'lp:mem-notif-read-at:v1';

interface NextPaperCandidate {
  timetable: ExamTimetable;
  entry: TimetableEntry;
  subjectLabel: string;
  startTime: string;
  targetMs: number;
  fromSelected: boolean;
}

/** Gentle 3-note Web Audio chime when a Pomodoro focus or break timer completes. */
function playTimerChime(kind: 'study' | 'break') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = kind === 'study' ? [523.25, 659.25, 783.99] : [659.25, 587.33, 523.25];
    const startAt = ctx.currentTime + 0.02;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startAt + idx * 0.16);
      gain.gain.setValueAtTime(0.0001, startAt + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.3, startAt + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + idx * 0.16 + 0.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt + idx * 0.16);
      osc.stop(startAt + idx * 0.16 + 0.62);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1500);
  } catch {
    // Audio playback blocked or unavailable.
  }
}

interface DynamicIslandErrorBoundaryProps {
  children: ReactNode;
  onReset: () => void;
}

interface DynamicIslandErrorBoundaryState {
  hasError: boolean;
}

class DynamicIslandErrorBoundary extends Component<
  DynamicIslandErrorBoundaryProps,
  DynamicIslandErrorBoundaryState
> {
  constructor(props: DynamicIslandErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): DynamicIslandErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    try {
      logSilentError('window', 'DynamicIsland popover error caught', { error, info });
    } catch {
      console.warn('DynamicIsland popover error:', error);
    }
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="lp-island-popover is-error-state p-4 text-center rounded-xl bg-card border border-destructive/30 shadow-lg text-sm max-w-xs">
          <p className="font-semibold text-foreground">Fliky hit a small hiccup</p>
          <p className="text-xs text-muted-foreground mt-1">
            Tap below to reset Fliky.
          </p>
          <button
            type="button"
            className="mt-3 inline-flex items-center justify-center rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onReset();
            }}
          >
            Close Fliky
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function DynamicIsland() {
  const [pos, setPos] = useState<IslandEdgePosition>({ side: 'right', topPct: 86 });
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<IslandMode>('chat');
  const [autoImportSignal, setAutoImportSignal] = useState(0);
  const [incomingChatAction, setIncomingChatAction] = useState<AiChatIncomingAction | null>(null);
  const [talkieConfigured, setTalkieConfigured] = useState<boolean | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number } | null>(null);
  const [preset, setPreset] = useState<PomodoroPreset>(PRESETS[0]!);
  const [customEditorOpen, setCustomEditorOpen] = useState(false);
  const [customStudyInput, setCustomStudyInput] = useState('40');
  const [customBreakInput, setCustomBreakInput] = useState('8');
  const [phase, setPhase] = useState<'study' | 'break'>('study');
  const [secondsLeft, setSecondsLeft] = useState(PRESETS[0]!.studyMin * 60);
  const [running, setRunning] = useState(false);
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [autoPauseReason, setAutoPauseReason] = useState<string | null>(null);
  const [pauseRippleOrigin, setPauseRippleOrigin] = useState<{ x: number; y: number } | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [alarmActive, setAlarmActive] = useState(false);
  const [finishedBanner, setFinishedBanner] = useState<string | null>(null);
  const [store, setStore] = useState(() => loadStudyCompanion());
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isAdmin = pathname.startsWith('/admin');
  const [doodlesEnabled, setDoodlesEnabled] = useState(true);
  const [quietEnv, setQuietEnv] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  // Recent crawl notifications (last 2 updates in drawer, up to 6 in history popup) + personal inbox updates
  const [recentFiles, setRecentFiles] = useState<ResourceSearchHit[]>([]);
  const [crawlGroups, setCrawlGroups] = useState<CrawlUpdateGroup<ResourceSearchHit>[]>([]);
  const [allCrawlGroups, setAllCrawlGroups] = useState<CrawlUpdateGroup<ResourceSearchHit>[]>([]);
  const [crawlModalOpen, setCrawlModalOpen] = useState(false);
  const [crawlModalDayKey, setCrawlModalDayKey] = useState<string | null>(null);
  const [lastResourceUpdateIso, setLastResourceUpdateIso] = useState<string | null>(null);
  const [inboxNotifs, setInboxNotifs] = useState<StudentInboxNotification[]>([]);
  const [notifReadAt, setNotifReadAt] = useState<number>(0);

  const dragStartRef = useRef<{ pointerX: number; pointerY: number; moved: boolean } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const timerSectionRef = useRef<HTMLDivElement | null>(null);
  const pauseBtnRef = useRef<HTMLButtonElement | null>(null);
  const runningRef = useRef(false);
  const presetRef = useRef(preset);
  presetRef.current = preset;
  const markNotificationsReadRef = useRef<() => void>(() => {});
  const autoPausedCauseRef = useRef<'tab' | 'scroll' | null>(null);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  useEffect(() => {
    setPos(loadIslandPosition());
    setNowMs(Date.now());
    setStore(loadStudyCompanion());
    const savedCustom = loadCustomPomodoro();
    setCustomStudyInput(String(savedCustom.studyMin));
    setCustomBreakInput(String(savedCustom.breakMin));
    setDoodlesEnabled(loadDoodlesEnabled());
    try {
      const saved = Number(window.localStorage.getItem(NOTIF_READ_AT_KEY) ?? '0');
      if (Number.isFinite(saved)) setNotifReadAt(saved);
    } catch {
      // ignore storage errors
    }
    const unsubStudy = subscribeStudyCompanion(() => setStore(loadStudyCompanion()));
    const unsubDoodles = subscribeDoodlesEnabled((enabled) => setDoodlesEnabled(enabled));
    return () => {
      unsubStudy();
      unsubDoodles();
    };
  }, []);

  // Tick every second for live exact-to-seconds countdown.
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Hydrate cached Fliky-Talkie readiness immediately, and refresh silently when popover opens.
  useEffect(() => {
    const cached = readCachedFlikyStatus();
    if (cached !== null) {
      setTalkieConfigured(cached);
    }
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const cached = readCachedFlikyStatus();
    if (cached !== null && talkieConfigured === null) {
      setTalkieConfigured(cached);
    }
    if (cached !== null) return;
    let cancelled = false;
    void getFlickyTalkieStatus()
      .then((res) => {
        if (!cancelled) {
          writeCachedFlikyStatus(res.configured);
          setTalkieConfigured(res.configured);
        }
      })
      .catch(() => {
        if (!cancelled && talkieConfigured === null) setTalkieConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, talkieConfigured]);

  // Lazily load newly crawled / updated files for Fliky's notifications drawer.
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void loadAllLibraryFiles(classes.map((c) => c.slug))
        .then((hits) => {
          if (cancelled) return;
          const fresh = hits
            .filter((h) => Boolean(h.item.modifiedTime || h.item.createdTime))
            .sort((a, b) => {
              const ta = Date.parse(a.item.modifiedTime || a.item.createdTime || '') || 0;
              const tb = Date.parse(b.item.modifiedTime || b.item.createdTime || '') || 0;
              return tb - ta;
            });
          const newestIso =
            fresh[0]?.item.modifiedTime || fresh[0]?.item.createdTime || null;
          setLastResourceUpdateIso(newestIso);
          const allGroups = groupRecentCrawlUpdates(
            fresh,
            (h) => h.item.modifiedTime || h.item.createdTime,
            { maxUpdates: 6, maxPerUpdate: 10 },
          );
          const drawerGroups = allGroups.slice(0, 2);
          setAllCrawlGroups(allGroups);
          setCrawlGroups(drawerGroups);
          const flattened = drawerGroups.flatMap((g) => g.items);
          setRecentFiles(flattened.length > 0 ? flattened : fresh.slice(0, 14));
        })
        .catch(() => {
          // Non-fatal; keep notifications empty when offline
        });
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  // Fetch personal contribution, contact-reply, and report status updates only for users with prior submissions.
  // Cached in localStorage so opening/switching tabs doesn't re-hit the Worker.
  useEffect(() => {
    if (!hasStudentInboxActivity()) return;
    const userId = getOrCreateFlickyUserId();
    if (!userId) return;
    const cached = readCachedStudentNotifications<StudentInboxNotification>(userId);
    if (cached !== null) {
      setInboxNotifs(cached);
      logDevEvent('cache', 'Fliky notifications cache HIT', {
        detail: `${cached.length} items`,
        verboseOnly: true,
      });
      return;
    }
    let cancelled = false;
    logDevEvent('cache', 'Fliky notifications cache MISS — fetching', {
      verboseOnly: true,
    });
    void getStudentNotifications({ data: { userId } })
      .then((res) => {
        if (cancelled) return;
        writeCachedStudentNotifications(userId, res.notifications);
        setInboxNotifs(res.notifications);
      })
      .catch(() => {
        // Non-fatal offline fallback
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, mode]);

  // React playfully when footer doodles get into a fight/chaos OR sneak onto the header border!
  const [scoldState, setScoldState] = useState<{ active: boolean; dramatic: boolean }>({
    active: false,
    dramatic: false,
  });
  const [laserShot, setLaserShot] = useState<{
    id: number;
    x1: number;
    y1: number;
    tx: number;
    ty: number;
    dx: number;
    dy: number;
    angleDeg: number;
    label: string;
  } | null>(null);

  useEffect(() => {
    const syncQuiet = () => {
      const nextQuiet = isDoodleQuietEnvironment() || isAdmin;
      setQuietEnv(nextQuiet);
      if (nextQuiet) {
        setScoldState({ active: false, dramatic: false });
        setLaserShot(null);
      }
    };
    syncQuiet();
    return subscribeDoodleQuietEnvironment(syncQuiet);
  }, [isAdmin, doodlesEnabled]);

  useEffect(() => {
    let scoldTimer = 0;
    let laserTimer = 0;

    const isBlocked = () => !loadDoodlesEnabled() || isDoodleQuietEnvironment() || isAdmin;

    const onLaser = (ev: Event) => {
      if (isBlocked() || isSmallScreenDoodleViewport()) return;
      const detail = (ev as CustomEvent<FlikyLaserEventDetail>).detail;
      if (!detail) return;
      const mascotEl = document.querySelector<HTMLElement>('.lp-island-fab-main .lp-mascot');
      const rect = mascotEl?.getBoundingClientRect();
      const x1 = rect ? rect.left + rect.width * 0.5 : window.innerWidth - 48;
      const y1 = rect ? rect.top + rect.height * 0.34 : window.innerHeight - 90;
      const dx = detail.targetX - x1;
      const dy = detail.targetY - y1;
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

      setScoldState({ active: true, dramatic: true });
      setLaserShot({
        id: Date.now() + Math.floor(Math.random() * 1000),
        x1,
        y1,
        tx: detail.targetX,
        ty: detail.targetY,
        dx,
        dy,
        angleDeg,
        label: detail.label ?? 'ZAP!',
      });

      window.clearTimeout(laserTimer);
      laserTimer = window.setTimeout(() => setLaserShot(null), detail.durationMs ?? 340);

      window.clearTimeout(scoldTimer);
      scoldTimer = window.setTimeout(
        () => setScoldState({ active: false, dramatic: false }),
        1500,
      );
    };

    // Fliky only grrs when doodles misbehave on the header border (never for footer banner doodles).
    window.addEventListener(FLIKY_LASER_EVENT, onLaser);
    return () => {
      window.removeEventListener(FLIKY_LASER_EVENT, onLaser);
      window.clearTimeout(scoldTimer);
      window.clearTimeout(laserTimer);
    };
  }, [isAdmin]);

  // Allow PDF viewer buttons ("Ask Fliky", text explain, region snip) & action tools to expand chat.
  useEffect(() => {
    const onOpenChat = (ev: Event) => {
      const detail = (ev as CustomEvent<FlikyOpenChatDetail>).detail;
      setMode('chat');
      setExpanded(true);
      if (detail?.importActivePdf) {
        setAutoImportSignal((n) => n + 1);
      }
      if (detail?.prefillPrompt || detail?.attachFiles?.length || detail?.openPdfPicker) {
        setIncomingChatAction({
          nonce: Date.now() + Math.random(),
          prefillPrompt: detail.prefillPrompt,
          attachFiles: detail.attachFiles,
          openPdfPicker: detail.openPdfPicker,
        });
      }
    };
    window.addEventListener(FLIKY_OPEN_CHAT_EVENT, onOpenChat);
    return () => window.removeEventListener(FLIKY_OPEN_CHAT_EVENT, onOpenChat);
  }, []);

  // Allow Fliky AI actions to switch tabs or control the Pomodoro Focus timer directly.
  useEffect(() => {
    const onIslandControl = (ev: Event) => {
      const detail = (ev as CustomEvent<FlikyIslandControlDetail>).detail;
      if (!detail) return;
      if (detail.tab) {
        setMode(detail.tab);
        setExpanded(true);
        if (detail.tab === 'updates') markNotificationsReadRef.current();
      }
      if (detail.presetId) {
        const chosenPreset = PRESETS.find((p) => p.id === detail.presetId);
        if (chosenPreset) {
          setPreset(chosenPreset);
          setPhase('study');
          setSecondsLeft(chosenPreset.studyMin * 60);
        }
      }
      if (detail.timerCommand) {
        setMode('pomodoro');
        setExpanded(true);
        setFinishedBanner(null);
        setAlarmActive(false);
        autoPausedCauseRef.current = null;
        setAutoPauseReason(null);
        setPauseRippleOrigin(null);
        if (detail.timerCommand === 'start') {
          setManuallyPaused(false);
          setRunning(true);
        } else if (detail.timerCommand === 'pause') {
          setRunning(false);
          setManuallyPaused(true);
        } else if (detail.timerCommand === 'reset') {
          setRunning(false);
          setManuallyPaused(false);
          setPhase('study');
          const targetPreset =
            (detail.presetId && PRESETS.find((p) => p.id === detail.presetId)) || presetRef.current;
          setSecondsLeft(targetPreset.studyMin * 60);
        } else if (detail.timerCommand === 'toggle') {
          if (runningRef.current) {
            setRunning(false);
            setManuallyPaused(true);
          } else {
            setManuallyPaused(false);
            setRunning(true);
          }
        }
      }
    };
    window.addEventListener(FLIKY_ISLAND_CONTROL_EVENT, onIslandControl);
    return () => window.removeEventListener(FLIKY_ISLAND_CONTROL_EVENT, onIslandControl);
  }, []);

  const scoldActive = scoldState.active && doodlesEnabled && !quietEnv && !isAdmin;

  // Compute unread notifications count (new resources + personal inbox updates newer than notifReadAt).
  const unreadCount = useMemo(() => {
    const newResourceCount = recentFiles.filter((hit) => {
      const ts = Date.parse(hit.item.modifiedTime || hit.item.createdTime || '') || 0;
      return ts > notifReadAt;
    }).length;
    const newInboxCount = inboxNotifs.filter((item) => {
      const ts = Date.parse(item.updatedAt || '') || 0;
      return ts > notifReadAt;
    }).length;
    return newResourceCount + newInboxCount;
  }, [recentFiles, inboxNotifs, notifReadAt]);

  function markNotificationsRead() {
    let newestTs = recentFiles.reduce((max, hit) => {
      const ts = Date.parse(hit.item.modifiedTime || hit.item.createdTime || '') || 0;
      return Math.max(max, ts);
    }, Date.now());
    for (const item of inboxNotifs) {
      const ts = Date.parse(item.updatedAt || '') || 0;
      if (ts > newestTs) newestTs = ts;
    }
    setNotifReadAt(newestTs);
    try {
      window.localStorage.setItem(NOTIF_READ_AT_KEY, String(newestTs));
    } catch {
      // ignore storage errors
    }
  }
  markNotificationsReadRef.current = markNotificationsRead;

  // Smart auto-pause & auto-resume:
  // - Leaving the tab pauses immediately and automagically resumes when you return.
  // - When a PDF viewer is mounted and scrolls out of view, pauses and automagically resumes when scrolled back.
  // - Never overrides an explicit manual pause.
  useEffect(() => {
    let io: IntersectionObserver | null = null;
    let observedEl: Element | null = null;
    let viewerInView = true;

    const evaluateState = () => {
      const pdfEl = document.querySelector('.pdf-reader');
      const hidden = document.hidden;
      const pdfOutOfView = Boolean(pdfEl) && !viewerInView;

      if (hidden && runningRef.current) {
        autoPausedCauseRef.current = 'tab';
        setRunning(false);
        setAutoPauseReason('Automagically paused while away — resumes on return');
        return;
      }

      if (pdfOutOfView && runningRef.current) {
        autoPausedCauseRef.current = 'scroll';
        setRunning(false);
        setAutoPauseReason('Automagically paused while PDF scrolled away');
        return;
      }

      const cause = autoPausedCauseRef.current;
      if (cause && !hidden && !pdfOutOfView && !manuallyPaused) {
        autoPausedCauseRef.current = null;
        setAutoPauseReason(null);
        setRunning(true);
      }
    };

    const attachObserver = () => {
      const pdfEl = document.querySelector('.pdf-reader');
      if (pdfEl === observedEl) return;
      io?.disconnect();
      observedEl = pdfEl;
      if (!pdfEl) {
        viewerInView = true;
        // If user navigated away from the PDF while auto-paused by scroll, resume cleanly if tab is visible.
        if (autoPausedCauseRef.current === 'scroll') {
          evaluateState();
        }
        return;
      }
      // Measure initial visibility immediately before observer callback fires.
      const rect = pdfEl.getBoundingClientRect();
      viewerInView = rect.bottom > 0 && rect.top < window.innerHeight;
      io = new IntersectionObserver(
        (entries) => {
          viewerInView = entries.some((entry) => entry.isIntersecting);
          evaluateState();
        },
        { threshold: 0.08 },
      );
      io.observe(pdfEl);
      evaluateState();
    };

    attachObserver();
    const mo = new MutationObserver(attachObserver);
    mo.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', evaluateState);

    return () => {
      io?.disconnect();
      mo.disconnect();
      document.removeEventListener('visibilitychange', evaluateState);
    };
  }, [manuallyPaused]);

  // Pomodoro tick loop + alarm shake on finish.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev > 1) return prev - 1;
        const completedPhase = phase;
        const nextPhase = completedPhase === 'study' ? 'break' : 'study';
        setPhase(nextPhase);
        setRunning(false);
        setManuallyPaused(false);
        autoPausedCauseRef.current = null;
        setAutoPauseReason(null);
        setAlarmActive(true);
        setFinishedBanner(
          completedPhase === 'study'
            ? 'Focus session complete! Take a breather.'
            : 'Break finished! Ready to focus?',
        );
        if (soundEnabled) playTimerChime(completedPhase);
        window.setTimeout(() => setAlarmActive(false), 4500);
        return (nextPhase === 'study' ? preset.studyMin : preset.breakMin) * 60;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, phase, preset, soundEnabled]);

  // Close inline popup on outside pointerdown or Escape.
  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  // Keep the expanded popover cleanly inside viewport bounds on any screen size or edge position.
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!expanded || !el) return;
    el.style.transform = '';
    const rect = el.getBoundingClientRect();
    const { dx, dy } = clampOffsetToViewport(
      rect,
      { width: window.innerWidth, height: window.innerHeight },
      12,
    );
    if (dx !== 0 || dy !== 0) {
      el.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }, [expanded, mode, pos.side, pos.topPct]);

  // Pick the next upcoming paper per board (ICSE and ISC) from saved selected subjects (falling back to all subjects).
  const nextPapersByBoard = useMemo<NextPaperCandidate[]>(() => {
    if (!nowMs) return [];
    const results: NextPaperCandidate[] = [];

    for (const tb of TIMETABLES) {
      const saved = loadSelectedTimetableSubjects(tb.slug);
      const savedSet = saved && saved.length > 0 ? new Set(saved) : null;
      const allCandidates: NextPaperCandidate[] = [];
      const selectedCandidates: NextPaperCandidate[] = [];

      for (const entry of tb.entries) {
        for (const slot of entry.slots) {
          const targetMs = parseExamStartEpochMs(entry.isoDate, slot.startTime);
          if (targetMs <= nowMs) continue;
          const allLabel = slot.subjects[0]?.label ?? 'Board Exam';
          allCandidates.push({
            timetable: tb,
            entry,
            subjectLabel: allLabel,
            startTime: slot.startTime,
            targetMs,
            fromSelected: false,
          });
          if (savedSet) {
            const matched = slot.subjects.filter((s) => savedSet.has(s.label));
            if (matched.length > 0) {
              selectedCandidates.push({
                timetable: tb,
                entry,
                subjectLabel: matched.map((m) => m.label).join(', '),
                startTime: slot.startTime,
                targetMs,
                fromSelected: true,
              });
            }
          }
        }
      }

      const pool = selectedCandidates.length > 0 ? selectedCandidates : allCandidates;
      if (pool.length > 0) {
        pool.sort((a, b) => a.targetMs - b.targetMs);
        results.push(pool[0]!);
      }
    }

    return results;
  }, [nowMs]);

  const nextPaper = useMemo<NextPaperCandidate | null>(() => {
    if (nextPapersByBoard.length === 0) return null;
    const sorted = [...nextPapersByBoard].sort((a, b) => a.targetMs - b.targetMs);
    return sorted[0]!;
  }, [nextPapersByBoard]);

  const countdown = nextPaper ? formatCountdownFull(nextPaper.targetMs, nowMs) : null;
  const nowDate = nowMs ? new Date(nowMs) : new Date();
  const todaySeconds = store.dailySeconds[formatLocalDayKey(nowDate)] ?? 0;
  const streakDays = computeCurrentStreak(store.dailySeconds, nowDate);
  const todayPct = Math.min(100, Math.round((todaySeconds / STUDY_STREAK_MIN_SECONDS) * 100));
  const fullPhaseSeconds = (phase === 'study' ? preset.studyMin : preset.breakMin) * 60;
  const isMidSession = secondsLeft < fullPhaseSeconds && secondsLeft > 0;
  const isPausedState = manuallyPaused || Boolean(autoPauseReason);

  const mascotMood: LambdaMascotMood = alarmActive
    ? 'alarm'
    : scoldActive
      ? 'angry'
      : isPausedState
        ? 'paused'
        : running
          ? 'focus'
          : todaySeconds >= STUDY_STREAK_MIN_SECONDS
            ? 'happy'
            : 'idle';

  function handlePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragStartRef.current = { pointerX: e.clientX, pointerY: e.clientY, moved: false };
    setDragging(true);
    try {
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    } catch {
      // Non-fatal if pointer capture fails or pointer ID is detached
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.pointerX;
    const dy = e.clientY - start.pointerY;
    if (Math.hypot(dx, dy) > 6) start.moved = true;
    if (start.moved) setDragCoords({ x: e.clientX, y: e.clientY });
  }

  function handlePointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    try {
      if (
        typeof e.currentTarget.releasePointerCapture === 'function' &&
        e.currentTarget.hasPointerCapture?.(e.pointerId)
      ) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Non-fatal
    }
    const start = dragStartRef.current;
    dragStartRef.current = null;
    setDragging(false);
    setDragCoords(null);
    if (!start) return;
    if (!start.moved) {
      setExpanded((prev) => {
        const next = !prev;
        if (next && mode === 'updates') markNotificationsRead();
        return next;
      });
      return;
    }
    const w = window.innerWidth || 1000;
    const h = window.innerHeight || 800;
    const side: 'left' | 'right' = e.clientX < w / 2 ? 'left' : 'right';
    const topPct = Math.max(12, Math.min(88, Math.round((e.clientY / h) * 100)));
    const nextPos: IslandEdgePosition = { side, topPct };
    setPos(nextPos);
    saveIslandPosition(nextPos);
  }

  function handlePointerCancel(e: React.PointerEvent<HTMLButtonElement>) {
    try {
      if (
        typeof e.currentTarget.releasePointerCapture === 'function' &&
        e.currentTarget.hasPointerCapture?.(e.pointerId)
      ) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Non-fatal
    }
    dragStartRef.current = null;
    setDragging(false);
    setDragCoords(null);
  }

  function applyPreset(next: PomodoroPreset) {
    setPreset(next);
    setPhase('study');
    setRunning(false);
    setManuallyPaused(false);
    autoPausedCauseRef.current = null;
    setAutoPauseReason(null);
    setAlarmActive(false);
    setFinishedBanner(null);
    setPauseRippleOrigin(null);
    setSecondsLeft(next.studyMin * 60);
    setCustomEditorOpen(false);
    logDevEvent('ui', 'Applied focus timer preset', {
      detail: `${next.studyMin}m / ${next.breakMin}m`,
      verboseOnly: true,
      meta: { presetId: next.id, studyMin: next.studyMin, breakMin: next.breakMin },
    });
  }

  function handleApplyCustomTimer(e: React.FormEvent) {
    e.preventDefault();
    const studyMin = Math.max(1, Math.min(180, Math.round(Number(customStudyInput) || 25)));
    const breakMin = Math.max(1, Math.min(60, Math.round(Number(customBreakInput) || 5)));
    setCustomStudyInput(String(studyMin));
    setCustomBreakInput(String(breakMin));
    saveCustomPomodoro(studyMin, breakMin);
    applyPreset({
      id: 'custom',
      label: `${studyMin} / ${breakMin}`,
      studyMin,
      breakMin,
    });
  }

  function handleTogglePlayPause() {
    setFinishedBanner(null);
    setAlarmActive(false);
    if (running) {
      // Capture button center so the light-red gradient spreads playfully from Pause!
      const sectionRect = timerSectionRef.current?.getBoundingClientRect();
      const btnRect = pauseBtnRef.current?.getBoundingClientRect();
      if (sectionRect && btnRect) {
        setPauseRippleOrigin({
          x: Math.round(btnRect.left + btnRect.width / 2 - sectionRect.left),
          y: Math.round(btnRect.top + btnRect.height / 2 - sectionRect.top),
        });
      }
      setRunning(false);
      setManuallyPaused(true);
      autoPausedCauseRef.current = null;
      setAutoPauseReason(null);
    } else {
      setManuallyPaused(false);
      autoPausedCauseRef.current = null;
      setAutoPauseReason(null);
      setPauseRippleOrigin(null);
      setRunning(true);
    }
  }

  function resetTimer() {
    setRunning(false);
    setManuallyPaused(false);
    autoPausedCauseRef.current = null;
    setAutoPauseReason(null);
    setAlarmActive(false);
    setFinishedBanner(null);
    setPauseRippleOrigin(null);
    setSecondsLeft(fullPhaseSeconds);
  }

  const showCompactPill = running || isPausedState || isMidSession;

  const rootStyle: React.CSSProperties = dragCoords
    ? {
        position: 'fixed',
        left: Math.max(16, Math.min(window.innerWidth - 16, dragCoords.x)),
        top: Math.max(40, Math.min(window.innerHeight - 40, dragCoords.y)),
        transform: 'translate(-50%, -50%)',
      }
    : {
        position: 'fixed',
        [pos.side]: '14px',
        top: `${pos.topPct}%`,
        transform: 'translateY(-50%)',
      };

  return (
    <div
      ref={rootRef}
      className={`lp-island-root is-${pos.side}${dragging ? ' is-dragging' : ''}${expanded ? ' is-expanded' : ''}`}
      style={rootStyle}
    >
      {expanded && (
        <DynamicIslandErrorBoundary onReset={() => setExpanded(false)}>
          <div
          ref={popoverRef}
          className={`lp-island-popover is-${pos.side}${pos.topPct > 55 ? ' is-above' : ' is-below'}${mode === 'chat' ? ' is-chat' : ''}${isPausedState && mode === 'pomodoro' ? ' is-timer-paused' : ''}${alarmActive ? ' is-timer-alarm' : ''}`}
          role="dialog"
          aria-label="Fliky — Lambda Study Companion"
        >
          <div className="lp-island-popover-head">
            <div className="flex items-center gap-2.5">
              <img
                src="/lambda-prep-logo.svg"
                alt=""
                width={30}
                height={30}
                className="shrink-0 rounded-lg"
                aria-hidden="true"
              />
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-sm font-bold leading-tight text-foreground">Fliky</p>
                  <TooltipProvider delayDuration={120}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Toggle
                          variant="outline"
                          size="sm"
                          pressed={doodlesEnabled}
                          onPressedChange={(next) => {
                            setDoodlesEnabled(next);
                            saveDoodlesEnabled(next);
                          }}
                          aria-label="Fliky's doodle family"
                          className={`lp-doodle-family-toggle${doodlesEnabled ? ' is-on' : ' is-off'}`}
                        >
                          <span className="lp-doodle-family-btn-dot" aria-hidden="true" />
                          <span className="lp-doodle-family-btn-label">
                            {doodlesEnabled ? 'Family Man :)' : 'Lone Wanderer :('}
                          </span>
                        </Toggle>
                      </TooltipTrigger>
                      <TooltipContent
                        side="top"
                        align="start"
                        sideOffset={8}
                        className="lp-doodle-family-tooltip"
                      >
                        <div className="lp-doodle-family-row" aria-hidden="true">
                          {(['pencil', 'eraser', 'trophy', 'ruler'] as const).map((id) => (
                            <span
                              key={id}
                              className={`lp-doodle-family-item is-${id}${doodlesEnabled ? ' is-standing' : ' is-muted'}`}
                            >
                              <DoodleGraphic id={id} state="sit" mood="calm" />
                            </span>
                          ))}
                        </div>
                        <p className="lp-doodle-family-caption">Fliky&apos;s doodle family</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </div>
                <p className="text-xs text-muted-foreground">
                  {streakDays > 0 ? `${streakDays}-day streak · ` : ''}
                  {formatStudyDurationShort(todaySeconds)} today
                </p>
              </div>
            </div>
            <button
              type="button"
              className="lp-island-close"
              onClick={() => setExpanded(false)}
              aria-label="Close Fliky"
            >
              <X size={15} />
            </button>
          </div>

          <div className="lp-island-tabs is-4col" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'chat'}
              className={mode === 'chat' ? 'is-active' : ''}
              onClick={() => setMode('chat')}
            >
              <MessageSquareText size={13} />
              Talkie
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'countdown'}
              className={mode === 'countdown' ? 'is-active' : ''}
              onClick={() => setMode('countdown')}
            >
              <CalendarDays size={13} />
              Exam
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pomodoro'}
              className={mode === 'pomodoro' ? 'is-active' : ''}
              onClick={() => setMode('pomodoro')}
            >
              <Timer size={13} />
              Focus
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'updates'}
              className={mode === 'updates' ? 'is-active' : ''}
              onClick={() => {
                setMode('updates');
                markNotificationsRead();
              }}
            >
              <Bell size={13} />
              New
              {unreadCount > 0 && <span className="lp-island-tab-dot" aria-hidden="true" />}
            </button>
          </div>

          {mode === 'chat' ? (
            <div className="lp-island-section is-chat">
              <AiChatPanel
                scope="flicky"
                variant="compact"
                title="Fliky Talkie"
                placeholder="Ask Fliky a doubt"
                starters={FLIKY_PROMPT_STARTERS}
                configured={talkieConfigured}
                unconfiguredHint="Set GROQ_API_KEY (or NVIDIA_API_KEY) in server secrets to enable Fliky Talkie."
                expandTo="/fliky-talkie"
                onExpandNavigate={() => setExpanded(false)}
                autoImportSignal={autoImportSignal}
                incomingAction={incomingChatAction}
                sendMessage={(messages, meta) =>
                  askFlickyTalkie({
                    data: {
                      messages,
                      userId: meta?.userId ?? getOrCreateFlickyUserId(),
                      pageContext: buildAiPageContext(pathname, getActiveStudyPdf()),
                    },
                  })
                }
                streamMessage={(messages, onUpdate, meta) =>
                  streamAiChatRequest({
                    endpoint: FLICKY_STREAM_ENDPOINT,
                    body: {
                      messages,
                      userId: meta?.userId ?? getOrCreateFlickyUserId(),
                      pageContext: buildAiPageContext(pathname, getActiveStudyPdf()),
                    },
                    onUpdate,
                    onStatus: meta?.onStatus,
                    onSources: meta?.onSources,
                    timeoutMs: 95_000,
                  })
                }
              />
            </div>
          ) : mode === 'countdown' ? (
            <div className="lp-island-section is-countdown">
              {nextPapersByBoard.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {nextPapersByBoard.map((paper) => {
                    const boardCd = formatCountdownFull(paper.targetMs, nowMs);
                    return (
                      <div key={paper.timetable.slug} className="lp-island-exam-row is-col is-compact">
                        <div className="flex w-full items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="truncate text-[10.5px] font-semibold leading-tight text-primary">
                              {paper.timetable.shortTitle} · {paper.fromSelected ? 'Next selected' : 'Next paper'}
                            </p>
                            <p className="truncate text-[12.5px] font-bold leading-tight text-foreground">
                              {paper.subjectLabel}
                            </p>
                            <p className="truncate text-[10px] leading-tight text-muted-foreground">
                              {paper.entry.dayLabel.slice(0, 3)}, {paper.entry.dateLabel} · {paper.startTime}
                            </p>
                          </div>
                          <Link
                            to="/timetables/$examSlug"
                            params={{ examSlug: paper.timetable.slug }}
                            onClick={() => setExpanded(false)}
                            className="shrink-0 rounded-full border border-primary/30 bg-card/85 px-2.5 py-1 text-[10px] font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                            title={`Open personalized ${paper.timetable.shortTitle} timetable`}
                          >
                            Timetable →
                          </Link>
                        </div>
                        <div className="lp-island-countdown-grid is-compact" aria-live="polite" aria-label={`${paper.timetable.shortTitle}: ${boardCd.formatted}`}>
                          <div className="lp-cd-tile is-days">
                            <span className="lp-cd-value">
                              <FlipDigits value={String(boardCd.days).padStart(2, '0')} />
                            </span>
                            <span className="lp-cd-label">days</span>
                          </div>
                          <div className="lp-cd-tile is-hours">
                            <span className="lp-cd-value">
                              <FlipDigits value={String(boardCd.hours).padStart(2, '0')} />
                            </span>
                            <span className="lp-cd-label">hrs</span>
                          </div>
                          <div className="lp-cd-tile is-mins">
                            <span className="lp-cd-value">
                              <FlipDigits value={String(boardCd.minutes).padStart(2, '0')} />
                            </span>
                            <span className="lp-cd-label">min</span>
                          </div>
                          <div className="lp-cd-tile is-secs">
                            <span className="lp-cd-value">
                              <FlipDigits value={String(boardCd.seconds).padStart(2, '0')} />
                            </span>
                            <span className="lp-cd-label">sec</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Select your subjects in the timetable to track your next exam down to the second!
                </p>
              )}

              <div className="lp-island-goal">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Flame size={13} className="text-amber-500" />
                    Daily 10 min goal
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {Math.min(10, Math.floor(todaySeconds / 60))}/10m
                  </span>
                </div>
                <div className="lp-island-goal-bar">
                  <span style={{ width: `${todayPct}%` }} />
                </div>
              </div>
            </div>
          ) : mode === 'pomodoro' ? (
            <div
              ref={timerSectionRef}
              className={`lp-island-section lp-island-timer-wrap${isPausedState ? ' is-paused-wash' : ''}`}
              style={
                pauseRippleOrigin
                  ? ({
                      '--pause-x': `${pauseRippleOrigin.x}px`,
                      '--pause-y': `${pauseRippleOrigin.y}px`,
                    } as React.CSSProperties)
                  : undefined
              }
            >
              {isPausedState && <span className="lp-island-pause-ripple" aria-hidden="true" />}

              <div className="lp-island-timer-display">
                <span className={`lp-island-phase${phase === 'break' ? ' is-break' : ''}${isPausedState ? ' is-paused' : ''}`}>
                  {isPausedState ? 'Paused' : phase === 'study' ? 'Focus session' : 'Short break'}
                </span>
                <span className="lp-island-clock">
                  <FlipDigits value={formatCountdownMmSs(secondsLeft)} digitClassName="is-clock" />
                </span>
                {autoPauseReason ? (
                  <span className="lp-island-paused-note">{autoPauseReason}</span>
                ) : running ? (
                  <span className="lp-island-auto-hint">Pauses automagically if you switch tabs or scroll past the PDF</span>
                ) : null}
                {finishedBanner && (
                  <span className="lp-island-done-note">{finishedBanner}</span>
                )}
              </div>

              {customEditorOpen ? (
                <form className="lp-custom-timer-form" onSubmit={handleApplyCustomTimer}>
                  <DigitStepper
                    label="Focus"
                    value={Math.max(1, Math.min(180, Math.round(Number(customStudyInput) || 25)))}
                    min={1}
                    max={180}
                    step={5}
                    unit="m"
                    ariaLabel="Custom focus minutes"
                    onChange={(next) => setCustomStudyInput(String(next))}
                  />
                  <DigitStepper
                    label="Break"
                    value={Math.max(1, Math.min(60, Math.round(Number(customBreakInput) || 5)))}
                    min={1}
                    max={60}
                    step={1}
                    unit="m"
                    ariaLabel="Custom break minutes"
                    onChange={(next) => setCustomBreakInput(String(next))}
                  />
                  <div className="lp-custom-timer-btns">
                    <button
                      type="submit"
                      className="lp-custom-timer-apply"
                    >
                      Set
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomEditorOpen(false)}
                      className="lp-custom-timer-cancel"
                      aria-label="Cancel custom timer"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                </form>
              ) : (
                <div className="lp-island-presets is-4col">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={preset.id === p.id ? 'is-active' : ''}
                      onClick={() => applyPreset(p)}
                    >
                      {p.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={preset.id === 'custom' ? 'is-active' : ''}
                    onClick={() => setCustomEditorOpen(true)}
                    title="Set custom focus and break minutes"
                  >
                    {preset.id === 'custom' ? preset.label : 'Custom'}
                  </button>
                </div>
              )}

              <div className="lp-island-timer-actions">
                <button
                  ref={pauseBtnRef}
                  type="button"
                  className={`lp-island-primary-btn${running ? ' is-running' : isPausedState ? ' is-paused' : ''}`}
                  onClick={handleTogglePlayPause}
                >
                  {running ? <Pause size={15} /> : <Play size={15} />}
                  <span>{running ? 'Pause' : isMidSession ? 'Resume' : 'Start'}</span>
                </button>
                <button
                  type="button"
                  className="lp-island-icon-btn"
                  onClick={() => setSoundEnabled((prev) => !prev)}
                  aria-label={soundEnabled ? 'Mute timer chime' : 'Unmute timer chime'}
                  title={soundEnabled ? 'Chime sound on' : 'Chime sound muted'}
                >
                  {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>
                <button
                  type="button"
                  className="lp-island-icon-btn"
                  onClick={resetTimer}
                  aria-label="Reset timer"
                  title="Reset timer"
                >
                  <RotateCcw size={15} />
                </button>
              </div>
            </div>
          ) : (
            <div className="lp-island-section is-updates">
              <div className="lp-island-notif-scroll" role="list" aria-label="Notifications and new resource updates">
                {inboxNotifs.length > 0 && (
                  <div className="space-y-1.5 pb-1.5" role="group" aria-label="Your status updates and replies">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-primary">
                      Your updates
                    </p>
                    {inboxNotifs.map((item) => {
                      const badgeToneClass =
                        item.tone === 'green'
                          ? 'border-[var(--green-ink)]/30 bg-[var(--green-soft)] text-[var(--green-ink)]'
                          : item.tone === 'rose'
                            ? 'border-[var(--rose-ink)]/30 bg-[var(--rose-soft)] text-[var(--rose-ink)]'
                            : item.tone === 'amber'
                              ? 'border-[var(--amber-ink)]/30 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                              : item.tone === 'blue'
                                ? 'border-primary/30 bg-[var(--blue-soft)] text-primary'
                                : 'border-border bg-muted text-muted-foreground';
                      const cardContent = (
                        <>
                          <span className="min-w-0 flex-1 space-y-1">
                            <span className="flex flex-wrap items-center justify-between gap-1">
                              <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-none ${badgeToneClass}`}>
                                {item.statusLabel}
                              </span>
                              {item.updatedAt && (
                                <span className="text-[10px] text-muted-foreground">
                                  {formatMomentLabel(item.updatedAt)}
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-xs font-semibold text-foreground">
                              {item.title}
                            </span>
                            {item.detail && (
                              <span className="block text-[11px] leading-snug text-muted-foreground">
                                {item.detail}
                              </span>
                            )}
                          </span>
                        </>
                      );
                      return item.linkTo ? (
                        <Link
                          key={item.id}
                          to={item.linkTo}
                          className="lp-island-notif-item"
                          role="listitem"
                          onClick={() => setExpanded(false)}
                        >
                          {cardContent}
                        </Link>
                      ) : (
                        <div key={item.id} className="lp-island-notif-item" role="listitem">
                          {cardContent}
                        </div>
                      );
                    })}
                  </div>
                )}

                <p className="text-xs font-semibold leading-snug text-muted-foreground">
                  {lastResourceUpdateIso
                    ? `Last 2 Drive updates · latest ${formatMomentLabel(lastResourceUpdateIso)}`
                    : 'Last 2 Drive crawl updates'}
                </p>

                {crawlGroups.length > 0 ? (
                  crawlGroups.map((group, gIdx) => (
                    <div
                      key={group.dayKey}
                      className={gIdx > 0 ? 'mt-2.5 space-y-1.5 border-t border-border/60 pt-2' : 'space-y-1.5'}
                      role="group"
                      aria-label={`Crawl update ${formatDayLabel(group.latestIso)}`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        <span>
                          {gIdx === 0 ? 'Latest update' : 'Previous update'} · {formatDayLabel(group.latestIso)}
                        </span>
                        <span className="tabular-nums text-primary">
                          {group.totalCount} file{group.totalCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      {group.items.map((hit) => {
                        const cls = classes.find((c) => c.slug === hit.classSlug);
                        const classLabel = cls ? `${cls.board} ${cls.grade}` : hit.classSlug;
                        const metaLine = [classLabel, hit.subject].filter(Boolean).join(' · ');
                        const targetPath =
                          hit.source === 'cisce' ? '/resources/cisce' : '/resources/community';
                        return (
                          <Link
                            key={`${group.dayKey}-${hit.source ?? 'community'}-${hit.classSlug}-${hit.item.id}`}
                            to={targetPath}
                            search={{
                              class: hit.classSlug,
                              subject: hit.subject,
                              md5: hit.item.md5Checksum,
                              file: hit.item.id,
                            }}
                            className="lp-island-notif-item"
                            role="listitem"
                            onClick={() => setExpanded(false)}
                          >
                            <FileText size={14} className="mt-0.5 shrink-0 text-primary" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-foreground">
                                {hit.item.name}
                              </span>
                              <span className="block text-[11px] text-muted-foreground">
                                {metaLine}
                              </span>
                            </span>
                          </Link>
                        );
                      })}
                      {group.totalCount > group.items.length && (
                        <button
                          type="button"
                          className="block w-full px-2 py-1 text-left text-[11px] font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:underline"
                          onClick={() => {
                            setCrawlModalDayKey(group.dayKey);
                            setCrawlModalOpen(true);
                            setExpanded(false);
                          }}
                        >
                          View all {group.totalCount} files from {formatDayLabel(group.latestIso)} →
                        </button>
                      )}
                    </div>
                  ))
                ) : recentFiles.length > 0 ? (
                  recentFiles.map((hit) => {
                    const updatedIso = hit.item.modifiedTime || hit.item.createdTime;
                    const dateLabel = updatedIso ? formatDayLabel(updatedIso) : '';
                    const cls = classes.find((c) => c.slug === hit.classSlug);
                    const classLabel = cls ? `${cls.board} ${cls.grade}` : hit.classSlug;
                    const metaLine = [classLabel, hit.subject, dateLabel]
                      .filter(Boolean)
                      .join(' · ');
                    const targetPath =
                      hit.source === 'cisce' ? '/resources/cisce' : '/resources/community';
                    return (
                      <Link
                        key={`${hit.source ?? 'community'}-${hit.classSlug}-${hit.item.id}`}
                        to={targetPath}
                        search={{
                          class: hit.classSlug,
                          subject: hit.subject,
                          md5: hit.item.md5Checksum,
                          file: hit.item.id,
                        }}
                        className="lp-island-notif-item"
                        role="listitem"
                        onClick={() => setExpanded(false)}
                      >
                        <FileText size={14} className="mt-0.5 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-foreground">
                            {hit.item.name}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {metaLine}
                          </span>
                        </span>
                      </Link>
                    );
                  })
                ) : (
                  <p className="py-5 text-center text-xs text-muted-foreground">
                    Checking for newly added study files…
                  </p>
                )}
                {allCrawlGroups.length > 0 && (
                  <button
                    type="button"
                    className="mt-2 block w-full rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-center text-[11px] font-semibold text-primary transition-colors hover:border-primary/40 hover:bg-primary/10"
                    onClick={() => {
                      setCrawlModalDayKey(null);
                      setCrawlModalOpen(true);
                      setExpanded(false);
                    }}
                  >
                    Browse all crawl updates ({allCrawlGroups.length} batches) →
                  </button>
                )}
              </div>
            </div>
          )}
          </div>
        </DynamicIslandErrorBoundary>
      )}

      {laserShot &&
        doodlesEnabled &&
        !quietEnv &&
        !isAdmin &&
        typeof document !== 'undefined' &&
        createPortal(
          <div key={laserShot.id} className="lp-fliky-laser-overlay" aria-hidden="true">
            <span
              className="lp-fliky-laser-bolt"
              style={
                {
                  left: `${laserShot.x1}px`,
                  top: `${laserShot.y1}px`,
                  '--bolt-dx': `${laserShot.dx.toFixed(1)}px`,
                  '--bolt-dy': `${laserShot.dy.toFixed(1)}px`,
                  '--bolt-rot': `${laserShot.angleDeg.toFixed(1)}deg`,
                } as React.CSSProperties
              }
            />
            <span
              className="lp-fliky-laser-bolt-impact"
              style={{
                left: `${laserShot.tx}px`,
                top: `${laserShot.ty}px`,
              }}
            />
          </div>,
          document.body,
        )}

      <div
        className={`lp-island-fab-shell${showCompactPill ? ' is-pill' : ''}${running ? ' is-running' : isPausedState ? ' is-paused' : ''}${alarmActive ? ' is-alarm' : ''}${scoldActive ? ' is-scolding' : ''}${scoldState.dramatic ? ' is-dramatic' : ''}`}
      >
        {scoldActive && !expanded && (
          <span className="lp-island-grr-bubble" aria-live="polite">
            {laserShot ? laserShot.label : scoldState.dramatic ? 'GRR!!' : 'Grr!'}
          </span>
        )}
        <button
          type="button"
          className="lp-island-fab-main"
          onClick={(e) => {
            if (e.detail === 0) {
              setExpanded((prev) => {
                const next = !prev;
                if (next && mode === 'updates') markNotificationsRead();
                return next;
              });
            }
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          aria-expanded={expanded}
          aria-label={expanded ? 'Close Fliky' : 'Fliky — open exam countdown and focus timer'}
          data-tooltip={expanded ? undefined : 'Fliky — exam countdown & automagical focus timer'}
        >
          <LambdaMascot size={showCompactPill ? 32 : 44} mood={mascotMood} trackPointer />
          {showCompactPill && (
            <span className="lp-island-pill-time">
              <FlipDigits value={formatCountdownMmSs(secondsLeft)} digitClassName="is-pill" />
            </span>
          )}
          {unreadCount > 0 && !expanded && (
            <span className="lp-island-unread-dot" aria-label={`${unreadCount} new resources`} />
          )}
        </button>
        {showCompactPill && (
          <button
            type="button"
            className={`lp-island-pill-toggle${running ? ' is-running' : ' is-paused'}`}
            onClick={(e) => {
              e.stopPropagation();
              handleTogglePlayPause();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={running ? 'Pause focus timer' : 'Resume focus timer'}
            data-tooltip={running ? 'Pause timer' : 'Resume timer'}
          >
            {running ? <Pause size={13} strokeWidth={2.5} /> : <Play size={13} strokeWidth={2.5} />}
          </button>
        )}
      </div>

      <CrawlUpdatesModal
        open={crawlModalOpen}
        groups={allCrawlGroups}
        initialDayKey={crawlModalDayKey}
        onClose={() => setCrawlModalOpen(false)}
      />
    </div>
  );
}

import {
  ArrowLeft,
  ArrowRight,
  Check,
  HelpCircle,
  Sparkles,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { LambdaMascot, type LambdaMascotMood } from '@/components/lambda-prep/lambda-mascot';
import { playPopSound } from '@/lib/ui-sounds';
import {
  TIMETABLE_POPUP_EVENT,
  computeAutoScrollTop,
  computeBackdropCutoutPanels,
  computeSpotlightRect,
  computeTooltipPlacement,
  getSafeLocalStorage,
  isTimetablePopupOpen,
  markOnboardingTourCompleted,
  shouldShowOnboardingTour,
  shouldUseTourBlur,
  type OnboardingTourId,
  type TourPlacement,
  type TourRect,
  type TourSize,
} from '@/lib/onboarding-tour';

export interface OnboardingHighlight {
  label: string;
  detail: string;
}

export interface OnboardingInteractiveAction {
  label: string;
  /** Selector of the real button to click when user hits "Try it". */
  selector?: string | undefined;
  feedback: string;
}

export interface OnboardingStep {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  highlights?: readonly OnboardingHighlight[] | undefined;
  /** CSS selector (typically `[data-tour="..."]`). Omit for a centered intro/overview step. */
  target?: string | undefined;
  placement?: TourPlacement | undefined;
  padding?: number | undefined;
  /** Optional shortcut hint rendered inline in the footer note. */
  tip?: string | undefined;
  /** Animated Fliky mascot mood & speech cloud line for this step. */
  mascotMood?: LambdaMascotMood | undefined;
  mascotLine?: string | undefined;
  /** If true, asks the user to click the spotlighted button to open the next panel/modal. */
  requireClick?: boolean | undefined;
  /** Specific clickable selector if different from `target`. */
  clickTargetSelector?: string | undefined;
  /** Line Fliky yells when the user clicks the wrong spot or tries to skip ahead on a click step. */
  angryLine?: string | undefined;
  /** Line Fliky grumbles when the user sits idle too long (~6s) on a click step. */
  idleAngryLine?: string | undefined;
  /** Line Fliky cheers right after the user clicks the requested button. */
  doneLine?: string | undefined;
  /** Optional interactive "Try it" button that exercises the real spotlighted control. */
  interactiveAction?: OnboardingInteractiveAction | undefined;
}

const MASCOT_PUNS = [
  'Berry sweet progress — keep going!',
  'Pawsitive energy unlocks bonus focus!',
  'You are one in a melon, seriously.',
  'Lettuce crush this syllabus together!',
  'Everything saves automagically in your browser!',
] as const;

interface OnboardingTourProps {
  tourId: OnboardingTourId;
  steps: readonly OnboardingStep[];
  /** Controlled open trigger incremented when user clicks the replay "Guide" button. */
  replaySignal?: number | undefined;
  /** Whether the underlying viewer/page is rendered and ready for interactive clicking. */
  ready?: boolean | undefined;
}

function getViewportSize(): TourSize {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function detectTourBlurSupport(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return shouldUseTourBlur({
    hardwareConcurrency: nav.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
    saveData: nav.connection?.saveData,
    prefersReducedMotion,
  });
}

function resolveTargetElement(selector: string | undefined): HTMLElement | null {
  if (!selector || typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return el;
}

/**
 * Subtle replay trigger placed beside the page heading on Resources & Bookmarks
 * so learners can revisit the interactive guide anytime.
 */
export function OnboardingTourTrigger({
  onClick,
  label = 'Guide',
  className,
}: {
  onClick: () => void;
  label?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`tour-trigger-btn${className ? ` ${className}` : ''}`}
      aria-label={`Open interactive ${label.toLowerCase()}`}
    >
      <HelpCircle size={15} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

/**
 * Interactive spotlight tour featuring a larger animated Fliky (`<LambdaMascot>`)
 * with a reactive speech cloud. On `requireClick` steps, Fliky guides the learner
 * to actually click key controls (Pen, Scratchpad, PiP, Grayscale, More tools),
 * celebrates & advances inside the newly opened panel/modal, and gets visibly
 * grumpy (furrowed brows + shake) when ignored or clicked in the wrong place!
 */
export function OnboardingTour({ tourId, steps, replaySignal = 0, ready }: OnboardingTourProps) {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [blurEnabled, setBlurEnabled] = useState(false);
  const [viewport, setViewport] = useState<TourSize>({ width: 1280, height: 800 });
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [cardSize, setCardSize] = useState<TourSize>({ width: 426, height: 340 });
  const [stepAnimKey, setStepAnimKey] = useState(0);
  const [mascotBounceKey, setMascotBounceKey] = useState(0);
  const [punIndex, setPunIndex] = useState<number | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [reaction, setReaction] = useState<{ mood: 'angry' | 'excited'; line: string } | null>(null);
  const [stepClickDone, setStepClickDone] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const cardSizeRef = useRef<TourSize>({ width: 426, height: 340 });
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingAutoStartRef = useRef(false);
  const lastReplayRef = useRef(replaySignal);
  const advanceTimerRef = useRef<number | null>(null);
  const idleAngryTimerRef = useRef<number | null>(null);

  const currentStep = steps[stepIndex] ?? steps[0];

  const clearTimers = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (idleAngryTimerRef.current !== null) {
      window.clearTimeout(idleAngryTimerRef.current);
      idleAngryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    setBlurEnabled(detectTourBlurSupport());
    setViewport(getViewportSize());
    return clearTimers;
  }, [clearTimers]);

  // Reset per-step interactive feedback & idle angry timer when changing step.
  useEffect(() => {
    setPunIndex(null);
    setActionFeedback(null);
    setReaction(null);
    setStepClickDone(false);
    clearTimers();

    if (!open || !currentStep?.requireClick) return;
    idleAngryTimerRef.current = window.setTimeout(() => {
      setReaction({
        mood: 'angry',
        line: currentStep.idleAngryLine ?? 'Hey! Still waiting — tap the glowing button right there!',
      });
      setMascotBounceKey(k => k + 1);
    }, 6000);

    return clearTimers;
  }, [open, stepIndex, currentStep?.requireClick, currentStep?.idleAngryLine, clearTimers]);

  const closeTour = useCallback(() => {
    clearTimers();
    setOpen(false);
    pendingAutoStartRef.current = false;
    markOnboardingTourCompleted(getSafeLocalStorage(), tourId);
    const restoreEl = previousFocusRef.current;
    previousFocusRef.current = null;
    if (restoreEl && typeof restoreEl.focus === 'function' && document.contains(restoreEl)) {
      window.requestAnimationFrame(() => restoreEl.focus({ preventScroll: true }));
    }
  }, [tourId, clearTimers]);

  const startTour = useCallback(() => {
    if (!steps.length) return;
    clearTimers();
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStepIndex(0);
    setStepAnimKey(k => k + 1);
    setReaction(null);
    setStepClickDone(false);
    setViewport(getViewportSize());
    setBlurEnabled(detectTourBlurSupport());
    setOpen(true);
  }, [steps.length, clearTimers]);

  // Auto-open on first visit (or after v2 -> v3 tour reset) once the page settles.
  useEffect(() => {
    if (!mounted || !steps.length) return;
    if (ready === false) return;
    if (!shouldShowOnboardingTour(getSafeLocalStorage(), tourId)) return;

    let timerId: number | undefined;
    let pollIntervalId: number | undefined;

    const areToolbarButtonsClickable = () => {
      if (tourId !== 'watch') return true;
      const drawBtn = document.querySelector<HTMLButtonElement>('[data-tour="watch-btn-draw"]');
      if (!drawBtn) return false;
      return !drawBtn.disabled;
    };

    const isAnyBlockingPopupOpen = () =>
      isTimetablePopupOpen() ||
      (typeof document !== 'undefined' && document.documentElement.dataset['newYearPopupOpen'] === 'true');

    const scheduleOpen = (delayMs: number) => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        if (isAnyBlockingPopupOpen() || !areToolbarButtonsClickable()) {
          pendingAutoStartRef.current = true;
          if (pollIntervalId === undefined) {
            pollIntervalId = window.setInterval(() => {
              if (!isAnyBlockingPopupOpen() && areToolbarButtonsClickable()) {
                window.clearInterval(pollIntervalId);
                pollIntervalId = undefined;
                pendingAutoStartRef.current = false;
                startTour();
              }
            }, 120);
          }
          return;
        }
        pendingAutoStartRef.current = false;
        startTour();
      }, delayMs);
    };

    if (isAnyBlockingPopupOpen() || !areToolbarButtonsClickable()) {
      pendingAutoStartRef.current = true;
      if (pollIntervalId === undefined) {
        pollIntervalId = window.setInterval(() => {
          if (!isAnyBlockingPopupOpen() && areToolbarButtonsClickable()) {
            window.clearInterval(pollIntervalId);
            pollIntervalId = undefined;
            pendingAutoStartRef.current = false;
            startTour();
          }
        }, 120);
      }
    } else {
      scheduleOpen(520);
    }

    const onPopupChange = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      if (detail?.open === true) {
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
          timerId = undefined;
        }
        pendingAutoStartRef.current = true;
        return;
      }
      if (detail?.open === false && pendingAutoStartRef.current && !isAnyBlockingPopupOpen() && areToolbarButtonsClickable()) {
        if (shouldShowOnboardingTour(getSafeLocalStorage(), tourId)) {
          scheduleOpen(340);
        } else {
          pendingAutoStartRef.current = false;
        }
      }
    };

    window.addEventListener(TIMETABLE_POPUP_EVENT, onPopupChange);
    window.addEventListener('lambda-prep:new-year-popup-change', onPopupChange);
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      if (pollIntervalId !== undefined) window.clearInterval(pollIntervalId);
      window.removeEventListener(TIMETABLE_POPUP_EVENT, onPopupChange);
      window.removeEventListener('lambda-prep:new-year-popup-change', onPopupChange);
    };
  }, [mounted, steps.length, tourId, startTour, ready]);

  useEffect(() => {
    if (replaySignal === lastReplayRef.current) return;
    lastReplayRef.current = replaySignal;
    if (replaySignal > 0) {
      if (tourId === 'watch') {
        const areToolbarButtonsClickable = () => {
          const drawBtn = document.querySelector<HTMLButtonElement>('[data-tour="watch-btn-draw"]');
          return Boolean(drawBtn && !drawBtn.disabled);
        };
        if (!areToolbarButtonsClickable()) {
          const poll = window.setInterval(() => {
            if (areToolbarButtonsClickable()) {
              window.clearInterval(poll);
              startTour();
            }
          }, 100);
          return () => window.clearInterval(poll);
        }
      }
      startTour();
    }
  }, [replaySignal, startTour, tourId]);

  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      cardRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const goToStep = useCallback((nextIndex: number) => {
    clearTimers();
    const bounded = Math.max(0, Math.min(nextIndex, steps.length - 1));
    setStepIndex(bounded);
    setStepAnimKey(k => k + 1);
  }, [steps.length, clearTimers]);

  // Listen for the user clicking the real requested button on `requireClick` steps.
  useEffect(() => {
    if (!open || !currentStep?.requireClick || stepClickDone) return;
    const clickSel = currentStep.clickTargetSelector ?? currentStep.target;
    if (!clickSel) return;

    const onDocumentClick = (e: MouseEvent) => {
      const targetNode = e.target as Element | null;
      if (!targetNode) return;
      // Ignore clicks inside our own tour dialog (handled separately by buttons).
      if (cardRef.current?.contains(targetNode)) return;
      const matched = targetNode.closest(clickSel);
      if (matched) {
        clearTimers();
        setStepClickDone(true);
        setReaction({
          mood: 'excited',
          line: currentStep.doneLine ?? 'Nice click! Look what just opened!',
        });
        setMascotBounceKey(k => k + 1);
        playPopSound('bright');
        advanceTimerRef.current = window.setTimeout(() => {
          goToStep(stepIndex + 1);
        }, 460);
      } else {
        // User clicked somewhere else on the page!
        setReaction({
          mood: 'angry',
          line: currentStep.angryLine ?? 'Nope, not there! Click the glowing button I pointed at!',
        });
        setMascotBounceKey(k => k + 1);
      }
    };

    document.addEventListener('click', onDocumentClick, true);
    return () => document.removeEventListener('click', onDocumentClick, true);
  }, [open, currentStep, stepClickDone, stepIndex, goToStep, clearTimers]);

  // Measure target element cleanly with rAF coalescing and ResizeObserver + MutationObserver
  // (needed for newly opened modals/toolbars like Pen bar, Scratchpad, PiP, and More tools).
  useEffect(() => {
    if (!open || !currentStep) return;

    let rafId: number | null = null;
    let scrollTimer: number | undefined;
    let settleTimer: number | undefined;
    let lateTimer: number | undefined;
    let activeEl: HTMLElement | null = null;

    const measureNow = () => {
      const vp = getViewportSize();
      setViewport(prev => (prev.width === vp.width && prev.height === vp.height ? prev : vp));
      const el = resolveTargetElement(currentStep.target);
      if (activeEl !== el) {
        activeEl?.removeAttribute('data-tour-active-target');
        activeEl = el;
        el?.setAttribute('data-tour-active-target', 'true');
      }
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const next: TourRect = {
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      setTargetRect(prev => {
        if (
          prev &&
          prev.left === next.left &&
          prev.top === next.top &&
          prev.width === next.width &&
          prev.height === next.height
        ) {
          return prev;
        }
        return next;
      });
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureNow();
      });
    };

    const initialEl = resolveTargetElement(currentStep.target);
    activeEl = initialEl;
    if (initialEl) {
      initialEl.setAttribute('data-tour-active-target', 'true');
      const rect = initialEl.getBoundingClientRect();
      const targetScrollY = computeAutoScrollTop({
        targetRect: {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        },
        currentScrollY: window.scrollY,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
        docScrollHeight: Math.max(
          document.documentElement.scrollHeight,
          document.body.scrollHeight,
        ),
        cardHeight: cardSizeRef.current.height,
      });

      if (targetScrollY !== null) {
        const reduced =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({
          top: targetScrollY,
          behavior: reduced ? 'auto' : 'smooth',
        });
        scrollTimer = window.setTimeout(scheduleMeasure, reduced ? 40 : 280);
        settleTimer = window.setTimeout(scheduleMeasure, reduced ? 80 : 620);
      }
    } else if (currentStep.target) {
      // Retry shortly after modal/toolbar mounts
      scrollTimer = window.setTimeout(scheduleMeasure, 120);
      lateTimer = window.setTimeout(scheduleMeasure, 400);
    }

    measureNow();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleMeasure);
      if (activeEl) observer.observe(activeEl);
      observer.observe(document.documentElement);
    }

    window.addEventListener('resize', scheduleMeasure, { passive: true });
    window.addEventListener('scroll', scheduleMeasure, { passive: true, capture: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (scrollTimer !== undefined) window.clearTimeout(scrollTimer);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      if (lateTimer !== undefined) window.clearTimeout(lateTimer);
      if (activeEl) activeEl.removeAttribute('data-tour-active-target');
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('scroll', scheduleMeasure, true);
    };
  }, [open, currentStep]);

  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width > 0 && height > 0) {
      cardSizeRef.current = { width, height };
      setCardSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
  }, [open, stepIndex, actionFeedback, punIndex, reaction, viewport.width]);

  const triggerAngry = useCallback((custom?: string) => {
    setMascotBounceKey(k => k + 1);
    setReaction({
      mood: 'angry',
      line: custom ?? currentStep?.angryLine ?? 'Click the glowing button first before moving on!',
    });
  }, [currentStep?.angryLine]);

  const handleNext = useCallback(() => {
    if (stepIndex >= steps.length - 1) {
      closeTour();
      return;
    }
    // If this step requires a real click and the target is visible & not yet clicked, make Fliky angry!
    if (currentStep?.requireClick && !stepClickDone && targetRect) {
      triggerAngry();
      return;
    }
    goToStep(stepIndex + 1);
  }, [stepIndex, steps.length, currentStep?.requireClick, stepClickDone, targetRect, triggerAngry, closeTour, goToStep]);

  const handleBack = useCallback(() => {
    if (stepIndex > 0) goToStep(stepIndex - 1);
  }, [stepIndex, goToStep]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeTour();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, closeTour, handleNext, handleBack]);

  const spotlight = useMemo(() => {
    if (!targetRect) return null;
    return computeSpotlightRect(targetRect, viewport, currentStep?.padding ?? 8);
  }, [targetRect, viewport, currentStep?.padding]);

  const panels = useMemo(
    () => computeBackdropCutoutPanels(spotlight, viewport),
    [spotlight, viewport],
  );

  const placement = useMemo(
    () =>
      computeTooltipPlacement({
        spotlight,
        viewport,
        cardSize: { width: Math.min(432, viewport.width - (viewport.width <= 640 ? 24 : 36)), height: cardSize.height },
        preferredPlacement: currentStep?.placement ?? (currentStep?.target ? 'bottom' : 'center'),
      }),
    [spotlight, viewport, cardSize.height, currentStep?.placement, currentStep?.target],
  );

  if (!mounted || !open || !currentStep) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const progress = (stepIndex + 1) / Math.max(1, steps.length);
  const titleId = `tour-title-${tourId}`;
  const descId = `tour-desc-${tourId}`;
  const backdropClass = `tour-backdrop-panel${blurEnabled ? ' is-blurred' : ''}`;
  const activeMood: LambdaMascotMood =
    reaction?.mood ?? (punIndex !== null ? 'happy' : (currentStep.mascotMood ?? 'idle'));
  const activeSpeech =
    reaction?.line ??
    (punIndex !== null
      ? MASCOT_PUNS[punIndex]
      : (currentStep.mascotLine ?? 'Tap me anytime for a study tip!'));

  const handleMascotPoke = () => {
    setMascotBounceKey(k => k + 1);
    setReaction(null);
    playPopSound('soft');
    setPunIndex(prev => (prev === null ? Math.floor(Math.random() * MASCOT_PUNS.length) : (prev + 1) % MASCOT_PUNS.length));
  };

  const handleInteractiveAction = () => {
    const action = currentStep.interactiveAction;
    if (!action) return;
    setMascotBounceKey(k => k + 1);
    if (action.selector) {
      const target = document.querySelector<HTMLElement>(action.selector);
      if (target && !target.hasAttribute('disabled')) {
        target.click();
        setActionFeedback(action.feedback);
      } else {
        triggerAngry('Wait for the PDF to finish loading before trying this!');
      }
    } else {
      setActionFeedback(action.feedback);
    }
  };

  const handleBackdropClick = () => {
    if (currentStep.requireClick && !stepClickDone && targetRect) {
      triggerAngry('Hey! Click the glowing button, not outside! (Or press Skip to exit.)');
      return;
    }
    closeTour();
  };

  const renderPanel = (name: keyof typeof panels) => {
    const p = panels[name];
    if (p.width <= 0 || p.height <= 0) return null;
    return (
      <div
        key={name}
        className={backdropClass}
        aria-hidden="true"
        onClick={handleBackdropClick}
        style={{
          width: `${p.width}px`,
          height: `${p.height}px`,
          transform: `translate3d(${p.left}px, ${p.top}px, 0)`,
        }}
      />
    );
  };

  return createPortal(
    <div className="tour-layer" role="presentation">
      {renderPanel('top')}
      {renderPanel('right')}
      {renderPanel('bottom')}
      {renderPanel('left')}

      {spotlight && spotlight.width > 0 && spotlight.height > 0 && (
        <div
          className={`tour-spotlight-ring${currentStep.requireClick && !stepClickDone ? ' is-require-click' : ''}`}
          aria-hidden="true"
          style={{
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`,
            transform: `translate3d(${spotlight.left}px, ${spotlight.top}px, 0)`,
          }}
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className={`tour-card${placement.mode === 'centered' ? ' is-centered' : ''}`}
        data-mood={activeMood}
        style={{
          width: `${placement.width}px`,
          transform: `translate3d(${placement.x}px, ${placement.y}px, 0)`,
        }}
      >
        {placement.arrowSide && (
          <span
            aria-hidden="true"
            className={`tour-card-arrow is-${placement.arrowSide}`}
            style={
              placement.arrowSide === 'top' || placement.arrowSide === 'bottom'
                ? { left: `${placement.arrowOffset}px` }
                : { top: `${placement.arrowOffset}px` }
            }
          />
        )}

        <div className="tour-card-scroll">
          <div className="tour-progress-track" aria-hidden="true">
            <div
              className="tour-progress-fill"
              style={{ transform: `scaleX(${progress})` }}
            />
          </div>

          <div className="tour-card-head">
            <div className="tour-meta-row">
              <span className="tour-eyebrow">{currentStep.eyebrow}</span>
              <span className="tour-counter" aria-live="polite">
                {String(stepIndex + 1).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}
              </span>
            </div>
            <button
              type="button"
              className="tour-close-btn"
              onClick={closeTour}
              aria-label="Close guide"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Larger animated Fliky + pointed speech cloud */}
          <div className="tour-mascot-row" data-mood={activeMood}>
            <button
              key={mascotBounceKey}
              type="button"
              className={`tour-mascot-btn${activeMood === 'angry' ? ' is-angry' : activeMood === 'excited' ? ' is-excited' : ''}`}
              onClick={handleMascotPoke}
              aria-label="Tap Fliky for a study tip"
              data-tooltip="Tap Fliky for a quick study tip"
            >
              <LambdaMascot size={64} mood={activeMood} trackPointer />
            </button>
            <div className="tour-mascot-bubble" data-mood={activeMood} aria-live="polite">
              <span className="tour-mascot-bubble-arrow" aria-hidden="true" />
              <span className="tour-mascot-name">Fliky</span>
              <p className="tour-mascot-line">{activeSpeech}</p>
            </div>
          </div>

          <div key={stepAnimKey} className="tour-step-body">
            <h2 id={titleId} className="tour-title">
              {currentStep.title}
            </h2>
            <p id={descId} className="tour-description">
              {currentStep.description}
            </p>

            {currentStep.requireClick && targetRect && !stepClickDone && (
              <p className="tour-action-prompt">
                Click the glowing control on the screen to continue →
              </p>
            )}

            {currentStep.target && !targetRect && (
              <p className="tour-hidden-note">
                {currentStep.requireClick
                  ? 'This control appears once the PDF loads — tap Next to continue.'
                  : 'Open the matching toolbar button or wait for the PDF to load to see this panel.'}
              </p>
            )}

            {currentStep.highlights && currentStep.highlights.length > 0 && (
              <ul className="tour-highlights">
                {currentStep.highlights.map(item => (
                  <li key={item.label} className="tour-highlight-item">
                    <span className="tour-highlight-label">{item.label}</span>
                    <span className="tour-highlight-detail">{item.detail}</span>
                  </li>
                ))}
              </ul>
            )}

            {currentStep.interactiveAction && (
              <div className="tour-try-wrap">
                <button
                  type="button"
                  className="tour-try-btn"
                  onClick={handleInteractiveAction}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{currentStep.interactiveAction.label}</span>
                </button>
                {actionFeedback && (
                  <p className="tour-try-feedback">{actionFeedback}</p>
                )}
              </div>
            )}

            {currentStep.tip && (
              <p className="tour-tip">{currentStep.tip}</p>
            )}
          </div>

          <div className="tour-card-foot">
            <div className="tour-step-dots" role="tablist" aria-label="Tour steps">
              {steps.map((step, idx) => (
                <button
                  key={step.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === stepIndex}
                  aria-label={`Step ${idx + 1}: ${step.title}`}
                  className={`tour-step-dot${idx === stepIndex ? ' is-active' : idx < stepIndex ? ' is-done' : ''}`}
                  onClick={() => goToStep(idx)}
                />
              ))}
            </div>

            <div className="tour-actions">
              {!isLast && (
                <button
                  type="button"
                  className="tour-skip-btn"
                  onClick={closeTour}
                >
                  Skip
                </button>
              )}
              {!isFirst && (
                <button
                  type="button"
                  className="tour-nav-circle is-secondary"
                  onClick={handleBack}
                  aria-label="Previous step"
                  title="Previous"
                >
                  <ArrowLeft size={16} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className={`tour-nav-circle is-next${isLast ? ' is-done' : ''}`}
                onClick={handleNext}
                aria-label={isLast ? 'Finish guide' : 'Next step'}
                title={isLast ? 'Done' : 'Next'}
              >
                {isLast ? (
                  <Check size={17} strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <ArrowRight size={17} strokeWidth={2.1} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

import {
  ArrowLeft,
  ArrowRight,
  Check,
  HelpCircle,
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
import { Button } from '@/components/ui/button';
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
  /** Optional shortcut hint rendered inline in the footer note (e.g. "Press / or Ctrl+K"). */
  tip?: string | undefined;
}

interface OnboardingTourProps {
  tourId: OnboardingTourId;
  steps: readonly OnboardingStep[];
  /** Controlled open trigger incremented when user clicks the replay "Guide" button. */
  replaySignal?: number | undefined;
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
  // Skip hidden / zero-size elements cleanly (e.g. responsive-only controls).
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
 * Zero-dependency animated spotlight tour designed for smooth frame pacing on
 * low-end devices:
 * - Uses 4 plain fixed edge panels around the cutout so the background dims
 *   and blurs while the focused control remains crisp (no SVG masks or canvas).
 * - Positions the ring and card exclusively with `transform: translate3d(...)`.
 * - Coalesces DOM measurements through `requestAnimationFrame` + `ResizeObserver`.
 * - Automatically disables backdrop blur on low-core, low-memory, Data-Saver,
 *   or reduced-motion devices.
 */
export function OnboardingTour({ tourId, steps, replaySignal = 0 }: OnboardingTourProps) {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [blurEnabled, setBlurEnabled] = useState(false);
  const [viewport, setViewport] = useState<TourSize>({ width: 1280, height: 800 });
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [cardSize, setCardSize] = useState<TourSize>({ width: 392, height: 280 });
  const [stepAnimKey, setStepAnimKey] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardSizeRef = useRef<TourSize>({ width: 392, height: 280 });
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingAutoStartRef = useRef(false);
  const lastReplayRef = useRef(replaySignal);

  const currentStep = steps[stepIndex] ?? steps[0];

  useEffect(() => {
    setMounted(true);
    setBlurEnabled(detectTourBlurSupport());
    setViewport(getViewportSize());
  }, []);

  const closeTour = useCallback(() => {
    setOpen(false);
    pendingAutoStartRef.current = false;
    markOnboardingTourCompleted(getSafeLocalStorage(), tourId);
    const restoreEl = previousFocusRef.current;
    previousFocusRef.current = null;
    if (restoreEl && typeof restoreEl.focus === 'function' && document.contains(restoreEl)) {
      window.requestAnimationFrame(() => restoreEl.focus({ preventScroll: true }));
    }
  }, [tourId]);

  const startTour = useCallback(() => {
    if (!steps.length) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStepIndex(0);
    setStepAnimKey(k => k + 1);
    setViewport(getViewportSize());
    setBlurEnabled(detectTourBlurSupport());
    setOpen(true);
  }, [steps.length]);

  // Auto-open on first visit ONLY after the page settles and never over the weekly timetable popup.
  useEffect(() => {
    if (!mounted || !steps.length) return;
    if (!shouldShowOnboardingTour(getSafeLocalStorage(), tourId)) return;

    let timerId: number | undefined;
    const scheduleOpen = (delayMs: number) => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        if (isTimetablePopupOpen()) {
          pendingAutoStartRef.current = true;
          return;
        }
        pendingAutoStartRef.current = false;
        startTour();
      }, delayMs);
    };

    if (isTimetablePopupOpen()) {
      pendingAutoStartRef.current = true;
    } else {
      scheduleOpen(420);
    }

    const onPopupChange = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      if (detail?.open === false && pendingAutoStartRef.current) {
        if (shouldShowOnboardingTour(getSafeLocalStorage(), tourId)) {
          scheduleOpen(340);
        } else {
          pendingAutoStartRef.current = false;
        }
      }
    };

    window.addEventListener(TIMETABLE_POPUP_EVENT, onPopupChange);
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      window.removeEventListener(TIMETABLE_POPUP_EVENT, onPopupChange);
    };
  }, [mounted, steps.length, tourId, startTour]);

  // Explicit user-triggered replay bypasses the weekly timetable auto-wait and resets to step 1.
  useEffect(() => {
    if (replaySignal === lastReplayRef.current) return;
    lastReplayRef.current = replaySignal;
    if (replaySignal > 0) startTour();
  }, [replaySignal, startTour]);

  // Focus the dialog card when the tour opens so keyboard users land inside immediately.
  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      cardRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  // Measure target element cleanly with rAF coalescing and ResizeObserver.
  useEffect(() => {
    if (!open || !currentStep) return;

    let rafId: number | null = null;
    let scrollTimer: number | undefined;
    let settleTimer: number | undefined;
    let activeEl: HTMLElement | null = null;

    const measureNow = () => {
      const vp = getViewportSize();
      setViewport(prev => (prev.width === vp.width && prev.height === vp.height ? prev : vp));
      const el = resolveTargetElement(currentStep.target);
      activeEl = el;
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
      if (activeEl) activeEl.removeAttribute('data-tour-active-target');
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('scroll', scheduleMeasure, true);
    };
  }, [open, currentStep]);

  // Measure the rendered tooltip card height so placement clamping is exact.
  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (width > 0 && height > 0) {
      cardSizeRef.current = { width, height };
      setCardSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
  }, [open, stepIndex, viewport.width]);

  const goToStep = useCallback((nextIndex: number) => {
    const bounded = Math.max(0, Math.min(nextIndex, steps.length - 1));
    setStepIndex(bounded);
    setStepAnimKey(k => k + 1);
  }, [steps.length]);

  const handleNext = useCallback(() => {
    if (stepIndex >= steps.length - 1) {
      closeTour();
    } else {
      goToStep(stepIndex + 1);
    }
  }, [stepIndex, steps.length, closeTour, goToStep]);

  const handleBack = useCallback(() => {
    if (stepIndex > 0) goToStep(stepIndex - 1);
  }, [stepIndex, goToStep]);

  // Keyboard navigation: Escape exits, Left/Right moves between steps.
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
        cardSize: { width: Math.min(404, viewport.width - (viewport.width <= 640 ? 24 : 36)), height: cardSize.height },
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

  const renderPanel = (name: keyof typeof panels) => {
    const p = panels[name];
    if (p.width <= 0 || p.height <= 0) return null;
    return (
      <div
        key={name}
        className={backdropClass}
        aria-hidden="true"
        onClick={closeTour}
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
      {/* 4 non-overlapping edge panels keep the spotlight cutout crystal sharp */}
      {renderPanel('top')}
      {renderPanel('right')}
      {renderPanel('bottom')}
      {renderPanel('left')}

      {/* GPU-composited spotlight ring */}
      {spotlight && spotlight.width > 0 && spotlight.height > 0 && (
        <div
          className="tour-spotlight-ring"
          aria-hidden="true"
          style={{
            width: `${spotlight.width}px`,
            height: `${spotlight.height}px`,
            transform: `translate3d(${spotlight.left}px, ${spotlight.top}px, 0)`,
          }}
        />
      )}

      {/* Floating accessible tour card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className={`tour-card${placement.mode === 'centered' ? ' is-centered' : ''}`}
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

          <div key={stepAnimKey} className="tour-step-body">
            <h2 id={titleId} className="tour-title">
              {currentStep.title}
            </h2>
            <p id={descId} className="tour-description">
              {currentStep.description}
            </p>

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
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="tour-nav-btn"
                  onClick={handleBack}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Back
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                className="tour-nav-btn tour-nav-btn-primary"
                onClick={handleNext}
              >
                {isLast ? (
                  <>
                    Done
                    <Check size={14} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Next
                    <ArrowRight size={14} aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { clampZoom, nextDoubleTapZoom, nextZoomLevel } from "@/lib/pdf-viewer";

interface UsePinchZoomOptions {
  containerRef: RefObject<HTMLElement | null>;
  /** Optional inner content stack to receive GPU-composited FLIP zoom animations. */
  contentRef?: RefObject<HTMLElement | null> | undefined;
  initialZoom?: number | undefined;
  /** Delay before committing live preview zoom to high-DPI canvas re-render. */
  settleDelayMs?: number | undefined;
  /** When true, touch pinch & double-tap zoom are paused so drawing feels exact. */
  disabled?: boolean | undefined;
  /** Fired right before a double-tap/double-click toggles zoom so parents can ignore tap UI toggles. */
  onDoubleTapZoom?: (() => void) | undefined;
}

interface UsePinchZoomResult {
  zoom: number;
  settledZoom: number;
  isZooming: boolean;
  zoomTo: (next: number, immediate?: boolean, animate?: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  toggleDoubleTapZoom: (clientX?: number, clientY?: number) => void;
}

const INTERACTIVE_SELECTOR = "button, a, input, select, textarea, [role='button'], [role='menuitem']";
const DOUBLE_TAP_MAX_DELAY_MS = 310;
const DOUBLE_TAP_MAX_MOVE_PX = 10;
const DOUBLE_TAP_MAX_DIST_PX = 30;
const ZOOM_ANIM_MS = 185;

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(INTERACTIVE_SELECTOR));
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Manages silky-smooth zoom with live GPU-composited FLIP animation and
 * debounced high-DPI canvas re-rasterization (`settledZoom`).
 *
 * Supports:
 * - Trackpad / desktop `Ctrl/Cmd + wheel` anchored to the cursor
 * - Touch two-finger pinch-to-zoom anchored to the gesture midpoint
 * - Double-tap (touch) & double-click (desktop) zoom in/out anchored to the tap point
 * - Discrete preset stepping through `PDF_ZOOM_LEVELS` with GPU FLIP easing
 */
export function usePinchZoom({
  containerRef,
  contentRef,
  initialZoom = 1,
  settleDelayMs = 170,
  disabled = false,
  onDoubleTapZoom,
}: UsePinchZoomOptions): UsePinchZoomResult {
  const [zoom, setZoom] = useState(() => clampZoom(initialZoom));
  const [settledZoom, setSettledZoom] = useState(() => clampZoom(initialZoom));
  const [isZooming, setIsZooming] = useState(false);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const onDoubleTapZoomRef = useRef(onDoubleTapZoom);
  onDoubleTapZoomRef.current = onDoubleTapZoom;

  const settleTimerRef = useRef<number | null>(null);
  const flipAnimRef = useRef<Animation | null>(null);
  const pendingAnchorRef = useRef<{
    ratioX: number;
    ratioY: number;
    prevZoom: number;
    nextZoom: number;
    animate: boolean;
    nextAnchorInContentX: number;
    nextAnchorInContentY: number;
  } | null>(null);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const cancelFlipAnim = useCallback(() => {
    if (flipAnimRef.current) {
      flipAnimRef.current.cancel();
      flipAnimRef.current = null;
    }
  }, []);

  const scheduleSettle = useCallback(
    (target: number, extraDelay = 0) => {
      clearSettleTimer();
      setIsZooming(true);
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        setSettledZoom(target);
        setIsZooming(false);
      }, settleDelayMs + extraDelay);
    },
    [clearSettleTimer, settleDelayMs],
  );

  const applyScrollAnchor = useCallback(
    (
      prevZoom: number,
      nextZoom: number,
      clientX?: number,
      clientY?: number,
      animate = false,
    ) => {
      const container = containerRef.current;
      if (!container || prevZoom <= 0 || Math.abs(nextZoom - prevZoom) < 0.0005) return;
      // Read ALL layout rects BEFORE any DOM/scroll writes to avoid forced synchronous reflow.
      const rect = container.getBoundingClientRect();
      const content = contentRef?.current;
      const contentRect = animate && content ? content.getBoundingClientRect() : null;
      const relX = clientX !== undefined ? clientX - rect.left : rect.width * 0.5;
      const relY = clientY !== undefined ? clientY - rect.top : rect.height * 0.35;
      const contentX = container.scrollLeft + relX;
      const contentY = container.scrollTop + relY;
      const factor = nextZoom / prevZoom;

      const prevAnchorInContentX = contentRect ? rect.left + relX - contentRect.left : contentX;
      const prevAnchorInContentY = contentRect ? rect.top + relY - contentRect.top : contentY;

      pendingAnchorRef.current = {
        ratioX: contentX * factor - relX,
        ratioY: contentY * factor - relY,
        prevZoom,
        nextZoom,
        animate: animate && !prefersReducedMotion(),
        nextAnchorInContentX: prevAnchorInContentX * factor,
        nextAnchorInContentY: prevAnchorInContentY * factor,
      };
    },
    [containerRef, contentRef],
  );

  useLayoutEffect(() => {
    const anchor = pendingAnchorRef.current;
    const container = containerRef.current;
    if (!anchor || !container) return;
    pendingAnchorRef.current = null;

    container.scrollLeft = Math.max(0, anchor.ratioX);
    container.scrollTop = Math.max(0, anchor.ratioY);

    const content = contentRef?.current;
    if (anchor.animate && content && typeof content.animate === "function") {
      cancelFlipAnim();
      const invScale = anchor.prevZoom / anchor.nextZoom;
      const dx = anchor.nextAnchorInContentX * (1 - invScale);
      const dy = anchor.nextAnchorInContentY * (1 - invScale);

      content.style.transformOrigin = "0 0";
      const anim = content.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${invScale})` },
          { transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        {
          duration: ZOOM_ANIM_MS,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        },
      );
      flipAnimRef.current = anim;
      anim.onfinish = () => {
        if (flipAnimRef.current === anim) {
          flipAnimRef.current = null;
          content.style.transformOrigin = "";
        }
      };
      anim.oncancel = () => {
        if (flipAnimRef.current === anim) {
          flipAnimRef.current = null;
          content.style.transformOrigin = "";
        }
      };
    }
  }, [cancelFlipAnim, containerRef, contentRef, zoom]);

  const zoomTo = useCallback(
    (next: number, immediate = false, animate = true) => {
      const clamped = clampZoom(next);
      const prev = zoomRef.current;
      if (Math.abs(clamped - prev) < 0.0005 && !immediate) return;
      const shouldAnimate = animate && !immediate && Math.abs(clamped - prev) >= 0.01;
      applyScrollAnchor(prev, clamped, undefined, undefined, shouldAnimate);
      zoomRef.current = clamped;
      setZoom(clamped);
      if (immediate && !shouldAnimate) {
        clearSettleTimer();
        setSettledZoom(clamped);
        setIsZooming(false);
      } else {
        scheduleSettle(clamped, shouldAnimate ? 60 : 0);
      }
    },
    [applyScrollAnchor, clearSettleTimer, scheduleSettle],
  );

  const toggleDoubleTapZoom = useCallback(
    (clientX?: number, clientY?: number) => {
      const prev = zoomRef.current;
      const next = nextDoubleTapZoom(prev);
      if (Math.abs(next - prev) < 0.0005) return;
      applyScrollAnchor(prev, next, clientX, clientY, true);
      zoomRef.current = next;
      setZoom(next);
      scheduleSettle(next, 60);
    },
    [applyScrollAnchor, scheduleSettle],
  );

  const zoomIn = useCallback(() => {
    zoomTo(nextZoomLevel(zoomRef.current, 1));
  }, [zoomTo]);

  const zoomOut = useCallback(() => {
    zoomTo(nextZoomLevel(zoomRef.current, -1));
  }, [zoomTo]);

  const resetZoom = useCallback(() => {
    zoomTo(1);
  }, [zoomTo]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let pinchMidX = 0;
    let pinchMidY = 0;

    let tapStart: { x: number; y: number; time: number } | null = null;
    let lastTap: { x: number; y: number; time: number } | null = null;
    let lastTouchDoubleTapAt = 0;

    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      cancelFlipAnim();
      const prev = zoomRef.current;
      // Exponential delta gives silky precision on both trackpads and notched wheels.
      const step = Math.exp(-e.deltaY * 0.0022);
      const next = clampZoom(prev * step);
      if (Math.abs(next - prev) < 0.0005) return;
      applyScrollAnchor(prev, next, e.clientX, e.clientY, false);
      zoomRef.current = next;
      setZoom(next);
      scheduleSettle(next);
    };

    const getTouchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const handleTouchStart = (e: TouchEvent) => {
      if (disabled) {
        tapStart = null;
        return;
      }
      if (e.touches.length === 2) {
        tapStart = null;
        lastTap = null;
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        if (!t1 || !t2) return;
        pinchStartDist = getTouchDist(t1, t2);
        pinchStartZoom = zoomRef.current;
        pinchMidX = (t1.clientX + t2.clientX) * 0.5;
        pinchMidY = (t1.clientY + t2.clientY) * 0.5;
        return;
      }
      if (e.touches.length === 1 && !isInteractiveTarget(e.target)) {
        const t = e.touches[0];
        if (t) {
          tapStart = { x: t.clientX, y: t.clientY, time: performance.now() };
        }
      } else {
        tapStart = null;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (disabled) return;
      if (e.touches.length === 1 && tapStart) {
        const t = e.touches[0];
        if (t && Math.hypot(t.clientX - tapStart.x, t.clientY - tapStart.y) > DOUBLE_TAP_MAX_MOVE_PX) {
          // Finger dragged to scroll — not a tap.
          tapStart = null;
        }
      }
      if (e.touches.length !== 2 || pinchStartDist <= 0) return;
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      if (!t1 || !t2) return;
      e.preventDefault();
      cancelFlipAnim();
      const dist = getTouchDist(t1, t2);
      const prev = zoomRef.current;
      const next = clampZoom(pinchStartZoom * (dist / pinchStartDist));
      if (Math.abs(next - prev) < 0.001) return;
      applyScrollAnchor(prev, next, pinchMidX, pinchMidY, false);
      zoomRef.current = next;
      setZoom(next);
      scheduleSettle(next);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist = 0;
      }
      if (disabled || !tapStart || e.touches.length > 0) {
        if (e.touches.length > 0) tapStart = null;
        return;
      }
      const start = tapStart;
      tapStart = null;
      const touch = e.changedTouches[0];
      if (!touch) return;
      const now = performance.now();
      const moved = Math.hypot(touch.clientX - start.x, touch.clientY - start.y);
      if (moved > DOUBLE_TAP_MAX_MOVE_PX || now - start.time > DOUBLE_TAP_MAX_DELAY_MS) {
        return;
      }
      if (
        lastTap &&
        now - lastTap.time <= DOUBLE_TAP_MAX_DELAY_MS &&
        Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) <= DOUBLE_TAP_MAX_DIST_PX
      ) {
        // Genuine double-tap — prevent synthetic dblclick / browser zoom.
        if (e.cancelable) e.preventDefault();
        lastTap = null;
        lastTouchDoubleTapAt = now;
        onDoubleTapZoomRef.current?.();
        toggleDoubleTapZoom(touch.clientX, touch.clientY);
      } else {
        lastTap = { x: touch.clientX, y: touch.clientY, time: now };
      }
    };

    const handleTouchCancel = () => {
      pinchStartDist = 0;
      tapStart = null;
    };

    const handleDblClick = (e: MouseEvent) => {
      if (disabled || isInteractiveTarget(e.target)) return;
      if (performance.now() - lastTouchDoubleTapAt < 500) return;
      onDoubleTapZoomRef.current?.();
      toggleDoubleTapZoom(e.clientX, e.clientY);
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    container.addEventListener("touchstart", handleTouchStart, { passive: true });
    container.addEventListener("touchmove", handleTouchMove, { passive: false });
    container.addEventListener("touchend", handleTouchEnd, { passive: false });
    container.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    container.addEventListener("dblclick", handleDblClick);

    return () => {
      container.removeEventListener("wheel", handleWheel);
      container.removeEventListener("touchstart", handleTouchStart);
      container.removeEventListener("touchmove", handleTouchMove);
      container.removeEventListener("touchend", handleTouchEnd);
      container.removeEventListener("touchcancel", handleTouchCancel);
      container.removeEventListener("dblclick", handleDblClick);
      clearSettleTimer();
      cancelFlipAnim();
    };
  }, [
    applyScrollAnchor,
    cancelFlipAnim,
    clearSettleTimer,
    containerRef,
    disabled,
    scheduleSettle,
    toggleDoubleTapZoom,
  ]);

  return {
    zoom,
    settledZoom,
    isZooming,
    zoomTo,
    zoomIn,
    zoomOut,
    resetZoom,
    toggleDoubleTapZoom,
  };
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Minus, Move, Plus, RotateCcw } from 'lucide-react';
import { logDevEvent } from '@/lib/dev-console';

const MIN_ZOOM = 0.55;
const MAX_ZOOM = 1.85;
const ZOOM_STEP = 0.12;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, button, a, label, [role="button"]'));
}

interface AdminPasscodeCanvasProps {
  children: ReactNode;
}

/**
 * Tactile dotted-grid canvas for the Admin unlock card:
 * - Drag the card freely across the canvas (pointer capture; skips inputs/buttons)
 * - Resize via Ctrl/Cmd+Scroll, trackpad pinch, or two-finger touch pinch (0.55x–1.85x)
 * - Reset anytime via the corner HUD strip
 */
export function AdminPasscodeCanvas({ children }: AdminPasscodeCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const touchPointsRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ distance: number; zoom: number } | null>(null);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const resetView = useCallback(() => {
    setOffset({ x: 0, y: 0 });
    setZoom(1);
    logDevEvent('ui', 'Admin canvas reset', { level: 'info', detail: '0, 0 · 100%' });
  }, []);

  const nudgeZoom = useCallback((delta: number) => {
    setZoom((prev) => clampZoom(prev + delta));
  }, []);

  // Ctrl/Cmd + Scroll (and trackpad pinch, which browsers report as wheel + ctrlKey)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      setZoom((prev) => clampZoom(prev * factor));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointsRef.current.size === 2) {
        const pts = Array.from(touchPointsRef.current.values());
        const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        pinchStartRef.current = { distance: Math.max(1, dist), zoom: zoomRef.current };
        dragRef.current = null;
        setDragging(false);
        return;
      }
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isInteractiveTarget(e.target)) return;

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touchPointsRef.current.has(e.pointerId)) {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointsRef.current.size === 2 && pinchStartRef.current) {
        const pts = Array.from(touchPointsRef.current.values());
        const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        const nextZoom = clampZoom(pinchStartRef.current.zoom * (dist / pinchStartRef.current.distance));
        setZoom(nextZoom);
        return;
      }
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setOffset({
      x: Math.round(drag.originX + (e.clientX - drag.startX)),
      y: Math.round(drag.originY + (e.clientY - drag.startY)),
    });
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      touchPointsRef.current.delete(e.pointerId);
      if (touchPointsRef.current.size < 2) {
        pinchStartRef.current = null;
      }
    }
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragRef.current = null;
      setDragging(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const isModified = offset.x !== 0 || offset.y !== 0 || zoom !== 1;
  const dotStep = Math.max(14, Math.round(24 * zoom));

  return (
    <div
      ref={stageRef}
      className={`lp-admin-canvas${dragging ? ' is-dragging' : ''}`}
      style={{ backgroundSize: `${dotStep}px ${dotStep}px` }}
      onPointerDown={onStagePointerDown}
      onPointerMove={onStagePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
    >
      <div
        className={`lp-admin-canvas-card${dragging ? ' is-dragging' : ''}`}
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom})`,
        }}
      >
        {children}
      </div>

      <div className="lp-admin-canvas-hud" role="toolbar" aria-label="Canvas controls">
        <span className="lp-admin-canvas-hint">
          <Move size={13} aria-hidden="true" />
          <span>Drag card · Ctrl+Scroll or pinch to resize</span>
        </span>
        <div className="lp-admin-canvas-controls">
          <button
            type="button"
            className="lp-admin-hud-btn"
            onClick={() => nudgeZoom(-ZOOM_STEP)}
            disabled={zoom <= MIN_ZOOM}
            aria-label="Zoom out"
          >
            <Minus size={14} />
          </button>
          <span className="lp-admin-hud-zoom" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="lp-admin-hud-btn"
            onClick={() => nudgeZoom(ZOOM_STEP)}
            disabled={zoom >= MAX_ZOOM}
            aria-label="Zoom in"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="lp-admin-hud-btn"
            onClick={resetView}
            disabled={!isModified}
            aria-label="Reset position and zoom"
            title="Reset position & zoom"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}

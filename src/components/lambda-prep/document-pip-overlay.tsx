import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GripHorizontal, Maximize2, Minimize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  clampFloatingPosition,
  clampFloatingResize,
  clampFloatingSize,
  fitFloatingRectToViewport,
} from '@/lib/floating-bounds';

export interface DocumentPipOverlayProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Optional extra controls placed on the left side of the header (e.g. slide prev/next). */
  headerExtra?: ReactNode;
  children: (ctx: { zoom: number; width: number }) => ReactNode;
}

function clampPipZoom(next: number): number {
  return Math.max(60, Math.min(200, Math.round(next)));
}

/**
 * Reusable in-site Picture-in-Picture (PiP) floating panel for non-PDF readers
 * (DOCX, PPTX). Matches `PdfPipOverlay`'s exact `.lp-pip-*` chrome, drag, resize,
 * expand/restore, and button / Ctrl+wheel / pinch zoom behavior.
 */
export function DocumentPipOverlay({
  open,
  title,
  onClose,
  headerExtra,
  children,
}: DocumentPipOverlayProps) {
  const [pos, setPos] = useState({ x: 20, y: 96 });
  const [size, setSize] = useState({ w: 380, h: 460 });
  const [zoom, setZoom] = useState(100);
  const [expanded, setExpanded] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const resizeRef = useRef<{ sx: number; sy: number; ow: number; oh: number } | null>(null);
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const zoomRef = useRef(zoom);
  const posRef = useRef(pos);
  const sizeRef = useRef(size);
  posRef.current = pos;
  sizeRef.current = size;

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    if (!open) return;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const pipOpts = { minW: 260, minH: 240, maxW: 400, maxH: 460 };
    const initSize = clampFloatingSize({ w: 400, h: 460 }, viewport, pipOpts);
    const initPos = clampFloatingPosition(
      {
        x: viewport.width - initSize.w - (viewport.width <= 640 ? 10 : 20),
        y: viewport.height - initSize.h - 76,
      },
      initSize,
      viewport,
      pipOpts,
    );
    setSize(initSize);
    setExpanded(false);
    setPos(initPos);

    const onViewportResize = () => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      const fitted = fitFloatingRectToViewport(posRef.current, sizeRef.current, vp, {
        minW: 260,
        minH: 240,
      });
      setSize(fitted.size);
      setPos(fitted.pos);
    };
    window.addEventListener('resize', onViewportResize);
    return () => window.removeEventListener('resize', onViewportResize);
  }, [open]);

  // Support Ctrl/Meta+wheel zoom and two-finger touch pinch zoom inside PiP.
  useEffect(() => {
    if (!open) return;
    const el = viewportRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = -Math.sign(e.deltaY) * Math.min(24, Math.max(8, Math.abs(e.deltaY) * 0.16));
      setZoom((z) => clampPipZoom(z + delta));
    };

    const getTouchDist = (touches: TouchList) => {
      const a = touches[0];
      const b = touches[1];
      if (!a || !b) return 0;
      return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const dist = getTouchDist(e.touches);
        if (dist > 0) {
          pinchRef.current = { startDist: dist, startZoom: zoomRef.current };
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault();
        const dist = getTouchDist(e.touches);
        if (dist > 0 && pinchRef.current.startDist > 0) {
          const scale = dist / pinchRef.current.startDist;
          setZoom(clampPipZoom(pinchRef.current.startZoom * scale));
        }
      }
    };

    const onTouchEnd = () => {
      pinchRef.current = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="lp-pip-panel"
      style={{ left: pos.x, top: pos.y, width: size.w, height: size.h }}
      role="dialog"
      aria-label={`Picture in picture: ${title}`}
      data-testid="doc-pip-panel"
    >
      <div
        className="lp-pip-head"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          setPos(
            clampFloatingPosition(
              { x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) },
              size,
              { width: window.innerWidth, height: window.innerHeight },
            ),
          );
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-bold text-foreground">
          <GripHorizontal size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{title}</span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {headerExtra}
          <button
            type="button"
            className="lp-scratchpad-tool"
            onClick={() => setZoom((z) => clampPipZoom(z - 15))}
            aria-label="Zoom out PiP"
            title="Zoom out (or Ctrl+scroll / pinch)"
          >
            <ZoomOut size={13} />
          </button>
          <span className="min-w-[36px] text-center text-[11px] font-bold tabular-nums text-muted-foreground">
            {zoom}%
          </span>
          <button
            type="button"
            className="lp-scratchpad-tool"
            onClick={() => setZoom((z) => clampPipZoom(z + 15))}
            aria-label="Zoom in PiP"
            title="Zoom in (or Ctrl+scroll / pinch)"
          >
            <ZoomIn size={13} />
          </button>
          <button
            type="button"
            className="lp-scratchpad-tool"
            onClick={() => {
              const nextBig = !expanded;
              const vp = { width: window.innerWidth, height: window.innerHeight };
              const target = nextBig ? { w: 640, h: 620 } : { w: 380, h: 460 };
              const fitted = fitFloatingRectToViewport(pos, target, vp, {
                minW: 260,
                minH: 240,
                maxW: nextBig ? 640 : 400,
                maxH: nextBig ? 620 : 460,
              });
              setExpanded(nextBig);
              setSize(fitted.size);
              setPos(fitted.pos);
            }}
            aria-label="Toggle PiP size"
            title={expanded ? 'Restore size' : 'Expand PiP'}
          >
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            type="button"
            className="lp-island-close"
            onClick={onClose}
            aria-label="Close PiP"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div ref={viewportRef} className="lp-pip-viewport lp-doc-pip-viewport">
        {children({ zoom, width: Math.max(220, size.w - 28) })}
      </div>

      <button
        type="button"
        className="lp-scratchpad-resize lp-pip-resize"
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeRef.current = { sx: e.clientX, sy: e.clientY, ow: size.w, oh: size.h };
        }}
        onPointerMove={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          setSize(
            clampFloatingResize(
              pos,
              { w: r.ow + (e.clientX - r.sx), h: r.oh + (e.clientY - r.sy) },
              { width: window.innerWidth, height: window.innerHeight },
              { minW: 260, minH: 240 },
            ),
          );
        }}
        onPointerUp={() => {
          resizeRef.current = null;
        }}
        onPointerCancel={() => {
          resizeRef.current = null;
        }}
        aria-label="Resize PiP window"
        title="Drag to resize"
      />
    </div>,
    document.body,
  );
}

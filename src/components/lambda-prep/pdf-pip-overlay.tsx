import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { GripHorizontal, Loader2, Maximize2, Minimize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  clampFloatingPosition,
  clampFloatingResize,
  clampFloatingSize,
  fitFloatingRectToViewport,
} from '@/lib/floating-bounds';

interface PdfPipOverlayProps {
  open: boolean;
  pdfDoc: PDFDocumentProxy | null;
  title: string;
  onClose: () => void;
}

function clampPipZoom(next: number): number {
  return Math.max(60, Math.min(240, Math.round(next)));
}

function PipPdfPage({
  pdfDoc,
  pageNumber,
  targetWidth,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  targetWidth: number;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(pageNumber <= 2);
  const [aspect, setAspect] = useState(1.414);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || visible) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    void pdfDoc.getPage(pageNumber).then((page) => {
      if (cancelled) return;
      const baseVp = page.getViewport({ scale: 1 });
      if (baseVp.width > 0) setAspect(baseVp.height / baseVp.width);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(180, targetWidth);
      const scale = (cssW / baseVp.width) * dpr;
      const vp = page.getViewport({ scale });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${Math.round(vp.height / dpr)}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderTask = page.render({ canvasContext: ctx, viewport: vp, canvas });
      return renderTask.promise.catch(() => {});
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, targetWidth, visible]);

  return (
    <div
      ref={wrapRef}
      className="lp-pip-page"
      style={{ width: `${targetWidth}px`, minHeight: `${Math.round(targetWidth * aspect)}px` }}
    >
      <canvas ref={canvasRef} className="lp-pip-canvas" />
    </div>
  );
}

/**
 * In-site Picture-in-Picture (PiP) floating PDF.js viewer — NOT a Drive iframe
 * and NOT browser PiP. Supports button zoom, Ctrl/Meta+Wheel zoom, and
 * two-finger touch pinch-to-zoom just like the main PDF viewer.
 */
export function PdfPipOverlay({ open, pdfDoc, title, onClose }: PdfPipOverlayProps) {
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
      { x: viewport.width - initSize.w - (viewport.width <= 640 ? 10 : 20), y: viewport.height - initSize.h - 76 },
      initSize,
      viewport,
      pipOpts,
    );
    setSize(initSize);
    setExpanded(false);
    setPos(initPos);

    const onViewportResize = () => {
      const vp = { width: window.innerWidth, height: window.innerHeight };
      const fitted = fitFloatingRectToViewport(posRef.current, sizeRef.current, vp, { minW: 260, minH: 240 });
      setSize(fitted.size);
      setPos(fitted.pos);
    };
    window.addEventListener('resize', onViewportResize);
    return () => window.removeEventListener('resize', onViewportResize);
  }, [open]);

  // Attach Ctrl/Meta+Wheel zoom + two-finger pinch-to-zoom on PiP viewport.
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

  const basePageWidth = Math.max(220, size.w - 28);
  const renderWidth = Math.round((basePageWidth * zoom) / 100);
  const pageCount = pdfDoc?.numPages ?? 0;

  return createPortal(
    <div
      className="lp-pip-panel"
      style={{ left: pos.x, top: pos.y, width: size.w, height: size.h }}
      role="dialog"
      aria-label={`Picture in picture: ${title}`}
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
              {
                x: d.ox + (e.clientX - d.sx),
                y: d.oy + (e.clientY - d.sy),
              },
              size,
              { width: window.innerWidth, height: window.innerHeight },
            ),
          );
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-bold text-foreground">
          <GripHorizontal size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{title}</span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="lp-scratchpad-tool"
            onClick={() => setZoom((z) => clampPipZoom(z - 20))}
            aria-label="Zoom out PiP"
            title="Zoom out (or Ctrl+scroll / pinch)"
          >
            <ZoomOut size={13} />
          </button>
          <span className="min-w-[38px] text-center text-[11px] font-bold tabular-nums text-muted-foreground">
            {zoom}%
          </span>
          <button
            type="button"
            className="lp-scratchpad-tool"
            onClick={() => setZoom((z) => clampPipZoom(z + 20))}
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

      <div ref={viewportRef} className="lp-pip-viewport">
        {pdfDoc && pageCount > 0 ? (
          <div className="lp-pip-pages">
            {Array.from({ length: pageCount }, (_, i) => (
              <PipPdfPage
                key={i + 1}
                pdfDoc={pdfDoc}
                pageNumber={i + 1}
                targetWidth={renderWidth}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
            <Loader2 size={20} className="animate-spin text-primary" />
            <span>Loading PDF pages into PiP…</span>
          </div>
        )}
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
        onPointerUp={() => { resizeRef.current = null; }}
        onPointerCancel={() => { resizeRef.current = null; }}
        aria-label="Resize PiP window"
        title="Drag to resize"
      />
    </div>,
    document.body,
  );
}

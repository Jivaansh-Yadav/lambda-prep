import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import {
  INK_COLORS,
  computeRelativePointWidth,
  createInkStrokeId,
  eraseStrokeAtPoint,
  normalizePointerPoint,
  traceRelativeRibbonPath,
  traceSmoothStrokePath,
  type InkPoint,
  type InkStroke,
  type InkStrokeStyle,
  type InkTool,
} from "@/lib/pdf-viewer";

interface PdfInkLayerProps {
  pageNumber: number;
  strokes: readonly InkStroke[];
  active: boolean;
  tool: InkTool;
  color: string;
  penWidth: number;
  highlighterWidth: number;
  inkStyle: InkStrokeStyle;
  inverted: boolean;
  width: number;
  height: number;
  dprCap?: number | undefined;
  onStrokeCommit: (pageNumber: number, stroke: InkStroke) => void;
  onStrokesReplace: (pageNumber: number, nextStrokes: InkStroke[]) => void;
}

function getHighlighterAlpha(color: string): number {
  const match = INK_COLORS.find((c) => c.value.toLowerCase() === color.toLowerCase());
  return match?.highlighterAlpha ?? 0.34;
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<InkStroke, "tool" | "color" | "width" | "inkStyle" | "points">,
  cssWidth: number,
  cssHeight: number,
  inverted: boolean,
): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  const baseWidthPx = Math.max(1.25, stroke.width * cssWidth);
  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = getHighlighterAlpha(stroke.color);
    // Keep highlighter translucent and legible over both white and dark-inverted pages.
    ctx.globalCompositeOperation = inverted ? "screen" : "multiply";
    ctx.lineCap = "square";
    ctx.lineJoin = "round";
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = baseWidthPx;
    traceSmoothStrokePath(ctx, stroke.points, cssWidth, cssHeight);
    ctx.stroke();
  } else if (stroke.inkStyle === "relative") {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = stroke.color;
    traceRelativeRibbonPath(ctx, stroke.points, baseWidthPx, cssWidth, cssHeight);
    ctx.fill();
  } else {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = baseWidthPx;
    traceSmoothStrokePath(ctx, stroke.points, cssWidth, cssHeight);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Transparent per-page ink annotation overlay.
 * - Supports lightweight single-fill Excalidraw-style stroke-relative pen ink
 * - Uses bounding-box-accelerated pixel/segment erasing so partial strokes split cleanly
 * - Throttles live redraws to `requestAnimationFrame` to stay smooth on low-end devices
 */
export function PdfInkLayer({
  pageNumber,
  strokes,
  active,
  tool,
  color,
  penWidth,
  highlighterWidth,
  inkStyle,
  inverted,
  width,
  height,
  dprCap = 1.75,
  onStrokeCommit,
  onStrokesReplace,
}: PdfInkLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const livePointsRef = useRef<InkPoint[] | null>(null);
  const lastSampleTimeRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);
  const workingStrokesRef = useRef<InkStroke[] | null>(null);
  const eraseDirtyRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  const redraw = useCallback(
    (previewPoints?: readonly InkPoint[] | null) => {
      const canvas = canvasRef.current;
      if (!canvas || width <= 0 || height <= 0) return;

      const activeList = workingStrokesRef.current ?? strokes;
      const hasPreview = Boolean(previewPoints && previewPoints.length > 0 && tool !== "eraser");
      if (!active && activeList.length === 0 && !hasPreview) {
        if (canvas.width !== 0 || canvas.height !== 0) {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      const targetW = Math.max(1, Math.round(width * dpr));
      const targetH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (const stroke of activeList) {
        drawStroke(ctx, stroke, width, height, inverted);
      }

      if (previewPoints && previewPoints.length > 0 && tool !== "eraser") {
        drawStroke(
          ctx,
          {
            tool,
            color,
            width: tool === "highlighter" ? highlighterWidth : penWidth,
            inkStyle: tool === "pen" ? inkStyle : "uniform",
            points: previewPoints as InkPoint[],
          },
          width,
          height,
          inverted,
        );
      }
    },
    [active, color, dprCap, height, highlighterWidth, inkStyle, inverted, penWidth, strokes, tool, width],
  );

  const scheduleRedraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      redraw(livePointsRef.current);
    });
  }, [redraw]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    redraw(livePointsRef.current);
  }, [redraw]);

  const eraseAtPoint = useCallback(
    (pt: InkPoint) => {
      const currentList = workingStrokesRef.current ?? strokes;
      let anyChanged = false;
      const nextList: InkStroke[] = [];
      for (const stroke of currentList) {
        const res = eraseStrokeAtPoint(stroke, pt, 0.018);
        if (res.changed) {
          anyChanged = true;
          nextList.push(...res.remaining);
        } else {
          nextList.push(stroke);
        }
      }
      if (anyChanged) {
        workingStrokesRef.current = nextList;
        eraseDirtyRef.current = true;
        scheduleRedraw();
      }
    },
    [scheduleRedraw, strokes],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!active || e.button > 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    e.stopPropagation();
    canvas.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    const pt = normalizePointerPoint(e.clientX, e.clientY, canvas.getBoundingClientRect());
    if (tool === "eraser") {
      workingStrokesRef.current = [...strokes];
      eraseDirtyRef.current = false;
      eraseAtPoint(pt);
      return;
    }

    const now = performance.now();
    lastSampleTimeRef.current = now;
    if (tool === "pen" && inkStyle === "relative") {
      const w = computeRelativePointWidth(undefined, pt, 16, e.pressure);
      livePointsRef.current = [{ ...pt, w }];
    } else {
      livePointsRef.current = [pt];
    }
    scheduleRedraw();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!active || activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    e.stopPropagation();

    const pt = normalizePointerPoint(e.clientX, e.clientY, canvas.getBoundingClientRect());
    if (tool === "eraser") {
      eraseAtPoint(pt);
      return;
    }

    const pts = livePointsRef.current;
    if (!pts) return;
    const last = pts[pts.length - 1];
    // Thin out micro-jitter points so saved strokes stay compact and smooth.
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.0024) {
      return;
    }
    const now = performance.now();
    const dt = now - lastSampleTimeRef.current;
    lastSampleTimeRef.current = now;
    if (tool === "pen" && inkStyle === "relative") {
      const w = computeRelativePointWidth(last, pt, dt, e.pressure);
      pts.push({ ...pt, w });
    } else {
      pts.push(pt);
    }
    scheduleRedraw();
  };

  const finishPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    activePointerIdRef.current = null;

    if (tool === "eraser") {
      const next = workingStrokesRef.current;
      const didChange = eraseDirtyRef.current;
      workingStrokesRef.current = null;
      eraseDirtyRef.current = false;
      if (didChange && next) {
        onStrokesReplace(pageNumber, next);
      } else {
        redraw(null);
      }
      return;
    }

    const pts = livePointsRef.current;
    livePointsRef.current = null;
    if (pts && pts.length > 0) {
      const stroke: InkStroke = {
        id: createInkStrokeId(),
        tool,
        color,
        width: tool === "highlighter" ? highlighterWidth : penWidth,
        ...(tool === "pen" && inkStyle === "relative" ? { inkStyle: "relative" } : {}),
        points: pts,
      };
      onStrokeCommit(pageNumber, stroke);
    } else {
      redraw(null);
    }
  };

  const cursorClass = !active
    ? ""
    : tool === "eraser"
      ? "is-eraser"
      : tool === "highlighter"
        ? "is-highlighter"
        : "is-pen";

  return (
    <canvas
      ref={canvasRef}
      className={`pdf-ink-layer${active ? " is-active" : ""}${cursorClass ? ` ${cursorClass}` : ""}`}
      aria-hidden={!active}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
    />
  );
}

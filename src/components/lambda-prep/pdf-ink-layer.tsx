import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import {
  INK_COLORS,
  createInkStrokeId,
  hitTestStroke,
  normalizePointerPoint,
  traceSmoothStrokePath,
  type InkPoint,
  type InkStroke,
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
  inverted: boolean;
  width: number;
  height: number;
  dprCap?: number | undefined;
  onStrokeCommit: (pageNumber: number, stroke: InkStroke) => void;
  onStrokeErase: (pageNumber: number, strokeIds: string[]) => void;
}

function getHighlighterAlpha(color: string): number {
  const match = INK_COLORS.find((c) => c.value.toLowerCase() === color.toLowerCase());
  return match?.highlighterAlpha ?? 0.34;
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<InkStroke, "tool" | "color" | "width" | "points">,
  cssWidth: number,
  cssHeight: number,
  inverted: boolean,
): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.lineCap = stroke.tool === "highlighter" ? "square" : "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = Math.max(1.25, stroke.width * cssWidth);
  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = getHighlighterAlpha(stroke.color);
    // Keep highlighter translucent and legible over both white and dark-inverted pages.
    ctx.globalCompositeOperation = inverted ? "screen" : "multiply";
  } else {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
  traceSmoothStrokePath(ctx, stroke.points, cssWidth, cssHeight);
  ctx.stroke();
  ctx.restore();
}

/**
 * Transparent per-page ink annotation overlay styled after Firefox PDF.js.
 * Renders committed strokes using smooth quadratic Bézier paths and streams
 * live strokes directly to canvas at 60fps without triggering React renders
 * per pointer move.
 */
export function PdfInkLayer({
  pageNumber,
  strokes,
  active,
  tool,
  color,
  penWidth,
  highlighterWidth,
  inverted,
  width,
  height,
  dprCap = 1.75,
  onStrokeCommit,
  onStrokeErase,
}: PdfInkLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const livePointsRef = useRef<InkPoint[] | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const erasedIdsRef = useRef<Set<string>>(new Set());

  const redraw = useCallback(
    (previewPoints?: readonly InkPoint[] | null) => {
      const canvas = canvasRef.current;
      if (!canvas || width <= 0 || height <= 0) return;

      // Skip allocating multi-MB GPU backing buffers when there is nothing to draw.
      const hasPreview = Boolean(previewPoints && previewPoints.length > 0 && tool !== "eraser");
      if (!active && strokes.length === 0 && !hasPreview) {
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

      for (const stroke of strokes) {
        if (erasedIdsRef.current.has(stroke.id)) continue;
        drawStroke(ctx, stroke, width, height, inverted);
      }

      if (previewPoints && previewPoints.length > 0 && tool !== "eraser") {
        drawStroke(
          ctx,
          {
            tool,
            color,
            width: tool === "highlighter" ? highlighterWidth : penWidth,
            points: previewPoints as InkPoint[],
          },
          width,
          height,
          inverted,
        );
      }
    },
    [active, color, dprCap, height, highlighterWidth, inverted, penWidth, strokes, tool, width],
  );

  useEffect(() => {
    redraw(livePointsRef.current);
  }, [redraw]);

  const eraseAtPoint = useCallback(
    (pt: InkPoint) => {
      const newlyErased: string[] = [];
      for (const stroke of strokes) {
        if (erasedIdsRef.current.has(stroke.id)) continue;
        if (hitTestStroke(stroke, pt, 0.02)) {
          erasedIdsRef.current.add(stroke.id);
          newlyErased.push(stroke.id);
        }
      }
      if (newlyErased.length > 0) {
        redraw(null);
      }
    },
    [redraw, strokes],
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
      erasedIdsRef.current = new Set();
      eraseAtPoint(pt);
      return;
    }

    livePointsRef.current = [pt];
    redraw(livePointsRef.current);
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
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.0022) {
      return;
    }
    pts.push(pt);
    redraw(pts);
  };

  const finishPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    activePointerIdRef.current = null;

    if (tool === "eraser") {
      const ids = Array.from(erasedIdsRef.current);
      erasedIdsRef.current = new Set();
      if (ids.length > 0) {
        onStrokeErase(pageNumber, ids);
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

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  INK_COLORS,
  computeRelativePointWidth,
  createInkStrokeId,
  eraseStrokeAtPoint,
  hitTestStroke,
  normalizePointerPoint,
  resolveInkFont,
  resolveInkFontCss,
  traceRelativeRibbonPath,
  traceSmoothStrokePath,
  type InkFontId,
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
  eraserRadius?: number | undefined;
  inkStyle: InkStrokeStyle;
  textFont?: InkFontId | undefined;
  inverted: boolean;
  width: number;
  height: number;
  dprCap?: number | undefined;
  onStrokeCommit: (pageNumber: number, stroke: InkStroke) => void;
  onStrokesReplace: (pageNumber: number, nextStrokes: InkStroke[]) => void;
}

interface TextDraftState {
  id: string | null;
  x: number;
  y: number;
  value: string;
  color: string;
  fontSize: number;
  fontFamily: InkFontId;
}

function getHighlighterAlpha(color: string): number {
  const match = INK_COLORS.find((c) => c.value.toLowerCase() === color.toLowerCase());
  return match?.highlighterAlpha ?? 0.34;
}

function mapWidthToFontSize(penWidth: number): number {
  if (penWidth <= 0.003) return 0.017;
  if (penWidth <= 0.006) return 0.023;
  return 0.032;
}

export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<InkStroke, "tool" | "color" | "width" | "inkStyle" | "points" | "text" | "fontSize" | "fontFamily">,
  cssWidth: number,
  cssHeight: number,
  inverted: boolean,
): void {
  if (stroke.points.length === 0) return;
  ctx.save();
  if (stroke.tool === "text") {
    const anchor = stroke.points[0];
    const content = stroke.text?.trim();
    if (anchor && content) {
      const fontPx = Math.max(10, Math.round((stroke.fontSize ?? 0.023) * cssHeight));
      const lineHeight = fontPx * 1.26;
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.font = resolveInkFontCss(fontPx, stroke.fontFamily);
      ctx.textBaseline = "top";
      ctx.fillStyle = stroke.color;
      const lines = content.split("\n");
      const startX = anchor.x * cssWidth;
      const startY = anchor.y * cssHeight;
      for (let i = 0; i < lines.length; i += 1) {
        ctx.fillText(lines[i] ?? "", startX, startY + i * lineHeight);
      }
    }
    ctx.restore();
    return;
  }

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
 * Transparent per-page ink & text annotation overlay.
 * - Supports lightweight single-fill Excalidraw-style stroke-relative pen ink
 * - Supports inline editable text annotations (type directly on any PDF page)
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
  eraserRadius = 0.024,
  inkStyle,
  textFont = "sans",
  inverted,
  width,
  height,
  dprCap = 1.75,
  onStrokeCommit,
  onStrokesReplace,
}: PdfInkLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const eraserCursorRef = useRef<HTMLDivElement>(null);
  const textInputRef = useRef<HTMLTextAreaElement>(null);
  const livePointsRef = useRef<InkPoint[] | null>(null);
  const pendingStrokesRef = useRef<InkStroke[]>([]);
  const lastSampleTimeRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);
  const touchPointersRef = useRef<Set<number>>(new Set());
  const middlePanRef = useRef<{
    pointerId: number;
    scrollEl: HTMLElement;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null>(null);
  const workingStrokesRef = useRef<InkStroke[] | null>(null);
  const eraseDirtyRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraftState | null>(null);

  const eraserDiameterPx = Math.max(16, Math.round(eraserRadius * Math.max(1, width) * 2));

  const moveEraserCursor = useCallback(
    (clientX: number, clientY: number) => {
      const el = eraserCursorRef.current;
      const canvas = canvasRef.current;
      if (!el || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = rect.width > 0 ? canvas.clientWidth / rect.width : 1;
      const scaleY = rect.height > 0 ? canvas.clientHeight / rect.height : 1;
      const lx = (clientX - rect.left) * scaleX;
      const ly = (clientY - rect.top) * scaleY;
      el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(-50%, -50%)`;
      el.style.opacity = "1";
    },
    [],
  );

  const hideEraserCursor = useCallback(() => {
    const el = eraserCursorRef.current;
    if (el) el.style.opacity = "0";
  }, []);

  // Drop optimistically rendered strokes as soon as the parent prop reflects them.
  useEffect(() => {
    if (pendingStrokesRef.current.length === 0) return;
    const committedIds = new Set(strokes.map((s) => s.id));
    pendingStrokesRef.current = pendingStrokesRef.current.filter((s) => !committedIds.has(s.id));
  }, [strokes]);

  // Focus inline text box immediately upon placement.
  useEffect(() => {
    if (textDraft) {
      const id = window.requestAnimationFrame(() => {
        textInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [textDraft?.x, textDraft?.y, textDraft?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close draft cleanly when draw mode turns off or tool switches away from text.
  useEffect(() => {
    if ((!active || tool !== "text") && textDraft) {
      setTextDraft(null);
    }
  }, [active, tool, textDraft]);

  const redraw = useCallback(
    (previewPoints?: readonly InkPoint[] | null) => {
      const canvas = canvasRef.current;
      if (!canvas || width <= 0 || height <= 0) return;

      const baseList = workingStrokesRef.current ?? strokes;
      const pending = pendingStrokesRef.current;
      let activeList: readonly InkStroke[] = baseList;
      if (pending.length > 0 && !workingStrokesRef.current) {
        const existingIds = new Set(baseList.map((s) => s.id));
        const extra = pending.filter((s) => !existingIds.has(s.id));
        if (extra.length > 0) {
          activeList = [...baseList, ...extra];
        }
      }
      const hasPreview = Boolean(
        previewPoints && previewPoints.length > 0 && tool !== "eraser" && tool !== "text",
      );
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
        // Hide the item currently being edited inside the inline textarea.
        if (textDraft?.id && stroke.id === textDraft.id) continue;
        drawStroke(ctx, stroke, width, height, inverted);
      }

      if (previewPoints && previewPoints.length > 0 && tool !== "eraser" && tool !== "text") {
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
    [
      active,
      color,
      dprCap,
      height,
      highlighterWidth,
      inkStyle,
      inverted,
      penWidth,
      strokes,
      textDraft?.id,
      tool,
      width,
    ],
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

  const commitTextDraft = useCallback(
    (draft: TextDraftState | null) => {
      if (!draft) return;
      setTextDraft(null);
      const trimmed = draft.value.replace(/\s+$/g, "");
      if (draft.id) {
        if (!trimmed) {
          onStrokesReplace(
            pageNumber,
            strokes.filter((s) => s.id !== draft.id),
          );
          return;
        }
        onStrokesReplace(
          pageNumber,
          strokes.map((s) =>
            s.id === draft.id
              ? {
                  ...s,
                  text: trimmed,
                  color: draft.color,
                  fontSize: draft.fontSize,
                  fontFamily: draft.fontFamily,
                }
              : s,
          ),
        );
        return;
      }
      if (!trimmed) return;
      const annotation: InkStroke = {
        id: createInkStrokeId(),
        tool: "text",
        color: draft.color,
        width: penWidth,
        text: trimmed,
        fontSize: draft.fontSize,
        fontFamily: draft.fontFamily,
        points: [{ x: draft.x, y: draft.y }],
      };
      pendingStrokesRef.current = [...pendingStrokesRef.current, annotation];
      redraw(null);
      onStrokeCommit(pageNumber, annotation);
    },
    [onStrokeCommit, onStrokesReplace, pageNumber, penWidth, redraw, strokes],
  );

  const eraseAtPoint = useCallback(
    (pt: InkPoint) => {
      const currentList = workingStrokesRef.current ?? strokes;
      let anyChanged = false;
      const nextList: InkStroke[] = [];
      for (const stroke of currentList) {
        const res = eraseStrokeAtPoint(stroke, pt, eraserRadius);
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
    [eraserRadius, scheduleRedraw, strokes],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!active || !canvas) return;

    // Middle mouse button temporarily disables drawing to pan the PDF viewport until released.
    if (e.button === 1) {
      const scrollEl = canvas.closest<HTMLElement>(".pdf-reader-viewport");
      if (scrollEl) {
        e.preventDefault();
        e.stopPropagation();
        canvas.setPointerCapture(e.pointerId);
        middlePanRef.current = {
          pointerId: e.pointerId,
          scrollEl,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: scrollEl.scrollLeft,
          origTop: scrollEl.scrollTop,
        };
        scrollEl.classList.add("is-hand-dragging");
      }
      return;
    }

    // Two-finger touch gesture temporarily disables pen so users can scroll instantly.
    if (e.pointerType === "touch") {
      touchPointersRef.current.add(e.pointerId);
      if (touchPointersRef.current.size >= 2) {
        activePointerIdRef.current = null;
        livePointsRef.current = null;
        workingStrokesRef.current = null;
        eraseDirtyRef.current = false;
        redraw(null);
        return;
      }
    }

    if (e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();

    const pt = normalizePointerPoint(e.clientX, e.clientY, canvas.getBoundingClientRect());
    if (tool === "text") {
      if (textDraft) {
        commitTextDraft(textDraft);
        return;
      }
      // Clicking an existing text annotation lets the user edit it directly.
      const existingText = [...strokes]
        .reverse()
        .find((s) => s.tool === "text" && hitTestStroke(s, pt, 0.014));
      if (existingText && existingText.points[0]) {
        setTextDraft({
          id: existingText.id,
          x: existingText.points[0].x,
          y: existingText.points[0].y,
          value: existingText.text ?? "",
          color: existingText.color,
          fontSize: existingText.fontSize ?? mapWidthToFontSize(penWidth),
          fontFamily: existingText.fontFamily ?? textFont,
        });
        return;
      }
      setTextDraft({
        id: null,
        x: Math.min(0.88, Math.max(0.02, pt.x)),
        y: Math.min(0.92, Math.max(0.02, pt.y)),
        value: "",
        color,
        fontSize: mapWidthToFontSize(penWidth),
        fontFamily: textFont,
      });
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    if (tool === "eraser") {
      moveEraserCursor(e.clientX, e.clientY);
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
    const midPan = middlePanRef.current;
    if (midPan && midPan.pointerId === e.pointerId) {
      e.preventDefault();
      e.stopPropagation();
      hideEraserCursor();
      midPan.scrollEl.scrollLeft = midPan.origLeft - (e.clientX - midPan.startX);
      midPan.scrollEl.scrollTop = midPan.origTop - (e.clientY - midPan.startY);
      return;
    }
    if (active && tool === "eraser") {
      moveEraserCursor(e.clientX, e.clientY);
    }
    if (!active || activePointerIdRef.current !== e.pointerId) return;
    if (e.pointerType === "touch" && touchPointersRef.current.size >= 2) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = canvas.getBoundingClientRect();
    const native = e.nativeEvent;
    const coalesced =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : null;
    const samples = coalesced && coalesced.length > 0 ? coalesced : [native];

    if (tool === "eraser") {
      for (const sample of samples) {
        eraseAtPoint(normalizePointerPoint(sample.clientX, sample.clientY, rect));
      }
      return;
    }

    const pts = livePointsRef.current;
    if (!pts) return;
    let added = false;
    const now = performance.now();
    const prevTime = lastSampleTimeRef.current;
    const stepDt = Math.max(2, (now - prevTime) / Math.max(1, samples.length));
    for (let i = 0; i < samples.length; i += 1) {
      const sample = samples[i]!;
      const pt = normalizePointerPoint(sample.clientX, sample.clientY, rect);
      const last = pts[pts.length - 1];
      // Thin out micro-jitter points so saved strokes stay compact and smooth.
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.0022) {
        continue;
      }
      if (tool === "pen" && inkStyle === "relative") {
        const w = computeRelativePointWidth(last, pt, stepDt, sample.pressure);
        pts.push({ ...pt, w });
      } else {
        pts.push(pt);
      }
      added = true;
    }
    if (added) {
      lastSampleTimeRef.current = now;
      scheduleRedraw();
    }
  };

  const finishPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "touch") {
      touchPointersRef.current.delete(e.pointerId);
    }
    const midPan = middlePanRef.current;
    if (midPan && midPan.pointerId === e.pointerId) {
      middlePanRef.current = null;
      midPan.scrollEl.classList.remove("is-hand-dragging");
      const canvas = canvasRef.current;
      if (canvas && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      return;
    }
    if (activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    activePointerIdRef.current = null;

    // Cancel any pending rAF so a stale frame can never overwrite the newly committed stroke.
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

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
    if (pts && pts.length > 0 && tool !== "text") {
      // Include the final pointerup coordinate for very fast flicks where pointermove
      // may not have fired near the release point.
      if (canvas) {
        const endPt = normalizePointerPoint(e.clientX, e.clientY, canvas.getBoundingClientRect());
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(endPt.x - last.x, endPt.y - last.y) >= 0.0012) {
          const dt = Math.max(4, performance.now() - lastSampleTimeRef.current);
          if (tool === "pen" && inkStyle === "relative") {
            const w = computeRelativePointWidth(last, endPt, dt, e.pressure);
            pts.push({ ...endPt, w });
          } else {
            pts.push(endPt);
          }
        }
      }
      const stroke: InkStroke = {
        id: createInkStrokeId(),
        tool,
        color,
        width: tool === "highlighter" ? highlighterWidth : penWidth,
        ...(tool === "pen" && inkStyle === "relative" ? { inkStyle: "relative" } : {}),
        points: pts,
      };
      // Paint immediately via pendingStrokesRef so the stroke never flashes blank before parent re-render.
      pendingStrokesRef.current = [...pendingStrokesRef.current, stroke];
      redraw(null);
      onStrokeCommit(pageNumber, stroke);
    } else {
      redraw(null);
    }
  };

  const handleTextKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setTextDraft(null);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      commitTextDraft(textDraft);
    }
  };

  const cursorClass = !active
    ? ""
    : tool === "eraser"
      ? "is-eraser"
      : tool === "highlighter"
        ? "is-highlighter"
        : tool === "text"
          ? "is-text"
          : "is-pen";

  const draftFontPx = textDraft
    ? Math.max(12, Math.round(textDraft.fontSize * Math.max(240, height)))
    : 14;

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`pdf-ink-layer${active ? " is-active" : ""}${cursorClass ? ` ${cursorClass}` : ""}`}
        aria-hidden={!active}
        onPointerEnter={(e) => {
          if (active && tool === "eraser" && !middlePanRef.current) {
            moveEraserCursor(e.clientX, e.clientY);
          }
        }}
        onPointerLeave={hideEraserCursor}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={(e) => {
          hideEraserCursor();
          finishPointer(e);
        }}
      />
      {active && tool === "eraser" && (
        <div
          ref={eraserCursorRef}
          className="lp-eraser-cursor"
          aria-hidden="true"
          style={{
            width: `${eraserDiameterPx}px`,
            height: `${eraserDiameterPx}px`,
          }}
        />
      )}
      {active && textDraft && (
        <textarea
          ref={textInputRef}
          className="pdf-ink-text-input"
          data-testid="pdf-ink-text-input"
          placeholder="Type text…"
          rows={Math.max(1, textDraft.value.split("\n").length)}
          value={textDraft.value}
          onChange={(e) =>
            setTextDraft((prev) => (prev ? { ...prev, value: e.target.value } : null))
          }
          onKeyDown={handleTextKeyDown}
          onBlur={() => commitTextDraft(textDraft)}
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            left: `${textDraft.x * 100}%`,
            top: `${textDraft.y * 100}%`,
            color: textDraft.color,
            fontSize: `${draftFontPx}px`,
            fontFamily: resolveInkFont(textDraft.fontFamily).cssFamily,
            fontWeight: resolveInkFont(textDraft.fontFamily).weight,
            maxWidth: `${Math.max(18, (0.97 - textDraft.x) * 100)}%`,
          }}
        />
      )}
    </>
  );
}

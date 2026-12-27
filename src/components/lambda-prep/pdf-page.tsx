import { memo, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  DEFAULT_MAX_CANVAS_PIXELS,
  PDF_A4_ASPECT,
  computeCappedRenderScale,
  type InkStroke,
  type InkTool,
} from "@/lib/pdf-viewer";
import type { PdfRenderQueue } from "@/lib/pdf-render-queue";
import type { PdfSearchHighlightBox } from "@/lib/pdf-search";
import { PdfInkLayer } from "@/components/lambda-prep/pdf-ink-layer";

interface PdfPageProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  /** Target base width in CSS pixels at zoom = 1. */
  baseWidth: number;
  /** Live GPU-preview zoom factor (may change every frame during pinch/wheel). */
  zoom: number;
  /** Debounced zoom factor used to trigger crisp high-DPI canvas re-rasterization. */
  settledZoom: number;
  /** Scroll container used as the IntersectionObserver root. */
  scrollRoot: HTMLElement | null;
  /** Shared priority queue so visible pages rasterize first with bounded concurrency. */
  renderQueue?: PdfRenderQueue | undefined;
  inverted: boolean;
  isCurrentPage: boolean;
  drawActive: boolean;
  inkTool: InkTool;
  inkColor: string;
  penWidth: number;
  highlighterWidth: number;
  strokes: readonly InkStroke[];
  /** Device-tuned DPR cap so low-end phones don't allocate huge bitmaps. */
  dprCap?: number | undefined;
  /** Hard backing canvas pixel budget per page (Firefox PDF.js style). */
  maxCanvasPixels?: number | undefined;
  mountMargin?: string | undefined;
  releaseMargin?: string | undefined;
  /** True when this page sits in the active RAM prefetch window around the current page. */
  prefetchActive?: boolean | undefined;
  /** Normalized in-page search highlight rectangles for this page. */
  searchHighlights?: readonly PdfSearchHighlightBox[] | undefined;
  /** Global match index currently focused by the user. */
  activeMatchIndex?: number | null | undefined;
  /** Optional number of in-PDF search hits on this page. */
  searchMatchCount?: number | undefined;
  /** True when the active search hit sits on this page. */
  isActiveSearchPage?: boolean | undefined;
  /** Shared IntersectionObserver registration managed by PdfReader. */
  registerVisibilityHandlers?:
    | ((
        el: HTMLDivElement,
        handlers: { onMount: () => void; onRelease: () => void },
      ) => () => void)
    | undefined;
  onStrokeCommit: (pageNumber: number, stroke: InkStroke) => void;
  onStrokeErase: (pageNumber: number, strokeIds: string[]) => void;
  registerPageElement: (pageNumber: number, el: HTMLDivElement | null) => void;
}

/**
 * Renders one PDF.js page onto a double-buffered HTML `<canvas>` with:
 * - True ISO A4 placeholder ratio (`sqrt(2)`) until real proportions load
 * - Shared priority render queue (visible page first, bounded concurrency)
 * - Hard `maxCanvasPixels` cap matching Firefox PDF.js
 * - Pooled offscreen buffer canvas reused across zooms and freed on release
 * - Exact-aligned per-page `PdfInkLayer` sized from `settledZoom`
 */
export const PdfPage = memo(function PdfPage({
  pdf,
  pageNumber,
  baseWidth,
  zoom,
  settledZoom,
  scrollRoot,
  renderQueue,
  inverted,
  isCurrentPage,
  drawActive,
  inkTool,
  inkColor,
  penWidth,
  highlighterWidth,
  strokes,
  dprCap = 1.75,
  maxCanvasPixels = DEFAULT_MAX_CANVAS_PIXELS,
  mountMargin = "650px 0px",
  releaseMargin = "2000px 0px",
  prefetchActive = false,
  searchHighlights,
  activeMatchIndex = null,
  searchMatchCount = 0,
  isActiveSearchPage = false,
  onStrokeCommit,
  onStrokeErase,
  registerPageElement,
  registerVisibilityHandlers,
}: PdfPageProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const lastRasterSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const prefetchActiveRef = useRef(prefetchActive);
  prefetchActiveRef.current = prefetchActive;
  const [aspectRatio, setAspectRatio] = useState(PDF_A4_ASPECT);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 2 || prefetchActive);
  const [rendered, setRendered] = useState(false);

  const targetWidth = Math.max(120, Math.round(baseWidth * zoom));
  const targetHeight = Math.max(120, Math.round(targetWidth * aspectRatio));
  // Size the ink backing buffer from settledZoom so live zoom frames stay zero-realloc.
  const settledWidth = Math.max(120, Math.round(baseWidth * settledZoom));
  const settledHeight = Math.max(120, Math.round(settledWidth * aspectRatio));

  useEffect(() => {
    registerPageElement(pageNumber, wrapperRef.current);
    return () => registerPageElement(pageNumber, null);
  }, [pageNumber, registerPageElement]);

  // Free pooled offscreen buffer cleanly on unmount.
  useEffect(() => {
    return () => {
      if (offscreenRef.current) {
        offscreenRef.current.width = 0;
        offscreenRef.current.height = 0;
        offscreenRef.current = null;
      }
      lastRasterSizeRef.current = { w: 0, h: 0 };
    };
  }, []);

  // Register with the shared viewport observers so long PDFs stay light without
  // creating hundreds of separate IntersectionObserver instances.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const onMount = () => {
      setShouldRender(true);
    };
    const onRelease = () => {
      // Keep neighboring pages inside the active prefetch window warm in RAM.
      if (prefetchActiveRef.current) return;
      renderQueue?.cancel(pageNumber);
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      setShouldRender(false);
      setRendered(false);
      lastRasterSizeRef.current = { w: 0, h: 0 };
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (offscreenRef.current) {
        offscreenRef.current.width = 0;
        offscreenRef.current.height = 0;
        offscreenRef.current = null;
      }
    };

    if (registerVisibilityHandlers) {
      return registerVisibilityHandlers(el, { onMount, onRelease });
    }
    if (!scrollRoot) return;

    const mountObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onMount();
        }
      },
      { root: scrollRoot, rootMargin: mountMargin },
    );

    const releaseObserver = new IntersectionObserver(
      (entries) => {
        if (entries.every((entry) => !entry.isIntersecting)) {
          onRelease();
        }
      },
      { root: scrollRoot, rootMargin: releaseMargin },
    );

    mountObserver.observe(el);
    releaseObserver.observe(el);
    return () => {
      mountObserver.disconnect();
      releaseObserver.disconnect();
    };
  }, [mountMargin, pageNumber, registerVisibilityHandlers, releaseMargin, renderQueue, scrollRoot]);

  // Immediately queue neighboring pages when they enter the RAM prefetch window.
  useEffect(() => {
    if (prefetchActive) {
      setShouldRender(true);
    }
  }, [prefetchActive]);

  useEffect(() => {
    if (!shouldRender) return;
    let cancelled = false;

    const runRender = async (signal?: AbortSignal) => {
      const isAborted = () => cancelled || Boolean(signal?.aborted);
      const onAbort = () => {
        renderTaskRef.current?.cancel();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        const page = await pdf.getPage(pageNumber);
        if (isAborted()) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const pageAspect =
          baseViewport.width > 0 ? baseViewport.height / baseViewport.width : PDF_A4_ASPECT;
        setAspectRatio((prev) => (Math.abs(prev - pageAspect) > 0.002 ? pageAspect : prev));

        const cssWidth = Math.max(120, Math.round(baseWidth * settledZoom));
        const renderScale = computeCappedRenderScale({
          cssWidth,
          baseViewportWidth: baseViewport.width,
          baseViewportHeight: baseViewport.height,
          dpr: window.devicePixelRatio || 1,
          dprCap,
          maxCanvasPixels,
        });
        const viewport = page.getViewport({ scale: renderScale });
        const targetW = Math.max(1, Math.floor(viewport.width));
        const targetH = Math.max(1, Math.floor(viewport.height));

        // Skip redundant rasterizations when pixel-capped dimensions match the last render.
        const visible = canvasRef.current;
        if (
          visible &&
          visible.width === targetW &&
          visible.height === targetH &&
          lastRasterSizeRef.current.w === targetW &&
          lastRasterSizeRef.current.h === targetH
        ) {
          return;
        }

        // Reuse one pooled offscreen canvas per page so zooming avoids repeated allocations.
        let offscreen = offscreenRef.current;
        if (!offscreen) {
          offscreen = document.createElement("canvas");
          offscreenRef.current = offscreen;
        }
        if (offscreen.width !== targetW || offscreen.height !== targetH) {
          offscreen.width = targetW;
          offscreen.height = targetH;
        }
        const offCtx = offscreen.getContext("2d", { alpha: false });
        if (!offCtx) return;

        offCtx.fillStyle = "#ffffff";
        offCtx.fillRect(0, 0, targetW, targetH);

        let currentTask: RenderTask | null = null;
        renderTaskRef.current?.cancel();
        const task = page.render({
          canvas: offscreen,
          canvasContext: offCtx,
          viewport,
        });
        currentTask = task;
        renderTaskRef.current = task;
        try {
          await task.promise;
        } finally {
          if (renderTaskRef.current === currentTask) {
            renderTaskRef.current = null;
          }
        }
        if (isAborted()) return;

        const targetVisible = canvasRef.current;
        if (!targetVisible) return;
        if (targetVisible.width !== targetW || targetVisible.height !== targetH) {
          targetVisible.width = targetW;
          targetVisible.height = targetH;
        }
        const visibleCtx = targetVisible.getContext("2d", { alpha: false });
        if (visibleCtx) {
          visibleCtx.drawImage(offscreen, 0, 0);
        }
        lastRasterSizeRef.current = { w: targetW, h: targetH };
        setRendered(true);
      } catch (err) {
        if ((err as { name?: string })?.name !== "RenderingCancelledException") {
          console.warn("PDF page render failed:", pageNumber, err);
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    };

    const dispose = renderQueue ? renderQueue.enqueue(pageNumber, runRender) : null;
    if (!renderQueue) {
      void runRender();
    }

    return () => {
      cancelled = true;
      dispose?.();
      renderTaskRef.current?.cancel();
    };
  }, [baseWidth, dprCap, maxCanvasPixels, pageNumber, pdf, renderQueue, settledZoom, shouldRender]);

  const className = [
    "pdf-page-shell",
    isCurrentPage ? "is-current" : "",
    rendered ? "is-rendered" : "",
    isActiveSearchPage ? "is-search-active" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={wrapperRef}
      data-page-number={pageNumber}
      className={className}
      style={{
        width: `${targetWidth}px`,
        height: `${targetHeight}px`,
      }}
    >
      {shouldRender && (
        <canvas
          ref={canvasRef}
          width={0}
          height={0}
          className={`pdf-page-canvas${inverted ? " resource-pdf-inverted" : ""}`}
          aria-label={`Page ${pageNumber}`}
        />
      )}
      {!rendered && <div className="pdf-page-skeleton" aria-hidden="true" />}
      {searchHighlights && searchHighlights.length > 0 && (
        <div className="pdf-search-highlights" aria-hidden="true">
          {searchHighlights.map((box) => (
            <span
              key={box.id}
              data-match-index={box.matchIndex}
              className={`pdf-search-highlight${box.matchIndex === activeMatchIndex ? " is-active" : ""}`}
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
              }}
            />
          ))}
        </div>
      )}
      {((drawActive && shouldRender) || strokes.length > 0) && (
        <PdfInkLayer
          pageNumber={pageNumber}
          strokes={strokes}
          active={drawActive}
          tool={inkTool}
          color={inkColor}
          penWidth={penWidth}
          highlighterWidth={highlighterWidth}
          inverted={inverted}
          width={settledWidth}
          height={settledHeight}
          dprCap={dprCap}
          onStrokeCommit={onStrokeCommit}
          onStrokeErase={onStrokeErase}
        />
      )}
      {searchMatchCount > 0 && (
        <span
          className={`pdf-page-match-badge${isActiveSearchPage ? " is-active" : ""}`}
          aria-label={`${searchMatchCount} search match${searchMatchCount === 1 ? "" : "es"}`}
        >
          {searchMatchCount} match{searchMatchCount === 1 ? "" : "es"}
        </span>
      )}
      <span className="pdf-page-pill" aria-hidden="true">
        {pageNumber}
      </span>
    </div>
  );
});

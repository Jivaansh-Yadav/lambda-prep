import { memo, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  DEFAULT_MAX_CANVAS_PIXELS,
  PDF_A4_ASPECT,
  computeCappedRenderScale,
  type InkFontId,
  type InkStroke,
  type InkStrokeStyle,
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
  /** Clockwise rotation degrees (0/90/180/270) applied to the PDF.js viewport. */
  rotation?: 0 | 90 | 180 | 270 | undefined;
  /** Scroll container used as the IntersectionObserver root. */
  scrollRoot: HTMLElement | null;
  /** Shared priority queue so visible pages rasterize first with bounded concurrency. */
  renderQueue?: PdfRenderQueue | undefined;
  inverted: boolean;
  isCurrentPage: boolean;
  drawActive: boolean;
  textLayerEnabled?: boolean | undefined;
  inkTool: InkTool;
  inkColor: string;
  penWidth: number;
  highlighterWidth: number;
  eraserRadius?: number | undefined;
  inkStyle: InkStrokeStyle;
  textFont?: InkFontId | undefined;
  strokes: readonly InkStroke[];
  /** Device-tuned DPR cap so low-end phones don't allocate huge bitmaps. */
  dprCap?: number | undefined;
  /** Hard backing canvas pixel budget per page (Firefox PDF.js style). */
  maxCanvasPixels?: number | undefined;
  mountMargin?: string | undefined;
  releaseMargin?: string | undefined;
  /** Enable 0.5x fast first-pass cover render with Lambda ghost overlay until HiDPI completes. */
  progressiveFirstPass?: boolean | undefined;
  /** Called right after Pass 1 (low-DPI preview) paints so background chunk prefetch can begin. */
  onPreviewReady?: ((pageNumber: number) => void) | undefined;
  /** Called right after full raster rendering completes onto the canvas. */
  onRenderSuccess?: ((pageNumber: number) => void) | undefined;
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
  onStrokesReplace: (pageNumber: number, nextStrokes: InkStroke[]) => void;
  registerPageElement: (pageNumber: number, el: HTMLDivElement | null) => void;
}

/**
 * Renders one PDF.js page onto a double-buffered HTML `<canvas>` with:
 * - True ISO A4 placeholder ratio (`sqrt(2)`) until real proportions load
 * - Optional progressive 0.5x low-res first pass (blur-to-sharp reveal + Lambda ghost overlay while HiDPI upgrades)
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
  rotation = 0,
  scrollRoot,
  renderQueue,
  inverted,
  isCurrentPage,
  drawActive,
  textLayerEnabled = true,
  inkTool,
  inkColor,
  penWidth,
  highlighterWidth,
  eraserRadius,
  inkStyle,
  textFont = "sans",
  strokes,
  dprCap = 1.75,
  maxCanvasPixels = DEFAULT_MAX_CANVAS_PIXELS,
  mountMargin = "650px 0px",
  releaseMargin = "2000px 0px",
  progressiveFirstPass = false,
  onPreviewReady,
  onRenderSuccess,
  prefetchActive = false,
  searchHighlights,
  activeMatchIndex = null,
  searchMatchCount = 0,
  isActiveSearchPage = false,
  onStrokeCommit,
  onStrokesReplace,
  registerPageElement,
  registerVisibilityHandlers,
}: PdfPageProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const lastRasterSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const prefetchActiveRef = useRef(prefetchActive);
  prefetchActiveRef.current = prefetchActive;
  const [aspectRatio, setAspectRatio] = useState(PDF_A4_ASPECT);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 2 || prefetchActive);
  const [previewRendered, setPreviewRendered] = useState(false);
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
      setPreviewRendered(false);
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

        const baseViewport = page.getViewport({ scale: 1, rotation });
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
        const viewport = page.getViewport({ scale: renderScale, rotation });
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

        // Pass 1 (Cover/Page 1 progressive reveal): fast 0.5x CSS-scale draw so
        // readable cover text appears quickly with a subtle blur + Lambda ghost sheen
        // while Pass 2 renders crisp HiDPI right underneath.
        const shouldRunPreview =
          progressiveFirstPass &&
          lastRasterSizeRef.current.w === 0 &&
          baseViewport.width > 0;
        if (shouldRunPreview) {
          const lowResCssWidth = Math.max(180, Math.round(cssWidth * 0.5));
          const lowResScale = lowResCssWidth / baseViewport.width;
          const lowResViewport = page.getViewport({ scale: lowResScale, rotation });
          const lowW = Math.max(1, Math.floor(lowResViewport.width));
          const lowH = Math.max(1, Math.floor(lowResViewport.height));

          if (lowW < targetW) {
            offscreen.width = lowW;
            offscreen.height = lowH;
            const lowCtx = offscreen.getContext("2d", { alpha: false });
            if (lowCtx) {
              lowCtx.fillStyle = "#ffffff";
              lowCtx.fillRect(0, 0, lowW, lowH);
              let previewTask: RenderTask | null = null;
              renderTaskRef.current?.cancel();
              const pTask = page.render({
                canvas: offscreen,
                canvasContext: lowCtx,
                viewport: lowResViewport,
              });
              previewTask = pTask;
              renderTaskRef.current = pTask;
              try {
                await pTask.promise;
              } finally {
                if (renderTaskRef.current === previewTask) {
                  renderTaskRef.current = null;
                }
              }
              if (isAborted()) return;

              const targetPreview = canvasRef.current;
              if (targetPreview) {
                targetPreview.width = lowW;
                targetPreview.height = lowH;
                const prevVisCtx = targetPreview.getContext("2d", { alpha: false });
                if (prevVisCtx) {
                  prevVisCtx.drawImage(offscreen, 0, 0);
                }
                setPreviewRendered(true);
                onPreviewReady?.(pageNumber);
              }
            }
          }
        }

        // Pass 2: Full crisp HiDPI render into pooled offscreen buffer, then atomic swap.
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
        setPreviewRendered(false);
        onRenderSuccess?.(pageNumber);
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
  }, [
    baseWidth,
    dprCap,
    maxCanvasPixels,
    onPreviewReady,
    onRenderSuccess,
    pageNumber,
    pdf,
    progressiveFirstPass,
    renderQueue,
    rotation,
    settledZoom,
    shouldRender,
  ]);

  // Render a lightweight, transparent PDF.js text layer for selection ("Explain with Fliky").
  useEffect(() => {
    const container = textLayerRef.current;
    if (!container) return;
    if (!shouldRender || !rendered || !textLayerEnabled) {
      container.replaceChildren();
      return;
    }

    let cancelled = false;
    let activeLayer: { cancel: () => void } | null = null;

    void (async () => {
      try {
        const [{ TextLayer }, page] = await Promise.all([
          import("pdfjs-dist"),
          pdf.getPage(pageNumber),
        ]);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1, rotation });
        if (baseViewport.width <= 0) return;
        const cssScale = settledWidth / baseViewport.width;
        const viewport = page.getViewport({ scale: cssScale, rotation });
        const textContent = await page.getTextContent();
        if (cancelled || !textLayerRef.current) return;

        container.replaceChildren();
        container.style.setProperty("--scale-factor", String(cssScale));
        container.style.setProperty("--total-scale-factor", String(cssScale));

        const layer = new TextLayer({
          textContentSource: textContent,
          container,
          viewport,
        });
        activeLayer = layer;
        await layer.render();
      } catch {
        // Silently ignore cancelled/unsupported text layers (e.g. scanned image PDFs).
      }
    })();

    return () => {
      cancelled = true;
      activeLayer?.cancel();
    };
  }, [pageNumber, pdf, rendered, rotation, settledWidth, shouldRender, textLayerEnabled]);

  const showHidpiGhost = previewRendered && !rendered;
  const pageState = rendered ? "hidpi" : previewRendered ? "preview" : "skeleton";
  const className = [
    "pdf-page-shell",
    isCurrentPage ? "is-current" : "",
    rendered ? "is-rendered" : "",
    showHidpiGhost ? "is-preview" : "",
    isActiveSearchPage ? "is-search-active" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={wrapperRef}
      data-page-number={pageNumber}
      data-page-state={pageState}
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
          className={`pdf-page-canvas${inverted ? " resource-pdf-inverted" : ""}${showHidpiGhost ? " is-preview-blur" : ""}`}
          aria-label={`Page ${pageNumber}`}
        />
      )}
      {!rendered && !previewRendered && <div className="pdf-page-skeleton" aria-hidden="true" />}
      {showHidpiGhost && (
        <div className="pdf-page-hidpi-ghost" aria-hidden="true">
          <div className="pdf-page-ghost-mark">
            <svg viewBox="0 0 512 512" className="pdf-silhouette-svg" focusable="false">
              <defs>
                <g id={`pdf-ghost-lambda-${pageNumber}`}>
                  <circle
                    cx="256"
                    cy="256"
                    r="225"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="22"
                    strokeLinecap="round"
                  />
                  <g transform="translate(256, 256) scale(1.67) translate(-88.26, -96.5)">
                    <path
                      d="M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z"
                      fill="currentColor"
                    />
                  </g>
                </g>
                <linearGradient id={`pdf-ghost-grad-${pageNumber}`} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="black" />
                  <stop offset="32%" stopColor="black" />
                  <stop offset="50%" stopColor="white" />
                  <stop offset="68%" stopColor="black" />
                  <stop offset="100%" stopColor="black" />
                </linearGradient>
                <mask id={`pdf-ghost-mask-${pageNumber}`}>
                  <rect
                    x="-512"
                    y="-64"
                    width="1536"
                    height="640"
                    fill={`url(#pdf-ghost-grad-${pageNumber})`}
                    className="pdf-shimmer-mask-rect"
                  />
                </mask>
              </defs>
              <use href={`#pdf-ghost-lambda-${pageNumber}`} className="pdf-silhouette-base" />
              <g mask={`url(#pdf-ghost-mask-${pageNumber})`}>
                <use href={`#pdf-ghost-lambda-${pageNumber}`} className="pdf-silhouette-wave" />
              </g>
            </svg>
          </div>
        </div>
      )}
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
      {shouldRender && rendered && textLayerEnabled && (
        <div
          ref={textLayerRef}
          className="pdf-text-layer"
          data-page-number={pageNumber}
          style={{
            width: `${settledWidth}px`,
            height: `${settledHeight}px`,
            transform:
              Math.abs(targetWidth - settledWidth) > 0.5
                ? `scale(${targetWidth / settledWidth})`
                : undefined,
            transformOrigin: "0 0",
          }}
        />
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
          eraserRadius={eraserRadius}
          inkStyle={inkStyle}
          textFont={textFont}
          inverted={inverted}
          width={settledWidth}
          height={settledHeight}
          dprCap={dprCap}
          onStrokeCommit={onStrokeCommit}
          onStrokesReplace={onStrokesReplace}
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

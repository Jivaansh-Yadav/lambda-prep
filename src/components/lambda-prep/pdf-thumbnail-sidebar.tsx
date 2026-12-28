import { memo, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { PDF_A4_ASPECT } from "@/lib/pdf-viewer";

interface PdfThumbnailSidebarProps {
  pdf: PDFDocumentProxy;
  numPages: number;
  currentPage: number;
  rotation?: 0 | 90 | 180 | 270 | undefined;
  inverted?: boolean | undefined;
  onSelectPage: (pageNumber: number) => void;
}

const THUMB_WIDTH_PX = 128;

const ThumbnailItem = memo(function ThumbnailItem({
  pdf,
  pageNumber,
  isCurrent,
  rotation = 0,
  inverted = false,
  scrollRoot,
  onSelectPage,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  isCurrent: boolean;
  rotation?: 0 | 90 | 180 | 270 | undefined;
  inverted?: boolean | undefined;
  scrollRoot: HTMLElement | null;
  onSelectPage: (pageNumber: number) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const [visible, setVisible] = useState(pageNumber <= 6);
  const [rendered, setRendered] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(PDF_A4_ASPECT);

  useEffect(() => {
    const el = buttonRef.current;
    if (!el || !scrollRoot) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
        }
      },
      { root: scrollRoot, rootMargin: "220px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    const renderThumb = async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1, rotation });
        const ratio = baseVp.width > 0 ? baseVp.height / baseVp.width : PDF_A4_ASPECT;
        setAspectRatio(ratio);

        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const scale = (THUMB_WIDTH_PX * dpr) / Math.max(1, baseVp.width);
        const vp = page.getViewport({ scale, rotation });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const targetW = Math.max(1, Math.floor(vp.width));
        const targetH = Math.max(1, Math.floor(vp.height));
        canvas.width = targetW;
        canvas.height = targetH;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetW, targetH);

        renderTaskRef.current?.cancel();
        const task = page.render({ canvas, canvasContext: ctx, viewport: vp });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;
        setRendered(true);
      } catch (err) {
        if ((err as { name?: string })?.name !== "RenderingCancelledException") {
          // Ignore individual thumbnail render failures silently.
        }
      }
    };

    void renderThumb();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [pageNumber, pdf, rotation, visible]);

  useEffect(() => {
    if (isCurrent) {
      buttonRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isCurrent]);

  const previewHeight = Math.round(THUMB_WIDTH_PX * aspectRatio);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`pdf-thumb-item${isCurrent ? " is-current" : ""}`}
      onClick={() => onSelectPage(pageNumber)}
      aria-label={`Go to page ${pageNumber}`}
      aria-current={isCurrent ? "page" : undefined}
    >
      <span
        className={`pdf-thumb-frame${rendered ? " is-rendered" : ""}`}
        style={{ width: `${THUMB_WIDTH_PX}px`, height: `${previewHeight}px` }}
      >
        <canvas
          ref={canvasRef}
          className={`pdf-thumb-canvas${inverted ? " resource-pdf-inverted" : ""}`}
          aria-hidden="true"
        />
      </span>
      <span className="pdf-thumb-label">{pageNumber}</span>
    </button>
  );
});

/**
 * Firefox PDF.js-style lazy cover-page thumbnail sidebar.
 * Only mounted inside `PdfReader` when BOTH `isFullscreen` AND desktop width hold.
 */
export function PdfThumbnailSidebar({
  pdf,
  numPages,
  currentPage,
  rotation = 0,
  inverted = false,
  onSelectPage,
}: PdfThumbnailSidebarProps) {
  const scrollRef = useRef<HTMLElement>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setScrollRoot(scrollRef.current);
  }, []);

  return (
    <aside
      ref={scrollRef}
      className="pdf-thumbnail-sidebar"
      aria-label="Page thumbnails"
      data-testid="pdf-thumbnail-sidebar"
    >
      <div className="pdf-thumbnail-sidebar-head">
        <span>Pages</span>
        <span className="pdf-thumbnail-sidebar-count">{numPages}</span>
      </div>
      <div className="pdf-thumbnail-list">
        {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
          <ThumbnailItem
            key={`${pageNum}-${rotation}`}
            pdf={pdf}
            pageNumber={pageNum}
            isCurrent={currentPage === pageNum}
            rotation={rotation}
            inverted={inverted}
            scrollRoot={scrollRoot}
            onSelectPage={onSelectPage}
          />
        ))}
      </div>
    </aside>
  );
}

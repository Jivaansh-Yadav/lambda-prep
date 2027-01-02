import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { formatFileSize } from '@/lib/format';

interface MinimalPdfPreviewModalProps {
  open: boolean;
  filename: string;
  title?: string;
  bytes: Uint8Array;
  pageCountHint?: number;
  byteLength?: number;
  onClose: () => void;
  onDelete: () => void | Promise<void>;
  onOpenFull: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

/**
 * Ultra-clean PDF popup preview rendered via PDF.js `<canvas>`.
 * Deliberately excludes all browser/viewer toolbar utilities — shows only:
 * - Header: file name, Delete, Open PDF, Close
 * - Minimal control bar: Up, Down, page number, Zoom
 */
export function MinimalPdfPreviewModal({
  open,
  filename,
  title,
  bytes,
  pageCountHint,
  byteLength,
  onClose,
  onDelete,
  onOpenFull,
}: MinimalPdfPreviewModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(pageCountHint ?? 1);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1);
  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [renderingPage, setRenderingPage] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Load PDF document from local bytes via PDF.js (zero network requests for PDF content).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoadingDoc(true);
    setLoadError(null);
    setPageNumber(1);
    setZoom(1);

    void import('pdfjs-dist')
      .then(async (pdfjsLib) => {
        if (cancelled) return;
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const task = pdfjsLib.getDocument({ data: copy });
        const doc = await task.promise;
        if (cancelled) {
          await doc.destroy();
          return;
        }
        loadedDoc = doc;
        setPdf(doc);
        setNumPages(doc.numPages);
        setLoadingDoc(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setPdf(null);
        setLoadingDoc(false);
        setLoadError(err instanceof Error ? err.message : 'Could not render PDF preview.');
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [open, bytes]);

  // Render active page at crisp DPR scaled to container width * zoom.
  useEffect(() => {
    if (!open || !pdf) return;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    setRenderingPage(true);

    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
      renderTaskRef.current = null;
    }

    void pdf
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const stageWidth = Math.max(280, stage.clientWidth - 36);
        const fitScale = Math.min(1.6, stageWidth / baseViewport.width);
        const scale = fitScale * zoom;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled) {
          setRenderingPage(false);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'RenderingCancelledException') return;
        setRenderingPage(false);
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [open, pdf, pageNumber, zoom]);

  // Keyboard shortcuts: Escape closes, ArrowUp/ArrowDown flip pages.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        setPageNumber((p) => Math.max(1, p - 1));
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        setPageNumber((p) => Math.min(numPages, p + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, numPages, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const sizeText = formatFileSize(byteLength ?? bytes.byteLength) ?? '';

  const handleDeleteClick = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      setDeleting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${filename}`}
      data-testid="minimal-pdf-preview-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        {/* Modal Header: file name + Delete + Open PDF + Close */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-background px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-foreground sm:text-[15px]" title={filename}>
              {filename}
            </p>
            {(title && title !== filename) || sizeText ? (
              <p className="truncate text-xs text-muted-foreground">
                {[title && title !== filename ? title : null, `${numPages} pg`, sizeText || null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDeleteClick()}
              disabled={deleting}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 text-xs font-semibold text-destructive transition hover:bg-destructive/15 disabled:opacity-60"
              aria-label={`Delete ${filename}`}
              data-testid="minimal-pdf-delete-btn"
            >
              <Trash2 size={13} aria-hidden="true" />
              <span className="hidden sm:inline">{deleting ? 'Deleting…' : 'Delete'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenFull}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
              data-testid="minimal-pdf-open-btn"
            >
              <ExternalLink size={13} aria-hidden="true" />
              Open PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border text-foreground transition hover:bg-muted"
              aria-label="Close PDF preview"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Canvas viewport (zero browser toolbar utilities) */}
        <div
          ref={stageRef}
          className="relative flex min-h-0 flex-1 items-start justify-center overflow-auto bg-muted/50 p-4 sm:p-6"
        >
          {loadingDoc ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-muted-foreground">
              <Loader2 size={22} className="animate-spin text-primary" aria-hidden="true" />
              <span className="text-xs font-medium">Rendering preview…</span>
            </div>
          ) : loadError ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-center text-destructive">
              <p className="text-sm font-semibold">Could not display PDF preview</p>
              <p className="max-w-sm text-xs opacity-85">{loadError}</p>
            </div>
          ) : (
            <div className="relative mx-auto overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-black/10">
              <canvas ref={canvasRef} className="block" />
              {renderingPage && (
                <div className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/60 p-1 text-white">
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Minimal footer: ONLY up, down, page number, and zoom */}
        <div className="flex items-center justify-center gap-3 border-t border-border bg-background px-4 py-2">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
              disabled={pageNumber <= 1 || loadingDoc}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronUp size={15} aria-hidden="true" />
            </button>
            <span
              className="min-w-[64px] text-center font-mono text-xs font-bold tabular-nums text-foreground"
              aria-live="polite"
              data-testid="minimal-pdf-page-indicator"
            >
              {pageNumber} / {numPages}
            </span>
            <button
              type="button"
              onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
              disabled={pageNumber >= numPages || loadingDoc}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          </div>

          <span className="h-4 w-px bg-border" aria-hidden="true" />

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
              disabled={zoom <= MIN_ZOOM || loadingDoc}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Zoom out"
            >
              <ZoomOut size={14} aria-hidden="true" />
            </button>
            <span className="min-w-[46px] text-center font-mono text-xs font-bold tabular-nums text-foreground">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
              disabled={zoom >= MAX_ZOOM || loadingDoc}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Zoom in"
            >
              <ZoomIn size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

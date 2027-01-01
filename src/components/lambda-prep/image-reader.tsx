import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Check,
  ChevronDown,
  ChevronsRight,
  Contrast,
  Copy,
  Download,
  Eraser,
  Feather,
  FileCheck2,
  Highlighter,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { PdfInkLayer } from "@/components/lambda-prep/pdf-ink-layer";
import { InkColorPicker } from "@/components/lambda-prep/ink-tool-controls";
import { extractEdgeColo } from "@/lib/cf-edge-colo";
import { buildResourceDownloadUrl } from "@/lib/download-url";
import { formatDate, formatFileSize } from "@/lib/format";
import { exportAnnotatedImage } from "@/lib/image-export";
import { isPdfSavedOffline, readOfflinePdfBytes } from "@/lib/offline-pdf-store";
import type { PdfCacheSource } from "@/lib/pdf-range-transport";
import {
  isHardServerQuota1027,
  isServerQuotaCurrentlyHit,
  isServerQuotaFallbackStatus,
  markRuntimeQuotaHit,
} from "@/lib/quota-status";
import {
  countInkStrokes,
  loadPdfSession,
  savePdfSession,
} from "@/lib/pdf-session";
import {
  INK_COLORS,
  INK_WIDTH_PRESETS,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  PDF_ZOOM_LEVELS,
  clampZoom,
  formatZoomPercent,
  nextZoomLevel,
  type InkDocumentMap,
  type InkFontId,
  type InkStroke,
  type InkStrokeStyle,
  type InkTool,
} from "@/lib/pdf-viewer";

interface ImageReaderProps {
  fileId: string;
  title: string;
  mimeType?: string | null | undefined;
  fileSizeBytes?: number | null | undefined;
  md5Checksum?: string | null | undefined;
  createdTime?: string | null | undefined;
  modifiedTime?: string | null | undefined;
  /** Pre-loaded raw image bytes when opened directly from the offline library. */
  offlineBytes?: Uint8Array | null | undefined;
  inverted: boolean;
  onToggleInverted: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onCacheSourceChange?: (source: PdfCacheSource, edgeColo?: string | null) => void;
  onInkDocChange?: (inkDoc: InkDocumentMap, totalStrokeCount: number) => void;
  onQuotaFallback?: (reason?: string) => void;
  /** Optional ref assigned to the annotated-PNG exporter so external action buttons can invoke it. */
  exportAnnotatedRef?: MutableRefObject<(() => Promise<void>) | null> | undefined;
  labels: {
    darkModeOn: string;
    darkModeOff: string;
    fullscreen: string;
    exitFullscreen: string;
    download: string;
  };
}

function getImageFormatLabel(title: string, mimeType?: string | null): string {
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime === "image/png" || /\.png$/i.test(title)) return "PNG Image";
  if (mime === "image/jpeg" || /\.jpe?g$/i.test(title)) return "JPEG Image";
  if (mime === "image/webp" || /\.webp$/i.test(title)) return "WebP Image";
  if (mime === "image/gif" || /\.gif$/i.test(title)) return "GIF Image";
  if (mime === "image/svg+xml" || /\.svg$/i.test(title)) return "SVG Vector";
  return "Image";
}

function withFullParam(rawUrl: string): string {
  return `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}full=1`;
}

/**
 * Native image viewer matching the PDF reader's toolbar, zoom presets/slider,
 * dark-mode invert, rotation, fullscreen, offline cache loading, Document
 * Properties (with copyable MD5), and full pen/highlighter/text/eraser
 * annotation overlay persisted across reloads.
 */
export function ImageReader({
  fileId,
  title,
  mimeType,
  fileSizeBytes,
  md5Checksum,
  createdTime,
  modifiedTime,
  offlineBytes,
  inverted,
  onToggleInverted,
  isFullscreen,
  onToggleFullscreen,
  onCacheSourceChange,
  onInkDocChange,
  onQuotaFallback,
  exportAnnotatedRef,
  labels,
}: ImageReaderProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const secondaryMenuRef = useRef<HTMLDivElement>(null);
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const lastObjectUrlRef = useRef<string | null>(null);
  const skipFirstSaveRef = useRef(true);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [isLoadedOffline, setIsLoadedOffline] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 600,
  });

  // View state
  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit");
  const [customZoom, setCustomZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [secondaryMenuOpen, setSecondaryMenuOpen] = useState(false);
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [md5Copied, setMd5Copied] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [restoreToast, setRestoreToast] = useState<string | null>(null);

  // Annotation state (pageNumber = 1 for single image)
  const [drawActive, setDrawActive] = useState(false);
  const [inkTool, setInkTool] = useState<InkTool>("pen");
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0]?.value ?? "#2563eb");
  const [widthPresetId, setWidthPresetId] = useState<"fine" | "medium" | "thick">("medium");
  const [inkStyle, setInkStyle] = useState<InkStrokeStyle>("relative");
  const [textFont] = useState<InkFontId>("monday");
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [undoStack, setUndoStack] = useState<InkStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);

  const widthPreset =
    INK_WIDTH_PRESETS.find((p) => p.id === widthPresetId) ?? INK_WIDTH_PRESETS[1]!;

  const inlineUrl = useMemo(
    () => withFullParam(buildResourceDownloadUrl(fileId, "inline", md5Checksum)),
    [fileId, md5Checksum],
  );
  const downloadUrl = useMemo(
    () => withFullParam(buildResourceDownloadUrl(fileId, "attachment", md5Checksum)),
    [fileId, md5Checksum],
  );

  // Keep parent informed of toolbar height for clean viewport padding.
  useEffect(() => {
    const shell = shellRef.current;
    const tb = toolbarRef.current;
    if (!shell || !tb) return;
    const sync = () => {
      shell.style.setProperty("--pdf-toolbar-offset", `${Math.ceil(tb.getBoundingClientRect().height)}px`);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(tb);
    return () => ro.disconnect();
  }, [drawActive]);

  // Track viewport size for accurate Fit scaling.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const sync = () => {
      setViewportSize({
        width: Math.max(120, vp.clientWidth - 32),
        height: Math.max(120, vp.clientHeight - 32),
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [isFullscreen]);

  // Reset per-file state on file switch and load saved annotations.
  useEffect(() => {
    let cancelled = false;
    skipFirstSaveRef.current = true;
    setZoomMode("fit");
    setCustomZoom(1);
    setRotation(0);
    setDrawActive(false);
    setStrokes([]);
    setUndoStack([]);
    setRedoStack([]);
    setDocPropsOpen(false);
    setSecondaryMenuOpen(false);
    setZoomMenuOpen(false);
    setNaturalSize(null);
    setRestoreToast(null);

    loadPdfSession(fileId)
      .then(({ session }) => {
        if (cancelled) return;
        const saved = session?.ink?.[1] ?? [];
        if (saved.length > 0) {
          setStrokes(saved);
          setRestoreToast(
            `Restored ${saved.length} saved annotation${saved.length === 1 ? "" : "s"}`,
          );
          window.setTimeout(() => {
            setRestoreToast((prev) => (prev ? null : prev));
          }, 3400);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // Notify parent when annotation count changes.
  useEffect(() => {
    const doc: InkDocumentMap = strokes.length > 0 ? { 1: strokes } : {};
    onInkDocChange?.(doc, strokes.length);
  }, [onInkDocChange, strokes]);

  // Persist image annotations automatically using the shared PDF session store.
  useEffect(() => {
    if (skipFirstSaveRef.current) {
      skipFirstSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const inkDoc: InkDocumentMap = strokes.length > 0 ? { 1: strokes } : {};
      void savePdfSession({
        fileId,
        currentPage: 1,
        numPages: 1,
        zoom: zoomMode === "fit" ? 1 : customZoom,
        rotation,
        ink: inkDoc,
        updatedAt: Date.now(),
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [customZoom, fileId, rotation, strokes, zoomMode]);

  // Load image bytes (offline-first, then same-origin streaming proxy).
  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();

    const revokePrevious = () => {
      if (lastObjectUrlRef.current) {
        URL.revokeObjectURL(lastObjectUrlRef.current);
        lastObjectUrlRef.current = null;
      }
    };

    const showBytes = (bytes: Uint8Array, mime: string, source: PdfCacheSource, colo?: string | null) => {
      if (cancelled) return;
      revokePrevious();
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      const blob = new Blob([buffer], { type: mime || "image/png" });
      const url = URL.createObjectURL(blob);
      lastObjectUrlRef.current = url;
      setObjectUrl(url);
      setIsLoadedOffline(source === "browser");
      setErrorMsg(null);
      setStatus("ready");
      onCacheSourceChange?.(source, colo ?? null);
    };

    setStatus("loading");
    setErrorMsg(null);

    (async () => {
      try {
        if (offlineBytes && offlineBytes.byteLength > 0) {
          showBytes(offlineBytes, mimeType || "image/png", "browser", null);
          return;
        }

        const cached = await readOfflinePdfBytes(fileId, fileSizeBytes, { kind: "image" });
        if (cancelled) return;
        if (cached && cached.byteLength > 0) {
          showBytes(cached, mimeType || "image/png", "browser", null);
          return;
        }

        if (isServerQuotaCurrentlyHit() && onQuotaFallback && reloadNonce === 0) {
          onQuotaFallback(
            "Server daily quota reached, so we're showing the Google Drive preview instead.",
          );
          return;
        }

        const response = await fetch(inlineUrl, {
          credentials: "same-origin",
          signal: abort.signal,
        });
        if (!response.ok) {
          const snippet =
            response.status === 1027 ||
            response.status === 429 ||
            response.status === 503 ||
            response.status >= 500
              ? await response
                  .text()
                  .then((t) => t.slice(0, 1024))
                  .catch(() => undefined)
              : undefined;
          if (isHardServerQuota1027(response.status, snippet)) {
            markRuntimeQuotaHit("server");
          }
          if (isServerQuotaFallbackStatus(response.status, snippet) && onQuotaFallback) {
            onQuotaFallback(
              isHardServerQuota1027(response.status, snippet)
                ? "Server daily quota reached, so we're showing the Google Drive preview instead."
                : "The server is currently under heavy load, so we're showing the Google Drive preview instead.",
            );
            return;
          }
          throw new Error(`HTTP ${response.status}`);
        }
        const buf = await response.arrayBuffer();
        if (cancelled) return;
        const bytes = new Uint8Array(buf);
        const respMime =
          response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ||
          mimeType ||
          "image/png";
        const edgeStatus = response.headers.get("cf-cache-status")?.toUpperCase() ?? "";
        const cacheSourceHeader = response.headers.get("x-cache-source")?.toLowerCase() ?? "";
        const colo = extractEdgeColo(response.headers);
        const source: PdfCacheSource =
          edgeStatus === "HIT" || cacheSourceHeader === "edge" || cacheSourceHeader === "hit"
            ? "hit"
            : "miss";
        showBytes(bytes, respMime, source, colo);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        console.error("Image load failed:", err);
        setErrorMsg("Unable to load this image. Check your connection and try again.");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      abort.abort();
      revokePrevious();
    };
  }, [fileId, fileSizeBytes, inlineUrl, mimeType, offlineBytes, reloadNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close popovers on outside click / Escape.
  useEffect(() => {
    if (!zoomMenuOpen && !secondaryMenuOpen && !docPropsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (zoomMenuOpen && !zoomMenuRef.current?.contains(target)) setZoomMenuOpen(false);
      if (secondaryMenuOpen && !secondaryMenuRef.current?.contains(target)) setSecondaryMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setZoomMenuOpen(false);
        setSecondaryMenuOpen(false);
        setDocPropsOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [docPropsOpen, secondaryMenuOpen, zoomMenuOpen]);

  // Compute displayed dimensions accounting for 90° rotation and Fit scale.
  const normRot = ((rotation % 360) + 360) % 360;
  const rotatedQuarter = normRot === 90 || normRot === 270;
  const baseW = naturalSize ? (rotatedQuarter ? naturalSize.height : naturalSize.width) : 0;
  const baseH = naturalSize ? (rotatedQuarter ? naturalSize.width : naturalSize.height) : 0;
  const fitScale =
    baseW > 0 && baseH > 0
      ? Math.min(viewportSize.width / baseW, viewportSize.height / baseH, 1)
      : 1;
  const activeZoom = zoomMode === "fit" ? clampZoom(fitScale) : customZoom;
  const displayW = baseW > 0 ? Math.max(1, Math.round(baseW * activeZoom)) : 0;
  const displayH = baseH > 0 ? Math.max(1, Math.round(baseH * activeZoom)) : 0;
  const rawImgW = naturalSize ? Math.round(naturalSize.width * activeZoom) : 0;
  const rawImgH = naturalSize ? Math.round(naturalSize.height * activeZoom) : 0;

  const sliderPct =
    ((activeZoom - PDF_MIN_ZOOM) / (PDF_MAX_ZOOM - PDF_MIN_ZOOM)) * 100;

  // Wheel Ctrl/Cmd zoom
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || status !== "ready") return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setZoomMode("custom");
      setCustomZoom((prev) => clampZoom((zoomMode === "fit" ? fitScale : prev) * factor));
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [fitScale, status, zoomMode]);

  // Keyboard shortcuts for Undo/Redo while draw toolbar is open.
  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1]!;
      setRedoStack((r) => [...r, strokes]);
      setStrokes(previous);
      return prev.slice(0, -1);
    });
  }, [strokes]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1]!;
      setUndoStack((u) => [...u, strokes]);
      setStrokes(next);
      return prev.slice(0, -1);
    });
  }, [strokes]);

  const handleClearStrokes = useCallback(() => {
    if (strokes.length === 0) return;
    setUndoStack((prev) => [...prev.slice(-39), strokes]);
    setRedoStack([]);
    setStrokes([]);
  }, [strokes]);

  useEffect(() => {
    if (!drawActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawActive, handleRedo, handleUndo]);

  const handleStrokeCommit = useCallback(
    (_pageNumber: number, stroke: InkStroke) => {
      setUndoStack((prev) => [...prev.slice(-39), strokes]);
      setRedoStack([]);
      setStrokes((prev) => [...prev, stroke]);
    },
    [strokes],
  );

  const handleStrokesReplace = useCallback(
    (_pageNumber: number, nextStrokes: InkStroke[]) => {
      setUndoStack((prev) => [...prev.slice(-39), strokes]);
      setRedoStack([]);
      setStrokes(nextStrokes);
    },
    [strokes],
  );

  const handleExportAnnotated = useCallback(async () => {
    const img = imgRef.current;
    if (!img || strokes.length === 0) return;
    setExporting(true);
    try {
      await exportAnnotatedImage({
        image: img,
        strokes,
        rotationDeg: rotation,
        title,
      });
    } catch (err) {
      console.error("Annotated image export failed:", err);
    } finally {
      setExporting(false);
    }
  }, [rotation, strokes, title]);

  useEffect(() => {
    if (exportAnnotatedRef) {
      exportAnnotatedRef.current = strokes.length > 0 ? handleExportAnnotated : null;
    }
    return () => {
      if (exportAnnotatedRef) exportAnnotatedRef.current = null;
    };
  }, [exportAnnotatedRef, handleExportAnnotated, strokes.length]);

  const handleDownloadOriginal = useCallback(() => {
    setSecondaryMenuOpen(false);
    if (objectUrl) {
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = title || "image.png";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = title || "image.png";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [downloadUrl, objectUrl, title]);

  const handleCopyMd5 = useCallback(async () => {
    if (!md5Checksum) return;
    try {
      await navigator.clipboard.writeText(md5Checksum);
      setMd5Copied(true);
      window.setTimeout(() => setMd5Copied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  }, [md5Checksum]);

  // Smooth drag-to-pan when zoomed in and not in draw mode.
  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drawActive || e.button !== 0 || zoomMode === "fit") return;
    const vp = viewportRef.current;
    if (!vp) return;
    if (vp.scrollWidth <= vp.clientWidth + 2 && vp.scrollHeight <= vp.clientHeight + 2) return;
    vp.setPointerCapture(e.pointerId);
    panStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
    };
    setIsPanning(true);
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    const vp = viewportRef.current;
    if (!pan || !vp || pan.pointerId !== e.pointerId) return;
    vp.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
    vp.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
  };

  const finishStagePan = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    const vp = viewportRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    if (vp && vp.hasPointerCapture(e.pointerId)) {
      vp.releasePointerCapture(e.pointerId);
    }
    panStateRef.current = null;
    setIsPanning(false);
  };

  const handleDoubleClick = () => {
    if (drawActive || status !== "ready") return;
    if (zoomMode === "fit" || activeZoom < 1.5) {
      setZoomMode("custom");
      setCustomZoom(2);
    } else {
      setZoomMode("fit");
    }
  };

  const totalStrokeCount = countInkStrokes(strokes.length > 0 ? { 1: strokes } : {});

  return (
    <div
      ref={shellRef}
      className={`pdf-reader-shell image-reader-shell${inverted ? " is-inverted" : ""}${isFullscreen ? " is-fullscreen" : ""}`}
      data-testid="image-reader"
    >
      {/* Unified Firefox-style toolbar inside pdf-chrome-wrap (matches PdfReader identically) */}
      <div className="pdf-chrome-wrap" ref={toolbarRef}>
        <div className="pdf-reader-toolbar pdf-fx-toolbar" role="toolbar" aria-label="Image viewer controls">
          <div className="pdf-toolbar-left">
            <div className="pdf-toolbar-group pdf-toolbar-zoom" ref={zoomMenuRef} aria-label="Zoom controls">
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => {
                  setZoomMode("custom");
                  setCustomZoom(nextZoomLevel(activeZoom, -1));
                }}
                disabled={status !== "ready" || activeZoom <= PDF_MIN_ZOOM}
                aria-label="Zoom out"
                title="Zoom out"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                className="pdf-tb-btn pdf-zoom-trigger"
                onClick={() => {
                  setZoomMenuOpen((o) => !o);
                  setSecondaryMenuOpen(false);
                }}
                aria-expanded={zoomMenuOpen}
                aria-label="Zoom level"
                title="Zoom options"
                disabled={status !== "ready"}
              >
                <span>{zoomMode === "fit" ? "Fit" : formatZoomPercent(activeZoom)}</span>
                <ChevronDown size={12} />
              </button>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => {
                  setZoomMode("custom");
                  setCustomZoom(nextZoomLevel(activeZoom, 1));
                }}
                disabled={status !== "ready" || activeZoom >= PDF_MAX_ZOOM}
                aria-label="Zoom in"
                title="Zoom in"
              >
                <Plus size={15} />
              </button>

              {zoomMenuOpen && (
                <div className="pdf-zoom-popover pdf-fx-popover" role="menu" aria-label="Zoom presets">
                  <button
                    type="button"
                    role="menuitem"
                    className={`pdf-fx-menu-row${zoomMode === "fit" ? " is-active" : ""}`}
                    onClick={() => {
                      setZoomMode("fit");
                      setZoomMenuOpen(false);
                    }}
                  >
                    Fit to Frame
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`pdf-fx-menu-row${zoomMode === "custom" && Math.abs(activeZoom - 1) < 0.01 ? " is-active" : ""}`}
                    onClick={() => {
                      setZoomMode("custom");
                      setCustomZoom(1);
                      setZoomMenuOpen(false);
                    }}
                  >
                    Actual Size (100%)
                  </button>
                  <div className="pdf-zoom-slider-row">
                    <input
                      type="range"
                      min={PDF_MIN_ZOOM}
                      max={PDF_MAX_ZOOM}
                      step={0.05}
                      value={activeZoom}
                      className="pdf-zoom-slider"
                      style={{ "--slider-pct": `${Math.max(0, Math.min(100, sliderPct))}%` } as React.CSSProperties}
                      aria-label="Zoom slider"
                      onChange={(e) => {
                        setZoomMode("custom");
                        setCustomZoom(clampZoom(Number(e.target.value)));
                      }}
                    />
                    <span>{formatZoomPercent(activeZoom)}</span>
                  </div>
                  <div className="pdf-zoom-grid">
                    {PDF_ZOOM_LEVELS.map((level) => (
                      <button
                        key={level}
                        type="button"
                        className={`pdf-zoom-chip${zoomMode === "custom" && Math.abs(activeZoom - level) < 0.01 ? " is-active" : ""}`}
                        onClick={() => {
                          setZoomMode("custom");
                          setCustomZoom(level);
                          setZoomMenuOpen(false);
                        }}
                      >
                        {formatZoomPercent(level)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="pdf-toolbar-group pdf-toolbar-actions">
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              disabled={status !== "ready"}
              aria-label="Rotate clockwise"
              title="Rotate clockwise"
              data-testid="image-rotate-btn"
            >
              <RotateCw size={15} />
            </button>
            <button
              type="button"
              className={`pdf-tb-btn${drawActive ? " is-active" : ""}`}
              onClick={() => setDrawActive((d) => !d)}
              disabled={status !== "ready"}
              aria-pressed={drawActive}
              aria-label={drawActive ? "Close drawing tools" : "Draw or add text"}
              title={drawActive ? "Close drawing tools" : "Draw, highlight, or add text"}
              data-testid="image-draw-toggle"
            >
              <PenTool size={15} />
            </button>
            <button
              type="button"
              className={`pdf-tb-btn${inverted ? " is-active" : ""}`}
              onClick={onToggleInverted}
              aria-pressed={inverted}
              aria-label={inverted ? labels.darkModeOff : labels.darkModeOn}
              title={inverted ? labels.darkModeOff : labels.darkModeOn}
            >
              <Contrast size={15} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
              title={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>

            <div className="pdf-menu-anchor" ref={secondaryMenuRef}>
              <button
                type="button"
                className={`pdf-tb-btn${secondaryMenuOpen ? " is-active" : ""}`}
                onClick={() => {
                  setSecondaryMenuOpen((o) => !o);
                  setZoomMenuOpen(false);
                }}
                aria-expanded={secondaryMenuOpen}
                aria-haspopup="menu"
                aria-label="More options"
                title="Tools"
              >
                <ChevronsRight size={16} />
              </button>
              {secondaryMenuOpen && (
                <div className="pdf-layout-popover pdf-fx-secondary-popover" role="menu" aria-label="More image options">
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      setZoomMode("fit");
                      setRotation(0);
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    <RotateCcw size={14} />
                    <span>Reset view</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={handleDownloadOriginal}
                  >
                    <Download size={14} />
                    <span>{labels.download}</span>
                  </button>
                  {totalStrokeCount > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      className="pdf-fx-menu-row"
                      disabled={exporting}
                      onClick={() => {
                        setSecondaryMenuOpen(false);
                        void handleExportAnnotated();
                      }}
                    >
                      <FileCheck2 size={14} />
                      <span>{exporting ? "Exporting PNG…" : "Download with annotations"}</span>
                    </button>
                  )}
                  <div className="pdf-fx-menu-divider" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      setSecondaryMenuOpen(false);
                      setDocPropsOpen(true);
                    }}
                  >
                    <Info size={14} />
                    <span>Image properties…</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Collapsible drawing & text toolbar (inside chrome wrap so spacing always matches) */}
        {drawActive && status === "ready" && (
        <div className="pdf-ink-toolbar" role="toolbar" aria-label="Drawing tools">
          <div className="pdf-ink-group">
            <button
              type="button"
              className={`pdf-ink-btn${inkTool === "pen" ? " is-active" : ""}`}
              onClick={() => setInkTool("pen")}
              aria-pressed={inkTool === "pen"}
              title="Pen"
            >
              <PenTool size={14} />
              <span>Pen</span>
            </button>
            <button
              type="button"
              className={`pdf-ink-btn${inkTool === "highlighter" ? " is-active" : ""}`}
              onClick={() => setInkTool("highlighter")}
              aria-pressed={inkTool === "highlighter"}
              title="Highlighter"
            >
              <Highlighter size={14} />
              <span>Highlight</span>
            </button>
            <button
              type="button"
              className={`pdf-ink-btn${inkTool === "text" ? " is-active" : ""}`}
              onClick={() => setInkTool("text")}
              aria-pressed={inkTool === "text"}
              title="Add text note on image"
              data-testid="pdf-ink-text-btn"
            >
              <Type size={14} />
              <span>Text</span>
            </button>
            <button
              type="button"
              className={`pdf-ink-btn${inkTool === "eraser" ? " is-active" : ""}`}
              onClick={() => setInkTool("eraser")}
              aria-pressed={inkTool === "eraser"}
              title="Eraser"
            >
              <Eraser size={14} />
              <span>Erase</span>
            </button>
          </div>

          <span className="pdf-ink-divider" aria-hidden="true" />

          <InkColorPicker
            color={inkColor}
            onChange={(hex) => {
              setInkColor(hex);
              if (inkTool === "eraser") setInkTool("pen");
            }}
          />



          <span className="pdf-ink-divider" aria-hidden="true" />

          <div className="pdf-ink-group" role="group" aria-label="Stroke thickness">
            {INK_WIDTH_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`pdf-ink-size${widthPresetId === preset.id ? " is-active" : ""}`}
                onClick={() => setWidthPresetId(preset.id)}
                aria-pressed={widthPresetId === preset.id}
                title={`${preset.label} stroke`}
              >
                <span
                  className="pdf-ink-dot"
                  style={{
                    width: preset.id === "fine" ? 5 : preset.id === "medium" ? 8 : 12,
                    height: preset.id === "fine" ? 5 : preset.id === "medium" ? 8 : 12,
                  }}
                />
              </button>
            ))}
            {inkTool !== "text" && (
              <button
                type="button"
                className={`pdf-ink-btn${inkStyle === "relative" ? " is-active" : ""}`}
                onClick={() => setInkStyle((prev) => (prev === "relative" ? "uniform" : "relative"))}
                aria-pressed={inkStyle === "relative"}
                title="Stroke-relative ink (tapered pen)"
              >
                <Feather size={14} />
                <span>Taper</span>
              </button>
            )}
          </div>

          <span className="pdf-ink-divider" aria-hidden="true" />

          <div className="pdf-ink-group pdf-ink-history">
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Undo stroke"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo stroke"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 size={14} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={handleClearStrokes}
              disabled={strokes.length === 0}
              aria-label="Clear annotations"
              title="Clear all annotations"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      )}
      </div>

      {/* Restore toast */}
      {restoreToast && (
        <div className="pdf-restore-toast" role="status">
          {restoreToast}
        </div>
      )}

      {/* Scrollable zoomable image stage with upright ink overlay */}
      <div
        ref={viewportRef}
        className={`image-viewer-stage${isPanning ? " is-panning" : ""}${!drawActive && zoomMode === "custom" ? " is-pannable" : ""}`}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={finishStagePan}
        onPointerCancel={finishStagePan}
        onDoubleClick={handleDoubleClick}
      >
        {status === "loading" && (
          <div className="pdf-frame-loading" role="status">
            <Loader2 size={22} className="animate-spin" aria-hidden="true" />
            <span>Loading image…</span>
          </div>
        )}

        {status === "error" && (
          <div className="pdf-frame-error" role="alert">
            <p>{errorMsg ?? "Could not load this image."}</p>
            <button
              type="button"
              className="resource-watch-action-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        )}

        {objectUrl && status === "ready" && (
          <div
            className="image-viewer-canvas-wrap"
            style={
              displayW > 0 && displayH > 0
                ? { width: `${displayW}px`, height: `${displayH}px` }
                : undefined
            }
          >
            <img
              ref={imgRef}
              src={objectUrl}
              alt={title}
              draggable={false}
              className={`image-viewer-img${inverted ? " is-inverted" : ""}`}
              style={
                rawImgW > 0 && rawImgH > 0
                  ? {
                      width: `${rawImgW}px`,
                      height: `${rawImgH}px`,
                      transform: `translate(-50%, -50%) rotate(${normRot}deg)`,
                    }
                  : {
                      maxWidth: "100%",
                      maxHeight: "100%",
                      transform: normRot ? `rotate(${normRot}deg)` : undefined,
                    }
              }
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
                }
              }}
              onError={() => {
                setErrorMsg("The file could not be decoded as an image.");
                setStatus("error");
              }}
            />

            {displayW > 0 && displayH > 0 && (
              <PdfInkLayer
                pageNumber={1}
                strokes={strokes}
                active={drawActive}
                tool={inkTool}
                color={inkColor}
                penWidth={widthPreset.penWidth}
                highlighterWidth={widthPreset.highlighterWidth}
                inkStyle={inkStyle}
                textFont={textFont}
                inverted={inverted}
                width={displayW}
                height={displayH}
                onStrokeCommit={handleStrokeCommit}
                onStrokesReplace={handleStrokesReplace}
              />
            )}
          </div>
        )}
      </div>

      {/* Image Properties Modal */}
      {docPropsOpen && (
        <div
          className="pdf-doc-props-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Image properties"
          onClick={() => setDocPropsOpen(false)}
        >
          <div className="pdf-doc-props-card" onClick={(e) => e.stopPropagation()}>
            <div className="pdf-doc-props-head">
              <h3>Image properties</h3>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setDocPropsOpen(false)}
                aria-label="Close properties"
              >
                <X size={15} />
              </button>
            </div>
            <dl className="pdf-doc-props-grid">
              <dt>File name</dt>
              <dd>{title}</dd>
              <dt>Format</dt>
              <dd>{getImageFormatLabel(title, mimeType)}</dd>
              <dt>Dimensions</dt>
              <dd>
                {naturalSize ? `${naturalSize.width} × ${naturalSize.height} px` : "—"}
              </dd>
              <dt>File size</dt>
              <dd>{fileSizeBytes ? formatFileSize(fileSizeBytes) : "—"}</dd>
              <dt>Created</dt>
              <dd>{createdTime ? formatDate(createdTime) : "—"}</dd>
              <dt>Modified</dt>
              <dd>{modifiedTime ? formatDate(modifiedTime) : "—"}</dd>
              <dt>Rotation</dt>
              <dd>{normRot}°</dd>
              <dt>Offline copy</dt>
              <dd>{isLoadedOffline || isPdfSavedOffline(fileId) ? "Saved offline" : "Not saved"}</dd>
              <dt>Annotations</dt>
              <dd>{totalStrokeCount}</dd>
              <dt>MD5 checksum</dt>
              <dd>
                {md5Checksum ? (
                  <div className="pdf-doc-props-copy-row">
                    <code className="pdf-doc-props-mono" title={md5Checksum}>
                      {md5Checksum}
                    </code>
                    <button
                      type="button"
                      className={`pdf-doc-props-copy-btn${md5Copied ? " is-copied" : ""}`}
                      onClick={() => void handleCopyMd5()}
                      data-testid="pdf-doc-props-copy-md5"
                    >
                      {md5Copied ? <Check size={12} /> : <Copy size={12} />}
                      <span>{md5Copied ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                ) : (
                  "—"
                )}
              </dd>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}

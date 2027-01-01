import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsRight,
  Contrast,
  Copy,
  Download,
  FileText,
  Info,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PenTool,
  PictureInPicture2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  StickyNote,
  X,
} from "lucide-react";
import { PdfInkLayer } from "@/components/lambda-prep/pdf-ink-layer";
import { FloatingScratchpad } from "@/components/lambda-prep/scratchpad-floating";
import { DocumentPipOverlay } from "@/components/lambda-prep/document-pip-overlay";
import {
  DocumentInkToolbar,
  DocumentPropertiesModal,
  triggerBlobOrUrlDownload,
  useDocumentBytesLoader,
  withFullQueryParam,
  type DocumentReaderProps,
} from "@/components/lambda-prep/document-reader-shared";
import { buildResourceDownloadUrl } from "@/lib/download-url";
import {
  MIME_DOCX,
  extractHeadingsAndAnnotateHtml,
  getDefaultDocxViewMode,
  getReaderFormatLabel,
  isMobileReaderViewport,
  sanitizeDocumentHtml,
  type DocxViewMode,
  type DocumentHeading,
} from "@/lib/document-reader";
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
  type InkStroke,
  type InkStrokeStyle,
  type InkTool,
} from "@/lib/pdf-viewer";

const READER_WIDTH_OPTIONS = [
  { id: "narrow", label: "Narrow", maxWidth: "60ch" },
  { id: "comfortable", label: "Comfortable", maxWidth: "74ch" },
  { id: "wide", label: "Wide", maxWidth: "100%" },
] as const;

type ReaderWidthId = (typeof READER_WIDTH_OPTIONS)[number]["id"];

export function DocxReader({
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
  labels,
}: DocumentReaderProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const pageStageRef = useRef<HTMLDivElement>(null);
  const readerContentRef = useRef<HTMLDivElement>(null);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const secondaryMenuRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const scratchpadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const skipFirstSaveRef = useRef(true);

  const [reloadNonce, setReloadNonce] = useState(0);
  // Default: Reader Mode (mammoth) on mobile, Page View (docx-preview) on desktop.
  const [viewMode, setViewMode] = useState<DocxViewMode>(() =>
    getDefaultDocxViewMode(isMobileReaderViewport()),
  );
  const userToggledModeRef = useRef(false);

  const { status, bytes, errorMsg, isLoadedOffline } = useDocumentBytesLoader({
    fileId,
    fileSizeBytes,
    md5Checksum,
    offlineBytes,
    reloadNonce,
    onCacheSourceChange,
    onQuotaFallback,
  });

  // Rendering state
  const [readerHtml, setReaderHtml] = useState<string>("");
  const [readerHeadings, setReaderHeadings] = useState<DocumentHeading[]>([]);
  const [readerRendering, setReaderRendering] = useState(false);
  const [pageRendering, setPageRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState<number>(0);
  const [pageSurfaceSize, setPageSurfaceSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  // View controls
  const [zoom, setZoom] = useState<number>(1);
  const [fontScale, setFontScale] = useState<number>(1);
  const [readerWidth, setReaderWidth] = useState<ReaderWidthId>("comfortable");
  const [tocOpen, setTocOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchCount, setFindMatchCount] = useState(0);
  const [findActiveIndex, setFindActiveIndex] = useState(0);
  const [copiedText, setCopiedText] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [secondaryMenuOpen, setSecondaryMenuOpen] = useState(false);
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const [restoreToast, setRestoreToast] = useState<string | null>(null);

  // Annotation ink state (anchored to Page View container as page 1)
  const [drawActive, setDrawActive] = useState(false);
  const [inkTool, setInkTool] = useState<InkTool>("pen");
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0]?.value ?? "#2563eb");
  const [widthPresetId, setWidthPresetId] = useState<"fine" | "medium" | "thick">("medium");
  const [inkStyle, setInkStyle] = useState<InkStrokeStyle>("relative");
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [undoStack, setUndoStack] = useState<InkStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);

  const widthPreset =
    INK_WIDTH_PRESETS.find((p) => p.id === widthPresetId) ?? INK_WIDTH_PRESETS[1]!;

  const downloadUrl = useMemo(
    () => withFullQueryParam(buildResourceDownloadUrl(fileId, "attachment", md5Checksum)),
    [fileId, md5Checksum],
  );

  // Reset per-file state when switching documents.
  useEffect(() => {
    let cancelled = false;
    skipFirstSaveRef.current = true;
    userToggledModeRef.current = false;
    setViewMode(getDefaultDocxViewMode(isMobileReaderViewport()));
    setZoom(1);
    setFontScale(1);
    setReaderHtml("");
    setReaderHeadings([]);
    setRenderError(null);
    setWordCount(0);
    setTocOpen(false);
    setFindOpen(false);
    setFindQuery("");
    setDrawActive(false);
    setStrokes([]);
    setUndoStack([]);
    setRedoStack([]);
    setDocPropsOpen(false);
    setSecondaryMenuOpen(false);
    setZoomMenuOpen(false);
    setPipOpen(false);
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
          window.setTimeout(() => setRestoreToast((prev) => (prev ? null : prev)), 3200);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // Sync ink doc back to parent (for badges / export visibility).
  useEffect(() => {
    const doc: InkDocumentMap = strokes.length > 0 ? { 1: strokes } : {};
    onInkDocChange?.(doc, countInkStrokes(doc));
  }, [onInkDocChange, strokes]);

  // Save ink & zoom session automatically.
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
        zoom,
        rotation: 0,
        ink: inkDoc,
        updatedAt: Date.now(),
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [fileId, strokes, zoom]);

  // Keep toolbar height CSS variable synced.
  useEffect(() => {
    const shell = shellRef.current;
    const tb = toolbarRef.current;
    if (!shell || !tb) return;
    const sync = () => {
      shell.style.setProperty(
        "--pdf-toolbar-offset",
        `${Math.ceil(tb.getBoundingClientRect().height)}px`,
      );
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(tb);
    return () => ro.disconnect();
  }, [drawActive, findOpen, viewMode]);

  // Parse DOCX via mammoth for Reader Mode (also populates headings & word count for Page View!).
  useEffect(() => {
    if (!bytes || status !== "ready") return;
    let cancelled = false;
    setReaderRendering(true);
    setRenderError(null);

    (async () => {
      try {
        const [mammothMod, domPurifyMod] = await Promise.all([
          import("mammoth"),
          import("dompurify"),
        ]);
        const mammoth = mammothMod.default ?? mammothMod;
        const DOMPurify = domPurifyMod.default ?? domPurifyMod;
        const arrayBuffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
        const result = await mammoth.convertToHtml({ arrayBuffer });
        if (cancelled) return;
        const cleanHtml = sanitizeDocumentHtml(result.value ?? "", DOMPurify);
        const { html: annotated, headings } = extractHeadingsAndAnnotateHtml(cleanHtml);
        setReaderHtml(annotated);
        setReaderHeadings(headings);
        const plain = cleanHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        setWordCount(plain ? plain.split(" ").length : 0);
      } catch (err) {
        if (cancelled) return;
        console.error("DOCX mammoth conversion failed:", err);
        setRenderError("Could not parse this Word document. Try downloading it instead.");
      } finally {
        if (!cancelled) setReaderRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bytes, status]);

  // Render DOCX via docx-preview when Page View is active.
  useEffect(() => {
    if (viewMode !== "page" || !bytes || status !== "ready") return;
    const container = pageContainerRef.current;
    if (!container) return;
    let cancelled = false;
    setPageRendering(true);
    setRenderError(null);
    container.innerHTML = "";

    (async () => {
      try {
        const docxPreview = await import("docx-preview");
        if (cancelled) return;
        const arrayBuffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
        await docxPreview.renderAsync(arrayBuffer, container, undefined, {
          className: "lp-docx-page",
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: true,
          breakPages: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          renderComments: false,
          renderChanges: false,
        });
        if (cancelled) return;
        // Strip any external scripts/event handlers defensively from rendered DOM.
        container.querySelectorAll("script, iframe, object, embed").forEach((el) => el.remove());
        container.querySelectorAll("*").forEach((node) => {
          for (const attr of Array.from(node.attributes)) {
            if (/^on/i.test(attr.name) || /^\s*(?:javascript|vbscript|data):/i.test(attr.value)) {
              node.removeAttribute(attr.name);
            }
          }
        });
        container.querySelectorAll("a[href]").forEach((anchor) => {
          const href = anchor.getAttribute("href") ?? "";
          if (/^\s*(?:javascript|vbscript|data):/i.test(href)) {
            anchor.removeAttribute("href");
          } else if (/^https?:/i.test(href)) {
            anchor.setAttribute("target", "_blank");
            anchor.setAttribute("rel", "noopener noreferrer");
          }
        });
        const syncSize = () => {
          if (!container) return;
          setPageSurfaceSize({
            width: Math.max(container.scrollWidth, container.clientWidth),
            height: Math.max(container.scrollHeight, container.clientHeight),
          });
        };
        window.requestAnimationFrame(syncSize);
      } catch (err) {
        if (cancelled) return;
        console.error("docx-preview render failed:", err);
        setRenderError(
          "Page View could not render this file layout. Switching to Reader Mode may still work.",
        );
      } finally {
        if (!cancelled) setPageRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bytes, status, viewMode]);

  // Track Page View surface dimensions for PdfInkLayer.
  useEffect(() => {
    if (viewMode !== "page") return;
    const container = pageContainerRef.current;
    if (!container) return;
    const sync = () => {
      setPageSurfaceSize({
        width: Math.max(container.scrollWidth, container.clientWidth),
        height: Math.max(container.scrollHeight, container.clientHeight),
      });
    };
    const ro = new ResizeObserver(sync);
    ro.observe(container);
    return () => ro.disconnect();
  }, [viewMode, pageRendering]);

  // Find-in-document using browser native text highlighting on active view container.
  useEffect(() => {
    if (!findOpen || !findQuery.trim()) {
      setFindMatchCount(0);
      setFindActiveIndex(0);
      return;
    }
    const target = viewMode === "reader" ? readerContentRef.current : pageContainerRef.current;
    if (!target) return;
    const text = target.textContent ?? "";
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matches = text.match(new RegExp(escaped, "gi"));
    setFindMatchCount(matches?.length ?? 0);
    setFindActiveIndex(matches && matches.length > 0 ? 1 : 0);
  }, [findOpen, findQuery, readerHtml, viewMode, pageRendering]);

  const jumpToFindMatch = useCallback(
    (direction: 1 | -1) => {
      if (!findQuery.trim() || typeof window === "undefined") return;
      const win = window as Window & {
        find?: (
          str: string,
          caseSensitive?: boolean,
          backwards?: boolean,
          wrapAround?: boolean,
        ) => boolean;
      };
      if (typeof win.find === "function") {
        win.find(findQuery, false, direction < 0, true);
      }
      if (findMatchCount > 0) {
        setFindActiveIndex((prev) => {
          const next = prev + direction;
          if (next > findMatchCount) return 1;
          if (next < 1) return findMatchCount;
          return next;
        });
      }
    },
    [findMatchCount, findQuery],
  );

  // Close menus on outside click / Escape.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (zoomMenuOpen && !zoomMenuRef.current?.contains(target)) setZoomMenuOpen(false);
      if (secondaryMenuOpen && !secondaryMenuRef.current?.contains(target)) {
        setSecondaryMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        window.setTimeout(() => findInputRef.current?.focus(), 20);
        return;
      }
      if (e.key === "Escape") {
        setZoomMenuOpen(false);
        setSecondaryMenuOpen(false);
        setDocPropsOpen(false);
        setFindOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [secondaryMenuOpen, zoomMenuOpen]);

  const handleSwitchMode = (nextMode: DocxViewMode) => {
    userToggledModeRef.current = true;
    setViewMode(nextMode);
    if (nextMode === "reader") {
      setDrawActive(false);
    }
    setZoomMenuOpen(false);
    setSecondaryMenuOpen(false);
  };

  const handleHeadingClick = (heading: DocumentHeading) => {
    if (viewMode === "reader") {
      const el = readerContentRef.current?.querySelector(`#${CSS.escape(heading.id)}`);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      const nodes = Array.from(
        pageContainerRef.current?.querySelectorAll("p, h1, h2, h3, h4, span") ?? [],
      );
      const match = nodes.find((n) =>
        (n.textContent ?? "").trim().toLowerCase().includes(heading.text.toLowerCase()),
      );
      match?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (isMobileReaderViewport()) setTocOpen(false);
  };

  const handleCopyPlainText = async () => {
    const source =
      viewMode === "reader" ? readerContentRef.current : pageContainerRef.current;
    const text = source?.textContent?.trim() ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handlePrint = () => {
    setSecondaryMenuOpen(false);
    window.print();
  };

  const handleDownload = () => {
    setSecondaryMenuOpen(false);
    if (bytes) {
      triggerBlobOrUrlDownload(bytes, title || "document.docx", mimeType || MIME_DOCX);
    } else {
      triggerBlobOrUrlDownload(downloadUrl, title || "document.docx", mimeType || MIME_DOCX);
    }
  };

  // Ink history helpers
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

  const totalStrokeCount = countInkStrokes(strokes.length > 0 ? { 1: strokes } : {});
  const sliderPct = ((zoom - PDF_MIN_ZOOM) / (PDF_MAX_ZOOM - PDF_MIN_ZOOM)) * 100;
  const activeWidthPreset =
    READER_WIDTH_OPTIONS.find((w) => w.id === readerWidth) ?? READER_WIDTH_OPTIONS[1];

  return (
    <div
      ref={shellRef}
      className={`pdf-reader-shell lp-doc-reader-shell${inverted ? " is-inverted" : ""}${isFullscreen ? " is-fullscreen" : ""}`}
      data-testid="docx-reader"
      data-view-mode={viewMode}
    >
      <div className="pdf-chrome-wrap" ref={toolbarRef}>
        <div className="pdf-reader-toolbar pdf-fx-toolbar lp-doc-toolbar" role="toolbar" aria-label="Word document controls">
          <div className="pdf-toolbar-left">
            {status === "ready" && readerHeadings.length > 0 && (
              <button
                type="button"
                className={`pdf-tb-btn${tocOpen ? " is-active" : ""}`}
                onClick={() => setTocOpen((o) => !o)}
                aria-pressed={tocOpen}
                aria-label="Toggle table of contents"
                title="Table of contents"
                data-testid="docx-toc-toggle"
              >
                <List size={15} />
              </button>
            )}

            {/* Primary mode toggle: Reader (mammoth) vs Page View (docx-preview) */}
            <div className="lp-doc-mode-switch" role="group" aria-label="Document view mode">
              <button
                type="button"
                className={`lp-doc-mode-btn${viewMode === "reader" ? " is-active" : ""}`}
                onClick={() => handleSwitchMode("reader")}
                aria-pressed={viewMode === "reader"}
                title="Reflowable reading mode (powered by Mammoth)"
                data-testid="docx-mode-reader"
              >
                <BookOpen size={13} />
                <span>Reader</span>
              </button>
              <button
                type="button"
                className={`lp-doc-mode-btn${viewMode === "page" ? " is-active" : ""}`}
                onClick={() => handleSwitchMode("page")}
                aria-pressed={viewMode === "page"}
                title="Exact page layout with ink annotations (powered by docx-preview)"
                data-testid="docx-mode-page"
              >
                <FileText size={13} />
                <span>Pages</span>
              </button>
            </div>

            {viewMode === "page" ? (
              <div className="pdf-toolbar-group pdf-toolbar-zoom" ref={zoomMenuRef} aria-label="Zoom controls">
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setZoom((z) => nextZoomLevel(z, -1))}
                  disabled={status !== "ready" || zoom <= PDF_MIN_ZOOM}
                  aria-label="Zoom out"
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
                  disabled={status !== "ready"}
                >
                  <span>{formatZoomPercent(zoom)}</span>
                  <ChevronDown size={12} />
                </button>
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setZoom((z) => nextZoomLevel(z, 1))}
                  disabled={status !== "ready" || zoom >= PDF_MAX_ZOOM}
                  aria-label="Zoom in"
                >
                  <Plus size={15} />
                </button>

                {zoomMenuOpen && (
                  <div className="pdf-zoom-popover pdf-fx-popover" role="menu" aria-label="Zoom presets">
                    <button
                      type="button"
                      role="menuitem"
                      className={`pdf-fx-menu-row${Math.abs(zoom - 1) < 0.01 ? " is-active" : ""}`}
                      onClick={() => {
                        setZoom(1);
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
                        value={zoom}
                        className="pdf-zoom-slider"
                        style={{ "--slider-pct": `${Math.max(0, Math.min(100, sliderPct))}%` } as React.CSSProperties}
                        aria-label="Zoom slider"
                        onChange={(e) => setZoom(clampZoom(Number(e.target.value)))}
                      />
                      <span>{formatZoomPercent(zoom)}</span>
                    </div>
                    <div className="pdf-zoom-grid">
                      {PDF_ZOOM_LEVELS.map((level) => (
                        <button
                          key={level}
                          type="button"
                          className={`pdf-zoom-chip${Math.abs(zoom - level) < 0.01 ? " is-active" : ""}`}
                          onClick={() => {
                            setZoom(level);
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
            ) : (
              <div className="pdf-toolbar-group" aria-label="Text size controls">
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setFontScale((s) => Math.max(0.8, Number((s - 0.1).toFixed(2))))}
                  aria-label="Decrease font size"
                  title="Smaller text"
                >
                  <Minus size={14} />
                </button>
                <span className="lp-doc-scale-label tabular-nums">{Math.round(fontScale * 100)}%</span>
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setFontScale((s) => Math.min(1.6, Number((s + 0.1).toFixed(2))))}
                  aria-label="Increase font size"
                  title="Larger text"
                >
                  <Plus size={14} />
                </button>
              </div>
            )}
          </div>

          <div className="pdf-toolbar-group pdf-toolbar-actions">
            <button
              type="button"
              className={`pdf-tb-btn${findOpen ? " is-active" : ""}`}
              onClick={() => {
                setFindOpen((o) => !o);
                window.setTimeout(() => findInputRef.current?.focus(), 20);
              }}
              disabled={status !== "ready"}
              aria-pressed={findOpen}
              aria-label="Find in document"
              title="Find (Ctrl+F)"
            >
              <Search size={15} />
            </button>
            <button
              type="button"
              className={`pdf-tb-btn${drawActive ? " is-active" : ""}`}
              onClick={() => {
                if (viewMode === "reader") {
                  userToggledModeRef.current = true;
                  setViewMode("page");
                  setDrawActive(true);
                } else {
                  setDrawActive((d) => !d);
                }
              }}
              disabled={status !== "ready"}
              aria-pressed={drawActive}
              aria-label={drawActive ? "Close drawing tools" : "Annotate in Page View"}
              title={
                viewMode === "reader"
                  ? "Switch to Page View to draw or highlight"
                  : drawActive
                    ? "Close drawing tools"
                    : "Draw, highlight, or add text"
              }
              data-testid="docx-draw-toggle"
            >
              <PenTool size={15} />
            </button>
            <button
              type="button"
              className={`pdf-tb-btn${scratchpadOpen ? " is-active" : ""}`}
              onClick={() => setScratchpadOpen((s) => !s)}
              aria-pressed={scratchpadOpen}
              aria-label={scratchpadOpen ? "Hide scratchpad" : "Open scratchpad"}
              title={scratchpadOpen ? "Hide scratchpad (keeps drawing)" : "Floating scratchpad"}
              data-testid="docx-scratchpad-toggle"
            >
              <StickyNote size={15} />
            </button>
            <button
              type="button"
              className={`pdf-tb-btn${pipOpen ? " is-active" : ""}`}
              onClick={() => setPipOpen((p) => !p)}
              disabled={status !== "ready"}
              aria-pressed={pipOpen}
              aria-label={pipOpen ? "Close Picture-in-Picture" : "Open in Picture-in-Picture"}
              title="Picture-in-Picture (in-site floating document)"
              data-testid="docx-pip-toggle"
            >
              <PictureInPicture2 size={15} />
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
                <div className="pdf-layout-popover pdf-fx-secondary-popover" role="menu" aria-label="More document options">
                  {viewMode === "reader" && (
                    <>
                      <div className="lp-doc-menu-section-label">Reading width</div>
                      {READER_WIDTH_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitem"
                          className={`pdf-fx-menu-row${readerWidth === opt.id ? " is-active" : ""}`}
                          onClick={() => {
                            setReaderWidth(opt.id);
                            setSecondaryMenuOpen(false);
                          }}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                      <div className="pdf-fx-menu-divider" role="separator" />
                    </>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      void handleCopyPlainText();
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    {copiedText ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedText ? "Copied text" : "Copy all text"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      setZoom(1);
                      setFontScale(1);
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    <RotateCcw size={14} />
                    <span>Reset view</span>
                  </button>
                  <button type="button" role="menuitem" className="pdf-fx-menu-row" onClick={handlePrint}>
                    <Printer size={14} />
                    <span>Print</span>
                  </button>
                  <button type="button" role="menuitem" className="pdf-fx-menu-row" onClick={handleDownload}>
                    <Download size={14} />
                    <span>{labels.download}</span>
                  </button>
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
                    <span>Document properties…</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Collapsible Find Bar */}
        {findOpen && status === "ready" && (
          <div className="pdf-search-bar" role="search" aria-label="Find in document">
            <Search size={14} className="shrink-0 opacity-70" />
            <input
              ref={findInputRef}
              type="search"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  jumpToFindMatch(e.shiftKey ? -1 : 1);
                }
              }}
              placeholder="Find in document…"
              className="pdf-search-input"
              aria-label="Search text"
            />
            {findQuery.trim() && (
              <span className="pdf-search-count tabular-nums">
                {findMatchCount > 0 ? `${findActiveIndex} / ${findMatchCount}` : "No matches"}
              </span>
            )}
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => jumpToFindMatch(-1)}
              disabled={findMatchCount === 0}
              aria-label="Previous match"
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => jumpToFindMatch(1)}
              disabled={findMatchCount === 0}
              aria-label="Next match"
            >
              <ChevronDown size={14} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => {
                setFindOpen(false);
                setFindQuery("");
              }}
              aria-label="Close find bar"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Collapsible drawing toolbar (Page View only) */}
        {drawActive && viewMode === "page" && status === "ready" && (
          <DocumentInkToolbar
            inkTool={inkTool}
            setInkTool={setInkTool}
            inkColor={inkColor}
            setInkColor={setInkColor}
            widthPresetId={widthPresetId}
            setWidthPresetId={setWidthPresetId}
            inkStyle={inkStyle}
            setInkStyle={setInkStyle}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            canClear={strokes.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClear={handleClearStrokes}
          />
        )}
      </div>

      {restoreToast && (
        <div className="pdf-restore-toast" role="status">
          {restoreToast}
        </div>
      )}

      <div className="lp-doc-body-wrap">
        {tocOpen && readerHeadings.length > 0 && (
          <aside className="lp-doc-toc" aria-label="Table of contents">
            <div className="lp-doc-toc-head">
              <span>Contents</span>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setTocOpen(false)}
                aria-label="Close table of contents"
              >
                <X size={14} />
              </button>
            </div>
            <ul className="lp-doc-toc-list">
              {readerHeadings.map((h) => (
                <li key={h.id} style={{ paddingLeft: `${Math.max(0, h.level - 1) * 12}px` }}>
                  <button
                    type="button"
                    className="lp-doc-toc-link"
                    onClick={() => handleHeadingClick(h)}
                  >
                    {h.text}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}

        <div ref={viewportRef} className="lp-doc-viewport">
          {status === "loading" && (
            <div className="pdf-frame-loading" role="status">
              <Loader2 size={22} className="animate-spin" aria-hidden="true" />
              <span>Loading document…</span>
            </div>
          )}

          {status === "error" && (
            <div className="pdf-frame-error" role="alert">
              <p>{errorMsg ?? "Could not load this document."}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  className="resource-watch-action-btn"
                  onClick={() => setReloadNonce((n) => n + 1)}
                >
                  Retry
                </button>
                <button type="button" className="resource-watch-action-btn" onClick={handleDownload}>
                  Download file
                </button>
              </div>
            </div>
          )}

          {status === "ready" && renderError && (
            <div className="lp-doc-inline-warn" role="alert">
              <span>{renderError}</span>
              {viewMode === "page" && (
                <button
                  type="button"
                  className="lp-doc-inline-action"
                  onClick={() => handleSwitchMode("reader")}
                >
                  Open Reader Mode
                </button>
              )}
            </div>
          )}

          {status === "ready" && viewMode === "reader" && (
            <div className="lp-docx-reader-stage">
              {readerRendering && !readerHtml ? (
                <div className="pdf-frame-loading" role="status">
                  <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                  <span>Formatting for Reader Mode…</span>
                </div>
              ) : (
                <article
                  ref={readerContentRef}
                  className="lp-docx-prose"
                  style={{
                    fontSize: `${fontScale}rem`,
                    maxWidth: activeWidthPreset?.maxWidth ?? "74ch",
                  }}
                  dangerouslySetInnerHTML={{ __html: readerHtml }}
                />
              )}
            </div>
          )}

          {status === "ready" && viewMode === "page" && (
            <div className="lp-docx-page-scroll">
              {pageRendering && (
                <div className="pdf-frame-loading" role="status">
                  <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                  <span>Rendering Word pages…</span>
                </div>
              )}
              <div
                ref={pageStageRef}
                className="lp-docx-page-stage"
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: "top center",
                }}
              >
                <div className="lp-docx-page-surface">
                  <div ref={pageContainerRef} className="lp-docx-preview-mount" />
                  {pageSurfaceSize.width > 0 && pageSurfaceSize.height > 0 && (
                    <PdfInkLayer
                      pageNumber={1}
                      strokes={strokes}
                      active={drawActive}
                      tool={inkTool}
                      color={inkColor}
                      penWidth={widthPreset.penWidth}
                      highlighterWidth={widthPreset.highlighterWidth}
                      eraserRadius={widthPreset.eraserRadius}
                      inkStyle={inkStyle}
                      textFont="monday"
                      inverted={inverted}
                      width={pageSurfaceSize.width}
                      height={pageSurfaceSize.height}
                      onStrokeCommit={handleStrokeCommit}
                      onStrokesReplace={handleStrokesReplace}
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <DocumentPropertiesModal
        open={docPropsOpen}
        onClose={() => setDocPropsOpen(false)}
        title={title}
        formatLabel={getReaderFormatLabel(title, mimeType)}
        fileId={fileId}
        fileSizeBytes={fileSizeBytes}
        createdTime={createdTime}
        modifiedTime={modifiedTime}
        md5Checksum={md5Checksum}
        isLoadedOffline={isLoadedOffline}
        extraRows={[
          { label: "Word count", value: wordCount > 0 ? wordCount.toLocaleString() : "—" },
          { label: "Headings", value: String(readerHeadings.length) },
          { label: "View mode", value: viewMode === "reader" ? "Reader Mode (Mammoth)" : "Page View (docx-preview)" },
          { label: "Annotations", value: String(totalStrokeCount) },
        ]}
      />

      <FloatingScratchpad
        open={scratchpadOpen}
        onClose={() => setScratchpadOpen(false)}
        canvasRef={scratchpadCanvasRef}
      />

      <DocumentPipOverlay
        open={pipOpen}
        title={title}
        onClose={() => setPipOpen(false)}
      >
        {({ zoom: pipZoom }) =>
          readerHtml ? (
            <article
              className={`lp-docx-prose lp-doc-pip-prose${inverted ? " is-inverted" : ""}`}
              style={{ fontSize: `${Math.max(0.7, (pipZoom / 100) * 0.9)}rem` }}
              dangerouslySetInnerHTML={{ __html: readerHtml }}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
              <Loader2 size={18} className="animate-spin text-primary" />
              <span>Preparing document preview…</span>
            </div>
          )
        }
      </DocumentPipOverlay>
    </div>
  );
}

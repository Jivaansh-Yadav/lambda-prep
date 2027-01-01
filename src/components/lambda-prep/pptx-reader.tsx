import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Contrast,
  Copy,
  Download,
  Info,
  LayoutList,
  Loader2,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  PenTool,
  PictureInPicture2,
  Plus,
  Presentation,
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
  MIME_PPTX,
  getDefaultPptxViewMode,
  getReaderFormatLabel,
  type PptxViewMode,
} from "@/lib/document-reader";
import { parsePptxOutline, type PptxDeckOutline, type PptxSlideOutline } from "@/lib/pptx-parser";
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

export function PptxReader({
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
  const visualMountRef = useRef<HTMLDivElement>(null);
  const previewerRef = useRef<{
    load: (buf: ArrayBuffer) => Promise<{ width: number; height: number; slides: unknown[] }>;
    renderSingleSlide: (index: number) => void;
    destroy: () => void;
    slideCount: number;
  } | null>(null);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const secondaryMenuRef = useRef<HTMLDivElement>(null);
  const scratchpadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const skipFirstSaveRef = useRef(true);

  const [reloadNonce, setReloadNonce] = useState(0);
  // Default: fast reflowable JSZip + XML outline with speaker notes.
  const [viewMode, setViewMode] = useState<PptxViewMode>(getDefaultPptxViewMode);
  const [outlineLayout, setOutlineLayout] = useState<"scroll" | "single">("scroll");

  const { status, bytes, errorMsg, isLoadedOffline } = useDocumentBytesLoader({
    fileId,
    fileSizeBytes,
    md5Checksum,
    offlineBytes,
    reloadNonce,
    onCacheSourceChange,
    onQuotaFallback,
  });

  const [deck, setDeck] = useState<PptxDeckOutline | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [visualLoading, setVisualLoading] = useState(false);
  const [visualError, setVisualError] = useState<string | null>(null);
  const [visualReady, setVisualReady] = useState(false);
  const [visualBoxSize, setVisualBoxSize] = useState<{ width: number; height: number }>({
    width: 960,
    height: 540,
  });
  const [viewportWidth, setViewportWidth] = useState<number>(960);

  const [activeSlideIndex, setActiveSlideIndex] = useState(0); // 0-based
  const [showNotes, setShowNotes] = useState(true);
  const [fontScale, setFontScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [filterQuery, setFilterQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [secondaryMenuOpen, setSecondaryMenuOpen] = useState(false);
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const [copiedSlide, setCopiedSlide] = useState(false);

  // Per-slide ink annotations (Visual Slide mode)
  const [drawActive, setDrawActive] = useState(false);
  const [inkTool, setInkTool] = useState<InkTool>("pen");
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0]?.value ?? "#2563eb");
  const [widthPresetId, setWidthPresetId] = useState<"fine" | "medium" | "thick">("medium");
  const [inkStyle, setInkStyle] = useState<InkStrokeStyle>("relative");
  const [inkDoc, setInkDoc] = useState<InkDocumentMap>({});
  const [undoStack, setUndoStack] = useState<InkStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);

  const widthPreset =
    INK_WIDTH_PRESETS.find((p) => p.id === widthPresetId) ?? INK_WIDTH_PRESETS[1]!;

  const downloadUrl = useMemo(
    () => withFullQueryParam(buildResourceDownloadUrl(fileId, "attachment", md5Checksum)),
    [fileId, md5Checksum],
  );

  const slideCount = deck?.slideCount ?? previewerRef.current?.slideCount ?? 0;
  const currentPageNum = activeSlideIndex + 1;
  const currentSlideStrokes = useMemo(
    () => inkDoc[currentPageNum] ?? [],
    [inkDoc, currentPageNum],
  );
  const totalStrokeCount = countInkStrokes(inkDoc);

  // Reset per-file state & load saved session.
  useEffect(() => {
    let cancelled = false;
    skipFirstSaveRef.current = true;
    setViewMode(getDefaultPptxViewMode());
    setDeck(null);
    setParseError(null);
    setVisualError(null);
    setVisualReady(false);
    setActiveSlideIndex(0);
    setFilterQuery("");
    setSearchOpen(false);
    setZoom(1);
    setFontScale(1);
    setDrawActive(false);
    setInkDoc({});
    setUndoStack([]);
    setRedoStack([]);
    setDocPropsOpen(false);
    setSecondaryMenuOpen(false);
    setZoomMenuOpen(false);
    setPipOpen(false);

    previewerRef.current?.destroy();
    previewerRef.current = null;

    loadPdfSession(fileId)
      .then(({ session }) => {
        if (cancelled) return;
        if (session?.ink) setInkDoc(session.ink);
        if (session?.currentPage && session.currentPage > 1) {
          setActiveSlideIndex(session.currentPage - 1);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      previewerRef.current?.destroy();
      previewerRef.current = null;
    };
  }, [fileId]);

  useEffect(() => {
    onInkDocChange?.(inkDoc, totalStrokeCount);
  }, [inkDoc, onInkDocChange, totalStrokeCount]);

  useEffect(() => {
    if (skipFirstSaveRef.current) {
      skipFirstSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void savePdfSession({
        fileId,
        currentPage: activeSlideIndex + 1,
        numPages: Math.max(1, slideCount),
        zoom,
        rotation: 0,
        ink: inkDoc,
        updatedAt: Date.now(),
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeSlideIndex, fileId, inkDoc, slideCount, zoom]);

  // Keep toolbar height variable synced.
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
  }, [drawActive, searchOpen, viewMode]);

  // Track viewport width for responsive Visual Slide sizing.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const sync = () => setViewportWidth(Math.max(280, vp.clientWidth - 32));
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [isFullscreen]);

  // Parse PPTX outline immediately via JSZip + XML parser.
  useEffect(() => {
    if (!bytes || status !== "ready") return;
    let cancelled = false;
    setParsing(true);
    setParseError(null);

    parsePptxOutline(bytes, title)
      .then((parsed) => {
        if (cancelled) return;
        setDeck(parsed);
        setActiveSlideIndex((prev) =>
          parsed.slideCount > 0 ? Math.min(prev, parsed.slideCount - 1) : 0,
        );
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("PPTX outline parse failed:", err);
        setParseError("Could not parse this presentation outline. Try Visual Slide or download it.");
      })
      .finally(() => {
        if (!cancelled) setParsing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bytes, status, title]);

  // Lazy-init pptx-preview only when user toggles Visual Slide mode.
  useEffect(() => {
    if (viewMode !== "visual" || !bytes || status !== "ready") return;
    const mount = visualMountRef.current;
    if (!mount) return;
    let cancelled = false;
    setVisualLoading(true);
    setVisualError(null);
    setVisualReady(false);
    mount.innerHTML = "";

    const aspect = deck?.aspectRatio || 16 / 9;
    const baseW = Math.min(960, Math.max(320, viewportWidth));
    const baseH = Math.round(baseW / aspect);
    setVisualBoxSize({ width: baseW, height: baseH });

    (async () => {
      try {
        const mod = await import("pptx-preview");
        if (cancelled) return;
        const previewer = mod.init(mount, {
          width: baseW,
          height: baseH,
          mode: "slide",
        });
        const arrayBuffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
        const loaded = await previewer.load(arrayBuffer);
        if (cancelled) {
          previewer.destroy();
          return;
        }
        previewerRef.current = previewer as unknown as typeof previewerRef.current;
        const safeIdx = Math.min(
          activeSlideIndex,
          Math.max(0, (loaded?.slides?.length ?? previewer.slideCount ?? 1) - 1),
        );
        previewer.renderSingleSlide(safeIdx);
        // Hide library's internal pagination/buttons since our unified toolbar drives slides.
        mount.querySelectorAll("script, iframe").forEach((el) => el.remove());
        setVisualReady(true);
      } catch (err) {
        if (cancelled) return;
        console.error("pptx-preview failed:", err);
        setVisualError("Visual Slide rendering failed for this deck. Outline Mode is still available.");
      } finally {
        if (!cancelled) setVisualLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      previewerRef.current?.destroy();
      previewerRef.current = null;
    };
    // Re-init only when switching into visual mode or reloading bytes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes, status, viewMode]);

  // Update rendered visual slide when slide index changes.
  useEffect(() => {
    if (viewMode !== "visual" || !visualReady || !previewerRef.current) return;
    try {
      const clamped = Math.max(0, Math.min(activeSlideIndex, previewerRef.current.slideCount - 1));
      previewerRef.current.renderSingleSlide(clamped);
    } catch {
      // ignore invalid slide index during teardown
    }
  }, [activeSlideIndex, viewMode, visualReady]);

  // Keyboard arrow navigation when reading slides.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (slideCount <= 1) return;
      if (viewMode === "visual" || outlineLayout === "single") {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          setActiveSlideIndex((i) => Math.min(slideCount - 1, i + 1));
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          setActiveSlideIndex((i) => Math.max(0, i - 1));
        }
      }
      if (e.key === "Escape") {
        setZoomMenuOpen(false);
        setSecondaryMenuOpen(false);
        setDocPropsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [outlineLayout, slideCount, viewMode]);

  // Close popovers on outside click.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (zoomMenuOpen && !zoomMenuRef.current?.contains(target)) setZoomMenuOpen(false);
      if (secondaryMenuOpen && !secondaryMenuRef.current?.contains(target)) {
        setSecondaryMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [secondaryMenuOpen, zoomMenuOpen]);

  // Clear undo/redo stacks when changing slide so undo affects the visible slide.
  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
  }, [activeSlideIndex]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1]!;
      setRedoStack((r) => [...r, currentSlideStrokes]);
      setInkDoc((doc) => ({ ...doc, [currentPageNum]: previous }));
      return prev.slice(0, -1);
    });
  }, [currentPageNum, currentSlideStrokes]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1]!;
      setUndoStack((u) => [...u, currentSlideStrokes]);
      setInkDoc((doc) => ({ ...doc, [currentPageNum]: next }));
      return prev.slice(0, -1);
    });
  }, [currentPageNum, currentSlideStrokes]);

  const handleClearStrokes = useCallback(() => {
    if (currentSlideStrokes.length === 0) return;
    setUndoStack((prev) => [...prev.slice(-39), currentSlideStrokes]);
    setRedoStack([]);
    setInkDoc((doc) => {
      const next = { ...doc };
      delete next[currentPageNum];
      return next;
    });
  }, [currentPageNum, currentSlideStrokes]);

  const handleStrokeCommit = useCallback(
    (pageNumber: number, stroke: InkStroke) => {
      const prevList = inkDoc[pageNumber] ?? [];
      setUndoStack((prev) => [...prev.slice(-39), prevList]);
      setRedoStack([]);
      setInkDoc((doc) => ({ ...doc, [pageNumber]: [...(doc[pageNumber] ?? []), stroke] }));
    },
    [inkDoc],
  );

  const handleStrokesReplace = useCallback(
    (pageNumber: number, nextStrokes: InkStroke[]) => {
      const prevList = inkDoc[pageNumber] ?? [];
      setUndoStack((prev) => [...prev.slice(-39), prevList]);
      setRedoStack([]);
      setInkDoc((doc) => ({ ...doc, [pageNumber]: nextStrokes }));
    },
    [inkDoc],
  );

  const handleCopyCurrentSlide = async () => {
    const slide = deck?.slides[activeSlideIndex];
    if (!slide) return;
    const text = [
      slide.title,
      slide.subtitle,
      ...slide.paragraphs.map((p) => (p.isBullet ? `• ${p.text}` : p.text)),
      slide.notes ? `\nNotes:\n${slide.notes}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSlide(true);
      window.setTimeout(() => setCopiedSlide(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleDownload = () => {
    setSecondaryMenuOpen(false);
    if (bytes) {
      triggerBlobOrUrlDownload(bytes, title || "presentation.pptx", mimeType || MIME_PPTX);
    } else {
      triggerBlobOrUrlDownload(downloadUrl, title || "presentation.pptx", mimeType || MIME_PPTX);
    }
  };

  const filteredSlides = useMemo(() => {
    if (!deck) return [];
    const q = filterQuery.trim().toLowerCase();
    if (!q) return deck.slides;
    return deck.slides.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.subtitle.toLowerCase().includes(q) ||
        s.paragraphs.some((p) => p.text.toLowerCase().includes(q)) ||
        s.notes.toLowerCase().includes(q) ||
        s.tables.some((t) => t.rows.some((r) => r.some((c) => c.toLowerCase().includes(q)))),
    );
  }, [deck, filterQuery]);

  const hasSpeakerNotes = useMemo(
    () => Boolean(deck?.slides.some((s) => s.notes.trim().length > 0)),
    [deck],
  );
  const activeSlide: PptxSlideOutline | null = deck?.slides[activeSlideIndex] ?? null;
  const sliderPct = ((zoom - PDF_MIN_ZOOM) / (PDF_MAX_ZOOM - PDF_MIN_ZOOM)) * 100;

  return (
    <div
      ref={shellRef}
      className={`pdf-reader-shell lp-doc-reader-shell${inverted ? " is-inverted" : ""}${isFullscreen ? " is-fullscreen" : ""}`}
      data-testid="pptx-reader"
      data-view-mode={viewMode}
    >
      <div className="pdf-chrome-wrap" ref={toolbarRef}>
        <div className="pdf-reader-toolbar pdf-fx-toolbar lp-doc-toolbar" role="toolbar" aria-label="Presentation viewer controls">
          <div className="pdf-toolbar-left">
            {/* Primary toggle: Outline (JSZip + XML parser) vs Visual Slide (pptx-preview) */}
            <div className="lp-doc-mode-switch" role="group" aria-label="Presentation view mode">
              <button
                type="button"
                className={`lp-doc-mode-btn${viewMode === "outline" ? " is-active" : ""}`}
                onClick={() => {
                  setViewMode("outline");
                  setDrawActive(false);
                }}
                aria-pressed={viewMode === "outline"}
                title="Fast reflowable outline with speaker notes"
                data-testid="pptx-mode-outline"
              >
                <LayoutList size={13} />
                <span>Outline</span>
              </button>
              <button
                type="button"
                className={`lp-doc-mode-btn${viewMode === "visual" ? " is-active" : ""}`}
                onClick={() => setViewMode("visual")}
                aria-pressed={viewMode === "visual"}
                title="Exact slide layout for charts and diagrams"
                data-testid="pptx-mode-visual"
              >
                <Presentation size={13} />
                <span>Visual Slide</span>
              </button>
            </div>

            {slideCount > 0 && (
              <div className="pdf-toolbar-group" aria-label="Slide navigation">
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setActiveSlideIndex((i) => Math.max(0, i - 1))}
                  disabled={activeSlideIndex <= 0}
                  aria-label="Previous slide"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="lp-doc-scale-label tabular-nums">
                  {activeSlideIndex + 1} / {slideCount}
                </span>
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setActiveSlideIndex((i) => Math.min(slideCount - 1, i + 1))}
                  disabled={activeSlideIndex >= slideCount - 1}
                  aria-label="Next slide"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            )}

            {viewMode === "visual" ? (
              <div className="pdf-toolbar-group pdf-toolbar-zoom" ref={zoomMenuRef} aria-label="Zoom controls">
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setZoom((z) => nextZoomLevel(z, -1))}
                  disabled={zoom <= PDF_MIN_ZOOM}
                  aria-label="Zoom out"
                >
                  <Minus size={14} />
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
                >
                  <span>{formatZoomPercent(zoom)}</span>
                  <ChevronDown size={12} />
                </button>
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setZoom((z) => nextZoomLevel(z, 1))}
                  disabled={zoom >= PDF_MAX_ZOOM}
                  aria-label="Zoom in"
                >
                  <Plus size={14} />
                </button>
                {zoomMenuOpen && (
                  <div className="pdf-zoom-popover pdf-fx-popover" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className={`pdf-fx-menu-row${Math.abs(zoom - 1) < 0.01 ? " is-active" : ""}`}
                      onClick={() => {
                        setZoom(1);
                        setZoomMenuOpen(false);
                      }}
                    >
                      Fit Width (100%)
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
                  onClick={() => setFontScale((s) => Math.max(0.85, Number((s - 0.1).toFixed(2))))}
                  aria-label="Decrease text size"
                >
                  <Minus size={14} />
                </button>
                <span className="lp-doc-scale-label tabular-nums">{Math.round(fontScale * 100)}%</span>
                <button
                  type="button"
                  className="pdf-tb-btn"
                  onClick={() => setFontScale((s) => Math.min(1.5, Number((s + 0.1).toFixed(2))))}
                  aria-label="Increase text size"
                >
                  <Plus size={14} />
                </button>
              </div>
            )}
          </div>

          <div className="pdf-toolbar-group pdf-toolbar-actions">
            {hasSpeakerNotes && (
              <button
                type="button"
                className={`pdf-tb-btn${showNotes ? " is-active" : ""}`}
                onClick={() => setShowNotes((n) => !n)}
                aria-pressed={showNotes}
                aria-label="Toggle speaker notes"
                title="Speaker notes"
                data-testid="pptx-notes-toggle"
              >
                <MessageSquareText size={15} />
              </button>
            )}
            {viewMode === "outline" && (
              <button
                type="button"
                className={`pdf-tb-btn${searchOpen ? " is-active" : ""}`}
                onClick={() => setSearchOpen((o) => !o)}
                aria-pressed={searchOpen}
                aria-label="Filter slides"
                title="Search slides"
              >
                <Search size={15} />
              </button>
            )}
            <button
              type="button"
              className={`pdf-tb-btn${drawActive ? " is-active" : ""}`}
              onClick={() => {
                if (viewMode === "outline") {
                  setViewMode("visual");
                  setDrawActive(true);
                } else {
                  setDrawActive((d) => !d);
                }
              }}
              disabled={status !== "ready"}
              aria-pressed={drawActive}
              aria-label="Draw on slide"
              title={viewMode === "outline" ? "Switch to Visual Slide to annotate" : "Draw on slide"}
              data-testid="pptx-draw-toggle"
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
              data-testid="pptx-scratchpad-toggle"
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
              title="Picture-in-Picture (in-site floating slides)"
              data-testid="pptx-pip-toggle"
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
                <div className="pdf-layout-popover pdf-fx-secondary-popover" role="menu">
                  {viewMode === "outline" && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className={`pdf-fx-menu-row${outlineLayout === "scroll" ? " is-active" : ""}`}
                        onClick={() => {
                          setOutlineLayout("scroll");
                          setSecondaryMenuOpen(false);
                        }}
                      >
                        <span>Continuous outline</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={`pdf-fx-menu-row${outlineLayout === "single" ? " is-active" : ""}`}
                        onClick={() => {
                          setOutlineLayout("single");
                          setSecondaryMenuOpen(false);
                        }}
                      >
                        <span>Single slide focus</span>
                      </button>
                      <div className="pdf-fx-menu-divider" role="separator" />
                    </>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      void handleCopyCurrentSlide();
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    {copiedSlide ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedSlide ? "Copied slide" : "Copy current slide"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => {
                      setZoom(1);
                      setFontScale(1);
                      setFilterQuery("");
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    <RotateCcw size={14} />
                    <span>Reset view</span>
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

        {searchOpen && viewMode === "outline" && (
          <div className="pdf-search-bar" role="search" aria-label="Search slides">
            <Search size={14} className="shrink-0 opacity-70" />
            <input
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter slides, bullets, tables, or notes…"
              className="pdf-search-input"
              aria-label="Filter slides"
            />
            <span className="pdf-search-count tabular-nums">
              {filteredSlides.length} / {slideCount}
            </span>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => {
                setFilterQuery("");
                setSearchOpen(false);
              }}
              aria-label="Close slide filter"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {drawActive && viewMode === "visual" && visualReady && (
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
            canClear={currentSlideStrokes.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClear={handleClearStrokes}
          />
        )}
      </div>

      <div ref={viewportRef} className="lp-doc-viewport">
        {status === "loading" && (
          <div className="pdf-frame-loading" role="status">
            <Loader2 size={22} className="animate-spin" aria-hidden="true" />
            <span>Loading presentation…</span>
          </div>
        )}

        {status === "error" && (
          <div className="pdf-frame-error" role="alert">
            <p>{errorMsg ?? "Could not load this presentation."}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                className="resource-watch-action-btn"
                onClick={() => setReloadNonce((n) => n + 1)}
              >
                Retry
              </button>
              <button type="button" className="resource-watch-action-btn" onClick={handleDownload}>
                Download deck
              </button>
            </div>
          </div>
        )}

        {status === "ready" && viewMode === "outline" && (
          <div className="lp-pptx-outline-stage" style={{ fontSize: `${fontScale}rem` }}>
            {parsing && (
              <div className="pdf-frame-loading" role="status">
                <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                <span>Building slide outline…</span>
              </div>
            )}

            {parseError && (
              <div className="lp-doc-inline-warn" role="alert">
                <span>{parseError}</span>
                <button
                  type="button"
                  className="lp-doc-inline-action"
                  onClick={() => setViewMode("visual")}
                >
                  Open Visual Slide
                </button>
              </div>
            )}

            {deck && deck.hasChartsOrDiagrams && (
              <div className="lp-pptx-chart-notice">
                <BarChart3 size={15} className="shrink-0" aria-hidden="true" />
                <span>
                  This deck includes charts or diagrams. Switch to <strong>Visual Slide</strong> for exact slide layouts.
                </span>
                <button
                  type="button"
                  className="lp-doc-inline-action"
                  onClick={() => setViewMode("visual")}
                >
                  View slides
                </button>
              </div>
            )}

            {deck && filteredSlides.length === 0 && (
              <div className="lp-doc-empty">No slides matched “{filterQuery}”.</div>
            )}

            {deck &&
              (outlineLayout === "single"
                ? activeSlide
                  ? [activeSlide]
                  : []
                : filteredSlides
              ).map((slide) => (
                <section
                  key={slide.index}
                  className={`lp-pptx-slide-card${slide.index - 1 === activeSlideIndex ? " is-active" : ""}`}
                  onClick={() => setActiveSlideIndex(slide.index - 1)}
                  aria-label={`Slide ${slide.index}: ${slide.title}`}
                >
                  <header className="lp-pptx-slide-head">
                    <span className="lp-pptx-slide-num tabular-nums">
                      Slide {slide.index} of {deck.slideCount}
                    </span>
                    {slide.hasCharts && (
                      <button
                        type="button"
                        className="lp-pptx-slide-chart-link"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveSlideIndex(slide.index - 1);
                          setViewMode("visual");
                        }}
                      >
                        <BarChart3 size={12} />
                        <span>View chart</span>
                      </button>
                    )}
                  </header>

                  <h3 className="lp-pptx-slide-title">{slide.title}</h3>
                  {slide.subtitle && <p className="lp-pptx-slide-subtitle">{slide.subtitle}</p>}

                  {slide.paragraphs.length > 0 && (
                    <div className="lp-pptx-slide-body">
                      {slide.paragraphs.map((p, idx) => (
                        <p
                          key={idx}
                          className={`lp-pptx-para${p.isBullet ? " is-bullet" : ""}`}
                          style={p.level > 0 ? { paddingLeft: `${p.level * 18}px` } : undefined}
                        >
                          {p.isBullet && (
                            <span className="lp-pptx-bullet-glyph" aria-hidden="true">
                              {p.level > 0 ? "◦" : "•"}
                            </span>
                          )}
                          <span>
                            {p.runs.map((run, rIdx) => {
                              if (run.bold && run.italic) {
                                return (
                                  <strong key={rIdx}>
                                    <em>{run.text}</em>
                                  </strong>
                                );
                              }
                              if (run.bold) return <strong key={rIdx}>{run.text}</strong>;
                              if (run.italic) return <em key={rIdx}>{run.text}</em>;
                              if (run.underline) return <u key={rIdx}>{run.text}</u>;
                              return <span key={rIdx}>{run.text}</span>;
                            })}
                          </span>
                        </p>
                      ))}
                    </div>
                  )}

                  {slide.tables.map((tbl, tIdx) => (
                    <div key={tIdx} className="lp-doc-table-scroll">
                      <table className="lp-doc-table">
                        <tbody>
                          {tbl.rows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) =>
                                rIdx === 0 ? (
                                  <th key={cIdx}>{cell}</th>
                                ) : (
                                  <td key={cIdx}>{cell}</td>
                                ),
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}

                  {slide.images.length > 0 && (
                    <div className="lp-pptx-image-grid">
                      {slide.images.map((img, iIdx) => (
                        <img
                          key={iIdx}
                          src={img.dataUrl}
                          alt={`${slide.title} graphic ${iIdx + 1}`}
                          referrerPolicy="no-referrer"
                          className="lp-pptx-outline-img"
                          loading="lazy"
                        />
                      ))}
                    </div>
                  )}

                  {showNotes && slide.notes && (
                    <div className="lp-pptx-notes">
                      <span className="lp-pptx-notes-label">
                        <StickyNote size={12} aria-hidden="true" />
                        Speaker notes
                      </span>
                      <p>{slide.notes}</p>
                    </div>
                  )}
                </section>
              ))}
          </div>
        )}

        {status === "ready" && viewMode === "visual" && (
          <div className="lp-pptx-visual-stage">
            {visualLoading && (
              <div className="pdf-frame-loading" role="status">
                <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                <span>Rendering Visual Slide…</span>
              </div>
            )}

            {visualError && (
              <div className="lp-doc-inline-warn" role="alert">
                <span>{visualError}</span>
                <button
                  type="button"
                  className="lp-doc-inline-action"
                  onClick={() => setViewMode("outline")}
                >
                  Back to Outline
                </button>
              </div>
            )}

            <div
              className="lp-pptx-visual-frame"
              style={
                visualReady
                  ? {
                      width: `${visualBoxSize.width}px`,
                      height: `${visualBoxSize.height}px`,
                      transform: `scale(${zoom})`,
                      transformOrigin: "top center",
                    }
                  : {
                      width: `${visualBoxSize.width}px`,
                      height: `${visualBoxSize.height}px`,
                      position: "absolute",
                      opacity: 0,
                      pointerEvents: "none",
                      overflow: "hidden",
                    }
              }
            >
              <div ref={visualMountRef} className="lp-pptx-preview-mount" />
              {visualReady && (
                <PdfInkLayer
                  pageNumber={currentPageNum}
                  strokes={currentSlideStrokes}
                  active={drawActive}
                  tool={inkTool}
                  color={inkColor}
                  penWidth={widthPreset.penWidth}
                  highlighterWidth={widthPreset.highlighterWidth}
                  eraserRadius={widthPreset.eraserRadius}
                  inkStyle={inkStyle}
                  textFont="monday"
                  inverted={inverted}
                  width={visualBoxSize.width}
                  height={visualBoxSize.height}
                  onStrokeCommit={handleStrokeCommit}
                  onStrokesReplace={handleStrokesReplace}
                />
              )}
            </div>

            {showNotes && activeSlide?.notes && (
              <div className="lp-pptx-visual-notes">
                <span className="lp-pptx-notes-label">
                  <StickyNote size={12} aria-hidden="true" />
                  Slide {activeSlide.index} notes
                </span>
                <p>{activeSlide.notes}</p>
              </div>
            )}
          </div>
        )}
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
          { label: "Slides", value: slideCount > 0 ? String(slideCount) : "—" },
          { label: "Embedded images", value: deck ? String(deck.totalImages) : "—" },
          {
            label: "Charts / diagrams",
            value: deck ? (deck.hasChartsOrDiagrams ? "Yes (use Visual Slide)" : "None detected") : "—",
          },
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
        headerExtra={
          slideCount > 1 ? (
            <div className="mr-1 flex items-center gap-0.5">
              <button
                type="button"
                className="lp-scratchpad-tool"
                onClick={() => setActiveSlideIndex((i) => Math.max(0, i - 1))}
                disabled={activeSlideIndex <= 0}
                aria-label="Previous slide in PiP"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="min-w-[34px] text-center text-[11px] font-bold tabular-nums text-muted-foreground">
                {activeSlideIndex + 1}/{slideCount}
              </span>
              <button
                type="button"
                className="lp-scratchpad-tool"
                onClick={() => setActiveSlideIndex((i) => Math.min(slideCount - 1, i + 1))}
                disabled={activeSlideIndex >= slideCount - 1}
                aria-label="Next slide in PiP"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          ) : null
        }
      >
        {({ zoom: pipZoom }) =>
          activeSlide ? (
            <div
              className="lp-doc-pip-slide"
              style={{ fontSize: `${Math.max(0.7, (pipZoom / 100) * 0.9)}rem` }}
            >
              <span className="lp-pptx-slide-num tabular-nums">
                Slide {activeSlide.index} of {deck?.slideCount ?? slideCount}
              </span>
              <h4 className="lp-pptx-slide-title">{activeSlide.title}</h4>
              {activeSlide.subtitle && (
                <p className="lp-pptx-slide-subtitle">{activeSlide.subtitle}</p>
              )}
              {activeSlide.paragraphs.length > 0 && (
                <div className="lp-pptx-slide-body">
                  {activeSlide.paragraphs.map((p, idx) => (
                    <p
                      key={idx}
                      className={`lp-pptx-para${p.isBullet ? " is-bullet" : ""}`}
                      style={p.level > 0 ? { paddingLeft: `${p.level * 14}px` } : undefined}
                    >
                      {p.isBullet && (
                        <span className="lp-pptx-bullet-glyph" aria-hidden="true">
                          {p.level > 0 ? "◦" : "•"}
                        </span>
                      )}
                      <span>{p.text}</span>
                    </p>
                  ))}
                </div>
              )}
              {activeSlide.images.length > 0 && (
                <div className="lp-pptx-image-grid">
                  {activeSlide.images.map((img, iIdx) => (
                    <img
                      key={iIdx}
                      src={img.dataUrl}
                      alt={`${activeSlide.title} graphic ${iIdx + 1}`}
                      referrerPolicy="no-referrer"
                      className="lp-pptx-outline-img"
                    />
                  ))}
                </div>
              )}
              {showNotes && activeSlide.notes && (
                <div className="lp-pptx-notes">
                  <span className="lp-pptx-notes-label">Speaker notes</span>
                  <p>{activeSlide.notes}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
              <Loader2 size={18} className="animate-spin text-primary" />
              <span>Preparing slide preview…</span>
            </div>
          )
        }
      </DocumentPipOverlay>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronUp,
  Contrast,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  Feather,
  FileText,
  Hand,
  Highlighter,
  Info,
  Maximize,
  Minimize,
  MousePointer2,
  PanelLeft,
  PenTool,
  Redo2,
  RotateCcw,
  RotateCw,
  Search,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { PdfPage } from "@/components/lambda-prep/pdf-page";
import { PdfThumbnailSidebar } from "@/components/lambda-prep/pdf-thumbnail-sidebar";
import { usePinchZoom } from "@/hooks/use-pinch-zoom";
import { buildResourceDownloadUrl } from "@/lib/download-url";
import {
  extractPageSearchHighlights,
  type PdfRawTextItem,
  type PdfSearchHighlightBox,
} from "@/lib/pdf-search";
import {
  INK_COLORS,
  INK_WIDTH_PRESETS,
  PDF_ZOOM_LEVELS,
  clampPageNumber,
  formatZoomPercent,
  type InkDocumentMap,
  type InkStroke,
  type InkStrokeStyle,
  type InkTool,
} from "@/lib/pdf-viewer";
import {
  canShowThumbnailSidebar,
  computeScaleForPreset,
  stepPdfRotation,
  type PdfScalePreset,
} from "@/lib/pdf-zoom-anchor";
import { detectDevicePerf } from "@/lib/device-perf";
import { computePrefetchWindow, isPageInPrefetchWindow } from "@/lib/pdf-page-prefetch";
import { PdfRenderQueue } from "@/lib/pdf-render-queue";
import {
  DEFAULT_PDF_LAYOUT_PREFS,
  PDF_AUTOSAVE_INTERVAL_MS,
  clearPdfSession,
  countInkStrokes,
  formatRestoreToastMessage,
  groupPagesForSpread,
  hasRestorableSession,
  loadPdfLayoutPrefs,
  loadPdfSession,
  savePdfLayoutPrefs,
  savePdfSession,
  type PdfLayoutPrefs,
  type PdfScrollMode,
  type PdfSpreadMode,
} from "@/lib/pdf-session";
import { schedulePdfCacheHousekeeping } from "@/lib/pdf-cache-api";
import { isPdfSavedOffline, readOfflinePdfBytes, removeOfflinePdf } from "@/lib/offline-pdf-store";
import { formatDate, formatFileSize } from "@/lib/format";
import {
  DEFAULT_PDF_CHUNK_SIZE,
  PdfRangeHttpError,
  RATE_LIMIT_MAX_RETRIES,
  RATE_LIMIT_RETRY_DELAY_MS,
  buildPdfDataRangeTransport,
  classifyPageNavigation,
  isRateLimitedPdfError,
  openChunkedPdfSession,
  type ChunkedPdfSession,
  type PdfCacheSource,
} from "@/lib/pdf-range-transport";
import { pickRandomStudyTip, type PdfStudyTip } from "@/lib/pdf-study-tips";
import { doxxmarksUrl } from "@/lib/doxxmarks";
import { recordDoxxmarksClick } from "@/lib/outbound-tracking";
import { logDevEvent } from "@/lib/dev-console";

interface PdfReaderProps {
  fileId: string;
  title: string;
  fileSizeBytes?: number | null | undefined;
  md5Checksum?: string | null | undefined;
  createdTime?: string | null | undefined;
  modifiedTime?: string | null | undefined;
  /** Optional pre-loaded offline PDF bytes so `/offline` opens instantaneously with zero network requests. */
  offlineBytes?: Uint8Array | null | undefined;
  inverted: boolean;
  onToggleInverted: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onCacheSourceChange?: ((source: PdfCacheSource | null, edgeColo?: string | null) => void) | undefined;
  onInkDocChange?: ((inkDoc: InkDocumentMap, totalStrokes: number) => void) | undefined;
  labels: {
    darkModeOn: string;
    darkModeOff: string;
    fullscreen: string;
    exitFullscreen: string;
    download: string;
  };
}

interface InkHistoryEntry {
  kind: "page" | "all";
  pageNumber?: number;
  beforeDoc?: InkDocumentMap;
  beforePage?: InkStroke[];
  afterPage?: InkStroke[];
}

interface CachedPageText {
  items: PdfRawTextItem[];
  width: number;
  height: number;
}

type ReaderStatus = "loading" | "ready" | "fallback" | "error";
type LoadingPhase = "preparing" | "checksum" | "chunks" | "rendering" | "almost";
type CursorToolMode = "select" | "hand";

const MAX_UNDO_STEPS = 30;
const PAGE_TURN_UNLOCK_MS = 20;
const RESTORE_TOAST_MS = 3600;
const EMPTY_STROKES: readonly InkStroke[] = [];

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export function PdfReader({
  fileId,
  title,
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
  labels,
}: PdfReaderProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const secondaryMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
  const pageTextCacheRef = useRef<Map<number, CachedPageText>>(new Map());
  const chunkSessionRef = useRef<ChunkedPdfSession | null>(null);
  const lastModePageRef = useRef<number>(1);

  const pageTurnRafRef = useRef<number | null>(null);
  const pageTurnLockRef = useRef(false);
  const pageTurnUnlockTimerRef = useRef<number | null>(null);
  const lastScrollPosRef = useRef(0);
  const scrollAccumRef = useRef(0);
  const tapStateRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    time: number;
    scrollTop: number;
    scrollLeft: number;
    cancelled: boolean;
  } | null>(null);
  const tapRevealTimerRef = useRef<number | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const suppressScrollHideUntilRef = useRef(0);
  const dirtyRef = useRef(false);
  const latestStateRef = useRef<{ page: number; zoom: number; ink: InkDocumentMap }>({
    page: 1,
    zoom: 1,
    ink: {},
  });

  // Automatically tune blur, DPR, pixel cap, queue concurrency, and animations for device tier.
  const perf = useMemo(() => detectDevicePerf(), []);
  const renderQueue = useMemo(
    () => new PdfRenderQueue(perf.renderConcurrency),
    [perf.renderConcurrency],
  );

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [status, setStatus] = useState<ReaderStatus>("loading");
  const [loadingPhase, setLoadingPhase] = useState<LoadingPhase>("preparing");
  const [loadingStage, setLoadingStage] = useState("Preparing…");
  const [scrollProgress, setScrollProgress] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [containerWidth, setContainerWidth] = useState(720);
  const [containerHeight, setContainerHeight] = useState(640);
  const [viewportWidth, setViewportWidth] = useState(
    () => (typeof window !== "undefined" ? window.innerWidth : 1024),
  );

  // Toolbar visibility (auto-hides on scroll down only in fullscreen mode).
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const [isEdgeCached, setIsEdgeCached] = useState(false);
  const [isLinearized, setIsLinearized] = useState(false);
  const [isLoadedOffline, setIsLoadedOffline] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [secondaryMenuOpen, setSecondaryMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [md5Copied, setMd5Copied] = useState(false);
  const prevSidebarAllowedRef = useRef(false);
  const [scalePreset, setScalePreset] = useState<PdfScalePreset>("auto");
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [cursorMode, setCursorMode] = useState<CursorToolMode>("select");
  const [isPageTurning, setIsPageTurning] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [loadingTip, setLoadingTip] = useState<PdfStudyTip | null>(null);

  useEffect(() => {
    setLoadingTip((prev) => pickRandomStudyTip(prev?.text));
  }, [fileId, retryCount]);

  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const suppressScrollPageSyncUntilRef = useRef(0);
  const handDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);

  // Page stacking & scrolling layout preferences
  const [layoutPrefs, setLayoutPrefs] = useState<PdfLayoutPrefs>(DEFAULT_PDF_LAYOUT_PREFS);

  // Restore toast state
  const [restoreToast, setRestoreToast] = useState<{
    message: string;
    storageKind: "persistent" | "local";
  } | null>(null);
  const pendingRestorePageRef = useRef<number | null>(null);
  const restoreToastTimerRef = useRef<number | null>(null);
  const restoreToastElRef = useRef<HTMLDivElement>(null);
  const restoreToastDismissTimerRef = useRef<number | null>(null);
  const restoreToastDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    dx: number;
    dy: number;
  } | null>(null);

  // In-PDF text search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchMatches, setSearchMatches] = useState<PdfSearchHighlightBox[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // Drawing / annotations state
  const [drawActive, setDrawActive] = useState(false);
  const [annotationsVisible, setAnnotationsVisible] = useState(true);
  const [inkTool, setInkTool] = useState<InkTool>("pen");
  const [inkColor, setInkColor] = useState<string>(INK_COLORS[0]?.value ?? "#2563eb");
  const [inkStyle, setInkStyle] = useState<InkStrokeStyle>("relative");
  const [widthPresetId, setWidthPresetId] = useState<"fine" | "medium" | "thick">("medium");
  const [inkDoc, setInkDoc] = useState<InkDocumentMap>({});
  const [undoStack, setUndoStack] = useState<InkHistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<InkHistoryEntry[]>([]);

  const widthPreset =
    INK_WIDTH_PRESETS.find((preset) => preset.id === widthPresetId) ?? INK_WIDTH_PRESETS[1]!;

  const cancelPendingTapReveal = useCallback(() => {
    if (tapRevealTimerRef.current !== null) {
      window.clearTimeout(tapRevealTimerRef.current);
      tapRevealTimerRef.current = null;
    }
  }, []);

  const handleDoubleTapZoom = useCallback(() => {
    cancelPendingTapReveal();
    suppressScrollHideUntilRef.current = performance.now() + 450;
    scrollAccumRef.current = 0;
  }, [cancelPendingTapReveal]);

  const handleBeforeZoomCommit = useCallback(() => {
    suppressScrollPageSyncUntilRef.current = performance.now() + 280;
    suppressScrollHideUntilRef.current = performance.now() + 450;
    scrollAccumRef.current = 0;
  }, []);

  const getPageElements = useCallback(() => pageElementsRef.current, []);
  const getCurrentPage = useCallback(() => currentPageRef.current, []);

  const { zoom, settledZoom, isZooming, zoomTo, zoomIn, zoomOut, resetZoom } = usePinchZoom({
    containerRef: scrollRef,
    contentRef: stackRef,
    getPageElements,
    getCurrentPage,
    initialZoom: 1,
    settleDelayMs: perf.settleDelayMs,
    disabled: drawActive,
    onDoubleTapZoom: handleDoubleTapZoom,
    onBeforeZoomCommit: handleBeforeZoomCommit,
  });

  const inlineSrc = useMemo(
    () => buildResourceDownloadUrl(fileId, "inline", md5Checksum),
    [fileId, md5Checksum],
  );
  const downloadSrc = useMemo(
    () => buildResourceDownloadUrl(fileId, "attachment", md5Checksum),
    [fileId, md5Checksum],
  );

  // Strictly gate cover-page thumbnail sidebar to desktop viewport AND fullscreen mode.
  // Automatically open it by default whenever entering desktop fullscreen.
  const sidebarAllowed = canShowThumbnailSidebar(isFullscreen, viewportWidth);

  useEffect(() => {
    const wasAllowed = prevSidebarAllowedRef.current;
    prevSidebarAllowedRef.current = sidebarAllowed;
    if (sidebarAllowed && !wasAllowed) {
      setSidebarOpen(true);
    } else if (!sidebarAllowed && sidebarOpen) {
      setSidebarOpen(false);
    }
  }, [sidebarAllowed, sidebarOpen]);

  useEffect(() => {
    if (!docPropsOpen) setMd5Copied(false);
  }, [docPropsOpen]);

  useEffect(() => {
    const syncViewport = () => setViewportWidth(window.innerWidth);
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  const totalStrokeCount = useMemo(() => countInkStrokes(inkDoc), [inkDoc]);
  const currentPageStrokeCount = (inkDoc[currentPage] ?? []).length;

  useEffect(() => {
    onInkDocChange?.(inkDoc, totalStrokeCount);
  }, [inkDoc, onInkDocChange, totalStrokeCount]);

  const chromePinned =
    !isFullscreen ||
    drawActive ||
    searchOpen ||
    zoomMenuOpen ||
    secondaryMenuOpen ||
    docPropsOpen ||
    status !== "ready";

  // Keep latest mutable ref in sync for throttled 15s autosave & unmount flush.
  latestStateRef.current = { page: currentPage, zoom, ink: inkDoc };

  useEffect(() => {
    setLayoutPrefs(loadPdfLayoutPrefs());
    schedulePdfCacheHousekeeping();
  }, []);

  useEffect(() => {
    setPageInput(String(currentPage));
    renderQueue.setActivePage(currentPage);
  }, [currentPage, renderQueue]);

  useEffect(() => {
    renderQueue.clear();
    return () => {
      renderQueue.clear();
    };
  }, [fileId, renderQueue]);

  // Mark session dirty when page, zoom, or ink changes after load.
  useEffect(() => {
    if (status === "ready") {
      dirtyRef.current = true;
    }
  }, [currentPage, inkDoc, status, zoom]);

  // Periodic local/persistent autosave every 15s + flush on pagehide/unmount.
  useEffect(() => {
    if (status !== "ready") return;

    const flush = () => {
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const snap = latestStateRef.current;
      void savePdfSession({
        version: 1,
        fileId,
        page: snap.page,
        zoom: snap.zoom,
        ink: snap.ink,
        updatedAt: Date.now(),
      });
    };

    const intervalId = window.setInterval(flush, PDF_AUTOSAVE_INTERVAL_MS);
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", handleVisibility);
      flush();
    };
  }, [fileId, status]);

  // Track viewport container dimensions and toolbar height so overlay chrome causes zero layout shift.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const nextW = Math.max(240, el.clientWidth);
      const nextH = Math.max(240, el.clientHeight);
      setContainerWidth((prev) => (prev === nextW ? prev : nextW));
      setContainerHeight((prev) => (prev === nextH ? prev : nextH));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Shared pair of IntersectionObservers for all pages so 200+ page PDFs don't
  // create hundreds of independent observer instances.
  const pageVisibilityHandlersRef = useRef<
    Map<Element, { onMount: () => void; onRelease: () => void }>
  >(new Map());
  const sharedMountObserverRef = useRef<IntersectionObserver | null>(null);
  const sharedReleaseObserverRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const handlersMap = pageVisibilityHandlersRef.current;
    const mountObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            handlersMap.get(entry.target)?.onMount();
          }
        }
      },
      { root, rootMargin: perf.mountMargin },
    );
    const releaseObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            handlersMap.get(entry.target)?.onRelease();
          }
        }
      },
      { root, rootMargin: perf.releaseMargin },
    );
    sharedMountObserverRef.current = mountObserver;
    sharedReleaseObserverRef.current = releaseObserver;
    for (const el of handlersMap.keys()) {
      mountObserver.observe(el);
      releaseObserver.observe(el);
    }
    return () => {
      mountObserver.disconnect();
      releaseObserver.disconnect();
      sharedMountObserverRef.current = null;
      sharedReleaseObserverRef.current = null;
    };
  }, [perf.mountMargin, perf.releaseMargin]);

  const registerVisibilityHandlers = useCallback(
    (el: HTMLDivElement, handlers: { onMount: () => void; onRelease: () => void }) => {
      pageVisibilityHandlersRef.current.set(el, handlers);
      sharedMountObserverRef.current?.observe(el);
      sharedReleaseObserverRef.current?.observe(el);
      return () => {
        pageVisibilityHandlersRef.current.delete(el);
        sharedMountObserverRef.current?.unobserve(el);
        sharedReleaseObserverRef.current?.unobserve(el);
      };
    },
    [],
  );

  useEffect(() => {
    const chromeEl = chromeRef.current;
    const shellEl = shellRef.current;
    if (!chromeEl || !shellEl) return;
    const syncOffset = () => {
      const h = chromeEl.offsetHeight;
      if (h > 0) {
        shellEl.style.setProperty("--pdf-toolbar-offset", `${h}px`);
      }
    };
    syncOffset();
    const ro = new ResizeObserver(syncOffset);
    ro.observe(chromeEl);
    return () => ro.disconnect();
  }, [drawActive, searchOpen, status]);

  const basePageWidth = useMemo(() => {
    const pad = containerWidth <= 560 ? 20 : 36;
    const usable = Math.max(220, containerWidth - pad);
    if (layoutPrefs.scrollMode === "wrapped") {
      return Math.max(210, Math.min(360, Math.floor((usable - 16) / 2)));
    }
    if (layoutPrefs.spreadMode !== "single" && usable >= 520) {
      return Math.max(220, Math.min(420, Math.floor((usable - 14) / 2)));
    }
    return Math.min(820, usable);
  }, [containerWidth, layoutPrefs.scrollMode, layoutPrefs.spreadMode]);

  const pageRows = useMemo(
    () =>
      layoutPrefs.scrollMode === "vertical"
        ? groupPagesForSpread(numPages, layoutPrefs.spreadMode)
        : Array.from({ length: numPages }, (_, i) => [i + 1]),
    [layoutPrefs.scrollMode, layoutPrefs.spreadMode, numPages],
  );

  // Load PDF document strictly via 206 byte-range chunks + restore prior session & annotations.
  useEffect(() => {
    let cancelled = false;
    let docReady = false;
    let activeTask: { destroy: () => Promise<void> } | null = null;
    let chunkSession: ChunkedPdfSession | null = null;
    const abortController = new AbortController();

    pageTextCacheRef.current.clear();
    setPdf(null);
    setNumPages(0);
    setCurrentPage(1);
    setScrollProgress(0);
    setLoadError(null);
    setRestoreToast(null);
    setUndoStack([]);
    setRedoStack([]);
    setInkDoc({});
    setSearchMatches([]);
    setSearchQuery("");
    setConfirmClearAll(false);
    setToolbarHidden(false);
    setIsLinearized(false);
    setIsLoadedOffline(false);
    setRotation(0);
    setScalePreset("auto");
    dirtyRef.current = false;

    setStatus("loading");
    setLoadingPhase("preparing");
    setLoadingStage("Preparing…");

    const boot = async () => {
      const bootStartedAt = performance.now();
      try {
        const [{ session, storageKind }, pdfjsLib, localSavedBytes] = await Promise.all([
          loadPdfSession(fileId),
          import("pdfjs-dist"),
          offlineBytes
            ? Promise.resolve(offlineBytes)
            : readOfflinePdfBytes(fileId, fileSizeBytes),
        ]);
        if (cancelled) return;

        if (session && Object.keys(session.ink).length > 0) {
          setInkDoc(session.ink);
        }

        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";

        let doc: PDFDocumentProxy | null = null;

        if (localSavedBytes && localSavedBytes.byteLength > 0) {
          // Instant zero-network load from offline-pdfs-v1 (or caller-provided bytes).
          setLoadingPhase("rendering");
          setLoadingStage("Opening offline copy…");
          setIsLoadedOffline(true);
          setIsEdgeCached(true);
          onCacheSourceChange?.("browser", null);

          const loadingTask = pdfjsLib.getDocument({
            data: localSavedBytes.slice(),
            cMapUrl: "/pdfjs/cmaps/",
            cMapPacked: true,
            standardFontDataUrl: "/pdfjs/standard_fonts/",
            wasmUrl: "/pdfjs/wasm/",
          });
          activeTask = loadingTask;
          try {
            doc = await loadingTask.promise;
            if (cancelled) {
              await loadingTask.destroy();
              return;
            }
            logDevEvent("offline", `Opened "${title}" from full offline copy`, {
              detail: `${formatFileSize(localSavedBytes.byteLength)} · ${doc.numPages}p · ${Math.round(performance.now() - bootStartedAt)}ms`,
            });
          } catch (offlineErr) {
            await loadingTask.destroy().catch(() => {});
            activeTask = null;
            if (cancelled) return;
            const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
            if (!offlineBytes && isOnline) {
              // Self-heal any corrupt/truncated legacy offline copy and stream online cleanly.
              logDevEvent("offline", `Removed unreadable offline copy of "${title}" — streaming online`, {
                level: "warn",
              });
              await removeOfflinePdf(fileId);
              setIsLoadedOffline(false);
              setIsEdgeCached(false);
              onCacheSourceChange?.(null, null);
              doc = null;
            } else {
              throw offlineErr;
            }
          }
        }

        if (!doc) {
          const sleepWithAbort = (ms: number) =>
            new Promise<void>((resolve) => {
              if (cancelled || abortController.signal.aborted) {
                resolve();
                return;
              }
              const timer = window.setTimeout(() => {
                abortController.signal.removeEventListener("abort", onAbort);
                resolve();
              }, ms);
              const onAbort = () => {
                window.clearTimeout(timer);
                resolve();
              };
              abortController.signal.addEventListener("abort", onAbort, { once: true });
            });

          const totalRateAttempts = RATE_LIMIT_MAX_RETRIES;
          const retryWindowSecs = Math.max(1, Math.ceil(RATE_LIMIT_RETRY_DELAY_MS / 1000));

          for (let rateAttempt = 0; rateAttempt <= totalRateAttempts; rateAttempt++) {
            if (cancelled) return;

            if (rateAttempt === 0) {
              setLoadingPhase("checksum");
              setLoadingStage(
                md5Checksum
                  ? `Verifying MD5 checksum (${md5Checksum.slice(0, 8)})…`
                  : "Verifying MD5 checksum…",
              );
            } else {
              setLoadingPhase("chunks");
              setLoadingStage(`Server busy, trying again (${rateAttempt}/${totalRateAttempts})…`);
            }

            let chunkPhaseStarted = false;
            const earlyStreamTimer = window.setTimeout(() => {
              if (cancelled || docReady || chunkPhaseStarted) return;
              if (rateAttempt === 0) {
                setLoadingPhase("chunks");
                setLoadingStage("Streaming chunks…");
              }
            }, 120);

            let rejectChunkLoad: ((err: unknown) => void) | null = null;
            const chunkFailurePromise = new Promise<never>((_resolve, reject) => {
              rejectChunkLoad = reject;
            });
            // Prevent unhandled rejection if boot completes before any late chunk error.
            chunkFailurePromise.catch(() => {});

            try {
              chunkSession = await openChunkedPdfSession({
                url: inlineSrc,
                fileId,
                md5Checksum,
                knownTotalBytes: fileSizeBytes,
                signal: abortController.signal,
                onProgress: (snap) => {
                  if (cancelled) return;
                  onCacheSourceChange?.(snap.cacheSource, snap.edgeColo);
                  if (docReady) return;
                  chunkPhaseStarted = true;
                  window.clearTimeout(earlyStreamTimer);
                  const pct =
                    snap.totalBytes <= DEFAULT_PDF_CHUNK_SIZE * 2
                      ? Math.min(96, Math.max(18, Math.round((snap.bytesLoaded / snap.totalBytes) * 100)))
                      : Math.min(88, 16 + snap.chunksLoaded * 18);

                  if (snap.chunksLoaded === 1 && snap.bytesLoaded >= snap.totalBytes) {
                    setLoadingPhase("rendering");
                    setLoadingStage("Rendering…");
                  } else if (snap.chunksLoaded <= 2) {
                    setLoadingPhase("chunks");
                    setLoadingStage(`Streaming bytes · ${pct}%`);
                  } else {
                    setLoadingPhase("rendering");
                    setLoadingStage("Rendering…");
                  }
                },
                onError: (err) => {
                  window.clearTimeout(earlyStreamTimer);
                  if (cancelled) return;
                  if (!docReady) {
                    rejectChunkLoad?.(err);
                  } else {
                    console.warn("Background PDF byte-range fetch failed:", err);
                  }
                },
              });
              window.clearTimeout(earlyStreamTimer);
              if (cancelled) {
                chunkSession.abort();
                return;
              }
              chunkSessionRef.current = chunkSession;
              lastModePageRef.current = 1;
              setIsEdgeCached(chunkSession.isEdgeCached);
              setIsLinearized(chunkSession.isLinearized);
              onCacheSourceChange?.(chunkSession.cacheSource, chunkSession.edgeColo);

              if (chunkSession.totalBytes <= chunkSession.profile.coverChunkBytes) {
                setLoadingPhase("rendering");
                setLoadingStage("Rendering…");
              }

              const rangeTransport = buildPdfDataRangeTransport(
                pdfjsLib.PDFDataRangeTransport,
                chunkSession,
                title,
              );

              const loadingTask = pdfjsLib.getDocument({
                range: rangeTransport,
                cMapUrl: "/pdfjs/cmaps/",
                cMapPacked: true,
                standardFontDataUrl: "/pdfjs/standard_fonts/",
                wasmUrl: "/pdfjs/wasm/",
                withCredentials: false,
                rangeChunkSize: chunkSession.rangeChunkSize,
                disableAutoFetch: true,
                disableStream: true,
                disableRange: false,
              });
              activeTask = loadingTask;

              doc = await Promise.race([loadingTask.promise, chunkFailurePromise]);
              if (cancelled) {
                await loadingTask.destroy();
                return;
              }
              break;
            } catch (attemptErr) {
              window.clearTimeout(earlyStreamTimer);
              chunkSession?.abort();
              chunkSession = null;
              chunkSessionRef.current = null;
              if (activeTask) {
                const taskToDestroy = activeTask;
                activeTask = null;
                await taskToDestroy.destroy().catch(() => {});
              }
              if (cancelled) return;

              if (!isRateLimitedPdfError(attemptErr)) {
                throw attemptErr;
              }

              if (rateAttempt < totalRateAttempts) {
                const nextTry = rateAttempt + 1;
                logDevEvent(
                  "pdf",
                  `Server busy (429/503), retrying (${nextTry}/${totalRateAttempts}) after ${retryWindowSecs}s`,
                  { level: "warn", detail: title },
                );
                setLoadingPhase("chunks");
                for (let secs = retryWindowSecs; secs >= 1; secs--) {
                  if (cancelled || abortController.signal.aborted) return;
                  setLoadingStage(
                    `Server busy, trying again (${nextTry}/${totalRateAttempts}) in ${secs}s…`,
                  );
                  await sleepWithAbort(1000);
                }
                continue;
              }

              logDevEvent(
                "pdf",
                `Rate-limited after ${totalRateAttempts} retries — Drive preview fallback engaged`,
                { level: "warn", detail: title },
              );
              setIsEdgeCached(false);
              onCacheSourceChange?.(null, null);
              setLoadError(
                "The server is currently under heavy load, so we're showing the Google Drive preview instead.",
              );
              setStatus("fallback");
              return;
            }
          }
        }

        if (!doc) {
          throw new Error("Unable to initialize PDF document.");
        }

        docReady = true;
        setPdf(doc);
        setNumPages(doc.numPages);
        setStatus("ready");
        if (chunkSession) {
          const flags = [
            `source:${chunkSession.cacheSource}`,
            chunkSession.edgeColo ? `colo:${chunkSession.edgeColo}` : null,
            chunkSession.isLinearized ? "linearized" : "standard",
            `${doc.numPages}p`,
            `${Math.round(performance.now() - bootStartedAt)}ms`,
          ].filter(Boolean);
          logDevEvent("pdf", `Stream ready for "${title}"`, { detail: flags.join(" · ") });
        }

        if (session && hasRestorableSession(session)) {
          const targetPage = clampPageNumber(session.page, doc.numPages);
          if (targetPage > 2 && chunkSession) {
            chunkSession.setNavigationMode("jump", targetPage);
            lastModePageRef.current = targetPage;
          }
          setCurrentPage(targetPage);
          if (Math.abs(session.zoom - 1) > 0.02) {
            zoomTo(session.zoom, true);
          }
          if (targetPage > 1) {
            pendingRestorePageRef.current = targetPage;
          }
          setRestoreToast({
            message: formatRestoreToastMessage({ ...session, page: targetPage }),
            storageKind,
          });
          if (restoreToastTimerRef.current !== null) {
            window.clearTimeout(restoreToastTimerRef.current);
          }
          restoreToastTimerRef.current = window.setTimeout(() => {
            setRestoreToast(null);
            restoreToastTimerRef.current = null;
          }, RESTORE_TOAST_MS);
        }
      } catch (err) {
        if (cancelled) return;
        console.warn("PDF.js failed to load document:", err);
        const status =
          err instanceof PdfRangeHttpError
            ? err.status
            : err && typeof err === "object" && "status" in err
              ? Number((err as { status: unknown }).status)
              : null;
        const message = err instanceof Error ? err.message : "";
        if (status === 503 || status === 429 || message.includes("429") || message.includes("503")) {
          setLoadError("This PDF is temporarily busy on Google Drive. Please wait a moment and retry.");
        } else if (status === 404 || message.includes("404")) {
          setLoadError("This PDF could not be found in Drive.");
        } else {
          setLoadError("Unable to load this PDF right now. Please retry or download the file.");
        }
        setStatus("error");
      }
    };

    void boot();

    return () => {
      cancelled = true;
      abortController.abort();
      chunkSession?.abort();
      if (restoreToastTimerRef.current !== null) {
        window.clearTimeout(restoreToastTimerRef.current);
        restoreToastTimerRef.current = null;
      }
      if (restoreToastDismissTimerRef.current !== null) {
        window.clearTimeout(restoreToastDismissTimerRef.current);
        restoreToastDismissTimerRef.current = null;
      }
      if (activeTask) {
        void activeTask.destroy();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, fileSizeBytes, inlineSrc, md5Checksum, offlineBytes, retryCount]);

  // Once pages mount after restore, jump instantly to the restored page.
  useEffect(() => {
    const target = pendingRestorePageRef.current;
    if (status !== "ready" || !target) return;
    const raf = window.requestAnimationFrame(() => {
      const el = pageElementsRef.current.get(target);
      const container = scrollRef.current;
      if (el && container) {
        pendingRestorePageRef.current = null;
        if (layoutPrefs.scrollMode === "horizontal") {
          container.scrollLeft = Math.max(0, el.offsetLeft - 16);
        } else {
          container.scrollTop = Math.max(0, el.offsetTop - 16);
        }
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [layoutPrefs.scrollMode, numPages, status]);

  // Cancel any in-flight page-turn animation on unmount or file change.
  useEffect(() => {
    return () => {
      if (pageTurnRafRef.current !== null) {
        window.cancelAnimationFrame(pageTurnRafRef.current);
        pageTurnRafRef.current = null;
      }
      if (pageTurnUnlockTimerRef.current !== null) {
        window.clearTimeout(pageTurnUnlockTimerRef.current);
        pageTurnUnlockTimerRef.current = null;
      }
      pageTurnLockRef.current = false;
    };
  }, [fileId]);

  const registerPageElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(pageNumber, el);
    } else {
      pageElementsRef.current.delete(pageNumber);
    }
  }, []);

  // Scroll listener: progress hairline, active page, AND scroll-only toolbar hide with hysteresis.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || status !== "ready" || numPages <= 0) return;

    const isHorizontal = layoutPrefs.scrollMode === "horizontal";
    lastScrollPosRef.current = isHorizontal ? container.scrollLeft : container.scrollTop;
    scrollAccumRef.current = 0;

    let rafId = 0;
    const updateOnScroll = () => {
      rafId = 0;
      const pos = isHorizontal ? container.scrollLeft : container.scrollTop;
      const maxScroll = Math.max(
        1,
        isHorizontal
          ? container.scrollWidth - container.clientWidth
          : container.scrollHeight - container.clientHeight,
      );
      setScrollProgress(Math.min(1, Math.max(0, pos / maxScroll)));

      const delta = pos - lastScrollPosRef.current;
      lastScrollPosRef.current = pos;

      if (Math.abs(delta) > 3) {
        cancelPendingTapReveal();
        if (tapStateRef.current) tapStateRef.current.cancelled = true;
      }

      if (
        !chromePinned &&
        !pageTurnLockRef.current &&
        performance.now() >= suppressScrollHideUntilRef.current
      ) {
        if (pos < 28) {
          scrollAccumRef.current = 0;
          setToolbarHidden(false);
        } else if (delta !== 0) {
          // Reset directional accumulator when scroll direction reverses to avoid jitter.
          if ((delta > 0 && scrollAccumRef.current < 0) || (delta < 0 && scrollAccumRef.current > 0)) {
            scrollAccumRef.current = 0;
          }
          scrollAccumRef.current += delta;

          if (scrollAccumRef.current >= 28 && pos > 56) {
            scrollAccumRef.current = 0;
            setToolbarHidden(true);
          } else if (scrollAccumRef.current <= -20) {
            scrollAccumRef.current = 0;
            setToolbarHidden(false);
          }
        }
      }

      if (pageTurnLockRef.current || performance.now() < suppressScrollPageSyncUntilRef.current) {
        return;
      }

      const cRect = container.getBoundingClientRect();
      const targetPos = isHorizontal
        ? cRect.left + cRect.width * 0.35
        : cRect.top + cRect.height * 0.32;
      let closestPage = 1;
      let closestDist = Number.POSITIVE_INFINITY;

      pageElementsRef.current.forEach((el, pageNum) => {
        const rect = el.getBoundingClientRect();
        const start = isHorizontal ? rect.left : rect.top;
        const end = isHorizontal ? rect.right : rect.bottom;
        const dist =
          targetPos >= start && targetPos <= end
            ? 0
            : Math.min(Math.abs(start - targetPos), Math.abs(end - targetPos));
        if (dist < closestDist) {
          closestDist = dist;
          closestPage = pageNum;
        }
      });

      setCurrentPage((prev) => (prev === closestPage ? prev : closestPage));
    };

    const handleScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateOnScroll);
    };

    updateOnScroll();
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [cancelPendingTapReveal, chromePinned, layoutPrefs.scrollMode, numPages, status]);

  // Clean up any pending tap-reveal timer on unmount.
  useEffect(() => {
    return () => cancelPendingTapReveal();
  }, [cancelPendingTapReveal]);

  // Always show toolbar whenever a popover/draw/search tool becomes active.
  useEffect(() => {
    if (chromePinned) {
      cancelPendingTapReveal();
      scrollAccumRef.current = 0;
      setToolbarHidden(false);
    }
  }, [cancelPendingTapReveal, chromePinned]);

  // Close open popovers on outside click / Escape.
  useEffect(() => {
    if (!zoomMenuOpen && !secondaryMenuOpen && !docPropsOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (zoomMenuOpen && !zoomMenuRef.current?.contains(target)) setZoomMenuOpen(false);
      if (secondaryMenuOpen && !secondaryMenuRef.current?.contains(target)) {
        setSecondaryMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setZoomMenuOpen(false);
        setSecondaryMenuOpen(false);
        setDocPropsOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [docPropsOpen, secondaryMenuOpen, zoomMenuOpen]);

  const jumpToPage = useCallback(
    (target: number, instant = false) => {
      if (numPages <= 0 || pageTurnLockRef.current) return;
      const page = clampPageNumber(target, numPages);
      const navMode = classifyPageNavigation(lastModePageRef.current, page);
      chunkSessionRef.current?.setNavigationMode(navMode, page);
      lastModePageRef.current = page;
      const el = pageElementsRef.current.get(page);
      const container = scrollRef.current;

      suppressScrollHideUntilRef.current = performance.now() + 450;
      scrollAccumRef.current = 0;
      setToolbarHidden(false);
      setCurrentPage(page);
      setPageInput(String(page));

      if (!el || !container) return;

      const isHorizontal = layoutPrefs.scrollMode === "horizontal";
      const destination = isHorizontal
        ? Math.max(0, Math.min(container.scrollWidth - container.clientWidth, el.offsetLeft - 16))
        : Math.max(0, Math.min(container.scrollHeight - container.clientHeight, el.offsetTop - 16));
      const startPos = isHorizontal ? container.scrollLeft : container.scrollTop;
      const delta = destination - startPos;
      const duration = instant ? 0 : perf.pageTurnMs;

      if (duration <= 0 || Math.abs(delta) < 2) {
        if (isHorizontal) container.scrollLeft = destination;
        else container.scrollTop = destination;
        return;
      }

      pageTurnLockRef.current = true;
      setIsPageTurning(true);

      const startTime = performance.now();
      const step = (now: number) => {
        const progress = Math.min(1, (now - startTime) / duration);
        const pos = startPos + delta * easeOutCubic(progress);
        if (isHorizontal) container.scrollLeft = pos;
        else container.scrollTop = pos;

        if (progress < 1) {
          pageTurnRafRef.current = window.requestAnimationFrame(step);
        } else {
          pageTurnRafRef.current = null;
          if (isHorizontal) container.scrollLeft = destination;
          else container.scrollTop = destination;
          pageTurnUnlockTimerRef.current = window.setTimeout(() => {
            pageTurnUnlockTimerRef.current = null;
            pageTurnLockRef.current = false;
            setIsPageTurning(false);
          }, PAGE_TURN_UNLOCK_MS);
        }
      };

      pageTurnRafRef.current = window.requestAnimationFrame(step);
    },
    [layoutPrefs.scrollMode, numPages, perf.pageTurnMs],
  );

  const handlePageSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) jumpToPage(parsed);
    else setPageInput(String(currentPage));
  };

  const updateLayoutPrefs = (patch: Partial<PdfLayoutPrefs>) => {
    setLayoutPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePdfLayoutPrefs(next);
      return next;
    });
  };

  // Revert back to original (clears saved progress & annotations).
  const handleRevertToOriginal = useCallback(async () => {
    setRestoreToast(null);
    setInkDoc({});
    setUndoStack([]);
    setRedoStack([]);
    setConfirmClearAll(false);
    dirtyRef.current = false;
    zoomTo(1, true);
    jumpToPage(1, true);
    await clearPdfSession(fileId);
  }, [fileId, jumpToPage, zoomTo]);

  // Ink editing (saved on the 15s autosave cycle to reduce write load).
  const commitPageStrokes = useCallback((pageNumber: number, nextStrokes: InkStroke[]) => {
    setInkDoc((prev) => {
      const beforePage = prev[pageNumber] ?? [];
      const updated: InkDocumentMap = { ...prev };
      if (nextStrokes.length > 0) updated[pageNumber] = nextStrokes;
      else delete updated[pageNumber];
      setUndoStack((stack) => [
        ...stack.slice(-(MAX_UNDO_STEPS - 1)),
        { kind: "page", pageNumber, beforePage, afterPage: nextStrokes },
      ]);
      setRedoStack([]);
      dirtyRef.current = true;
      return updated;
    });
  }, []);

  const handleStrokeCommit = useCallback(
    (pageNumber: number, stroke: InkStroke) => {
      setAnnotationsVisible(true);
      const existing = inkDoc[pageNumber] ?? [];
      commitPageStrokes(pageNumber, [...existing, stroke]);
    },
    [commitPageStrokes, inkDoc],
  );

  const handleStrokesReplace = useCallback(
    (pageNumber: number, nextStrokes: InkStroke[]) => {
      commitPageStrokes(pageNumber, nextStrokes);
    },
    [commitPageStrokes],
  );

  const handleClearCurrentPage = useCallback(() => {
    const existing = inkDoc[currentPage] ?? [];
    if (existing.length === 0) return;
    commitPageStrokes(currentPage, []);
  }, [commitPageStrokes, currentPage, inkDoc]);

  const handleDeleteAllAnnotations = useCallback(() => {
    if (totalStrokeCount === 0) return;
    const beforeDoc = { ...inkDoc };
    setInkDoc({});
    setConfirmClearAll(false);
    setUndoStack((stack) => [
      ...stack.slice(-(MAX_UNDO_STEPS - 1)),
      { kind: "all", beforeDoc },
    ]);
    setRedoStack([]);
    dirtyRef.current = true;
  }, [inkDoc, totalStrokeCount]);

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      const entry = stack[stack.length - 1];
      if (!entry) return stack;
      setInkDoc((prev) => {
        if (entry.kind === "all" && entry.beforeDoc) {
          setRedoStack((redo) => [...redo, { kind: "all", beforeDoc: prev }]);
          return entry.beforeDoc;
        }
        const pageNum = entry.pageNumber ?? 1;
        const next: InkDocumentMap = { ...prev };
        const beforePage = entry.beforePage ?? [];
        if (beforePage.length > 0) next[pageNum] = beforePage;
        else delete next[pageNum];
        setRedoStack((redo) => [...redo, entry]);
        return next;
      });
      dirtyRef.current = true;
      return stack.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      const entry = stack[stack.length - 1];
      if (!entry) return stack;
      setInkDoc((prev) => {
        if (entry.kind === "all") {
          setUndoStack((undo) => [...undo, { kind: "all", beforeDoc: prev }]);
          return {};
        }
        const pageNum = entry.pageNumber ?? 1;
        const next: InkDocumentMap = { ...prev };
        const afterPage = entry.afterPage ?? [];
        if (afterPage.length > 0) next[pageNum] = afterPage;
        else delete next[pageNum];
        setUndoStack((undo) => [...undo, entry]);
        return next;
      });
      dirtyRef.current = true;
      return stack.slice(0, -1);
    });
  }, []);

  const applyScalePreset = useCallback(
    (preset: Exclude<PdfScalePreset, "custom">) => {
      const isRotated = rotation === 90 || rotation === 270;
      const refPageEl = pageElementsRef.current.get(currentPageRef.current);
      const naturalW = basePageWidth;
      const naturalH =
        refPageEl && refPageEl.offsetWidth > 0 && refPageEl.offsetHeight > 0
          ? (refPageEl.offsetHeight / refPageEl.offsetWidth) * basePageWidth
          : isRotated
            ? basePageWidth / Math.SQRT2
            : basePageWidth * Math.SQRT2;
      const spreadFactor =
        layoutPrefs.scrollMode === "vertical" && layoutPrefs.spreadMode !== "single" ? 2 : 1;
      const targetScale = computeScaleForPreset({
        preset,
        containerWidth,
        containerHeight,
        basePageWidth: naturalW,
        basePageHeight: naturalH,
        horizontalPadding: containerWidth <= 560 ? 20 : 40,
        verticalPadding: 28,
        spreadFactor,
      });
      setScalePreset(preset);
      zoomTo(targetScale, false, true);
      setZoomMenuOpen(false);
    },
    [
      basePageWidth,
      containerHeight,
      containerWidth,
      layoutPrefs.scrollMode,
      layoutPrefs.spreadMode,
      rotation,
      zoomTo,
    ],
  );

  const handleRotate = useCallback((delta: 90 | -90) => {
    setRotation((prev) => stepPdfRotation(prev, delta));
    suppressScrollPageSyncUntilRef.current = performance.now() + 260;
  }, []);

  const scrollToMatch = useCallback(
    (match: PdfSearchHighlightBox) => {
      const container = scrollRef.current;
      const pageEl = pageElementsRef.current.get(match.pageNumber);
      suppressScrollHideUntilRef.current = performance.now() + 450;
      scrollAccumRef.current = 0;
      setToolbarHidden(false);
      setCurrentPage(match.pageNumber);
      setPageInput(String(match.pageNumber));
      if (!container || !pageEl) return;

      const isHorizontal = layoutPrefs.scrollMode === "horizontal";
      const pageH = pageEl.offsetHeight;
      const pageW = pageEl.offsetWidth;
      const targetY = pageEl.offsetTop + match.y * pageH - container.clientHeight * 0.36;
      const targetX = pageEl.offsetLeft + match.x * pageW - container.clientWidth * 0.3;

      if (isHorizontal) {
        container.scrollLeft = Math.max(0, Math.min(container.scrollWidth - container.clientWidth, targetX));
      } else {
        container.scrollTop = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, targetY));
      }
    },
    [layoutPrefs.scrollMode],
  );

  // Lazy cached in-PDF text search producing real highlight boxes
  const runSearch = useCallback(
    async (rawQuery: string, caseSensitive: boolean) => {
      const trimmed = rawQuery.trim();
      if (!pdf || !trimmed) {
        setSearchMatches([]);
        setActiveMatchIdx(0);
        return;
      }

      setSearchBusy(true);
      try {
        const found: PdfSearchHighlightBox[] = [];

        for (let p = 1; p <= pdf.numPages; p += 1) {
          let cached = pageTextCacheRef.current.get(p);
          if (!cached) {
            const page = await pdf.getPage(p);
            const vp = page.getViewport({ scale: 1 });
            const content = await page.getTextContent();
            const items: PdfRawTextItem[] = [];
            for (const raw of content.items) {
              if ("str" in raw && Array.isArray(raw.transform)) {
                items.push({
                  str: raw.str,
                  transform: raw.transform as number[],
                  width: typeof raw.width === "number" ? raw.width : 0,
                  height: typeof raw.height === "number" ? raw.height : 0,
                });
              }
            }
            cached = { items, width: vp.width, height: vp.height };
            pageTextCacheRef.current.set(p, cached);
          }

          const pageHits = extractPageSearchHighlights(
            p,
            cached.items,
            cached.width,
            cached.height,
            trimmed,
            caseSensitive,
            found.length,
            250,
          );
          if (pageHits.length > 0) {
            found.push(...pageHits);
          }
          if (found.length >= 250) break;
        }

        setSearchMatches(found);
        setActiveMatchIdx(0);
        if (found[0]) {
          scrollToMatch(found[0]);
        }
      } finally {
        setSearchBusy(false);
      }
    },
    [pdf, scrollToMatch],
  );

  // Debounce search typing smoothly (220ms)
  useEffect(() => {
    if (!searchOpen) return;
    if (!searchQuery.trim()) {
      setSearchMatches([]);
      setActiveMatchIdx(0);
      return;
    }
    const timer = window.setTimeout(() => {
      void runSearch(searchQuery, searchCaseSensitive);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [runSearch, searchCaseSensitive, searchOpen, searchQuery]);

  const stepSearchMatch = useCallback(
    (delta: 1 | -1) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (activeMatchIdx + delta + searchMatches.length) % searchMatches.length;
      setActiveMatchIdx(nextIdx);
      const match = searchMatches[nextIdx];
      if (match) scrollToMatch(match);
    },
    [activeMatchIdx, scrollToMatch, searchMatches],
  );

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, PdfSearchHighlightBox[]>();
    for (const m of searchMatches) {
      const bucket = map.get(m.pageNumber);
      if (bucket) bucket.push(m);
      else map.set(m.pageNumber, [m]);
    }
    return map;
  }, [searchMatches]);
  const activeSearchPage = searchMatches[activeMatchIdx]?.pageNumber ?? null;

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && status === "ready") {
        const root = scrollRef.current?.parentElement;
        if (root && (isFullscreen || root.contains(document.activeElement))) {
          e.preventDefault();
          setSearchOpen(true);
          window.setTimeout(() => searchInputRef.current?.focus(), 20);
        }
        return;
      }

      if (isTyping || status !== "ready") return;

      const root = scrollRef.current?.parentElement;
      if (!root) return;
      const active = document.activeElement;
      if (!(isFullscreen || root.contains(active) || active === document.body)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && drawActive) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          zoomIn();
        } else if (e.key === "-") {
          e.preventDefault();
          zoomOut();
        } else if (e.key === "0") {
          e.preventDefault();
          resetZoom();
        }
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        jumpToPage(currentPage - 1);
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        jumpToPage(currentPage + 1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    currentPage,
    drawActive,
    handleRedo,
    handleUndo,
    isFullscreen,
    jumpToPage,
    resetZoom,
    status,
    zoomIn,
    zoomOut,
  ]);

  const shellClasses = [
    "pdf-reader-shell",
    isFullscreen ? "is-fullscreen" : "",
    !perf.blurEnabled || perf.isLowEnd ? "is-perf-lite" : "",
    toolbarHidden && !chromePinned ? "is-toolbar-hidden" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const stackClasses = [
    "pdf-pages-stack",
    layoutPrefs.scrollMode === "horizontal" ? "is-horizontal" : "",
    layoutPrefs.scrollMode === "wrapped" ? "is-wrapped" : "",
  ]
    .filter(Boolean)
    .join(" ");

  // Prefetch neighboring page byte-chunks and metadata into RAM so scrolling
  // and page turns render immediately without hitting a blank wait screen.
  useEffect(() => {
    if (!pdf || numPages <= 0) return;
    renderQueue.setActivePage(currentPage);
    if (currentPage !== lastModePageRef.current) {
      const mode = classifyPageNavigation(lastModePageRef.current, currentPage);
      chunkSessionRef.current?.setNavigationMode(mode, currentPage);
      lastModePageRef.current = currentPage;
    }

    let cancelled = false;
    const aheadCount = isLinearized ? 1 : perf.prefetchAhead;
    const behindCount = isLinearized ? 0 : perf.prefetchBehind;
    const windowPages = computePrefetchWindow({
      activePage: currentPage,
      numPages,
      ahead: aheadCount,
      behind: behindCount,
    });

    const warmNeighbors = async () => {
      for (const pageNum of windowPages) {
        if (cancelled) return;
        try {
          await pdf.getPage(pageNum);
        } catch {
          // Best-effort warmup; page render handles real errors independently.
        }
      }
    };
    void warmNeighbors();

    return () => {
      cancelled = true;
    };
  }, [currentPage, isLinearized, numPages, pdf, perf.prefetchAhead, perf.prefetchBehind, renderQueue]);

  const handlePagePreviewReady = useCallback((pageNum: number) => {
    if (pageNum === 1) {
      chunkSessionRef.current?.startBackgroundPrefetch();
    }
  }, []);

  const renderPageNode = (pageNum: number) => (
    <PdfPage
      key={`${fileId}-p-${pageNum}`}
      pdf={pdf!}
      pageNumber={pageNum}
      baseWidth={basePageWidth}
      zoom={zoom}
      settledZoom={settledZoom}
      rotation={rotation}
      scrollRoot={scrollRef.current}
      renderQueue={renderQueue}
      inverted={inverted}
      isCurrentPage={currentPage === pageNum}
      drawActive={drawActive}
      inkTool={inkTool}
      inkColor={inkColor}
      penWidth={widthPreset.penWidth}
      highlighterWidth={widthPreset.highlighterWidth}
      inkStyle={inkStyle}
      strokes={annotationsVisible ? (inkDoc[pageNum] ?? EMPTY_STROKES) : EMPTY_STROKES}
      dprCap={perf.dprCap}
      maxCanvasPixels={perf.maxCanvasPixels}
      mountMargin={perf.mountMargin}
      releaseMargin={perf.releaseMargin}
      progressiveFirstPass={!isEdgeCached}
      onPreviewReady={handlePagePreviewReady}
      prefetchActive={isPageInPrefetchWindow(
        pageNum,
        currentPage,
        numPages,
        isLinearized ? 1 : perf.prefetchAhead,
        isLinearized ? 0 : perf.prefetchBehind,
      )}
      searchHighlights={highlightsByPage.get(pageNum)}
      activeMatchIndex={activeMatchIdx}
      searchMatchCount={highlightsByPage.get(pageNum)?.length ?? 0}
      isActiveSearchPage={activeSearchPage === pageNum}
      registerVisibilityHandlers={registerVisibilityHandlers}
      onStrokeCommit={handleStrokeCommit}
      onStrokesReplace={handleStrokesReplace}
      registerPageElement={registerPageElement}
    />
  );

  return (
    <div
      ref={shellRef}
      className={shellClasses}
      data-perf={perf.isLowEnd ? "lite" : "standard"}
    >
      {/* Always-visible hairline scroll progress pinned to top edge */}
      {status === "ready" && (
        <div className="pdf-scroll-progress-pin" aria-hidden="true">
          <span style={{ transform: `scaleX(${scrollProgress})` }} />
        </div>
      )}

      {/* Scroll-to-hide toolbar wrapper (slides up smoothly, zero layout shift) */}
      <div
        ref={chromeRef}
        className={`pdf-chrome-wrap${toolbarHidden && !chromePinned ? " is-hidden" : ""}`}
      >
        <div className="pdf-reader-toolbar pdf-fx-toolbar" data-tour="watch-toolbar">
          {/* Left: Sidebar toggle (desktop + fullscreen only), Page switcher, Zoom controls */}
          <div className="pdf-toolbar-left">
            <div className="pdf-toolbar-group pdf-toolbar-nav" aria-label="Page navigation">
              {sidebarAllowed && (
                <button
                  type="button"
                  className={`pdf-tb-btn pdf-sidebar-btn${sidebarOpen ? " is-active" : ""}`}
                  onClick={() => setSidebarOpen((open) => !open)}
                  disabled={status !== "ready"}
                  aria-pressed={sidebarOpen}
                  aria-label={sidebarOpen ? "Hide page thumbnails" : "Show page thumbnails"}
                  title={sidebarOpen ? "Hide page thumbnails" : "Show page thumbnails"}
                  data-testid="pdf-sidebar-toggle"
                >
                  <PanelLeft size={15} />
                </button>
              )}
              {sidebarAllowed && <span className="pdf-toolbar-sep" aria-hidden="true" />}
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => jumpToPage(currentPage - 1)}
                disabled={status !== "ready" || currentPage <= 1 || isPageTurning}
                aria-label="Previous page"
                title="Previous page"
              >
                <ChevronLeft size={16} />
              </button>
              <form className="pdf-page-jump" onSubmit={handlePageSubmit}>
                <input
                  type="text"
                  inputMode="numeric"
                  className="pdf-page-input"
                  value={pageInput}
                  disabled={status !== "ready" || numPages === 0 || isPageTurning}
                  onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ""))}
                  onBlur={handlePageSubmit}
                  aria-label="Current page"
                />
                <span className="pdf-page-total">of {numPages || "–"}</span>
              </form>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => jumpToPage(currentPage + 1)}
                disabled={status !== "ready" || currentPage >= numPages || isPageTurning}
                aria-label="Next page"
                title="Next page"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <span className="pdf-toolbar-sep pdf-toolbar-sep-mid" aria-hidden="true" />

            {/* Zoom group immediately to the right of page switcher: [ - ] [ Auto ▾ ] [ + ] */}
            <div className="pdf-toolbar-group pdf-toolbar-zoom" ref={zoomMenuRef} aria-label="Zoom controls">
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => {
                  setScalePreset("custom");
                  zoomOut();
                }}
                disabled={status !== "ready" || zoom <= PDF_ZOOM_LEVELS[0]}
                aria-label="Zoom out"
                title="Zoom out (Ctrl + -)"
              >
                <ZoomOut size={15} />
              </button>
              <button
                type="button"
                className={`pdf-zoom-trigger pdf-fx-scale-select${zoomMenuOpen ? " is-active" : ""}`}
                onClick={() => {
                  setZoomMenuOpen((o) => !o);
                  setSecondaryMenuOpen(false);
                }}
                disabled={status !== "ready"}
                aria-expanded={zoomMenuOpen}
                aria-haspopup="menu"
                aria-label="Zoom level"
                title="Choose zoom level"
              >
                <span>
                  {scalePreset === "auto" && Math.abs(zoom - 1) < 0.02
                    ? "Auto"
                    : formatZoomPercent(zoom)}
                </span>
                <ChevronDown size={13} />
              </button>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => {
                  setScalePreset("custom");
                  zoomIn();
                }}
                disabled={status !== "ready" || zoom >= PDF_ZOOM_LEVELS[PDF_ZOOM_LEVELS.length - 1]!}
                aria-label="Zoom in"
                title="Zoom in (Ctrl + +)"
              >
                <ZoomIn size={15} />
              </button>

              {zoomMenuOpen && (
                <div className="pdf-zoom-popover pdf-fx-popover" role="menu" aria-label="Zoom presets">
                  <div className="pdf-fx-preset-list">
                    {(
                      [
                        { id: "auto", label: "Automatic Zoom" },
                        { id: "page-actual", label: "Actual Size" },
                        { id: "page-fit", label: "Page Fit" },
                        { id: "page-width", label: "Page Width" },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        className={`pdf-fx-menu-row${scalePreset === item.id ? " is-selected" : ""}`}
                        onClick={() => applyScalePreset(item.id)}
                      >
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="pdf-fx-menu-divider" role="separator" />
                  <div className="pdf-zoom-slider-row">
                    <input
                      type="range"
                      min={50}
                      max={400}
                      step={5}
                      value={Math.round(zoom * 100)}
                      onChange={(e) => {
                        setScalePreset("custom");
                        zoomTo(Number(e.target.value) / 100, false, false);
                      }}
                      aria-label="Fine zoom slider"
                      className="pdf-zoom-slider"
                      style={
                        {
                          "--slider-pct": `${Math.min(100, Math.max(0, ((Math.round(zoom * 100) - 50) / 350) * 100))}%`,
                        } as React.CSSProperties
                      }
                    />
                    <span className="pdf-zoom-slider-val">{formatZoomPercent(zoom)}</span>
                  </div>
                  <div className="pdf-zoom-preset-grid">
                    {PDF_ZOOM_LEVELS.map((level) => {
                      const selected = scalePreset === "custom" && Math.abs(zoom - level) < 0.01;
                      return (
                        <button
                          key={level}
                          type="button"
                          role="menuitem"
                          className={`pdf-zoom-preset${selected ? " is-selected" : ""}`}
                          onClick={() => {
                            setScalePreset("custom");
                            zoomTo(level, false, true);
                            setZoomMenuOpen(false);
                          }}
                        >
                          {formatZoomPercent(level)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Essential controls + collapsed secondary tools menu (>>) */}
          <div className="pdf-toolbar-group pdf-toolbar-actions">
            <button
              type="button"
              className={`pdf-tb-btn${searchOpen ? " is-active" : ""}`}
              onClick={() => {
                setSearchOpen((open) => {
                  const next = !open;
                  if (next) window.setTimeout(() => searchInputRef.current?.focus(), 20);
                  return next;
                });
              }}
              disabled={status !== "ready"}
              aria-pressed={searchOpen}
              aria-label="Search text in PDF"
              title="Find in document (Ctrl+F)"
            >
              <Search size={15} />
            </button>

            <button
              type="button"
              className={`pdf-tb-btn${drawActive ? " is-active" : ""}`}
              onClick={() => {
                setDrawActive((on) => !on);
                setConfirmClearAll(false);
              }}
              disabled={status !== "ready"}
              aria-pressed={drawActive}
              aria-label={drawActive ? "Close drawing tools" : "Draw on PDF"}
              title={drawActive ? "Close drawing tools" : "Draw & highlight"}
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
              {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
            </button>

            {/* Collapsed Firefox PDF.js Secondary Tools Menu (>>) */}
            <div className="pdf-menu-anchor" ref={secondaryMenuRef}>
              <button
                type="button"
                className={`pdf-tb-btn${secondaryMenuOpen ? " is-active" : ""}`}
                onClick={() => {
                  setSecondaryMenuOpen((o) => !o);
                  setZoomMenuOpen(false);
                }}
                disabled={status !== "ready"}
                aria-expanded={secondaryMenuOpen}
                aria-haspopup="menu"
                aria-label="More tools"
                title="Tools"
                data-testid="pdf-secondary-tools-btn"
              >
                <ChevronsRight size={16} />
              </button>

              {secondaryMenuOpen && (
                <div
                  className="pdf-layout-popover pdf-fx-secondary-popover"
                  role="menu"
                  aria-label="More PDF tools"
                  data-testid="pdf-secondary-tools-menu"
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    disabled={currentPage <= 1}
                    onClick={() => {
                      jumpToPage(1);
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    <ChevronsLeft size={14} />
                    <span>Go to First Page</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    disabled={currentPage >= numPages}
                    onClick={() => {
                      jumpToPage(numPages);
                      setSecondaryMenuOpen(false);
                    }}
                  >
                    <ChevronsRight size={14} />
                    <span>Go to Last Page</span>
                  </button>

                  <div className="pdf-fx-menu-divider" role="separator" />

                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => handleRotate(90)}
                  >
                    <RotateCw size={14} />
                    <span>Rotate Clockwise</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pdf-fx-menu-row"
                    onClick={() => handleRotate(-90)}
                  >
                    <RotateCcw size={14} />
                    <span>Rotate Counterclockwise</span>
                  </button>

                  <div className="pdf-fx-menu-divider" role="separator" />

                  <div className="pdf-popover-section">
                    <span className="pdf-popover-label">Cursor tool</span>
                    <div className="pdf-segmented pdf-segmented-2">
                      <button
                        type="button"
                        className={cursorMode === "select" ? "is-selected" : undefined}
                        onClick={() => {
                          setCursorMode("select");
                          setSecondaryMenuOpen(false);
                        }}
                      >
                        <MousePointer2 size={12} /> Select
                      </button>
                      <button
                        type="button"
                        className={cursorMode === "hand" ? "is-selected" : undefined}
                        onClick={() => {
                          setCursorMode("hand");
                          setDrawActive(false);
                          setSecondaryMenuOpen(false);
                        }}
                      >
                        <Hand size={12} /> Hand
                      </button>
                    </div>
                  </div>

                  <div className="pdf-popover-section">
                    <span className="pdf-popover-label">Scrolling</span>
                    <div className="pdf-segmented">
                      {(
                        [
                          { id: "vertical", label: "Vertical" },
                          { id: "horizontal", label: "Horizontal" },
                          { id: "wrapped", label: "Wrapped" },
                        ] as { id: PdfScrollMode; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={layoutPrefs.scrollMode === opt.id ? "is-selected" : undefined}
                          onClick={() => updateLayoutPrefs({ scrollMode: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pdf-popover-section">
                    <span className="pdf-popover-label">Page spreads</span>
                    <div className="pdf-segmented">
                      {(
                        [
                          { id: "single", label: "Single" },
                          { id: "odd", label: "Odd" },
                          { id: "even", label: "Even" },
                        ] as { id: PdfSpreadMode; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={layoutPrefs.scrollMode !== "vertical"}
                          className={layoutPrefs.spreadMode === opt.id ? "is-selected" : undefined}
                          onClick={() => updateLayoutPrefs({ spreadMode: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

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
                    <span>Document Properties…</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* In-PDF text search bar */}
        {searchOpen && status === "ready" && (
          <div className="pdf-search-bar" role="search" aria-label="Search PDF text">
            <Search size={14} className="pdf-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              className="pdf-search-input"
              placeholder="Search text in this PDF…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  stepSearchMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === "Escape") {
                  setSearchOpen(false);
                }
              }}
              aria-label="Search query"
            />
            <span className="pdf-search-status" aria-live="polite">
              {searchBusy
                ? "Searching…"
                : searchQuery.trim()
                  ? searchMatches.length > 0
                    ? `${activeMatchIdx + 1} / ${searchMatches.length}`
                    : "0 hits"
                  : ""}
            </span>
            <button
              type="button"
              className={`pdf-tb-btn pdf-search-toggle${searchCaseSensitive ? " is-active" : ""}`}
              onClick={() => setSearchCaseSensitive((c) => !c)}
              aria-pressed={searchCaseSensitive}
              title="Match case"
            >
              Aa
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => stepSearchMatch(-1)}
              disabled={searchMatches.length === 0}
              aria-label="Previous match"
              title="Previous match (Shift+Enter)"
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => stepSearchMatch(1)}
              disabled={searchMatches.length === 0}
              aria-label="Next match"
              title="Next match (Enter)"
            >
              <ChevronDown size={14} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => {
                setSearchQuery("");
                setSearchMatches([]);
                setSearchOpen(false);
              }}
              aria-label="Close search"
              title="Close search"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Collapsible drawing toolbar */}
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
                title="Add text note on page"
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

            <div className="pdf-ink-group" role="group" aria-label="Ink color">
              {INK_COLORS.map((swatch) => {
                const selected = inkColor.toLowerCase() === swatch.value.toLowerCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    className={`pdf-ink-swatch${selected ? " is-selected" : ""}`}
                    style={{ backgroundColor: swatch.value }}
                    onClick={() => {
                      setInkColor(swatch.value);
                      if (inkTool === "eraser") setInkTool("pen");
                    }}
                    aria-label={swatch.label}
                    aria-pressed={selected}
                    title={swatch.label}
                  />
                );
              })}
            </div>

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
              <button
                type="button"
                className={`pdf-ink-btn${inkStyle === "relative" ? " is-active" : ""}`}
                onClick={() =>
                  setInkStyle((prev) => (prev === "relative" ? "uniform" : "relative"))
                }
                aria-pressed={inkStyle === "relative"}
                title="Stroke-relative ink (Excalidraw-style tapered pen)"
                data-testid="pdf-ink-relative-toggle"
              >
                <Feather size={14} />
                <span>Taper</span>
              </button>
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
                title="Redo (Ctrl+Shift+Z)"
              >
                <Redo2 size={14} />
              </button>
              <button
                type="button"
                className={`pdf-tb-btn${!annotationsVisible ? " is-active" : ""}`}
                onClick={() => setAnnotationsVisible((v) => !v)}
                disabled={totalStrokeCount === 0}
                aria-pressed={!annotationsVisible}
                aria-label={annotationsVisible ? "Hide annotations" : "Show annotations"}
                title={annotationsVisible ? "Hide annotations" : "Show annotations"}
              >
                {annotationsVisible ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={handleClearCurrentPage}
                disabled={currentPageStrokeCount === 0}
                aria-label="Clear annotations on this page"
                title="Clear this page"
              >
                <Trash2 size={14} />
              </button>
              {confirmClearAll ? (
                <span className="pdf-clear-confirm">
                  <button
                    type="button"
                    className="pdf-clear-all-confirm"
                    onClick={handleDeleteAllAnnotations}
                  >
                    Delete all?
                  </button>
                  <button
                    type="button"
                    className="pdf-clear-all-cancel"
                    onClick={() => setConfirmClearAll(false)}
                    aria-label="Cancel delete all"
                  >
                    <X size={12} />
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="pdf-clear-all-btn"
                  onClick={() => setConfirmClearAll(true)}
                  disabled={totalStrokeCount === 0}
                  title="Delete all annotations across the entire PDF"
                >
                  Clear all
                </button>
              )}
              {totalStrokeCount > 0 && (
                <span className="pdf-ink-count" title="Auto-saved every 15s">
                  {totalStrokeCount} saved
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Restore session toast with Revert to original (swipeable to dismiss) */}
      {restoreToast && status === "ready" && (
        <div
          ref={restoreToastElRef}
          className="pdf-restore-toast"
          role="status"
          aria-live="polite"
          onPointerDown={(e) => {
            const target = e.target instanceof Element ? e.target : null;
            if (target?.closest("button")) return;
            restoreToastDragRef.current = {
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              dx: 0,
              dy: 0,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
            if (restoreToastElRef.current) {
              restoreToastElRef.current.style.transition = "none";
            }
          }}
          onPointerMove={(e) => {
            const drag = restoreToastDragRef.current;
            const el = restoreToastElRef.current;
            if (!drag || drag.pointerId !== e.pointerId || !el) return;
            drag.dx = e.clientX - drag.startX;
            drag.dy = Math.max(-10, e.clientY - drag.startY);
            const dist = Math.hypot(drag.dx, Math.max(0, drag.dy));
            const opacity = Math.max(0.18, 1 - dist / 140);
            el.style.transform = `translate3d(calc(-50% + ${drag.dx}px), ${drag.dy}px, 0)`;
            el.style.opacity = String(opacity);
          }}
          onPointerUp={(e) => {
            const drag = restoreToastDragRef.current;
            const el = restoreToastElRef.current;
            if (!drag || drag.pointerId !== e.pointerId || !el) return;
            restoreToastDragRef.current = null;
            if (Math.abs(drag.dx) >= 56 || drag.dy >= 34) {
              if (restoreToastTimerRef.current !== null) {
                window.clearTimeout(restoreToastTimerRef.current);
                restoreToastTimerRef.current = null;
              }
              const exitX = Math.abs(drag.dx) >= 56 ? (drag.dx > 0 ? 180 : -180) : 0;
              const exitY = Math.abs(drag.dx) >= 56 ? drag.dy : 72;
              el.style.transition = "transform 160ms ease-out, opacity 140ms ease-out";
              el.style.transform = `translate3d(calc(-50% + ${exitX}px), ${exitY}px, 0)`;
              el.style.opacity = "0";
              if (restoreToastDismissTimerRef.current !== null) {
                window.clearTimeout(restoreToastDismissTimerRef.current);
              }
              restoreToastDismissTimerRef.current = window.setTimeout(() => {
                restoreToastDismissTimerRef.current = null;
                setRestoreToast(null);
              }, 160);
            } else {
              el.style.transition = "transform 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease";
              el.style.transform = "translate3d(-50%, 0, 0)";
              el.style.opacity = "1";
            }
          }}
          onPointerCancel={(e) => {
            const drag = restoreToastDragRef.current;
            const el = restoreToastElRef.current;
            if (!drag || drag.pointerId !== e.pointerId) return;
            restoreToastDragRef.current = null;
            if (el) {
              el.style.transition = "transform 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease";
              el.style.transform = "translate3d(-50%, 0, 0)";
              el.style.opacity = "1";
            }
          }}
        >
          <span>
            {restoreToast.message}
            {restoreToast.storageKind === "persistent" ? " (persistent)" : ""}
          </span>
          <button
            type="button"
            className="pdf-restore-revert"
            onClick={() => void handleRevertToOriginal()}
          >
            <RotateCcw size={12} /> Revert to original
          </button>
        </div>
      )}

      {/* Body row: optional fullscreen desktop thumbnail sidebar + scrollable viewport */}
      <div className={`pdf-body-layout${sidebarAllowed && sidebarOpen && status === "ready" ? " has-sidebar" : ""}`}>
        {sidebarAllowed && sidebarOpen && status === "ready" && pdf && (
          <PdfThumbnailSidebar
            pdf={pdf}
            numPages={numPages}
            currentPage={currentPage}
            rotation={rotation}
            inverted={inverted}
            onSelectPage={(pageNum) => jumpToPage(pageNum, false)}
          />
        )}

      {/* Viewport */}
      <div
        ref={scrollRef}
        className={`pdf-reader-viewport${isZooming ? " is-zooming" : ""}${drawActive ? " is-drawing" : ""}${cursorMode === "hand" && !drawActive ? " is-hand-tool" : ""}${layoutPrefs.scrollMode === "horizontal" ? " is-horizontal" : ""}${status === "fallback" ? " is-fallback" : ""}`}
        onPointerDown={(e) => {
          activePointersRef.current.add(e.pointerId);
          // Hand pan tool: drag to pan smoothly in any direction.
          if (cursorMode === "hand" && !drawActive && e.button === 0 && activePointersRef.current.size === 1) {
            const container = scrollRef.current;
            if (container) {
              handDragRef.current = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startScrollLeft: container.scrollLeft,
                startScrollTop: container.scrollTop,
              };
              container.setPointerCapture(e.pointerId);
              container.classList.add("is-hand-dragging");
            }
            return;
          }
          // Multi-touch or non-primary button cancels tap tracking.
          if (activePointersRef.current.size > 1 || e.button !== 0 || drawActive) {
            tapStateRef.current = null;
            cancelPendingTapReveal();
            return;
          }
          const target = e.target instanceof Element ? e.target : null;
          if (target?.closest("button, a, input, select, textarea, [role='button'], [role='menuitem']")) {
            tapStateRef.current = null;
            return;
          }
          const container = scrollRef.current;
          tapStateRef.current = {
            pointerId: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            time: performance.now(),
            scrollTop: container?.scrollTop ?? 0,
            scrollLeft: container?.scrollLeft ?? 0,
            cancelled: false,
          };
        }}
        onPointerMove={(e) => {
          const drag = handDragRef.current;
          if (drag && drag.pointerId === e.pointerId) {
            const container = scrollRef.current;
            if (container) {
              container.scrollLeft = drag.startScrollLeft - (e.clientX - drag.startX);
              container.scrollTop = drag.startScrollTop - (e.clientY - drag.startY);
            }
            return;
          }
          const state = tapStateRef.current;
          if (!state || state.pointerId !== e.pointerId || state.cancelled) return;
          if (Math.hypot(e.clientX - state.x, e.clientY - state.y) > 8) {
            state.cancelled = true;
            cancelPendingTapReveal();
          }
        }}
        onPointerCancel={(e) => {
          activePointersRef.current.delete(e.pointerId);
          if (handDragRef.current?.pointerId === e.pointerId) {
            handDragRef.current = null;
            scrollRef.current?.classList.remove("is-hand-dragging");
          }
          if (tapStateRef.current?.pointerId === e.pointerId) {
            tapStateRef.current = null;
          }
        }}
        onPointerUp={(e) => {
          activePointersRef.current.delete(e.pointerId);
          if (handDragRef.current?.pointerId === e.pointerId) {
            handDragRef.current = null;
            scrollRef.current?.classList.remove("is-hand-dragging");
            return;
          }
          const state = tapStateRef.current;
          tapStateRef.current = null;
          if (!state || state.pointerId !== e.pointerId || state.cancelled || drawActive) return;
          if (!toolbarHidden) return;
          const container = scrollRef.current;
          const elapsed = performance.now() - state.time;
          const moved = Math.hypot(e.clientX - state.x, e.clientY - state.y);
          const scrolled =
            Math.abs((container?.scrollTop ?? 0) - state.scrollTop) +
            Math.abs((container?.scrollLeft ?? 0) - state.scrollLeft);
          // Only reveal on a genuine short, stationary tap (never a scroll or drag).
          if (elapsed > 280 || moved > 8 || scrolled > 4) return;
          cancelPendingTapReveal();
          // Brief delay lets a second tap (double-tap zoom) cancel revealing the toolbar.
          tapRevealTimerRef.current = window.setTimeout(() => {
            tapRevealTimerRef.current = null;
            scrollAccumRef.current = 0;
            setToolbarHidden(false);
          }, 240);
        }}
      >
        {status === "loading" && (
          <div className="frame-loading pdf-frame-loading" role="status" aria-live="polite">
            <span className="sr-only">{loadingStage}</span>
            <div className="frame-loading-sheet">
              <span className="frame-loading-message" aria-hidden="true">
                <span key={loadingPhase} className="frame-loading-message-text">
                  {loadingStage}
                </span>
              </span>
              {loadingTip && (
                <div className="pdf-loading-tip">
                  <p className="pdf-loading-tip-text">{loadingTip.text}</p>
                  {loadingTip.category === "doxxmarks" && (
                    <a
                      href={doxxmarksUrl("lp")}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => recordDoxxmarksClick("lp")}
                      className="pdf-loading-tip-link"
                    >
                      Open Doxxmarks →
                    </a>
                  )}
                </div>
              )}
              <div className="pdf-loading-silhouette-stage" aria-hidden="true">
                <div className="pdf-loading-logo-skeleton">
                  <svg viewBox="0 0 512 512" className="pdf-silhouette-svg" focusable="false">
                    <defs>
                      <g id="pdf-lambda-shape">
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
                      <linearGradient id="pdf-shimmer-grad-lambda" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="black" />
                        <stop offset="32%" stopColor="black" />
                        <stop offset="50%" stopColor="white" />
                        <stop offset="68%" stopColor="black" />
                        <stop offset="100%" stopColor="black" />
                      </linearGradient>
                      <mask id="pdf-shimmer-mask-lambda">
                        <rect
                          x="-512"
                          y="-64"
                          width="1536"
                          height="640"
                          fill="url(#pdf-shimmer-grad-lambda)"
                          className="pdf-shimmer-mask-rect"
                        />
                      </mask>
                    </defs>
                    <use href="#pdf-lambda-shape" className="pdf-silhouette-base" />
                    <g mask="url(#pdf-shimmer-mask-lambda)">
                      <use href="#pdf-lambda-shape" className="pdf-silhouette-wave" />
                    </g>
                  </svg>
                </div>
              </div>
            </div>
          </div>
        )}

        {status === "ready" && pdf && (
          <div ref={stackRef} className={stackClasses}>
            {layoutPrefs.scrollMode === "vertical"
              ? pageRows.map((row) => (
                  <div
                    key={`row-${row.join("-")}`}
                    className={`pdf-page-row${row.length === 2 ? " is-spread" : ""}`}
                  >
                    {row.map((pageNum) => renderPageNode(pageNum))}
                  </div>
                ))
              : pageRows.flat().map((pageNum) => renderPageNode(pageNum))}
          </div>
        )}

        {status === "fallback" && (
          <div className="pdf-fallback-wrap bg-background">
            <div
              role="status"
              aria-live="polite"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-amber-500/30 bg-amber-500/12 px-4 py-2.5 text-xs text-foreground"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Info size={15} className="shrink-0 text-amber-500" />
                <p className="leading-snug font-medium">
                  {loadError ??
                    "The server is currently under heavy load, so we're showing the Google Drive preview instead."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRetryCount((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <RotateCcw size={13} />
                  Retry full reader
                </button>
                <a
                  href={`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  <ExternalLink size={13} />
                  Open in Drive
                </a>
                <a
                  href={downloadSrc}
                  download
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  <Download size={13} />
                  {labels.download}
                </a>
              </div>
            </div>
            <iframe
              src={`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`}
              title={title}
              allow="autoplay"
              className={inverted ? "resource-pdf-inverted" : undefined}
            />
          </div>
        )}

        {status === "error" && (
          <div className="pdf-reader-loading" role="alert">
            <div className="pdf-loading-sheet flex flex-col items-center gap-3 text-center">
              <FileText size={28} className="text-muted-foreground" />
              <p className="max-w-sm text-sm font-medium text-foreground">
                {loadError ?? "Unable to load this PDF right now."}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setRetryCount((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <RotateCcw size={14} />
                  Retry
                </button>
                <a
                  href={downloadSrc}
                  download
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                >
                  <Download size={14} />
                  Download PDF
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
      </div>

      {/* Document Properties modal (from Firefox PDF.js secondary menu) */}
      {docPropsOpen && (
        <div
          className="pdf-doc-props-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Document Properties"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDocPropsOpen(false);
          }}
        >
          <div className="pdf-doc-props-card">
            <div className="pdf-doc-props-head">
              <h3>Document Properties</h3>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setDocPropsOpen(false)}
                aria-label="Close document properties"
              >
                <X size={15} />
              </button>
            </div>
            <dl className="pdf-doc-props-grid">
              <dt>File name</dt>
              <dd>{title}</dd>
              <dt>Pages</dt>
              <dd>{numPages || "–"}</dd>
              {fileSizeBytes ? (
                <>
                  <dt>File size</dt>
                  <dd>{formatFileSize(fileSizeBytes)}</dd>
                </>
              ) : null}
              <dt>Created</dt>
              <dd>{formatDate(createdTime ?? null) ?? "—"}</dd>
              <dt>Modified</dt>
              <dd>{formatDate(modifiedTime ?? null) ?? "—"}</dd>
              <dt>Offline copy</dt>
              <dd>{isLoadedOffline || isPdfSavedOffline(fileId) ? "Saved offline" : "Not saved"}</dd>
              <dt>Fast web view</dt>
              <dd>{isLinearized ? "Yes (linearized)" : isLoadedOffline ? "Full local copy" : "Standard"}</dd>
              <dt>Rotation</dt>
              <dd>{rotation}°</dd>
              <dt>Checksum</dt>
              <dd>
                {md5Checksum ? (
                  <div className="pdf-doc-props-copy-row">
                    <code className="pdf-doc-props-mono" title={md5Checksum}>
                      {md5Checksum}
                    </code>
                    <button
                      type="button"
                      className={`pdf-doc-props-copy-btn${md5Copied ? " is-copied" : ""}`}
                      onClick={() => {
                        void navigator.clipboard?.writeText(md5Checksum).then(() => {
                          setMd5Copied(true);
                          window.setTimeout(() => setMd5Copied(false), 1800);
                        });
                      }}
                      aria-label={md5Copied ? "Checksum copied" : "Copy MD5 checksum"}
                      title={md5Copied ? "Copied" : "Copy checksum"}
                      data-testid="pdf-doc-props-copy-md5"
                    >
                      {md5Copied ? <Check size={13} /> : <Copy size={13} />}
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

import { type FormEvent, type RefObject } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronUp,
  Contrast,
  Eraser,
  Eye,
  EyeOff,
  Feather,
  Hand,
  Highlighter,
  Maximize,
  Minimize,
  MousePointer2,
  PanelLeft,
  PenTool,
  PictureInPicture2,
  Redo2,
  RotateCcw,
  RotateCw,
  Search,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  Info,
} from "lucide-react";
import { InkColorPicker } from "@/components/lambda-prep/ink-tool-controls";
import {
  INK_WIDTH_PRESETS,
  PDF_ZOOM_LEVELS,
  formatZoomPercent,
  type InkStrokeStyle,
  type InkTool,
} from "@/lib/pdf-viewer";
import type { PdfScalePreset } from "@/lib/pdf-zoom-anchor";
import type { PdfLayoutPrefs, PdfScrollMode, PdfSpreadMode } from "@/lib/pdf-session";
import type { PdfSearchHighlightBox } from "@/lib/pdf-search";

export function PdfReaderToolbar({
  sidebarAllowed,
  sidebarOpen,
  onToggleSidebar,
  isReady,
  currentPage,
  numPages,
  pageInput,
  onPageInputChange,
  onPageSubmit,
  isPageTurning,
  onJumpToPage,
  zoomMenuRef,
  zoom,
  scalePreset,
  zoomMenuOpen,
  onToggleZoomMenu,
  onZoomOut,
  onZoomIn,
  onApplyScalePreset,
  onZoomToLevel,
  onSliderZoom,
  searchOpen,
  onToggleSearch,
  drawActive,
  onToggleDraw,
  snipActive = false,
  onToggleSnip,
  scratchpadOpen,
  onToggleScratchpad,
  pipOpen,
  onTogglePip,
  inverted,
  onToggleInverted,
  isFullscreen,
  onToggleFullscreen,
  labels,
  secondaryMenuRef,
  secondaryMenuOpen,
  onToggleSecondaryMenu,
  onCloseSecondaryMenu,
  onRotate,
  cursorMode,
  onSelectCursorMode,
  layoutPrefs,
  onUpdateLayoutPrefs,
  onOpenDocProps,
}: {
  sidebarAllowed: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  isReady: boolean;
  currentPage: number;
  numPages: number;
  pageInput: string;
  onPageInputChange: (v: string) => void;
  onPageSubmit: (e: FormEvent) => void;
  isPageTurning: boolean;
  onJumpToPage: (page: number) => void;
  zoomMenuRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  scalePreset: PdfScalePreset;
  zoomMenuOpen: boolean;
  onToggleZoomMenu: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onApplyScalePreset: (preset: Exclude<PdfScalePreset, "custom">) => void;
  onZoomToLevel: (level: number) => void;
  onSliderZoom: (level: number) => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  drawActive: boolean;
  onToggleDraw: () => void;
  snipActive?: boolean | undefined;
  onToggleSnip?: (() => void) | undefined;
  scratchpadOpen: boolean;
  onToggleScratchpad: () => void;
  pipOpen: boolean;
  onTogglePip: () => void;
  inverted: boolean;
  onToggleInverted: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  labels: {
    darkModeOn: string;
    darkModeOff: string;
    fullscreen: string;
    exitFullscreen: string;
  };
  secondaryMenuRef: RefObject<HTMLDivElement | null>;
  secondaryMenuOpen: boolean;
  onToggleSecondaryMenu: () => void;
  onCloseSecondaryMenu: () => void;
  onRotate: (delta: 90 | -90) => void;
  cursorMode: "select" | "hand";
  onSelectCursorMode: (mode: "select" | "hand") => void;
  layoutPrefs: PdfLayoutPrefs;
  onUpdateLayoutPrefs: (patch: Partial<PdfLayoutPrefs>) => void;
  onOpenDocProps: () => void;
}) {
  return (
    <div className="pdf-reader-toolbar pdf-fx-toolbar" data-tour="watch-toolbar">
      <div className="pdf-toolbar-left">
        <div className="pdf-toolbar-group pdf-toolbar-nav" aria-label="Page navigation">
          {sidebarAllowed && (
            <button
              type="button"
              className={`pdf-tb-btn pdf-sidebar-btn${sidebarOpen ? " is-active" : ""}`}
              onClick={onToggleSidebar}
              disabled={!isReady}
              aria-pressed={sidebarOpen}
              aria-label={sidebarOpen ? "Hide page thumbnails" : "Show page thumbnails"}
              title={sidebarOpen ? "Hide page thumbnails" : "Show page thumbnails"}
              data-testid="pdf-sidebar-toggle"
              data-tour="watch-btn-sidebar"
            >
              <PanelLeft size={15} />
            </button>
          )}
          {sidebarAllowed && <span className="pdf-toolbar-sep" aria-hidden="true" />}
          <span className="inline-flex items-center" data-tour="watch-btn-pages">
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => onJumpToPage(currentPage - 1)}
              disabled={!isReady || currentPage <= 1 || isPageTurning}
              aria-label="Previous page"
              title="Previous page"
            >
              <ChevronLeft size={16} />
            </button>
            <form className="pdf-page-jump" onSubmit={onPageSubmit}>
              <input
                type="text"
                inputMode="numeric"
                className="pdf-page-input"
                value={pageInput}
                disabled={!isReady || numPages === 0 || isPageTurning}
                onChange={(e) => onPageInputChange(e.target.value.replace(/[^\d]/g, ""))}
                onBlur={onPageSubmit}
                aria-label="Current page"
              />
              <span className="pdf-page-total">of {numPages || "–"}</span>
            </form>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => onJumpToPage(currentPage + 1)}
              disabled={!isReady || currentPage >= numPages || isPageTurning}
              aria-label="Next page"
              title="Next page"
            >
              <ChevronRight size={16} />
            </button>
          </span>
        </div>

        <span className="pdf-toolbar-sep pdf-toolbar-sep-mid" aria-hidden="true" />

        <div className="pdf-toolbar-group pdf-toolbar-zoom" ref={zoomMenuRef} aria-label="Zoom controls" data-tour="watch-btn-zoom">
          <button
            type="button"
            className="pdf-tb-btn"
            onClick={onZoomOut}
            disabled={!isReady || zoom <= PDF_ZOOM_LEVELS[0]}
            aria-label="Zoom out"
            title="Zoom out (Ctrl + -)"
          >
            <ZoomOut size={15} />
          </button>
          <button
            type="button"
            className={`pdf-zoom-trigger pdf-fx-scale-select${zoomMenuOpen ? " is-active" : ""}`}
            onClick={onToggleZoomMenu}
            disabled={!isReady}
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
            onClick={onZoomIn}
            disabled={!isReady || zoom >= PDF_ZOOM_LEVELS[PDF_ZOOM_LEVELS.length - 1]!}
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
                    onClick={() => onApplyScalePreset(item.id)}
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
                  onChange={(e) => onSliderZoom(Number(e.target.value) / 100)}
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
                      onClick={() => onZoomToLevel(level)}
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

      <div className="pdf-toolbar-group pdf-toolbar-actions">
        <button
          type="button"
          className={`pdf-tb-btn${searchOpen ? " is-active" : ""}`}
          onClick={onToggleSearch}
          disabled={!isReady}
          aria-pressed={searchOpen}
          aria-label="Search text in PDF"
          title="Find in document (Ctrl+F)"
          data-tour="watch-btn-search"
        >
          <Search size={15} />
        </button>

        <button
          type="button"
          className={`pdf-tb-btn${drawActive ? " is-active" : ""}`}
          onClick={onToggleDraw}
          disabled={!isReady}
          aria-pressed={drawActive}
          aria-label={drawActive ? "Close drawing tools" : "Draw on PDF"}
          title={drawActive ? "Close drawing tools" : "Draw & highlight"}
          data-tour="watch-btn-draw"
        >
          <PenTool size={15} />
        </button>

        {onToggleSnip && (
          <button
            type="button"
            className={`pdf-tb-btn${snipActive ? " is-active" : ""}`}
            onClick={onToggleSnip}
            disabled={!isReady}
            aria-pressed={snipActive}
            aria-label={snipActive ? "Cancel Fliky snip" : "Select region for Fliky"}
            title={snipActive ? "Cancel region capture (Esc)" : "Ask Fliky about a region"}
            data-testid="pdf-fliky-snip-btn"
            data-tour="watch-btn-fliky-ai"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 180 190"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z"
                fill="currentColor"
              />
            </svg>
          </button>
        )}

        <button
          type="button"
          className={`pdf-tb-btn${scratchpadOpen ? " is-active" : ""}`}
          onClick={onToggleScratchpad}
          aria-pressed={scratchpadOpen}
          aria-label={scratchpadOpen ? "Hide scratchpad" : "Open scratchpad"}
          title={scratchpadOpen ? "Hide scratchpad (keeps drawing)" : "Floating scratchpad"}
          data-tour="watch-btn-scratchpad"
        >
          <StickyNote size={15} />
        </button>

        <button
          type="button"
          className={`pdf-tb-btn${pipOpen ? " is-active" : ""}`}
          onClick={onTogglePip}
          aria-pressed={pipOpen}
          aria-label={pipOpen ? "Close Picture-in-Picture" : "Open in Picture-in-Picture"}
          title="Picture-in-Picture (in-site floating PDF)"
          data-tour="watch-btn-pip"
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
          data-tour="watch-btn-contrast"
        >
          <Contrast size={15} />
        </button>

        <button
          type="button"
          className="pdf-tb-btn"
          onClick={onToggleFullscreen}
          aria-label={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
          title={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
          data-tour="watch-btn-fullscreen"
        >
          {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
        </button>

        <div className="pdf-menu-anchor" ref={secondaryMenuRef} data-tour="watch-btn-more">
          <button
            type="button"
            className={`pdf-tb-btn${secondaryMenuOpen ? " is-active" : ""}`}
            onClick={onToggleSecondaryMenu}
            disabled={!isReady}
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
                  onJumpToPage(1);
                  onCloseSecondaryMenu();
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
                  onJumpToPage(numPages);
                  onCloseSecondaryMenu();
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
                onClick={() => onRotate(90)}
              >
                <RotateCw size={14} />
                <span>Rotate Clockwise</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="pdf-fx-menu-row"
                onClick={() => onRotate(-90)}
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
                      onSelectCursorMode("select");
                      onCloseSecondaryMenu();
                    }}
                  >
                    <MousePointer2 size={12} /> Select
                  </button>
                  <button
                    type="button"
                    className={cursorMode === "hand" ? "is-selected" : undefined}
                    onClick={() => {
                      onSelectCursorMode("hand");
                      onCloseSecondaryMenu();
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
                      onClick={() => onUpdateLayoutPrefs({ scrollMode: opt.id })}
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
                      onClick={() => onUpdateLayoutPrefs({ spreadMode: opt.id })}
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
                  onCloseSecondaryMenu();
                  onOpenDocProps();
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
  );
}

export function PdfSearchBar({
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  searchBusy,
  searchMatches,
  activeMatchIdx,
  searchCaseSensitive,
  onToggleCaseSensitive,
  onStepMatch,
  onClose,
}: {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  searchBusy: boolean;
  searchMatches: PdfSearchHighlightBox[];
  activeMatchIdx: number;
  searchCaseSensitive: boolean;
  onToggleCaseSensitive: () => void;
  onStepMatch: (dir: 1 | -1) => void;
  onClose: () => void;
}) {
  return (
    <div className="pdf-search-bar" role="search" aria-label="Search PDF text">
      <Search size={14} className="pdf-search-icon" />
      <input
        ref={searchInputRef}
        type="text"
        className="pdf-search-input"
        placeholder="Search text in this PDF…"
        value={searchQuery}
        onChange={(e) => onSearchQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onStepMatch(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            onClose();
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
        onClick={onToggleCaseSensitive}
        aria-pressed={searchCaseSensitive}
        title="Match case"
      >
        Aa
      </button>
      <button
        type="button"
        className="pdf-tb-btn"
        onClick={() => onStepMatch(-1)}
        disabled={searchMatches.length === 0}
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        className="pdf-tb-btn"
        onClick={() => onStepMatch(1)}
        disabled={searchMatches.length === 0}
        aria-label="Next match"
        title="Next match (Enter)"
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        className="pdf-tb-btn"
        onClick={onClose}
        aria-label="Close search"
        title="Close search"
      >
        <X size={14} />
      </button>
    </div>
  );
}

export function PdfInkToolbar({
  inkTool,
  onSelectInkTool,
  inkColor,
  onChangeInkColor,
  widthPresetId,
  onSelectWidthPreset,
  inkStyle,
  onToggleInkStyle,
  undoCount,
  redoCount,
  onUndo,
  onRedo,
  annotationsVisible,
  onToggleAnnotationsVisible,
  totalStrokeCount,
  currentPageStrokeCount,
  onClearCurrentPage,
  confirmClearAll,
  onSetConfirmClearAll,
  onDeleteAllAnnotations,
}: {
  inkTool: InkTool;
  onSelectInkTool: (t: InkTool) => void;
  inkColor: string;
  onChangeInkColor: (hex: string) => void;
  widthPresetId: "fine" | "medium" | "thick";
  onSelectWidthPreset: (id: "fine" | "medium" | "thick") => void;
  inkStyle: InkStrokeStyle;
  onToggleInkStyle: () => void;
  undoCount: number;
  redoCount: number;
  onUndo: () => void;
  onRedo: () => void;
  annotationsVisible: boolean;
  onToggleAnnotationsVisible: () => void;
  totalStrokeCount: number;
  currentPageStrokeCount: number;
  onClearCurrentPage: () => void;
  confirmClearAll: boolean;
  onSetConfirmClearAll: (v: boolean) => void;
  onDeleteAllAnnotations: () => void;
}) {
  return (
    <div className="pdf-ink-toolbar" role="toolbar" aria-label="Drawing tools" data-tour="watch-ink-toolbar">
      <div className="pdf-ink-group">
        <button
          type="button"
          className={`pdf-ink-btn${inkTool === "pen" ? " is-active" : ""}`}
          onClick={() => onSelectInkTool("pen")}
          aria-pressed={inkTool === "pen"}
          title="Pen"
        >
          <PenTool size={14} />
          <span>Pen</span>
        </button>
        <button
          type="button"
          className={`pdf-ink-btn${inkTool === "highlighter" ? " is-active" : ""}`}
          onClick={() => onSelectInkTool("highlighter")}
          aria-pressed={inkTool === "highlighter"}
          title="Highlighter"
        >
          <Highlighter size={14} />
          <span>Highlight</span>
        </button>
        <button
          type="button"
          className={`pdf-ink-btn${inkTool === "text" ? " is-active" : ""}`}
          onClick={() => onSelectInkTool("text")}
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
          onClick={() => onSelectInkTool("eraser")}
          aria-pressed={inkTool === "eraser"}
          title="Eraser"
        >
          <Eraser size={14} />
          <span>Erase</span>
        </button>
      </div>

      <span className="pdf-ink-divider" aria-hidden="true" />

      <InkColorPicker color={inkColor} onChange={onChangeInkColor} />

      <span className="pdf-ink-divider" aria-hidden="true" />

      <div className="pdf-ink-group" role="group" aria-label="Stroke thickness">
        {INK_WIDTH_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`pdf-ink-size${widthPresetId === preset.id ? " is-active" : ""}`}
            onClick={() => onSelectWidthPreset(preset.id)}
            aria-pressed={widthPresetId === preset.id}
            title={`${preset.label} size (communal for pen, highlighter & eraser)`}
          >
            <span
              className="pdf-ink-dot"
              style={{
                width: preset.id === "fine" ? 6 : preset.id === "medium" ? 10 : 15,
                height: preset.id === "fine" ? 6 : preset.id === "medium" ? 10 : 15,
              }}
            />
          </button>
        ))}
        {inkTool !== "text" && (
          <button
            type="button"
            className={`pdf-ink-btn${inkStyle === "relative" ? " is-active" : ""}`}
            onClick={onToggleInkStyle}
            aria-pressed={inkStyle === "relative"}
            title="Stroke-relative ink (Excalidraw-style tapered pen)"
            data-testid="pdf-ink-relative-toggle"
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
          onClick={onUndo}
          disabled={undoCount === 0}
          aria-label="Undo stroke"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="pdf-tb-btn"
          onClick={onRedo}
          disabled={redoCount === 0}
          aria-label="Redo stroke"
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 size={14} />
        </button>
        <button
          type="button"
          className={`pdf-tb-btn${!annotationsVisible ? " is-active" : ""}`}
          onClick={onToggleAnnotationsVisible}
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
          onClick={onClearCurrentPage}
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
              onClick={onDeleteAllAnnotations}
            >
              Delete all?
            </button>
            <button
              type="button"
              className="pdf-clear-all-cancel"
              onClick={() => onSetConfirmClearAll(false)}
              aria-label="Cancel delete all"
            >
              <X size={12} />
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="pdf-clear-all-btn"
            onClick={() => onSetConfirmClearAll(true)}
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
  );
}

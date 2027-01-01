import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronsRight,
  Code2,
  Contrast,
  Copy,
  Download,
  FileText,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Search,
  WrapText,
  X,
} from "lucide-react";
import {
  DocumentPropertiesModal,
  triggerBlobOrUrlDownload,
  useDocumentBytesLoader,
  withFullQueryParam,
  type DocumentReaderProps,
} from "@/components/lambda-prep/document-reader-shared";
import { buildResourceDownloadUrl } from "@/lib/download-url";
import { getReaderFormatLabel, renderMarkdownToSafeHtml } from "@/lib/document-reader";

export function TextReader({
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
  onQuotaFallback,
  labels,
}: DocumentReaderProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const secondaryMenuRef = useRef<HTMLDivElement>(null);

  const [reloadNonce, setReloadNonce] = useState(0);
  const { status, bytes, errorMsg, isLoadedOffline } = useDocumentBytesLoader({
    fileId,
    fileSizeBytes,
    md5Checksum,
    offlineBytes,
    reloadNonce,
    onCacheSourceChange,
    onQuotaFallback,
  });

  const isMarkdown = useMemo(() => {
    const lower = title.toLowerCase();
    const mime = mimeType?.toLowerCase() ?? "";
    return lower.endsWith(".md") || lower.endsWith(".markdown") || mime.includes("markdown");
  }, [mimeType, title]);

  const isJson = useMemo(() => {
    return title.toLowerCase().endsWith(".json") || (mimeType?.toLowerCase() ?? "") === "application/json";
  }, [mimeType, title]);

  const [rawView, setRawView] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [fontScale, setFontScale] = useState(1);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [secondaryMenuOpen, setSecondaryMenuOpen] = useState(false);
  const [docPropsOpen, setDocPropsOpen] = useState(false);
  const [markdownHtml, setMarkdownHtml] = useState("");

  const downloadUrl = useMemo(
    () => withFullQueryParam(buildResourceDownloadUrl(fileId, "attachment", md5Checksum)),
    [fileId, md5Checksum],
  );

  const textContent = useMemo(() => {
    if (!bytes) return "";
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    if (isJson && !rawView) {
      try {
        return JSON.stringify(JSON.parse(decoded), null, 2);
      } catch {
        return decoded;
      }
    }
    return decoded;
  }, [bytes, isJson, rawView]);

  useEffect(() => {
    if (!isMarkdown || !textContent) {
      setMarkdownHtml("");
      return;
    }
    let cancelled = false;
    import("dompurify")
      .then((mod) => {
        if (cancelled) return;
        const DOMPurify = mod.default ?? mod;
        setMarkdownHtml(renderMarkdownToSafeHtml(textContent, DOMPurify));
      })
      .catch(() => {
        if (cancelled) return;
        setMarkdownHtml(renderMarkdownToSafeHtml(textContent));
      });
    return () => {
      cancelled = true;
    };
  }, [isMarkdown, textContent]);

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
  }, [findOpen]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (secondaryMenuOpen && !secondaryMenuRef.current?.contains(e.target as Node)) {
        setSecondaryMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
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
  }, [secondaryMenuOpen]);

  const matchCount = useMemo(() => {
    if (!findQuery.trim() || !textContent) return 0;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return textContent.match(new RegExp(escaped, "gi"))?.length ?? 0;
  }, [findQuery, textContent]);

  const handleCopy = async () => {
    if (!textContent) return;
    try {
      await navigator.clipboard.writeText(textContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    setSecondaryMenuOpen(false);
    if (bytes) {
      triggerBlobOrUrlDownload(bytes, title || "notes.txt", mimeType || "text/plain;charset=utf-8");
    } else {
      triggerBlobOrUrlDownload(downloadUrl, title || "notes.txt", mimeType || "text/plain;charset=utf-8");
    }
  };

  const lineCount = textContent ? textContent.split(/\r?\n/).length : 0;

  return (
    <div
      ref={shellRef}
      className={`pdf-reader-shell lp-doc-reader-shell${inverted ? " is-inverted" : ""}${isFullscreen ? " is-fullscreen" : ""}`}
      data-testid="text-reader"
    >
      <div className="pdf-chrome-wrap" ref={toolbarRef}>
        <div className="pdf-reader-toolbar pdf-fx-toolbar lp-doc-toolbar" role="toolbar" aria-label="Text viewer controls">
          <div className="pdf-toolbar-left">
            {(isMarkdown || isJson) && (
              <div className="lp-doc-mode-switch" role="group" aria-label="Text display mode">
                <button
                  type="button"
                  className={`lp-doc-mode-btn${!rawView ? " is-active" : ""}`}
                  onClick={() => setRawView(false)}
                  aria-pressed={!rawView}
                >
                  <FileText size={13} />
                  <span>{isMarkdown ? "Formatted" : "Pretty"}</span>
                </button>
                <button
                  type="button"
                  className={`lp-doc-mode-btn${rawView ? " is-active" : ""}`}
                  onClick={() => setRawView(true)}
                  aria-pressed={rawView}
                >
                  <Code2 size={13} />
                  <span>Raw</span>
                </button>
              </div>
            )}

            <div className="pdf-toolbar-group" aria-label="Font size controls">
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setFontScale((s) => Math.max(0.8, Number((s - 0.1).toFixed(2))))}
                aria-label="Decrease font size"
              >
                <Minus size={14} />
              </button>
              <span className="lp-doc-scale-label tabular-nums">{Math.round(fontScale * 100)}%</span>
              <button
                type="button"
                className="pdf-tb-btn"
                onClick={() => setFontScale((s) => Math.min(1.6, Number((s + 0.1).toFixed(2))))}
                aria-label="Increase font size"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="pdf-toolbar-group pdf-toolbar-actions">
            {(!isMarkdown || rawView) && (
              <button
                type="button"
                className={`pdf-tb-btn${wrapLines ? " is-active" : ""}`}
                onClick={() => setWrapLines((w) => !w)}
                aria-pressed={wrapLines}
                aria-label="Toggle word wrap"
                title="Wrap long lines"
              >
                <WrapText size={15} />
              </button>
            )}
            <button
              type="button"
              className={`pdf-tb-btn${findOpen ? " is-active" : ""}`}
              onClick={() => setFindOpen((o) => !o)}
              aria-pressed={findOpen}
              aria-label="Find text"
            >
              <Search size={15} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => void handleCopy()}
              aria-label={copied ? "Copied text" : "Copy text"}
              title={copied ? "Copied!" : "Copy text"}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
            <button
              type="button"
              className={`pdf-tb-btn${inverted ? " is-active" : ""}`}
              onClick={onToggleInverted}
              aria-pressed={inverted}
              aria-label={inverted ? labels.darkModeOff : labels.darkModeOn}
            >
              <Contrast size={15} />
            </button>
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? labels.exitFullscreen : labels.fullscreen}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <div className="pdf-menu-anchor" ref={secondaryMenuRef}>
              <button
                type="button"
                className={`pdf-tb-btn${secondaryMenuOpen ? " is-active" : ""}`}
                onClick={() => setSecondaryMenuOpen((o) => !o)}
                aria-expanded={secondaryMenuOpen}
                aria-haspopup="menu"
                aria-label="More options"
              >
                <ChevronsRight size={16} />
              </button>
              {secondaryMenuOpen && (
                <div className="pdf-layout-popover pdf-fx-secondary-popover" role="menu">
                  <button type="button" role="menuitem" className="pdf-fx-menu-row" onClick={handleDownload}>
                    <Download size={14} />
                    <span>{labels.download}</span>
                  </button>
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

        {findOpen && (
          <div className="pdf-search-bar" role="search">
            <Search size={14} className="shrink-0 opacity-70" />
            <input
              type="search"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find text…"
              className="pdf-search-input"
              aria-label="Find text"
            />
            {findQuery.trim() && (
              <span className="pdf-search-count tabular-nums">
                {matchCount} {matchCount === 1 ? "match" : "matches"}
              </span>
            )}
            <button
              type="button"
              className="pdf-tb-btn"
              onClick={() => {
                setFindOpen(false);
                setFindQuery("");
              }}
              aria-label="Close find"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      <div className="lp-doc-viewport">
        {status === "loading" && (
          <div className="pdf-frame-loading" role="status">
            <Loader2 size={22} className="animate-spin" aria-hidden="true" />
            <span>Loading file…</span>
          </div>
        )}

        {status === "error" && (
          <div className="pdf-frame-error" role="alert">
            <p>{errorMsg ?? "Could not load this file."}</p>
            <button
              type="button"
              className="resource-watch-action-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        )}

        {status === "ready" && (
          <div className="lp-docx-reader-stage">
            {isMarkdown && !rawView ? (
              <article
                className="lp-docx-prose"
                style={{ fontSize: `${fontScale}rem`, maxWidth: "74ch" }}
                dangerouslySetInnerHTML={{ __html: markdownHtml }}
              />
            ) : (
              <pre
                className={`lp-text-pre${wrapLines ? " is-wrapped" : ""}`}
                style={{ fontSize: `${fontScale * 0.9}rem` }}
              >
                {textContent}
              </pre>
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
        extraRows={[{ label: "Lines", value: lineCount > 0 ? lineCount.toLocaleString() : "—" }]}
      />
    </div>
  );
}

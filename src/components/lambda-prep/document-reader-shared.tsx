import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Eraser,
  Feather,
  Highlighter,
  PenTool,
  Redo2,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { InkColorPicker } from "@/components/lambda-prep/ink-tool-controls";
import { extractEdgeColo } from "@/lib/cf-edge-colo";
import { buildResourceDownloadUrl } from "@/lib/download-url";
import { formatDate, formatFileSize } from "@/lib/format";
import { isPdfSavedOffline, readOfflinePdfBytes } from "@/lib/offline-pdf-store";
import type { PdfCacheSource } from "@/lib/pdf-range-transport";
import {
  isHardServerQuota1027,
  isServerQuotaCurrentlyHit,
  isServerQuotaFallbackStatus,
  markRuntimeQuotaHit,
} from "@/lib/quota-status";
import {
  INK_WIDTH_PRESETS,
  type InkDocumentMap,
  type InkStrokeStyle,
  type InkTool,
} from "@/lib/pdf-viewer";

export interface DocumentReaderLabels {
  darkModeOn: string;
  darkModeOff: string;
  fullscreen: string;
  exitFullscreen: string;
  download: string;
}

export interface DocumentReaderProps {
  fileId: string;
  title: string;
  mimeType?: string | null | undefined;
  fileSizeBytes?: number | null | undefined;
  md5Checksum?: string | null | undefined;
  createdTime?: string | null | undefined;
  modifiedTime?: string | null | undefined;
  /** Pre-loaded bytes when opened from the offline library. */
  offlineBytes?: Uint8Array | null | undefined;
  inverted: boolean;
  onToggleInverted: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onCacheSourceChange?: (source: PdfCacheSource, edgeColo?: string | null) => void;
  onInkDocChange?: (inkDoc: InkDocumentMap, totalStrokeCount: number) => void;
  onQuotaFallback?: (reason?: string) => void;
  labels: DocumentReaderLabels;
}

export function withFullQueryParam(rawUrl: string): string {
  return `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}full=1`;
}

export function triggerBlobOrUrlDownload(
  urlOrBytes: string | Uint8Array,
  filename: string,
  mimeType = "application/octet-stream",
): void {
  const a = document.createElement("a");
  let revokeUrl: string | null = null;
  if (typeof urlOrBytes === "string") {
    a.href = urlOrBytes;
  } else {
    const ab = urlOrBytes.buffer.slice(
      urlOrBytes.byteOffset,
      urlOrBytes.byteOffset + urlOrBytes.byteLength,
    ) as ArrayBuffer;
    revokeUrl = URL.createObjectURL(new Blob([ab], { type: mimeType }));
    a.href = revokeUrl;
  }
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (revokeUrl) {
    window.setTimeout(() => URL.revokeObjectURL(revokeUrl), 1500);
  }
}

export function useDocumentBytesLoader({
  fileId,
  fileSizeBytes,
  md5Checksum,
  offlineBytes,
  reloadNonce,
  onCacheSourceChange,
  onQuotaFallback,
}: {
  fileId: string;
  fileSizeBytes?: number | null | undefined;
  md5Checksum?: string | null | undefined;
  offlineBytes?: Uint8Array | null | undefined;
  reloadNonce: number;
  onCacheSourceChange?: ((source: PdfCacheSource, edgeColo?: string | null) => void) | undefined;
  onQuotaFallback?: ((reason?: string) => void) | undefined;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoadedOffline, setIsLoadedOffline] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    const inlineUrl = withFullQueryParam(buildResourceDownloadUrl(fileId, "inline", md5Checksum));

    setStatus("loading");
    setErrorMsg(null);
    setBytes(null);

    (async () => {
      try {
        if (offlineBytes && offlineBytes.byteLength > 0) {
          if (cancelled) return;
          setBytes(offlineBytes);
          setIsLoadedOffline(true);
          setStatus("ready");
          onCacheSourceChange?.("browser", null);
          return;
        }

        const cached = await readOfflinePdfBytes(fileId, fileSizeBytes, { kind: "any" });
        if (cancelled) return;
        if (cached && cached.byteLength > 0) {
          setBytes(cached);
          setIsLoadedOffline(true);
          setStatus("ready");
          onCacheSourceChange?.("browser", null);
          return;
        }

        if (isServerQuotaCurrentlyHit() && onQuotaFallback && reloadNonce === 0) {
          onQuotaFallback(
            "Server daily quota reached, so we're showing the Google Drive preview instead.",
          );
          return;
        }

        const res = await fetch(inlineUrl, {
          credentials: "same-origin",
          signal: abort.signal,
        });
        if (!res.ok) {
          const snippet =
            res.status === 1027 || res.status === 429 || res.status === 503 || res.status >= 500
              ? await res
                  .text()
                  .then((t) => t.slice(0, 1024))
                  .catch(() => undefined)
              : undefined;
          if (isHardServerQuota1027(res.status, snippet)) {
            markRuntimeQuotaHit("server");
          }
          if (isServerQuotaFallbackStatus(res.status, snippet) && onQuotaFallback) {
            onQuotaFallback(
              isHardServerQuota1027(res.status, snippet)
                ? "Server daily quota reached, so we're showing the Google Drive preview instead."
                : "The server is currently under heavy load, so we're showing the Google Drive preview instead.",
            );
            return;
          }
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const data = new Uint8Array(buf);
        const edgeStatus = res.headers.get("cf-cache-status")?.toUpperCase() ?? "";
        const cacheSourceHeader = res.headers.get("x-cache-source")?.toLowerCase() ?? "";
        const colo = extractEdgeColo(res.headers);
        const source: PdfCacheSource =
          edgeStatus === "HIT" || cacheSourceHeader === "edge" || cacheSourceHeader === "hit"
            ? "hit"
            : "miss";
        setBytes(data);
        setIsLoadedOffline(false);
        setStatus("ready");
        onCacheSourceChange?.(source, colo ?? null);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setErrorMsg("Unable to load this file. Check your connection and try again.");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      abort.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, fileSizeBytes, md5Checksum, offlineBytes, reloadNonce]);

  return { status, bytes, errorMsg, isLoadedOffline, setErrorMsg, setStatus };
}

export function DocumentInkToolbar({
  inkTool,
  setInkTool,
  inkColor,
  setInkColor,
  widthPresetId,
  setWidthPresetId,
  inkStyle,
  setInkStyle,
  canUndo,
  canRedo,
  canClear,
  onUndo,
  onRedo,
  onClear,
}: {
  inkTool: InkTool;
  setInkTool: (tool: InkTool) => void;
  inkColor: string;
  setInkColor: (hex: string) => void;
  widthPresetId: "fine" | "medium" | "thick";
  setWidthPresetId: (id: "fine" | "medium" | "thick") => void;
  inkStyle: InkStrokeStyle;
  setInkStyle: (updater: (prev: InkStrokeStyle) => InkStrokeStyle) => void;
  canUndo: boolean;
  canRedo: boolean;
  canClear: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}) {
  return (
    <div className="pdf-ink-toolbar" role="toolbar" aria-label="Drawing and annotation tools">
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
          title="Add text note"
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
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo stroke"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="pdf-tb-btn"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo stroke"
          title="Redo (Ctrl+Y)"
        >
          <Redo2 size={14} />
        </button>
        <button
          type="button"
          className="pdf-tb-btn"
          onClick={onClear}
          disabled={!canClear}
          aria-label="Clear annotations"
          title="Clear all annotations"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

export function DocumentPropertiesModal({
  open,
  onClose,
  title,
  formatLabel,
  fileId,
  fileSizeBytes,
  createdTime,
  modifiedTime,
  md5Checksum,
  isLoadedOffline,
  extraRows,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  formatLabel: string;
  fileId: string;
  fileSizeBytes?: number | null | undefined;
  createdTime?: string | null | undefined;
  modifiedTime?: string | null | undefined;
  md5Checksum?: string | null | undefined;
  isLoadedOffline?: boolean;
  extraRows?: Array<{ label: string; value: string }>;
}) {
  const [md5Copied, setMd5Copied] = useState(false);

  const handleCopyMd5 = useCallback(async () => {
    if (!md5Checksum) return;
    try {
      await navigator.clipboard.writeText(md5Checksum);
      setMd5Copied(true);
      window.setTimeout(() => setMd5Copied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }, [md5Checksum]);

  if (!open) return null;

  return (
    <div
      className="pdf-doc-props-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Document properties"
      onClick={onClose}
    >
      <div className="pdf-doc-props-card" onClick={(e) => e.stopPropagation()}>
        <div className="pdf-doc-props-head">
          <h3>Document properties</h3>
          <button
            type="button"
            className="pdf-tb-btn"
            onClick={onClose}
            aria-label="Close properties"
          >
            <X size={15} />
          </button>
        </div>
        <dl className="pdf-doc-props-grid">
          <dt>File name</dt>
          <dd>{title}</dd>
          <dt>Format</dt>
          <dd>{formatLabel}</dd>
          {extraRows?.map((row) => (
            <div key={row.label} className="contents">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
          <dt>File size</dt>
          <dd>{fileSizeBytes ? formatFileSize(fileSizeBytes) : "—"}</dd>
          <dt>Created</dt>
          <dd>{createdTime ? formatDate(createdTime) : "—"}</dd>
          <dt>Modified</dt>
          <dd>{modifiedTime ? formatDate(modifiedTime) : "—"}</dd>
          <dt>Offline copy</dt>
          <dd>{isLoadedOffline || isPdfSavedOffline(fileId) ? "Saved offline" : "Not saved"}</dd>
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
  );
}

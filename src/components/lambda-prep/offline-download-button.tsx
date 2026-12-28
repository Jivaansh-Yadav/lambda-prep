import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Check,
  ChevronDown,
  Download,
  FileCheck2,
  FileDown,
  HardDrive,
  Loader2,
  Trash2,
} from "lucide-react";
import {
  getOfflinePdfMeta,
  readOfflinePdfBytes,
  removeOfflinePdf,
  savePdfOffline,
  subscribeOfflinePdfs,
  triggerOfflineLocalDownload,
} from "@/lib/offline-pdf-store";
import { exportAnnotatedPdf } from "@/lib/pdf-export";
import type { InkDocumentMap } from "@/lib/pdf-viewer";
import { formatFileSize } from "@/lib/format";

interface OfflineDownloadButtonProps {
  fileId: string;
  title: string;
  inlineUrl: string;
  downloadUrl: string;
  mimeType?: string | null | undefined;
  isImage?: boolean | undefined;
  md5Checksum?: string | null | undefined;
  sizeBytes?: number | null | undefined;
  classLabel?: string | undefined;
  href?: string | undefined;
  inkDoc?: InkDocumentMap | undefined;
  totalStrokeCount?: number | undefined;
  onDownloadAnnotated?: (() => Promise<void>) | undefined;
}

function withFullDownloadParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    parsed.searchParams.set("full", "1");
    return rawUrl.startsWith("http") ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}full=1`;
  }
}

/**
 * Below-viewer Download button with offline-first behavior:
 * - Not saved offline: clicking saves the full PDF into `offline-pdfs-v1` Cache API
 *   with live progress and switches to a green tick (`Saved offline`).
 * - Saved offline: displays a green tick. Clicking it again opens a menu with
 *   **Download PDF locally** (from offline cache), **Download with annotations**
 *   (when inked), and **Remove offline copy**.
 */
export function OfflineDownloadButton({
  fileId,
  title,
  inlineUrl: _inlineUrl,
  downloadUrl,
  mimeType,
  isImage = false,
  md5Checksum,
  sizeBytes,
  classLabel,
  href,
  inkDoc,
  totalStrokeCount = 0,
  onDownloadAnnotated,
}: OfflineDownloadButtonProps) {
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [exportingAnnotated, setExportingAnnotated] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isFullySavedOffline = useCallback(
    (id: string) => {
      const meta = getOfflinePdfMeta(id);
      if (!meta) return false;
      if (sizeBytes && Number.isFinite(sizeBytes) && sizeBytes > 0 && meta.sizeBytes < Math.trunc(sizeBytes)) {
        return false;
      }
      return true;
    },
    [sizeBytes],
  );

  useEffect(() => {
    const sync = () => setSaved(isFullySavedOffline(fileId));
    sync();
    setMenuOpen(false);
    setErrorMsg(null);
    return subscribeOfflinePdfs(sync);
  }, [fileId, isFullySavedOffline]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, [fileId]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!anchorRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const handleSaveOffline = useCallback(async () => {
    if (saving) return;
    setErrorMsg(null);
    setSaving(true);
    setProgress(0.05);
    const controller = new AbortController();
    abortRef.current = controller;

    const result = await savePdfOffline({
      fileId,
      url: withFullDownloadParam(downloadUrl),
      name: title,
      mimeType: mimeType ?? (isImage ? "image/png" : "application/pdf"),
      md5Checksum,
      knownSizeBytes: sizeBytes,
      classLabel,
      href,
      signal: controller.signal,
      onProgress: (p) => setProgress(p),
    });

    abortRef.current = null;
    setSaving(false);

    if (result.ok) {
      setSaved(true);
      setProgress(1);
    } else if (result.reason !== "aborted") {
      setErrorMsg(result.message);
      setProgress(0);
    }
  }, [classLabel, downloadUrl, fileId, href, isImage, md5Checksum, mimeType, saving, sizeBytes, title]);

  const handleLocalDownload = useCallback(async () => {
    setMenuOpen(false);
    const downloadedFromCache = await triggerOfflineLocalDownload(fileId, title);
    if (!downloadedFromCache && typeof document !== "undefined") {
      const a = document.createElement("a");
      a.href = withFullDownloadParam(downloadUrl);
      a.download = title;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }, [downloadUrl, fileId, title]);

  const handleDownloadAnnotated = useCallback(async () => {
    if (totalStrokeCount <= 0) return;
    setMenuOpen(false);
    setExportingAnnotated(true);
    try {
      if (onDownloadAnnotated) {
        await onDownloadAnnotated();
        return;
      }
      if (!inkDoc) return;
      const cachedBytes = await readOfflinePdfBytes(fileId, sizeBytes);
      await exportAnnotatedPdf(
        withFullDownloadParam(downloadUrl),
        inkDoc,
        title,
        cachedBytes,
      );
    } catch (err) {
      console.error("Annotated export failed:", err);
      setErrorMsg(`Unable to export annotated ${isImage ? "image" : "PDF"}.`);
    } finally {
      setExportingAnnotated(false);
    }
  }, [downloadUrl, fileId, inkDoc, isImage, onDownloadAnnotated, sizeBytes, title, totalStrokeCount]);

  const handleRemoveOffline = useCallback(async () => {
    setMenuOpen(false);
    await removeOfflinePdf(fileId);
    setSaved(false);
    setProgress(0);
  }, [fileId]);

  const sizeHint =
    sizeBytes !== null && sizeBytes !== undefined && Number.isFinite(sizeBytes) && sizeBytes > 0
      ? formatFileSize(sizeBytes)
      : null;

  return (
    <div className="offline-dl-anchor" ref={anchorRef}>
      {saved ? (
        <button
          type="button"
          className="resource-watch-action-btn is-saved-offline"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={() => setMenuOpen((o) => !o)}
          title="Saved for offline use — click for local download options"
          data-testid="offline-download-btn"
          data-offline-state="saved"
        >
          <span className="offline-tick-badge" aria-hidden="true">
            <Check size={13} strokeWidth={2.8} />
          </span>
          <span>Saved offline</span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          className={`resource-watch-action-btn is-download${saving ? " is-saving" : ""}`}
          disabled={saving}
          onClick={() => void handleSaveOffline()}
          title={sizeHint ? `Save for offline reading (${sizeHint})` : "Save for offline reading"}
          data-testid="offline-download-btn"
          data-offline-state={saving ? "saving" : "idle"}
        >
          {saving ? (
            <>
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              <span>Saving {Math.max(1, Math.round(progress * 100))}%</span>
            </>
          ) : (
            <>
              <Download size={14} aria-hidden="true" />
              <span>Download</span>
            </>
          )}
        </button>
      )}

      {menuOpen && saved && (
        <div className="offline-dl-popover" role="menu" aria-label={isImage ? "Offline image options" : "Offline PDF options"}>
          <button
            type="button"
            role="menuitem"
            className="pdf-download-option"
            onClick={() => void handleLocalDownload()}
          >
            <FileDown size={15} />
            <span>
              <strong>{isImage ? "Download image locally" : "Download PDF locally"}</strong>
              <small>{sizeHint ? `Save ${sizeHint} file to device` : "Save file to device"}</small>
            </span>
          </button>

          {totalStrokeCount > 0 && (inkDoc || onDownloadAnnotated) && (
            <button
              type="button"
              role="menuitem"
              className="pdf-download-option"
              onClick={() => void handleDownloadAnnotated()}
              disabled={exportingAnnotated}
            >
              <FileCheck2 size={15} />
              <span>
                <strong>
                  {exportingAnnotated
                    ? (isImage ? "Preparing PNG…" : "Preparing PDF…")
                    : "Download with annotations"}
                </strong>
                <small>{totalStrokeCount} annotation{totalStrokeCount === 1 ? "" : "s"} embedded</small>
              </span>
            </button>
          )}

          <Link
            to="/offline"
            role="menuitem"
            className="pdf-download-option"
            onClick={() => setMenuOpen(false)}
          >
            <HardDrive size={15} />
            <span>
              <strong>Open offline library</strong>
              <small>Browse all saved files</small>
            </span>
          </Link>

          <div className="offline-dl-divider" role="separator" />

          <button
            type="button"
            role="menuitem"
            className="pdf-download-option is-destructive"
            onClick={() => void handleRemoveOffline()}
          >
            <Trash2 size={15} />
            <span>
              <strong>Remove offline copy</strong>
              <small>Free up browser storage</small>
            </span>
          </button>
        </div>
      )}

      {errorMsg && (
        <span className="offline-dl-error" role="alert">
          {errorMsg}
        </span>
      )}
    </div>
  );
}

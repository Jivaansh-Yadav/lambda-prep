import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  FileDown,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { ImageReader } from "@/components/lambda-prep/image-reader";
import { PdfReader } from "@/components/lambda-prep/pdf-reader";
import { useFullscreen } from "@/hooks/use-fullscreen";
import { usePersistedFlag } from "@/hooks/use-persisted-flag";
import { formatFileSize } from "@/lib/format";
import { formatDayLabel } from "@/lib/time-labels";
import { PDF_INVERT_STORAGE_KEY } from "@/lib/viewer-preferences";
import {
  getOfflineStorageUsedBytes,
  isOfflineImageMeta,
  listOfflinePdfs,
  readOfflinePdfBytes,
  removeOfflinePdf,
  subscribeOfflinePdfs,
  triggerOfflineLocalDownload,
  type OfflinePdfMeta,
} from "@/lib/offline-pdf-store";

export const Route = createFileRoute("/offline")({
  head: () => ({
    meta: [
      { title: "Offline Library | Lambda Prep" },
      { name: "description", content: "Read your saved offline PDFs instantaneously without internet." },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: OfflineLibraryPage,
});

function OfflineLibraryPage() {
  const [items, setItems] = useState<OfflinePdfMeta[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [activeMeta, setActiveMeta] = useState<OfflinePdfMeta | null>(null);
  const [activeBytes, setActiveBytes] = useState<Uint8Array | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const viewerFrameRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(viewerFrameRef);
  const [inverted, toggleInverted] = usePersistedFlag(PDF_INVERT_STORAGE_KEY);

  useEffect(() => {
    const sync = () => setItems(listOfflinePdfs());
    sync();
    setHydrated(true);
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    return subscribeOfflinePdfs(sync);
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const totalBytes = getOfflineStorageUsedBytes(items);

  const handleOpenPdf = useCallback(async (meta: OfflinePdfMeta) => {
    setOpenError(null);
    setLoadingPdf(true);
    setActiveMeta(meta);
    const isImg = isOfflineImageMeta(meta);
    const bytes = await readOfflinePdfBytes(meta.fileId, null, { kind: isImg ? "image" : "pdf" });
    setLoadingPdf(false);
    if (!bytes) {
      setActiveBytes(null);
      setActiveMeta(null);
      setOpenError(`This ${isImg ? "image" : "PDF"} is no longer in browser storage and was removed from your offline list.`);
      return;
    }
    setActiveBytes(bytes);
  }, []);

  const handleCloseViewer = useCallback(() => {
    setActiveMeta(null);
    setActiveBytes(null);
    setOpenError(null);
  }, []);

  const handleDelete = useCallback(
    async (fileId: string) => {
      await removeOfflinePdf(fileId);
      if (activeMeta?.fileId === fileId) {
        handleCloseViewer();
      }
    },
    [activeMeta?.fileId, handleCloseViewer],
  );

  const handleSaveLocal = useCallback(async (meta: OfflinePdfMeta) => {
    const ok = await triggerOfflineLocalDownload(meta.fileId, meta.name);
    if (!ok) {
      setOpenError("Could not read this PDF from offline storage.");
    }
  }, []);

  return (
    <main className="offline-page">
      <div className="offline-container">
        <header className="offline-header">
          <div className="offline-header-top">
            <div className="offline-title-block">
              <div className={`offline-net-status${isOnline ? " is-online" : " is-offline"}`}>
                {isOnline ? <Wifi size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
                <span>{isOnline ? "Back online" : "No internet connection"}</span>
              </div>
              <h1 className="offline-title">Offline Library</h1>
              <p className="offline-subtitle">
                PDFs you save with the Download button stay right on this device and open instantly—even without internet.
              </p>
            </div>
            <div className="offline-header-actions">
              {isOnline && (
                <Link to="/resources" className="resource-watch-action-btn offline-home-link">
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Browse resources</span>
                </Link>
              )}
              {hydrated && items.length > 0 && (
                <div className="offline-storage-stat" title="Total browser storage used by saved PDFs">
                  <HardDrive size={14} aria-hidden="true" />
                  <span>
                    {items.length} {items.length === 1 ? "PDF" : "PDFs"} · {formatFileSize(totalBytes)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </header>

        {openError && (
          <div className="offline-alert" role="alert">
            {openError}
          </div>
        )}

        {activeMeta && activeBytes ? (
          <section className="offline-viewer-section" aria-label={`Reading ${activeMeta.name}`}>
            <div className="offline-viewer-bar">
              <button
                type="button"
                className="resource-watch-action-btn"
                onClick={handleCloseViewer}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                <span>All offline PDFs</span>
              </button>
              <div className="offline-viewer-meta">
                <strong>{activeMeta.name}</strong>
                <span>{formatFileSize(activeMeta.sizeBytes)}</span>
              </div>
              <button
                type="button"
                className="resource-watch-action-btn"
                onClick={() => void handleSaveLocal(activeMeta)}
              >
                <FileDown size={14} aria-hidden="true" />
                <span>Save locally</span>
              </button>
            </div>

            <div className="content-sandbox-frame resource-pdf-frame offline-pdf-frame" ref={viewerFrameRef}>
              {isOfflineImageMeta(activeMeta) ? (
                <ImageReader
                  fileId={activeMeta.fileId}
                  title={activeMeta.name}
                  mimeType={activeMeta.mimeType}
                  fileSizeBytes={activeMeta.sizeBytes}
                  md5Checksum={activeMeta.md5Checksum}
                  offlineBytes={activeBytes}
                  inverted={inverted}
                  onToggleInverted={toggleInverted}
                  isFullscreen={isFullscreen}
                  onToggleFullscreen={toggleFullscreen}
                  labels={{
                    darkModeOn: "Dark reading mode",
                    darkModeOff: "Standard colors",
                    fullscreen: "Fullscreen",
                    exitFullscreen: "Exit fullscreen",
                    download: "Download image",
                  }}
                />
              ) : (
                <PdfReader
                  fileId={activeMeta.fileId}
                  title={activeMeta.name}
                  fileSizeBytes={activeMeta.sizeBytes}
                  md5Checksum={activeMeta.md5Checksum}
                  offlineBytes={activeBytes}
                  inverted={inverted}
                  onToggleInverted={toggleInverted}
                  isFullscreen={isFullscreen}
                  onToggleFullscreen={toggleFullscreen}
                  labels={{
                    darkModeOn: "Dark reading mode",
                    darkModeOff: "Standard colors",
                    fullscreen: "Fullscreen",
                    exitFullscreen: "Exit fullscreen",
                    download: "Download PDF",
                  }}
                />
              )}
            </div>
          </section>
        ) : loadingPdf ? (
          <div className="offline-empty-card">
            <FileText size={32} className="offline-empty-icon" aria-hidden="true" />
            <p className="offline-empty-title">Opening saved PDF…</p>
          </div>
        ) : hydrated && items.length === 0 ? (
          <section className="offline-empty-card" data-testid="offline-empty-state">
            <FileText size={34} className="offline-empty-icon" aria-hidden="true" />
            <h2 className="offline-empty-title">No offline PDFs saved yet</h2>
            <p className="offline-empty-desc">
              Open any study PDF while connected and tap <strong>Download</strong> below the viewer to keep a copy here for instant offline reading.
            </p>
            {isOnline && (
              <Link to="/resources" className="offline-cta-btn">
                Explore study resources
              </Link>
            )}
          </section>
        ) : (
          <ul className="offline-grid" data-testid="offline-pdf-list">
            {items.map((item) => (
              <li key={item.fileId} className="offline-card">
                <button
                  type="button"
                  className="offline-card-open"
                  onClick={() => void handleOpenPdf(item)}
                >
                  <span className="offline-card-icon" aria-hidden="true">
                    {isOfflineImageMeta(item) ? <ImageIcon size={20} /> : <FileText size={20} />}
                  </span>
                  <span className="offline-card-body">
                    <strong className="offline-card-title">{item.name}</strong>
                    <span className="offline-card-meta">
                      {item.classLabel ? `${item.classLabel} · ` : ""}
                      {formatFileSize(item.sizeBytes)} · Saved {formatDayLabel(new Date(item.savedAt).toISOString())}
                    </span>
                    <span className="offline-card-badge">
                      <CheckCircle2 size={12} aria-hidden="true" />
                      Ready offline
                    </span>
                  </span>
                </button>
                <div className="offline-card-actions">
                  <button
                    type="button"
                    className="offline-card-btn"
                    onClick={() => void handleSaveLocal(item)}
                    aria-label={`Download ${item.name} locally`}
                    title="Download PDF locally"
                  >
                    <FileDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="offline-card-btn is-delete"
                    onClick={() => void handleDelete(item.fileId)}
                    aria-label={`Remove ${item.name} from offline storage`}
                    title="Remove offline copy"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

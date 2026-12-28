import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  FileDown,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Search,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { BackLink } from "@/components/lambda-prep/back-link";
import { ImageReader } from "@/components/lambda-prep/image-reader";
import { PdfReader } from "@/components/lambda-prep/pdf-reader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFullscreen } from "@/hooks/use-fullscreen";
import { usePersistedFlag } from "@/hooks/use-persisted-flag";
import { formatFileSize } from "@/lib/format";
import { formatDayLabel } from "@/lib/time-labels";
import { PDF_INVERT_STORAGE_KEY } from "@/lib/viewer-preferences";
import {
  OFFLINE_PDF_TTL_MS,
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

function formatExpiryLabel(savedAt: number): string {
  const remainingMs = savedAt + OFFLINE_PDF_TTL_MS - Date.now();
  if (remainingMs <= 0) return "Expired";
  const hours = Math.ceil(remainingMs / (60 * 60 * 1000));
  if (hours < 24) return hours <= 1 ? "Expires in <1h" : `Expires in ${hours}h`;
  const days = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  return `Expires in ${days}d`;
}

function OfflineLibraryPage() {
  const [items, setItems] = useState<OfflinePdfMeta[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [query, setQuery] = useState("");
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
  const ttlDays = Math.round(OFFLINE_PDF_TTL_MS / (24 * 60 * 60 * 1000));

  const visibleItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        (item.classLabel ?? "").toLowerCase().includes(needle),
    );
  }, [items, query]);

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
      setOpenError("Could not read this file from offline storage.");
    }
  }, []);

  return (
    <main className="hub-page container pb-16">
      {isOnline && <BackLink to="/resources" label="Resource library" />}

      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="eyebrow">Saved on this device</p>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                isOnline
                  ? "border-[var(--green-ink)]/25 bg-[var(--green-soft)] text-[var(--green-ink)]"
                  : "border-[var(--amber-ink)]/30 bg-[var(--amber-soft)] text-[var(--amber-ink)]"
              }`}
            >
              {isOnline ? <Wifi size={12} aria-hidden="true" /> : <WifiOff size={12} aria-hidden="true" />}
              {isOnline ? "Online" : "Offline mode"}
            </span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Offline library<span className="text-primary">.</span>
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            Full files saved from the viewer open instantaneously without internet and are kept privately in this browser for {ttlDays} days.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hydrated && items.length > 0 && (
            <div
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground"
              title="Total browser storage used by offline files"
            >
              <HardDrive size={14} className="text-primary" aria-hidden="true" />
              <span className="tabular-nums">
                {items.length} {items.length === 1 ? "file" : "files"} · {formatFileSize(totalBytes) ?? "0 B"}
              </span>
            </div>
          )}
          {isOnline && (
            <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 rounded-xl text-xs font-semibold">
              <Link to="/bookmarks">
                <Bookmark size={14} aria-hidden="true" />
                My bookmarks
              </Link>
            </Button>
          )}
        </div>
      </header>

      {openError && (
        <div
          className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs font-medium text-destructive"
          role="alert"
        >
          <span>{openError}</span>
          <button
            type="button"
            onClick={() => setOpenError(null)}
            className="shrink-0 opacity-75 hover:opacity-100"
            aria-label="Dismiss error"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {activeMeta && activeBytes ? (
        <section className="space-y-3" aria-label={`Reading ${activeMeta.name}`}>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={handleCloseViewer}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              All offline files
            </Button>

            <div className="min-w-0 flex-1 text-center sm:text-left">
              <p className="truncate text-sm font-semibold text-foreground">{activeMeta.name}</p>
              <p className="text-[11px] text-muted-foreground tabular-nums">
                {activeMeta.classLabel ? `${activeMeta.classLabel} · ` : ""}
                {formatFileSize(activeMeta.sizeBytes) ?? "0 B"} · {formatExpiryLabel(activeMeta.savedAt)}
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={() => void handleSaveLocal(activeMeta)}
            >
              <FileDown size={14} aria-hidden="true" />
              Save copy
            </Button>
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
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--blue-soft)] text-primary">
            <FileText size={24} aria-hidden="true" />
          </span>
          <p className="mt-4 text-sm font-semibold text-foreground">Opening saved file…</p>
        </div>
      ) : hydrated && items.length === 0 ? (
        <section
          className="rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center sm:py-16"
          data-testid="offline-empty-state"
        >
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--blue-soft)] text-primary">
            <HardDrive size={24} aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
            No offline files saved yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">
            Open any study PDF or image while connected and tap <strong>Download</strong> to keep a full offline copy here for instant reading over the next {ttlDays} days.
          </p>
          {isOnline && (
            <Button asChild size="sm" className="mt-5 h-9 rounded-xl px-4 text-xs font-semibold">
              <Link to="/resources">Explore resources</Link>
            </Button>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-0 flex-1 sm:max-w-md">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter saved offline files…"
                  className="h-10 rounded-xl pl-9 pr-8 text-sm"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                    aria-label="Clear filter"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {visibleItems.length} {visibleItems.length === 1 ? "item" : "items"}
              </span>
            </div>
          )}

          {visibleItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
              <p className="text-sm font-semibold text-foreground">No matching offline files</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try another search term or clear the filter.
              </p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="offline-pdf-list">
              {visibleItems.map((item) => {
                const isImg = isOfflineImageMeta(item);
                const sizeText = formatFileSize(item.sizeBytes) ?? "0 B";
                const savedDay = formatDayLabel(new Date(item.savedAt).toISOString());
                const expiryLabel = formatExpiryLabel(item.savedAt);
                const tone = isImg ? "purple" : "rose";
                return (
                  <li
                    key={item.fileId}
                    className={`group flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-sm tone-${tone}`}
                    data-pdf-preview-id={item.fileId}
                    data-pdf-preview-name={item.name}
                    data-pdf-preview-kind={isImg ? "image" : "pdf"}
                    data-pdf-preview-size={sizeText}
                    data-pdf-preview-meta={`${isImg ? "Image" : "PDF"} · ${expiryLabel}`}
                    data-pdf-preview-context={[item.classLabel, `Saved ${savedDay}`].filter(Boolean).join(" · ")}
                    data-pdf-preview-tone={tone}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-3.5 text-left"
                      onClick={() => void handleOpenPdf(item)}
                    >
                      <span className="offline-card-tone-icon" aria-hidden="true">
                        {isImg ? <ImageIcon size={20} strokeWidth={1.75} /> : <FileText size={20} strokeWidth={1.75} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <strong className="line-clamp-2 text-sm font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
                          {item.name}
                        </strong>
                        <span className="mt-1 block truncate text-xs text-muted-foreground">
                          {item.classLabel ? `${item.classLabel} · ` : ""}
                          {sizeText} · Saved {savedDay}
                        </span>
                      </span>
                    </button>

                    <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--green-ink)]">
                        <CheckCircle2 size={12} aria-hidden="true" />
                        Ready · {expiryLabel}
                      </span>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                          onClick={() => void handleSaveLocal(item)}
                          aria-label={`Download ${item.name} locally`}
                          title="Save copy to device"
                        >
                          <FileDown size={14} />
                        </button>
                        <button
                          type="button"
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
                          onClick={() => void handleDelete(item.fileId)}
                          aria-label={`Remove ${item.name} from offline storage`}
                          title="Remove offline copy"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}

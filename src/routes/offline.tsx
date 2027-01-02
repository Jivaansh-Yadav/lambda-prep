import { Link, createFileRoute } from "@tanstack/react-router";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Clock,
  FileDown,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { BackLink } from "@/components/lambda-prep/back-link";
import { ImageReader } from "@/components/lambda-prep/image-reader";
import { PaperStatusToggle } from "@/components/lambda-prep/paper-status-toggle";
import { PdfReader } from "@/components/lambda-prep/pdf-reader";
import { resolveReaderKind } from "@/lib/document-reader";

const DocxReader = lazy(() =>
  import("@/components/lambda-prep/docx-reader").then((m) => ({ default: m.DocxReader })),
);
const PptxReader = lazy(() =>
  import("@/components/lambda-prep/pptx-reader").then((m) => ({ default: m.PptxReader })),
);
const SpreadsheetReader = lazy(() =>
  import("@/components/lambda-prep/spreadsheet-reader").then((m) => ({ default: m.SpreadsheetReader })),
);
const TextReader = lazy(() =>
  import("@/components/lambda-prep/text-reader").then((m) => ({ default: m.TextReader })),
);
const UnsupportedFileFallback = lazy(() =>
  import("@/components/lambda-prep/unsupported-file-fallback").then((m) => ({ default: m.UnsupportedFileFallback })),
);
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFullscreen } from "@/hooks/use-fullscreen";
import { usePersistedFlag } from "@/hooks/use-persisted-flag";
import { formatFileSize } from "@/lib/format";
import { formatDayLabel } from "@/lib/time-labels";
import { PDF_INVERT_STORAGE_KEY } from "@/lib/viewer-preferences";
import {
  OFFLINE_PDF_TTL_MS,
  RECENT_FULL_PDF_TTL_MS,
  getOfflineStorageUsedBytes,
  isOfflineImageMeta,
  listOfflinePdfs,
  listRecentlyStudiedFullPdfs,
  readOfflinePdfBytes,
  readRecentlyStudiedFullPdfBytes,
  removeOfflinePdf,
  removeRecentlyStudiedFullPdf,
  subscribeOfflinePdfs,
  subscribeRecentlyStudiedFullPdfs,
  triggerOfflineLocalDownload,
  triggerRecentFullLocalDownload,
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

type ActiveSource = "saved" | "recent";

function formatExpiryLabel(savedAt: number, ttlMs: number): string {
  const remainingMs = savedAt + ttlMs - Date.now();
  if (remainingMs <= 0) return "Expired";
  const hours = Math.ceil(remainingMs / (60 * 60 * 1000));
  if (hours < 24) return hours <= 1 ? "Expires in <1h" : `Expires in ${hours}h`;
  const days = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  return `Expires in ${days}d`;
}

function OfflineLibraryPage() {
  const [savedItems, setSavedItems] = useState<OfflinePdfMeta[]>([]);
  const [recentItems, setRecentItems] = useState<OfflinePdfMeta[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [query, setQuery] = useState("");
  const [activeMeta, setActiveMeta] = useState<OfflinePdfMeta | null>(null);
  const [activeSource, setActiveSource] = useState<ActiveSource>("saved");
  const [activeBytes, setActiveBytes] = useState<Uint8Array | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const viewerFrameRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(viewerFrameRef);
  const [inverted, toggleInverted] = usePersistedFlag(PDF_INVERT_STORAGE_KEY);

  useEffect(() => {
    const syncSaved = () => setSavedItems(listOfflinePdfs());
    const syncRecent = () => setRecentItems(listRecentlyStudiedFullPdfs());
    syncSaved();
    syncRecent();
    setHydrated(true);
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const unsubSaved = subscribeOfflinePdfs(syncSaved);
    const unsubRecent = subscribeRecentlyStudiedFullPdfs(syncRecent);
    return () => {
      unsubSaved();
      unsubRecent();
    };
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

  const allItemsCount = savedItems.length + recentItems.length;
  const totalBytes = getOfflineStorageUsedBytes(savedItems) + getOfflineStorageUsedBytes(recentItems);
  const savedTtlDays = Math.round(OFFLINE_PDF_TTL_MS / (24 * 60 * 60 * 1000));
  const recentTtlDays = Math.round(RECENT_FULL_PDF_TTL_MS / (24 * 60 * 60 * 1000));

  const filterList = useCallback(
    (list: OfflinePdfMeta[]) => {
      const needle = query.trim().toLowerCase();
      if (!needle) return list;
      return list.filter(
        (item) =>
          item.name.toLowerCase().includes(needle) ||
          (item.classLabel ?? "").toLowerCase().includes(needle),
      );
    },
    [query],
  );

  const visibleSaved = useMemo(() => filterList(savedItems), [filterList, savedItems]);
  const visibleRecent = useMemo(() => filterList(recentItems), [filterList, recentItems]);

  const handleOpenPdf = useCallback(async (meta: OfflinePdfMeta, source: ActiveSource) => {
    setOpenError(null);
    setLoadingPdf(true);
    setActiveMeta(meta);
    setActiveSource(source);
    const isImg = source === "saved" && isOfflineImageMeta(meta);
    const bytes =
      source === "saved"
        ? await readOfflinePdfBytes(meta.fileId, null, { kind: isImg ? "image" : "pdf" })
        : await readRecentlyStudiedFullPdfBytes(meta.fileId);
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
    async (fileId: string, source: ActiveSource) => {
      if (source === "saved") {
        await removeOfflinePdf(fileId);
      } else {
        await removeRecentlyStudiedFullPdf(fileId);
      }
      if (activeMeta?.fileId === fileId) {
        handleCloseViewer();
      }
    },
    [activeMeta?.fileId, handleCloseViewer],
  );

  const handleSaveLocal = useCallback(async (meta: OfflinePdfMeta, source: ActiveSource) => {
    const ok =
      source === "saved"
        ? await triggerOfflineLocalDownload(meta.fileId, meta.name)
        : await triggerRecentFullLocalDownload(meta.fileId, meta.name);
    if (!ok) {
      setOpenError("Could not read this file from offline storage.");
    }
  }, []);

  const renderCard = (item: OfflinePdfMeta, source: ActiveSource) => {
    const isImg = source === "saved" && isOfflineImageMeta(item);
    const sizeText = formatFileSize(item.sizeBytes) ?? "0 B";
    const savedDay = formatDayLabel(new Date(item.savedAt).toISOString());
    const ttlMs = source === "saved" ? OFFLINE_PDF_TTL_MS : RECENT_FULL_PDF_TTL_MS;
    const expiryLabel = formatExpiryLabel(item.savedAt, ttlMs);
    const tone = isImg ? "purple" : source === "recent" ? "blue" : "rose";
    const datePrefix = source === "saved" ? "Saved" : "Studied";
    return (
      <li
        key={`${source}:${item.fileId}`}
        className={`offline-card group flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-sm tone-${tone}`}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-3.5 text-left"
          data-preview-action="open"
          onClick={() => void handleOpenPdf(item, source)}
        >
          <span className="offline-card-tone-icon" aria-hidden="true">
            {isImg ? <ImageIcon size={20} strokeWidth={1.75} /> : <FileText size={20} strokeWidth={1.75} />}
          </span>
          <span className="min-w-0 flex-1">
            <strong className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-base">
              {item.name}
            </strong>
            <span className="mt-1.5 block truncate text-xs text-muted-foreground sm:text-[13px]">
              {item.classLabel ? `${item.classLabel} · ` : ""}
              {sizeText} · {datePrefix} {savedDay}
            </span>
          </span>
        </button>

        <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
          {source === "saved" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--green-ink)]">
              <CheckCircle2 size={13} aria-hidden="true" />
              Ready · {expiryLabel}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--blue-soft)] px-2.5 py-1 text-xs font-semibold text-primary">
              <Clock size={13} aria-hidden="true" />
              Full PDF · {expiryLabel}
            </span>
          )}

          <div className="flex shrink-0 items-center gap-1.5">
            <PaperStatusToggle fileId={item.fileId} fileName={item.name} compact />
            <button
              type="button"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
              data-preview-action="download"
              onClick={() => void handleSaveLocal(item, source)}
              aria-label={`Download ${item.name} locally`}
              data-tooltip="Save copy to device"
            >
              <FileDown size={14} />
            </button>
            <button
              type="button"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
              data-preview-action="delete"
              onClick={() => void handleDelete(item.fileId, source)}
              aria-label={`Remove ${item.name} from offline storage`}
              data-tooltip={source === "saved" ? "Remove offline copy" : "Remove cached PDF"}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      </li>
    );
  };

  return (
    <main className="hub-page container pb-16">
      {isOnline && <BackLink to="/resources" label="Resource library" />}

      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-[2.6rem]">
            Offline library<span className="text-primary">.</span>
          </h1>
          <p className="mt-2 max-w-2xl text-base text-muted-foreground">
            Saved files stay available offline for {savedTtlDays} days (1 month). Complete recently studied PDFs stay cached automatically for {recentTtlDays} days.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hydrated && allItemsCount > 0 && (
            <div
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-semibold text-foreground"
              data-tooltip="Total browser storage used by offline files"
            >
              <HardDrive size={15} className="text-primary" aria-hidden="true" />
              <span className="tabular-nums">
                {allItemsCount} {allItemsCount === 1 ? "file" : "files"} · {formatFileSize(totalBytes) ?? "0 B"}
              </span>
            </div>
          )}
          {isOnline && (
            <Button asChild variant="outline" size="sm" className="h-10 gap-1.5 rounded-xl px-3.5 text-sm font-semibold">
              <Link to="/bookmarks">
                <Bookmark size={15} aria-hidden="true" />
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
                {formatFileSize(activeMeta.sizeBytes) ?? "0 B"} ·{" "}
                {formatExpiryLabel(activeMeta.savedAt, activeSource === "saved" ? OFFLINE_PDF_TTL_MS : RECENT_FULL_PDF_TTL_MS)}
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
              onClick={() => void handleSaveLocal(activeMeta, activeSource)}
            >
              <FileDown size={14} aria-hidden="true" />
              Save copy
            </Button>
          </div>

          <div className="content-sandbox-frame resource-pdf-frame offline-pdf-frame" ref={viewerFrameRef}>
            {(() => {
              const kind = resolveReaderKind(activeMeta.name, activeMeta.mimeType);
              const sharedProps = {
                fileId: activeMeta.fileId,
                title: activeMeta.name,
                mimeType: activeMeta.mimeType,
                fileSizeBytes: activeMeta.sizeBytes,
                md5Checksum: activeMeta.md5Checksum,
                offlineBytes: activeBytes,
                inverted,
                onToggleInverted: toggleInverted,
                isFullscreen,
                onToggleFullscreen: toggleFullscreen,
                labels: {
                  darkModeOn: "Dark reading mode",
                  darkModeOff: "Standard colors",
                  fullscreen: "Fullscreen",
                  exitFullscreen: "Exit fullscreen",
                  download: kind === "image" ? "Download image" : "Download file",
                },
              };
              const fallback = (
                <div className="pdf-reader-shell lp-doc-reader-shell">
                  <div className="pdf-frame-loading" role="status">
                    <Loader2 size={22} className="animate-spin" aria-hidden="true" />
                    <span>Loading viewer…</span>
                  </div>
                </div>
              );
              if (activeSource === "saved" && isOfflineImageMeta(activeMeta)) {
                return <ImageReader {...sharedProps} />;
              }
              if (kind === "docx") {
                return <Suspense fallback={fallback}><DocxReader {...sharedProps} /></Suspense>;
              }
              if (kind === "pptx") {
                return <Suspense fallback={fallback}><PptxReader {...sharedProps} /></Suspense>;
              }
              if (kind === "spreadsheet") {
                return <Suspense fallback={fallback}><SpreadsheetReader {...sharedProps} /></Suspense>;
              }
              if (kind === "text") {
                return <Suspense fallback={fallback}><TextReader {...sharedProps} /></Suspense>;
              }
              if (kind === "legacy" || kind === "unsupported") {
                return <Suspense fallback={fallback}><UnsupportedFileFallback {...sharedProps} /></Suspense>;
              }
              return (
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
              );
            })()}
          </div>
        </section>
      ) : loadingPdf ? (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--blue-soft)] text-primary">
            <FileText size={24} aria-hidden="true" />
          </span>
          <p className="mt-4 text-sm font-semibold text-foreground">Opening saved file…</p>
        </div>
      ) : hydrated && allItemsCount === 0 ? (
        <section
          className="rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center sm:py-16"
          data-testid="offline-empty-state"
        >
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--blue-soft)] text-primary">
            <HardDrive size={24} aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-xl font-bold tracking-tight text-foreground">
            No offline files saved yet
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-base leading-relaxed text-muted-foreground">
            Tap <strong>Save offline</strong> on any PDF or image to keep it for <strong>{savedTtlDays} days</strong>. Fully loaded PDFs you read also appear automatically under <strong>Recently studied PDFs</strong> for <strong>{recentTtlDays} days</strong>.
          </p>
          {isOnline && (
            <Button asChild size="sm" className="mt-5 h-10 rounded-xl px-5 text-sm font-semibold">
              <Link to="/resources">Explore resources</Link>
            </Button>
          )}
        </section>
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-0 flex-1 sm:max-w-md">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter offline files…"
                className="h-11 rounded-xl pl-10 pr-9 text-[15px]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Clear filter"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <span className="shrink-0 font-mono text-sm text-muted-foreground">
              {visibleSaved.length + visibleRecent.length}{" "}
              {visibleSaved.length + visibleRecent.length === 1 ? "item" : "items"}
            </span>
          </div>

          <section className="space-y-3" aria-labelledby="offline-saved-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="offline-saved-heading" className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
                Saved for offline
              </h2>
              <span className="text-sm font-medium text-muted-foreground">
                Kept for {savedTtlDays} days (1 month)
              </span>
            </div>

            {visibleSaved.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-8 text-center">
                <p className="text-base font-semibold text-foreground">
                  {savedItems.length === 0 ? "No PDFs saved for offline yet" : "No matching saved files"}
                </p>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  {savedItems.length === 0
                    ? `Use Save offline in the viewer to keep any file ready for ${savedTtlDays} days.`
                    : "Try another search term or clear the filter."}
                </p>
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3" data-testid="offline-pdf-list">
                {visibleSaved.map((item) => renderCard(item, "saved"))}
              </ul>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="offline-recent-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="offline-recent-heading" className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
                Recently studied PDFs
              </h2>
              <span className="text-sm font-medium text-muted-foreground">
                Complete PDFs cached for {recentTtlDays} days
              </span>
            </div>

            {visibleRecent.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-8 text-center">
                <p className="text-base font-semibold text-foreground">
                  {recentItems.length === 0 ? "No complete recently studied PDFs yet" : "No matching recently studied PDFs"}
                </p>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  {recentItems.length === 0
                    ? `Only PDFs that load completely are saved here for ${recentTtlDays} days — partial pages are never listed.`
                    : "Try another search term or clear the filter."}
                </p>
              </div>
            ) : (
              <ul className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3" data-testid="offline-recent-pdf-list">
                {visibleRecent.map((item) => renderCard(item, "recent"))}
              </ul>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

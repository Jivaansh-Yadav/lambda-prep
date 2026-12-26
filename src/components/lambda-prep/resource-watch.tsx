import { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, ChevronDown, ChevronUp, Contrast, Download, Eye, FileText, Flag, Maximize, Minimize, Share2 } from 'lucide-react';
import { useFullscreen } from '@/hooks/use-fullscreen';
import { useFrameLoad } from '@/hooks/use-frame-load';
import { usePersistedFlag } from '@/hooks/use-persisted-flag';
import { useI18n } from '@/lib/i18n';
import { getGroupLabel, type ResourceItem } from '@/lib/resources-data';
import { VirtualFileGrid } from '@/components/lambda-prep/virtual-file-grid';
import { FrameStatus } from '@/components/lambda-prep/frame-status';
import { ResourceRatingControl } from '@/components/lambda-prep/resource-rating';
import { FileRatingBadge } from '@/components/lambda-prep/file-rating-badge';
import { ResourceCommentsControl } from '@/components/lambda-prep/resource-comments';
import { ShareWidget } from '@/components/lambda-prep/share-widget';
import { BookmarksPanel } from '@/components/lambda-prep/bookmarks-panel';
import { ReportIssueModal } from '@/components/lambda-prep/report-issue-modal';
import { recordResourceView } from '@/lib/views-server';
import { formatDayLabel } from '@/lib/time-labels';
import { recordResourceShare, getResourceSharesBatch } from '@/lib/shares-server';
import { startResourceTimeSession, trackEngagementResourceOpen } from '@/lib/engagement-tracker';
import { isBookmarkedAnywhere, recordRecentlyViewed, subscribeStudyStorage } from '@/lib/study-storage';
import { formatFileSize } from '@/lib/format';
import { PDF_INVERT_STORAGE_KEY } from '@/lib/viewer-preferences';
import {
  TOOLBAR_IDLE_HIDE_MS,
  TOOLBAR_LEAVE_HIDE_MS,
  buildResourceDownloadUrl,
} from '@/lib/download-url';
import { OnboardingTour, OnboardingTourTrigger } from '@/components/lambda-prep/onboarding-tour';
import { WATCH_TOUR_STEPS } from '@/components/lambda-prep/onboarding-steps';

interface ResourceWatchProps {
  /** Items grouped by their original folder/section name, in display order. */
  groups: Array<{ group: string; items: ResourceItem[] }>;
  active: ResourceItem;
  onSelect: (item: ResourceItem) => void;
  /** Fully-qualified, directly-shareable URL for the active file (includes
   * the `?file=<driveId>` deep-link param), used by the share popup. */
  shareUrl: string;
  /** Where this file sits in the catalogue, sent along with the view count so
   * the Trending section can rank files per class without having to resolve
   * bare Drive ids against the whole resource catalog on every page load. */
}

const SIDEBAR_CAP = 6;

function SidebarSection({ group, items, active, onSelect }: { group: string; items: ResourceItem[]; active: ResourceItem; onSelect: (item: ResourceItem) => void }) {
  const { t } = useI18n();
  const isGeneral = group.toLowerCase() === 'general';
  const [expanded, setExpanded] = useState(isGeneral);
  // Below the 860px breakpoint the sidebar becomes a horizontally scrollable
  // row instead of a capped vertical list, so the "View all" collapse control
  // doesn't apply there — always show the full list on mobile.
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth <= 860);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const showCollapse = !isGeneral && !isMobile && items.length > SIDEBAR_CAP;
  const visibleItems = showCollapse && !expanded ? items.slice(0, SIDEBAR_CAP) : items;
  const shouldVirtualize = expanded && visibleItems.length > 80;

  return (
    <div className={`content-playlist-section${isGeneral ? ' resource-sidebar-editors-choice' : ''}`}>
      <h3><span className="content-playlist-icon"><FileText size={15} /></span>{getGroupLabel(group)} <span className="resource-count-badge">({items.length})</span></h3>
      {shouldVirtualize ? (
        <VirtualFileGrid
          className="content-playlist-list-virtual"
          items={visibleItems}
          minColumnWidth={9999}
          rowHeight={44}
          gap={4}
          maxHeight={360}
          renderItem={item => {
            const isActive = active.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={isActive ? 'content-side-item is-active' : 'content-side-item'}
                aria-current={isActive ? 'true' : undefined}
                onClick={() => onSelect(item)}
              >
                <span className="content-side-thumb"><FileText size={16} /></span>
                <span className="content-side-name">{item.name}</span>
                <FileRatingBadge fileId={item.id} inline />
              </button>
            );
          }}
        />
      ) : (
        <ul className="content-playlist-list">
          {visibleItems.map(item => {
            const isActive = active.id === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={isActive ? 'content-side-item is-active' : 'content-side-item'}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => onSelect(item)}
                >
                  <span className="content-side-thumb"><FileText size={16} /></span>
                  <span className="content-side-name">{item.name}</span>
                  <FileRatingBadge fileId={item.id} inline />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {showCollapse && (
        expanded ? (
          <button type="button" className="resource-sidebar-collapse" onClick={() => setExpanded(false)}>
            {t('resources.showLess')} <ChevronUp size={14} />
          </button>
        ) : (
          <button type="button" className="resource-sidebar-collapse" onClick={() => setExpanded(true)}>
            {t('resources.viewAll')} <span className="resource-count-badge">({items.length})</span> <ChevronDown size={14} />
          </button>
        )
      )}
    </div>
  );
}

export function ResourceWatch({ groups, active, onSelect, shareUrl }: ResourceWatchProps) {
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const toolbarTimerRef = useRef<number | null>(null);
  const toolbarHoveredRef = useRef(false);
  const { isFullscreen, toggleFullscreen } = useFullscreen(wrapRef);
  const [sideHeight, setSideHeight] = useState<number | undefined>(undefined);
  const [viewCount, setViewCount] = useState<number | null>(null);
  const [shareCount, setShareCount] = useState<number | null>(null);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [tourReplay, setTourReplay] = useState(0);
  // Dark-reading toggle for the embedded preview: Drive's PDF/doc viewer is
  // always a bright white page, which can be harsh in low light. There's no
  // same-origin access into the iframe's own document to theme it properly,
  // so this applies a CSS filter to the iframe itself instead — the one lever
  // available from outside. Persisted, because a reader who needs it needs it
  // on every file and every visit, not just until the next reload.
  const [inverted, toggleInverted] = usePersistedFlag(PDF_INVERT_STORAGE_KEY);
  // The preview is a cross-origin Drive document that paints nothing at all
  // until its own viewer bundle boots, so the frame reports its own first paint.
  const frame = useFrameLoad(active.id);

  // Build relative link for local study-storage lists so links remain valid across origins.
  const studyHref = (() => {
    try {
      const parsed = new URL(shareUrl);
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      return shareUrl || (typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/resources');
    }
  })();

  useEffect(() => {
    const sync = () => setBookmarked(isBookmarkedAnywhere(active.id));
    sync();
    return subscribeStudyStorage(sync);
  }, [active.id]);

  // Record one view per file load (not per render) — fires whenever the
  // active file's id changes, including the very first file shown. Also
  // fetches the file's persisted share count (without incrementing it) so
  // a previously-shared file's count shows immediately, not only after a
  // fresh share in this session.
  useEffect(() => {
    let cancelled = false;
    // Only the id goes over the wire: the server resolves class/subject/name
    // from the catalogue, because those columns are published in Trending and
    // must not be caller-supplied (GH issue #1).
    recordResourceView({ data: { fileId: active.id } }).then((result) => {
      if (!cancelled) setViewCount(result.count);
    });
    recordRecentlyViewed({
      fileId: active.id,
      fileName: active.name,
      classLabel: getGroupLabel(active.group),
      href: studyHref,
    });
    trackEngagementResourceOpen();
    const stopTimeSession = startResourceTimeSession(active.id);
    setShareCount(null);
    getResourceSharesBatch({ data: { fileIds: [active.id] } }).then((result) => {
      if (!cancelled) setShareCount(result[active.id] ?? 0);
    });
    return () => {
      cancelled = true;
      stopTimeSession();
    };
    // Intentionally keyed on the id alone: re-firing when the surrounding
    // subject page re-renders would double-count the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active.id]);

  const handleShare = () => {
    recordResourceShare({ data: { fileId: active.id } }).then((result) => {
      setShareCount(result.count);
    });
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      // Matching the sidebar height to the preview frame only makes sense in the
      // two-column desktop layout; below the 860px breakpoint the sidebar stacks
      // full-width under the preview, so a leftover inline height/max-height here
      // would squeeze it into a cramped, "zoomed" box instead of its natural size.
      if (window.innerWidth <= 860) {
        setSideHeight(undefined);
        return;
      }
      setSideHeight(el.getBoundingClientRect().height);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, []);

  const clearToolbarTimer = useCallback(() => {
    if (toolbarTimerRef.current !== null) {
      window.clearTimeout(toolbarTimerRef.current);
      toolbarTimerRef.current = null;
    }
  }, []);

  const keepToolbarPinned = bookmarksOpen || shareOpen || frame.isLoading || frame.isSlow;

  const scheduleToolbarHide = useCallback((delayMs: number) => {
    clearToolbarTimer();
    if (keepToolbarPinned || toolbarHoveredRef.current) return;
    toolbarTimerRef.current = window.setTimeout(() => {
      toolbarTimerRef.current = null;
      if (toolbarRef.current?.matches(':hover, :focus-within')) return;
      if (toolbarRef.current?.getAttribute('data-tour-active-target') === 'true') return;
      setToolbarVisible(false);
    }, delayMs);
  }, [clearToolbarTimer, keepToolbarPinned]);

  const wakeToolbar = useCallback((delayMs = TOOLBAR_IDLE_HIDE_MS) => {
    setToolbarVisible(true);
    scheduleToolbarHide(delayMs);
  }, [scheduleToolbarHide]);

  // Synchronize floating toolbar visibility with Google Drive's preview
  // toolbar auto-hide (~2.8s idle fade). Also listens for `window.blur` while
  // focus enters the cross-origin iframe so tapping/clicking inside the PDF
  // wakes both toolbars together.
  useEffect(() => {
    if (keepToolbarPinned) {
      clearToolbarTimer();
      setToolbarVisible(true);
      return;
    }
    wakeToolbar(TOOLBAR_IDLE_HIDE_MS);

    const handleWindowBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement === iframeRef.current) {
          wakeToolbar(TOOLBAR_IDLE_HIDE_MS);
        }
      }, 0);
    };

    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      clearToolbarTimer();
    };
  }, [active.id, keepToolbarPinned, clearToolbarTimer, wakeToolbar]);

  const previewSrc = `https://drive.google.com/file/d/${active.id}/preview`;
  const openSrc = `https://drive.google.com/file/d/${active.id}/view`;
  // Same-origin streaming attachment proxy prevents Android from intercepting
  // `drive.google.com` download links and opening the Google Drive app.
  const downloadSrc = buildResourceDownloadUrl(active.id);

  const formatDate = (value?: string | null) => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    // Same clock as the admin panel — see lib/time-labels.
    return formatDayLabel(value);
  };
  // Drive's createdTime is upload time and modifiedTime is the source file's
  // own last-modified stamp — for bulk-uploaded community content the two
  // frequently disagree (createdTime can land after modifiedTime). Showing
  // the later of the two under a single "Last updated" label avoids the
  // confusing "created after updated" ordering while still surfacing the
  // most recent known activity on the file.
  const lastUpdatedLabel = formatDate(
    [active.modifiedTime, active.createdTime]
      .filter((v): v is string => !!v)
      .sort()
      .at(-1) ?? null
  );
  // `size` arrives as a Drive-style byte string; formatFileSize() switches
  // units the same way the search result cards do, so a 40 KB worksheet reads
  // "40 KB" here instead of the misleading "0.0 MB" an unconditional
  // megabyte conversion produced.
  const sizeBytes = active.size == null ? null : Number(active.size);
  const sizeLabel =
    sizeBytes !== null && Number.isFinite(sizeBytes) ? formatFileSize(sizeBytes) : null;

  return (
    <div className="content-watch resource-watch">
      <div className="content-watch-main">
        <div
          className="content-sandbox-frame resource-pdf-frame"
          ref={wrapRef}
          onPointerEnter={() => wakeToolbar(TOOLBAR_IDLE_HIDE_MS)}
          onPointerMove={() => wakeToolbar(TOOLBAR_IDLE_HIDE_MS)}
          onPointerDown={() => wakeToolbar(TOOLBAR_IDLE_HIDE_MS)}
          onTouchStart={() => wakeToolbar(TOOLBAR_IDLE_HIDE_MS)}
          onPointerLeave={() => scheduleToolbarHide(TOOLBAR_LEAVE_HIDE_MS)}
          onFocusCapture={() => wakeToolbar(TOOLBAR_IDLE_HIDE_MS)}
        >
          <iframe
            ref={iframeRef}
            key={active.id}
            src={previewSrc}
            title={active.name}
            loading="lazy"
            allow="autoplay"
            onLoad={(e) => {
              frame.handleLoad(e);
              wakeToolbar(TOOLBAR_IDLE_HIDE_MS);
            }}
            className={inverted ? 'resource-pdf-inverted' : undefined}
          />
          <FrameStatus
            loading={frame.isLoading}
            slow={frame.isSlow}
            openHref={openSrc}
            openLabel={t('resources.watch.openInDrive')}
          />
          <div
            ref={toolbarRef}
            className={toolbarVisible || keepToolbarPinned ? 'resource-pdf-toolbar' : 'resource-pdf-toolbar is-hidden'}
            data-tour="watch-toolbar"
            onPointerEnter={() => {
              toolbarHoveredRef.current = true;
              clearToolbarTimer();
              setToolbarVisible(true);
            }}
            onPointerLeave={() => {
              toolbarHoveredRef.current = false;
              scheduleToolbarHide(TOOLBAR_IDLE_HIDE_MS);
            }}
          >
            <button
              type="button"
              className={inverted ? 'content-sandbox-fullscreen is-active' : 'content-sandbox-fullscreen'}
              onClick={toggleInverted}
              aria-pressed={inverted}
              aria-label={inverted ? t('resources.watch.darkModeOff') : t('resources.watch.darkModeOn')}
              title={inverted ? t('resources.watch.darkModeOff') : t('resources.watch.darkModeOn')}
            >
              <Contrast size={16} />
            </button>
            <button type="button" className="content-sandbox-fullscreen" onClick={toggleFullscreen} aria-label={isFullscreen ? t('resources.watch.exitFullscreen') : t('resources.watch.fullscreen')} title={isFullscreen ? t('resources.watch.exitFullscreen') : t('resources.watch.fullscreen')}>
              {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
            <a className="content-sandbox-fullscreen" href={downloadSrc} download={active.name} aria-label={t('resources.watch.download')} title={t('resources.watch.download')}>
              <Download size={16} />
            </a>
            <button
              type="button"
              className={bookmarked ? 'content-sandbox-fullscreen is-active' : 'content-sandbox-fullscreen'}
              onClick={() => setBookmarksOpen(true)}
              aria-label={bookmarked ? 'Saved in bookmarks' : 'Save to bookmarks'}
              title={bookmarked ? 'Saved in bookmarks' : 'Save to bookmarks'}
            >
              <Bookmark size={16} fill={bookmarked ? 'currentColor' : 'none'} />
            </button>
            <ShareWidget compact url={shareUrl} title={active.name} onShare={handleShare} onOpenChange={setShareOpen} />
          </div>
        </div>
        <h2 className="content-watch-title">{active.name}</h2>
        <p className="content-watch-kind">{getGroupLabel(active.group)}</p>
        {(lastUpdatedLabel || sizeLabel || viewCount !== null || shareCount !== null) && (
          <div className="resource-watch-meta" data-tour="watch-meta">
            {lastUpdatedLabel && (
              <span className="resource-watch-meta-item">
                <span className="resource-watch-meta-label">{t('resources.watch.lastUpdated')}:</span> {lastUpdatedLabel}
              </span>
            )}
            {sizeLabel && (
              <span className="resource-watch-meta-item">
                <span className="resource-watch-meta-label">{t('resources.watch.size')}:</span> {sizeLabel}
              </span>
            )}
            {viewCount !== null && (
              <span className="resource-watch-meta-item resource-watch-meta-stat">
                <Eye size={13} /> {viewCount.toLocaleString()} {viewCount === 1 ? t('resources.watch.view') : t('resources.watch.views')}
              </span>
            )}
            {shareCount !== null && shareCount > 0 && (
              <span className="resource-watch-meta-item resource-watch-meta-stat">
                <Share2 size={13} /> {shareCount.toLocaleString()} {shareCount === 1 ? t('resources.watch.share') : t('resources.watch.shares')}
              </span>
            )}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2" data-tour="watch-actions">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:border-[var(--amber-ink)]/45 hover:text-[var(--amber-ink)]"
            >
              <Flag size={13} />
              Report an issue
            </button>
          </div>
          <OnboardingTourTrigger onClick={() => setTourReplay(n => n + 1)} className="h-8 px-2.5 text-xs" />
        </div>
        <div data-tour="watch-ratings">
          <ResourceRatingControl key={active.id} fileId={active.id} />
        </div>
        <div data-tour="watch-comments">
          <ResourceCommentsControl key={`${active.id}-comments`} fileId={active.id} />
        </div>
      </div>

      <aside
        className="content-watch-side"
        data-tour="watch-sidebar"
        aria-label={t('resources.watch.fileList')}
        style={sideHeight ? { height: sideHeight, maxHeight: sideHeight } : undefined}
      >
        {groups.map(section => (
          <SidebarSection key={section.group} group={section.group} items={section.items} active={active} onSelect={onSelect} />
        ))}
      </aside>

      <BookmarksPanel
        open={bookmarksOpen}
        onOpenChange={setBookmarksOpen}
        activeItem={{
          fileId: active.id,
          fileName: active.name,
          classLabel: getGroupLabel(active.group),
          href: studyHref,
        }}
      />
      <ReportIssueModal
        open={reportOpen}
        onOpenChange={setReportOpen}
        fileId={active.id}
        fileName={active.name}
        classLabel={getGroupLabel(active.group)}
      />
      <OnboardingTour tourId="watch" steps={WATCH_TOUR_STEPS} replaySignal={tourReplay} />
    </div>
  );
}

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, FileText, Flag, Image as ImageIcon, Loader2, MessageSquare, Share2, Sparkles, Star } from 'lucide-react';
import { dispatchOpenFlikyChat } from '@/lib/active-pdf-context';
import { useFullscreen } from '@/hooks/use-fullscreen';
import { usePersistedFlag } from '@/hooks/use-persisted-flag';
import { useI18n } from '@/lib/i18n';
import { resolveReaderKind } from '@/lib/document-reader';
import { getFileKind, getGroupLabel, type ResourceItem } from '@/lib/resources-data';
import { VirtualFileGrid } from '@/components/lambda-prep/virtual-file-grid';
import { PdfReader } from '@/components/lambda-prep/pdf-reader';
import { PdfFallbackView } from '@/components/lambda-prep/pdf-reader-overlays';
import { ImageReader } from '@/components/lambda-prep/image-reader';

const DocxReader = lazy(() =>
  import('@/components/lambda-prep/docx-reader').then((m) => ({ default: m.DocxReader })),
);
const PptxReader = lazy(() =>
  import('@/components/lambda-prep/pptx-reader').then((m) => ({ default: m.PptxReader })),
);
const SpreadsheetReader = lazy(() =>
  import('@/components/lambda-prep/spreadsheet-reader').then((m) => ({ default: m.SpreadsheetReader })),
);
const TextReader = lazy(() =>
  import('@/components/lambda-prep/text-reader').then((m) => ({ default: m.TextReader })),
);
const UnsupportedFileFallback = lazy(() =>
  import('@/components/lambda-prep/unsupported-file-fallback').then((m) => ({ default: m.UnsupportedFileFallback })),
);
import { CacheSourceBadge } from '@/components/lambda-prep/cache-source-badge';
import { DuplicateFileBadge } from '@/components/lambda-prep/duplicate-file-badge';
import { OfflineDownloadButton } from '@/components/lambda-prep/offline-download-button';
import { ShareWidget } from '@/components/lambda-prep/share-widget';
import { buildResourceDownloadUrl } from '@/lib/download-url';
import type { InkDocumentMap } from '@/lib/pdf-viewer';
import type { PdfCacheSource } from '@/lib/pdf-range-transport';
import { ResourceRatingControl } from '@/components/lambda-prep/resource-rating';
import { FileRatingBadge } from '@/components/lambda-prep/file-rating-badge';
import { ResourceCommentsControl } from '@/components/lambda-prep/resource-comments';
import { BookmarksPanel } from '@/components/lambda-prep/bookmarks-panel';
import { ReportIssueModal } from '@/components/lambda-prep/report-issue-modal';
import { getResourceWatchBundle, type ResourceWatchBundle } from '@/lib/resource-watch-bundle-server';
import { getVoterId } from '@/lib/voter-id';
import { logDevEvent } from '@/lib/dev-console';
import { formatDayLabel } from '@/lib/time-labels';
import { recordResourceShare } from '@/lib/shares-server';
import { startResourceTimeSession, trackEngagementResourceOpen } from '@/lib/engagement-tracker';
import { isBookmarkedAnywhere, recordRecentlyViewed, subscribeStudyStorage } from '@/lib/study-storage';
import { formatFileSize } from '@/lib/format';
import { PDF_INVERT_STORAGE_KEY } from '@/lib/viewer-preferences';
import { OnboardingTour, OnboardingTourTrigger } from '@/components/lambda-prep/onboarding-tour';
import { WATCH_TOUR_STEPS } from '@/components/lambda-prep/onboarding-steps';
import { PaperStatusToggle } from '@/components/lambda-prep/paper-status-toggle';
import { fetchPreviewStats, readCachedStats, type PreviewStats } from '@/components/lambda-prep/pdf-card-hover-preview';
import { formatCompactCount } from '@/lib/pdf-hover-preview';
import { formatResourceDisplayName } from '@/lib/resource-display';
import { playPopSound } from '@/lib/ui-sounds';

interface ResourceWatchProps {
  /** Items grouped by their original folder/section name, in display order. */
  groups: Array<{ group: string; items: ResourceItem[] }>;
  active: ResourceItem;
  onSelect: (item: ResourceItem) => void;
  /** Fully-qualified, directly-shareable URL for the active file (includes
   * the `?file=<driveId>` deep-link param), used by the share popup. */
  shareUrl: string;
  /** Active subject name — stripped from displayed sidebar filenames only. */
  subject?: string | null;
}

const SIDEBAR_CAP = 6;

function SidebarShareIconButton({ title, url }: { title: string; url: string }) {
  const [copied, setCopied] = useState(false);
  const handleShare = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        // Fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };
  return (
    <button
      type="button"
      className={`content-side-mini-btn${copied ? ' is-copied' : ''}`}
      onClick={e => void handleShare(e)}
      title={copied ? 'Copied!' : 'Share'}
      aria-label={copied ? 'Link copied' : `Share ${title}`}
    >
      {copied ? <Check size={12} strokeWidth={2.5} /> : <Share2 size={12} strokeWidth={2.2} />}
    </button>
  );
}

function buildSidebarItemUrl(shareUrl: string, item: ResourceItem): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://lambdaprep.local';
    const url = new URL(shareUrl, base);
    if (item.md5Checksum) {
      url.searchParams.set('md5', item.md5Checksum);
      url.searchParams.delete('file');
    } else {
      url.searchParams.set('file', item.id);
      url.searchParams.delete('md5');
    }
    return url.origin === base && typeof window === 'undefined'
      ? `${url.pathname}${url.search}`
      : url.toString();
  } catch {
    return item.md5Checksum
      ? `/resources?md5=${encodeURIComponent(item.md5Checksum)}`
      : `/resources?file=${encodeURIComponent(item.id)}`;
  }
}

function SidebarRow({
  item,
  isActive,
  isItemImage,
  itemHref,
  itemSizeLabel,
  metaLabel,
  displayName,
  onSelect,
}: {
  item: ResourceItem;
  isActive: boolean;
  isItemImage: boolean;
  itemHref: string;
  itemSizeLabel: string;
  metaLabel: string;
  displayName: string;
  onSelect: (item: ResourceItem) => void;
}) {
  const [stats, setStats] = useState<PreviewStats | null>(() => readCachedStats(item.id));
  const [loading, setLoading] = useState(false);

  const ensureStats = () => {
    const cached = readCachedStats(item.id);
    if (cached) {
      setStats(cached);
      return;
    }
    if (loading) return;
    setLoading(true);
    void fetchPreviewStats(item.id)
      .then((res) => setStats(res))
      .finally(() => setLoading(false));
  };

  const viewsText = loading ? '…' : stats?.views != null ? formatCompactCount(stats.views) : '—';
  const commentsText = loading ? '…' : stats?.comments != null ? formatCompactCount(stats.comments) : '—';
  const ratingText = loading
    ? '…'
    : stats && stats.ratingAvg !== null && stats.ratingCount > 0
      ? stats.ratingAvg.toFixed(1)
      : '—';

  return (
    <li className="content-side-item-wrap">
      <div
        role="button"
        tabIndex={0}
        className={isActive ? 'content-side-item is-active is-expandable' : 'content-side-item is-expandable'}
        aria-current={isActive ? 'true' : undefined}
        onClick={() => onSelect(item)}
        onPointerEnter={ensureStats}
        onFocus={ensureStats}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(item);
          }
        }}
      >
        <div className="content-side-item-main">
          <span className="content-side-thumb">{isItemImage ? <ImageIcon size={16} /> : <FileText size={16} />}</span>
          <span className="content-side-name" title={item.name}>{displayName}</span>
          <FileRatingBadge fileId={item.id} inline />
          <PaperStatusToggle fileId={item.id} fileName={item.name} compact />
        </div>
        {/* Smoothly expands downward in place on hover without widening the sidebar */}
        <div className="content-side-expand">
          <div className="content-side-expand-inner">
            <div className="content-side-expand-stats">
              <span className="content-side-expand-stat" title="Views">
                <Eye size={11} strokeWidth={2.2} />
                <span>{viewsText}</span>
              </span>
              <span className="content-side-expand-stat" title="Comments">
                <MessageSquare size={11} strokeWidth={2.2} />
                <span>{commentsText}</span>
              </span>
              <span className="content-side-expand-stat is-rating" title="Rating">
                <Star size={11} strokeWidth={2.2} />
                <span>{ratingText}</span>
              </span>
              {itemSizeLabel && <span className="content-side-expand-size">{itemSizeLabel}</span>}
              {!itemSizeLabel && <span className="content-side-expand-size">{metaLabel}</span>}
            </div>
            <span className="content-side-expand-actions">
              <SidebarShareIconButton title={item.name} url={itemHref} />
              <a
                href={itemHref}
                target="_blank"
                rel="noopener noreferrer"
                className="content-side-mini-btn"
                data-tooltip="Open this file in a new tab"
                aria-label={`Open ${item.name} in new tab`}
                onClick={(e) => e.stopPropagation()}
              >
                <ArrowUpRight size={13} strokeWidth={2.4} />
              </a>
            </span>
          </div>
        </div>
      </div>
    </li>
  );
}

function SidebarSection({
  group,
  items,
  active,
  onSelect,
  shareUrl,
  subject,
}: {
  group: string;
  items: ResourceItem[];
  active: ResourceItem;
  onSelect: (item: ResourceItem) => void;
  shareUrl: string;
  subject?: string | null;
}) {
  const { t } = useI18n();
  const isGeneral = group.toLowerCase() === 'general';
  const activeIndex = items.findIndex(item => item.id === active.id);
  const [expanded, setExpanded] = useState(isGeneral || activeIndex >= SIDEBAR_CAP);
  const listRef = useRef<HTMLUListElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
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

  // Auto-expand when active file moves into a collapsed tail item on desktop.
  useEffect(() => {
    if (activeIndex >= SIDEBAR_CAP && !expanded) {
      setExpanded(true);
    }
  }, [activeIndex, expanded]);

  const showCollapse = !isGeneral && !isMobile && items.length > SIDEBAR_CAP;
  const visibleItems = showCollapse && !expanded ? items.slice(0, SIDEBAR_CAP) : items;
  const shouldVirtualize = !isMobile && expanded && visibleItems.length > 80;

  const updateScrollEdges = useCallback(() => {
    const el = listRef.current;
    if (!el || !isMobile) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, [isMobile]);

  useEffect(() => {
    updateScrollEdges();
    const el = listRef.current;
    if (!el || !isMobile) return;
    el.addEventListener('scroll', updateScrollEdges, { passive: true });
    window.addEventListener('resize', updateScrollEdges);
    return () => {
      el.removeEventListener('scroll', updateScrollEdges);
      window.removeEventListener('resize', updateScrollEdges);
    };
  }, [isMobile, updateScrollEdges, visibleItems.length]);

  // Keep the active item comfortably scrolled into view inside its own container.
  useEffect(() => {
    if (activeIndex < 0 || shouldVirtualize) return;
    const listEl = listRef.current;
    if (!listEl) return;
    const target = listEl.querySelector<HTMLElement>('[aria-current="true"]');
    if (!target) return;
    if (isMobile) {
      const targetLeft = target.offsetLeft - (listEl.clientWidth - target.clientWidth) / 2;
      listEl.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
      return;
    }
    const scrollParent = listEl.closest<HTMLElement>('.content-watch-side');
    if (!scrollParent) return;
    const parentRect = scrollParent.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const topPad = 48;
    const bottomPad = 16;
    if (targetRect.top < parentRect.top + topPad) {
      scrollParent.scrollTo({
        top: Math.max(0, scrollParent.scrollTop + (targetRect.top - parentRect.top) - topPad),
        behavior: 'smooth',
      });
    } else if (targetRect.bottom > parentRect.bottom - bottomPad) {
      scrollParent.scrollTo({
        top: scrollParent.scrollTop + (targetRect.bottom - parentRect.bottom) + bottomPad,
        behavior: 'smooth',
      });
    }
  }, [active.id, activeIndex, isMobile, shouldVirtualize, expanded]);

  const nudgeStrip = (direction: -1 | 1) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(180, el.clientWidth * 0.72), behavior: 'smooth' });
  };

  return (
    <div className={`content-playlist-section${isGeneral ? ' resource-sidebar-editors-choice' : ''}`}>
      <div className="content-playlist-head">
        <h3>
          <span className="content-playlist-icon"><FileText size={15} /></span>
          <span className="content-playlist-title-text">{getGroupLabel(group)}</span>
          <span className="resource-count-badge">({items.length})</span>
        </h3>
        {isMobile && items.length > 1 && (
          <div className="content-playlist-mobile-meta">
            {activeIndex >= 0 && (
              <span className="content-playlist-index" aria-label={`Item ${activeIndex + 1} of ${items.length}`}>
                {activeIndex + 1} / {items.length}
              </span>
            )}
            <div className="content-playlist-nudges">
              <button
                type="button"
                className="content-playlist-nudge-btn"
                onClick={() => nudgeStrip(-1)}
                disabled={!canScrollLeft}
                aria-label="Scroll files left"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="content-playlist-nudge-btn"
                onClick={() => nudgeStrip(1)}
                disabled={!canScrollRight}
                aria-label="Scroll files right"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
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
            const kind = getFileKind(item.name);
            const isItemImage = kind === 'image' || item.mimeType?.startsWith('image/');
            const itemHref = buildSidebarItemUrl(shareUrl, item);
            const itemSizeLabel = formatFileSize(item.size == null ? null : Number(item.size)) ?? '';
            const tone = isItemImage ? 'purple' : kind === 'xlsx' ? 'green' : kind === 'docx' ? 'blue' : kind === 'pptx' ? 'amber' : 'rose';
            const displayName = formatResourceDisplayName(item.name, subject);
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                className={isActive ? 'content-side-item is-active' : 'content-side-item'}
                aria-current={isActive ? 'true' : undefined}
                onClick={() => onSelect(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(item);
                  }
                }}
                data-pdf-preview-id={item.id}
                data-pdf-preview-name={item.name}
                data-pdf-preview-kind={isItemImage ? 'image' : kind}
                data-pdf-preview-size={itemSizeLabel}
                data-pdf-preview-meta={isItemImage ? 'Image' : kind.toUpperCase()}
                data-pdf-preview-context={getGroupLabel(group)}
                data-pdf-preview-tone={tone}
                data-pdf-preview-href={itemHref}
                data-pdf-preview-share-url={itemHref}
              >
                <span className="content-side-thumb">
                  {isItemImage ? <ImageIcon size={16} /> : <FileText size={16} />}
                </span>
                <span className="content-side-name" title={item.name}>{displayName}</span>
                <FileRatingBadge fileId={item.id} inline />
                <PaperStatusToggle fileId={item.id} fileName={item.name} compact />
              </div>
            );
          }}
        />
      ) : (
        <ul ref={listRef} className="content-playlist-list">
          {visibleItems.map(item => {
            const isActive = active.id === item.id;
            const kind = getFileKind(item.name);
            const isItemImage = kind === 'image' || Boolean(item.mimeType?.startsWith('image/'));
            const itemHref = buildSidebarItemUrl(shareUrl, item);
            const itemSizeLabel = formatFileSize(item.size == null ? null : Number(item.size)) ?? '';
            const metaLabel = isItemImage ? 'Image' : kind.toUpperCase();
            const displayName = formatResourceDisplayName(item.name, subject);
            return (
              <SidebarRow
                key={item.id}
                item={item}
                isActive={isActive}
                isItemImage={isItemImage}
                itemHref={itemHref}
                itemSizeLabel={itemSizeLabel}
                metaLabel={metaLabel}
                displayName={displayName}
                onSelect={onSelect}
              />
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

export function ResourceWatch({ groups, active, onSelect, shareUrl, subject }: ResourceWatchProps) {
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(wrapRef);
  const [sideHeight, setSideHeight] = useState<number | undefined>(undefined);
  const [viewCount, setViewCount] = useState<number | null>(null);
  const [shareCount, setShareCount] = useState<number | null>(null);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [cacheSource, setCacheSource] = useState<PdfCacheSource | null>(null);
  const [edgeColo, setEdgeColo] = useState<string | null>(null);
  const [inkDoc, setInkDoc] = useState<InkDocumentMap>({});
  const [totalStrokeCount, setTotalStrokeCount] = useState(0);
  const [isViewerReady, setIsViewerReady] = useState(false);
  const [tourReplay, setTourReplay] = useState(0);
  const [fallbackState, setFallbackState] = useState<{ fileId: string; reason: string | null } | null>(null);
  const [manualRetryNonce, setManualRetryNonce] = useState(0);
  const imageExportRef = useRef<(() => Promise<void>) | null>(null);
  const readerKind = resolveReaderKind(active.name, active.mimeType);
  const isImage = readerKind === 'image';
  // Persisted dark-reading toggle: applies soft luminance inversion to the
  // PDF/image canvas only (never to the chrome toolbar or user ink strokes).
  const [inverted, toggleInverted] = usePersistedFlag(PDF_INVERT_STORAGE_KEY);

  const inlineUrl = useMemo(
    () => buildResourceDownloadUrl(active.id, 'inline', active.md5Checksum),
    [active.id, active.md5Checksum],
  );
  const downloadUrl = useMemo(
    () => buildResourceDownloadUrl(active.id, 'attachment', active.md5Checksum),
    [active.id, active.md5Checksum],
  );

  const handleInkDocChange = useCallback((nextDoc: InkDocumentMap, nextCount: number) => {
    setInkDoc(nextDoc);
    setTotalStrokeCount(nextCount);
  }, []);

  useEffect(() => {
    setCacheSource(null);
    setEdgeColo(null);
    setInkDoc({});
    setTotalStrokeCount(0);
    setFallbackState(null);
    setIsViewerReady(false);
  }, [active.id]);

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

  // Prefix the site title and og:title with the open PDF name so browser
  // history entries are easy to scan and sort.
  const baseHeadTitlesRef = useRef<{ title: string; ogTitle: string | null } | null>(null);
  useEffect(() => {
    const ogMeta = document.querySelector<HTMLMetaElement>('meta[property="og:title"]');
    if (!baseHeadTitlesRef.current) {
      baseHeadTitlesRef.current = {
        title: document.title,
        ogTitle: ogMeta?.getAttribute('content') ?? null,
      };
    }
    const base = baseHeadTitlesRef.current;
    const cleanName = active.name.trim();
    if (cleanName) {
      document.title = base.title ? `${cleanName} | ${base.title}` : cleanName;
      if (ogMeta) {
        const ogBase = base.ogTitle ?? base.title;
        ogMeta.setAttribute('content', ogBase ? `${cleanName} | ${ogBase}` : cleanName);
      }
    }
  }, [active.name]);

  useEffect(() => {
    return () => {
      const base = baseHeadTitlesRef.current;
      if (!base) return;
      document.title = base.title;
      const ogMeta = document.querySelector<HTMLMetaElement>('meta[property="og:title"]');
      if (ogMeta && base.ogTitle !== null) {
        ogMeta.setAttribute('content', base.ogTitle);
      }
    };
  }, []);

  const [watchBundle, setWatchBundle] = useState<{
    fileId: string;
    data: ResourceWatchBundle;
  } | null>(null);

  // Record one view per file load (not per render) and fetch ratings, shares,
  // bookmarks, and comments in a single bundled RPC request.
  useEffect(() => {
    let cancelled = false;
    const viewSessionKey = `lp.viewed:${active.id}`;
    let alreadyCountedInTab = false;
    try {
      alreadyCountedInTab = window.sessionStorage.getItem(viewSessionKey) === '1';
      if (!alreadyCountedInTab) window.sessionStorage.setItem(viewSessionKey, '1');
    } catch {
      alreadyCountedInTab = false;
    }
    setShareCount(null);
    setWatchBundle(null);
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    getResourceWatchBundle({
      data: {
        fileId: active.id,
        voterId: getVoterId(),
        recordView: !alreadyCountedInTab,
      },
    })
      .then((bundle) => {
        if (cancelled) return;
        setWatchBundle({ fileId: active.id, data: bundle });
        setViewCount(bundle.views);
        setShareCount(bundle.shares);
        const elapsedMs = Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt,
        );
        logDevEvent('cache', 'Loaded resource-watch bundle', {
          detail: `${bundle.views} views · ${bundle.comments.length} comments · ${elapsedMs}ms`,
          verboseOnly: true,
          meta: {
            recordView: !alreadyCountedInTab,
            ratingCount: bundle.rating.count,
            shares: bundle.shares,
            saves: bundle.bookmarks.saves,
            elapsedMs,
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setShareCount(0);
          setWatchBundle({
            fileId: active.id,
            data: {
              views: 0,
              rating: { average: null, count: 0, myRating: null },
              shares: 0,
              bookmarks: { saves: 0, unsaves: 0 },
              comments: [],
              commentsOk: false,
            },
          });
        }
      });
    recordRecentlyViewed({
      fileId: active.id,
      fileName: active.name,
      classLabel: getGroupLabel(active.group),
      href: studyHref,
    });
    trackEngagementResourceOpen();
    const stopTimeSession = startResourceTimeSession(active.id);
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
        <div className="content-sandbox-frame resource-pdf-frame" ref={wrapRef}>
          {(() => {
            const commonLabels = {
              darkModeOn: t('resources.watch.darkModeOn'),
              darkModeOff: t('resources.watch.darkModeOff'),
              fullscreen: t('resources.watch.fullscreen'),
              exitFullscreen: t('resources.watch.exitFullscreen'),
              download: t('resources.watch.download'),
            };
            const commonDocProps = {
              fileId: active.id,
              title: active.name,
              mimeType: active.mimeType,
              fileSizeBytes: sizeBytes,
              md5Checksum: active.md5Checksum,
              createdTime: active.createdTime,
              modifiedTime: active.modifiedTime,
              inverted,
              onToggleInverted: toggleInverted,
              isFullscreen,
              onToggleFullscreen: toggleFullscreen,
              onCacheSourceChange: (src: PdfCacheSource, colo?: string | null) => {
                setCacheSource(src);
                if (colo !== undefined) setEdgeColo(colo);
              },
              onInkDocChange: handleInkDocChange,
              onQuotaFallback: (reason?: string) => {
                setCacheSource(null);
                setEdgeColo(null);
                setFallbackState({
                  fileId: active.id,
                  reason: reason ?? "Server daily quota reached, so we're showing the Google Drive preview instead.",
                });
              },
              labels: commonLabels,
              onReadyChange: (ready: boolean) => setIsViewerReady(ready),
            };
            if (fallbackState && fallbackState.fileId === active.id) {
              return (
                <PdfFallbackView
                  fileId={active.id}
                  title={active.name}
                  loadError={fallbackState.reason}
                  downloadSrc={downloadUrl}
                  downloadLabel={commonLabels.download}
                  inverted={inverted}
                  onRetry={() => {
                    setFallbackState(null);
                    setManualRetryNonce((n) => n + 1);
                  }}
                />
              );
            }
            const lazyFallback = (
              <div className="pdf-reader-shell lp-doc-reader-shell">
                <div className="pdf-frame-loading" role="status">
                  <Loader2 size={22} className="animate-spin" aria-hidden="true" />
                  <span>Loading viewer…</span>
                </div>
              </div>
            );

            if (readerKind === 'image') {
              return (
                <ImageReader
                  key={`${active.id}-${manualRetryNonce}`}
                  {...commonDocProps}
                  exportAnnotatedRef={imageExportRef}
                />
              );
            }
            if (readerKind === 'docx') {
              return (
                <Suspense fallback={lazyFallback}>
                  <DocxReader key={`${active.id}-${manualRetryNonce}`} {...commonDocProps} />
                </Suspense>
              );
            }
            if (readerKind === 'pptx') {
              return (
                <Suspense fallback={lazyFallback}>
                  <PptxReader key={`${active.id}-${manualRetryNonce}`} {...commonDocProps} />
                </Suspense>
              );
            }
            if (readerKind === 'spreadsheet') {
              return (
                <Suspense fallback={lazyFallback}>
                  <SpreadsheetReader key={`${active.id}-${manualRetryNonce}`} {...commonDocProps} />
                </Suspense>
              );
            }
            if (readerKind === 'text') {
              return (
                <Suspense fallback={lazyFallback}>
                  <TextReader key={`${active.id}-${manualRetryNonce}`} {...commonDocProps} />
                </Suspense>
              );
            }
            if (readerKind === 'legacy' || readerKind === 'unsupported') {
              return (
                <Suspense fallback={lazyFallback}>
                  <UnsupportedFileFallback {...commonDocProps} />
                </Suspense>
              );
            }
            return (
              <PdfReader
                fileId={active.id}
                title={active.name}
                fileSizeBytes={sizeBytes}
                md5Checksum={active.md5Checksum}
                createdTime={active.createdTime}
                modifiedTime={active.modifiedTime}
                inverted={inverted}
                onToggleInverted={toggleInverted}
                isFullscreen={isFullscreen}
                onToggleFullscreen={toggleFullscreen}
                onCacheSourceChange={(src, colo) => {
                  setCacheSource(src);
                  if (colo !== undefined) setEdgeColo(colo);
                }}
                onInkDocChange={handleInkDocChange}
                onReadyChange={(ready) => setIsViewerReady(ready)}
                labels={commonLabels}
              />
            );
          })()}
        </div>
        <div className="content-watch-title-row">
          <h2 className="content-watch-title">{active.name}</h2>
          <CacheSourceBadge source={cacheSource} edgeColo={edgeColo} />
          <DuplicateFileBadge fileId={active.id} />
        </div>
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
        {/* Primary actions: Save offline / Download, Bookmark, and Share (no boxed strip) */}
        <div
          className="resource-watch-primary-strip"
          aria-label="Save, bookmark, and share"
          data-testid="resource-primary-action-strip"
          data-tour="watch-primary-actions"
        >
          <OfflineDownloadButton
            fileId={active.id}
            title={active.name}
            inlineUrl={inlineUrl}
            downloadUrl={downloadUrl}
            mimeType={active.mimeType}
            isImage={isImage}
            md5Checksum={active.md5Checksum}
            sizeBytes={sizeBytes}
            classLabel={getGroupLabel(active.group)}
            href={studyHref}
            inkDoc={inkDoc}
            totalStrokeCount={totalStrokeCount}
            onDownloadAnnotated={
              isImage
                ? async () => {
                    await imageExportRef.current?.();
                  }
                : undefined
            }
          />
          <div className="lp-bookmark-anchor">
            <button
              type="button"
              onClick={() => {
                playPopSound('soft');
                setBookmarksOpen(prev => !prev);
              }}
              className={`resource-watch-action-btn is-bookmark${bookmarked ? ' is-bookmarked' : ''}${bookmarksOpen ? ' is-open' : ''}`}
              aria-pressed={bookmarked}
              aria-expanded={bookmarksOpen}
            >
              <Bookmark size={14} fill={bookmarked ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>{bookmarked ? 'Bookmarked' : 'Bookmark'}</span>
            </button>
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
          </div>
          <ShareWidget
            url={shareUrl}
            title={active.name}
            classLabel={getGroupLabel(active.group)}
            onShare={handleShare}
          />
          <button
            type="button"
            onClick={() => {
              playPopSound('soft');
              dispatchOpenFlikyChat({ importActivePdf: true });
            }}
            className="resource-watch-action-btn is-ask-fliky"
            title="Import this file into Fliky"
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Ask Fliky</span>
          </button>
        </div>
        <div data-tour="watch-ratings">
          <ResourceRatingControl
            key={active.id}
            fileId={active.id}
            initialSummary={watchBundle?.fileId === active.id ? watchBundle.data.rating : null}
            skipInitialFetch
          />
        </div>
        <div data-tour="watch-comments">
          <ResourceCommentsControl
            key={`${active.id}-comments`}
            fileId={active.id}
            initialComments={watchBundle?.fileId === active.id ? watchBundle.data.comments : null}
            initialCommentsLoaded={watchBundle?.fileId === active.id}
            skipInitialFetch
          />
        </div>
        {/* Report an issue and Guide placed below comments */}
        <div className="resource-watch-utility-strip" data-testid="resource-utility-action-strip">
          <div className="flex flex-wrap items-center gap-2" data-tour="watch-actions">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="resource-watch-action-btn is-report"
            >
              <Flag size={14} aria-hidden="true" />
              <span>Report an issue</span>
            </button>
          </div>
          <OnboardingTourTrigger onClick={() => setTourReplay(n => n + 1)} className="resource-watch-action-btn" />
        </div>
      </div>

      <aside
        className="content-watch-side"
        data-tour="watch-sidebar"
        aria-label={t('resources.watch.fileList')}
        style={sideHeight ? { height: sideHeight, maxHeight: sideHeight } : undefined}
      >
        {groups.map(section => (
          <SidebarSection key={section.group} group={section.group} items={section.items} active={active} onSelect={onSelect} shareUrl={shareUrl} subject={subject} />
        ))}
      </aside>

      <ReportIssueModal
        open={reportOpen}
        onOpenChange={setReportOpen}
        fileId={active.id}
        fileName={active.name}
        classLabel={getGroupLabel(active.group)}
      />
      <OnboardingTour tourId="watch" steps={WATCH_TOUR_STEPS} replaySignal={tourReplay} ready={isViewerReady} />
    </div>
  );
}

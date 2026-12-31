import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouterState } from '@tanstack/react-router';
import {
  ArrowUpRight,
  Check,
  Eye,
  File,
  FileDown,
  FileImage,
  FileSpreadsheet,
  FileText,
  HardDrive,
  MessageSquare,
  Share2,
  Star,
  Trash2,
} from 'lucide-react';
import { getResourceViewCount } from '@/lib/views-server';
import { listResourceComments } from '@/lib/comments-server';
import { getResourceRating } from '@/lib/ratings-server';
import {
  PDF_HOVER_PREVIEW_DELAY_MS,
  PDF_HOVER_PREVIEW_STATS_TTL_MS,
  formatCompactCount,
  type HoverCardRect,
} from '@/lib/pdf-hover-preview';
import { computeTouchingPopoutRect } from '@/lib/resource-display';
import { PaperStatusToggle } from '@/components/lambda-prep/paper-status-toggle';

interface PreviewTarget {
  id: string;
  name: string;
  kind: string;
  size: string;
  meta: string;
  context: string;
  tone: string;
  href: string;
  shareUrl: string;
  rect: HoverCardRect;
  gapX: number;
  gapY: number;
  hasDownload: boolean;
  hasDelete: boolean;
  deleteLabel: string;
  hasCustomOpen: boolean;
}

export interface PreviewStats {
  views: number | null;
  comments: number | null;
  ratingAvg: number | null;
  ratingCount: number;
}

interface CachedStats {
  data: PreviewStats;
  expiresAt: number;
}

const CLOSE_DELAY_MS = 80;
const CLOSE_ANIM_MS = 220;

const statsCache = new Map<string, CachedStats>();
const inFlightStats = new Map<string, Promise<PreviewStats>>();

export function readCachedStats(fileId: string): PreviewStats | null {
  const entry = statsCache.get(fileId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    statsCache.delete(fileId);
    return null;
  }
  return entry.data;
}

export function fetchPreviewStats(fileId: string): Promise<PreviewStats> {
  const cached = readCachedStats(fileId);
  if (cached) return Promise.resolve(cached);
  const existing = inFlightStats.get(fileId);
  if (existing) return existing;

  const promise = Promise.allSettled([
    getResourceViewCount({ data: { fileId } }),
    listResourceComments({ data: { fileId } }),
    getResourceRating({ data: { fileId } }),
  ])
    .then(([viewsRes, commentsRes, ratingRes]): PreviewStats => {
      const views =
        viewsRes.status === 'fulfilled' && Number.isFinite(viewsRes.value?.count)
          ? Number(viewsRes.value.count)
          : null;
      const comments =
        commentsRes.status === 'fulfilled' && commentsRes.value?.ok
          ? commentsRes.value.comments.length
          : null;
      const ratingAvg =
        ratingRes.status === 'fulfilled' &&
        ratingRes.value?.average !== null &&
        Number.isFinite(ratingRes.value?.average)
          ? Number(ratingRes.value.average)
          : null;
      const ratingCount =
        ratingRes.status === 'fulfilled' && Number.isFinite(ratingRes.value?.count)
          ? Number(ratingRes.value.count)
          : 0;

      const data: PreviewStats = { views, comments, ratingAvg, ratingCount };
      statsCache.set(fileId, {
        data,
        expiresAt: Date.now() + PDF_HOVER_PREVIEW_STATS_TTL_MS,
      });
      return data;
    })
    .finally(() => {
      inFlightStats.delete(fileId);
    });

  inFlightStats.set(fileId, promise);
  return promise;
}

function isFineHoverDesktop(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function resolveRedirectHref(card: HTMLElement, id: string): string {
  const explicit = card.dataset['pdfPreviewHref'];
  if (explicit) return explicit;
  const anchorHref = card.getAttribute('href');
  if (anchorHref) return anchorHref;
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
}

function resolveAbsoluteShareUrl(raw: string): string {
  if (typeof window === 'undefined') return raw;
  try {
    return new URL(raw, window.location.origin).toString();
  } catch {
    return raw;
  }
}

function measureSurroundingGap(card: HTMLElement): { gapX: number; gapY: number } {
  const fallback = 14;
  if (typeof window === 'undefined') return { gapX: fallback, gapY: fallback };
  const grid = card.closest('.resource-file-grid, .resource-editor-grid, .resource-file-grid-virtual, [data-testid="offline-pdf-list"], [data-testid="offline-recent-pdf-list"]') as HTMLElement | null;
  if (grid) {
    const cs = window.getComputedStyle(grid);
    const colGap = parseFloat(cs.columnGap);
    const rowGap = parseFloat(cs.rowGap);
    if (Number.isFinite(colGap) && colGap > 0 && Number.isFinite(rowGap) && rowGap > 0) {
      return { gapX: colGap, gapY: rowGap };
    }
  }
  // Fallback: inspect sibling card rects inside the same row/column
  const r = card.getBoundingClientRect();
  const scope = card.parentElement?.parentElement ?? grid;
  if (scope) {
    let minDx = Infinity;
    let minDy = Infinity;
    const cards = scope.querySelectorAll<HTMLElement>('.resource-file-card');
    cards.forEach((other) => {
      if (other === card) return;
      const o = other.getBoundingClientRect();
      if (o.width <= 0 || o.height <= 0) return;
      const overlapsY = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 10;
      const overlapsX = Math.min(r.right, o.right) - Math.max(r.left, o.left) > 10;
      if (overlapsY) {
        const dx = o.left >= r.right - 2 ? o.left - r.right : r.left >= o.right - 2 ? r.left - o.right : Infinity;
        if (dx > 0 && dx < minDx) minDx = dx;
      }
      if (overlapsX) {
        const dy = o.top >= r.bottom - 2 ? o.top - r.bottom : r.top >= o.bottom - 2 ? r.top - o.bottom : Infinity;
        if (dy > 0 && dy < minDy) minDy = dy;
      }
    });
    return {
      gapX: Number.isFinite(minDx) ? minDx : fallback,
      gapY: Number.isFinite(minDy) ? minDy : fallback,
    };
  }
  return { gapX: fallback, gapY: fallback };
}

function extractTarget(card: HTMLElement): PreviewTarget | null {
  const id = card.dataset['pdfPreviewId'];
  const name = card.dataset['pdfPreviewName'];
  if (!id || !name) return null;
  const r = card.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const href = resolveRedirectHref(card, id);
  const shareRaw = card.dataset['pdfPreviewShareUrl'] || href;
  const { gapX, gapY } = measureSurroundingGap(card);
  return {
    id,
    name,
    kind: card.dataset['pdfPreviewKind'] || 'pdf',
    size: card.dataset['pdfPreviewSize'] || '',
    meta: card.dataset['pdfPreviewMeta'] || 'PDF',
    context: card.dataset['pdfPreviewContext'] || '',
    tone: card.dataset['pdfPreviewTone'] || 'rose',
    href,
    shareUrl: resolveAbsoluteShareUrl(shareRaw),
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    gapX,
    gapY,
    hasDownload: card.dataset['pdfPreviewHasDownload'] === 'true',
    hasDelete: card.dataset['pdfPreviewHasDelete'] === 'true',
    deleteLabel: card.dataset['pdfPreviewDeleteLabel'] || 'Delete',
    hasCustomOpen: Boolean(card.querySelector('[data-preview-action="open"]')),
  };
}

function renderPreviewIcon(kind: string) {
  switch (kind) {
    case 'image':
      return <FileImage size={22} strokeWidth={1.8} />;
    case 'xlsx':
      return <FileSpreadsheet size={22} strokeWidth={1.8} />;
    case 'docx':
    case 'pptx':
      return <File size={22} strokeWidth={1.8} />;
    default:
      return <FileText size={22} strokeWidth={1.8} />;
  }
}

/**
 * Single portal-mounted interactive hover popout for desktop resource cards.
 * Appears smoothly after a 25ms hover with a crisp ease-out entrance and
 * fades out smoothly after unhover. Disabled on `/offline` and inside Watch
 * sidebars (which expand inline).
 */
export function PdfCardHoverPreview() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [stats, setStats] = useState<PreviewStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const popoutRef = useRef<HTMLDivElement>(null);
  const activeCardRef = useRef<HTMLElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const unmountTimerRef = useRef<number | null>(null);
  const overPopoutRef = useRef(false);
  const activeIdRef = useRef<string | null>(null);

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
  };

  const dismissNow = useRef(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
    overPopoutRef.current = false;
    activeCardRef.current = null;
    activeIdRef.current = null;
    setIsClosing(false);
    setTarget(null);
    setStats(null);
    setStatsLoading(false);
  });

  const scheduleClose = () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    const runClose = () => {
      closeTimerRef.current = null;
      if (overPopoutRef.current) return;
      setIsClosing(true);
      if (unmountTimerRef.current !== null) window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = window.setTimeout(() => {
        unmountTimerRef.current = null;
        if (overPopoutRef.current) return;
        dismissNow.current();
      }, CLOSE_ANIM_MS);
    };
    if (CLOSE_DELAY_MS <= 0) {
      runClose();
    } else {
      closeTimerRef.current = window.setTimeout(runClose, CLOSE_DELAY_MS);
    }
  };

  useEffect(() => {
    dismissNow.current();
  }, [pathname, searchStr]);

  useEffect(() => {
    if (!isFineHoverDesktop()) return;

    const handlePointerOver = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const origin = event.target instanceof Element ? event.target : null;
      if (origin && popoutRef.current?.contains(origin)) {
        overPopoutRef.current = true;
        setIsClosing(false);
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        if (unmountTimerRef.current !== null) {
          window.clearTimeout(unmountTimerRef.current);
          unmountTimerRef.current = null;
        }
        return;
      }

      if (pathnameRef.current === '/offline' || pathnameRef.current.startsWith('/offline/')) return;
      const card = origin?.closest('[data-pdf-preview-id]') as HTMLElement | null;
      if (!card || card.closest('.content-watch-side')) return;
      setIsClosing(false);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (unmountTimerRef.current !== null) {
        window.clearTimeout(unmountTimerRef.current);
        unmountTimerRef.current = null;
      }
      if (card === activeCardRef.current) return;

      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      activeCardRef.current = card;

      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        if (!activeCardRef.current || activeCardRef.current !== card || !card.isConnected) return;
        const next = extractTarget(card);
        if (!next) return;
        activeIdRef.current = next.id;
        setCopiedId(null);
        setIsClosing(false);
        setTarget(next);

        const cached = readCachedStats(next.id);
        if (cached) {
          setStats(cached);
          setStatsLoading(false);
          return;
        }
        setStats(null);
        setStatsLoading(true);
        void fetchPreviewStats(next.id).then((loaded) => {
          if (activeIdRef.current !== next.id) return;
          setStats(loaded);
          setStatsLoading(false);
        });
      }, PDF_HOVER_PREVIEW_DELAY_MS);
    };

    const handlePointerOut = (event: PointerEvent) => {
      const origin = event.target instanceof Node ? event.target : null;
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;

      if (origin && popoutRef.current?.contains(origin)) {
        if (related && (popoutRef.current.contains(related) || activeCardRef.current?.contains(related))) {
          return;
        }
        overPopoutRef.current = false;
        scheduleClose();
        return;
      }

      if (!activeCardRef.current) return;
      if (related && (activeCardRef.current.contains(related) || popoutRef.current?.contains(related))) {
        return;
      }
      if (origin && !activeCardRef.current.contains(origin)) return;

      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
        activeCardRef.current = null;
        return;
      }
      scheduleClose();
    };

    const handleInstantDismiss = (event: Event) => {
      if (event.type === 'pointerdown') {
        const node = event.target instanceof Node ? event.target : null;
        if (node && popoutRef.current?.contains(node)) return;
      }
      if (activeCardRef.current || openTimerRef.current !== null || overPopoutRef.current) {
        dismissNow.current();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleInstantDismiss(event);
    };

    document.addEventListener('pointerover', handlePointerOver, { passive: true });
    document.addEventListener('pointerout', handlePointerOut, { passive: true });
    window.addEventListener('scroll', handleInstantDismiss, { capture: true, passive: true });
    window.addEventListener('resize', handleInstantDismiss, { passive: true });
    window.addEventListener('pointerdown', handleInstantDismiss, { passive: true });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      clearTimers();
      document.removeEventListener('pointerover', handlePointerOver);
      document.removeEventListener('pointerout', handlePointerOut);
      window.removeEventListener('scroll', handleInstantDismiss, { capture: true });
      window.removeEventListener('resize', handleInstantDismiss);
      window.removeEventListener('pointerdown', handleInstantDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useLayoutEffect(() => {
    const el = popoutRef.current;
    if (!el || !target) return;
    const minHeight = Math.max(150, Math.round(target.rect.height + target.gapY * 2 - 2));
    const pos = computeTouchingPopoutRect(
      target.rect,
      { width: window.innerWidth, height: window.innerHeight },
      target.gapX,
      target.gapY,
      minHeight,
      10,
    );
    el.style.setProperty('--popout-left', `${pos.left}px`);
    el.style.setProperty('--popout-top', `${pos.top}px`);
    el.style.setProperty('--popout-width', `${pos.width}px`);
    el.style.setProperty('--popout-min-height', `${pos.height}px`);
    el.style.setProperty('--popout-origin-x', `${pos.originX}px`);
    el.style.setProperty('--popout-origin-y', `${pos.originY}px`);

    // Ensure the browser paints the initial hidden state before toggling
    // `.is-positioned` so the smooth ease-out enter animation always plays.
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        el.classList.add('is-positioned');
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [target, stats, statsLoading, copiedId]);

  if (!target || typeof document === 'undefined') return null;

  const viewsText = statsLoading ? '…' : stats?.views != null ? formatCompactCount(stats.views) : '—';
  const commentsText = statsLoading
    ? '…'
    : stats?.comments != null
      ? formatCompactCount(stats.comments)
      : '—';
  const ratingText = statsLoading
    ? '…'
    : stats && stats.ratingAvg !== null && stats.ratingCount > 0
      ? `${stats.ratingAvg.toFixed(1)}`
      : '—';
  const ratingTitle =
    stats && stats.ratingCount > 0
      ? `${stats.ratingCount} rating${stats.ratingCount === 1 ? '' : 's'}`
      : 'No ratings yet';

  const handleOpenInWindow = () => {
    const customOpen = activeCardRef.current?.querySelector<HTMLElement>('[data-preview-action="open"]');
    if (customOpen) {
      dismissNow.current();
      customOpen.click();
      return;
    }
    const dest = target.href;
    dismissNow.current();
    window.location.assign(dest);
  };

  const handleTriggerCardAction = (action: 'download' | 'delete') => {
    const btn = activeCardRef.current?.querySelector<HTMLElement>(`[data-preview-action="${action}"]`);
    if (action === 'delete') {
      dismissNow.current();
    }
    btn?.click();
  };

  const handleShare = async () => {
    const shareText = `Check out "${target.name}" on Lambda Prep:`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: target.name, text: shareText, url: target.shareUrl });
        return;
      } catch {
        // Fall through to clipboard copy if dismissed or unsupported.
      }
    }
    try {
      await navigator.clipboard.writeText(target.shareUrl);
      setCopiedId(target.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === target.id ? null : curr)), 2000);
    } catch {
      // Silent fallback if clipboard is blocked.
    }
  };

  return createPortal(
    <div
      key={target.id}
      ref={popoutRef}
      role="dialog"
      aria-label={`Quick preview for ${target.name}`}
      className={`pdf-card-hover-popout is-interactive is-clickable tone-${target.tone}${isClosing ? ' is-closing' : ''}`}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, button')) return;
        handleOpenInWindow();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpenInWindow();
        }
      }}
      tabIndex={0}
      onPointerEnter={() => {
        overPopoutRef.current = true;
        setIsClosing(false);
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        if (unmountTimerRef.current !== null) {
          window.clearTimeout(unmountTimerRef.current);
          unmountTimerRef.current = null;
        }
      }}
      onPointerLeave={() => {
        overPopoutRef.current = false;
        scheduleClose();
      }}
    >
      {/* Top-right compact action cluster: Download/Delete (when supported) + Share + Open */}
      <div className="pdf-popout-top-actions">
        {target.hasDownload && (
          <button
            type="button"
            className="pdf-popout-top-icon"
            aria-label={`Download ${target.name}`}
            data-tooltip="Download PDF"
            onClick={(e) => {
              e.stopPropagation();
              handleTriggerCardAction('download');
            }}
          >
            <FileDown size={12} strokeWidth={2.3} />
          </button>
        )}
        {target.hasDelete && (
          <button
            type="button"
            className="pdf-popout-top-icon is-danger"
            aria-label={target.deleteLabel}
            data-tooltip={target.deleteLabel}
            onClick={(e) => {
              e.stopPropagation();
              handleTriggerCardAction('delete');
            }}
          >
            <Trash2 size={12} strokeWidth={2.3} />
          </button>
        )}
        {!target.hasCustomOpen && (
          <button
            type="button"
            className={`pdf-popout-top-icon${copiedId === target.id ? ' is-copied' : ''}`}
            aria-label={copiedId === target.id ? 'Link copied' : 'Share resource'}
            data-tooltip={copiedId === target.id ? 'Copied!' : 'Share'}
            onClick={(e) => {
              e.stopPropagation();
              void handleShare();
            }}
          >
            {copiedId === target.id ? <Check size={12} strokeWidth={2.6} /> : <Share2 size={12} strokeWidth={2.3} />}
          </button>
        )}
        {target.hasCustomOpen ? (
          <button
            type="button"
            className="pdf-popout-top-icon"
            aria-label={`Open ${target.name}`}
            data-tooltip="Open offline"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenInWindow();
            }}
          >
            <ArrowUpRight size={13} strokeWidth={2.4} />
          </button>
        ) : (
          <a
            href={target.shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pdf-popout-top-icon"
            aria-label="Open resource in a new tab"
            data-tooltip="Open in new tab"
            onClick={(e) => {
              e.stopPropagation();
              dismissNow.current();
            }}
          >
            <ArrowUpRight size={13} strokeWidth={2.4} />
          </a>
        )}
      </div>

      <div className="pdf-popout-head">
        <span className="pdf-popout-icon">
          {renderPreviewIcon(target.kind)}
        </span>
        <div className="pdf-popout-head-meta">
          <span className="pdf-popout-meta-line">{target.meta}</span>
          {target.context && <span className="pdf-popout-context">{target.context}</span>}
        </div>
      </div>

      <p className="pdf-popout-title">{target.name}</p>

      <div className="pdf-popout-footer-row">
        <div className="pdf-popout-stats">
          {target.size && (
            <span className="pdf-popout-stat">
              <HardDrive size={12} strokeWidth={2} />
              <span>{target.size}</span>
            </span>
          )}
          <span className="pdf-popout-stat" title="Views">
            <Eye size={12} strokeWidth={2} />
            <span>{viewsText}</span>
          </span>
          <span className="pdf-popout-stat" title="Comments">
            <MessageSquare size={12} strokeWidth={2} />
            <span>{commentsText}</span>
          </span>
          <span className="pdf-popout-stat is-rating" title={ratingTitle}>
            <Star size={12} strokeWidth={2} />
            <span>{ratingText}</span>
          </span>
        </div>
        <PaperStatusToggle
          fileId={target.id}
          fileName={target.name}
          compact
          className="pdf-popout-status-toggle"
        />
      </div>
    </div>,
    document.body,
  );
}

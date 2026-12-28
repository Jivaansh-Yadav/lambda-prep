import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouterState } from '@tanstack/react-router';
import { Eye, File, FileImage, FileSpreadsheet, FileText, HardDrive, MessageSquare, Star } from 'lucide-react';
import { getResourceViewCount } from '@/lib/views-server';
import { listResourceComments } from '@/lib/comments-server';
import { getResourceRating } from '@/lib/ratings-server';
import {
  PDF_HOVER_PREVIEW_DELAY_MS,
  PDF_HOVER_PREVIEW_STATS_TTL_MS,
  computeHoverPopoutRect,
  formatCompactCount,
  type HoverCardRect,
} from '@/lib/pdf-hover-preview';

interface PreviewTarget {
  id: string;
  name: string;
  kind: string;
  size: string;
  meta: string;
  context: string;
  tone: string;
  rect: HoverCardRect;
}

interface PreviewStats {
  views: number | null;
  comments: number | null;
  ratingAvg: number | null;
  ratingCount: number;
}

interface CachedStats {
  data: PreviewStats;
  expiresAt: number;
}

const statsCache = new Map<string, CachedStats>();
const inFlightStats = new Map<string, Promise<PreviewStats>>();

function readCachedStats(fileId: string): PreviewStats | null {
  const entry = statsCache.get(fileId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    statsCache.delete(fileId);
    return null;
  }
  return entry.data;
}

function fetchPreviewStats(fileId: string): Promise<PreviewStats> {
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

function extractTarget(card: HTMLElement): PreviewTarget | null {
  const id = card.dataset['pdfPreviewId'];
  const name = card.dataset['pdfPreviewName'];
  if (!id || !name) return null;
  const r = card.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    id,
    name,
    kind: card.dataset['pdfPreviewKind'] || 'pdf',
    size: card.dataset['pdfPreviewSize'] || '',
    meta: card.dataset['pdfPreviewMeta'] || 'PDF',
    context: card.dataset['pdfPreviewContext'] || '',
    tone: card.dataset['pdfPreviewTone'] || 'rose',
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
  };
}

function renderPreviewIcon(kind: string) {
  switch (kind) {
    case 'image':
      return <FileImage size={24} strokeWidth={1.7} />;
    case 'xlsx':
      return <FileSpreadsheet size={24} strokeWidth={1.7} />;
    case 'docx':
    case 'pptx':
      return <File size={24} strokeWidth={1.7} />;
    default:
      return <FileText size={24} strokeWidth={1.7} />;
  }
}

/**
 * Single portal-mounted hover popout for desktop PDF resource cards.
 * Uses document-level event delegation and zero per-card React state so large
 * resource grids (thousands of files) incur no extra render or memory overhead.
 */
export function PdfCardHoverPreview() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const [stats, setStats] = useState<PreviewStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const popoutRef = useRef<HTMLDivElement>(null);
  const activeCardRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);

  const dismiss = useRef(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    activeCardRef.current = null;
    activeIdRef.current = null;
    setTarget(null);
    setStats(null);
    setStatsLoading(false);
  });

  useEffect(() => {
    dismiss.current();
  }, [pathname]);

  useEffect(() => {
    if (!isFineHoverDesktop()) return;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const handlePointerOver = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const origin = event.target instanceof Element ? event.target : null;
      const card = origin?.closest('[data-pdf-preview-id]') as HTMLElement | null;
      if (!card) return;
      if (card === activeCardRef.current) return;

      clearTimer();
      activeCardRef.current = card;

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!activeCardRef.current || activeCardRef.current !== card || !card.isConnected) return;
        const next = extractTarget(card);
        if (!next) return;
        activeIdRef.current = next.id;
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
      if (!activeCardRef.current) return;
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (related && activeCardRef.current.contains(related)) return;
      const origin = event.target instanceof Node ? event.target : null;
      if (origin && !activeCardRef.current.contains(origin)) return;
      dismiss.current();
    };

    const handleInstantDismiss = () => {
      if (activeCardRef.current || timerRef.current !== null) {
        dismiss.current();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleInstantDismiss();
    };

    document.addEventListener('pointerover', handlePointerOver, { passive: true });
    document.addEventListener('pointerout', handlePointerOut, { passive: true });
    window.addEventListener('scroll', handleInstantDismiss, { capture: true, passive: true });
    window.addEventListener('resize', handleInstantDismiss, { passive: true });
    window.addEventListener('pointerdown', handleInstantDismiss, { passive: true });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      clearTimer();
      document.removeEventListener('pointerover', handlePointerOver);
      document.removeEventListener('pointerout', handlePointerOut);
      window.removeEventListener('scroll', handleInstantDismiss, { capture: true });
      window.removeEventListener('resize', handleInstantDismiss);
      window.removeEventListener('pointerdown', handleInstantDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Position cleanly via ref before paint using real measured popout height so
  // even very long multi-line filenames never clip off-screen.
  useLayoutEffect(() => {
    const el = popoutRef.current;
    if (!el || !target) return;
    const measuredHeight = Math.max(176, el.offsetHeight || 196);
    const pos = computeHoverPopoutRect(
      target.rect,
      { width: window.innerWidth, height: window.innerHeight },
      360,
      measuredHeight,
      12,
    );
    el.style.setProperty('--popout-left', `${pos.left}px`);
    el.style.setProperty('--popout-top', `${pos.top}px`);
    el.style.setProperty('--popout-width', `${pos.width}px`);
    el.style.setProperty('--popout-origin-x', `${pos.originX}px`);
    el.style.setProperty('--popout-origin-y', `${pos.originY}px`);
    el.classList.add('is-positioned');
  }, [target, stats, statsLoading]);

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

  return createPortal(
    <div
      ref={popoutRef}
      role="tooltip"
      aria-hidden="true"
      className={`pdf-card-hover-popout tone-${target.tone}`}
    >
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

      <div className="pdf-popout-stats">
        {target.size && (
          <span className="pdf-popout-stat">
            <HardDrive size={13} strokeWidth={2} />
            <span>{target.size}</span>
          </span>
        )}
        <span className="pdf-popout-stat">
          <Eye size={13} strokeWidth={2} />
          <span>{viewsText}</span>
        </span>
        <span className="pdf-popout-stat">
          <MessageSquare size={13} strokeWidth={2} />
          <span>{commentsText}</span>
        </span>
        <span className="pdf-popout-stat is-rating" title={ratingTitle}>
          <Star size={13} strokeWidth={2} />
          <span>{ratingText}</span>
        </span>
      </div>
    </div>,
    document.body,
  );
}

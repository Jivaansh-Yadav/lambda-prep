/**
 * Pure neighbor-page prefetch window math for chunked PDF.js rendering.
 *
 * Keeps the active page first, then alternates forward/backward neighbors
 * (biased ahead since readers usually scroll/turn forward), so upcoming pages
 * fetch their byte chunks and rasterize into RAM before the user reaches them.
 */

export interface PrefetchWindowOptions {
  activePage: number;
  numPages: number;
  /** Number of pages to keep prefetched ahead of `activePage`. */
  ahead: number;
  /** Number of pages to keep prefetched behind `activePage`. */
  behind: number;
}

/**
 * Returns valid 1-based page numbers around `activePage`, ordered by render
 * priority: `[active, active+1, active-1, active+2, active-2, ...]`.
 */
export function computePrefetchWindow({
  activePage,
  numPages,
  ahead,
  behind,
}: PrefetchWindowOptions): number[] {
  if (!Number.isFinite(numPages) || numPages <= 0) return [];
  const total = Math.floor(numPages);
  const center = Math.min(total, Math.max(1, Math.floor(activePage || 1)));
  const maxAhead = Math.max(0, Math.floor(ahead));
  const maxBehind = Math.max(0, Math.floor(behind));

  const pages: number[] = [center];
  const maxOffset = Math.max(maxAhead, maxBehind);

  for (let offset = 1; offset <= maxOffset; offset++) {
    if (offset <= maxAhead && center + offset <= total) {
      pages.push(center + offset);
    }
    if (offset <= maxBehind && center - offset >= 1) {
      pages.push(center - offset);
    }
  }

  return pages;
}

/** True when `pageNumber` lies inside the RAM-warm prefetch window. */
export function isPageInPrefetchWindow(
  pageNumber: number,
  activePage: number,
  numPages: number,
  ahead: number,
  behind: number,
): boolean {
  if (!Number.isFinite(numPages) || numPages <= 0) return false;
  const total = Math.floor(numPages);
  const center = Math.min(total, Math.max(1, Math.floor(activePage || 1)));
  const page = Math.floor(pageNumber);
  if (page < 1 || page > total) return false;
  return page >= center - Math.max(0, Math.floor(behind)) &&
    page <= center + Math.max(0, Math.floor(ahead));
}

/**
 * Exact Firefox PDF.js-style page-relative zoom anchoring & scale preset math.
 *
 * Unlike naive `scrollTop * (nextZoom / prevZoom)` scaling (which drifts across
 * variable-height pages, unscaled CSS gaps, padding, flex centering, and spread
 * rows), this mirrors PDF.js `BaseViewer.#setScaleUpdatePages` + `_updateLocation`:
 *
 * 1. Find the exact page element currently under the anchor point (or closest
 *    visible page if the point sits in a gap between pages).
 * 2. Capture normalized coordinates `(normX, normY)` inside that page's rect
 *    plus the anchor's screen offset `(viewportOffsetX, viewportOffsetY)` inside
 *    the scroll container.
 * 3. After React commits the new zoom layout, re-measure that SAME page element
 *    and place `(normX, normY)` right back under `(viewportOffsetX, viewportOffsetY)`.
 *
 * Result: zero cumulative drift and zero unintentional jumping to other pages
 * even on 500-page PDFs with mixed orientations or two-page spreads.
 */

import { clampZoom } from "./pdf-viewer";

export type PdfScalePreset =
  | "auto"
  | "page-actual"
  | "page-fit"
  | "page-width"
  | "custom";

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PageRectEntry {
  pageNumber: number;
  rect: RectLike;
}

export interface PageZoomAnchor {
  pageNumber: number;
  /** Normalized horizontal coordinate `[0, 1]` inside the anchor page rect. */
  normX: number;
  /** Normalized vertical coordinate `[0, 1]` inside the anchor page rect. */
  normY: number;
  /** Anchor point's X offset relative to the scroll container's left edge. */
  viewportOffsetX: number;
  /** Anchor point's Y offset relative to the scroll container's top edge. */
  viewportOffsetY: number;
  /** Whether the anchor came from an explicit user point (cursor/pinch/tap). */
  isPointAnchor: boolean;
}

export interface ScrollBounds {
  scrollLeft: number;
  scrollTop: number;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
}

export interface ScalePresetInput {
  preset: Exclude<PdfScalePreset, "custom">;
  containerWidth: number;
  containerHeight: number;
  /** Base rendered CSS width of the current page at `zoom = 1` (after rotation swap). */
  basePageWidth: number;
  /** Base rendered CSS height of the current page at `zoom = 1` (after rotation swap). */
  basePageHeight: number;
  /** Horizontal padding subtracted from container width (matches PDF.js SCROLLBAR_PADDING). */
  horizontalPadding?: number | undefined;
  /** Vertical padding subtracted from container height (matches PDF.js VERTICAL_PADDING). */
  verticalPadding?: number | undefined;
  /** 2 when showing two-page vertical spreads, 1 otherwise. */
  spreadFactor?: number | undefined;
}

/** Matches Firefox PDF.js `MAX_AUTO_SCALE`. */
export const PDF_MAX_AUTO_SCALE = 1.25;

/** Minimum viewport width to enable the fullscreen cover-page thumbnail sidebar. */
export const PDF_SIDEBAR_MIN_DESKTOP_WIDTH = 900;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Computes whether the PDF.js cover-page thumbnail sidebar is allowed.
 * Strictly requires BOTH desktop viewport AND fullscreen mode.
 */
export function canShowThumbnailSidebar(
  isFullscreen: boolean,
  viewportWidth: number,
): boolean {
  return Boolean(isFullscreen) && Number.isFinite(viewportWidth) && viewportWidth >= PDF_SIDEBAR_MIN_DESKTOP_WIDTH;
}

/** Normalizes any arbitrary rotation angle to one of `0 | 90 | 180 | 270`. */
export function normalizePdfRotation(deg: number): 0 | 90 | 180 | 270 {
  if (!Number.isFinite(deg)) return 0;
  const mod = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

/** Steps PDF rotation by +90° (CW) or -90° (CCW). */
export function stepPdfRotation(current: number, delta: 90 | -90): 0 | 90 | 180 | 270 {
  return normalizePdfRotation(current + delta);
}

/**
 * Computes the exact Firefox PDF.js scale value for `auto`, `page-actual`,
 * `page-fit`, or `page-width` (matching `BaseViewer.#setScale`).
 */
export function computeScaleForPreset({
  preset,
  containerWidth,
  containerHeight,
  basePageWidth,
  basePageHeight,
  horizontalPadding = 40,
  verticalPadding = 24,
  spreadFactor = 1,
}: ScalePresetInput): number {
  if (preset === "page-actual") return 1;

  const safeW = Math.max(120, Number.isFinite(basePageWidth) ? basePageWidth : 1);
  const safeH = Math.max(120, Number.isFinite(basePageHeight) ? basePageHeight : 1);
  const safeSpread = spreadFactor > 1 ? spreadFactor : 1;

  const availW = Math.max(120, containerWidth - horizontalPadding);
  const availH = Math.max(120, containerHeight - verticalPadding);

  const pageWidthScale = availW / safeW / safeSpread;
  const pageHeightScale = availH / safeH;

  switch (preset) {
    case "page-width":
      return clampZoom(pageWidthScale);
    case "page-fit":
      return clampZoom(Math.min(pageWidthScale, pageHeightScale));
    case "auto": {
      const isPortrait = safeH >= safeW;
      const fit = isPortrait ? pageWidthScale : Math.min(pageWidthScale, pageHeightScale);
      return clampZoom(Math.min(PDF_MAX_AUTO_SCALE, fit));
    }
  }
}

/**
 * Finds the best page rect to anchor against for a given viewport point `(clientX, clientY)`.
 * Prefers the page containing the point; falls back to the closest visible page rect,
 * and finally to `fallbackPage` when present.
 */
export function findAnchorPageAtPoint(
  pages: readonly PageRectEntry[],
  clientX: number,
  clientY: number,
  fallbackPage?: number,
): PageRectEntry | null {
  if (pages.length === 0) return null;

  let bestContain: PageRectEntry | null = null;
  let bestContainArea = Number.POSITIVE_INFINITY;
  let closest: PageRectEntry | null = null;
  let closestDistSq = Number.POSITIVE_INFINITY;
  let fallbackEntry: PageRectEntry | null = null;

  for (const entry of pages) {
    const { rect } = entry;
    if (rect.width <= 0 || rect.height <= 0) continue;

    if (fallbackPage !== undefined && entry.pageNumber === fallbackPage) {
      fallbackEntry = entry;
    }

    const insideX = clientX >= rect.left && clientX <= rect.left + rect.width;
    const insideY = clientY >= rect.top && clientY <= rect.top + rect.height;
    if (insideX && insideY) {
      const area = rect.width * rect.height;
      if (area < bestContainArea) {
        bestContainArea = area;
        bestContain = entry;
      }
      continue;
    }

    const clampedX = Math.min(rect.left + rect.width, Math.max(rect.left, clientX));
    const clampedY = Math.min(rect.top + rect.height, Math.max(rect.top, clientY));
    const dx = clientX - clampedX;
    const dy = clientY - clampedY;
    const distSq = dx * dx + dy * dy;
    if (distSq < closestDistSq) {
      closestDistSq = distSq;
      closest = entry;
    }
  }

  return bestContain ?? closest ?? fallbackEntry ?? pages[0] ?? null;
}

/**
 * Captures the exact page-local anchor right BEFORE a zoom change commits.
 * When `clientX`/`clientY` are omitted (toolbar `+/-`, dropdown preset), anchors
 * to the viewport's horizontal center & upper-third reading line (or the visible
 * top of `fallbackPage`), matching Firefox PDF.js `BaseViewer`.
 */
export function capturePageZoomAnchor(
  containerRect: RectLike,
  pages: readonly PageRectEntry[],
  clientX?: number,
  clientY?: number,
  fallbackPage?: number,
): PageZoomAnchor | null {
  const isPointAnchor = clientX !== undefined && clientY !== undefined;
  const anchorX = isPointAnchor ? clientX : containerRect.left + containerRect.width * 0.5;
  const anchorY = isPointAnchor ? clientY : containerRect.top + containerRect.height * 0.32;

  const target = findAnchorPageAtPoint(pages, anchorX, anchorY, fallbackPage);
  if (!target) return null;

  const { rect } = target;
  const normX = clamp01((anchorX - rect.left) / Math.max(1, rect.width));
  const normY = clamp01((anchorY - rect.top) / Math.max(1, rect.height));

  return {
    pageNumber: target.pageNumber,
    normX,
    normY,
    viewportOffsetX: anchorX - containerRect.left,
    viewportOffsetY: anchorY - containerRect.top,
    isPointAnchor,
  };
}

/**
 * Computes the exact new `{ scrollLeft, scrollTop }` after React has rendered
 * the new zoom dimensions so the anchored point on `anchor.pageNumber` remains
 * visually pinned in place with zero page drift.
 */
export function computeAnchoredScrollPosition(
  anchor: PageZoomAnchor,
  newContainerRect: RectLike,
  newPageRect: RectLike,
  bounds: ScrollBounds,
): { scrollLeft: number; scrollTop: number } {
  const anchorDocXInViewport = newPageRect.left + anchor.normX * newPageRect.width - newContainerRect.left;
  const anchorDocYInViewport = newPageRect.top + anchor.normY * newPageRect.height - newContainerRect.top;

  const rawLeft = bounds.scrollLeft + (anchorDocXInViewport - anchor.viewportOffsetX);
  const rawTop = bounds.scrollTop + (anchorDocYInViewport - anchor.viewportOffsetY);

  const maxLeft = Math.max(0, bounds.scrollWidth - bounds.clientWidth);
  const maxTop = Math.max(0, bounds.scrollHeight - bounds.clientHeight);

  return {
    scrollLeft: Math.min(maxLeft, Math.max(0, rawLeft)),
    scrollTop: Math.min(maxTop, Math.max(0, rawTop)),
  };
}

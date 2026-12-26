/**
 * Pure math, zoom thresholds, and ink annotation helpers for the PDF.js
 * canvas viewer.
 *
 * All ink stroke coordinates are normalized to `[0, 1]` relative to a PDF
 * page's rendered box so annotations stay crisp and aligned at every zoom
 * level, DPR, and viewport width.
 */

export const PDF_ZOOM_LEVELS = [
  0.5, 0.67, 0.75, 0.85, 0.9, 1, 1.1, 1.25, 1.4, 1.5, 1.75, 2, 2.5, 3, 4,
] as const;

export const PDF_MIN_ZOOM: number = PDF_ZOOM_LEVELS[0];
export const PDF_MAX_ZOOM: number = PDF_ZOOM_LEVELS[PDF_ZOOM_LEVELS.length - 1] ?? 4;

/** True ISO A4 aspect ratio (height / width = sqrt(2)). */
export const PDF_A4_ASPECT = Math.SQRT2;

/** Maximum PDF size loaded directly into PDF.js before falling back to Drive preview. */
export const PDF_MAX_INLINE_BYTES = 25 * 1024 * 1024;

export const PDF_INK_STORAGE_PREFIX = "lambda-prep:pdf-ink:";

export type InkTool = "pen" | "highlighter" | "eraser";

export interface InkPoint {
  x: number;
  y: number;
}

export interface InkStroke {
  id: string;
  tool: Exclude<InkTool, "eraser">;
  color: string;
  /** Normalized stroke width relative to page width (e.g. 0.0032 for fine pen). */
  width: number;
  points: InkPoint[];
}

export type InkDocumentMap = Record<number, InkStroke[]>;

export interface InkColorOption {
  id: string;
  label: string;
  value: string;
  highlighterAlpha: number;
}

export const INK_COLORS: readonly InkColorOption[] = [
  { id: "cobalt", label: "Ink Blue", value: "#2563eb", highlighterAlpha: 0.34 },
  { id: "crimson", label: "Crimson", value: "#dc2626", highlighterAlpha: 0.3 },
  { id: "emerald", label: "Emerald", value: "#059669", highlighterAlpha: 0.32 },
  { id: "amber", label: "Highlighter Amber", value: "#eab308", highlighterAlpha: 0.42 },
  { id: "charcoal", label: "Charcoal", value: "#18181b", highlighterAlpha: 0.25 },
] as const;

export interface InkWidthPreset {
  id: "fine" | "medium" | "thick";
  label: string;
  penWidth: number;
  highlighterWidth: number;
}

export const INK_WIDTH_PRESETS: readonly InkWidthPreset[] = [
  { id: "fine", label: "Fine", penWidth: 0.0026, highlighterWidth: 0.018 },
  { id: "medium", label: "Medium", penWidth: 0.0046, highlighterWidth: 0.028 },
  { id: "thick", label: "Thick", penWidth: 0.0082, highlighterWidth: 0.042 },
] as const;

/** Clamps a zoom factor to `[PDF_MIN_ZOOM, PDF_MAX_ZOOM]` with safe fallback. */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(PDF_MAX_ZOOM, Math.max(PDF_MIN_ZOOM, Number(zoom.toFixed(3))));
}

/**
 * Steps to the next or previous threshold in `PDF_ZOOM_LEVELS` with a small
 * tolerance so floating-point values like `1.0004` don't get stuck on the
 * current preset.
 */
export function nextZoomLevel(current: number, direction: 1 | -1): number {
  const value = clampZoom(current);
  const eps = 0.005;
  if (direction > 0) {
    for (const level of PDF_ZOOM_LEVELS) {
      if (level > value + eps) return level;
    }
    return PDF_MAX_ZOOM;
  }
  for (let i = PDF_ZOOM_LEVELS.length - 1; i >= 0; i -= 1) {
    const level = PDF_ZOOM_LEVELS[i];
    if (level !== undefined && level < value - eps) return level;
  }
  return PDF_MIN_ZOOM;
}

export const PDF_DOUBLE_TAP_ZOOM = 1.75;

/** Toggles between default reading scale (1x) and zoomed-in scale on double tap. */
export function nextDoubleTapZoom(current: number, targetZoom = PDF_DOUBLE_TAP_ZOOM): number {
  const value = clampZoom(current);
  return value <= 1.05 ? clampZoom(targetZoom) : 1;
}

export function formatZoomPercent(zoom: number): string {
  return `${Math.round(clampZoom(zoom) * 100)}%`;
}

/** Clamps a 1-based page number to `[1, totalPages]`. */
export function clampPageNumber(page: number, totalPages: number): number {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return 1;
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.floor(totalPages), Math.max(1, Math.floor(page)));
}

/** Computes a zoom factor that fits a page cleanly inside a container width. */
export function computeFitWidthZoom(
  containerWidth: number,
  basePageWidth: number,
  horizontalPadding = 32,
): number {
  if (
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(basePageWidth) ||
    basePageWidth <= 0
  ) {
    return 1;
  }
  const usable = Math.max(160, containerWidth - horizontalPadding);
  return clampZoom(usable / basePageWidth);
}

export const DEFAULT_MAX_CANVAS_PIXELS = 12 * 1024 * 1024;

export interface RenderScaleInput {
  cssWidth: number;
  baseViewportWidth: number;
  baseViewportHeight: number;
  dpr: number;
  dprCap: number;
  maxCanvasPixels?: number | undefined;
}

/**
 * Computes a PDF.js render scale strictly capped by both `dprCap` and
 * `maxCanvasPixels` (matching Firefox PDF.js), preventing 100MB+ backing
 * bitmaps at high zoom on HiDPI screens.
 */
export function computeCappedRenderScale({
  cssWidth,
  baseViewportWidth,
  baseViewportHeight,
  dpr,
  dprCap,
  maxCanvasPixels = DEFAULT_MAX_CANVAS_PIXELS,
}: RenderScaleInput): number {
  const safeBaseW = baseViewportWidth > 0 ? baseViewportWidth : 1;
  const safeBaseH = baseViewportHeight > 0 ? baseViewportHeight : safeBaseW * PDF_A4_ASPECT;
  const safeCssW = Math.max(120, cssWidth);
  const clampedDpr = Math.max(1, Math.min(Number.isFinite(dpr) ? dpr : 1, dprCap));
  let scale = (safeCssW * clampedDpr) / safeBaseW;

  const cap = Number.isFinite(maxCanvasPixels) && maxCanvasPixels > 0
    ? maxCanvasPixels
    : DEFAULT_MAX_CANVAS_PIXELS;
  const totalPixels = safeBaseW * scale * (safeBaseH * scale);
  if (totalPixels > cap) {
    scale *= Math.sqrt(cap / totalPixels);
  }
  return scale;
}

/** Normalizes a client pointer coordinate into `[0, 1]` page space. */
export function normalizePointerPoint(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
): InkPoint {
  const width = rect.width > 0 ? rect.width : 1;
  const height = rect.height > 0 ? rect.height : 1;
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / width));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / height));
  return {
    x: Number(x.toFixed(5)),
    y: Number(y.toFixed(5)),
  };
}

/** Minimum squared distance from point `p` to line segment `a -> b`. */
function distanceToSegmentSq(p: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const px = p.x - a.x;
    const py = p.y - a.y;
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  const px = p.x - projX;
  const py = p.y - projY;
  return px * px + py * py;
}

/** Hit-tests a normalized point against a stroke for the eraser tool. */
export function hitTestStroke(
  stroke: InkStroke,
  point: InkPoint,
  tolerance = 0.018,
): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  const effectiveRadius = Math.max(tolerance, stroke.width * 0.65);
  const radiusSq = effectiveRadius * effectiveRadius;

  if (pts.length === 1) {
    const only = pts[0];
    if (!only) return false;
    const dx = point.x - only.x;
    const dy = point.y - only.y;
    return dx * dx + dy * dy <= radiusSq;
  }

  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    if (!prev || !curr) continue;
    if (distanceToSegmentSq(point, prev, curr) <= radiusSq) {
      return true;
    }
  }
  return false;
}

/**
 * Renders a smooth quadratic Bézier stroke path onto a 2D canvas context
 * scaled to `(width, height)`. Matches Firefox PDF.js ink smoothing.
 */
export function traceSmoothStrokePath(
  ctx: CanvasRenderingContext2D,
  points: readonly InkPoint[],
  width: number,
  height: number,
): void {
  if (points.length === 0) return;
  const first = points[0];
  if (!first) return;

  ctx.beginPath();
  const startX = first.x * width;
  const startY = first.y * height;

  if (points.length === 1) {
    ctx.moveTo(startX, startY);
    ctx.lineTo(startX + 0.01, startY + 0.01);
    return;
  }

  ctx.moveTo(startX, startY);
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    if (!curr || !next) continue;
    const cx = curr.x * width;
    const cy = curr.y * height;
    const midX = ((curr.x + next.x) * 0.5) * width;
    const midY = ((curr.y + next.y) * 0.5) * height;
    ctx.quadraticCurveTo(cx, cy, midX, midY);
  }
  const last = points[points.length - 1];
  if (last) {
    ctx.lineTo(last.x * width, last.y * height);
  }
}

export function getInkStorageKey(fileId: string): string {
  return `${PDF_INK_STORAGE_PREFIX}${fileId.trim()}`;
}

function isValidStroke(value: unknown): value is InkStroke {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v["id"] === "string" &&
    (v["tool"] === "pen" || v["tool"] === "highlighter") &&
    typeof v["color"] === "string" &&
    typeof v["width"] === "number" &&
    Number.isFinite(v["width"]) &&
    Array.isArray(v["points"])
  );
}

/** Loads persisted per-page ink strokes for a file safely from `localStorage`. */
export function loadInkDocument(fileId: string): InkDocumentMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(getInkStorageKey(fileId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: InkDocumentMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const pageNum = Number(key);
      if (!Number.isInteger(pageNum) || pageNum < 1 || !Array.isArray(value)) continue;
      const strokes = value.filter(isValidStroke).map((stroke) => ({
        ...stroke,
        points: stroke.points.filter(
          (pt): pt is InkPoint =>
            !!pt &&
            typeof pt === "object" &&
            typeof pt.x === "number" &&
            typeof pt.y === "number" &&
            Number.isFinite(pt.x) &&
            Number.isFinite(pt.y),
        ),
      }));
      if (strokes.length > 0) {
        result[pageNum] = strokes;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/** Persists per-page ink strokes to `localStorage`, ignoring quota errors cleanly. */
export function saveInkDocument(fileId: string, doc: InkDocumentMap): boolean {
  if (typeof window === "undefined") return false;
  try {
    const key = getInkStorageKey(fileId);
    const cleaned: InkDocumentMap = {};
    for (const [page, strokes] of Object.entries(doc)) {
      const pageNum = Number(page);
      if (Number.isInteger(pageNum) && pageNum >= 1 && strokes.length > 0) {
        cleaned[pageNum] = strokes;
      }
    }
    if (Object.keys(cleaned).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(cleaned));
    }
    return true;
  } catch {
    return false;
  }
}

export function createInkStrokeId(): string {
  return `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

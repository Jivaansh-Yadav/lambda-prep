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

export type InkTool = "pen" | "highlighter" | "text" | "eraser";

export interface InkPoint {
  x: number;
  y: number;
  /** Optional relative width multiplier (0.45..1.65) for stroke-relative ink. */
  w?: number | undefined;
}

export type InkStrokeStyle = "uniform" | "relative";

export type InkFontId = "sans" | "monday" | "serif" | "mono";

export interface InkFontOption {
  id: InkFontId;
  label: string;
  cssFamily: string;
  weight: number;
}

export const INK_FONTS: readonly InkFontOption[] = [
  {
    id: "sans",
    label: "Sans",
    cssFamily: '"DM Sans", ui-sans-serif, system-ui, -apple-system, sans-serif',
    weight: 600,
  },
  {
    id: "monday",
    label: "Monday Feelings",
    cssFamily: '"Monday Feelings", cursive, sans-serif',
    weight: 400,
  },
  {
    id: "serif",
    label: "Serif",
    cssFamily: 'Georgia, Cambria, "Times New Roman", Times, serif',
    weight: 600,
  },
  {
    id: "mono",
    label: "Mono",
    cssFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    weight: 600,
  },
] as const;

export function resolveInkFont(fontId?: InkFontId | null): InkFontOption {
  return INK_FONTS.find((f) => f.id === fontId) ?? INK_FONTS[0]!;
}

export function resolveInkFontCss(fontSizePx: number, fontId?: InkFontId | null): string {
  const opt = resolveInkFont(fontId);
  return `${opt.weight} ${fontSizePx}px ${opt.cssFamily}`;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(255, Math.round(value)));
}

/** Parses `#RGB` or `#RRGGBB` into `{ r, g, b }` bytes (0..255), returning null when invalid. */
export function hexToRgb(hex: string): RgbColor | null {
  if (typeof hex !== "string") return null;
  const trimmed = hex.trim().replace(/^#/, "");
  if (/^[a-f0-9]{3}$/i.test(trimmed)) {
    const r = Number.parseInt(trimmed[0]! + trimmed[0]!, 16);
    const g = Number.parseInt(trimmed[1]! + trimmed[1]!, 16);
    const b = Number.parseInt(trimmed[2]! + trimmed[2]!, 16);
    return { r, g, b };
  }
  if (/^[a-f0-9]{6}$/i.test(trimmed)) {
    const n = Number.parseInt(trimmed, 16);
    return {
      r: (n >> 16) & 255,
      g: (n >> 8) & 255,
      b: n & 255,
    };
  }
  return null;
}

/** Converts RGB channel values (0..255, clamped) to lowercase `#rrggbb`. */
export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Normalizes any valid `#RGB`/`#RRGGBB` string to `#rrggbb`, or falls back to `fallback`. */
export function normalizeHexColor(raw: string, fallback = "#2563eb"): string {
  const parsed = hexToRgb(raw);
  if (!parsed) return fallback;
  return rgbToHex(parsed.r, parsed.g, parsed.b);
}

export interface InkStroke {
  id: string;
  tool: Exclude<InkTool, "eraser">;
  color: string;
  /** Normalized stroke width relative to page width (e.g. 0.0032 for fine pen). */
  width: number;
  /** Optional rendering style: `"uniform"` (classic) or `"relative"` (Excalidraw-like taper). */
  inkStyle?: InkStrokeStyle | undefined;
  /** Text content when `tool === "text"`. */
  text?: string | undefined;
  /** Normalized font size relative to page height when `tool === "text"` (e.g. 0.022). */
  fontSize?: number | undefined;
  /** Optional text font family id when `tool === "text"`. */
  fontFamily?: InkFontId | undefined;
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

/** Hit-tests a normalized point against a stroke or text annotation for the eraser tool. */
export function hitTestStroke(
  stroke: InkStroke,
  point: InkPoint,
  tolerance = 0.018,
): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (stroke.tool === "text") {
    const anchor = pts[0];
    if (!anchor) return false;
    const lines = (stroke.text ?? "").split("\n");
    const maxLineLen = Math.max(1, ...lines.map((l) => l.length));
    const fontH = Math.max(0.014, stroke.fontSize ?? 0.022);
    const boxW = Math.min(0.85, Math.max(0.06, maxLineLen * fontH * 0.48));
    const boxH = Math.max(fontH * 1.35, lines.length * fontH * 1.28);
    return (
      point.x >= anchor.x - tolerance &&
      point.x <= anchor.x + boxW + tolerance &&
      point.y >= anchor.y - tolerance &&
      point.y <= anchor.y + boxH + tolerance
    );
  }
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
 * Computes a lightweight, smoothed width multiplier for Excalidraw-style
 * stroke-relative ink from stylus pressure (when available) or pointer speed.
 */
export function computeRelativePointWidth(
  prev: InkPoint | undefined,
  curr: InkPoint,
  dtMs: number,
  pressure?: number,
): number {
  let target: number;
  if (typeof pressure === "number" && pressure > 0 && pressure < 1) {
    target = Math.min(1.88, Math.max(0.24, 0.22 + Math.pow(pressure, 0.85) * 1.66));
  } else if (!prev) {
    target = 0.82;
  } else {
    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const speed = dist / Math.max(dtMs, 4);
    const norm = Math.min(1, speed * 540);
    target = Math.min(1.72, Math.max(0.24, 1.72 - Math.pow(norm, 0.72) * 1.48));
  }
  const prevW = prev?.w ?? 0.9;
  const smoothed = prevW * 0.34 + target * 0.66;
  return Number(smoothed.toFixed(2));
}

function interpolatePoint(a: InkPoint, b: InkPoint, t: number): InkPoint {
  const x = Number((a.x + (b.x - a.x) * t).toFixed(5));
  const y = Number((a.y + (b.y - a.y) * t).toFixed(5));
  if (a.w !== undefined || b.w !== undefined) {
    const aw = a.w ?? 1;
    const bw = b.w ?? 1;
    return { x, y, w: Number((aw + (bw - aw) * t).toFixed(2)) };
  }
  return { x, y };
}

/**
 * Returns the parameter interval `[t0, t1]` within `[0, 1]` where line segment
 * `a -> b` lies inside the circle centered at `p` with radius `r`, or `null`.
 */
function segmentCircleOverlap(
  a: InkPoint,
  b: InkPoint,
  p: InkPoint,
  r: number,
): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - p.x;
  const fy = a.y - p.y;
  const qa = dx * dx + dy * dy;
  const rSq = r * r;
  if (qa <= 1e-12) {
    return fx * fx + fy * fy <= rSq ? [0, 1] : null;
  }
  const qb = 2 * (fx * dx + fy * dy);
  const qc = fx * fx + fy * fy - rSq;
  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const t0 = Math.max(0, (-qb - sqrtDisc) / (2 * qa));
  const t1 = Math.min(1, (-qb + sqrtDisc) / (2 * qa));
  if (t1 < t0 || t1 <= 0 || t0 >= 1) return null;
  return [t0, t1];
}

/**
 * Lightweight pixel/segment-level eraser: clips and splits strokes precisely
 * around the circular eraser brush instead of deleting entire strokes.
 * Uses a bounding-box pre-check so pages with hundreds of strokes stay fast.
 */
export function eraseStrokeAtPoint(
  stroke: InkStroke,
  eraserPt: InkPoint,
  tolerance = 0.018,
): { changed: boolean; remaining: InkStroke[] } {
  const pts = stroke.points;
  if (pts.length === 0) return { changed: false, remaining: [] };
  if (stroke.tool === "text") {
    if (hitTestStroke(stroke, eraserPt, tolerance)) {
      return { changed: true, remaining: [] };
    }
    return { changed: false, remaining: [stroke] };
  }

  const effectiveRadius = Math.max(tolerance, stroke.width * 0.7);
  const rSq = effectiveRadius * effectiveRadius;

  // O(N) fast bounding-box reject before any squared distance / root math.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < pts.length; i += 1) {
    const pt = pts[i];
    if (!pt) continue;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (
    eraserPt.x < minX - effectiveRadius ||
    eraserPt.x > maxX + effectiveRadius ||
    eraserPt.y < minY - effectiveRadius ||
    eraserPt.y > maxY + effectiveRadius
  ) {
    return { changed: false, remaining: [stroke] };
  }

  if (pts.length === 1) {
    const only = pts[0]!;
    const dx = eraserPt.x - only.x;
    const dy = eraserPt.y - only.y;
    if (dx * dx + dy * dy <= rSq) {
      return { changed: true, remaining: [] };
    }
    return { changed: false, remaining: [stroke] };
  }

  const pieces: InkPoint[][] = [];
  let current: InkPoint[] = [];
  let changed = false;

  const isInside = (p: InkPoint) => {
    const dx = p.x - eraserPt.x;
    const dy = p.y - eraserPt.y;
    return dx * dx + dy * dy <= rSq;
  };

  const first = pts[0]!;
  const firstInside = isInside(first);
  if (firstInside) {
    changed = true;
  } else {
    current.push(first);
  }

  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const overlap = segmentCircleOverlap(a, b, eraserPt, effectiveRadius);
    if (!overlap) {
      if (current.length === 0) {
        current.push(a);
      }
      current.push(b);
      continue;
    }

    changed = true;
    const [t0, t1] = overlap;

    // Preserve the segment entry before the eraser circle.
    if (t0 > 0.001) {
      if (current.length === 0) current.push(a);
      current.push(interpolatePoint(a, b, t0));
    }
    if (current.length > 0) {
      pieces.push(current);
      current = [];
    }

    // Resume after the eraser circle exits the segment.
    if (t1 < 0.999) {
      current.push(interpolatePoint(a, b, t1));
      current.push(b);
    }
  }

  if (current.length > 0) {
    pieces.push(current);
  }

  if (!changed) {
    return { changed: false, remaining: [stroke] };
  }

  const remaining: InkStroke[] = pieces
    .filter((piece) => piece.length >= 2 || (piece.length === 1 && !isInside(piece[0]!)))
    .map((piece, idx) => ({
      ...stroke,
      id: idx === 0 ? stroke.id : createInkStrokeId(),
      points: piece,
    }));

  return { changed: true, remaining };
}

/**
 * Traces a single closed polygon ribbon for Excalidraw-style variable-width
 * ink so the caller renders an entire tapered stroke in one fast `ctx.fill()`
 * call instead of hundreds of individual strokes.
 */
export function traceRelativeRibbonPath(
  ctx: CanvasRenderingContext2D,
  points: readonly InkPoint[],
  baseWidthPx: number,
  cssWidth: number,
  cssHeight: number,
): void {
  const count = points.length;
  if (count === 0) return;

  const first = points[0]!;
  if (count === 1) {
    const r = Math.max(0.75, baseWidthPx * 0.5 * (first.w ?? 1));
    ctx.beginPath();
    ctx.arc(first.x * cssWidth, first.y * cssHeight, r, 0, Math.PI * 2);
    return;
  }

  const leftX = new Float32Array(count);
  const leftY = new Float32Array(count);
  const rightX = new Float32Array(count);
  const rightY = new Float32Array(count);

  let lastNx = 0;
  let lastNy = -1;

  for (let i = 0; i < count; i += 1) {
    const pt = points[i]!;
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(count - 1, i + 1)]!;
    let tx = (next.x - prev.x) * cssWidth;
    let ty = (next.y - prev.y) * cssHeight;
    const len = Math.hypot(tx, ty);
    let nx = lastNx;
    let ny = lastNy;
    if (len > 1e-4) {
      tx /= len;
      ty /= len;
      nx = -ty;
      ny = tx;
      lastNx = nx;
      lastNy = ny;
    }

    // Pronounced start/end taper matching Excalidraw's organic fountain-pen feel.
    const distFromEdge = Math.min(i, count - 1 - i);
    const edgeTaper =
      count >= 6
        ? distFromEdge === 0
          ? 0.18
          : distFromEdge === 1
            ? 0.48
            : distFromEdge === 2
              ? 0.78
              : 1
        : count >= 4
          ? distFromEdge === 0
            ? 0.24
            : distFromEdge === 1
              ? 0.68
              : 1
          : count === 3
            ? distFromEdge === 0
              ? 0.42
              : 1
            : 1;
    const halfW = Math.max(0.45, baseWidthPx * 0.5 * (pt.w ?? 1) * edgeTaper);
    const px = pt.x * cssWidth;
    const py = pt.y * cssHeight;
    leftX[i] = px + nx * halfW;
    leftY[i] = py + ny * halfW;
    rightX[i] = px - nx * halfW;
    rightY[i] = py - ny * halfW;
  }

  ctx.beginPath();
  ctx.moveTo(leftX[0]!, leftY[0]!);
  for (let i = 1; i < count - 1; i += 1) {
    const midX = (leftX[i]! + leftX[i + 1]!) * 0.5;
    const midY = (leftY[i]! + leftY[i + 1]!) * 0.5;
    ctx.quadraticCurveTo(leftX[i]!, leftY[i]!, midX, midY);
  }
  ctx.lineTo(leftX[count - 1]!, leftY[count - 1]!);

  // Rounded tip at stroke end matching the edge taper.
  const capEdgeTaper = count >= 6 ? 0.18 : count >= 4 ? 0.24 : count === 3 ? 0.42 : 1;
  const endPt = points[count - 1]!;
  const endR = Math.max(0.45, baseWidthPx * 0.5 * (endPt.w ?? 1) * capEdgeTaper);
  const endAngle = Math.atan2(
    leftY[count - 1]! - endPt.y * cssHeight,
    leftX[count - 1]! - endPt.x * cssWidth,
  );
  ctx.arc(endPt.x * cssWidth, endPt.y * cssHeight, endR, endAngle, endAngle + Math.PI, true);

  for (let i = count - 2; i >= 1; i -= 1) {
    const midX = (rightX[i]! + rightX[i - 1]!) * 0.5;
    const midY = (rightY[i]! + rightY[i - 1]!) * 0.5;
    ctx.quadraticCurveTo(rightX[i]!, rightY[i]!, midX, midY);
  }
  ctx.lineTo(rightX[0]!, rightY[0]!);

  // Rounded cap at stroke start matching the edge taper.
  const startR = Math.max(0.45, baseWidthPx * 0.5 * (first.w ?? 1) * capEdgeTaper);
  const startAngle = Math.atan2(
    rightY[0]! - first.y * cssHeight,
    rightX[0]! - first.x * cssWidth,
  );
  ctx.arc(first.x * cssWidth, first.y * cssHeight, startR, startAngle, startAngle + Math.PI, true);
  ctx.closePath();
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
  const tool = v["tool"];
  if (tool === "text") {
    return (
      typeof v["id"] === "string" &&
      typeof v["color"] === "string" &&
      typeof v["text"] === "string" &&
      v["text"].trim().length > 0 &&
      typeof v["width"] === "number" &&
      Number.isFinite(v["width"]) &&
      Array.isArray(v["points"])
    );
  }
  return (
    typeof v["id"] === "string" &&
    (tool === "pen" || tool === "highlighter") &&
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

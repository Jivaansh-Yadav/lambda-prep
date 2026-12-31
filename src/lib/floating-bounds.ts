export interface FloatingPoint {
  x: number;
  y: number;
}

export interface FloatingSize {
  w: number;
  h: number;
}

export interface FloatingViewport {
  width: number;
  height: number;
}

export interface FloatingBoundsOptions {
  minW?: number | undefined;
  minH?: number | undefined;
  maxW?: number | undefined;
  maxH?: number | undefined;
  marginX?: number | undefined;
  topSafe?: number | undefined;
  bottomSafe?: number | undefined;
}

function clampNum(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function resolveMargins(viewport: FloatingViewport, options?: FloatingBoundsOptions) {
  const isNarrow = viewport.width <= 640;
  const marginX = options?.marginX ?? (isNarrow ? 10 : 12);
  const topSafe = options?.topSafe ?? (isNarrow ? 58 : 56);
  const bottomSafe = options?.bottomSafe ?? (isNarrow ? 12 : 16);
  return { marginX, topSafe, bottomSafe };
}

export function clampFloatingSize(
  size: FloatingSize,
  viewport: FloatingViewport,
  options?: FloatingBoundsOptions,
): FloatingSize {
  const { marginX, topSafe, bottomSafe } = resolveMargins(viewport, options);
  const availW = Math.max(120, Math.floor(viewport.width - marginX * 2));
  const availH = Math.max(120, Math.floor(viewport.height - topSafe - bottomSafe));
  const minW = Math.min(options?.minW ?? 260, availW);
  const minH = Math.min(options?.minH ?? 210, availH);
  const maxW = Math.min(options?.maxW ?? availW, availW);
  const maxH = Math.min(options?.maxH ?? availH, availH);
  return {
    w: Math.round(clampNum(size.w, minW, maxW)),
    h: Math.round(clampNum(size.h, minH, maxH)),
  };
}

export function clampFloatingPosition(
  pos: FloatingPoint,
  size: FloatingSize,
  viewport: FloatingViewport,
  options?: FloatingBoundsOptions,
): FloatingPoint {
  const { marginX, topSafe, bottomSafe } = resolveMargins(viewport, options);
  const maxX = Math.max(marginX, viewport.width - size.w - marginX);
  const maxY = Math.max(topSafe, viewport.height - size.h - bottomSafe);
  return {
    x: Math.round(clampNum(pos.x, marginX, maxX)),
    y: Math.round(clampNum(pos.y, topSafe, maxY)),
  };
}

export function clampFloatingResize(
  pos: FloatingPoint,
  nextSize: FloatingSize,
  viewport: FloatingViewport,
  options?: FloatingBoundsOptions,
): FloatingSize {
  const { marginX, bottomSafe } = resolveMargins(viewport, options);
  const maxWFromPos = Math.max(120, Math.floor(viewport.width - pos.x - marginX));
  const maxHFromPos = Math.max(120, Math.floor(viewport.height - pos.y - bottomSafe));
  return clampFloatingSize(nextSize, viewport, {
    ...options,
    maxW: options?.maxW !== undefined ? Math.min(options.maxW, maxWFromPos) : maxWFromPos,
    maxH: options?.maxH !== undefined ? Math.min(options.maxH, maxHFromPos) : maxHFromPos,
  });
}

export function fitFloatingRectToViewport(
  pos: FloatingPoint,
  size: FloatingSize,
  viewport: FloatingViewport,
  options?: FloatingBoundsOptions,
): { pos: FloatingPoint; size: FloatingSize } {
  const clampedSize = clampFloatingSize(size, viewport, options);
  const clampedPos = clampFloatingPosition(pos, clampedSize, viewport, options);
  return { pos: clampedPos, size: clampedSize };
}

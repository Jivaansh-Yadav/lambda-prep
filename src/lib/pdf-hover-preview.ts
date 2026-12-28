export const PDF_HOVER_PREVIEW_DELAY_MS = 200;
export const PDF_HOVER_PREVIEW_STATS_TTL_MS = 5 * 60 * 1000;

export interface HoverCardRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface HoverViewport {
  width: number;
  height: number;
}

export interface HoverPopoutRect {
  left: number;
  top: number;
  width: number;
  originX: number;
  originY: number;
}

/**
 * Computes a viewport-clamped popout rectangle centered over the hovered card.
 * Keeps the card visually "popping out" from its own center while preventing
 * clipping against screen edges.
 */
export function computeHoverPopoutRect(
  cardRect: HoverCardRect,
  viewport: HoverViewport,
  preferredWidth = 340,
  estimatedHeight = 196,
  margin = 12,
): HoverPopoutRect {
  const maxWidth = Math.max(200, viewport.width - margin * 2);
  const width = Math.min(Math.max(preferredWidth, cardRect.width + 44), maxWidth);

  const cardCenterX = cardRect.left + cardRect.width / 2;
  const cardCenterY = cardRect.top + cardRect.height / 2;

  const rawLeft = cardCenterX - width / 2;
  const maxLeft = Math.max(margin, viewport.width - width - margin);
  const left = Math.min(Math.max(rawLeft, margin), maxLeft);

  const rawTop = cardCenterY - estimatedHeight / 2;
  const maxTop = Math.max(margin, viewport.height - estimatedHeight - margin);
  const top = Math.min(Math.max(rawTop, margin), maxTop);

  // Transform origin anchored at the card center relative to the popout box.
  const originX = Math.min(Math.max(cardCenterX - left, 16), width - 16);
  const originY = Math.min(Math.max(cardCenterY - top, 16), estimatedHeight - 16);

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    originX: Math.round(originX),
    originY: Math.round(originY),
  };
}

/** Compact count formatter for views/comments (e.g. 999 -> "999", 1420 -> "1.4k"). */
export function formatCompactCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  const rounded = Math.round(count);
  if (rounded < 1000) return String(rounded);
  if (rounded < 1_000_000) {
    const val = rounded / 1000;
    return `${val >= 100 ? Math.round(val) : Number(val.toFixed(1))}k`;
  }
  const val = rounded / 1_000_000;
  return `${Number(val.toFixed(1))}M`;
}

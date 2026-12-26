/**
 * Pure normalized highlight-box calculation for in-PDF text search.
 *
 * Converts PDF.js text items (`transform` + `width` + `height` in PDF user
 * space, origin at bottom-left) into normalized `[0..1]` top-left overlay
 * rectangles so search highlights align accurately at every zoom level.
 */

export interface PdfSearchHighlightBox {
  id: string;
  pageNumber: number;
  matchIndex: number;
  /** Normalized `[0..1]` box coordinates relative to the rendered page. */
  x: number;
  y: number;
  w: number;
  h: number;
  snippet: string;
}

export interface PdfRawTextItem {
  str: string;
  transform: readonly number[];
  width: number;
  height: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Finds all matches of `query` inside a page's PDF.js text items and returns
 * normalized overlay rectangles (origin at top-left, `[0..1]`).
 */
export function extractPageSearchHighlights(
  pageNumber: number,
  items: readonly PdfRawTextItem[],
  pageWidth: number,
  pageHeight: number,
  query: string,
  caseSensitive: boolean,
  startMatchIndex = 0,
  maxMatches = 250,
): PdfSearchHighlightBox[] {
  const trimmed = query.trim();
  if (!trimmed || pageWidth <= 0 || pageHeight <= 0) return [];

  const needle = caseSensitive ? trimmed : trimmed.toLowerCase();
  const boxes: PdfSearchHighlightBox[] = [];

  for (const item of items) {
    if (!item.str) continue;
    const haystack = caseSensitive ? item.str : item.str.toLowerCase();
    let offset = 0;

    while (offset < haystack.length) {
      const idx = haystack.indexOf(needle, offset);
      if (idx === -1) break;

      const t = item.transform;
      const tx = typeof t[4] === "number" ? t[4] : 0;
      const ty = typeof t[5] === "number" ? t[5] : 0;
      const fontSizeX = Math.hypot(typeof t[0] === "number" ? t[0] : 0, typeof t[1] === "number" ? t[1] : 0);
      const fontSizeY = Math.hypot(typeof t[2] === "number" ? t[2] : 0, typeof t[3] === "number" ? t[3] : 0);
      const rawHeight = item.height > 0 ? item.height : Math.max(fontSizeY, fontSizeX, 10);
      const rawWidth = item.width > 0 ? item.width : Math.max(1, item.str.length * rawHeight * 0.5);

      const len = item.str.length;
      const startFrac = idx / len;
      const widthFrac = Math.min(1 - startFrac, needle.length / len);

      const boxLeft = tx + rawWidth * startFrac;
      const boxWidth = Math.max(rawHeight * 0.45, rawWidth * widthFrac);
      // PDF y-axis points up; add slight vertical padding so ascenders/descenders fit cleanly.
      const padY = rawHeight * 0.16;
      const boxTopPdf = ty + rawHeight + padY * 0.5;
      const boxHeight = rawHeight + padY;

      const x = clamp01(boxLeft / pageWidth);
      const y = clamp01((pageHeight - boxTopPdf) / pageHeight);
      const w = clamp01(boxWidth / pageWidth);
      const h = clamp01(boxHeight / pageHeight);

      const matchIndex = startMatchIndex + boxes.length;
      const snipStart = Math.max(0, idx - 18);
      const snipEnd = Math.min(item.str.length, idx + needle.length + 22);

      boxes.push({
        id: `p${pageNumber}_m${matchIndex}`,
        pageNumber,
        matchIndex,
        x,
        y,
        w: Math.max(0.008, w),
        h: Math.max(0.012, h),
        snippet: item.str.slice(snipStart, snipEnd).trim(),
      });

      if (matchIndex + 1 >= maxMatches) {
        return boxes;
      }
      offset = idx + Math.max(1, needle.length);
    }
  }

  return boxes;
}

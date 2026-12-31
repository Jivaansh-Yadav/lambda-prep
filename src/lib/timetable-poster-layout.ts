import type { GapPlanItem } from '@/lib/study-companion';
import type { ExamTimetable } from '@/lib/timetables';

export const POSTER_W = 1240;
export const POSTER_H = 1754;
export const POSTER_FRAME_INSET = 38;

export interface PosterTint {
  id: string;
  /** Subtle card gradient top stop */
  top: string;
  /** Subtle card gradient bottom stop */
  bottom: string;
  /** Dotted card border color */
  border: string;
  /** Deep legible ink accent (dates, number badge, connector dot) */
  accent: string;
  /** Soft highlighter swipe behind subject title */
  highlight: string;
  /** Washi tape strip tint */
  tape: string;
  /** Soft ambient shadow tint */
  shadow: string;
}

export const PASTEL_CARD_TINTS: readonly PosterTint[] = [
  {
    id: 'sky',
    top: '#F7FBFF',
    bottom: '#E6F2FF',
    border: '#7EB3EE',
    accent: '#2864A8',
    highlight: 'rgba(186, 224, 255, 0.58)',
    tape: 'rgba(165, 212, 255, 0.62)',
    shadow: 'rgba(92, 146, 208, 0.14)',
  },
  {
    id: 'blush',
    top: '#FFF8FB',
    bottom: '#FFEAF2',
    border: '#EC9CB9',
    accent: '#A9416B',
    highlight: 'rgba(255, 204, 224, 0.55)',
    tape: 'rgba(252, 194, 216, 0.62)',
    shadow: 'rgba(214, 118, 156, 0.14)',
  },
  {
    id: 'mint',
    top: '#F5FDFA',
    bottom: '#E3F8EF',
    border: '#7BCBB0',
    accent: '#217A5E',
    highlight: 'rgba(184, 240, 219, 0.58)',
    tape: 'rgba(162, 228, 204, 0.62)',
    shadow: 'rgba(84, 178, 146, 0.14)',
  },
  {
    id: 'lavender',
    top: '#FAF8FF',
    bottom: '#EFE8FF',
    border: '#B19CEB',
    accent: '#5E42A6',
    highlight: 'rgba(216, 204, 255, 0.56)',
    tape: 'rgba(204, 189, 252, 0.62)',
    shadow: 'rgba(138, 114, 212, 0.14)',
  },
  {
    id: 'peach',
    top: '#FFF9F4',
    bottom: '#FFEEDD',
    border: '#F0AE80',
    accent: '#AC5624',
    highlight: 'rgba(255, 216, 186, 0.58)',
    tape: 'rgba(252, 206, 168, 0.62)',
    shadow: 'rgba(222, 140, 82, 0.14)',
  },
];

export const TIGHT_GAP_TINT: PosterTint = {
  id: 'rose-tight',
  top: '#FFF6F8',
  bottom: '#FFE2E9',
  border: '#E87F9B',
  accent: '#B02A4F',
  highlight: 'rgba(255, 192, 209, 0.60)',
  tape: 'rgba(248, 174, 194, 0.66)',
  shadow: 'rgba(214, 92, 124, 0.16)',
};

export const CAUTION_GAP_TINT: PosterTint = {
  id: 'honey-caution',
  top: '#FFFDF4',
  bottom: '#FFF1C8',
  border: '#E6B756',
  accent: '#94620D',
  highlight: 'rgba(255, 231, 160, 0.60)',
  tape: 'rgba(250, 218, 140, 0.66)',
  shadow: 'rgba(206, 156, 52, 0.16)',
};

export const MOTIVATIONAL_QUOTES: readonly string[] = [
  'Little steps every single day add up to big, sparkly results. You got this!',
  'Stick this on your wall, take a deep breath, and tick off one paper at a time.',
  'Steady effort beats late-night panic. Ten honest minutes today builds calm tomorrow.',
  'Every practice question you solve is one fewer surprise waiting in the exam hall.',
  'Rest is part of revision too. A happy, rested brain catches marks a tired one misses.',
  'Progress feels quiet right until everything clicks together. Keep showing up!',
  'You do not have to be perfect on page one — just keep writing your best story.',
  'Ordinary study days are what make exam morning feel peaceful instead of scary.',
  'Cross each exam off with a big smile. One step closer to celebrating!',
  'Read every question twice, trust your prep, and shine bright in the hall.',
];

export interface PosterExamMeta {
  /** Optional display time string, e.g. "10:15 a.m." */
  startTime?: string;
  /** Optional duration string, e.g. "2 hrs." */
  duration?: string;
}

export interface PosterCardNode {
  item: GapPlanItem;
  globalIndex: number; // 0-based overall chronological index
  row: number;
  col: 0 | 1;
  direction: 'ltr' | 'rtl';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Subtle playful tilt in radians (very gentle, handmade art vibe) */
  tiltRad: number;
  tint: PosterTint;
  meta: PosterExamMeta | null;
}

export interface PosterConnector {
  fromIndex: number;
  toIndex: number;
  kind: 'horizontal' | 'vertical-turn';
  x1: number;
  y1: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x2: number;
  y2: number;
  label: string;
  labelX: number;
  labelY: number;
  isTight: boolean;
  isCaution: boolean;
  accentColor: string;
  bgColor: string;
  borderColor: string;
  /** Direction angle in radians at the end point for drawing a tiny cute arrowhead */
  endAngleRad: number;
}

export interface PosterPageLayout {
  pageIndex: number; // 0-based
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  headerBottomY: number;
  footerTopY: number;
  cards: PosterCardNode[];
  connectors: PosterConnector[];
  /** Optional empty companion slot on the last row if card count is odd */
  emptySlot: { x: number; y: number; w: number; h: number } | null;
  /** True when the next page continues this roadmap */
  hasNextPageConnector: boolean;
  /** True when this page continues from the previous page */
  hasPrevPageConnector: boolean;
}

export function getCardTint(item: GapPlanItem, globalIndex: number): PosterTint {
  if (item.isTight) return TIGHT_GAP_TINT;
  if (item.gapDaysFromPrev !== null && item.gapDaysFromPrev === 3) return CAUTION_GAP_TINT;
  return PASTEL_CARD_TINTS[globalIndex % PASTEL_CARD_TINTS.length]!;
}

export function formatShortGapBadge(item: GapPlanItem): string {
  if (item.gapDaysFromPrev === null) return 'Start!';
  if (item.gapDaysFromPrev === 0) return 'Same day!';
  if (item.gapDaysFromPrev === 1) return '1d · tight!';
  if (item.gapDaysFromPrev === 2) return '2d · tight';
  return `${item.gapDaysFromPrev}d gap`;
}

export function formatCommaSubjects(raw: string): string {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}

export interface FittedSubjectBlock {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  truncated: boolean;
}

export const CARD_SUBJECT_FONT_SIZES = [
  36, 34, 32, 30, 28, 26, 24, 22, 20, 19, 18, 17, 16, 15, 14, 13, 12,
] as const;

/** Wraps text cleanly within `maxWidth` for a given `sizePx`, breaking ultra-long tokens if needed. */
export function wrapTextToWidth(
  text: string,
  maxWidth: number,
  sizePx: number,
  measureWidth: (segment: string, fontSize: number) => number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const rawLines: string[] = [];
  let current = words[0]!;
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (measureWidth(candidate, sizePx) <= maxWidth) {
      current = candidate;
    } else {
      rawLines.push(current);
      current = words[i]!;
    }
  }
  rawLines.push(current);

  const out: string[] = [];
  for (const line of rawLines) {
    if (measureWidth(line, sizePx) <= maxWidth || line.length < 4) {
      out.push(line);
      continue;
    }
    let buf = '';
    for (const ch of line) {
      if (measureWidth(buf + ch, sizePx) > maxWidth && buf.length > 0) {
        out.push(buf);
        buf = ch;
      } else {
        buf += ch;
      }
    }
    if (buf) out.push(buf);
  }
  return out;
}

export function computeCardSubjectLineHeight(sizePx: number): number {
  const ratio = sizePx <= 15 ? 1.15 : sizePx <= 19 ? 1.2 : 1.24;
  return Math.round(sizePx * ratio);
}

/**
 * Fits a card's subject list inside `(maxWidth, maxHeight)` by stepping cleanly from 36px down to 12px.
 * Never returns an unwrapped oversized fallback line.
 */
export function fitCardSubjectText({
  text,
  maxWidth,
  maxHeight,
  measureWidth,
}: {
  text: string;
  maxWidth: number;
  maxHeight: number;
  measureWidth: (segment: string, fontSize: number) => number;
}): FittedSubjectBlock {
  let fallbackLines: string[] = [''];
  let fallbackSize: number = CARD_SUBJECT_FONT_SIZES[CARD_SUBJECT_FONT_SIZES.length - 1]!;
  let fallbackLineH = computeCardSubjectLineHeight(fallbackSize);

  for (const size of CARD_SUBJECT_FONT_SIZES) {
    const candidateLines = wrapTextToWidth(text, maxWidth, size, measureWidth);
    const lineH = computeCardSubjectLineHeight(size);
    fallbackLines = candidateLines;
    fallbackSize = size;
    fallbackLineH = lineH;

    if (candidateLines.length * lineH <= maxHeight) {
      return {
        fontSize: size,
        lineHeight: lineH,
        lines: candidateLines,
        truncated: false,
      };
    }
  }

  const maxLines = Math.max(1, Math.floor(maxHeight / fallbackLineH));
  const clamped = fallbackLines.slice(0, maxLines);
  const wasTruncated = fallbackLines.length > maxLines;
  if (wasTruncated) {
    let last = (clamped[maxLines - 1] ?? '').replace(/[,\s]+$/, '');
    while (last.length > 0 && measureWidth(`${last}...`, fallbackSize) > maxWidth) {
      last = last.slice(0, -1).replace(/[,\s]+$/, '');
    }
    clamped[maxLines - 1] = last ? `${last}...` : '...';
  }

  return {
    fontSize: fallbackSize,
    lineHeight: fallbackLineH,
    lines: clamped,
    truncated: wasTruncated,
  };
}

export function buildTimetableTimeLookup(timetable: ExamTimetable): Record<string, PosterExamMeta> {
  const map: Record<string, PosterExamMeta> = {};
  for (const entry of timetable.entries) {
    const firstSlot = entry.slots[0];
    if (!firstSlot) continue;
    map[entry.id] = {
      startTime: firstSlot.startTime,
      duration: firstSlot.duration,
    };
  }
  return map;
}

/** Splits chronological papers into balanced poster pages so every card stays big and spacious. */
export function chunkPosterPages<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  // Typical personalized student schedule (1–10 papers) fits on ONE iconic A4 wall poster!
  if (items.length <= 10) return [[...items]];
  // Larger schedules (e.g. full 19-day board timetable) use 8 big cards per page for maximum readability.
  const perPage = 8;
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) {
    pages.push(items.slice(i, i + perPage));
  }
  return pages;
}

/** Gentle alternating micro-tilt so cards look hand-pinned without hurting readability. */
const TILT_PATTERN_DEG = [-0.85, 0.75, 0.65, -0.7, -0.6, 0.85, 0.7, -0.8, -0.55, 0.65] as const;

export function buildTimetablePosterLayout({
  gapPlan,
  timeLookup,
}: {
  gapPlan: readonly GapPlanItem[];
  timeLookup?: Readonly<Record<string, PosterExamMeta>>;
}): PosterPageLayout[] {
  const chunks = chunkPosterPages(gapPlan);
  const totalPages = chunks.length;
  const sideMargin = 88;
  const colGap = 114; // Wide cozy center lane for the horizontal dashed path + gap pill
  const cardW = (POSTER_W - sideMargin * 2 - colGap) / 2; // 475px! Big & bold on A4.

  let globalCursor = 0;

  return chunks.map((pageItems, pageIndex) => {
    const isFirstPage = pageIndex === 0;
    const isLastPage = pageIndex === totalPages - 1;

    const headerBottomY = isFirstPage ? 256 : 162;
    const footerTopY = isLastPage ? POSTER_H - 282 : POSTER_H - 118;

    const usableTop = headerBottomY + (isFirstPage ? 38 : 30);
    const usableBottom = footerTopY - 26;
    const availableH = Math.max(260, usableBottom - usableTop);

    const rowCount = Math.max(1, Math.ceil(pageItems.length / 2));

    // Generous row gaps & big plush card heights tailored to row count
    const idealRowGap = rowCount === 1 ? 80 : rowCount === 2 ? 84 : rowCount === 3 ? 76 : rowCount === 4 ? 64 : 58;
    const maxCardH = rowCount === 1 ? 300 : rowCount === 2 ? 276 : rowCount === 3 ? 252 : rowCount === 4 ? 226 : 186;
    const computedCardH = Math.floor((availableH - idealRowGap * (rowCount - 1)) / rowCount);
    const cardH = Math.max(150, Math.min(maxCardH, computedCardH));
    const rowGap = rowCount > 1
      ? Math.max(48, Math.min(92, Math.floor((availableH - cardH * rowCount) / (rowCount - 1))))
      : 0;

    const gridH = cardH * rowCount + rowGap * (rowCount - 1);
    const startY = usableTop + Math.max(0, Math.floor((availableH - gridH) / 2));

    const cards: PosterCardNode[] = pageItems.map((item, localIdx) => {
      const globalIndex = globalCursor + localIdx;
      const row = Math.floor(localIdx / 2);
      const posInRow = localIdx % 2;
      const direction: 'ltr' | 'rtl' = row % 2 === 0 ? 'ltr' : 'rtl';
      const col: 0 | 1 = direction === 'ltr' ? (posInRow as 0 | 1) : ((1 - posInRow) as 0 | 1);

      const x = sideMargin + col * (cardW + colGap);
      const y = startY + row * (cardH + rowGap);
      const tiltDeg = TILT_PATTERN_DEG[globalIndex % TILT_PATTERN_DEG.length] ?? 0;

      return {
        item,
        globalIndex,
        row,
        col,
        direction,
        x,
        y,
        w: cardW,
        h: cardH,
        tiltRad: (tiltDeg * Math.PI) / 180,
        tint: getCardTint(item, globalIndex),
        meta: timeLookup?.[item.id] ?? null,
      };
    });

    // Optional cute companion doodle slot when the last row has only 1 card
    let emptySlot: { x: number; y: number; w: number; h: number } | null = null;
    if (cards.length > 0 && cards.length % 2 === 1) {
      const lastCard = cards[cards.length - 1]!;
      const emptyCol: 0 | 1 = lastCard.col === 0 ? 1 : 0;
      emptySlot = {
        x: sideMargin + emptyCol * (cardW + colGap),
        y: lastCard.y,
        w: cardW,
        h: cardH,
      };
    }

    // Build graceful serpentine connectors linking cards chronologically
    const connectors: PosterConnector[] = [];
    for (let i = 0; i < cards.length - 1; i += 1) {
      const from = cards[i]!;
      const to = cards[i + 1]!;
      const sameRow = from.row === to.row;
      const targetTint = to.tint;
      const isTight = to.item.isTight;
      const isCaution = !isTight && to.item.gapDaysFromPrev === 3;

      if (sameRow) {
        const goingRight = to.col > from.col;
        const x1 = goingRight ? from.x + from.w + 4 : from.x - 4;
        const x2 = goingRight ? to.x - 4 : to.x + to.w + 4;
        const midY = from.y + from.h / 2;
        const waveAmp = i % 4 === 0 ? -16 : 16;
        connectors.push({
          fromIndex: from.globalIndex,
          toIndex: to.globalIndex,
          kind: 'horizontal',
          x1,
          y1: midY,
          cx1: x1 + (x2 - x1) * 0.32,
          cy1: midY + waveAmp,
          cx2: x1 + (x2 - x1) * 0.68,
          cy2: midY - waveAmp,
          x2,
          y2: midY,
          label: formatShortGapBadge(to.item),
          labelX: (x1 + x2) / 2,
          labelY: midY,
          isTight,
          isCaution,
          accentColor: targetTint.accent,
          bgColor: isTight ? '#FFF0F4' : isCaution ? '#FFF9E2' : '#FFFFFF',
          borderColor: targetTint.border,
          endAngleRad: goingRight ? 0 : Math.PI,
        });
      } else {
        // Gentle S-curve dropping cordially from bottom-center of `from` to top-center of `to`
        const x1 = from.x + from.w / 2;
        const y1 = from.y + from.h + 4;
        const x2 = to.x + to.w / 2;
        const y2 = to.y - 4;
        const swing = from.col === 1 ? 54 : -54;
        const midY = (y1 + y2) / 2;
        connectors.push({
          fromIndex: from.globalIndex,
          toIndex: to.globalIndex,
          kind: 'vertical-turn',
          x1,
          y1,
          cx1: x1 + swing,
          cy1: y1 + (y2 - y1) * 0.38,
          cx2: x2 - swing,
          cy2: y1 + (y2 - y1) * 0.62,
          x2,
          y2,
          label: formatShortGapBadge(to.item),
          labelX: (x1 + x2) / 2,
          labelY: midY,
          isTight,
          isCaution,
          accentColor: targetTint.accent,
          bgColor: isTight ? '#FFF0F4' : isCaution ? '#FFF9E2' : '#FFFFFF',
          borderColor: targetTint.border,
          endAngleRad: Math.PI / 2,
        });
      }
    }

    globalCursor += pageItems.length;

    return {
      pageIndex,
      totalPages,
      isFirstPage,
      isLastPage,
      headerBottomY,
      footerTopY,
      cards,
      connectors,
      emptySlot,
      hasNextPageConnector: !isLastPage,
      hasPrevPageConnector: !isFirstPage,
    };
  });
}

import { describe, expect, it } from 'vitest';
import type { GapPlanItem } from '@/lib/study-companion';
import {
  buildTimetablePosterLayout,
  CAUTION_GAP_TINT,
  chunkPosterPages,
  fitCardSubjectText,
  formatShortGapBadge,
  getCardTint,
  PASTEL_CARD_TINTS,
  POSTER_FRAME_INSET,
  POSTER_H,
  POSTER_W,
  TIGHT_GAP_TINT,
} from '@/lib/timetable-poster-layout';

function makeItems(count: number): GapPlanItem[] {
  return Array.from({ length: count }, (_, i) => {
    const gap = i === 0 ? null : i % 3 === 1 ? 1 : i % 3 === 2 ? 3 : 4;
    return {
      id: `exam-${i + 1}`,
      isoDate: `2027-02-${String(15 + i).padStart(2, '0')}`,
      dateLabel: `Feb ${15 + i}, 2027`,
      dayLabel: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'][i % 5]!,
      subjectLabel: `Subject ${i + 1}`,
      catalogueSubject: null,
      gapDaysFromPrev: gap,
      isTight: gap !== null && gap <= 2,
    };
  });
}

describe('timetable poster layout engine', () => {
  it('fits typical student schedules (up to 10 papers) onto a single A4 wall poster', () => {
    expect(chunkPosterPages(makeItems(6))).toHaveLength(1);
    expect(chunkPosterPages(makeItems(10))).toHaveLength(1);
    // Full board timetable (19 papers) paginates into spacious 8-card pages
    const full = chunkPosterPages(makeItems(19));
    expect(full.map((p) => p.length)).toEqual([8, 8, 3]);
  });

  it('orders rows in a serpentine snake flow and connects every paper chronologically', () => {
    const pages = buildTimetablePosterLayout({ gapPlan: makeItems(6) });
    expect(pages).toHaveLength(1);
    const page = pages[0]!;
    expect(page.cards).toHaveLength(6);

    // Row 0: left -> right
    expect(page.cards[0]!.col).toBe(0);
    expect(page.cards[1]!.col).toBe(1);
    // Row 1: right -> left
    expect(page.cards[2]!.col).toBe(1);
    expect(page.cards[3]!.col).toBe(0);
    // Row 2: left -> right
    expect(page.cards[4]!.col).toBe(0);
    expect(page.cards[5]!.col).toBe(1);

    // Exactly N-1 connectors linking consecutive chronological indices
    expect(page.connectors).toHaveLength(5);
    expect(page.connectors.map((c) => [c.fromIndex, c.toIndex, c.kind])).toEqual([
      [0, 1, 'horizontal'],
      [1, 2, 'vertical-turn'],
      [2, 3, 'horizontal'],
      [3, 4, 'vertical-turn'],
      [4, 5, 'horizontal'],
    ]);
  });

  it('keeps all cards strictly inside the dotted frame without overlapping each other or footer', () => {
    for (const count of [1, 4, 7, 10, 19]) {
      const pages = buildTimetablePosterLayout({ gapPlan: makeItems(count) });
      for (const page of pages) {
        for (let i = 0; i < page.cards.length; i += 1) {
          const a = page.cards[i]!;
          expect(a.x).toBeGreaterThan(POSTER_FRAME_INSET + 20);
          expect(a.x + a.w).toBeLessThan(POSTER_W - POSTER_FRAME_INSET - 20);
          expect(a.y).toBeGreaterThan(page.headerBottomY);
          expect(a.y + a.h).toBeLessThan(page.footerTopY);
          expect(a.h).toBeGreaterThanOrEqual(150);
          expect(a.w).toBeGreaterThanOrEqual(440);

          for (let j = i + 1; j < page.cards.length; j += 1) {
            const b = page.cards[j]!;
            const overlapsX = a.x < b.x + b.w && a.x + a.w > b.x;
            const overlapsY = a.y < b.y + b.h && a.y + a.h > b.y;
            expect(overlapsX && overlapsY).toBe(false);
          }
        }
        // Every page strictly keeps poster bounds
        expect(page.footerTopY).toBeLessThan(POSTER_H);
      }
    }
  });

  it('provides an empty companion doodle slot only when a page has an odd card count', () => {
    expect(buildTimetablePosterLayout({ gapPlan: makeItems(6) })[0]!.emptySlot).toBeNull();
    const oddPage = buildTimetablePosterLayout({ gapPlan: makeItems(7) })[0]!;
    expect(oddPage.emptySlot).not.toBeNull();
    expect(oddPage.emptySlot!.w).toBe(oddPage.cards[6]!.w);
  });

  it('assigns pastel tints and concise gap badges accurately', () => {
    const items = makeItems(4);
    expect(formatShortGapBadge(items[0]!)).toBe('Start!');
    expect(formatShortGapBadge(items[1]!)).toBe('1d · tight!');
    expect(formatShortGapBadge(items[2]!)).toBe('3d gap');
    expect(formatShortGapBadge(items[3]!)).toBe('4d gap');

    expect(getCardTint(items[1]!, 1)).toBe(TIGHT_GAP_TINT);
    expect(getCardTint(items[2]!, 2)).toBe(CAUTION_GAP_TINT);
    expect(getCardTint(items[0]!, 0)).toBe(PASTEL_CARD_TINTS[0]);
  });

  it('wraps dense multi-subject lists cleanly inside card width and scales font proportionally', () => {
    const approxMeasure = (segment: string, fontSize: number) => segment.length * fontSize * 0.52;
    const maxWidth = 405;
    const maxHeight = 116;

    const single = fitCardSubjectText({
      text: 'Mathematics',
      maxWidth,
      maxHeight,
      measureWidth: approxMeasure,
    });
    expect(single.fontSize).toBe(36);
    expect(single.lines).toEqual(['Mathematics']);
    expect(single.truncated).toBe(false);

    const mar19Languages =
      'Ao-Naga, Assamese, Bengali, Bhasha Indonesia, Dzongkha, Garo, Gujarati, Kannada, Khasi, Lepcha, Mizo, Malayalam, Marathi, Nepali, Odia, Punjabi, Sanskrit, Tamil, Tangkhul, Telugu, Urdu, Arabic, Chinese, French, German, Modern Armenian, Portuguese, Spanish, Thai, Tibetan';
    const dense = fitCardSubjectText({
      text: mar19Languages,
      maxWidth,
      maxHeight,
      measureWidth: approxMeasure,
    });
    expect(dense.fontSize).toBeLessThan(24);
    expect(dense.fontSize).toBeGreaterThanOrEqual(12);
    expect(dense.lines.length).toBeGreaterThan(1);
    expect(dense.lines.length * dense.lineHeight).toBeLessThanOrEqual(maxHeight);
    for (const line of dense.lines) {
      expect(approxMeasure(line, dense.fontSize)).toBeLessThanOrEqual(maxWidth);
    }

    const extreme = fitCardSubjectText({
      text: Array.from({ length: 60 }, (_, i) => `AppliedSubjectName${i + 1}`).join(', '),
      maxWidth,
      maxHeight,
      measureWidth: approxMeasure,
    });
    expect(extreme.fontSize).toBe(12);
    expect(extreme.truncated).toBe(true);
    expect(extreme.lines.length * extreme.lineHeight).toBeLessThanOrEqual(maxHeight);
    expect(extreme.lines[extreme.lines.length - 1]!.endsWith('...')).toBe(true);
    for (const line of extreme.lines) {
      expect(approxMeasure(line, extreme.fontSize)).toBeLessThanOrEqual(maxWidth);
    }
  });
});

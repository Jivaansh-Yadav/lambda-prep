import { describe, expect, it } from 'vitest';
import {
  PDF_HOVER_PREVIEW_DELAY_MS,
  PDF_HOVER_PREVIEW_STATS_TTL_MS,
  computeHoverPopoutRect,
  formatCompactCount,
} from './pdf-hover-preview';

describe('pdf-hover-preview helpers', () => {
  it('uses a 200ms hover delay and 5-minute stats TTL', () => {
    expect(PDF_HOVER_PREVIEW_DELAY_MS).toBe(200);
    expect(PDF_HOVER_PREVIEW_STATS_TTL_MS).toBe(5 * 60 * 1000);
  });

  it('centers the popout over a card with plenty of viewport room', () => {
    const rect = computeHoverPopoutRect(
      { left: 500, top: 300, width: 200, height: 150 },
      { width: 1440, height: 900 },
      340,
      200,
      12,
    );
    expect(rect.width).toBe(340);
    expect(rect.left).toBe(430);
    expect(rect.top).toBe(275);
    expect(rect.originX).toBe(170);
    expect(rect.originY).toBe(100);
  });

  it('clamps near the left and top viewport edges', () => {
    const rect = computeHoverPopoutRect(
      { left: 4, top: 8, width: 190, height: 140 },
      { width: 1280, height: 720 },
      340,
      200,
      12,
    );
    expect(rect.left).toBe(12);
    expect(rect.top).toBe(12);
    expect(rect.originX).toBeGreaterThanOrEqual(16);
    expect(rect.originY).toBeGreaterThanOrEqual(16);
  });

  it('clamps near the right and bottom viewport edges', () => {
    const rect = computeHoverPopoutRect(
      { left: 1220, top: 680, width: 200, height: 160 },
      { width: 1440, height: 860 },
      340,
      200,
      12,
    );
    expect(rect.left + rect.width).toBeLessThanOrEqual(1440 - 12);
    expect(rect.top + 200).toBeLessThanOrEqual(860 - 12);
  });

  it('formats compact counts cleanly', () => {
    expect(formatCompactCount(0)).toBe('0');
    expect(formatCompactCount(-5)).toBe('0');
    expect(formatCompactCount(42)).toBe('42');
    expect(formatCompactCount(999)).toBe('999');
    expect(formatCompactCount(1200)).toBe('1.2k');
    expect(formatCompactCount(15000)).toBe('15k');
    expect(formatCompactCount(125400)).toBe('125k');
    expect(formatCompactCount(1_440_000)).toBe('1.4M');
    expect(formatCompactCount(1_460_000)).toBe('1.5M');
  });
});

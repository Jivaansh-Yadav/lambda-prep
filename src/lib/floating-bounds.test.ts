import { describe, expect, it } from 'vitest';
import {
  clampFloatingPosition,
  clampFloatingResize,
  clampFloatingSize,
  fitFloatingRectToViewport,
} from './floating-bounds';

describe('floating-bounds', () => {
  it('shrinks oversized restore panels inside 390x844 mobile viewport', () => {
    const res = clampFloatingSize({ w: 380, h: 460 }, { width: 390, height: 844 }, {
      minW: 260,
      minH: 240,
    });
    expect(res.w).toBe(370);
    expect(res.h).toBe(460);
  });

  it('never lets a floating window cross right or bottom edges on drag', () => {
    const pos = clampFloatingPosition(
      { x: 270, y: 790 },
      { w: 362, h: 380 },
      { width: 390, height: 844 },
    );
    expect(pos.x).toBe(18);
    expect(pos.y).toBe(452);
    expect(pos.x + 362).toBeLessThanOrEqual(390 - 10);
    expect(pos.y + 380).toBeLessThanOrEqual(844 - 12);
  });

  it('respects current top-left anchor so right/bottom edges stay in view on resize', () => {
    const next = clampFloatingResize(
      { x: 24, y: 100 },
      { w: 420, h: 800 },
      { width: 390, height: 844 },
      { minW: 260, minH: 210 },
    );
    expect(next.w).toBe(356);
    expect(next.h).toBe(732);
    expect(24 + next.w).toBeLessThanOrEqual(390 - 10);
    expect(100 + next.h).toBeLessThanOrEqual(844 - 12);
  });

  it('re-clamps desktop-positioned window after shrinking to phone size', () => {
    const fitted = fitFloatingRectToViewport(
      { x: 960, y: 360 },
      { w: 480, h: 380 },
      { width: 390, height: 844 },
      { minW: 260, minH: 210 },
    );
    expect(fitted.size.w).toBe(370);
    expect(fitted.pos.x).toBe(10);
    expect(fitted.pos.x + fitted.size.w).toBeLessThanOrEqual(380);
    expect(fitted.pos.y + fitted.size.h).toBeLessThanOrEqual(832);
  });
});

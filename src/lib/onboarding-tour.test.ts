import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_STORAGE_KEYS,
  computeAutoScrollTop,
  computeBackdropCutoutPanels,
  computeSpotlightRect,
  computeTooltipPlacement,
  markOnboardingTourCompleted,
  resetOnboardingTour,
  shouldShowOnboardingTour,
  shouldUseTourBlur,
  type StorageLike,
} from './onboarding-tour';

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

describe('onboarding tour persistence', () => {
  it('shows on first visit and persists completion per tour id', () => {
    const storage = createMemoryStorage();
    expect(shouldShowOnboardingTour(storage, 'watch')).toBe(true);
    expect(shouldShowOnboardingTour(storage, 'bookmarks')).toBe(true);

    markOnboardingTourCompleted(storage, 'watch');
    expect(storage.getItem(ONBOARDING_STORAGE_KEYS.watch)).toBe('done');
    expect(shouldShowOnboardingTour(storage, 'watch')).toBe(false);
    expect(shouldShowOnboardingTour(storage, 'bookmarks')).toBe(true);

    resetOnboardingTour(storage, 'watch');
    expect(shouldShowOnboardingTour(storage, 'watch')).toBe(true);
  });

  it('clears legacy v1 and v2 completion keys so returning viewers see the updated v3 tour', () => {
    const storage = createMemoryStorage();
    storage.setItem('lambda-prep:tour:watch:v1', 'done');
    storage.setItem('lambda-prep:tour:bookmarks:v1', 'done');
    storage.setItem('lambda-prep:tour:watch:v2', 'done');
    storage.setItem('lambda-prep:tour:bookmarks:v2', 'done');

    expect(shouldShowOnboardingTour(storage, 'watch')).toBe(true);
    expect(storage.getItem('lambda-prep:tour:watch:v1')).toBeNull();
    expect(storage.getItem('lambda-prep:tour:bookmarks:v1')).toBeNull();
    expect(storage.getItem('lambda-prep:tour:watch:v2')).toBeNull();
    expect(storage.getItem('lambda-prep:tour:bookmarks:v2')).toBeNull();
    expect(ONBOARDING_STORAGE_KEYS.watch).toContain(':v3');
  });

  it('handles missing or throwing storage gracefully', () => {
    expect(shouldShowOnboardingTour(null, 'watch')).toBe(false);
    const broken: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(shouldShowOnboardingTour(broken, 'watch')).toBe(false);
    expect(() => markOnboardingTourCompleted(broken, 'watch')).not.toThrow();
    expect(() => resetOnboardingTour(broken, 'watch')).not.toThrow();
  });
});

describe('computeSpotlightRect', () => {
  it('adds padding and clamps cleanly to viewport edges', () => {
    const rect = computeSpotlightRect(
      { left: 2, top: 4, width: 100, height: 40 },
      { width: 390, height: 844 },
      8,
    );
    expect(rect).toEqual({ left: 0, top: 0, width: 110, height: 52 });
  });
});

describe('computeBackdropCutoutPanels', () => {
  it('covers the entire viewport with a single top panel when no target is active', () => {
    const panels = computeBackdropCutoutPanels(null, { width: 1200, height: 800 });
    expect(panels.top).toEqual({ left: 0, top: 0, width: 1200, height: 800 });
    expect(panels.left.width).toBe(0);
    expect(panels.right.width).toBe(0);
    expect(panels.bottom.height).toBe(0);
  });

  it('creates 4 non-overlapping edge panels framing the spotlight cutout', () => {
    const panels = computeBackdropCutoutPanels(
      { left: 200, top: 150, width: 300, height: 80 },
      { width: 1000, height: 700 },
    );
    expect(panels.top).toEqual({ left: 0, top: 0, width: 1000, height: 150 });
    expect(panels.bottom).toEqual({ left: 0, top: 230, width: 1000, height: 470 });
    expect(panels.left).toEqual({ left: 0, top: 150, width: 200, height: 80 });
    expect(panels.right).toEqual({ left: 500, top: 150, width: 500, height: 80 });
  });
});

describe('computeTooltipPlacement', () => {
  it('centers when spotlight is null or explicitly centered', () => {
    const placed = computeTooltipPlacement({
      spotlight: null,
      viewport: { width: 1440, height: 900 },
      cardSize: { width: 400, height: 260 },
      preferredPlacement: 'bottom',
    });
    expect(placed.mode).toBe('centered');
    expect(placed.x).toBe(520);
    expect(placed.y).toBe(320);
    expect(placed.arrowSide).toBeNull();
  });

  it('places below target when space permits and flips above near viewport bottom', () => {
    const below = computeTooltipPlacement({
      spotlight: { left: 200, top: 120, width: 400, height: 50 },
      viewport: { width: 1440, height: 900 },
      cardSize: { width: 360, height: 220 },
      preferredPlacement: 'bottom',
    });
    expect(below.mode).toBe('anchored');
    expect(below.placement).toBe('bottom');
    expect(below.arrowSide).toBe('top');
    expect(below.y).toBe(184);

    const flipped = computeTooltipPlacement({
      spotlight: { left: 200, top: 760, width: 400, height: 56 },
      viewport: { width: 1440, height: 900 },
      cardSize: { width: 360, height: 220 },
      preferredPlacement: 'bottom',
    });
    expect(flipped.placement).toBe('top');
    expect(flipped.arrowSide).toBe('bottom');
    expect(flipped.y + 220).toBeLessThanOrEqual(760);
  });

  it('clamps card inside a 390x844 mobile viewport', () => {
    const mobile = computeTooltipPlacement({
      spotlight: { left: 310, top: 90, width: 68, height: 42 },
      viewport: { width: 390, height: 844 },
      cardSize: { width: 380, height: 240 },
      preferredPlacement: 'right',
    });
    expect(mobile.width).toBeLessThanOrEqual(366);
    expect(mobile.x).toBeGreaterThanOrEqual(12);
    expect(mobile.x + mobile.width).toBeLessThanOrEqual(378);
    expect(mobile.placement).toBe('bottom');
  });
});

describe('shouldUseTourBlur', () => {
  it('disables blur for reduced-motion, data-saver, or very low-end hardware', () => {
    expect(shouldUseTourBlur({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe(true);
    expect(shouldUseTourBlur({ prefersReducedMotion: true })).toBe(false);
    expect(shouldUseTourBlur({ saveData: true })).toBe(false);
    expect(shouldUseTourBlur({ hardwareConcurrency: 2 })).toBe(false);
    expect(shouldUseTourBlur({ deviceMemory: 2 })).toBe(false);
  });
});

describe('computeAutoScrollTop', () => {
  it('scrolls down on mobile when target is below safe zone so card fits underneath', () => {
    const scrollTop = computeAutoScrollTop({
      targetRect: { left: 16, top: 760, width: 358, height: 60 },
      currentScrollY: 0,
      viewportHeight: 844,
      viewportWidth: 390,
      docScrollHeight: 2200,
      cardHeight: 260,
    });
    expect(scrollTop).not.toBeNull();
    expect(scrollTop!).toBeGreaterThan(500);
    expect(scrollTop!).toBeLessThan(700);
  });

  it('returns null when mobile target is already in the upper comfortable zone', () => {
    const scrollTop = computeAutoScrollTop({
      targetRect: { left: 16, top: 140, width: 358, height: 48 },
      currentScrollY: 0,
      viewportHeight: 844,
      viewportWidth: 390,
      docScrollHeight: 2200,
      cardHeight: 260,
    });
    expect(scrollTop).toBeNull();
  });

  it('aligns tall mobile sections near top edge instead of centering past the fold', () => {
    const scrollTop = computeAutoScrollTop({
      targetRect: { left: 16, top: 680, width: 358, height: 520 },
      currentScrollY: 100,
      viewportHeight: 844,
      viewportWidth: 390,
      docScrollHeight: 2400,
      cardHeight: 260,
    });
    expect(scrollTop).toBe(760);
  });
});

describe('WATCH_TOUR_STEPS Fliky AI step', () => {
  it('includes watch-fliky-ai step without requiring click', async () => {
    const { WATCH_TOUR_STEPS } = await import('@/components/lambda-prep/onboarding-steps');
    const flikyStep = WATCH_TOUR_STEPS.find(s => s.id === 'watch-fliky-ai');
    expect(flikyStep).toBeDefined();
    expect(flikyStep?.target).toBe('[data-tour="watch-btn-fliky-ai"]');
    expect(flikyStep?.requireClick).toBe(false);
  });
});

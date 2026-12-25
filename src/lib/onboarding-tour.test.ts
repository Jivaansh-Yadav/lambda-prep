import { describe, expect, it } from 'vitest';
import {
  ONBOARDING_STORAGE_KEYS,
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
    expect(shouldShowOnboardingTour(storage, 'resources')).toBe(true);
    expect(shouldShowOnboardingTour(storage, 'bookmarks')).toBe(true);

    markOnboardingTourCompleted(storage, 'resources');
    expect(storage.getItem(ONBOARDING_STORAGE_KEYS.resources)).toBe('done');
    expect(shouldShowOnboardingTour(storage, 'resources')).toBe(false);
    expect(shouldShowOnboardingTour(storage, 'bookmarks')).toBe(true);

    resetOnboardingTour(storage, 'resources');
    expect(shouldShowOnboardingTour(storage, 'resources')).toBe(true);
  });

  it('handles missing or throwing storage gracefully', () => {
    expect(shouldShowOnboardingTour(null, 'resources')).toBe(false);
    const broken: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(shouldShowOnboardingTour(broken, 'resources')).toBe(false);
    expect(() => markOnboardingTourCompleted(broken, 'resources')).not.toThrow();
    expect(() => resetOnboardingTour(broken, 'resources')).not.toThrow();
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

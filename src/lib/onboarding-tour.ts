/**
 * Pure persistence, low-end capability detection, and viewport geometry
 * helpers for the lightweight spotlight onboarding tour (PDF Watch & Bookmarks).
 *
 * Kept UI- and framework-free so every calculation can be unit-tested
 * deterministically and reused without heavy third-party tour libraries.
 */

export type OnboardingTourId = 'watch' | 'bookmarks';

export type TourPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface TourRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TourSize {
  width: number;
  height: number;
}

export interface TourBackdropPanels {
  top: TourRect;
  right: TourRect;
  bottom: TourRect;
  left: TourRect;
}

export interface TourTooltipPlacement {
  mode: 'anchored' | 'centered';
  placement: TourPlacement;
  x: number;
  y: number;
  width: number;
  arrowSide: 'top' | 'bottom' | 'left' | 'right' | null;
  arrowOffset: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const ONBOARDING_STORAGE_KEYS: Record<OnboardingTourId, string> = {
  watch: 'lambda-prep:tour:watch:v3',
  bookmarks: 'lambda-prep:tour:bookmarks:v3',
};

export const LEGACY_ONBOARDING_STORAGE_KEYS: readonly string[] = [
  'lambda-prep:tour:watch:v1',
  'lambda-prep:tour:bookmarks:v1',
  'lambda-prep:tour:watch:v2',
  'lambda-prep:tour:bookmarks:v2',
];

export const TIMETABLE_POPUP_EVENT = 'lambda-prep:timetable-popup-change';

function clearLegacyTourState(storage: StorageLike | null): void {
  if (storage) {
    for (const oldKey of LEGACY_ONBOARDING_STORAGE_KEYS) {
      try {
        storage.removeItem(oldKey);
      } catch {
        // Ignore storage errors.
      }
    }
  }
  if (typeof document !== 'undefined' && typeof document.cookie === 'string' && document.cookie) {
    try {
      const cookies = document.cookie.split(';');
      for (const part of cookies) {
        const name = part.split('=')[0]?.trim();
        if (name && /^lambda[-_]prep[-_]?tour/i.test(name)) {
          document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`;
        }
      }
    } catch {
      // Ignore cookie errors.
    }
  }
}

export function getSafeLocalStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function shouldShowOnboardingTour(
  storage: StorageLike | null,
  tourId: OnboardingTourId,
): boolean {
  if (!storage) return false;
  clearLegacyTourState(storage);
  try {
    return storage.getItem(ONBOARDING_STORAGE_KEYS[tourId]) !== 'done';
  } catch {
    return false;
  }
}

export function markOnboardingTourCompleted(
  storage: StorageLike | null,
  tourId: OnboardingTourId,
): void {
  if (!storage) return;
  try {
    storage.setItem(ONBOARDING_STORAGE_KEYS[tourId], 'done');
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function resetOnboardingTour(
  storage: StorageLike | null,
  tourId: OnboardingTourId,
): void {
  if (!storage) return;
  clearLegacyTourState(storage);
  try {
    storage.removeItem(ONBOARDING_STORAGE_KEYS[tourId]);
  } catch {
    // Ignore storage errors.
  }
}

export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Expands a target bounding box by `padding` and clamps it inside the
 * visible viewport so the cutout panels and spotlight ring never overflow.
 */
export function computeSpotlightRect(
  targetRect: TourRect,
  viewport: TourSize,
  padding = 8,
): TourRect {
  const left = clamp(Math.floor(targetRect.left - padding), 0, viewport.width);
  const top = clamp(Math.floor(targetRect.top - padding), 0, viewport.height);
  const right = clamp(
    Math.ceil(targetRect.left + targetRect.width + padding),
    left,
    viewport.width,
  );
  const bottom = clamp(
    Math.ceil(targetRect.top + targetRect.height + padding),
    top,
    viewport.height,
  );

  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/**
 * Computes 4 non-overlapping fixed backdrop panels around the spotlight cutout.
 * Using 4 plain DOM rectangles allows real background blur (`backdrop-filter`)
 * while leaving the focused element completely sharp — without expensive
 * full-screen SVG `<mask>` or `<canvas>` recomputation on low-end devices.
 */
export function computeBackdropCutoutPanels(
  spotlight: TourRect | null,
  viewport: TourSize,
): TourBackdropPanels {
  const vw = Math.max(0, viewport.width);
  const vh = Math.max(0, viewport.height);

  if (!spotlight || spotlight.width <= 0 || spotlight.height <= 0) {
    return {
      top: { left: 0, top: 0, width: vw, height: vh },
      right: { left: vw, top: 0, width: 0, height: 0 },
      bottom: { left: 0, top: vh, width: 0, height: 0 },
      left: { left: 0, top: 0, width: 0, height: 0 },
    };
  }

  const cutLeft = clamp(spotlight.left, 0, vw);
  const cutTop = clamp(spotlight.top, 0, vh);
  const cutRight = clamp(spotlight.left + spotlight.width, cutLeft, vw);
  const cutBottom = clamp(spotlight.top + spotlight.height, cutTop, vh);
  const cutHeight = Math.max(0, cutBottom - cutTop);

  return {
    top: { left: 0, top: 0, width: vw, height: cutTop },
    bottom: { left: 0, top: cutBottom, width: vw, height: Math.max(0, vh - cutBottom) },
    left: { left: 0, top: cutTop, width: cutLeft, height: cutHeight },
    right: { left: cutRight, top: cutTop, width: Math.max(0, vw - cutRight), height: cutHeight },
  };
}

function resolveCandidateOrder(preferred: TourPlacement): Array<'bottom' | 'top' | 'right' | 'left'> {
  if (preferred === 'top') return ['top', 'bottom', 'right', 'left'];
  if (preferred === 'left') return ['left', 'right', 'bottom', 'top'];
  if (preferred === 'right') return ['right', 'left', 'bottom', 'top'];
  return ['bottom', 'top', 'right', 'left'];
}

/**
 * Places the floating tour card cleanly inside the viewport using transform
 * coordinates (`x`, `y`). Automatically flips sides when space is tight and
 * falls back to centered presentation when there is no target or when the
 * target occupies most of the viewport.
 */
export function computeTooltipPlacement(options: {
  spotlight: TourRect | null;
  viewport: TourSize;
  cardSize: TourSize;
  preferredPlacement?: TourPlacement | undefined;
  gap?: number | undefined;
}): TourTooltipPlacement {
  const {
    spotlight,
    viewport,
    cardSize,
    preferredPlacement = 'bottom',
    gap = 14,
  } = options;

  const isMobile = viewport.width <= 640;
  const margin = isMobile ? 12 : 18;
  const maxCardWidth = Math.max(240, viewport.width - margin * 2);
  const width = Math.min(cardSize.width, maxCardWidth);
  const height = Math.min(cardSize.height, Math.max(160, viewport.height - margin * 2));

  const centeredResult = (): TourTooltipPlacement => ({
    mode: 'centered',
    placement: 'center',
    x: Math.round(clamp((viewport.width - width) / 2, margin, viewport.width - width - margin)),
    y: Math.round(clamp((viewport.height - height) / 2, margin, viewport.height - height - margin)),
    width: Math.round(width),
    arrowSide: null,
    arrowOffset: 0,
  });

  if (!spotlight || preferredPlacement === 'center' || spotlight.width <= 0 || spotlight.height <= 0) {
    return centeredResult();
  }

  // If the highlighted section covers nearly the whole screen, anchor centrally so copy never clips.
  const coversMostScreen =
    spotlight.height > viewport.height * 0.68 && spotlight.width > viewport.width * 0.72;
  if (coversMostScreen) {
    return centeredResult();
  }

  const spaceBelow = viewport.height - (spotlight.top + spotlight.height) - margin - gap;
  const spaceAbove = spotlight.top - margin - gap;
  const spaceRight = viewport.width - (spotlight.left + spotlight.width) - margin - gap;
  const spaceLeft = spotlight.left - margin - gap;

  const spaceBySide = {
    bottom: spaceBelow,
    top: spaceAbove,
    right: spaceRight,
    left: spaceLeft,
  } as const;

  const order = resolveCandidateOrder(preferredPlacement);

  const fitsSide = (side: 'bottom' | 'top' | 'right' | 'left'): boolean => {
    if (side === 'bottom' || side === 'top') return spaceBySide[side] >= height;
    return !isMobile && spaceBySide[side] >= width;
  };

  let chosen: 'bottom' | 'top' | 'right' | 'left' | null = order.find(fitsSide) ?? null;

  if (!chosen) {
    // On narrow phones prefer vertical placement with the most room; otherwise pick largest available gap.
    if (isMobile) {
      chosen = spaceBelow >= spaceAbove ? 'bottom' : 'top';
    } else {
      const candidates = order.map(side => ({
        side,
        ratio: side === 'bottom' || side === 'top'
          ? spaceBySide[side] / Math.max(1, height)
          : spaceBySide[side] / Math.max(1, width),
      }));
      candidates.sort((a, b) => b.ratio - a.ratio);
      chosen = candidates[0] && candidates[0].ratio >= 0.45 ? candidates[0].side : null;
    }
  }

  if (!chosen) return centeredResult();

  const targetCenterX = spotlight.left + spotlight.width / 2;
  const targetCenterY = spotlight.top + spotlight.height / 2;

  if (chosen === 'bottom' || chosen === 'top') {
    const x = Math.round(clamp(targetCenterX - width / 2, margin, viewport.width - width - margin));
    const rawY = chosen === 'bottom'
      ? spotlight.top + spotlight.height + gap
      : spotlight.top - height - gap;
    const y = Math.round(clamp(rawY, margin, viewport.height - height - margin));
    const arrowOffset = Math.round(clamp(targetCenterX - x, 24, Math.max(24, width - 24)));
    return {
      mode: 'anchored',
      placement: chosen,
      x,
      y,
      width: Math.round(width),
      arrowSide: chosen === 'bottom' ? 'top' : 'bottom',
      arrowOffset,
    };
  }

  const rawX = chosen === 'right'
    ? spotlight.left + spotlight.width + gap
    : spotlight.left - width - gap;
  const x = Math.round(clamp(rawX, margin, viewport.width - width - margin));
  const y = Math.round(clamp(targetCenterY - height / 2, margin, viewport.height - height - margin));
  const arrowOffset = Math.round(clamp(targetCenterY - y, 24, Math.max(24, height - 24)));

  return {
    mode: 'anchored',
    placement: chosen,
    x,
    y,
    width: Math.round(width),
    arrowSide: chosen === 'right' ? 'left' : 'right',
    arrowOffset,
  };
}

export interface DeviceCapabilityHints {
  hardwareConcurrency?: number | undefined;
  deviceMemory?: number | undefined;
  saveData?: boolean | undefined;
  prefersReducedMotion?: boolean | undefined;
}

/**
 * Pure heuristic deciding whether backdrop blur should be enabled.
 * Disabling `backdrop-filter: blur(...)` on very low-core, low-memory,
 * Data-Saver, or reduced-motion devices prevents frame drops while keeping
 * the dim scrim and crisp focus ring intact.
 */
export function shouldUseTourBlur(hints: DeviceCapabilityHints): boolean {
  if (hints.prefersReducedMotion) return false;
  if (hints.saveData) return false;
  if (typeof hints.hardwareConcurrency === 'number' && hints.hardwareConcurrency > 0 && hints.hardwareConcurrency <= 2) {
    return false;
  }
  if (typeof hints.deviceMemory === 'number' && hints.deviceMemory > 0 && hints.deviceMemory <= 2) {
    return false;
  }
  return true;
}

export function isTimetablePopupOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.dataset['timetablePopupOpen'] === 'true';
}

/**
 * Pure scroll target calculation ensuring mobile and desktop onboarding steps
 * reliably autoscroll spotlighted controls into view with breathing room for
 * the floating tooltip card.
 *
 * Returns the desired `window.scrollY` offset, or `null` when the target is
 * already comfortably positioned inside the visible safe zone.
 */
export function computeAutoScrollTop(options: {
  targetRect: TourRect;
  currentScrollY: number;
  viewportHeight: number;
  viewportWidth: number;
  docScrollHeight: number;
  cardHeight?: number | undefined;
}): number | null {
  const {
    targetRect,
    currentScrollY,
    viewportHeight,
    viewportWidth,
    docScrollHeight,
    cardHeight = 250,
  } = options;

  const isMobile = viewportWidth <= 640;
  const maxScroll = Math.max(0, docScrollHeight - viewportHeight);
  if (maxScroll <= 0) return null;

  const topSafe = isMobile ? 20 : 72;
  const bottomSafe = isMobile
    ? Math.min(viewportHeight * 0.42, Math.max(120, cardHeight * 0.55))
    : 120;

  const docTop = targetRect.top + currentScrollY;
  const docBottom = docTop + targetRect.height;
  const targetIsTall = targetRect.height > viewportHeight * 0.45;

  if (targetIsTall) {
    // Tall sections (e.g. Labels list, Comments, Sidebar file list) must align their
    // heading near the top edge rather than centering past the top fold.
    const desiredTop = clamp(docTop - topSafe, 0, maxScroll);
    if (Math.abs(desiredTop - currentScrollY) <= 18) return null;
    if (targetRect.top >= topSafe && targetRect.top <= topSafe + 48) return null;
    return Math.round(desiredTop);
  }

  const comfortablyVisible =
    targetRect.top >= topSafe &&
    targetRect.top + targetRect.height <= viewportHeight - bottomSafe;

  if (comfortablyVisible) return null;

  // Position shorter elements near the upper third on mobile so the floating tour card
  // always has clear space below it without obscuring the focused button/section.
  const desiredScreenTop = isMobile
    ? Math.max(topSafe, Math.round(viewportHeight * 0.14))
    : Math.max(topSafe, Math.round((viewportHeight - targetRect.height) * 0.32));

  const desiredTop = clamp(docTop - desiredScreenTop, 0, maxScroll);
  if (Math.abs(desiredTop - currentScrollY) <= 12 && docBottom <= currentScrollY + viewportHeight) {
    return null;
  }
  return Math.round(desiredTop);
}

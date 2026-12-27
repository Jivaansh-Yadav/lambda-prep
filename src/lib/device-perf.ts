/**
 * Pure device-capability detection for tuning the PDF.js viewer on low-end
 * phones, older laptops, and data-saver / reduced-motion environments.
 *
 * When `isLowEnd` is true, the viewer automatically disables expensive
 * `backdrop-filter` blur layers, caps canvas DPR, skips non-essential glide
 * animations, and widens the zoom debounce window so rendering stays smooth.
 */

export interface DevicePerfInput {
  deviceMemory?: number | undefined;
  hardwareConcurrency?: number | undefined;
  prefersReducedMotion?: boolean | undefined;
  saveData?: boolean | undefined;
  effectiveType?: string | undefined;
}

export interface DevicePerfProfile {
  isLowEnd: boolean;
  /** Maximum canvas `devicePixelRatio` used when rasterizing PDF pages. */
  dprCap: number;
  /** Whether frosted-glass `backdrop-filter` blur is safe to enable. */
  blurEnabled: boolean;
  /** Animated page-turn scroll duration in ms (`0` = instant jump). */
  pageTurnMs: number;
  /** Debounce delay before re-rasterizing canvases at a new zoom level (ms). */
  settleDelayMs: number;
  /** IntersectionObserver mount margin around the scroll viewport. */
  mountMargin: string;
  /** IntersectionObserver release margin far from the viewport. */
  releaseMargin: string;
  /** Maximum backing canvas pixel budget per page (Firefox PDF.js style). */
  maxCanvasPixels: number;
  /** Maximum concurrent PDF.js page rasterizations in the render queue. */
  renderConcurrency: number;
  /** Number of neighboring pages ahead of the active page to preload into RAM. */
  prefetchAhead: number;
  /** Number of neighboring pages behind the active page to keep warm in RAM. */
  prefetchBehind: number;
}

/** Evaluates a device performance profile from hardware/preference signals. */
export function evaluateDevicePerf(input: DevicePerfInput): DevicePerfProfile {
  const lowMemory =
    typeof input.deviceMemory === "number" &&
    Number.isFinite(input.deviceMemory) &&
    input.deviceMemory <= 4;
  const lowCpu =
    typeof input.hardwareConcurrency === "number" &&
    Number.isFinite(input.hardwareConcurrency) &&
    input.hardwareConcurrency <= 4;
  const slowNet =
    input.effectiveType === "slow-2g" || input.effectiveType === "2g";
  const reduced = Boolean(input.prefersReducedMotion);
  const saveData = Boolean(input.saveData);

  const isLowEnd = lowMemory || lowCpu || saveData || slowNet;

  if (isLowEnd || reduced) {
    return {
      isLowEnd,
      dprCap: isLowEnd ? 1.25 : 1.5,
      blurEnabled: false,
      pageTurnMs: 0,
      settleDelayMs: isLowEnd ? 280 : 200,
      mountMargin: isLowEnd ? "700px 0px" : "950px 0px",
      releaseMargin: isLowEnd ? "1800px 0px" : "2400px 0px",
      maxCanvasPixels: isLowEnd ? 3_500_000 : 8_000_000,
      renderConcurrency: 1,
      prefetchAhead: 2,
      prefetchBehind: 1,
    };
  }

  return {
    isLowEnd: false,
    dprCap: 1.75,
    blurEnabled: true,
    pageTurnMs: 180,
    settleDelayMs: 180,
    mountMargin: "1100px 0px",
    releaseMargin: "3200px 0px",
    maxCanvasPixels: 12_000_000,
    renderConcurrency: 2,
    prefetchAhead: 3,
    prefetchBehind: 2,
  };
}

/** Reads browser capabilities safely (SSR-safe) and returns a perf profile. */
export function detectDevicePerf(): DevicePerfProfile {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return evaluateDevicePerf({});
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const prefersReducedMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  return evaluateDevicePerf({
    deviceMemory: nav.deviceMemory,
    hardwareConcurrency: nav.hardwareConcurrency,
    prefersReducedMotion,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType,
  });
}

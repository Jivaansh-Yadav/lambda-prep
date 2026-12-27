import { describe, expect, it } from "vitest";
import { evaluateDevicePerf } from "./device-perf";

describe("device-perf evaluation", () => {
  it("flags low-memory or low-core devices as low-end and disables blur/animations", () => {
    const lowMem = evaluateDevicePerf({ deviceMemory: 2, hardwareConcurrency: 8 });
    expect(lowMem.isLowEnd).toBe(true);
    expect(lowMem.blurEnabled).toBe(false);
    expect(lowMem.pageTurnMs).toBe(0);
    expect(lowMem.dprCap).toBeLessThanOrEqual(1.25);

    const lowCpu = evaluateDevicePerf({ deviceMemory: 8, hardwareConcurrency: 4 });
    expect(lowCpu.isLowEnd).toBe(true);
    expect(lowCpu.blurEnabled).toBe(false);
  });

  it("flags save-data or 2g connections as low-end", () => {
    expect(evaluateDevicePerf({ saveData: true }).isLowEnd).toBe(true);
    expect(evaluateDevicePerf({ effectiveType: "2g" }).isLowEnd).toBe(true);
  });

  it("honors prefers-reduced-motion without marking capable devices low-end", () => {
    const reduced = evaluateDevicePerf({
      deviceMemory: 8,
      hardwareConcurrency: 8,
      prefersReducedMotion: true,
    });
    expect(reduced.isLowEnd).toBe(false);
    expect(reduced.pageTurnMs).toBe(0);
    expect(reduced.blurEnabled).toBe(false);
  });

  it("returns crisp balanced profile on modern devices", () => {
    const normal = evaluateDevicePerf({
      deviceMemory: 8,
      hardwareConcurrency: 8,
      prefersReducedMotion: false,
      effectiveType: "4g",
    });
    expect(normal.isLowEnd).toBe(false);
    expect(normal.blurEnabled).toBe(true);
    expect(normal.pageTurnMs).toBeGreaterThan(0);
    expect(normal.dprCap).toBeGreaterThan(1.25);
    expect(normal.maxCanvasPixels).toBeGreaterThan(4_000_000);
    expect(normal.renderConcurrency).toBe(2);
    expect(normal.prefetchAhead).toBeGreaterThanOrEqual(3);
    expect(normal.prefetchBehind).toBeGreaterThanOrEqual(2);

    const low = evaluateDevicePerf({ deviceMemory: 2, hardwareConcurrency: 2 });
    expect(low.maxCanvasPixels).toBeLessThanOrEqual(4_000_000);
    expect(low.renderConcurrency).toBe(1);
    expect(low.prefetchAhead).toBeLessThanOrEqual(2);
    expect(low.prefetchBehind).toBeLessThanOrEqual(1);
  });
});

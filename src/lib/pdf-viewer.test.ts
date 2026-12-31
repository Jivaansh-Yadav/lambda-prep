import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PDF_A4_ASPECT,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  PDF_ZOOM_LEVELS,
  clampPageNumber,
  clampZoom,
  computeCappedRenderScale,
  computeFitWidthZoom,
  computeRelativePointWidth,
  eraseStrokeAtPoint,
  formatZoomPercent,
  getInkStorageKey,
  hexToRgb,
  hitTestStroke,
  loadInkDocument,
  nextDoubleTapZoom,
  nextZoomLevel,
  normalizeHexColor,
  normalizePointerPoint,
  resolveInkFontCss,
  rgbToHex,
  saveInkDocument,
  type InkStroke,
  PDF_DOUBLE_TAP_ZOOM,
} from "./pdf-viewer";

describe("pdf-viewer zoom & page math", () => {
  it("uses true ISO A4 aspect ratio (sqrt(2))", () => {
    expect(PDF_A4_ASPECT).toBeCloseTo(1.4142, 4);
  });

  it("clamps zoom values cleanly and handles invalid numbers", () => {
    expect(clampZoom(0.1)).toBe(PDF_MIN_ZOOM);
    expect(clampZoom(99)).toBe(PDF_MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(1.25)).toBe(1.25);
  });

  it("steps cleanly through all fine zoom thresholds", () => {
    expect(PDF_ZOOM_LEVELS.length).toBeGreaterThanOrEqual(12);
    expect(nextZoomLevel(1, 1)).toBe(1.1);
    expect(nextZoomLevel(1.001, 1)).toBe(1.1);
    expect(nextZoomLevel(1, -1)).toBe(0.9);
    expect(nextZoomLevel(PDF_MAX_ZOOM, 1)).toBe(PDF_MAX_ZOOM);
    expect(nextZoomLevel(PDF_MIN_ZOOM, -1)).toBe(PDF_MIN_ZOOM);
    expect(formatZoomPercent(1.254)).toBe("125%");
    expect(nextDoubleTapZoom(1)).toBe(PDF_DOUBLE_TAP_ZOOM);
    expect(nextDoubleTapZoom(1.04)).toBe(PDF_DOUBLE_TAP_ZOOM);
    expect(nextDoubleTapZoom(1.75)).toBe(1);
    expect(nextDoubleTapZoom(2.5)).toBe(1);
  });

  it("clamps 1-based page numbers safely", () => {
    expect(clampPageNumber(0, 12)).toBe(1);
    expect(clampPageNumber(99, 12)).toBe(12);
    expect(clampPageNumber(4.9, 12)).toBe(4);
    expect(clampPageNumber(3, 0)).toBe(1);
    expect(clampPageNumber(Number.NaN, 10)).toBe(1);
  });

  it("computes fit-width zoom within viewer bounds", () => {
    expect(computeFitWidthZoom(832, 800, 32)).toBe(1);
    expect(computeFitWidthZoom(1232, 800, 32)).toBe(1.5);
    expect(computeFitWidthZoom(390, 800, 32)).toBe(PDF_MIN_ZOOM);
  });

  it("caps PDF.js render scale strictly by maxCanvasPixels at high zoom", () => {
    const uncapped = computeCappedRenderScale({
      cssWidth: 600,
      baseViewportWidth: 600,
      baseViewportHeight: 848,
      dpr: 1.5,
      dprCap: 1.75,
      maxCanvasPixels: 12_000_000,
    });
    expect(uncapped).toBeCloseTo(1.5, 4);

    // At 400% zoom on a 2x Retina display, backing pixels must stay <= cap.
    const cap = 4_000_000;
    const capped = computeCappedRenderScale({
      cssWidth: 3200,
      baseViewportWidth: 600,
      baseViewportHeight: 848,
      dpr: 2,
      dprCap: 2,
      maxCanvasPixels: cap,
    });
    const pixels = 600 * capped * (848 * capped);
    expect(pixels).toBeLessThanOrEqual(cap + 1);
  });
});

describe("pdf-viewer ink helpers", () => {
  const sampleStroke: InkStroke = {
    id: "stk_1",
    tool: "pen",
    color: "#2563eb",
    width: 0.0046,
    points: [
      { x: 0.2, y: 0.2 },
      { x: 0.8, y: 0.2 },
    ],
  };

  it("normalizes pointer points into [0, 1]", () => {
    const pt = normalizePointerPoint(150, 250, {
      left: 100,
      top: 200,
      width: 200,
      height: 100,
    });
    expect(pt).toEqual({ x: 0.25, y: 0.5 });

    const clamped = normalizePointerPoint(-10, 999, {
      left: 100,
      top: 200,
      width: 200,
      height: 100,
    });
    expect(clamped).toEqual({ x: 0, y: 1 });
  });

  it("hit-tests points accurately along stroke segments", () => {
    expect(hitTestStroke(sampleStroke, { x: 0.5, y: 0.205 }, 0.015)).toBe(true);
    expect(hitTestStroke(sampleStroke, { x: 0.5, y: 0.45 }, 0.015)).toBe(false);
    expect(
      hitTestStroke(
        { ...sampleStroke, points: [{ x: 0.5, y: 0.5 }] },
        { x: 0.505, y: 0.505 },
        0.015,
      ),
    ).toBe(true);
  });

  it("modulates Excalidraw-style stroke-relative widths from velocity and pressure", () => {
    const start = { x: 0.1, y: 0.2, w: 1 };
    const slow = computeRelativePointWidth(start, { x: 0.102, y: 0.2 }, 40);
    const fast = computeRelativePointWidth(start, { x: 0.35, y: 0.2 }, 16);
    expect(slow).toBeGreaterThan(fast);
    expect(slow / fast).toBeGreaterThanOrEqual(2);

    const lightPen = computeRelativePointWidth(start, { x: 0.15, y: 0.2 }, 16, 0.1);
    const heavyPen = computeRelativePointWidth(start, { x: 0.15, y: 0.2 }, 16, 0.9);
    expect(heavyPen).toBeGreaterThan(lightPen);
    expect(heavyPen / lightPen).toBeGreaterThanOrEqual(2);
  });

  it("splits strokes cleanly at erased pixels instead of deleting the whole stroke", () => {
    const longStroke: InkStroke = {
      id: "stk_long",
      tool: "pen",
      color: "#2563eb",
      width: 0.0046,
      inkStyle: "relative",
      points: [
        { x: 0.1, y: 0.5, w: 0.8 },
        { x: 0.9, y: 0.5, w: 1.2 },
      ],
    };

    // Erasing far away changes nothing (fast bounding-box reject).
    const miss = eraseStrokeAtPoint(longStroke, { x: 0.5, y: 0.9 }, 0.02);
    expect(miss.changed).toBe(false);
    expect(miss.remaining).toHaveLength(1);

    // Erasing in the middle splits cleanly into two crisp fragments!
    const split = eraseStrokeAtPoint(longStroke, { x: 0.5, y: 0.5 }, 0.04);
    expect(split.changed).toBe(true);
    expect(split.remaining).toHaveLength(2);
    expect(split.remaining[0]!.points.at(-1)!.x).toBeCloseTo(0.46, 2);
    expect(split.remaining[1]!.points[0]!.x).toBeCloseTo(0.54, 2);
    expect(split.remaining[0]!.inkStyle).toBe("relative");
    expect(split.remaining[0]!.points.at(-1)!.w).toBeDefined();

    // Erasing a single dot deletes it entirely.
    const dot: InkStroke = { ...longStroke, id: "stk_dot", points: [{ x: 0.5, y: 0.5 }] };
    const dotResult = eraseStrokeAtPoint(dot, { x: 0.505, y: 0.505 }, 0.02);
    expect(dotResult.changed).toBe(true);
    expect(dotResult.remaining).toHaveLength(0);
  });

  describe("localStorage persistence", () => {
    const originalWindow = globalThis.window;

    beforeEach(() => {
      const store = new Map<string, string>();
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
          localStorage: {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => {
              store.set(k, v);
            },
            removeItem: (k: string) => {
              store.delete(k);
            },
          },
        },
      });
    });

    afterEach(() => {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
    });

    it("saves, loads, and clears ink documents safely", () => {
      expect(getInkStorageKey("abc123")).toBe("lambda-prep:pdf-ink:abc123");
      expect(saveInkDocument("abc123", { 1: [sampleStroke], 2: [] })).toBe(true);
      expect(loadInkDocument("abc123")).toEqual({ 1: [sampleStroke] });

      // Saving an empty map removes the key cleanly.
      expect(saveInkDocument("abc123", {})).toBe(true);
      expect(loadInkDocument("abc123")).toEqual({});
    });

    it("persists, hit-tests, and erases text annotations cleanly", () => {
      const note: InkStroke = {
        id: "txt_1",
        tool: "text",
        color: "#dc2626",
        width: 0.0046,
        text: "Important formula",
        fontSize: 0.023,
        points: [{ x: 0.2, y: 0.3 }],
      };

      expect(hitTestStroke(note, { x: 0.25, y: 0.31 })).toBe(true);
      expect(hitTestStroke(note, { x: 0.85, y: 0.85 })).toBe(false);

      const erased = eraseStrokeAtPoint(note, { x: 0.24, y: 0.31 }, 0.018);
      expect(erased.changed).toBe(true);
      expect(erased.remaining).toHaveLength(0);

      expect(saveInkDocument("txtfile", { 1: [note] })).toBe(true);
      expect(loadInkDocument("txtfile")).toEqual({ 1: [note] });
    });
  });

  describe("RGB/hex color and font helpers", () => {
    it("parses 3-digit and 6-digit hex strings and rejects invalid inputs", () => {
      expect(hexToRgb("#fff")).toEqual({ r: 255, g: 255, b: 255 });
      expect(hexToRgb("2563eb")).toEqual({ r: 37, g: 99, b: 235 });
      expect(hexToRgb("#12")).toBeNull();
      expect(hexToRgb("not-a-color")).toBeNull();
    });

    it("converts and clamps RGB channels to normalized #rrggbb hex", () => {
      expect(rgbToHex(37, 99, 235)).toBe("#2563eb");
      expect(rgbToHex(-10, 300, 12.6)).toBe("#00ff0d");
      expect(normalizeHexColor("#ABC")).toBe("#aabbcc");
      expect(normalizeHexColor("invalid", "#18181b")).toBe("#18181b");
    });

    it("resolves Monday Feelings as the default and sole annotation font", () => {
      const monday = resolveInkFontCss(18, "monday");
      expect(monday).toContain("400 18px");
      expect(monday).toContain("Monday Feelings");

      const legacy = resolveInkFontCss(20, "serif");
      expect(legacy).toContain("400 20px");
      expect(legacy).toContain("Monday Feelings");

      const fallback = resolveInkFontCss(16, undefined);
      expect(fallback).toContain("400 16px");
      expect(fallback).toContain("Monday Feelings");
    });
  });
});

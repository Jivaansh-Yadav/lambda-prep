import { describe, expect, it } from "vitest";
import {
  canShowThumbnailSidebar,
  capturePageZoomAnchor,
  computeAnchoredScrollPosition,
  computeScaleForPreset,
  findAnchorPageAtPoint,
  normalizePdfRotation,
  stepPdfRotation,
  type PageRectEntry,
} from "./pdf-zoom-anchor";

function buildVariablePageLayout(scale: number, gap = 14, paddingTop = 20): PageRectEntry[] {
  // Simulates realistic multi-page PDF with mixed heights and unscaled CSS gaps.
  const baseWidths = [600, 600, 800, 600, 600, 600];
  const baseHeights = [848, 848, 560, 848, 920, 848];
  const entries: PageRectEntry[] = [];
  let y = paddingTop;
  for (let i = 0; i < baseHeights.length; i += 1) {
    const w = baseWidths[i]! * scale;
    const h = baseHeights[i]! * scale;
    entries.push({
      pageNumber: i + 1,
      rect: { left: (1200 - w) / 2, top: y, width: w, height: h },
    });
    y += h + gap;
  }
  return entries;
}

describe("pdf-zoom-anchor (Firefox PDF.js exact anchoring)", () => {
  it("pins the exact fractional point on page 5 across zoom in/out despite unscaled gaps", () => {
    const prevScale = 1;
    const nextScale = 2.5;
    const prevPages = buildVariablePageLayout(prevScale, 14, 20);
    const nextPages = buildVariablePageLayout(nextScale, 14, 20);

    // Pretend user scrolled so page 5 is in view at a known offset inside the viewport.
    const viewportScrollTopBefore = prevPages[4]!.rect.top - 120;
    const shiftedPrevPages = prevPages.map((p) => ({
      ...p,
      rect: { ...p.rect, top: p.rect.top - viewportScrollTopBefore },
    }));

    const containerRect = { left: 0, top: 0, width: 1200, height: 800 };
    const anchor = capturePageZoomAnchor(containerRect, shiftedPrevPages, 600, 320, 5);
    expect(anchor).not.toBeNull();
    expect(anchor!.pageNumber).toBe(5);

    // After zoom commits, page 5's unadjusted rect sits at nextPages[4].top - viewportScrollTopBefore.
    const unadjustedNextPage = {
      ...nextPages[4]!.rect,
      top: nextPages[4]!.rect.top - viewportScrollTopBefore,
    };
    const { scrollTop } = computeAnchoredScrollPosition(
      anchor!,
      containerRect,
      unadjustedNextPage,
      {
        scrollLeft: 0,
        scrollTop: viewportScrollTopBefore,
        scrollWidth: 2400,
        scrollHeight: 20000,
        clientWidth: 1200,
        clientHeight: 800,
      },
    );

    // Verify the exact anchored fractional Y coordinate lands back at clientY = 320 (0px drift!).
    const newPageTopOnScreen = nextPages[4]!.rect.top - scrollTop;
    const anchoredPointOnScreen = newPageTopOnScreen + anchor!.normY * nextPages[4]!.rect.height;
    expect(Math.abs(anchoredPointOnScreen - 320)).toBeLessThan(0.01);
  });

  it("keeps anchoring on the closest page when cursor sits inside an inter-page gap", () => {
    const pages: PageRectEntry[] = [
      { pageNumber: 1, rect: { left: 100, top: 0, width: 600, height: 800 } },
      { pageNumber: 2, rect: { left: 100, top: 820, width: 600, height: 800 } },
    ];
    // y = 805 is 5px below page 1 and 15px above page 2 -> snaps to page 1.
    expect(findAnchorPageAtPoint(pages, 400, 805)?.pageNumber).toBe(1);
    // y = 816 is 4px above page 2 -> snaps to page 2.
    expect(findAnchorPageAtPoint(pages, 400, 816)?.pageNumber).toBe(2);
  });

  it("computes Firefox PDF.js scale presets accurately", () => {
    expect(
      computeScaleForPreset({
        preset: "page-actual",
        containerWidth: 1200,
        containerHeight: 800,
        basePageWidth: 600,
        basePageHeight: 848,
      }),
    ).toBe(1);

    expect(
      computeScaleForPreset({
        preset: "page-width",
        containerWidth: 1040,
        containerHeight: 800,
        basePageWidth: 500,
        basePageHeight: 707,
        horizontalPadding: 40,
      }),
    ).toBe(2);

    expect(
      computeScaleForPreset({
        preset: "page-fit",
        containerWidth: 1200,
        containerHeight: 824,
        basePageWidth: 600,
        basePageHeight: 1000,
        horizontalPadding: 40,
        verticalPadding: 24,
      }),
    ).toBe(0.8);

    // Automatic zoom caps at Firefox's MAX_AUTO_SCALE (1.25).
    expect(
      computeScaleForPreset({
        preset: "auto",
        containerWidth: 1800,
        containerHeight: 1000,
        basePageWidth: 600,
        basePageHeight: 848,
      }),
    ).toBe(1.25);
  });

  it("strictly gates the cover thumbnail sidebar to desktop AND fullscreen", () => {
    expect(canShowThumbnailSidebar(false, 1440)).toBe(false);
    expect(canShowThumbnailSidebar(false, 1920)).toBe(false);
    expect(canShowThumbnailSidebar(true, 390)).toBe(false);
    expect(canShowThumbnailSidebar(true, 899)).toBe(false);
    expect(canShowThumbnailSidebar(true, 900)).toBe(true);
    expect(canShowThumbnailSidebar(true, 1440)).toBe(true);
  });

  it("normalizes and steps rotation in 90-degree increments", () => {
    expect(normalizePdfRotation(360)).toBe(0);
    expect(normalizePdfRotation(-90)).toBe(270);
    expect(stepPdfRotation(0, 90)).toBe(90);
    expect(stepPdfRotation(270, 90)).toBe(0);
    expect(stepPdfRotation(0, -90)).toBe(270);
  });
});

import { describe, expect, it } from "vitest";
import { computePrefetchWindow, isPageInPrefetchWindow } from "./pdf-page-prefetch";

describe("pdf-page-prefetch helpers", () => {
  it("orders active page first, then alternates forward and backward neighbors", () => {
    expect(
      computePrefetchWindow({ activePage: 5, numPages: 20, ahead: 3, behind: 2 }),
    ).toEqual([5, 6, 4, 7, 3, 8]);
  });

  it("clamps cleanly at document start and end boundaries", () => {
    expect(
      computePrefetchWindow({ activePage: 1, numPages: 5, ahead: 3, behind: 2 }),
    ).toEqual([1, 2, 3, 4]);

    expect(
      computePrefetchWindow({ activePage: 5, numPages: 5, ahead: 3, behind: 2 }),
    ).toEqual([5, 4, 3]);

    expect(
      computePrefetchWindow({ activePage: 1, numPages: 0, ahead: 3, behind: 2 }),
    ).toEqual([]);
  });

  it("checks window membership accurately", () => {
    expect(isPageInPrefetchWindow(3, 5, 20, 3, 2)).toBe(true);
    expect(isPageInPrefetchWindow(8, 5, 20, 3, 2)).toBe(true);
    expect(isPageInPrefetchWindow(2, 5, 20, 3, 2)).toBe(false);
    expect(isPageInPrefetchWindow(9, 5, 20, 3, 2)).toBe(false);
    expect(isPageInPrefetchWindow(0, 1, 20, 3, 2)).toBe(false);
  });
});

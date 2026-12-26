import { describe, expect, it } from "vitest";
import { extractPageSearchHighlights } from "./pdf-search";

describe("extractPageSearchHighlights", () => {
  const items = [
    {
      str: "Physics Prelim Assessment",
      transform: [12, 0, 0, 12, 100, 700],
      width: 200,
      height: 12,
    },
    {
      str: "Answer all physics questions",
      transform: [12, 0, 0, 12, 100, 650],
      width: 220,
      height: 12,
    },
  ];

  it("computes normalized top-left highlight boxes case-insensitively", () => {
    const hits = extractPageSearchHighlights(1, items, 600, 800, "physics", false, 0);
    expect(hits).toHaveLength(2);
    expect(hits[0]?.pageNumber).toBe(1);
    expect(hits[0]?.matchIndex).toBe(0);
    expect(hits[0]?.x).toBeGreaterThan(0.15);
    expect(hits[0]?.y).toBeGreaterThan(0.09);
    expect(hits[0]?.y).toBeLessThan(0.14);
    expect(hits[1]?.y).toBeGreaterThan(hits[0]!.y);
  });

  it("respects case-sensitive matching", () => {
    const hits = extractPageSearchHighlights(2, items, 600, 800, "Physics", true, 5);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.pageNumber).toBe(2);
    expect(hits[0]?.matchIndex).toBe(5);
  });

  it("returns empty array for blank query or zero page dimensions", () => {
    expect(extractPageSearchHighlights(1, items, 600, 800, "   ", false)).toEqual([]);
    expect(extractPageSearchHighlights(1, items, 0, 800, "physics", false)).toEqual([]);
  });
});

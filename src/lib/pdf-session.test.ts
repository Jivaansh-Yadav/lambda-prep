import { describe, expect, it } from "vitest";
import {
  PDF_AUTOSAVE_INTERVAL_MS,
  formatRestoreToastMessage,
  groupPagesForSpread,
  hasRestorableSession,
  type PdfSessionRecord,
} from "./pdf-session";

describe("pdf-session helpers", () => {
  it("groups pages cleanly for single, odd, and even spreads", () => {
    expect(groupPagesForSpread(0, "single")).toEqual([]);
    expect(groupPagesForSpread(5, "single")).toEqual([[1], [2], [3], [4], [5]]);
    expect(groupPagesForSpread(5, "odd")).toEqual([[1], [2, 3], [4, 5]]);
    expect(groupPagesForSpread(6, "odd")).toEqual([[1], [2, 3], [4, 5], [6]]);
    expect(groupPagesForSpread(5, "even")).toEqual([[1, 2], [3, 4], [5]]);
    expect(groupPagesForSpread(4, "even")).toEqual([[1, 2], [3, 4]]);
  });

  it("keeps autosave interval within 10–20s to reduce load", () => {
    expect(PDF_AUTOSAVE_INTERVAL_MS).toBeGreaterThanOrEqual(10_000);
    expect(PDF_AUTOSAVE_INTERVAL_MS).toBeLessThanOrEqual(20_000);
  });

  it("detects restorable sessions and formats concise toast copy", () => {
    const empty: PdfSessionRecord = {
      version: 1,
      fileId: "abc",
      page: 1,
      zoom: 1,
      ink: {},
      updatedAt: 1,
    };
    expect(hasRestorableSession(empty)).toBe(false);

    const withPage: PdfSessionRecord = { ...empty, page: 4 };
    expect(hasRestorableSession(withPage)).toBe(true);
    expect(formatRestoreToastMessage(withPage)).toBe("Restored progress at page 4");

    const withBoth: PdfSessionRecord = {
      ...empty,
      page: 3,
      ink: {
        2: [
          {
            id: "s1",
            tool: "pen",
            color: "#2563eb",
            width: 0.004,
            points: [{ x: 0.1, y: 0.2 }],
          },
        ],
      },
    };
    expect(hasRestorableSession(withBoth)).toBe(true);
    expect(formatRestoreToastMessage(withBoth)).toBe("Restored page 3 & 1 annotation");
  });
});

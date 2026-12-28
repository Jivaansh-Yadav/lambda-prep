import { describe, expect, it } from "vitest";
import { PDF_STUDY_TIPS, pickRandomStudyTip } from "./pdf-study-tips";

describe("pdf-study-tips", () => {
  it("provides 200+ unique non-empty tips, Doxxmarks prompts, and subject puns", () => {
    expect(PDF_STUDY_TIPS.length).toBeGreaterThanOrEqual(200);
    const uniqueTexts = new Set(PDF_STUDY_TIPS.map((t) => t.text.trim()));
    expect(uniqueTexts.size).toBe(PDF_STUDY_TIPS.length);

    for (const tip of PDF_STUDY_TIPS) {
      expect(tip.text.trim().length).toBeGreaterThan(20);
    }

    const doxxmarksCount = PDF_STUDY_TIPS.filter((t) => t.category === "doxxmarks").length;
    expect(doxxmarksCount).toBeGreaterThanOrEqual(15);

    const punCount = PDF_STUDY_TIPS.filter((t) => t.category === "pun").length;
    expect(punCount).toBeGreaterThanOrEqual(100);
  });

  it("picks tips deterministically with injected rng and avoids immediate repeat", () => {
    const first = pickRandomStudyTip(undefined, () => 0);
    expect(first.text).toBe(PDF_STUDY_TIPS[0]!.text);

    const next = pickRandomStudyTip(first.text, () => 0);
    expect(next.text).not.toBe(first.text);
  });
});

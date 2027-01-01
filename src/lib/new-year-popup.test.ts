import { describe, expect, it } from "vitest";
import {
  NEW_YEAR_2027_FORCE_SHOW_NOW,
  buildNewYearDoxxmarksUrl,
  isNewYear2027Day,
  shouldShowNewYear2027Popup,
} from "./new-year-popup";

describe("new-year-popup scheduling", () => {
  it("matches 1 January 2027 through Sunday 10 January 2027 local dates", () => {
    expect(NEW_YEAR_2027_FORCE_SHOW_NOW).toBe(false);
    expect(isNewYear2027Day(new Date(2026, 11, 31, 23, 59, 59))).toBe(false);
    expect(isNewYear2027Day(new Date(2027, 0, 1, 0, 0, 0))).toBe(true);
    expect(isNewYear2027Day(new Date(2027, 0, 1, 14, 30, 0))).toBe(true);
    expect(isNewYear2027Day(new Date(2027, 0, 5, 12, 0, 0))).toBe(true);
    expect(isNewYear2027Day(new Date(2027, 0, 10, 23, 59, 59))).toBe(true);
    expect(isNewYear2027Day(new Date(2027, 0, 11, 0, 0, 0))).toBe(false);
  });

  it("shows only once per user across the Jan 1–Sun Jan 10 window, including latecomers", () => {
    const fri = new Date(2027, 0, 1, 9, 0, 0).getTime();
    const lastDayNight = new Date(2027, 0, 10, 21, 0, 0).getTime();
    const jan11 = new Date(2027, 0, 11, 9, 0, 0).getTime();

    // First-time visitor on Fri Jan 1 sees it, then never again (even after 1h or on Jan 10)
    expect(shouldShowNewYear2027Popup(null, fri)).toBe(true);
    expect(shouldShowNewYear2027Popup(String(fri), fri + 59 * 60 * 1000)).toBe(false);
    expect(shouldShowNewYear2027Popup(String(fri), fri + 60 * 60 * 1000)).toBe(false);
    expect(shouldShowNewYear2027Popup(String(fri), lastDayNight)).toBe(false);
    expect(shouldShowNewYear2027Popup("1", lastDayNight)).toBe(false);

    // Latecomer visiting for the first time on Sunday Jan 10 still sees it once, then not on Mon Jan 11
    expect(shouldShowNewYear2027Popup(null, lastDayNight)).toBe(true);
    expect(shouldShowNewYear2027Popup(String(lastDayNight), lastDayNight + 10_000)).toBe(false);
    expect(shouldShowNewYear2027Popup(null, jan11)).toBe(false);
  });

  it("stays hidden outside Jan 1–Sun Jan 10 2027 by default unless preview mode is requested", () => {
    const dec31 = new Date(2026, 11, 31, 12, 0, 0).getTime();
    const jan11 = new Date(2027, 0, 11, 12, 0, 0).getTime();
    expect(shouldShowNewYear2027Popup(null, dec31)).toBe(false);
    expect(shouldShowNewYear2027Popup(null, jan11)).toBe(false);
    expect(shouldShowNewYear2027Popup(null, dec31, { preview: true })).toBe(true);
  });

  it("generates clear, relevant Doxxmarks UTM parameters for the New Year 2027 popup", () => {
    const parsed = new URL(buildNewYearDoxxmarksUrl());
    expect(parsed.origin).toBe("https://doxxmarks.pages.dev");
    expect(parsed.searchParams.get("board")).toBe("ICSE");
    expect(parsed.searchParams.get("utm_source")).toBe("lambda-prep");
    expect(parsed.searchParams.get("utm_medium")).toBe("new-year-popup");
    expect(parsed.searchParams.get("utm_campaign")).toBe("new-year-2027");
    expect(parsed.searchParams.get("utm_content")).toBe("try-doxxmarks-cta");
  });
});

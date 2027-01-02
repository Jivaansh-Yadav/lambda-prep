import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_MS_PER_FLUSH,
  MAX_COUNT_PER_FLUSH,
  MAX_SEARCH_TERMS_PER_FLUSH,
  classifyDeviceType,
  classifyPageSection,
  formatDurationMs,
  isBotUserAgent,
  isExcludedAnalyticsPath,
  normalizeAnalyticsPath,
  normalizeReferrerHost,
  normalizeSearchTerm,
  validateBeaconPayload,
  validateResourceTimePayload,
} from "./engagement-metrics";

describe("engagement-metrics", () => {
  it("normalizes paths consistently for joining RUM and D1", () => {
    expect(normalizeAnalyticsPath("/Classes/ICSE-10/?tab=notes#top")).toBe("/classes/icse-10");
    expect(normalizeAnalyticsPath("//resources///")).toBe("/resources");
    expect(normalizeAnalyticsPath("timetables/")).toBe("/timetables");
    expect(normalizeAnalyticsPath("/")).toBe("/");
  });

  it("excludes admin and api paths", () => {
    expect(isExcludedAnalyticsPath("/admin")).toBe(true);
    expect(isExcludedAnalyticsPath("/admin/settings")).toBe(true);
    expect(isExcludedAnalyticsPath("/api/analytics/beacon")).toBe(true);
    expect(isExcludedAnalyticsPath("/classes/icse-10")).toBe(false);
    expect(isExcludedAnalyticsPath("/")).toBe(false);
  });

  it("classifies top-level portal sections", () => {
    expect(classifyPageSection("/")).toBe("home");
    expect(classifyPageSection("/classes/icse-10")).toBe("classes");
    expect(classifyPageSection("/resources")).toBe("resources");
    expect(classifyPageSection("/timetables")).toBe("timetables");
    expect(classifyPageSection("/contribute")).toBe("contribute");
    expect(classifyPageSection("/about")).toBe("other");
  });

  it("normalizes referrer hosts and detects internal/direct", () => {
    expect(normalizeReferrerHost("")).toBe("direct");
    expect(normalizeReferrerHost(null)).toBe("direct");
    expect(normalizeReferrerHost("https://www.google.com/search?q=icse")).toBe("google.com");
    expect(normalizeReferrerHost("https://www.example.com/page", "example.com")).toBe("internal");
    expect(normalizeReferrerHost("not a url://bad")).toBe("direct");
  });

  it("sanitizes search terms and drops PII-like values", () => {
    expect(normalizeSearchTerm("  Physics  2025  ")).toBe("physics 2025");
    expect(normalizeSearchTerm("a")).toBeNull();
    expect(normalizeSearchTerm("user@example.com")).toBeNull();
    expect(normalizeSearchTerm("9876543210")).toBeNull();
    expect(normalizeSearchTerm("<script>alert(1)</script>")).toBe("scriptalert1/script");
  });

  it("classifies device types and bots", () => {
    expect(classifyDeviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile")).toBe("mobile");
    expect(classifyDeviceType("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(classifyDeviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("desktop");

    expect(isBotUserAgent("Googlebot/2.1 (+http://www.google.com/bot.html)")).toBe(true);
    expect(isBotUserAgent("HeadlessChrome/120.0")).toBe(true);
    expect(isBotUserAgent("Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36")).toBe(false);
  });

  it("validates, clamps, deduplicates, and rejects invalid beacon payloads", () => {
    expect(validateBeaconPayload(null)).toBeNull();
    expect(validateBeaconPayload({ path: "/admin", isPageView: true })).toBeNull();
    expect(validateBeaconPayload({ path: "/resources", activeMs: 0, isPageView: false })).toBeNull();

    const valid = validateBeaconPayload({
      path: "/Classes/ISC-12/?subject=phy",
      activeMs: MAX_ACTIVE_MS_PER_FLUSH + 99999,
      scrollPct: 140,
      isPageView: true,
      isEntrySession: true,
      isSecondPage: false,
      entryPath: "/admin",
      referrerHost: "https://www.reddit.com/r/ICSE",
      resourceOpens: MAX_COUNT_PER_FLUSH + 20,
      outboundClicks: -5,
      searchTerms: ["Physics", "physics", "maths", "chemistry", "biology", "hindi", "history"],
    });

    expect(valid).toEqual({
      path: "/classes/isc-12",
      section: "classes",
      activeMs: MAX_ACTIVE_MS_PER_FLUSH,
      scrollPct: 100,
      isPageView: true,
      isCheckpoint: false,
      isEntrySession: true,
      isSecondPage: false,
      entryPath: null,
      entryDay: null,
      entryHour: null,
      referrerHost: "reddit.com",
      resourceOpens: MAX_COUNT_PER_FLUSH,
      outboundClicks: 0,
      searchTerms: ["physics", "maths", "chemistry", "biology", "hindi"].slice(
        0,
        MAX_SEARCH_TERMS_PER_FLUSH
      ),
    });

    const withEntryBuckets = validateBeaconPayload({
      path: "/resources",
      isSecondPage: true,
      entryPath: "/",
      entryDay: "2026-12-24",
      entryHour: "2026-12-24T05:00:00.000Z",
    });
    expect(withEntryBuckets?.entryDay).toBe("2026-12-24");
    expect(withEntryBuckets?.entryHour).toBe("2026-12-24T05:00:00.000Z");

    const withBadEntryBuckets = validateBeaconPayload({
      path: "/resources",
      isSecondPage: true,
      entryDay: "24-12-2026",
      entryHour: "2026-12-24T05:30:00.000Z",
    });
    expect(withBadEntryBuckets?.entryDay).toBeNull();
    expect(withBadEntryBuckets?.entryHour).toBeNull();
  });

  it("formats durations cleanly", () => {
    expect(formatDurationMs(0)).toBe("—");
    expect(formatDurationMs(42_400)).toBe("42s");
    expect(formatDurationMs(138_000)).toBe("2m 18s");
    expect(formatDurationMs(120_000)).toBe("2m");
    expect(formatDurationMs(4_320_000)).toBe("1h 12m");
  });

  it("validates and clamps per-resource reading time beacons", () => {
    expect(validateResourceTimePayload(null)).toBeNull();
    expect(validateResourceTimePayload({ fileId: "", activeMs: 5000 })).toBeNull();
    expect(validateResourceTimePayload({ fileId: "a".repeat(129), activeMs: 5000 })).toBeNull();
    expect(validateResourceTimePayload({ fileId: "drive-123", activeMs: 999 })).toBeNull();

    expect(
      validateResourceTimePayload({
        fileId: "  drive-123  ",
        activeMs: MAX_ACTIVE_MS_PER_FLUSH + 5000,
        isSessionStart: true,
      })
    ).toEqual({
      fileId: "drive-123",
      activeMs: MAX_ACTIVE_MS_PER_FLUSH,
      isSessionStart: true,
    });

    expect(
      validateResourceTimePayload({
        fileId: "drive-456",
        activeMs: 12_345,
        isSessionStart: "yes",
      })
    ).toEqual({
      fileId: "drive-456",
      activeMs: 12_345,
      isSessionStart: false,
    });
  });

  it("validates bundled resourceTime inside page engagement beacons", () => {
    const bundled = validateBeaconPayload({
      path: "/resources/watch",
      activeMs: 0,
      isPageView: false,
      resourceTime: {
        fileId: "  drive-xyz  ",
        activeMs: 15_000,
        isSessionStart: true,
      },
    });
    expect(bundled?.resourceTime).toEqual({
      fileId: "drive-xyz",
      activeMs: 15_000,
      isSessionStart: true,
    });

    // Sub-second invalid bundled resourceTime alone is rejected as a no-op flush.
    expect(
      validateBeaconPayload({
        path: "/resources/watch",
        activeMs: 0,
        isPageView: false,
        resourceTime: { fileId: "drive-xyz", activeMs: 500, isSessionStart: true },
      })
    ).toBeNull();
  });
});

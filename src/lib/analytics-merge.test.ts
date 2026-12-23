import { describe, expect, it } from "vitest";
import { mergeDeepAnalytics } from "./analytics-merge";
import type { AdminRumResult, AdminTrafficResult } from "./admin-server";
import type { AdminSiteEngagementResult } from "./engagement-server";

const sampleTraffic: AdminTrafficResult = {
  configured: true,
  bucket: "day",
  trackedHost: "example.com",
  cache: { hit: false, fetchedAt: "2026-12-23T00:00:00.000Z" },
  days: [
    { date: "2026-12-21", pageLoads: 100, visits: 60 },
    { date: "2026-12-22", pageLoads: 200, visits: 120 },
  ],
  sections: [
    { path: "/resources", label: "Resources", pageViews: 180, visits: 90 },
    { path: "/classes", label: "Classes", pageViews: 120, visits: 90 },
  ],
};

const sampleRum: AdminRumResult = {
  configured: true,
  trackedHost: "example.com",
  cache: { hit: false, fetchedAt: "2026-12-23T00:00:00.000Z" },
  totalVisits: 150,
  topPaths: [
    { label: "/resources/", visits: 80 },
    { label: "/rum-only", visits: 15 },
  ],
  topCountries: [
    { label: "IN", visits: 120 },
    { label: "US", visits: 30 },
  ],
  topDeviceTypes: [
    { label: "mobile", visits: 100 },
    { label: "desktop", visits: 50 },
  ],
  topBrowsers: [{ label: "Chrome", visits: 110 }],
  topReferrers: [
    { label: "www.google.com", visits: 70 },
    { label: "(direct)", visits: 80 },
  ],
};

const sampleEngagement: AdminSiteEngagementResult = {
  configured: true,
  days: [
    {
      day: "2026-12-21",
      pageViews: 90,
      sessions: 50,
      bounceSessions: 20,
      activeMs: 5_400_000,
      scrollPctSum: 5_400,
      scrolled50Views: 45,
      resourceOpens: 30,
      searches: 12,
      outboundClicks: 4,
    },
    {
      day: "2026-12-22",
      pageViews: 180,
      sessions: 100,
      bounceSessions: 30,
      activeMs: 10_800_000,
      scrollPctSum: 12_600,
      scrolled50Views: 108,
      resourceOpens: 70,
      searches: 28,
      outboundClicks: 6,
    },
  ],
  pages: [
    {
      path: "/resources",
      section: "resources",
      pageViews: 150,
      entrySessions: 80,
      bounceSessions: 20,
      activeMs: 9_000_000,
      scrollPctSum: 10_500,
      scrolled50Views: 90,
      resourceOpens: 100,
      searches: 40,
      outboundClicks: 10,
    },
    {
      path: "/d1-only",
      section: "other",
      pageViews: 20,
      entrySessions: 10,
      bounceSessions: 5,
      activeMs: 600_000,
      scrollPctSum: 1_000,
      scrolled50Views: 10,
      resourceOpens: 0,
      searches: 0,
      outboundClicks: 0,
    },
  ],
  devices: [
    { value: "mobile", views: 180, sessions: 100, activeMs: 10_800_000 },
    { value: "desktop", views: 90, sessions: 50, activeMs: 5_400_000 },
  ],
  countries: [{ value: "IN", views: 220, sessions: 120, activeMs: 13_200_000 }],
  referrers: [
    { value: "google.com", views: 120, sessions: 60, activeMs: 7_200_000 },
    { value: "direct", views: 150, sessions: 90, activeMs: 9_000_000 },
  ],
  sections: [{ value: "resources", views: 150, sessions: 80, activeMs: 9_000_000 }],
  searchTerms: [
    { term: "physics", searches: 25, lastSearchedAt: "2026-12-22T10:00:00.000Z" },
    { term: "maths", searches: 15, lastSearchedAt: "2026-12-22T09:00:00.000Z" },
  ],
  socialActions: {
    ratings: 10,
    shares: 5,
    comments: 3,
    catalogResourceViews: 95,
    outboundClicksTable: 8,
  },
  todayWritesEstimate: 1650,
};

describe("mergeDeepAnalytics", () => {
  it("outer-joins Cloudflare Traffic, RUM, and D1 engagement accurately", () => {
    const merged = mergeDeepAnalytics({
      traffic: sampleTraffic,
      rum: sampleRum,
      engagement: sampleEngagement,
      campaign: null,
      doxx: null,
    });

    expect(merged.sources).toEqual({
      hasTraffic: true,
      hasRum: true,
      hasEngagement: true,
      hasCampaign: false,
      hasDoxx: false,
    });
    expect(merged.summary.pageViews).toBe(300);
    expect(merged.summary.pageViewsSource).toBe("cloudflare");
    expect(merged.summary.d1Views).toBe(270);
    expect(merged.summary.d1Sessions).toBe(150);
    expect(merged.summary.bounceRatePct).toBeCloseTo(33.3, 1);
    expect(merged.summary.avgActiveMs).toBe(60_000);
    expect(merged.summary.rumCoveragePct).toBe(50);
    expect(merged.summary.d1VsCfRatioPct).toBe(90);
    expect(merged.summary.socialActions).toBe(18);
    expect(merged.summary.totalActions).toBe(168);

    // Outer join of pages keeps shared, D1-only, and RUM-only paths.
    const paths = merged.pages.map((p) => p.path);
    expect(paths).toEqual(["/resources", "/d1-only", "/rum-only"]);
    expect(merged.pages[0]?.inBothSources).toBe(true);
    expect(merged.pages[0]?.rumVisits).toBe(80);
    expect(merged.pages[0]?.d1Views).toBe(150);
    expect(merged.pages[1]?.inBothSources).toBe(false);
    expect(merged.pages[2]?.rumVisits).toBe(15);

    // Dimension normalization joins www.google.com and google.com, (direct) and direct.
    expect(merged.referrers.find((r) => r.value === "google.com")?.rumVisits).toBe(70);
    expect(merged.referrers.find((r) => r.value === "google.com")?.d1Views).toBe(120);
    expect(merged.referrers.find((r) => r.value === "direct")?.rumVisits).toBe(80);

    // Search shares sum cleanly to 100%.
    expect(merged.searchTerms[0]?.sharePct).toBe(62.5);
    expect(merged.searchTerms[1]?.sharePct).toBe(37.5);
  });

  it("handles D1-only and CF-only gracefully", () => {
    const d1Only = mergeDeepAnalytics({
      traffic: null,
      rum: null,
      engagement: sampleEngagement,
      campaign: null,
      doxx: null,
    });
    expect(d1Only.summary.pageViewsSource).toBe("d1");
    expect(d1Only.summary.pageViews).toBe(270);
    expect(d1Only.summary.d1VsCfRatioPct).toBeNull();

    const cfOnly = mergeDeepAnalytics({
      traffic: sampleTraffic,
      rum: sampleRum,
      engagement: null,
      campaign: null,
      doxx: null,
    });
    expect(cfOnly.summary.pageViewsSource).toBe("cloudflare");
    expect(cfOnly.summary.visitsSource).toBe("cloudflare");
    expect(cfOnly.summary.bounceRatePct).toBeNull();
    expect(cfOnly.summary.avgActiveMs).toBe(0);
  });

  it("handles completely empty inputs safely", () => {
    const empty = mergeDeepAnalytics({
      traffic: null,
      rum: null,
      engagement: null,
      campaign: null,
      doxx: null,
    });
    expect(empty.summary.pageViews).toBe(0);
    expect(empty.summary.pageViewsSource).toBe("none");
    expect(empty.pages).toEqual([]);
    expect(empty.trendSeries).toEqual([]);
    expect(empty.funnel[0]?.rateFromTopPct).toBeNull();
  });
});

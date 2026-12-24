import { describe, expect, it } from "vitest";
import {
  computeClassSubjectAnalytics,
  parseClassAndSubjectFromPath,
  resolveClassMeta,
  resolveSubjectDisplay,
} from "./analytics-breakdown";
import type { MergedPageRow } from "./analytics-merge";

function makePage(overrides: Partial<MergedPageRow>): MergedPageRow {
  return {
    path: "/classes/icse-10/physics",
    section: "classes",
    sectionLabel: "Class hubs",
    d1Views: 10,
    rumVisits: 8,
    mergedViews: 10,
    entrySessions: 5,
    bounceSessions: 1,
    bounceRatePct: 20,
    totalActiveMs: 60_000,
    avgActiveMs: 6_000,
    avgScrollPct: 70,
    scrolled50Views: 7,
    scrolled50Pct: 70,
    resourceOpens: 3,
    searches: 1,
    outboundClicks: 0,
    inBothSources: true,
    ...overrides,
  };
}

describe("analytics-breakdown", () => {
  it("resolves canonical classes and subjects from labels and slugs", () => {
    expect(resolveClassMeta("icse-10")?.label).toBe("ICSE Class 10");
    expect(resolveClassMeta("ISC Class 12")?.slug).toBe("isc-12");
    expect(resolveClassMeta("unknown-board")).toBeNull();

    expect(resolveSubjectDisplay("history-civics")).toEqual({
      slug: "history-civics",
      label: "History & Civics",
    });
    expect(resolveSubjectDisplay("Literature in English")).toEqual({
      slug: "literature-in-english",
      label: "Literature in English",
    });
  });

  it("parses class and subject slugs from portal routes", () => {
    expect(parseClassAndSubjectFromPath("/classes/icse-10/physics?tab=notes")).toEqual({
      classSlug: "icse-10",
      classLabel: "ICSE Class 10",
      subjectSlug: "physics",
      subjectLabel: "Physics",
    });
    expect(parseClassAndSubjectFromPath("/classes/isc-11")).toEqual({
      classSlug: "isc-11",
      classLabel: "ISC Class 11",
      subjectSlug: null,
      subjectLabel: null,
    });
    expect(parseClassAndSubjectFromPath("/timetables/icse-2026")).toEqual({
      classSlug: "icse-10",
      classLabel: "ICSE Class 10",
      subjectSlug: null,
      subjectLabel: null,
    });
    expect(parseClassAndSubjectFromPath("/")).toEqual({
      classSlug: null,
      classLabel: null,
      subjectSlug: null,
      subjectLabel: null,
    });
  });

  it("aggregates pages, resource stats, and Doxxmarks exits by class, subject, and matrix", () => {
    const result = computeClassSubjectAnalytics({
      pages: [
        makePage({ path: "/classes/icse-10/physics", mergedViews: 20, d1Views: 20, totalActiveMs: 120_000 }),
        makePage({ path: "/classes/isc-12/physics", mergedViews: 15, d1Views: 15, totalActiveMs: 90_000 }),
        makePage({ path: "/classes/icse-10/mathematics", mergedViews: 12, d1Views: 12, totalActiveMs: 45_000 }),
      ],
      resourceStats: {
        configured: true,
        range: "24h",
        views: [
          {
            fileId: "f1",
            fileName: "Physics Notes.pdf",
            classLabel: "ICSE Class 10",
            classSlug: "icse-10",
            subject: "Physics",
            driveUrl: "https://example.com/1",
            viewCount: 14,
            allTimeViewCount: 100,
            lastViewedOn: "2026-12-24",
            lastViewedAt: null,
          },
          {
            fileId: "orphan",
            fileName: "Old File.pdf",
            classLabel: "Unknown class",
            classSlug: null,
            subject: null,
            driveUrl: "https://example.com/2",
            viewCount: 5,
            allTimeViewCount: 5,
            lastViewedOn: "2026-12-24",
            lastViewedAt: null,
          },
        ],
        time: [
          {
            fileId: "f1",
            fileName: "Physics Notes.pdf",
            classLabel: "ICSE Class 10",
            classSlug: "icse-10",
            subject: "Physics",
            driveUrl: "https://example.com/1",
            activeMs: 180_000,
            sessions: 3,
            avgActiveMs: 60_000,
            lastActiveOn: "2026-12-24",
            lastActiveAt: null,
          },
        ],
        ratings: [
          {
            fileId: "f1",
            fileName: "Physics Notes.pdf",
            classLabel: "ICSE Class 10",
            classSlug: "icse-10",
            subject: "Physics",
            driveUrl: "https://example.com/1",
            average: 4.5,
            count: 2,
            lastRatedAt: "2026-12-24T04:00:00.000Z",
          },
        ],
        comments: [
          {
            id: 1,
            fileId: "f1",
            fileName: "Physics Notes.pdf",
            classLabel: "ICSE Class 10",
            classSlug: "icse-10",
            subject: "Physics",
            driveUrl: "https://example.com/1",
            body: "Great notes",
            createdAt: "2026-12-24T04:00:00.000Z",
          },
        ],
        shares: [
          {
            fileId: "f1",
            fileName: "Physics Notes.pdf",
            classLabel: "ICSE Class 10",
            classSlug: "icse-10",
            subject: "Physics",
            driveUrl: "https://example.com/1",
            shareCount: 3,
            lastSharedAt: "2026-12-24T04:00:00.000Z",
          },
        ],
        allTimeFileCounts: { ratings: 1, comments: 1, views: 2, shares: 1, time: 1 },
      },
      doxx: {
        configured: true,
        rows: [
          {
            entry: "subject_hub",
            board: "ICSE",
            classSlug: "icse-10",
            subject: "Physics",
            clicks: 4,
            lastSeenAt: "2026-12-24T04:00:00.000Z",
          },
        ],
        total: 4,
        allTimeTotal: 10,
      },
    });

    // All 4 canonical classes are present
    expect(result.byClass).toHaveLength(4);
    const icse10 = result.byClass.find((c) => c.classSlug === "icse-10")!;
    expect(icse10.pageViews).toBe(32);
    expect(icse10.resourceViews).toBe(14);
    expect(icse10.resourceTimeMs).toBe(180_000);
    expect(icse10.resourceAvgRating).toBe(4.5);
    expect(icse10.resourceComments).toBe(1);
    expect(icse10.resourceShares).toBe(3);
    expect(icse10.doxxClicks).toBe(4);

    // Subject leaderboard ranks Physics first (35 page + 14 resource = 49)
    expect(result.bySubject[0]?.subjectLabel).toBe("Physics");
    expect(result.bySubject[0]?.classes).toEqual(["ICSE 10", "ISC 12"]);
    expect(result.bySubject[0]?.pageViews).toBe(35);
    expect(result.bySubject[0]?.resourceViews).toBe(14);

    // Matrix has 3 pairs and tracks unattributed resource views separately
    expect(result.matrix).toHaveLength(3);
    expect(result.totals.unattributedResourceViews).toBe(5);
    expect(result.totals.resourceViews).toBe(19);
    expect(result.totals.doxxClicks).toBe(4);
  });
});

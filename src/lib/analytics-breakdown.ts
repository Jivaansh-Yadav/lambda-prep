// Pure class-sorted and subject-sorted analytics aggregators.
//
// Combines route-level page engagement (/classes/<classSlug>/<subjectSlug>),
// per-resource activity (views, reading time, ratings, comments, shares),
// and Doxxmarks outbound exits into clean class & subject leaderboards and
// a complete Class × Subject cross-tab matrix.

import type {
  AdminOutboundResult,
  AdminResourceStatsResult,
} from "./admin-server";
import type { MergedPageRow } from "./analytics-merge";

export type CanonicalClassMeta = {
  slug: string;
  label: string;
  shortLabel: string;
  board: "ICSE" | "ISC";
  grade: string;
};

export const CANONICAL_CLASSES: readonly CanonicalClassMeta[] = [
  { slug: "icse-9", label: "ICSE Class 9", shortLabel: "ICSE 9", board: "ICSE", grade: "9" },
  { slug: "icse-10", label: "ICSE Class 10", shortLabel: "ICSE 10", board: "ICSE", grade: "10" },
  { slug: "isc-11", label: "ISC Class 11", shortLabel: "ISC 11", board: "ISC", grade: "11" },
  { slug: "isc-12", label: "ISC Class 12", shortLabel: "ISC 12", board: "ISC", grade: "12" },
];

const CLASS_BY_SLUG = new Map(CANONICAL_CLASSES.map((c) => [c.slug, c]));
const CLASS_ORDER = new Map(CANONICAL_CLASSES.map((c, idx) => [c.slug, idx]));
const CLASS_SLUG_BY_LABEL = new Map<string, string>();
for (const c of CANONICAL_CLASSES) {
  CLASS_SLUG_BY_LABEL.set(c.label.toLowerCase(), c.slug);
  CLASS_SLUG_BY_LABEL.set(c.shortLabel.toLowerCase(), c.slug);
  CLASS_SLUG_BY_LABEL.set(c.slug, c.slug);
}

const KNOWN_SUBJECT_NAMES: readonly string[] = [
  "Biology",
  "Chemistry",
  "Commercial Applications",
  "Commercial Studies",
  "Economic Applications",
  "Computer Applications",
  "English Language",
  "Literature in English",
  "Geography",
  "Hindi",
  "History & Civics",
  "Mathematics",
  "Physics",
  "Computer Science",
  "Accountancy",
  "Business Studies",
  "Commerce",
  "Economics",
  "Environmental Science",
  "History",
  "Home Science",
  "Political Science",
  "Psychology",
  "Sociology",
];

function slugifySubject(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const SUBJECT_NAME_BY_SLUG = new Map(
  KNOWN_SUBJECT_NAMES.map((name) => [slugifySubject(name), name])
);

function titleCaseSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ");
}

export function resolveClassMeta(rawSlugOrLabel: string | null | undefined): CanonicalClassMeta | null {
  if (!rawSlugOrLabel) return null;
  const key = rawSlugOrLabel.trim().toLowerCase();
  if (!key) return null;
  const exact = CLASS_BY_SLUG.get(key);
  if (exact) return exact;
  const byLabel = CLASS_SLUG_BY_LABEL.get(key);
  if (byLabel) return CLASS_BY_SLUG.get(byLabel) ?? null;
  // Loose match for labels like "ICSE Class 10" or "isc-12"
  if (key.includes("icse") && key.includes("9")) return CLASS_BY_SLUG.get("icse-9") ?? null;
  if (key.includes("icse") && key.includes("10")) return CLASS_BY_SLUG.get("icse-10") ?? null;
  if (key.includes("isc") && key.includes("11")) return CLASS_BY_SLUG.get("isc-11") ?? null;
  if (key.includes("isc") && key.includes("12")) return CLASS_BY_SLUG.get("isc-12") ?? null;
  return null;
}

export function resolveSubjectDisplay(rawSlugOrName: string | null | undefined): {
  slug: string;
  label: string;
} | null {
  if (!rawSlugOrName) return null;
  const trimmed = rawSlugOrName.trim();
  if (!trimmed) return null;
  const slug = slugifySubject(trimmed);
  if (!slug) return null;
  const known = SUBJECT_NAME_BY_SLUG.get(slug);
  if (known) return { slug, label: known };
  return {
    slug,
    label: /[A-Z]/.test(trimmed) ? trimmed : titleCaseSlug(slug),
  };
}

export function parseClassAndSubjectFromPath(path: string): {
  classSlug: string | null;
  classLabel: string | null;
  subjectSlug: string | null;
  subjectLabel: string | null;
} {
  const clean = path.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  const segments = clean.split("/").filter(Boolean);

  if (segments[0] === "classes" && segments[1]) {
    const cls = resolveClassMeta(segments[1]);
    const subj = segments[2] ? resolveSubjectDisplay(segments[2]) : null;
    if (cls) {
      return {
        classSlug: cls.slug,
        classLabel: cls.label,
        subjectSlug: subj?.slug ?? null,
        subjectLabel: subj?.label ?? null,
      };
    }
  }

  // Timetable pages carry board/class hints (e.g. /timetables/icse-2026)
  if (segments[0] === "timetables" && segments[1]) {
    if (segments[1].includes("icse")) {
      return { classSlug: "icse-10", classLabel: "ICSE Class 10", subjectSlug: null, subjectLabel: null };
    }
    if (segments[1].includes("isc")) {
      return { classSlug: "isc-12", classLabel: "ISC Class 12", subjectSlug: null, subjectLabel: null };
    }
  }

  return { classSlug: null, classLabel: null, subjectSlug: null, subjectLabel: null };
}

export type ClassAnalyticsRow = {
  classSlug: string;
  classLabel: string;
  shortLabel: string;
  board: "ICSE" | "ISC";
  // Page engagement rollups (from /classes/<slug> and /classes/<slug>/<subject>)
  pageViews: number;
  d1Views: number;
  rumVisits: number;
  activeMs: number;
  avgActiveMs: number;
  avgScrollPct: number | null;
  bounceRatePct: number | null;
  pageResourceOpens: number;
  pageSearches: number;
  pagesTracked: number;
  // Per-resource activity rollups (from AdminResourceStatsResult)
  resourceViews: number;
  resourceTimeMs: number;
  resourceAvgTimeMs: number;
  resourceSessions: number;
  resourceRatingsCount: number;
  resourceAvgRating: number | null;
  resourceComments: number;
  resourceShares: number;
  activeResourceFiles: number;
  // Outbound Doxxmarks exits
  doxxClicks: number;
  // Share of total class page views (%)
  sharePct: number;
};

export type SubjectAnalyticsRow = {
  subjectSlug: string;
  subjectLabel: string;
  classes: string[];
  // Page engagement rollups
  pageViews: number;
  d1Views: number;
  rumVisits: number;
  activeMs: number;
  avgActiveMs: number;
  avgScrollPct: number | null;
  bounceRatePct: number | null;
  pageResourceOpens: number;
  pageSearches: number;
  pagesTracked: number;
  // Per-resource activity rollups
  resourceViews: number;
  resourceTimeMs: number;
  resourceAvgTimeMs: number;
  resourceSessions: number;
  resourceRatingsCount: number;
  resourceAvgRating: number | null;
  resourceComments: number;
  resourceShares: number;
  activeResourceFiles: number;
  // Outbound Doxxmarks exits
  doxxClicks: number;
  // Share of total subject page views (%)
  sharePct: number;
};

export type ClassSubjectMatrixRow = {
  key: string;
  classSlug: string;
  classLabel: string;
  shortClassLabel: string;
  subjectSlug: string;
  subjectLabel: string;
  pageViews: number;
  d1Views: number;
  rumVisits: number;
  activeMs: number;
  avgActiveMs: number;
  avgScrollPct: number | null;
  bounceRatePct: number | null;
  resourceViews: number;
  resourceTimeMs: number;
  resourceRatingsCount: number;
  resourceAvgRating: number | null;
  resourceComments: number;
  resourceShares: number;
  doxxClicks: number;
};

export type ClassSubjectAnalytics = {
  byClass: ClassAnalyticsRow[];
  bySubject: SubjectAnalyticsRow[];
  matrix: ClassSubjectMatrixRow[];
  totals: {
    classPageViews: number;
    subjectPageViews: number;
    resourceViews: number;
    resourceTimeMs: number;
    doxxClicks: number;
    unattributedResourceViews: number;
  };
};

type Accumulator = {
  pageViews: number;
  d1Views: number;
  rumVisits: number;
  activeMs: number;
  scrollWeightSum: number;
  scrollWeightDenom: number;
  entrySessions: number;
  bounceSessions: number;
  pageResourceOpens: number;
  pageSearches: number;
  pagesTracked: number;
  resourceViews: number;
  resourceTimeMs: number;
  resourceSessions: number;
  ratingWeightSum: number;
  ratingCount: number;
  resourceComments: number;
  resourceShares: number;
  resourceFileIds: Set<string>;
  doxxClicks: number;
  classes: Set<string>;
};

function createAcc(): Accumulator {
  return {
    pageViews: 0,
    d1Views: 0,
    rumVisits: 0,
    activeMs: 0,
    scrollWeightSum: 0,
    scrollWeightDenom: 0,
    entrySessions: 0,
    bounceSessions: 0,
    pageResourceOpens: 0,
    pageSearches: 0,
    pagesTracked: 0,
    resourceViews: 0,
    resourceTimeMs: 0,
    resourceSessions: 0,
    ratingWeightSum: 0,
    ratingCount: 0,
    resourceComments: 0,
    resourceShares: 0,
    resourceFileIds: new Set(),
    doxxClicks: 0,
    classes: new Set(),
  };
}

function safePct(num: number, denom: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(denom) || denom <= 0) return null;
  return Math.round((num / denom) * 1000) / 10;
}

export function computeClassSubjectAnalytics({
  pages,
  resourceStats,
  doxx,
}: {
  pages: readonly MergedPageRow[];
  resourceStats?: AdminResourceStatsResult | null;
  doxx?: AdminOutboundResult | null;
}): ClassSubjectAnalytics {
  const classAcc = new Map<string, Accumulator>();
  const subjectAcc = new Map<string, { label: string; acc: Accumulator }>();
  const matrixAcc = new Map<
    string,
    {
      classSlug: string;
      classLabel: string;
      shortClassLabel: string;
      subjectSlug: string;
      subjectLabel: string;
      acc: Accumulator;
    }
  >();

  // Seed all 4 canonical classes so charts always show the full lineup cleanly
  for (const cls of CANONICAL_CLASSES) {
    classAcc.set(cls.slug, createAcc());
  }

  const getSubjectBucket = (slug: string, label: string) => {
    const existing = subjectAcc.get(slug);
    if (existing) return existing;
    const created = { label, acc: createAcc() };
    subjectAcc.set(slug, created);
    return created;
  };

  const getMatrixBucket = (cls: CanonicalClassMeta, subj: { slug: string; label: string }) => {
    const key = `${cls.slug}::${subj.slug}`;
    const existing = matrixAcc.get(key);
    if (existing) return existing;
    const created = {
      classSlug: cls.slug,
      classLabel: cls.label,
      shortClassLabel: cls.shortLabel,
      subjectSlug: subj.slug,
      subjectLabel: subj.label,
      acc: createAcc(),
    };
    matrixAcc.set(key, created);
    return created;
  };

  // 1) Route-level page engagement (/classes/<class>/<subject> and /timetables/...)
  for (const page of pages) {
    const parsed = parseClassAndSubjectFromPath(page.path);
    if (!parsed.classSlug) continue;
    const clsMeta = CLASS_BY_SLUG.get(parsed.classSlug);
    if (!clsMeta) continue;

    const addPage = (acc: Accumulator) => {
      acc.pageViews += page.mergedViews;
      acc.d1Views += page.d1Views;
      acc.rumVisits += page.rumVisits;
      acc.activeMs += page.totalActiveMs;
      if (page.avgScrollPct !== null && page.d1Views > 0) {
        acc.scrollWeightSum += page.avgScrollPct * page.d1Views;
        acc.scrollWeightDenom += page.d1Views;
      }
      acc.entrySessions += page.entrySessions;
      acc.bounceSessions += page.bounceSessions;
      acc.pageResourceOpens += page.resourceOpens;
      acc.pageSearches += page.searches;
      acc.pagesTracked += 1;
    };

    const cBucket = classAcc.get(clsMeta.slug)!;
    addPage(cBucket);

    if (parsed.subjectSlug && parsed.subjectLabel) {
      const sBucket = getSubjectBucket(parsed.subjectSlug, parsed.subjectLabel);
      addPage(sBucket.acc);
      sBucket.acc.classes.add(clsMeta.shortLabel);

      const mBucket = getMatrixBucket(clsMeta, {
        slug: parsed.subjectSlug,
        label: parsed.subjectLabel,
      });
      addPage(mBucket.acc);
    }
  }

  // 2) Resource activity (views, reading time, ratings, comments, shares)
  let unattributedResourceViews = 0;
  if (resourceStats?.configured) {
    const routeResource = (
      classSlugRaw: string | null | undefined,
      classLabelRaw: string | null | undefined,
      subjectRaw: string | null | undefined,
      fileId: string,
      apply: (acc: Accumulator) => void
    ) => {
      const clsMeta = resolveClassMeta(classSlugRaw ?? classLabelRaw);
      const subj = resolveSubjectDisplay(subjectRaw);

      if (clsMeta) {
        const cBucket = classAcc.get(clsMeta.slug)!;
        cBucket.resourceFileIds.add(fileId);
        apply(cBucket);
      }
      if (subj) {
        const sBucket = getSubjectBucket(subj.slug, subj.label);
        sBucket.acc.resourceFileIds.add(fileId);
        if (clsMeta) sBucket.acc.classes.add(clsMeta.shortLabel);
        apply(sBucket.acc);
      }
      if (clsMeta && subj) {
        const mBucket = getMatrixBucket(clsMeta, subj);
        mBucket.acc.resourceFileIds.add(fileId);
        apply(mBucket.acc);
      }
      return Boolean(clsMeta);
    };

    for (const v of resourceStats.views) {
      const attributed = routeResource(v.classSlug, v.classLabel, v.subject, v.fileId, (acc) => {
        acc.resourceViews += v.viewCount;
      });
      if (!attributed) unattributedResourceViews += v.viewCount;
    }

    for (const t of resourceStats.time) {
      routeResource(t.classSlug, t.classLabel, t.subject, t.fileId, (acc) => {
        acc.resourceTimeMs += t.activeMs;
        acc.resourceSessions += t.sessions;
      });
    }

    for (const r of resourceStats.ratings) {
      routeResource(r.classSlug, r.classLabel, r.subject, r.fileId, (acc) => {
        acc.ratingWeightSum += r.average * r.count;
        acc.ratingCount += r.count;
      });
    }

    for (const c of resourceStats.comments) {
      routeResource(c.classSlug, c.classLabel, c.subject, c.fileId, (acc) => {
        acc.resourceComments += 1;
      });
    }

    for (const s of resourceStats.shares) {
      routeResource(s.classSlug, s.classLabel, s.subject, s.fileId, (acc) => {
        acc.resourceShares += s.shareCount;
      });
    }
  }

  // 3) Outbound Doxxmarks exits
  if (doxx?.configured) {
    for (const row of doxx.rows) {
      const clsMeta = resolveClassMeta(row.classSlug);
      const subj = resolveSubjectDisplay(row.subject);
      if (clsMeta) {
        classAcc.get(clsMeta.slug)!.doxxClicks += row.clicks;
      }
      if (subj) {
        const sBucket = getSubjectBucket(subj.slug, subj.label);
        sBucket.acc.doxxClicks += row.clicks;
        if (clsMeta) sBucket.acc.classes.add(clsMeta.shortLabel);
      }
      if (clsMeta && subj) {
        const mBucket = getMatrixBucket(clsMeta, subj);
        mBucket.acc.doxxClicks += row.clicks;
      }
    }
  }

  const totalClassPageViews = [...classAcc.values()].reduce((s, a) => s + a.pageViews, 0);
  const totalSubjectPageViews = [...subjectAcc.values()].reduce((s, e) => s + e.acc.pageViews, 0);

  const byClass: ClassAnalyticsRow[] = CANONICAL_CLASSES.map((cls) => {
    const acc = classAcc.get(cls.slug)!;
    return {
      classSlug: cls.slug,
      classLabel: cls.label,
      shortLabel: cls.shortLabel,
      board: cls.board,
      pageViews: acc.pageViews,
      d1Views: acc.d1Views,
      rumVisits: acc.rumVisits,
      activeMs: acc.activeMs,
      avgActiveMs: acc.d1Views > 0 ? Math.round(acc.activeMs / acc.d1Views) : 0,
      avgScrollPct:
        acc.scrollWeightDenom > 0
          ? Math.min(100, Math.round((acc.scrollWeightSum / acc.scrollWeightDenom) * 10) / 10)
          : null,
      bounceRatePct:
        acc.entrySessions > 0 ? Math.min(100, safePct(acc.bounceSessions, acc.entrySessions) ?? 0) : null,
      pageResourceOpens: acc.pageResourceOpens,
      pageSearches: acc.pageSearches,
      pagesTracked: acc.pagesTracked,
      resourceViews: acc.resourceViews,
      resourceTimeMs: acc.resourceTimeMs,
      resourceAvgTimeMs:
        acc.resourceSessions > 0
          ? Math.round(acc.resourceTimeMs / acc.resourceSessions)
          : acc.resourceTimeMs,
      resourceSessions: acc.resourceSessions,
      resourceRatingsCount: acc.ratingCount,
      resourceAvgRating:
        acc.ratingCount > 0 ? Math.round((acc.ratingWeightSum / acc.ratingCount) * 100) / 100 : null,
      resourceComments: acc.resourceComments,
      resourceShares: acc.resourceShares,
      activeResourceFiles: acc.resourceFileIds.size,
      doxxClicks: acc.doxxClicks,
      sharePct: totalClassPageViews > 0 ? safePct(acc.pageViews, totalClassPageViews) ?? 0 : 0,
    };
  });

  const bySubject: SubjectAnalyticsRow[] = [...subjectAcc.entries()]
    .map(([slug, { label, acc }]) => ({
      subjectSlug: slug,
      subjectLabel: label,
      classes: [...acc.classes].sort((a, b) => {
        const orderA = CLASS_ORDER.get(resolveClassMeta(a)?.slug ?? "") ?? 99;
        const orderB = CLASS_ORDER.get(resolveClassMeta(b)?.slug ?? "") ?? 99;
        return orderA - orderB;
      }),
      pageViews: acc.pageViews,
      d1Views: acc.d1Views,
      rumVisits: acc.rumVisits,
      activeMs: acc.activeMs,
      avgActiveMs: acc.d1Views > 0 ? Math.round(acc.activeMs / acc.d1Views) : 0,
      avgScrollPct:
        acc.scrollWeightDenom > 0
          ? Math.min(100, Math.round((acc.scrollWeightSum / acc.scrollWeightDenom) * 10) / 10)
          : null,
      bounceRatePct:
        acc.entrySessions > 0 ? Math.min(100, safePct(acc.bounceSessions, acc.entrySessions) ?? 0) : null,
      pageResourceOpens: acc.pageResourceOpens,
      pageSearches: acc.pageSearches,
      pagesTracked: acc.pagesTracked,
      resourceViews: acc.resourceViews,
      resourceTimeMs: acc.resourceTimeMs,
      resourceAvgTimeMs:
        acc.resourceSessions > 0
          ? Math.round(acc.resourceTimeMs / acc.resourceSessions)
          : acc.resourceTimeMs,
      resourceSessions: acc.resourceSessions,
      resourceRatingsCount: acc.ratingCount,
      resourceAvgRating:
        acc.ratingCount > 0 ? Math.round((acc.ratingWeightSum / acc.ratingCount) * 100) / 100 : null,
      resourceComments: acc.resourceComments,
      resourceShares: acc.resourceShares,
      activeResourceFiles: acc.resourceFileIds.size,
      doxxClicks: acc.doxxClicks,
      sharePct: totalSubjectPageViews > 0 ? safePct(acc.pageViews, totalSubjectPageViews) ?? 0 : 0,
    }))
    .sort(
      (a, b) =>
        b.pageViews + b.resourceViews - (a.pageViews + a.resourceViews) ||
        b.activeMs + b.resourceTimeMs - (a.activeMs + a.resourceTimeMs) ||
        a.subjectLabel.localeCompare(b.subjectLabel)
    );

  const matrix: ClassSubjectMatrixRow[] = [...matrixAcc.entries()]
    .map(([key, item]) => ({
      key,
      classSlug: item.classSlug,
      classLabel: item.classLabel,
      shortClassLabel: item.shortClassLabel,
      subjectSlug: item.subjectSlug,
      subjectLabel: item.subjectLabel,
      pageViews: item.acc.pageViews,
      d1Views: item.acc.d1Views,
      rumVisits: item.acc.rumVisits,
      activeMs: item.acc.activeMs,
      avgActiveMs: item.acc.d1Views > 0 ? Math.round(item.acc.activeMs / item.acc.d1Views) : 0,
      avgScrollPct:
        item.acc.scrollWeightDenom > 0
          ? Math.min(100, Math.round((item.acc.scrollWeightSum / item.acc.scrollWeightDenom) * 10) / 10)
          : null,
      bounceRatePct:
        item.acc.entrySessions > 0
          ? Math.min(100, safePct(item.acc.bounceSessions, item.acc.entrySessions) ?? 0)
          : null,
      resourceViews: item.acc.resourceViews,
      resourceTimeMs: item.acc.resourceTimeMs,
      resourceRatingsCount: item.acc.ratingCount,
      resourceAvgRating:
        item.acc.ratingCount > 0
          ? Math.round((item.acc.ratingWeightSum / item.acc.ratingCount) * 100) / 100
          : null,
      resourceComments: item.acc.resourceComments,
      resourceShares: item.acc.resourceShares,
      doxxClicks: item.acc.doxxClicks,
    }))
    .sort(
      (a, b) =>
        (CLASS_ORDER.get(a.classSlug) ?? 99) - (CLASS_ORDER.get(b.classSlug) ?? 99) ||
        b.pageViews + b.resourceViews - (a.pageViews + a.resourceViews) ||
        a.subjectLabel.localeCompare(b.subjectLabel)
    );

  const totalResourceViews = resourceStats?.configured
    ? resourceStats.views.reduce((s, v) => s + v.viewCount, 0)
    : 0;
  const totalResourceTimeMs = resourceStats?.configured
    ? resourceStats.time.reduce((s, t) => s + t.activeMs, 0)
    : 0;
  const totalDoxxClicks = doxx?.configured ? doxx.total : 0;

  return {
    byClass,
    bySubject,
    matrix,
    totals: {
      classPageViews: totalClassPageViews,
      subjectPageViews: totalSubjectPageViews,
      resourceViews: totalResourceViews,
      resourceTimeMs: totalResourceTimeMs,
      doxxClicks: totalDoxxClicks,
      unattributedResourceViews,
    },
  };
}

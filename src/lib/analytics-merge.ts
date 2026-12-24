// Pure merge layer combining Cloudflare Traffic (zone HTTP requests),
// Cloudflare Web Analytics (RUM), D1 daily engagement rollups, Campaign
// sources, and Doxxmarks outbound exits into one coherent dataset for the
// two-mode Admin Deep Analytics dashboard.

import type {
  AdminCampaignResult,
  AdminOutboundResult,
  AdminRumResult,
  AdminTrafficResult,
  RumBreakdownItem,
} from "./admin-server";
import type { AdminSiteEngagementResult, EngagementDimensionRow } from "./engagement-server";
import {
  SECTION_DISPLAY_LABEL,
  classifyPageSection,
  normalizeAnalyticsPath,
  normalizeReferrerHost,
} from "./engagement-metrics";
import { isSubdayRange, previousComparisonLabel, type AnalyticsRange } from "./admin-ranges";

export type AnalyticsSourceStatus = {
  hasTraffic: boolean;
  hasRum: boolean;
  hasEngagement: boolean;
  hasCampaign: boolean;
  hasDoxx: boolean;
};

export type MergedSummary = {
  pageViews: number;
  pageViewsSource: "cloudflare" | "d1" | "rum" | "none";
  visits: number;
  visitsSource: "cloudflare" | "d1" | "rum" | "none";
  cfPageLoads: number;
  cfVisits: number;
  rumVisits: number;
  d1Views: number;
  d1Sessions: number;
  bounceSessions: number;
  bounceRatePct: number | null;
  totalActiveMs: number;
  avgActiveMs: number;
  avgSessionMs: number;
  avgScrollPct: number | null;
  scrolled50Views: number;
  scrolled50Pct: number | null;
  resourceOpens: number;
  catalogResourceViews: number;
  searches: number;
  outboundClicks: number;
  socialActions: number;
  ratings: number;
  shares: number;
  comments: number;
  totalActions: number;
  /** Ratio of D1-tracked views to Cloudflare zone page loads (detects ad-blocker gap). */
  rumCoveragePct: number | null;
  d1VsCfRatioPct: number | null;
  todayWritesEstimate: number;
};

export type MergedTrendPoint = {
  /** ISO date ("YYYY-MM-DD") or ISO timestamp when bucket === "hour". */
  key: string;
  /** Day portion ("YYYY-MM-DD") used to correlate hourly CF with daily D1. */
  day: string;
  cfPageLoads: number | null;
  cfVisits: number | null;
  d1PageViews: number | null;
  d1Sessions: number | null;
  d1AvgActiveSec: number | null;
  d1ActiveMs: number | null;
  d1BounceRatePct: number | null;
  d1ResourceOpens: number | null;
  d1Searches: number | null;
  d1OutboundClicks: number | null;
};

export type MergedPageRow = {
  path: string;
  section: string;
  sectionLabel: string;
  d1Views: number;
  rumVisits: number;
  mergedViews: number;
  entrySessions: number;
  bounceSessions: number;
  bounceRatePct: number | null;
  totalActiveMs: number;
  avgActiveMs: number;
  avgScrollPct: number | null;
  scrolled50Views: number;
  scrolled50Pct: number | null;
  resourceOpens: number;
  searches: number;
  outboundClicks: number;
  inBothSources: boolean;
};

export type MergedDimensionRow = {
  value: string;
  rumVisits: number;
  d1Views: number;
  d1Sessions: number;
  activeMs: number;
  avgActiveMs: number;
  /** Primary volume figure used for ranking/charts (D1 views if present, else RUM visits). */
  primaryCount: number;
  sharePct: number;
};

export type MergedFunnelStage = {
  id: string;
  label: string;
  count: number;
  rateFromTopPct: number | null;
  source: "d1" | "merged" | "catalog";
};

export type MergedSearchTermRow = {
  term: string;
  searches: number;
  sharePct: number;
  lastSearchedAt: string;
};

export type MergedKpiDeltas = {
  viewsPct: number | null;
  sessionsPct: number | null;
  avgActivePct: number | null;
  bounceRatePts: number | null;
  actionsPct: number | null;
  comparisonLabel: string | null;
};

export type MergedDeepAnalytics = {
  sources: AnalyticsSourceStatus;
  bucket: "hour" | "day";
  range: AnalyticsRange | null;
  usesRollingHourlyTotals: boolean;
  trackedHost: string | null;
  summary: MergedSummary;
  deltas: MergedKpiDeltas;
  hasHourlyEngagement: boolean;
  trendSeries: MergedTrendPoint[];
  pages: MergedPageRow[];
  countries: MergedDimensionRow[];
  devices: MergedDimensionRow[];
  referrers: MergedDimensionRow[];
  browsers: RumBreakdownItem[];
  sections: Array<{
    key: string;
    label: string;
    d1Views: number;
    cfPageViews: number;
    activeMs: number;
    avgActiveMs: number;
  }>;
  funnel: MergedFunnelStage[];
  searchTerms: MergedSearchTermRow[];
};

const DEVICE_LABELS: Record<string, string> = {
  mobile: "mobile",
  tablet: "tablet",
  desktop: "desktop",
};

function normalizeDeviceKey(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower.includes("mob") || lower.includes("phone")) return "mobile";
  if (lower.includes("tab") || lower.includes("ipad")) return "tablet";
  if (lower.includes("desk") || lower.includes("pc") || lower.includes("laptop")) return "desktop";
  return DEVICE_LABELS[lower] ?? (lower || "unknown");
}

function normalizeCountryKey(raw: string): string {
  const clean = raw.trim().toUpperCase();
  return clean || "UNKNOWN";
}

function normalizeReferrerKey(raw: string): string {
  const clean = raw.trim();
  if (!clean || clean === "(direct)" || clean.toLowerCase() === "direct") return "direct";
  return normalizeReferrerHost(clean);
}

function safePct(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return Math.round((numerator / denominator) * 1000) / 10;
}

function mergeDimensions(
  rumItems: readonly RumBreakdownItem[],
  d1Items: readonly EngagementDimensionRow[],
  normalizeKey: (value: string) => string
): MergedDimensionRow[] {
  const map = new Map<
    string,
    { rumVisits: number; d1Views: number; d1Sessions: number; activeMs: number }
  >();

  for (const item of rumItems) {
    const key = normalizeKey(item.label);
    const prev = map.get(key) ?? { rumVisits: 0, d1Views: 0, d1Sessions: 0, activeMs: 0 };
    prev.rumVisits += Number(item.visits ?? 0);
    map.set(key, prev);
  }

  for (const item of d1Items) {
    const key = normalizeKey(item.value);
    const prev = map.get(key) ?? { rumVisits: 0, d1Views: 0, d1Sessions: 0, activeMs: 0 };
    prev.d1Views += Number(item.views ?? 0);
    prev.d1Sessions += Number(item.sessions ?? 0);
    prev.activeMs += Number(item.activeMs ?? 0);
    map.set(key, prev);
  }

  const rows: MergedDimensionRow[] = [];
  for (const [value, agg] of map.entries()) {
    const primaryCount = agg.d1Views > 0 ? agg.d1Views : agg.rumVisits;
    rows.push({
      value,
      rumVisits: agg.rumVisits,
      d1Views: agg.d1Views,
      d1Sessions: agg.d1Sessions,
      activeMs: agg.activeMs,
      avgActiveMs: agg.d1Views > 0 ? Math.round(agg.activeMs / agg.d1Views) : 0,
      primaryCount,
      sharePct: 0,
    });
  }

  const totalPrimary = rows.reduce((sum, r) => sum + r.primaryCount, 0);
  if (totalPrimary > 0) {
    for (const r of rows) {
      r.sharePct = Math.round((r.primaryCount / totalPrimary) * 1000) / 10;
    }
  }

  rows.sort(
    (a, b) =>
      b.primaryCount - a.primaryCount ||
      b.rumVisits - a.rumVisits ||
      b.activeMs - a.activeMs ||
      a.value.localeCompare(b.value)
  );
  return rows;
}

/** Merges Cloudflare Traffic, Cloudflare RUM, D1 Engagement, Campaign, and Doxxmarks datasets. */
export function mergeDeepAnalytics({
  traffic,
  rum,
  engagement,
  campaign,
  doxx,
}: {
  traffic: AdminTrafficResult | null;
  rum: AdminRumResult | null;
  engagement: AdminSiteEngagementResult | null;
  campaign: AdminCampaignResult | null;
  doxx: AdminOutboundResult | null;
}): MergedDeepAnalytics {
  const hasTraffic = Boolean(traffic?.configured);
  const hasRum = Boolean(rum?.configured);
  const hasEngagement = Boolean(engagement?.configured);
  const hasCampaign = Boolean(campaign?.configured);
  const hasDoxx = Boolean(doxx?.configured);

  const cfTraffic = traffic?.configured ? traffic : null;
  const cfRum = rum?.configured ? rum : null;
  const d1 = engagement?.configured ? engagement : null;
  const doxxData = doxx?.configured ? doxx : null;

  // --- Summary rollups ---
  const cfPageLoads = cfTraffic ? cfTraffic.days.reduce((sum, d) => sum + d.pageLoads, 0) : 0;
  const cfVisits = cfTraffic ? cfTraffic.days.reduce((sum, d) => sum + d.visits, 0) : 0;
  const rumVisits = cfRum ? cfRum.totalVisits : 0;

  let d1Views = 0;
  let d1DailyViews = 0;
  let d1Sessions = 0;
  let bounceSessions = 0;
  let totalActiveMs = 0;
  let scrollPctSum = 0;
  let scrolled50Views = 0;
  let d1ResourceOpens = 0;
  let d1Searches = 0;
  let d1OutboundClicks = 0;

  const d1Range = d1?.range ?? null;
  const isRollingHourlyRange = d1Range === "24h" || (d1Range !== null && isSubdayRange(d1Range));
  const usesRollingHourlyTotals = Boolean(d1 && isRollingHourlyRange && (d1.hourly?.length ?? 0) > 0);

  if (d1) {
    for (const day of d1.days) {
      d1DailyViews += day.pageViews;
      scrollPctSum += day.scrollPctSum;
      scrolled50Views += day.scrolled50Views;
    }

    if (usesRollingHourlyTotals) {
      for (const hr of d1.hourly) {
        d1Views += hr.pageViews;
        d1Sessions += hr.sessions;
        bounceSessions += hr.bounceSessions;
        totalActiveMs += hr.activeMs;
        d1ResourceOpens += hr.resourceOpens;
        d1Searches += hr.searches;
        d1OutboundClicks += hr.outboundClicks;
      }
    } else {
      for (const day of d1.days) {
        d1Views += day.pageViews;
        d1Sessions += day.sessions;
        bounceSessions += day.bounceSessions;
        totalActiveMs += day.activeMs;
        d1ResourceOpens += day.resourceOpens;
        d1Searches += day.searches;
        d1OutboundClicks += day.outboundClicks;
      }
    }
  }

  const ratings = d1?.socialActions.ratings ?? 0;
  const shares = d1?.socialActions.shares ?? 0;
  const comments = d1?.socialActions.comments ?? 0;
  const catalogResourceViews = d1?.socialActions.catalogResourceViews ?? 0;
  const socialActions = ratings + shares + comments;

  const doxxTotalClicks = doxxData
    ? doxxData.rows.reduce((sum, r) => sum + r.clicks, 0)
    : 0;
  const outboundClicks = Math.max(d1OutboundClicks, d1?.socialActions.outboundClicksTable ?? 0, doxxTotalClicks);
  const resourceOpens = Math.max(d1ResourceOpens, catalogResourceViews);

  let pageViews = 0;
  let pageViewsSource: MergedSummary["pageViewsSource"] = "none";
  if (hasTraffic && cfPageLoads > 0) {
    pageViews = cfPageLoads;
    pageViewsSource = "cloudflare";
  } else if (hasEngagement && d1Views > 0) {
    pageViews = d1Views;
    pageViewsSource = "d1";
  } else if (hasRum && rumVisits > 0) {
    pageViews = rumVisits;
    pageViewsSource = "rum";
  } else if (hasTraffic) {
    pageViewsSource = "cloudflare";
  } else if (hasEngagement) {
    pageViewsSource = "d1";
  }

  let visits = 0;
  let visitsSource: MergedSummary["visitsSource"] = "none";
  if (hasTraffic && cfVisits > 0) {
    visits = cfVisits;
    visitsSource = "cloudflare";
  } else if (hasRum && rumVisits > 0) {
    visits = rumVisits;
    visitsSource = "rum";
  } else if (hasEngagement && d1Sessions > 0) {
    visits = d1Sessions;
    visitsSource = "d1";
  } else if (hasTraffic) {
    visitsSource = "cloudflare";
  } else if (hasEngagement) {
    visitsSource = "d1";
  }

  const summary: MergedSummary = {
    pageViews,
    pageViewsSource,
    visits,
    visitsSource,
    cfPageLoads,
    cfVisits,
    rumVisits,
    d1Views,
    d1Sessions,
    bounceSessions,
    bounceRatePct: d1Sessions > 0 ? Math.min(100, safePct(bounceSessions, d1Sessions) ?? 0) : null,
    totalActiveMs,
    avgActiveMs: d1Views > 0 ? Math.round(totalActiveMs / d1Views) : 0,
    avgSessionMs: d1Sessions > 0 ? Math.round(totalActiveMs / d1Sessions) : 0,
    avgScrollPct:
      d1DailyViews > 0 ? Math.min(100, Math.round((scrollPctSum / d1DailyViews) * 10) / 10) : null,
    scrolled50Views,
    scrolled50Pct:
      d1DailyViews > 0 ? Math.min(100, safePct(scrolled50Views, d1DailyViews) ?? 0) : null,
    resourceOpens,
    catalogResourceViews,
    searches: d1Searches,
    outboundClicks,
    socialActions,
    ratings,
    shares,
    comments,
    totalActions: resourceOpens + d1Searches + outboundClicks + socialActions,
    rumCoveragePct: cfPageLoads > 0 && hasRum ? safePct(rumVisits, cfPageLoads) : null,
    d1VsCfRatioPct: cfPageLoads > 0 && hasEngagement ? safePct(d1Views, cfPageLoads) : null,
    todayWritesEstimate: d1?.todayWritesEstimate ?? 0,
  };

  // --- Merged trend series ---
  const bucket: "hour" | "day" = cfTraffic?.bucket ?? "day";
  const d1ByDay = new Map((d1?.days ?? []).map((row) => [row.day, row]));
  const d1HourlyRows = d1?.hourly ?? [];
  const hasHourlyEngagement = d1HourlyRows.length > 0;
  const d1ByHour = new Map(
    d1HourlyRows.map((row) => [row.hour.slice(0, 13), row]),
  );
  const trendSeries: MergedTrendPoint[] = [];

  if (bucket === "hour" && cfTraffic) {
    for (const pt of cfTraffic.days) {
      const dayKey = pt.date.slice(0, 10);
      const hourKey = pt.date.slice(0, 13);
      // Use real hourly D1 rollups when available — never stamp a whole day's
      // total across every hour (which caused flat horizontal lines at 5:30 AM IST).
      const hRow = hasHourlyEngagement ? d1ByHour.get(hourKey) : undefined;
      trendSeries.push({
        key: pt.date,
        day: dayKey,
        cfPageLoads: pt.pageLoads,
        cfVisits: pt.visits,
        d1PageViews: hasHourlyEngagement ? (hRow ? hRow.pageViews : 0) : null,
        d1Sessions: hasHourlyEngagement ? (hRow ? hRow.sessions : 0) : null,
        d1AvgActiveSec:
          hasHourlyEngagement
            ? hRow && hRow.pageViews > 0
              ? Math.round(hRow.activeMs / hRow.pageViews / 1000)
              : 0
            : null,
        d1ActiveMs: hasHourlyEngagement ? (hRow ? hRow.activeMs : 0) : null,
        d1BounceRatePct:
          hasHourlyEngagement && hRow && hRow.sessions > 0
            ? Math.min(100, safePct(hRow.bounceSessions, hRow.sessions) ?? 0)
            : null,
        d1ResourceOpens: hasHourlyEngagement ? (hRow ? hRow.resourceOpens : 0) : null,
        d1Searches: hasHourlyEngagement ? (hRow ? hRow.searches : 0) : null,
        d1OutboundClicks: hasHourlyEngagement ? (hRow ? hRow.outboundClicks : 0) : null,
      });
    }
  } else {
    const cfByDay = new Map((cfTraffic?.days ?? []).map((row) => [row.date.slice(0, 10), row]));
    const allDays = new Set<string>([...cfByDay.keys(), ...d1ByDay.keys()]);
    const sortedDays = [...allDays].sort((a, b) => a.localeCompare(b));
    for (const dayKey of sortedDays) {
      const cfRow = cfByDay.get(dayKey);
      const d1Row = d1ByDay.get(dayKey);
      trendSeries.push({
        key: dayKey,
        day: dayKey,
        cfPageLoads: cfRow ? cfRow.pageLoads : cfTraffic ? 0 : null,
        cfVisits: cfRow ? cfRow.visits : cfTraffic ? 0 : null,
        d1PageViews: d1Row ? d1Row.pageViews : d1 ? 0 : null,
        d1Sessions: d1Row ? d1Row.sessions : d1 ? 0 : null,
        d1AvgActiveSec:
          d1Row && d1Row.pageViews > 0 ? Math.round(d1Row.activeMs / d1Row.pageViews / 1000) : 0,
        d1ActiveMs: d1Row ? d1Row.activeMs : d1 ? 0 : null,
        d1BounceRatePct:
          d1Row && d1Row.sessions > 0
            ? Math.min(100, safePct(d1Row.bounceSessions, d1Row.sessions) ?? 0)
            : null,
        d1ResourceOpens: d1Row ? d1Row.resourceOpens : d1 ? 0 : null,
        d1Searches: d1Row ? d1Row.searches : d1 ? 0 : null,
        d1OutboundClicks: d1Row ? d1Row.outboundClicks : d1 ? 0 : null,
      });
    }
  }

  // --- Merged pages (full outer join CF RUM topPaths + D1 page_daily_engagement) ---
  const pageMap = new Map<
    string,
    {
      section: string;
      d1Views: number;
      rumVisits: number;
      entrySessions: number;
      bounceSessions: number;
      totalActiveMs: number;
      scrollPctSum: number;
      scrolled50Views: number;
      resourceOpens: number;
      searches: number;
      outboundClicks: number;
    }
  >();

  for (const row of cfRum?.topPaths ?? []) {
    const path = normalizeAnalyticsPath(row.label);
    const prev = pageMap.get(path) ?? {
      section: classifyPageSection(path),
      d1Views: 0,
      rumVisits: 0,
      entrySessions: 0,
      bounceSessions: 0,
      totalActiveMs: 0,
      scrollPctSum: 0,
      scrolled50Views: 0,
      resourceOpens: 0,
      searches: 0,
      outboundClicks: 0,
    };
    prev.rumVisits += Number(row.visits ?? 0);
    pageMap.set(path, prev);
  }

  for (const row of d1?.pages ?? []) {
    const path = normalizeAnalyticsPath(row.path);
    const prev = pageMap.get(path) ?? {
      section: row.section || classifyPageSection(path),
      d1Views: 0,
      rumVisits: 0,
      entrySessions: 0,
      bounceSessions: 0,
      totalActiveMs: 0,
      scrollPctSum: 0,
      scrolled50Views: 0,
      resourceOpens: 0,
      searches: 0,
      outboundClicks: 0,
    };
    prev.section = row.section || prev.section;
    prev.d1Views += row.pageViews;
    prev.entrySessions += row.entrySessions;
    prev.bounceSessions += row.bounceSessions;
    prev.totalActiveMs += row.activeMs;
    prev.scrollPctSum += row.scrollPctSum;
    prev.scrolled50Views += row.scrolled50Views;
    prev.resourceOpens += row.resourceOpens;
    prev.searches += row.searches;
    prev.outboundClicks += row.outboundClicks;
    pageMap.set(path, prev);
  }

  const pages: MergedPageRow[] = [...pageMap.entries()].map(([path, agg]) => ({
    path,
    section: agg.section,
    sectionLabel: SECTION_DISPLAY_LABEL[agg.section] ?? agg.section,
    d1Views: agg.d1Views,
    rumVisits: agg.rumVisits,
    mergedViews: agg.d1Views > 0 ? agg.d1Views : agg.rumVisits,
    entrySessions: agg.entrySessions,
    bounceSessions: agg.bounceSessions,
    bounceRatePct:
      agg.entrySessions > 0 ? Math.min(100, safePct(agg.bounceSessions, agg.entrySessions) ?? 0) : null,
    totalActiveMs: agg.totalActiveMs,
    avgActiveMs: agg.d1Views > 0 ? Math.round(agg.totalActiveMs / agg.d1Views) : 0,
    avgScrollPct:
      agg.d1Views > 0 ? Math.min(100, Math.round((agg.scrollPctSum / agg.d1Views) * 10) / 10) : null,
    scrolled50Views: agg.scrolled50Views,
    scrolled50Pct:
      agg.d1Views > 0 ? Math.min(100, safePct(agg.scrolled50Views, agg.d1Views) ?? 0) : null,
    resourceOpens: agg.resourceOpens,
    searches: agg.searches,
    outboundClicks: agg.outboundClicks,
    inBothSources: agg.d1Views > 0 && agg.rumVisits > 0,
  }));

  pages.sort(
    (a, b) =>
      b.mergedViews - a.mergedViews ||
      b.rumVisits - a.rumVisits ||
      b.totalActiveMs - a.totalActiveMs ||
      a.path.localeCompare(b.path)
  );

  // --- Merged dimensions ---
  const countries = mergeDimensions(
    cfRum?.topCountries ?? [],
    d1?.countries ?? [],
    normalizeCountryKey
  );
  const devices = mergeDimensions(
    cfRum?.topDeviceTypes ?? [],
    d1?.devices ?? [],
    normalizeDeviceKey
  );
  const referrers = mergeDimensions(
    cfRum?.topReferrers ?? [],
    d1?.referrers ?? [],
    normalizeReferrerKey
  );
  const browsers = [...(cfRum?.topBrowsers ?? [])].sort((a, b) => b.visits - a.visits);

  // --- Merged sections ---
  const sectionAgg = new Map<
    string,
    { label: string; d1Views: number; cfPageViews: number; activeMs: number }
  >();
  for (const s of cfTraffic?.sections ?? []) {
    const key = classifyPageSection(s.path);
    const prev = sectionAgg.get(key) ?? {
      label: SECTION_DISPLAY_LABEL[key] ?? s.label,
      d1Views: 0,
      cfPageViews: 0,
      activeMs: 0,
    };
    prev.cfPageViews += s.pageViews;
    sectionAgg.set(key, prev);
  }
  for (const s of d1?.sections ?? []) {
    const key = s.value || "other";
    const prev = sectionAgg.get(key) ?? {
      label: SECTION_DISPLAY_LABEL[key] ?? key,
      d1Views: 0,
      cfPageViews: 0,
      activeMs: 0,
    };
    prev.d1Views += s.views;
    prev.activeMs += s.activeMs;
    sectionAgg.set(key, prev);
  }
  const sections = [...sectionAgg.entries()]
    .map(([key, agg]) => ({
      key,
      label: agg.label,
      d1Views: agg.d1Views,
      cfPageViews: agg.cfPageViews,
      activeMs: agg.activeMs,
      avgActiveMs: agg.d1Views > 0 ? Math.round(agg.activeMs / agg.d1Views) : 0,
    }))
    .sort((a, b) => Math.max(b.d1Views, b.cfPageViews) - Math.max(a.d1Views, a.cfPageViews));

  // --- Engagement funnel ---
  const funnelTop = d1Views > 0 ? d1Views : pageViews;
  const funnel: MergedFunnelStage[] = [
    {
      id: "views",
      label: "Page views",
      count: funnelTop,
      rateFromTopPct: funnelTop > 0 ? 100 : null,
      source: d1Views > 0 ? "d1" : "merged",
    },
    {
      id: "scroll50",
      label: "Scrolled 50%+",
      count: scrolled50Views,
      rateFromTopPct: safePct(scrolled50Views, funnelTop),
      source: "d1",
    },
    {
      id: "resource_opens",
      label: "Resource opens",
      count: resourceOpens,
      rateFromTopPct: safePct(resourceOpens, funnelTop),
      source: catalogResourceViews > d1ResourceOpens ? "catalog" : "merged",
    },
    {
      id: "searches",
      label: "Searches",
      count: d1Searches,
      rateFromTopPct: safePct(d1Searches, funnelTop),
      source: "d1",
    },
    {
      id: "social",
      label: "Ratings / shares / comments",
      count: socialActions,
      rateFromTopPct: safePct(socialActions, funnelTop),
      source: "catalog",
    },
    {
      id: "outbound",
      label: "Doxxmarks exits",
      count: outboundClicks,
      rateFromTopPct: safePct(outboundClicks, funnelTop),
      source: "merged",
    },
  ];

  // --- Top search terms ---
  const totalSearchCount = (d1?.searchTerms ?? []).reduce((sum, t) => sum + t.searches, 0);
  const searchTerms: MergedSearchTermRow[] = (d1?.searchTerms ?? []).map((t) => ({
    term: t.term,
    searches: t.searches,
    sharePct: totalSearchCount > 0 ? Math.round((t.searches / totalSearchCount) * 1000) / 10 : 0,
    lastSearchedAt: t.lastSearchedAt,
  }));

  // --- Period-over-period KPI deltas ---
  const resolvedRange = d1Range ?? cfTraffic?.range ?? null;
  const deltaPct = (curr: number, prev: number | undefined | null): number | null => {
    if (!prev || prev <= 0 || !Number.isFinite(curr)) return null;
    return Math.round(((curr - prev) / prev) * 1000) / 10;
  };
  const cfPrev = cfTraffic?.previousTotals ?? null;
  const prev = d1?.previousSummary ?? null;
  const prevAvgActiveMs = prev && prev.pageViews > 0 ? Math.round(prev.activeMs / prev.pageViews) : null;
  const prevBouncePct =
    prev && prev.sessions > 0 ? Math.min(100, safePct(prev.bounceSessions, prev.sessions) ?? 0) : null;
  const prevActions = prev ? prev.resourceOpens + prev.searches + prev.outboundClicks : null;

  const halfSplitDelta = (pick: (pt: MergedTrendPoint) => number): number | null => {
    if (trendSeries.length < 6 || bucket !== "day") return null;
    const mid = Math.floor(trendSeries.length / 2);
    const firstHalf = trendSeries.slice(0, mid).reduce((s, p) => s + pick(p), 0);
    const secondHalf = trendSeries.slice(mid).reduce((s, p) => s + pick(p), 0);
    return deltaPct(secondHalf, firstHalf);
  };

  const viewsPct = (() => {
    if (summary.pageViewsSource === "cloudflare" && cfPrev) {
      return deltaPct(cfPageLoads, cfPrev.pageLoads);
    }
    if (prev) return deltaPct(d1Views, prev.pageViews);
    return halfSplitDelta((p) => p.cfPageLoads ?? p.d1PageViews ?? 0);
  })();

  const sessionsPct = (() => {
    if (summary.visitsSource === "cloudflare" && cfPrev) {
      return deltaPct(cfVisits, cfPrev.visits);
    }
    if (prev) return deltaPct(d1Sessions, prev.sessions);
    return halfSplitDelta((p) => p.d1Sessions ?? p.cfVisits ?? 0);
  })();

  const deltas: MergedKpiDeltas = {
    viewsPct,
    sessionsPct,
    avgActivePct: prevAvgActiveMs ? deltaPct(summary.avgActiveMs, prevAvgActiveMs) : null,
    bounceRatePts:
      prevBouncePct !== null && summary.bounceRatePct !== null
        ? Math.round((summary.bounceRatePct - prevBouncePct) * 10) / 10
        : null,
    actionsPct:
      prevActions !== null && prevActions > 0
        ? deltaPct(d1ResourceOpens + d1Searches + d1OutboundClicks, prevActions)
        : null,
    comparisonLabel: previousComparisonLabel(resolvedRange),
  };

  return {
    sources: { hasTraffic, hasRum, hasEngagement, hasCampaign, hasDoxx },
    bucket,
    range: resolvedRange,
    usesRollingHourlyTotals,
    trackedHost: cfTraffic?.trackedHost ?? cfRum?.trackedHost ?? null,
    summary,
    deltas,
    hasHourlyEngagement,
    trendSeries,
    pages,
    countries,
    devices,
    referrers,
    browsers,
    sections,
    funnel,
    searchTerms,
  };
}

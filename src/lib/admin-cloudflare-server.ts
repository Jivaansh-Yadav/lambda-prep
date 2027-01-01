import { createServerFn } from "@tanstack/react-start";
import { getDb, isValidCacheRange, nowIso, parseJsonColumn } from "./db";
import {
  ADMIN_DEFAULT_RANGE,
  isAnalyticsRange,
  resolveAnalyticsWindow,
  resolvePreviousAnalyticsWindow,
  type AnalyticsRange,
  type AnalyticsWindow,
} from "./admin-ranges";
import { getCloudflareIntegrationConfig } from "./cloudflare-integration-server";
import { SITE_URL } from "./lambda-prep";
import { chunkWindows, type RumWindow } from "./rum-windows";
import { buildSections, SECTION_PATH_LIKE, type SectionBreakdownItem } from "./section-breakdown";
import { requirePasscode } from "./admin-auth-server";

const CACHE_TTL_MS = 5 * 60 * 1000;

export type TrafficDay = {
  date: string;
  pageLoads: number;
  visits: number;
};

function trafficBucketLimit(bucket: "hour" | "day", window: RumWindow): number {
  const spanMs = window.until.getTime() - window.since.getTime();
  return bucket === "hour" ? Math.ceil(spanMs / 3_600_000) + 2 : Math.ceil(spanMs / 86_400_000) + 2;
}

export type TrafficPreviousTotals = {
  pageLoads: number;
  visits: number;
};

export type AdminTrafficResult =
  | {
      configured: true;
      range?: AnalyticsRange;
      days: TrafficDay[];
      sections: SectionBreakdownItem[];
      bucket: "hour" | "day";
      previousTotals?: TrafficPreviousTotals | null;
      trackedHost: string;
      cache: { hit: boolean; fetchedAt: string };
    }
  | { configured: false; reason: string };

const CLOUDFLARE_GRAPHQL_ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
const TRACKED_HOST = new URL(SITE_URL).host;

function resolveTrackedHost(value: unknown): string {
  if (typeof value === "string") {
    const host = value.trim().toLowerCase();
    if (host.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/.test(host)) {
      return host;
    }
  }
  return TRACKED_HOST;
}

const sectionPathFilter = `[${SECTION_PATH_LIKE.map((p) => `{ requestPath_like: "${p}" }`).join(", ")}]`;

const TRAFFIC_QUERY_BY_DAY = `
  query GetTrafficData($accountTag: String!, $host: String!, $since: Time!, $until: Time!, $limit: Int!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        dailyTraffic: rumPageloadEventsAdaptiveGroups(
          limit: $limit,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [date_ASC]
        ) {
          count
          sum { visits }
          dimensions { bucket: date }
        }
        sectionBreakdown: rumPageloadEventsAdaptiveGroups(
          limit: 1000,
          filter: {
            bot: 0,
            requestHost: $host,
            datetime_geq: $since,
            datetime_lt: $until,
            OR: ${sectionPathFilter}
          }
        ) {
          count
          sum { visits }
          dimensions { requestPath }
        }
      }
    }
  }
`;

const TRAFFIC_QUERY_BY_HOUR = `
  query GetTrafficData($accountTag: String!, $host: String!, $since: Time!, $until: Time!, $limit: Int!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        dailyTraffic: rumPageloadEventsAdaptiveGroups(
          limit: $limit,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [datetimeHour_ASC]
        ) {
          count
          sum { visits }
          dimensions { bucket: datetimeHour }
        }
        sectionBreakdown: rumPageloadEventsAdaptiveGroups(
          limit: 1000,
          filter: {
            bot: 0,
            requestHost: $host,
            datetime_geq: $since,
            datetime_lt: $until,
            OR: ${sectionPathFilter}
          }
        ) {
          count
          sum { visits }
          dimensions { requestPath }
        }
      }
    }
  }
`;

const TRAFFIC_TOTAL_QUERY = `
  query GetTrafficTotal($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        totals: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until }
        ) {
          count
          sum { visits }
        }
      }
    }
  }
`;

const VISIT_FILTER = `bot: 0, requestHost: $host, refererHost_neq: $host, datetime_geq: $since, datetime_lt: $until`;

const TRAFFIC_TOTAL_VISIT_FALLBACK_QUERY = `
  query GetTrafficTotalVisitFallback($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        totals: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { ${VISIT_FILTER} }
        ) {
          count
        }
      }
    }
  }
`;

async function readGraphqlResponse<T>(
  response: Response
): Promise<{ ok: true; json: T } | { ok: false; reason: string }> {
  const text = await response.text();
  try {
    return { ok: true, json: JSON.parse(text) as T };
  } catch {
    const detail = text
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    return {
      ok: false,
      reason: `Cloudflare's API answered HTTP ${response.status} with a non-JSON body${detail ? ` (${detail})` : ""}. Usually a revoked/expired API token or the wrong account ID in cloudflare_integration.`,
    };
  }
}

type CloudflareGraphQLResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        dailyTraffic?: Array<{
          count: number;
          dimensions: { bucket: string };
          sum: { visits: number };
        }>;
        sectionBreakdown?: Array<{
          count: number;
          sum: { visits: number };
          dimensions: { requestPath: string };
        }>;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

type CachedPayload = {
  range?: AnalyticsRange;
  days: TrafficDay[];
  sections: SectionBreakdownItem[];
  bucket: "hour" | "day";
  previousTotals?: TrafficPreviousTotals | null;
  trackedHost: string;
};

async function readCache(range: string): Promise<{ payload: CachedPayload; fetchedAt: Date } | null> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return null;
  const row = await db
    .prepare(`SELECT payload, fetched_at FROM cloudflare_analytics_cache WHERE range = ? LIMIT 1`)
    .bind(range)
    .first<{ payload: string | CachedPayload | null; fetched_at: string }>();
  const payload = parseJsonColumn<CachedPayload>(row?.payload);
  if (!row || !isCurrentPayload(payload)) return null;
  return { payload, fetchedAt: new Date(row.fetched_at) };
}

function isCurrentPayload(payload: CachedPayload | null | undefined): payload is CachedPayload {
  if (!payload || !Array.isArray(payload.sections) || !Array.isArray(payload.days)) return false;
  if (payload.bucket !== "hour" && payload.bucket !== "day") return false;
  if (!("previousTotals" in payload)) return false;
  return payload.sections.every(
    (section) => typeof section?.pageViews === "number" && typeof section?.visits === "number"
  );
}

async function writeCache(range: string, payload: CachedPayload): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(
      `INSERT INTO cloudflare_analytics_cache (range, payload, fetched_at)
       VALUES (?, ?, ?)
       ON CONFLICT (range) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`
    )
    .bind(range, JSON.stringify(payload), nowIso())
    .run();
}

async function deleteCache(range: string): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(`DELETE FROM cloudflare_analytics_cache WHERE range = ?`)
    .bind(range)
    .run();
}

function visitFallbackQuery(bucket: "hour" | "day"): string {
  const dimension = bucket === "hour" ? "datetimeHour" : "date";
  const order = bucket === "hour" ? "datetimeHour_ASC" : "date_ASC";
  return `
  query GetVisitFallback($accountTag: String!, $host: String!, $since: Time!, $until: Time!, $limit: Int!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        visitBuckets: rumPageloadEventsAdaptiveGroups(
          limit: $limit,
          filter: { ${VISIT_FILTER} },
          orderBy: [${order}]
        ) {
          count
          dimensions { bucket: ${dimension} }
        }
        visitSections: rumPageloadEventsAdaptiveGroups(
          limit: 1000,
          filter: {
            ${VISIT_FILTER},
            OR: ${sectionPathFilter}
          }
        ) {
          count
          dimensions { requestPath }
        }
      }
    }
  }
`;
}

type VisitFallbackResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        visitBuckets?: Array<{ count: number; dimensions: { bucket: string } }>;
        visitSections?: Array<{ count: number; dimensions: { requestPath: string } }>;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

async function fetchVisitFallback(
  bucket: "hour" | "day",
  host: string,
  apiToken: string,
  accountId: string,
  windows: RumWindow[]
): Promise<{ byBucket: Map<string, number>; byPath: Map<string, number> } | null> {
  const byBucket = new Map<string, number>();
  const byPath = new Map<string, number>();

  for (const window of windows) {
    try {
      const response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: visitFallbackQuery(bucket),
          variables: {
            accountTag: accountId,
            host,
            since: window.since.toISOString(),
            until: window.until.toISOString(),
            limit: trafficBucketLimit(bucket, window),
          },
        }),
      });

      const parsed = await readGraphqlResponse<VisitFallbackResponse>(response);
      if (!parsed.ok || parsed.json.errors?.length) return null;

      const account = parsed.json.data?.viewer?.accounts?.[0];
      for (const row of account?.visitBuckets ?? []) {
        const key = row.dimensions.bucket;
        byBucket.set(key, (byBucket.get(key) ?? 0) + row.count);
      }
      for (const row of account?.visitSections ?? []) {
        const path = row.dimensions.requestPath;
        byPath.set(path, (byPath.get(path) ?? 0) + row.count);
      }
    } catch {
      return null;
    }
  }

  return { byBucket, byPath };
}

type TrafficTotalGraphQLResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        totals?: Array<{ count?: number; sum?: { visits?: number } }>;
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

async function fetchPreviousTrafficTotals(
  range: AnalyticsRange,
  window: AnalyticsWindow,
  host: string,
  apiToken: string,
  accountId: string
): Promise<TrafficPreviousTotals | null> {
  const prevWin = resolvePreviousAnalyticsWindow(range, window);
  if (!prevWin) return null;

  const slices = chunkWindows(prevWin.since.getTime(), prevWin.until.getTime());
  if (slices.length === 0) return null;

  let pageLoads = 0;
  let visits = 0;

  try {
    const responses = await Promise.all(
      slices.map((slice) =>
        fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: TRAFFIC_TOTAL_QUERY,
            variables: {
              accountTag: accountId,
              host,
              since: slice.since.toISOString(),
              until: slice.until.toISOString(),
            },
          }),
        }).then((r) => readGraphqlResponse<TrafficTotalGraphQLResponse>(r))
      )
    );

    for (const parsed of responses) {
      if (!parsed.ok || parsed.json.errors?.length) return null;
      const row = parsed.json.data?.viewer?.accounts?.[0]?.totals?.[0];
      pageLoads += Number(row?.count ?? 0);
      visits += Number(row?.sum?.visits ?? 0);
    }

    if (visits === 0 && pageLoads > 0) {
      const fbResponses = await Promise.all(
        slices.map((slice) =>
          fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query: TRAFFIC_TOTAL_VISIT_FALLBACK_QUERY,
              variables: {
                accountTag: accountId,
                host,
                since: slice.since.toISOString(),
                until: slice.until.toISOString(),
              },
            }),
          }).then((r) => readGraphqlResponse<TrafficTotalGraphQLResponse>(r))
        )
      );
      let fallbackVisits = 0;
      let ok = true;
      for (const parsed of fbResponses) {
        if (!parsed.ok || parsed.json.errors?.length) {
          ok = false;
          break;
        }
        fallbackVisits += Number(parsed.json.data?.viewer?.accounts?.[0]?.totals?.[0]?.count ?? 0);
      }
      if (ok && fallbackVisits > 0) visits = fallbackVisits;
    }

    return { pageLoads, visits };
  } catch {
    return null;
  }
}

async function fetchFromCloudflare(
  window: AnalyticsWindow,
  host: string,
  range: AnalyticsRange
): Promise<AdminTrafficResult> {
  let config: Awaited<ReturnType<typeof getCloudflareIntegrationConfig>>;
  try {
    config = await getCloudflareIntegrationConfig();
  } catch (error) {
    return {
      configured: false,
      reason: `Could not read the cloudflare_integration row from Neon: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!config) {
    return {
      configured: false,
      reason:
        "Web Analytics isn't configured yet. Seed the cloudflare_integration row (Cloudflare account ID + a RUM API token with Account → Analytics → Read scope) in Neon.",
    };
  }
  const { accountId, rumApiToken: apiToken } = config;
  const windows = chunkWindows(window.since.getTime(), window.until.getTime());

  const loadsByBucket = new Map<string, number>();
  const visitsByBucket = new Map<string, number>();
  const pageViewsByPath = new Map<string, number>();
  const visitsByPath = new Map<string, number>();

  for (const slice of windows) {
    let response: Response;
    try {
      response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: window.bucket === "hour" ? TRAFFIC_QUERY_BY_HOUR : TRAFFIC_QUERY_BY_DAY,
          variables: {
            accountTag: accountId,
            host,
            since: slice.since.toISOString(),
            until: slice.until.toISOString(),
            limit: trafficBucketLimit(window.bucket, slice),
          },
        }),
      });
    } catch (error) {
      return {
        configured: false,
        reason: `Could not reach Cloudflare's API: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const parsed = await readGraphqlResponse<CloudflareGraphQLResponse>(response);
    if (!parsed.ok) return { configured: false, reason: parsed.reason };
    const json = parsed.json;

    if (json.errors?.length) {
      return { configured: false, reason: json.errors[0]?.message ?? "Cloudflare API returned an error." };
    }

    const account = json.data?.viewer?.accounts?.[0];
    for (const row of account?.dailyTraffic ?? []) {
      const bucket = row.dimensions.bucket;
      loadsByBucket.set(bucket, (loadsByBucket.get(bucket) ?? 0) + row.count);
      visitsByBucket.set(bucket, (visitsByBucket.get(bucket) ?? 0) + row.sum.visits);
    }
    for (const row of account?.sectionBreakdown ?? []) {
      const path = row.dimensions.requestPath;
      pageViewsByPath.set(path, (pageViewsByPath.get(path) ?? 0) + row.count);
      visitsByPath.set(path, (visitsByPath.get(path) ?? 0) + (row.sum?.visits ?? 0));
    }
  }

  const totalLoads = [...loadsByBucket.values()].reduce((sum, n) => sum + n, 0);
  const totalApiVisits = [...visitsByBucket.values()].reduce((sum, n) => sum + n, 0);
  if (totalApiVisits === 0 && totalLoads > 0) {
    const fallback = await fetchVisitFallback(window.bucket, host, apiToken, accountId, windows);
    if (fallback && fallback.byBucket.size > 0) {
      visitsByBucket.clear();
      for (const [bucket, count] of fallback.byBucket) visitsByBucket.set(bucket, count);
      visitsByPath.clear();
      for (const [path, count] of fallback.byPath) visitsByPath.set(path, count);
    }
  }

  const sections: SectionBreakdownItem[] = buildSections(
    [...new Set([...pageViewsByPath.keys(), ...visitsByPath.keys()])].map((path) => ({
      path,
      pageViews: pageViewsByPath.get(path) ?? 0,
      visits: visitsByPath.get(path) ?? 0,
    }))
  );

  const days: TrafficDay[] = [...loadsByBucket.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucket, pageLoads]) => ({
      date: bucket,
      pageLoads,
      visits: visitsByBucket.get(bucket) ?? 0,
    }));

  if (days.length === 0 && host !== TRACKED_HOST) {
    return fetchFromCloudflare(window, TRACKED_HOST, range);
  }

  const previousTotals = await fetchPreviousTrafficTotals(range, window, host, apiToken, accountId);

  return {
    configured: true,
    range,
    days,
    sections,
    bucket: window.bucket,
    previousTotals,
    trackedHost: host,
    cache: { hit: false, fetchedAt: new Date().toISOString() },
  };
}

export const getAdminTraffic = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; force?: unknown; host?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    if (d.from !== undefined && typeof d.from !== "string") throw new Error("Invalid start date");
    if (d.to !== undefined && typeof d.to !== "string") throw new Error("Invalid end date");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return {
      range,
      window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined),
      force: d.force === true,
      host: typeof d.host === "string" ? d.host : undefined,
    };
  })
  .handler(async ({ data }): Promise<AdminTrafficResult> => {
    await requirePasscode();
    const range = data.window.cacheKey;
    const host = resolveTrackedHost(data.host);

    if (data.force) {
      try {
        await deleteCache(range);
      } catch (error) {
        console.error("[admin] cache delete failed:", error);
      }
    }

    if (!data.force) {
      try {
        const cached = await readCache(range);
        if (
          cached &&
          (cached.payload.trackedHost === host || cached.payload.trackedHost === TRACKED_HOST) &&
          Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS
        ) {
          return {
            configured: true,
            range: cached.payload.range ?? data.range,
            days: cached.payload.days,
            sections: cached.payload.sections,
            bucket: cached.payload.bucket,
            previousTotals: cached.payload.previousTotals ?? null,
            trackedHost: cached.payload.trackedHost,
            cache: { hit: true, fetchedAt: cached.fetchedAt.toISOString() },
          };
        }
      } catch (error) {
        console.error("[admin] cache read failed, fetching live:", error);
      }
    }

    const result = await fetchFromCloudflare(data.window, host, data.range);

    if (result.configured) {
      try {
        await writeCache(range, {
          range: data.range,
          days: result.days,
          sections: result.sections,
          bucket: result.bucket,
          previousTotals: result.previousTotals ?? null,
          trackedHost: result.trackedHost,
        });
      } catch (error) {
        console.error("[admin] cache write failed:", error);
      }
    }

    return result;
  });

export type RumBreakdownItem = { label: string; visits: number };

export type AdminRumResult =
  | {
      configured: true;
      totalVisits: number;
      topPaths: RumBreakdownItem[];
      topCountries: RumBreakdownItem[];
      topDeviceTypes: RumBreakdownItem[];
      topBrowsers: RumBreakdownItem[];
      topReferrers: RumBreakdownItem[];
      trackedHost: string;
      cache: { hit: boolean; fetchedAt: string };
    }
  | { configured: false; reason: string };

const RUM_QUERY = `
  query GetRumData($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        total: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until }
        ) {
          count
          sum { visits }
        }
        topPaths: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: requestPath }
        }
        topCountries: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: countryName }
        }
        topDeviceTypes: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: deviceType }
        }
        topBrowsers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: userAgentBrowser }
        }
        topReferrers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { bot: 0, requestHost: $host, datetime_geq: $since, datetime_lt: $until },
          orderBy: [sum_visits_DESC]
        ) {
          sum { visits }
          dimensions { metric: refererHost }
        }
      }
    }
  }
`;

type RumGroup = { sum: { visits: number }; dimensions: { metric: string } };

type RumGraphQLResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        total?: Array<{ count?: number; sum?: { visits: number } }>;
        topPaths?: RumGroup[];
        topCountries?: RumGroup[];
        topDeviceTypes?: RumGroup[];
        topBrowsers?: RumGroup[];
        topReferrers?: RumGroup[];
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

const RUM_VISIT_FALLBACK_QUERY = `
  query GetRumVisitFallback($accountTag: String!, $host: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        total: rumPageloadEventsAdaptiveGroups(
          limit: 1,
          filter: { ${VISIT_FILTER} }
        ) {
          count
        }
        topPaths: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: requestPath }
        }
        topCountries: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: countryName }
        }
        topDeviceTypes: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: deviceType }
        }
        topBrowsers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: userAgentBrowser }
        }
        topReferrers: rumPageloadEventsAdaptiveGroups(
          limit: 10,
          filter: { ${VISIT_FILTER} },
          orderBy: [count_DESC]
        ) {
          count
          dimensions { metric: refererHost }
        }
      }
    }
  }
`;

type RumVisitFallbackGroup = { count: number; dimensions: { metric: string } };

type RumVisitFallbackResponse = {
  data?: {
    viewer?: {
      accounts?: Array<{
        total?: Array<{ count: number }>;
        topPaths?: RumVisitFallbackGroup[];
        topCountries?: RumVisitFallbackGroup[];
        topDeviceTypes?: RumVisitFallbackGroup[];
        topBrowsers?: RumVisitFallbackGroup[];
        topReferrers?: RumVisitFallbackGroup[];
      }>;
    };
  };
  errors?: Array<{ message: string }>;
};

async function fetchRumVisitFallback(
  host: string,
  apiToken: string,
  accountId: string,
  windows: RumWindow[]
): Promise<{
  totalVisits: number;
  topPaths: Map<string, number>;
  topCountries: Map<string, number>;
  topDeviceTypes: Map<string, number>;
  topBrowsers: Map<string, number>;
  topReferrers: Map<string, number>;
} | null> {
  const result = {
    totalVisits: 0,
    topPaths: new Map<string, number>(),
    topCountries: new Map<string, number>(),
    topDeviceTypes: new Map<string, number>(),
    topBrowsers: new Map<string, number>(),
    topReferrers: new Map<string, number>(),
  };

  const merge = (target: Map<string, number>, rows?: RumVisitFallbackGroup[]) => {
    for (const row of rows ?? []) {
      const label = row.dimensions.metric;
      target.set(label, (target.get(label) ?? 0) + row.count);
    }
  };

  for (const window of windows) {
    try {
      const response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: RUM_VISIT_FALLBACK_QUERY,
          variables: {
            accountTag: accountId,
            host,
            since: window.since.toISOString(),
            until: window.until.toISOString(),
          },
        }),
      });

      const parsed = await readGraphqlResponse<RumVisitFallbackResponse>(response);
      if (!parsed.ok || parsed.json.errors?.length) return null;

      const account = parsed.json.data?.viewer?.accounts?.[0];
      if (!account) return null;

      result.totalVisits += account.total?.[0]?.count ?? 0;
      merge(result.topPaths, account.topPaths);
      merge(result.topCountries, account.topCountries);
      merge(result.topDeviceTypes, account.topDeviceTypes);
      merge(result.topBrowsers, account.topBrowsers);
      merge(result.topReferrers, account.topReferrers);
    } catch {
      return null;
    }
  }

  return result;
}

type CachedRumPayload = Omit<Extract<AdminRumResult, { configured: true }>, "cache" | "configured">;

async function readRumCache(range: string): Promise<{ payload: CachedRumPayload; fetchedAt: Date } | null> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return null;
  const row = await db
    .prepare(`SELECT payload, fetched_at FROM cloudflare_rum_cache WHERE range = ? LIMIT 1`)
    .bind(range)
    .first<{ payload: string | CachedRumPayload | null; fetched_at: string }>();
  const payload = parseJsonColumn<CachedRumPayload>(row?.payload);
  if (!row || !payload) return null;
  return { payload, fetchedAt: new Date(row.fetched_at) };
}

async function writeRumCache(range: string, payload: CachedRumPayload): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(
      `INSERT INTO cloudflare_rum_cache (range, payload, fetched_at)
       VALUES (?, ?, ?)
       ON CONFLICT (range) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`
    )
    .bind(range, JSON.stringify(payload), nowIso())
    .run();
}

async function deleteRumCache(range: string): Promise<void> {
  const db = getDb();
  if (!db || !isValidCacheRange(range)) return;
  await db
    .prepare(`DELETE FROM cloudflare_rum_cache WHERE range = ?`)
    .bind(range)
    .run();
}

function mergeBreakdown(target: Map<string, number>, groups: RumGroup[] | undefined): void {
  for (const group of groups ?? []) {
    const label = group.dimensions.metric || "(unknown)";
    target.set(label, (target.get(label) ?? 0) + group.sum.visits);
  }
}

function sortedBreakdown(merged: Map<string, number>): RumBreakdownItem[] {
  return [...merged.entries()]
    .map(([label, visits]) => ({ label, visits }))
    .filter((item) => item.visits > 0)
    .sort((a, b) => b.visits - a.visits);
}

async function fetchRumFromCloudflare(window: AnalyticsWindow, host: string): Promise<AdminRumResult> {
  let config: Awaited<ReturnType<typeof getCloudflareIntegrationConfig>>;
  try {
    config = await getCloudflareIntegrationConfig();
  } catch (error) {
    return {
      configured: false,
      reason: `Could not read the cloudflare_integration row from Neon: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!config) {
    return {
      configured: false,
      reason:
        "Web Analytics (RUM) isn't configured yet. Seed the cloudflare_integration row (Cloudflare account ID + a RUM API token with Account → Analytics → Read scope) in Neon.",
    };
  }
  const { accountId, rumApiToken: apiToken } = config;
  const windows = chunkWindows(window.since.getTime(), window.until.getTime());

  let totalVisits = 0;
  let totalLoads = 0;
  const breakdowns = {
    topPaths: new Map<string, number>(),
    topCountries: new Map<string, number>(),
    topDeviceTypes: new Map<string, number>(),
    topBrowsers: new Map<string, number>(),
    topReferrers: new Map<string, number>(),
  };

  for (const slice of windows) {
    let response: Response;
    try {
      response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: RUM_QUERY,
          variables: {
            accountTag: accountId,
            host,
            since: slice.since.toISOString(),
            until: slice.until.toISOString(),
          },
        }),
      });
    } catch (error) {
      return {
        configured: false,
        reason: `Could not reach Cloudflare's API: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const parsed = await readGraphqlResponse<RumGraphQLResponse>(response);
    if (!parsed.ok) return { configured: false, reason: parsed.reason };
    const json = parsed.json;

    if (json.errors?.length) {
      return { configured: false, reason: json.errors[0]?.message ?? "Cloudflare API returned an error." };
    }

    const account = json.data?.viewer?.accounts?.[0];
    if (!account) {
      return {
        configured: false,
        reason: "Cloudflare API returned no account data — check the account ID and the token's permissions in the cloudflare_integration row.",
      };
    }

    totalLoads += account.total?.[0]?.count ?? 0;
    totalVisits += account.total?.[0]?.sum?.visits ?? 0;
    mergeBreakdown(breakdowns.topPaths, account.topPaths);
    mergeBreakdown(breakdowns.topCountries, account.topCountries);
    mergeBreakdown(breakdowns.topDeviceTypes, account.topDeviceTypes);
    mergeBreakdown(breakdowns.topBrowsers, account.topBrowsers);
    mergeBreakdown(breakdowns.topReferrers, account.topReferrers);
  }

  if (totalVisits === 0 && totalLoads > 0) {
    const fallback = await fetchRumVisitFallback(host, apiToken, accountId, windows);
    if (fallback && fallback.totalVisits > 0) {
      totalVisits = fallback.totalVisits;
      for (const key of Object.keys(breakdowns) as Array<keyof typeof breakdowns>) {
        breakdowns[key].clear();
        for (const [label, visits] of fallback[key]) breakdowns[key].set(label, visits);
      }
    }
  }

  if (totalVisits === 0 && host !== TRACKED_HOST) {
    return fetchRumFromCloudflare(window, TRACKED_HOST);
  }

  return {
    configured: true,
    totalVisits,
    topPaths: sortedBreakdown(breakdowns.topPaths),
    topCountries: sortedBreakdown(breakdowns.topCountries),
    topDeviceTypes: sortedBreakdown(breakdowns.topDeviceTypes),
    topBrowsers: sortedBreakdown(breakdowns.topBrowsers),
    topReferrers: sortedBreakdown(breakdowns.topReferrers),
    trackedHost: host,
    cache: { hit: false, fetchedAt: new Date().toISOString() },
  };
}

export const getAdminRum = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; force?: unknown; host?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    if (d.from !== undefined && typeof d.from !== "string") throw new Error("Invalid start date");
    if (d.to !== undefined && typeof d.to !== "string") throw new Error("Invalid end date");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return {
      window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined),
      force: d.force === true,
      host: typeof d.host === "string" ? d.host : undefined,
    };
  })
  .handler(async ({ data }): Promise<AdminRumResult> => {
    await requirePasscode();
    const range = data.window.cacheKey;
    const host = resolveTrackedHost(data.host);

    if (data.force) {
      try {
        await deleteRumCache(range);
      } catch (error) {
        console.error("[admin] RUM cache delete failed:", error);
      }
    }

    if (!data.force) {
      try {
        const cached = await readRumCache(range);
        if (
          cached &&
          (cached.payload.trackedHost === host || cached.payload.trackedHost === TRACKED_HOST) &&
          Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS
        ) {
          return { configured: true, ...cached.payload, cache: { hit: true, fetchedAt: cached.fetchedAt.toISOString() } };
        }
      } catch (error) {
        console.error("[admin] RUM cache read failed, fetching live:", error);
      }
    }

    const result = await fetchRumFromCloudflare(data.window, host);

    if (result.configured) {
      try {
        const { cache, configured, ...payload } = result;
        void cache;
        void configured;
        await writeRumCache(range, payload);
      } catch (error) {
        console.error("[admin] RUM cache write failed:", error);
      }
    }

    return result;
  });

export type AdminCampaignRow = {
  source: string;
  medium: string | null;
  campaign: string | null;
  sessions: number;
  lastSeenAt: string;
};

export type AdminCampaignResult =
  | {
      configured: true;
      rows: AdminCampaignRow[];
      total: number;
      allTimeTotal: number;
    }
  | { configured: false; reason: string };

export const getAdminCampaignSources = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return { window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined) };
  })
  .handler(async ({ data }): Promise<AdminCampaignResult> => {
    await requirePasscode();
    const db = getDb();
    if (!db) {
      return {
        configured: false,
        reason: "D1 DB binding isn't configured on this deployment, so campaign arrivals can't be read.",
      };
    }

    const { since, until } = data.window;

    try {
      const result = await db
        .prepare(
          `SELECT source, medium, campaign, COUNT(*) AS sessions, MAX(created_at) AS last_seen_at
             FROM campaign_visits
            WHERE created_at >= ? AND created_at < ?
            GROUP BY source, medium, campaign
            ORDER BY sessions DESC, last_seen_at DESC
            LIMIT 50`,
        )
        .bind(since.toISOString(), until.toISOString())
        .all<{
          source: string;
          medium: string | null;
          campaign: string | null;
          sessions: number;
          last_seen_at: string;
        }>();
      let allTimeTotal: number;
      if (campaignAllTimeCache && campaignAllTimeCache.expiresAt > Date.now()) {
        allTimeTotal = campaignAllTimeCache.value;
      } else {
        const allTime = await db
          .prepare(`SELECT COUNT(*) AS all_time FROM campaign_visits`)
          .first<{ all_time?: number }>();
        allTimeTotal = Number(allTime?.all_time) || 0;
        campaignAllTimeCache = { value: allTimeTotal, expiresAt: Date.now() + ADMIN_ATTRIBUTION_COUNT_TTL_MS };
      }

      const mapped: AdminCampaignRow[] = result.results.map((row) => ({
        source: String(row.source),
        medium: row.medium === null || row.medium === undefined ? null : String(row.medium),
        campaign: row.campaign === null || row.campaign === undefined ? null : String(row.campaign),
        sessions: Number(row.sessions) || 0,
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
      }));

      return {
        configured: true,
        rows: mapped,
        total: mapped.reduce((sum, row) => sum + row.sessions, 0),
        allTimeTotal,
      };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not read campaign_visits from D1: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

const ADMIN_ATTRIBUTION_COUNT_TTL_MS = 10 * 60 * 1000;
let campaignAllTimeCache: { value: number; expiresAt: number } | null = null;
let outboundAllTimeCache: { value: number; expiresAt: number } | null = null;

export type AdminOutboundRow = {
  entry: string;
  board: string | null;
  classSlug: string | null;
  subject: string | null;
  clicks: number;
  lastSeenAt: string;
};

export type AdminOutboundResult =
  | {
      configured: true;
      rows: AdminOutboundRow[];
      total: number;
      allTimeTotal: number;
    }
  | { configured: false; reason: string };

export const getAdminDoxxmarksExits = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { range?: unknown; from?: unknown; to?: unknown };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) throw new Error("Invalid range");
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    return { window: resolveAnalyticsWindow(range, d.from as string | undefined, d.to as string | undefined) };
  })
  .handler(async ({ data }): Promise<AdminOutboundResult> => {
    await requirePasscode();
    const db = getDb();
    if (!db) {
      return {
        configured: false,
        reason: "D1 DB binding isn't configured on this deployment, so Doxxmarks exits can't be read.",
      };
    }

    const { since, until } = data.window;

    try {
      const result = await db
        .prepare(
          `SELECT entry, board, class_slug, subject, COUNT(*) AS clicks, MAX(created_at) AS last_seen_at
             FROM outbound_clicks
            WHERE destination = 'doxxmarks' AND created_at >= ? AND created_at < ?
            GROUP BY entry, board, class_slug, subject
            ORDER BY clicks DESC, last_seen_at DESC`,
        )
        .bind(since.toISOString(), until.toISOString())
        .all<{
          entry: string;
          board: string | null;
          class_slug: string | null;
          subject: string | null;
          clicks: number;
          last_seen_at: string;
        }>();

      let allTimeTotal: number;
      if (outboundAllTimeCache && outboundAllTimeCache.expiresAt > Date.now()) {
        allTimeTotal = outboundAllTimeCache.value;
      } else {
        const totals = await db
          .prepare(`SELECT COUNT(*) AS all_time FROM outbound_clicks WHERE destination = 'doxxmarks'`)
          .first<{ all_time?: number }>();
        allTimeTotal = Number(totals?.all_time) || 0;
        outboundAllTimeCache = { value: allTimeTotal, expiresAt: Date.now() + ADMIN_ATTRIBUTION_COUNT_TTL_MS };
      }

      const mapped: AdminOutboundRow[] = result.results.map((row) => ({
        entry: row.entry,
        board: row.board,
        classSlug: row.class_slug,
        subject: row.subject,
        clicks: Number(row.clicks) || 0,
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
      }));

      return {
        configured: true,
        rows: mapped,
        total: mapped.reduce((sum, row) => sum + row.clicks, 0),
        allTimeTotal,
      };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not read outbound_clicks from D1: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

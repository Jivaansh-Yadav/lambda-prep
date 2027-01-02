import { createServerFn } from '@tanstack/react-start';
import { getDb, todayIST } from './db';
import { requirePasscode } from './admin-server';
import { computeQuotaPct, computeUtcResetInfo } from './d1-usage-categories';
import {
  CF_FUNCTIONS_FREE_DAILY_LIMIT,
  aggregateFunctionWorkerGroups,
  computeFunctionErrorPct,
  type FunctionEndpointStatsRow,
  type FunctionScriptBreakdownRow,
  type RawFunctionWorkerGroup,
} from './function-status-categories';
import { getTrackedFunctionCounters } from './function-invocation-tracker';

// ---------------------------------------------------------------------
// Cloudflare GraphQL + Worker Invocation Status Reader (passcode-gated)
//
// ZERO extra D1 writes: responses are cached strictly in Worker memory
// for 15 minutes. Queries Cloudflare GraphQL for daily Workers / Pages
// Functions totals & per-script CPU/error metrics, paired with live
// per-endpoint invocation breakdown from this Worker isolate.
// ---------------------------------------------------------------------

const CLOUDFLARE_GRAPHQL_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const FUNCTIONS_USAGE_CACHE_TTL_MS = 15 * 60 * 1000;

export interface AdminFunctionsUsageResult {
  configured: boolean;
  source: 'cloudflare_graphql' | 'worker_fallback';
  todayUtcDay: string;
  resetAtIso: string;
  resetCountdownLabel: string;
  totalRequests: number;
  dailyLimit: number;
  quotaPct: number;
  totalErrors: number;
  errorRatePct: number;
  graphqlConfigured: boolean;
  graphqlNote: string | null;
  trackedStartedAtIso: string;
  endpoints: FunctionEndpointStatsRow[];
  scripts: FunctionScriptBreakdownRow[];
  d1ActivityFloor: {
    viewsToday: number;
    searchesToday: number;
    flickyPromptsToday: number;
  };
  fetchedAtIso: string;
  cached: boolean;
}

type CacheEntry = {
  expiresAt: number;
  data: AdminFunctionsUsageResult;
};

let memoryCache: CacheEntry | null = null;

const FUNCTIONS_GRAPHQL_QUERY = `
  query GetFunctionsUsage($accountTag: String!, $start: Time!, $end: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        workers: workersInvocationsAdaptive(
          limit: 100
          filter: { datetime_geq: $start, datetime_leq: $end }
          orderBy: [sum_requests_DESC]
        ) {
          dimensions {
            scriptName
            status
          }
          sum {
            requests
            errors
            subrequests
          }
          quantiles {
            cpuTimeP50
            cpuTimeP99
          }
        }
        pages: pagesFunctionsInvocationsAdaptiveGroups(
          limit: 100
          filter: { datetime_geq: $start, datetime_leq: $end }
          orderBy: [sum_requests_DESC]
        ) {
          dimensions {
            scriptName
            status
          }
          sum {
            requests
          }
        }
      }
    }
  }
`;

async function readCloudflareCredentials(): Promise<{ accountId: string; apiToken: string } | null> {
  const envAccountId = typeof process !== 'undefined' ? process.env['CF_ACCOUNT_ID']?.trim() : '';
  const envToken = typeof process !== 'undefined' ? process.env['CF_D1_ANALYTICS_TOKEN']?.trim() : '';

  const db = getDb();
  let rowAccountId = '';
  let rowToken = '';
  if (db) {
    try {
      const row = await db
        .prepare(`SELECT account_id, rum_api_token FROM cloudflare_integration WHERE id = 1 LIMIT 1`)
        .first<{ account_id?: string; rum_api_token?: string }>();
      rowAccountId = row?.account_id?.trim() ?? '';
      rowToken = row?.rum_api_token?.trim() ?? '';
    } catch {
      // Ignore if table not seeded yet.
    }
  }

  const accountId = rowAccountId || envAccountId;
  const apiToken = rowToken || envToken;
  if (!accountId || !apiToken) return null;
  return { accountId, apiToken };
}

async function readD1ActivityFloor(): Promise<{
  viewsToday: number;
  searchesToday: number;
  flickyPromptsToday: number;
}> {
  const db = getDb();
  if (!db) {
    return { viewsToday: 0, searchesToday: 0, flickyPromptsToday: 0 };
  }
  const day = todayIST();
  try {
    const [viewsRow, searchRow, flickyRow] = await Promise.all([
      db
        .prepare(`SELECT COALESCE(SUM(view_count), 0) AS cnt FROM resource_daily_views WHERE day = ?`)
        .bind(day)
        .first<{ cnt?: number }>(),
      db
        .prepare(`SELECT COALESCE(SUM(count), 0) AS cnt FROM search_daily_terms WHERE day = ?`)
        .bind(day)
        .first<{ cnt?: number }>(),
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM flicky_student_prompts WHERE day = ?`)
        .bind(day)
        .first<{ cnt?: number }>(),
    ]);
    return {
      viewsToday: Math.max(0, Number(viewsRow?.cnt ?? 0)),
      searchesToday: Math.max(0, Number(searchRow?.cnt ?? 0)),
      flickyPromptsToday: Math.max(0, Number(flickyRow?.cnt ?? 0)),
    };
  } catch {
    return { viewsToday: 0, searchesToday: 0, flickyPromptsToday: 0 };
  }
}

export const getAdminFunctionsUsage = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = data as { forceRefresh?: unknown } | undefined;
    return { forceRefresh: Boolean(d?.forceRefresh) };
  })
  .handler(async ({ data }): Promise<AdminFunctionsUsageResult> => {
    await requirePasscode();

    const reset = computeUtcResetInfo();
    const tracked = getTrackedFunctionCounters();
    const workerTotal = tracked.counters.reduce((s, r) => s + r.invocations, 0);
    const workerErrors = tracked.counters.reduce(
      (s, r) => s + r.error4xxCount + r.error5xxCount,
      0,
    );

    if (
      !data.forceRefresh &&
      memoryCache &&
      Date.now() < memoryCache.expiresAt &&
      memoryCache.data.todayUtcDay === reset.todayUtcDay
    ) {
      return {
        ...memoryCache.data,
        resetCountdownLabel: reset.countdownLabel,
        endpoints: tracked.counters,
        trackedStartedAtIso: tracked.startedAtIso,
        cached: true,
      };
    }

    const [creds, d1ActivityFloor] = await Promise.all([
      readCloudflareCredentials(),
      readD1ActivityFloor(),
    ]);

    if (!creds) {
      const payload: AdminFunctionsUsageResult = {
        configured: true,
        source: 'worker_fallback',
        todayUtcDay: reset.todayUtcDay,
        resetAtIso: reset.resetAtIso,
        resetCountdownLabel: reset.countdownLabel,
        totalRequests: workerTotal,
        dailyLimit: CF_FUNCTIONS_FREE_DAILY_LIMIT,
        quotaPct: computeQuotaPct(workerTotal, CF_FUNCTIONS_FREE_DAILY_LIMIT),
        totalErrors: workerErrors,
        errorRatePct: computeFunctionErrorPct(workerTotal, workerErrors),
        graphqlConfigured: false,
        graphqlNote:
          'Cloudflare credentials missing — showing live Worker isolate endpoint counters only.',
        trackedStartedAtIso: tracked.startedAtIso,
        endpoints: tracked.counters,
        scripts: [],
        d1ActivityFloor,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
      };
      memoryCache = { expiresAt: Date.now() + FUNCTIONS_USAGE_CACHE_TTL_MS, data: payload };
      return payload;
    }

    const startIso = `${reset.todayUtcDay}T00:00:00Z`;
    const endIso = new Date().toISOString();

    let graphqlRequests = 0;
    let graphqlErrors = 0;
    let graphqlOk = false;
    let graphqlNote: string | null = null;
    const rawGroups: RawFunctionWorkerGroup[] = [];

    try {
      const response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creds.apiToken}`,
        },
        body: JSON.stringify({
          query: FUNCTIONS_GRAPHQL_QUERY,
          variables: {
            accountTag: creds.accountId,
            start: startIso,
            end: endIso,
          },
        }),
      });

      if (!response.ok) {
        graphqlNote =
          response.status === 401 || response.status === 403
            ? 'Cloudflare token missing Account → Analytics → Read permission for Workers/Functions GraphQL.'
            : `Cloudflare GraphQL returned HTTP ${response.status}; showing Worker endpoint counters.`;
      } else {
        const json = (await response.json()) as {
          errors?: Array<{ message?: string }>;
          data?: {
            viewer?: {
              accounts?: Array<{
                workers?: Array<{
                  dimensions?: { scriptName?: string; status?: string };
                  sum?: { requests?: number; errors?: number; subrequests?: number };
                  quantiles?: { cpuTimeP50?: number; cpuTimeP99?: number };
                }>;
                pages?: Array<{
                  dimensions?: { scriptName?: string; status?: string };
                  sum?: { requests?: number };
                }>;
              }>;
            };
          };
        };

        if (json.errors && json.errors.length > 0) {
          graphqlNote = `GraphQL note: ${json.errors[0]?.message ?? 'Partial query error'}.`;
        }

        const acc = json.data?.viewer?.accounts?.[0];
        if (acc) {
          if (Array.isArray(acc.workers)) {
            graphqlOk = true;
            for (const item of acc.workers) {
              const reqs = Math.max(0, Number(item.sum?.requests ?? 0));
              const errs = Math.max(0, Number(item.sum?.errors ?? 0));
              graphqlRequests += reqs;
              graphqlErrors += errs;
              rawGroups.push({
                scriptName: item.dimensions?.scriptName?.trim() || 'lambda-prep-worker',
                status: item.dimensions?.status?.trim() || 'success',
                requests: reqs,
                errors: errs,
                subrequests: Math.max(0, Number(item.sum?.subrequests ?? 0)),
                cpuTimeUsP50: Math.max(0, Number(item.quantiles?.cpuTimeP50 ?? 0)),
                cpuTimeUsP99: Math.max(0, Number(item.quantiles?.cpuTimeP99 ?? 0)),
              });
            }
          }
          if (Array.isArray(acc.pages)) {
            graphqlOk = true;
            for (const item of acc.pages) {
              const reqs = Math.max(0, Number(item.sum?.requests ?? 0));
              const status = item.dimensions?.status?.trim() || 'success';
              const isErr = /^4\d\d$|^5\d\d$|error|exceeded|limit|1027/i.test(status);
              const errs = isErr ? reqs : 0;
              graphqlRequests += reqs;
              graphqlErrors += errs;
              rawGroups.push({
                scriptName: item.dimensions?.scriptName?.trim() || 'lambda-prep-pages',
                status,
                requests: reqs,
                errors: errs,
                subrequests: 0,
                cpuTimeUsP50: 0,
                cpuTimeUsP99: 0,
              });
            }
          }
        }
      }
    } catch (error) {
      graphqlNote = `Cloudflare GraphQL unreachable (${error instanceof Error ? error.message : String(error)}); showing Worker counters.`;
    }

    const scripts = aggregateFunctionWorkerGroups(rawGroups);
    const effectiveTotal = graphqlOk && graphqlRequests > 0 ? graphqlRequests : workerTotal;
    const effectiveErrors = graphqlOk && graphqlRequests > 0 ? graphqlErrors : workerErrors;

    const payload: AdminFunctionsUsageResult = {
      configured: true,
      source: graphqlOk ? 'cloudflare_graphql' : 'worker_fallback',
      todayUtcDay: reset.todayUtcDay,
      resetAtIso: reset.resetAtIso,
      resetCountdownLabel: reset.countdownLabel,
      totalRequests: effectiveTotal,
      dailyLimit: CF_FUNCTIONS_FREE_DAILY_LIMIT,
      quotaPct: computeQuotaPct(effectiveTotal, CF_FUNCTIONS_FREE_DAILY_LIMIT),
      totalErrors: effectiveErrors,
      errorRatePct: computeFunctionErrorPct(effectiveTotal, effectiveErrors),
      graphqlConfigured: graphqlOk,
      graphqlNote,
      trackedStartedAtIso: tracked.startedAtIso,
      endpoints: tracked.counters,
      scripts,
      d1ActivityFloor,
      fetchedAtIso: new Date().toISOString(),
      cached: false,
    };

    memoryCache = { expiresAt: Date.now() + FUNCTIONS_USAGE_CACHE_TTL_MS, data: payload };
    return payload;
  });

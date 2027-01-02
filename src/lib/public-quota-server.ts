import { getDb } from './db';
import { computeUtcResetInfo } from './d1-usage-categories';
import { computeFunctionErrorPct } from './function-status-categories';
import { getTrackedFunctionCounters } from './function-invocation-tracker';
import { buildPublicQuotaStatusSnapshot, type PublicQuotaStatus } from './quota-status';

// ---------------------------------------------------------------------
// Public, sanitized Cloudflare GraphQL quota summary endpoint:
//   GET /api/quota-status
//
// ZERO extra D1 writes and strict 15-minute Worker memory caching so
// opening the site never exhausts D1 or Cloudflare GraphQL quotas.
// Never exposes credentials, tokens, or admin SQL breakdowns.
// ---------------------------------------------------------------------

const CLOUDFLARE_GRAPHQL_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const PUBLIC_QUOTA_CACHE_TTL_MS = 15 * 60 * 1000;

type PublicCacheEntry = {
  expiresAt: number;
  data: PublicQuotaStatus;
};

let memoryCache: PublicCacheEntry | null = null;

const PUBLIC_QUOTA_QUERY = `
  query GetPublicDailyQuota($accountTag: String!, $today: Date!, $start: Time!, $end: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        d1: d1AnalyticsAdaptiveGroups(
          limit: 50
          filter: { date_geq: $today, date_leq: $today }
        ) {
          sum {
            rowsRead
            rowsWritten
          }
        }
        workers: workersInvocationsAdaptive(
          limit: 50
          filter: { datetime_geq: $start, datetime_leq: $end }
        ) {
          sum {
            requests
            errors
          }
        }
      }
    }
  }
`;

const PUBLIC_PAGES_FUNCTIONS_QUERY = `
  query GetPublicPagesQuota($accountTag: String!, $start: Time!, $end: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        pages: pagesFunctionsInvocationsAdaptiveGroups(
          limit: 50
          filter: { datetime_geq: $start, datetime_leq: $end }
        ) {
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
      // Non-fatal in unseeded local environments.
    }
  }

  const accountId = rowAccountId || envAccountId;
  const apiToken = rowToken || envToken;
  if (!accountId || !apiToken) return null;
  return { accountId, apiToken };
}

let inFlightQuotaPromise: Promise<PublicQuotaStatus> | null = null;

export async function getPublicQuotaSummary(): Promise<PublicQuotaStatus> {
  const reset = computeUtcResetInfo();
  if (
    memoryCache &&
    Date.now() < memoryCache.expiresAt &&
    memoryCache.data.todayUtcDay === reset.todayUtcDay
  ) {
    return {
      ...memoryCache.data,
      resetCountdownLabel: reset.countdownLabel,
    };
  }

  if (inFlightQuotaPromise) {
    return inFlightQuotaPromise;
  }

  inFlightQuotaPromise = (async () => {
    try {
      const tracked = getTrackedFunctionCounters();
      const workerLocalRequests = tracked.counters.reduce((s, r) => s + r.invocations, 0);
      const workerLocalErrors = tracked.counters.reduce(
        (s, r) => s + r.error4xxCount + r.error5xxCount,
        0,
      );

      const creds = await readCloudflareCredentials();
      if (!creds) {
        const fallback = buildPublicQuotaStatusSnapshot({
          todayUtcDay: reset.todayUtcDay,
          resetAtIso: reset.resetAtIso,
          resetCountdownLabel: reset.countdownLabel,
          source: 'worker_fallback',
          d1Configured: false,
          d1RowsWritten: 0,
          d1RowsRead: 0,
          serverConfigured: workerLocalRequests > 0,
          serverRequests: workerLocalRequests,
          serverErrorPct: computeFunctionErrorPct(workerLocalRequests, workerLocalErrors),
        });
        memoryCache = { expiresAt: Date.now() + PUBLIC_QUOTA_CACHE_TTL_MS, data: fallback };
        return fallback;
      }

      const startIso = `${reset.todayUtcDay}T00:00:00Z`;
      const endIso = new Date().toISOString();

      let d1RowsRead = 0;
      let d1RowsWritten = 0;
      let d1Ok = false;
      let serverRequests = 0;
      let serverErrors = 0;
      let serverOk = false;

      try {
        const [mainRes, pagesRes] = await Promise.all([
          fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${creds.apiToken}`,
            },
            body: JSON.stringify({
              query: PUBLIC_QUOTA_QUERY,
              variables: {
                accountTag: creds.accountId,
                today: reset.todayUtcDay,
                start: startIso,
                end: endIso,
              },
            }),
          }),
          fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${creds.apiToken}`,
            },
            body: JSON.stringify({
              query: PUBLIC_PAGES_FUNCTIONS_QUERY,
              variables: {
                accountTag: creds.accountId,
                start: startIso,
                end: endIso,
              },
            }),
          }).catch(() => null),
        ]);

        if (mainRes.ok) {
          const json = (await mainRes.json()) as {
            errors?: Array<{ message?: string }>;
            data?: {
              viewer?: {
                accounts?: Array<{
                  d1?: Array<{ sum?: { rowsRead?: number; rowsWritten?: number } }>;
                  workers?: Array<{ sum?: { requests?: number; errors?: number } }>;
                }>;
              };
            };
          };
          const account = json.data?.viewer?.accounts?.[0];
          if (account && (!json.errors || json.errors.length === 0)) {
            for (const bucket of account.d1 ?? []) {
              d1RowsRead += Math.max(0, Number(bucket.sum?.rowsRead ?? 0));
              d1RowsWritten += Math.max(0, Number(bucket.sum?.rowsWritten ?? 0));
            }
            d1Ok = Array.isArray(account.d1);

            for (const bucket of account.workers ?? []) {
              serverRequests += Math.max(0, Number(bucket.sum?.requests ?? 0));
              serverErrors += Math.max(0, Number(bucket.sum?.errors ?? 0));
            }
            if (Array.isArray(account.workers)) serverOk = true;
          }
        }

        if (pagesRes && pagesRes.ok) {
          const pagesJson = (await pagesRes.json()) as {
            errors?: Array<{ message?: string }>;
            data?: {
              viewer?: {
                accounts?: Array<{
                  pages?: Array<{ sum?: { requests?: number } }>;
                }>;
              };
            };
          };
          const pagesAcc = pagesJson.data?.viewer?.accounts?.[0];
          if (pagesAcc && (!pagesJson.errors || pagesJson.errors.length === 0)) {
            for (const bucket of pagesAcc.pages ?? []) {
              serverRequests += Math.max(0, Number(bucket.sum?.requests ?? 0));
            }
            if (Array.isArray(pagesAcc.pages)) serverOk = true;
          }
        }
      } catch {
        // Non-fatal; return safe fallback below.
      }

      const effectiveServerReq = serverRequests > 0 ? serverRequests : workerLocalRequests;
      const effectiveServerErrPct =
        serverRequests > 0
          ? computeFunctionErrorPct(serverRequests, serverErrors)
          : computeFunctionErrorPct(workerLocalRequests, workerLocalErrors);

      const snapshot = buildPublicQuotaStatusSnapshot({
        todayUtcDay: reset.todayUtcDay,
        resetAtIso: reset.resetAtIso,
        resetCountdownLabel: reset.countdownLabel,
        source: d1Ok || serverOk ? 'cloudflare_graphql' : 'worker_fallback',
        d1Configured: d1Ok,
        d1RowsWritten,
        d1RowsRead,
        serverConfigured: serverOk || workerLocalRequests > 0,
        serverRequests: effectiveServerReq,
        serverErrorPct: effectiveServerErrPct,
      });

      memoryCache = {
        expiresAt: Date.now() + PUBLIC_QUOTA_CACHE_TTL_MS,
        data: snapshot,
      };
      return snapshot;
    } finally {
      inFlightQuotaPromise = null;
    }
  })();

  return inFlightQuotaPromise;
}

export async function handlePublicQuotaStatus(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Allow: 'GET, HEAD',
      },
    });
  }

  const summary = await getPublicQuotaSummary();
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=900, s-maxage=900, stale-while-revalidate=120',
    'X-Content-Type-Options': 'nosniff',
  };

  return new Response(request.method === 'HEAD' ? null : JSON.stringify(summary), {
    status: 200,
    headers,
  });
}

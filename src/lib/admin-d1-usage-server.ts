import { createServerFn } from '@tanstack/react-start';
import { getDb } from './db';
import { requirePasscode } from './admin-server';
import {
  D1_FREE_DAILY_READS_LIMIT,
  D1_FREE_DAILY_WRITES_LIMIT,
  aggregateD1QueriesByCategory,
  computeQuotaPct,
  computeUtcResetInfo,
  type D1CategoryBreakdownRow,
  type RawD1QueryMetric,
} from './d1-usage-categories';

// ---------------------------------------------------------------------
// Cloudflare GraphQL D1 Usage Reader (passcode-gated)
//
// ZERO extra D1 writes: responses are cached strictly in Worker memory
// for 15 minutes (never persisted back into D1 cache tables).
// Uses CF_D1_ANALYTICS_TOKEN env var when provided for least-privilege
// separation, otherwise reuses cloudflare_integration.rum_api_token
// (which uses the same `Account -> Analytics -> Read` scope).
// ---------------------------------------------------------------------

const CLOUDFLARE_GRAPHQL_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const D1_USAGE_CACHE_TTL_MS = 15 * 60 * 1000;

export type AdminD1UsageResult =
  | {
      configured: true;
      source: 'cloudflare_graphql';
      todayUtcDay: string;
      resetAtIso: string;
      resetCountdownLabel: string;
      rowsWritten: number;
      rowsRead: number;
      writesLimit: number;
      readsLimit: number;
      writesPct: number;
      readsPct: number;
      categories: D1CategoryBreakdownRow[];
      fetchedAtIso: string;
      cached: boolean;
    }
  | {
      configured: false;
      todayUtcDay: string;
      resetAtIso: string;
      resetCountdownLabel: string;
      writesLimit: number;
      readsLimit: number;
      reason: string;
      needsPermission?: boolean;
    };

type CacheEntry = {
  expiresAt: number;
  data: Extract<AdminD1UsageResult, { configured: true }>;
};

let memoryCache: CacheEntry | null = null;

const D1_USAGE_QUERY = `
  query GetD1Usage($accountTag: String!, $today: Date!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        totals: d1AnalyticsAdaptiveGroups(
          limit: 50
          filter: { date_geq: $today, date_leq: $today }
        ) {
          sum {
            rowsRead
            rowsWritten
          }
        }
        queries: d1QueriesAdaptiveGroups(
          limit: 120
          filter: { date_geq: $today, date_leq: $today }
          orderBy: [sum_rowsWritten_DESC]
        ) {
          count
          dimensions {
            query
          }
          sum {
            rowsRead
            rowsWritten
          }
        }
      }
    }
  }
`;

async function readCloudflareD1Credentials(): Promise<{ accountId: string; apiToken: string } | null> {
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
      // Ignore if table is not seeded yet.
    }
  }

  const accountId = rowAccountId || envAccountId;
  const apiToken = rowToken || envToken;
  if (!accountId || !apiToken) return null;
  return { accountId, apiToken };
}

export const getAdminD1Usage = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = data as { forceRefresh?: unknown } | undefined;
    return { forceRefresh: Boolean(d?.forceRefresh) };
  })
  .handler(async ({ data }): Promise<AdminD1UsageResult> => {
    await requirePasscode();

    const reset = computeUtcResetInfo();
    if (!data.forceRefresh && memoryCache && Date.now() < memoryCache.expiresAt && memoryCache.data.todayUtcDay === reset.todayUtcDay) {
      return { ...memoryCache.data, resetCountdownLabel: reset.countdownLabel, cached: true };
    }

    const creds = await readCloudflareD1Credentials();
    if (!creds) {
      return {
        configured: false,
        todayUtcDay: reset.todayUtcDay,
        resetAtIso: reset.resetAtIso,
        resetCountdownLabel: reset.countdownLabel,
        writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
        readsLimit: D1_FREE_DAILY_READS_LIMIT,
        reason:
          'Cloudflare credentials missing. Add account_id and rum_api_token in cloudflare_integration (or set CF_D1_ANALYTICS_TOKEN with Account → Analytics → Read).',
      };
    }

    try {
      const response = await fetch(CLOUDFLARE_GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creds.apiToken}`,
        },
        body: JSON.stringify({
          query: D1_USAGE_QUERY,
          variables: {
            accountTag: creds.accountId,
            today: reset.todayUtcDay,
          },
        }),
      });

      if (!response.ok) {
        const permHint = response.status === 401 || response.status === 403;
        return {
          configured: false,
          todayUtcDay: reset.todayUtcDay,
          resetAtIso: reset.resetAtIso,
          resetCountdownLabel: reset.countdownLabel,
          writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
          readsLimit: D1_FREE_DAILY_READS_LIMIT,
          needsPermission: permHint,
          reason: permHint
            ? 'Cloudflare token rejected for D1 GraphQL analytics. Edit token permissions to add Account → Analytics → Read (or set CF_D1_ANALYTICS_TOKEN).'
            : `Cloudflare GraphQL returned HTTP ${response.status}.`,
        };
      }

      const json = (await response.json()) as {
        errors?: Array<{ message?: string }>;
        data?: {
          viewer?: {
            accounts?: Array<{
              totals?: Array<{ sum?: { rowsRead?: number; rowsWritten?: number } }>;
              queries?: Array<{
                count?: number;
                dimensions?: { query?: string };
                sum?: { rowsRead?: number; rowsWritten?: number };
              }>;
            }>;
          };
        };
      };

      if (json.errors && json.errors.length > 0) {
        const msg = json.errors[0]?.message ?? 'GraphQL query error';
        const needsPermission = /auth|permission|forbidden|not authorized|d1/i.test(msg);
        return {
          configured: false,
          todayUtcDay: reset.todayUtcDay,
          resetAtIso: reset.resetAtIso,
          resetCountdownLabel: reset.countdownLabel,
          writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
          readsLimit: D1_FREE_DAILY_READS_LIMIT,
          needsPermission,
          reason: needsPermission
            ? `D1 GraphQL blocked (${msg}). Add Account → Analytics → Read to your Cloudflare token.`
            : `Cloudflare D1 GraphQL error: ${msg}`,
        };
      }

      const account = json.data?.viewer?.accounts?.[0];
      if (!account) {
        return {
          configured: false,
          todayUtcDay: reset.todayUtcDay,
          resetAtIso: reset.resetAtIso,
          resetCountdownLabel: reset.countdownLabel,
          writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
          readsLimit: D1_FREE_DAILY_READS_LIMIT,
          reason: 'No D1 analytics returned for this Cloudflare account ID.',
        };
      }

      let rowsRead = 0;
      let rowsWritten = 0;
      for (const bucket of account.totals ?? []) {
        rowsRead += Math.max(0, Number(bucket.sum?.rowsRead ?? 0));
        rowsWritten += Math.max(0, Number(bucket.sum?.rowsWritten ?? 0));
      }

      const rawQueries: RawD1QueryMetric[] = (account.queries ?? []).map((q) => ({
        query: String(q.dimensions?.query ?? ''),
        count: Math.max(0, Number(q.count ?? 0)),
        rowsRead: Math.max(0, Number(q.sum?.rowsRead ?? 0)),
        rowsWritten: Math.max(0, Number(q.sum?.rowsWritten ?? 0)),
      }));

      const categories = aggregateD1QueriesByCategory(rawQueries);

      // Fallback sums when totals dataset lags slightly behind queries dataset.
      if (rowsRead === 0 && rawQueries.length > 0) {
        rowsRead = rawQueries.reduce((sum, q) => sum + q.rowsRead, 0);
      }
      if (rowsWritten === 0 && rawQueries.length > 0) {
        rowsWritten = rawQueries.reduce((sum, q) => sum + q.rowsWritten, 0);
      }

      const payload: Extract<AdminD1UsageResult, { configured: true }> = {
        configured: true,
        source: 'cloudflare_graphql',
        todayUtcDay: reset.todayUtcDay,
        resetAtIso: reset.resetAtIso,
        resetCountdownLabel: reset.countdownLabel,
        rowsWritten,
        rowsRead,
        writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
        readsLimit: D1_FREE_DAILY_READS_LIMIT,
        writesPct: computeQuotaPct(rowsWritten, D1_FREE_DAILY_WRITES_LIMIT),
        readsPct: computeQuotaPct(rowsRead, D1_FREE_DAILY_READS_LIMIT),
        categories,
        fetchedAtIso: new Date().toISOString(),
        cached: false,
      };

      memoryCache = {
        expiresAt: Date.now() + D1_USAGE_CACHE_TTL_MS,
        data: payload,
      };

      return payload;
    } catch (error) {
      return {
        configured: false,
        todayUtcDay: reset.todayUtcDay,
        resetAtIso: reset.resetAtIso,
        resetCountdownLabel: reset.countdownLabel,
        writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
        readsLimit: D1_FREE_DAILY_READS_LIMIT,
        reason: `Could not reach Cloudflare GraphQL: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

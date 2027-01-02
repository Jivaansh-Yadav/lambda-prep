import { CF_FUNCTIONS_FREE_DAILY_LIMIT, computeFunctionErrorPct } from './function-status-categories';
import {
  D1_FREE_DAILY_READS_LIMIT,
  D1_FREE_DAILY_WRITES_LIMIT,
  computeQuotaPct,
  computeUtcResetInfo,
} from './d1-usage-categories';

export const QUOTA_STATUS_ENDPOINT = '/api/quota-status';
export const QUOTA_BROWSER_CACHE_KEY = 'lp:quota-status:v1';
export const QUOTA_BROWSER_CACHE_TTL_MS = 15 * 60 * 1000;
export const QUOTA_BREACH_EVENT = 'lp:quota-limit-hit';

export interface PublicQuotaStatus {
  todayUtcDay: string;
  resetAtIso: string;
  resetCountdownLabel: string;
  fetchedAtIso: string;
  source: 'cloudflare_graphql' | 'worker_fallback' | 'http_1027';
  d1: {
    configured: boolean;
    rowsWritten: number;
    writesLimit: number;
    writesPct: number;
    writesHit: boolean;
    rowsRead: number;
    readsLimit: number;
    readsPct: number;
    readsHit: boolean;
  };
  server: {
    configured: boolean;
    requests: number;
    requestsLimit: number;
    quotaPct: number;
    limitHit: boolean;
    errorPct: number;
  };
  anyLimitHit: boolean;
}

export interface CachedBrowserQuotaEntry {
  cachedAtMs: number;
  status: PublicQuotaStatus;
}

export interface QuotaLimitSummary {
  d1WritesHit: boolean;
  d1ReadsHit: boolean;
  serverLimitHit: boolean;
  anyLimitHit: boolean;
  breachedTargets: Array<'d1_writes' | 'd1_reads' | 'server'>;
  headline: string;
  subtext: string;
}

/** Pure evaluator for D1 & Cloudflare Functions/Server daily limit status. */
export function evaluateQuotaLimits(status: Pick<PublicQuotaStatus, 'd1' | 'server'>): QuotaLimitSummary {
  const d1WritesHit = status.d1.writesHit || status.d1.rowsWritten >= status.d1.writesLimit;
  const d1ReadsHit = status.d1.readsHit || status.d1.rowsRead >= status.d1.readsLimit;
  const serverLimitHit =
    status.server.limitHit || status.server.requests >= status.server.requestsLimit;

  const breachedTargets: QuotaLimitSummary['breachedTargets'] = [];
  if (d1WritesHit) breachedTargets.push('d1_writes');
  if (d1ReadsHit) breachedTargets.push('d1_reads');
  if (serverLimitHit) breachedTargets.push('server');

  const anyLimitHit = breachedTargets.length > 0;
  const dbHit = d1WritesHit || d1ReadsHit;

  let headline = 'All daily quotas are healthy';
  if (dbHit && serverLimitHit) {
    headline = 'Database writes/reads and Server hit daily quota';
  } else if (d1WritesHit && d1ReadsHit) {
    headline = 'Database writes & reads hit daily quota';
  } else if (d1WritesHit) {
    headline = 'Database writes hit daily quota';
  } else if (d1ReadsHit) {
    headline = 'Database reads hit daily quota';
  } else if (serverLimitHit) {
    headline = 'Server hit daily quota';
  }

  const subtext = anyLimitHit
    ? 'Some features may not work right now (such as saving stats, comments, or AI replies). Readers automatically fall back to Google Drive preview when needed.'
    : 'Database and serverless quotas are within the daily free-tier limits.';

  return {
    d1WritesHit,
    d1ReadsHit,
    serverLimitHit,
    anyLimitHit,
    breachedTargets,
    headline,
    subtext,
  };
}

/** Detects Cloudflare Error 1027 (Worker daily request/invocation limit exceeded). */
export function isHardServerQuota1027(status: number, bodyText?: string | null): boolean {
  if (status === 1027) return true;
  if (!bodyText) return false;
  return /\berror\s*1027\b|exceeded\s+your\s+daily\s+request\s+limit|workers?_daily_limit/i.test(
    bodyText,
  );
}

/** Detects any rate-limit / server daily limit status that warrants Google Drive preview fallback. */
export function isServerQuotaFallbackStatus(status: number, bodyText?: string | null): boolean {
  if (status === 1027 || status === 429 || status === 503) return true;
  return isHardServerQuota1027(status, bodyText);
}

/** Validates whether a cached browser quota entry is still inside the 15-minute window for the active UTC day. */
export function isBrowserQuotaCacheFresh(
  entry: unknown,
  nowMs: number = Date.now(),
): entry is CachedBrowserQuotaEntry {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = entry as Partial<CachedBrowserQuotaEntry>;
  if (typeof candidate.cachedAtMs !== 'number' || !Number.isFinite(candidate.cachedAtMs)) {
    return false;
  }
  if (!candidate.status || typeof candidate.status !== 'object') return false;
  if (nowMs - candidate.cachedAtMs < 0 || nowMs - candidate.cachedAtMs >= QUOTA_BROWSER_CACHE_TTL_MS) {
    return false;
  }
  const activeUtcDay = new Date(nowMs).toISOString().slice(0, 10);
  return candidate.status.todayUtcDay === activeUtcDay;
}

export function readBrowserQuotaCache(nowMs: number = Date.now()): CachedBrowserQuotaEntry | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(QUOTA_BROWSER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isBrowserQuotaCacheFresh(parsed, nowMs)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeBrowserQuotaCache(
  status: PublicQuotaStatus,
  nowMs: number = Date.now(),
): void {
  if (typeof window === 'undefined') return;
  try {
    const entry: CachedBrowserQuotaEntry = { cachedAtMs: nowMs, status };
    window.localStorage.setItem(QUOTA_BROWSER_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors in private browsing mode.
  }
}

let runtimeServerQuotaHit = false;
let sessionConsolePrinted = false;

/** Returns true when cached GraphQL or a live HTTP 1027 error indicates Server/Functions daily quota is exhausted. */
export function isServerQuotaCurrentlyHit(nowMs: number = Date.now()): boolean {
  if (runtimeServerQuotaHit) return true;
  const cached = readBrowserQuotaCache(nowMs);
  return Boolean(cached?.status.server.limitHit);
}

/** Records a live server 1027 / daily quota hit in memory + browser 5m cache and notifies listeners. */
export function markRuntimeQuotaHit(kind: 'server' | 'd1_writes' | 'd1_reads' = 'server'): PublicQuotaStatus {
  if (kind === 'server') {
    runtimeServerQuotaHit = true;
  }
  const now = new Date();
  const reset = computeUtcResetInfo(now);
  const existing = readBrowserQuotaCache(now.getTime())?.status;

  const base: PublicQuotaStatus = existing ?? {
    todayUtcDay: reset.todayUtcDay,
    resetAtIso: reset.resetAtIso,
    resetCountdownLabel: reset.countdownLabel,
    fetchedAtIso: now.toISOString(),
    source: kind === 'server' ? 'http_1027' : 'worker_fallback',
    d1: {
      configured: false,
      rowsWritten: 0,
      writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
      writesPct: 0,
      writesHit: false,
      rowsRead: 0,
      readsLimit: D1_FREE_DAILY_READS_LIMIT,
      readsPct: 0,
      readsHit: false,
    },
    server: {
      configured: false,
      requests: 0,
      requestsLimit: CF_FUNCTIONS_FREE_DAILY_LIMIT,
      quotaPct: 0,
      limitHit: false,
      errorPct: 0,
    },
    anyLimitHit: false,
  };

  const updated: PublicQuotaStatus = {
    ...base,
    source: kind === 'server' && base.source === 'worker_fallback' ? 'http_1027' : base.source,
    d1: {
      ...base.d1,
      writesHit: base.d1.writesHit || kind === 'd1_writes',
      readsHit: base.d1.readsHit || kind === 'd1_reads',
    },
    server: {
      ...base.server,
      limitHit: base.server.limitHit || kind === 'server',
      requests:
        kind === 'server'
          ? Math.max(base.server.requests, base.server.requestsLimit)
          : base.server.requests,
      quotaPct: kind === 'server' ? 100 : base.server.quotaPct,
    },
    anyLimitHit: true,
  };

  writeBrowserQuotaCache(updated, now.getTime());

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<PublicQuotaStatus>(QUOTA_BREACH_EVENT, { detail: updated }));
  }
  return updated;
}

/** Prints the current daily D1 database and Server (Functions) quota limits to the DevTools console once per session. */
export function printQuotaStatusToConsole(
  status: PublicQuotaStatus,
  options?: { fromCache?: boolean; force?: boolean },
): void {
  if (typeof window === 'undefined' || typeof console === 'undefined') return;
  if (sessionConsolePrinted && !options?.force) return;
  sessionConsolePrinted = true;

  const summary = evaluateQuotaLimits(status);
  const tag = options?.fromCache ? 'cached 5m' : status.source === 'http_1027' ? 'HTTP 1027' : 'live GraphQL';
  const d1Badge = status.d1.configured
    ? `${status.d1.rowsWritten.toLocaleString()}/${status.d1.writesLimit.toLocaleString()} writes (${status.d1.writesPct.toFixed(1)}%) · ${status.d1.rowsRead.toLocaleString()}/${status.d1.readsLimit.toLocaleString()} reads (${status.d1.readsPct.toFixed(1)}%)`
    : `cap ${status.d1.writesLimit.toLocaleString()} writes / ${status.d1.readsLimit.toLocaleString()} reads (GraphQL unconfigured)`;
  const serverBadge = `${status.server.requests.toLocaleString()}/${status.server.requestsLimit.toLocaleString()} calls (${status.server.quotaPct.toFixed(1)}%)`;

  const logMethod = summary.anyLimitHit ? console.warn : console.info;
  logMethod(
    `%cλ quota%c %c${summary.anyLimitHit ? '⚠ LIMIT HIT' : '●'}%c DB: %c${d1Badge}%c | Server: %c${serverBadge}%c · resets in %c${status.resetCountdownLabel}%c (${tag})`,
    'background:#0f172a;color:#38bdf8;font-weight:700;padding:1px 6px;border-radius:4px',
    '',
    summary.anyLimitHit ? 'color:#f43f5e;font-weight:700' : 'color:#10b981;font-weight:700',
    'color:inherit;font-weight:500',
    summary.d1WritesHit || summary.d1ReadsHit ? 'color:#f43f5e;font-weight:600' : 'color:#a7f3d0;font-weight:600',
    'color:#64748b',
    summary.serverLimitHit ? 'color:#f43f5e;font-weight:600' : 'color:#93c5fd;font-weight:600',
    'color:#94a3b8',
    'color:#cbd5e1;font-weight:600',
    'color:#64748b',
  );
}

/**
 * Fetches `/api/quota-status` on session boot (using 5-minute browser `localStorage` cache)
 * and prints the Database & Server quota status to the browser console immediately.
 * Also handles HTTP 1027 gracefully as a detected server limit breach.
 */
export async function loadQuotaStatusForSession(options?: {
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ status: PublicQuotaStatus; fromCache: boolean }> {
  const nowMs = Date.now();
  if (!options?.forceRefresh) {
    const cached = readBrowserQuotaCache(nowMs);
    if (cached) {
      if (cached.status.server.limitHit) {
        runtimeServerQuotaHit = true;
      }
      printQuotaStatusToConsole(cached.status, { fromCache: true });
      return { status: cached.status, fromCache: true };
    }
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(QUOTA_STATUS_ENDPOINT, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });

    if (res.status === 1027) {
      const breached = markRuntimeQuotaHit('server');
      printQuotaStatusToConsole(breached, { fromCache: false });
      return { status: breached, fromCache: false };
    }

    const bodyText = await res.text();
    if (isHardServerQuota1027(res.status, bodyText)) {
      const breached = markRuntimeQuotaHit('server');
      printQuotaStatusToConsole(breached, { fromCache: false });
      return { status: breached, fromCache: false };
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const parsed = JSON.parse(bodyText) as PublicQuotaStatus;
    if (parsed.server?.limitHit) {
      runtimeServerQuotaHit = true;
    }
    writeBrowserQuotaCache(parsed, Date.now());
    printQuotaStatusToConsole(parsed, { fromCache: false });
    return { status: parsed, fromCache: false };
  } catch {
    const reset = computeUtcResetInfo();
    const fallback: PublicQuotaStatus = {
      todayUtcDay: reset.todayUtcDay,
      resetAtIso: reset.resetAtIso,
      resetCountdownLabel: reset.countdownLabel,
      fetchedAtIso: new Date().toISOString(),
      source: 'worker_fallback',
      d1: {
        configured: false,
        rowsWritten: 0,
        writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
        writesPct: 0,
        writesHit: false,
        rowsRead: 0,
        readsLimit: D1_FREE_DAILY_READS_LIMIT,
        readsPct: 0,
        readsHit: false,
      },
      server: {
        configured: false,
        requests: 0,
        requestsLimit: CF_FUNCTIONS_FREE_DAILY_LIMIT,
        quotaPct: 0,
        limitHit: runtimeServerQuotaHit,
        errorPct: computeFunctionErrorPct(0, 0),
      },
      anyLimitHit: runtimeServerQuotaHit,
    };
    writeBrowserQuotaCache(fallback, Date.now());
    printQuotaStatusToConsole(fallback, { fromCache: false });
    return { status: fallback, fromCache: false };
  }
}

/** Builds a clean PublicQuotaStatus snapshot from raw metrics (shared by server endpoint & unit tests). */
export function buildPublicQuotaStatusSnapshot(input: {
  todayUtcDay: string;
  resetAtIso: string;
  resetCountdownLabel: string;
  source: PublicQuotaStatus['source'];
  d1Configured: boolean;
  d1RowsWritten: number;
  d1RowsRead: number;
  serverConfigured: boolean;
  serverRequests: number;
  serverErrorPct?: number;
}): PublicQuotaStatus {
  const rowsWritten = Math.max(0, Math.round(input.d1RowsWritten));
  const rowsRead = Math.max(0, Math.round(input.d1RowsRead));
  const requests = Math.max(0, Math.round(input.serverRequests));
  const writesHit = rowsWritten >= D1_FREE_DAILY_WRITES_LIMIT;
  const readsHit = rowsRead >= D1_FREE_DAILY_READS_LIMIT;
  const limitHit = requests >= CF_FUNCTIONS_FREE_DAILY_LIMIT;

  return {
    todayUtcDay: input.todayUtcDay,
    resetAtIso: input.resetAtIso,
    resetCountdownLabel: input.resetCountdownLabel,
    fetchedAtIso: new Date().toISOString(),
    source: input.source,
    d1: {
      configured: input.d1Configured,
      rowsWritten,
      writesLimit: D1_FREE_DAILY_WRITES_LIMIT,
      writesPct: computeQuotaPct(rowsWritten, D1_FREE_DAILY_WRITES_LIMIT),
      writesHit,
      rowsRead,
      readsLimit: D1_FREE_DAILY_READS_LIMIT,
      readsPct: computeQuotaPct(rowsRead, D1_FREE_DAILY_READS_LIMIT),
      readsHit,
    },
    server: {
      configured: input.serverConfigured,
      requests,
      requestsLimit: CF_FUNCTIONS_FREE_DAILY_LIMIT,
      quotaPct: computeQuotaPct(requests, CF_FUNCTIONS_FREE_DAILY_LIMIT),
      limitHit,
      errorPct: input.serverErrorPct ?? 0,
    },
    anyLimitHit: writesHit || readsHit || limitHit,
  };
}

export function __resetQuotaStatusForTests(): void {
  runtimeServerQuotaHit = false;
  sessionConsolePrinted = false;
}

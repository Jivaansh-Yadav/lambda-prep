import {
  FUNCTION_CATEGORY_META,
  FUNCTION_CATEGORY_ORDER,
  classifyFunctionEndpoint,
  computeFunctionErrorPct,
  shouldTrackServerInvocation,
  type FunctionCategoryKey,
  type FunctionEndpointStatsRow,
} from './function-status-categories';

// ---------------------------------------------------------------------
// Zero-D1-Write In-Memory Worker Function Invocation Tracker
//
// Tracks live per-endpoint counts, 4xx/5xx error counts, and latency
// in Worker isolate memory, resetting cleanly across UTC day rollovers
// just like Cloudflare's daily Workers free-tier quota window.
// ---------------------------------------------------------------------

interface CounterBucket {
  invocations: number;
  successCount: number;
  error4xxCount: number;
  error5xxCount: number;
  totalDurationMs: number;
  lastInvokedAtIso: string | null;
}

let activeUtcDay = new Date().toISOString().slice(0, 10);
let trackerStartedAtIso = new Date().toISOString();
const buckets = new Map<FunctionCategoryKey, CounterBucket>();

function ensureCurrentUtcWindow(now: Date = new Date()): void {
  const today = now.toISOString().slice(0, 10);
  if (today !== activeUtcDay) {
    activeUtcDay = today;
    trackerStartedAtIso = now.toISOString();
    buckets.clear();
  }
}

export function recordFunctionInvocation(
  pathname: string,
  status: number,
  durationMs: number,
  now: Date = new Date(),
): void {
  if (!shouldTrackServerInvocation(pathname)) return;
  ensureCurrentUtcWindow(now);

  const key = classifyFunctionEndpoint(pathname);
  const existing = buckets.get(key) ?? {
    invocations: 0,
    successCount: 0,
    error4xxCount: 0,
    error5xxCount: 0,
    totalDurationMs: 0,
    lastInvokedAtIso: null,
  };

  existing.invocations += 1;
  if (status >= 500 || status === 1027) {
    existing.error5xxCount += 1;
  } else if (status >= 400) {
    existing.error4xxCount += 1;
  } else {
    existing.successCount += 1;
  }
  existing.totalDurationMs += Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  existing.lastInvokedAtIso = now.toISOString();
  buckets.set(key, existing);
}

export function getTrackedFunctionCounters(): {
  todayUtcDay: string;
  startedAtIso: string;
  counters: FunctionEndpointStatsRow[];
} {
  ensureCurrentUtcWindow();
  let totalInvocations = 0;
  for (const b of buckets.values()) {
    totalInvocations += b.invocations;
  }

  const counters: FunctionEndpointStatsRow[] = FUNCTION_CATEGORY_ORDER.map((key) => {
    const meta = FUNCTION_CATEGORY_META[key];
    const b = buckets.get(key);
    const invocations = b?.invocations ?? 0;
    const successCount = b?.successCount ?? 0;
    const error4xxCount = b?.error4xxCount ?? 0;
    const error5xxCount = b?.error5xxCount ?? 0;
    const totalErrors = error4xxCount + error5xxCount;

    return {
      key,
      label: meta.label,
      endpoint: meta.endpoint,
      hint: meta.hint,
      invocations,
      successCount,
      error4xxCount,
      error5xxCount,
      errorRatePct: computeFunctionErrorPct(invocations, totalErrors),
      avgLatencyMs:
        invocations > 0 ? Math.round((b!.totalDurationMs / invocations) * 10) / 10 : 0,
      sharePct:
        totalInvocations > 0 ? Math.round((invocations / totalInvocations) * 1000) / 10 : 0,
      lastInvokedAtIso: b?.lastInvokedAtIso ?? null,
    };
  });

  counters.sort((a, b) => b.invocations - a.invocations);

  return {
    todayUtcDay: activeUtcDay,
    startedAtIso: trackerStartedAtIso,
    counters,
  };
}

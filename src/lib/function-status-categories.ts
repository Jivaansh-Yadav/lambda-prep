/**
 * Pure classification, daily free-tier quota math, and formatters for
 * Cloudflare Workers / Pages Functions invocations across Lambda Prep APIs.
 * Zero I/O, zero DB writes.
 */

export const CF_FUNCTIONS_FREE_DAILY_LIMIT = 100_000;

export type FunctionCategoryKey =
  | 'download'
  | 'files'
  | 'flicky_chat'
  | 'admin_ai'
  | 'beacons'
  | 'sync'
  | 'quota'
  | 'ssr_rpc';

export interface FunctionCategoryMeta {
  key: FunctionCategoryKey;
  label: string;
  endpoint: string;
  hint: string;
}

export const FUNCTION_CATEGORY_ORDER: readonly FunctionCategoryKey[] = [
  'download',
  'files',
  'flicky_chat',
  'admin_ai',
  'beacons',
  'sync',
  'quota',
  'ssr_rpc',
];

export const FUNCTION_CATEGORY_META: Record<FunctionCategoryKey, FunctionCategoryMeta> = {
  download: {
    key: 'download',
    label: 'Download & PDF Stream API',
    endpoint: '/api/resources/download',
    hint: '206 range streaming, full downloads, Drive origin proxy & edge cache',
  },
  files: {
    key: 'files',
    label: 'Preview & Files List API',
    endpoint: '/api/files',
    hint: 'Drive folder file listings, subject file indexes & preview metadata',
  },
  flicky_chat: {
    key: 'flicky_chat',
    label: 'Fliky Chatbot Stream API',
    endpoint: '/api/ai/flicky-stream',
    hint: 'Student Fliky Q&A streaming, RAG & study tool actions',
  },
  admin_ai: {
    key: 'admin_ai',
    label: 'Admin AI Copilot & Brief API',
    endpoint: '/api/ai/admin-stream',
    hint: 'Admin analytics copilot stream & repository inspection actions',
  },
  beacons: {
    key: 'beacons',
    label: 'Engagement & Reading Time Beacons',
    endpoint: '/api/analytics/*',
    hint: 'Page engagement beacons & PDF active reading-time telemetry',
  },
  sync: {
    key: 'sync',
    label: 'Admin Drive Sync API',
    endpoint: '/api/admin/sync-download',
    hint: 'Admin Google Drive sync & verification proxy downloads',
  },
  quota: {
    key: 'quota',
    label: 'Site Quota Status API',
    endpoint: '/api/quota-status',
    hint: 'Public 5-min cached D1 & Functions daily limit status check',
  },
  ssr_rpc: {
    key: 'ssr_rpc',
    label: 'SSR Routes & Server Functions',
    endpoint: '/_serverFn/* · SSR',
    hint: 'TanStack Start HTML SSR renders, RPC calls & short redirects',
  },
};

export interface FunctionEndpointStatsRow {
  key: FunctionCategoryKey;
  label: string;
  endpoint: string;
  hint: string;
  invocations: number;
  successCount: number;
  error4xxCount: number;
  error5xxCount: number;
  errorRatePct: number;
  avgLatencyMs: number;
  sharePct: number;
  lastInvokedAtIso: string | null;
}

export interface RawFunctionWorkerGroup {
  scriptName: string;
  status: string;
  requests: number;
  errors: number;
  subrequests: number;
  cpuTimeUsP50: number;
  cpuTimeUsP99: number;
}

export interface FunctionScriptBreakdownRow {
  scriptName: string;
  requests: number;
  errors: number;
  errorRatePct: number;
  subrequests: number;
  cpuMsP50: number;
  cpuMsP99: number;
  sharePct: number;
}

export function classifyFunctionEndpoint(pathname: string): FunctionCategoryKey {
  const clean = pathname.trim().toLowerCase();
  if (clean.startsWith('/api/resources/download')) return 'download';
  if (clean.startsWith('/api/files')) return 'files';
  if (clean.startsWith('/api/ai/flicky-stream')) return 'flicky_chat';
  if (clean.startsWith('/api/ai/admin-stream')) return 'admin_ai';
  if (clean.startsWith('/api/analytics/')) return 'beacons';
  if (clean.startsWith('/api/admin/sync-download')) return 'sync';
  if (clean.startsWith('/api/quota-status')) return 'quota';
  return 'ssr_rpc';
}

export function shouldTrackServerInvocation(pathname: string): boolean {
  if (!pathname) return false;
  if (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/pdfjs/') ||
    pathname.startsWith('/@') ||
    pathname.startsWith('/node_modules/')
  ) {
    return false;
  }
  if (
    /\.(css|js|mjs|map|png|jpe?g|webp|svg|ico|woff2?|ttf|wasm|json|webmanifest|xml|txt)$/i.test(
      pathname,
    ) &&
    !pathname.startsWith('/api/') &&
    pathname !== '/sitemap.xml'
  ) {
    return false;
  }
  return true;
}

export function computeFunctionErrorPct(requests: number, errors: number): number {
  if (!Number.isFinite(requests) || requests <= 0 || !Number.isFinite(errors) || errors <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((errors / requests) * 1000) / 10);
}

export function aggregateFunctionWorkerGroups(
  groups: readonly RawFunctionWorkerGroup[],
): FunctionScriptBreakdownRow[] {
  const byScript = new Map<
    string,
    {
      requests: number;
      errors: number;
      subrequests: number;
      cpuP50WeightedSum: number;
      cpuP99Max: number;
      weightSum: number;
    }
  >();

  let totalRequests = 0;

  for (const item of groups) {
    const scriptName = item.scriptName.trim() || 'lambda-prep';
    const requests = Math.max(0, Number(item.requests) || 0);
    const isErrorStatus = /^4\d\d$|^5\d\d$|error|exceeded|limit|1027/i.test(item.status);
    const errors = Math.max(0, Number(item.errors) || (isErrorStatus ? requests : 0));
    const subrequests = Math.max(0, Number(item.subrequests) || 0);
    const cpu50 = Math.max(0, Number(item.cpuTimeUsP50) || 0);
    const cpu99 = Math.max(0, Number(item.cpuTimeUsP99) || 0);

    totalRequests += requests;

    const existing = byScript.get(scriptName);
    if (existing) {
      existing.requests += requests;
      existing.errors += errors;
      existing.subrequests += subrequests;
      existing.cpuP50WeightedSum += cpu50 * requests;
      existing.cpuP99Max = Math.max(existing.cpuP99Max, cpu99);
      existing.weightSum += requests;
    } else {
      byScript.set(scriptName, {
        requests,
        errors,
        subrequests,
        cpuP50WeightedSum: cpu50 * requests,
        cpuP99Max: cpu99,
        weightSum: requests,
      });
    }
  }

  const rows: FunctionScriptBreakdownRow[] = [];
  for (const [scriptName, acc] of byScript.entries()) {
    const cpuMsP50 =
      acc.weightSum > 0 ? Math.round((acc.cpuP50WeightedSum / acc.weightSum / 1000) * 100) / 100 : 0;
    const cpuMsP99 = Math.round((acc.cpuP99Max / 1000) * 100) / 100;
    rows.push({
      scriptName,
      requests: acc.requests,
      errors: acc.errors,
      errorRatePct: computeFunctionErrorPct(acc.requests, acc.errors),
      subrequests: acc.subrequests,
      cpuMsP50,
      cpuMsP99,
      sharePct: totalRequests > 0 ? Math.round((acc.requests / totalRequests) * 1000) / 10 : 0,
    });
  }

  return rows.sort((a, b) => b.requests - a.requests || b.errors - a.errors);
}

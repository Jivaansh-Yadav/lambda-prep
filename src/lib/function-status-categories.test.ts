import { describe, expect, it } from 'vitest';
import {
  CF_FUNCTIONS_FREE_DAILY_LIMIT,
  aggregateFunctionWorkerGroups,
  classifyFunctionEndpoint,
  computeFunctionErrorPct,
  shouldTrackServerInvocation,
} from './function-status-categories';

describe('function-status-categories', () => {
  it('classifies all core API endpoints into stable categories', () => {
    expect(classifyFunctionEndpoint('/api/resources/download')).toBe('download');
    expect(classifyFunctionEndpoint('/api/files')).toBe('files');
    expect(classifyFunctionEndpoint('/api/ai/flicky-stream')).toBe('flicky_chat');
    expect(classifyFunctionEndpoint('/api/ai/admin-stream')).toBe('admin_ai');
    expect(classifyFunctionEndpoint('/api/analytics/beacon')).toBe('beacons');
    expect(classifyFunctionEndpoint('/api/analytics/resource-time')).toBe('beacons');
    expect(classifyFunctionEndpoint('/api/admin/sync-download')).toBe('sync');
    expect(classifyFunctionEndpoint('/api/quota-status')).toBe('quota');
    expect(classifyFunctionEndpoint('/_serverFn/getAdminStats')).toBe('ssr_rpc');
    expect(classifyFunctionEndpoint('/classes/10/mathematics')).toBe('ssr_rpc');
  });

  it('skips static asset paths when tracking Worker function invocations', () => {
    expect(shouldTrackServerInvocation('/assets/app.js')).toBe(false);
    expect(shouldTrackServerInvocation('/pdfjs/pdf.worker.min.mjs')).toBe(false);
    expect(shouldTrackServerInvocation('/favicon.ico')).toBe(false);
    expect(shouldTrackServerInvocation('/api/resources/download')).toBe(true);
    expect(shouldTrackServerInvocation('/api/quota-status')).toBe(true);
    expect(shouldTrackServerInvocation('/sitemap.xml')).toBe(true);
    expect(shouldTrackServerInvocation('/classes/10')).toBe(true);
  });

  it('aggregates Cloudflare GraphQL worker groups cleanly and computes shares', () => {
    const rows = aggregateFunctionWorkerGroups([
      {
        scriptName: 'lambda-prep',
        status: 'success',
        requests: 900,
        errors: 0,
        subrequests: 200,
        cpuTimeUsP50: 4200,
        cpuTimeUsP99: 18500,
      },
      {
        scriptName: 'lambda-prep',
        status: 'exceededCpu',
        requests: 100,
        errors: 100,
        subrequests: 20,
        cpuTimeUsP50: 12000,
        cpuTimeUsP99: 50000,
      },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.requests).toBe(1000);
    expect(rows[0]?.errors).toBe(100);
    expect(rows[0]?.errorRatePct).toBe(10);
    expect(rows[0]?.cpuMsP99).toBe(50);
    expect(rows[0]?.sharePct).toBe(100);
    expect(CF_FUNCTIONS_FREE_DAILY_LIMIT).toBe(100_000);
    expect(computeFunctionErrorPct(0, 5)).toBe(0);
  });
});

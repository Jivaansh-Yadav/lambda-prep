import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  QUOTA_BROWSER_CACHE_TTL_MS,
  __resetQuotaStatusForTests,
  buildPublicQuotaStatusSnapshot,
  evaluateQuotaLimits,
  isBrowserQuotaCacheFresh,
  isHardServerQuota1027,
  isServerQuotaFallbackStatus,
  loadQuotaStatusForSession,
  printQuotaStatusToConsole,
  isServerQuotaCurrentlyHit,
} from './quota-status';
import { isHardQuota1027Error, openChunkedPdfSession } from './pdf-range-transport';

describe('quota-status helpers', () => {
  beforeEach(() => {
    __resetQuotaStatusForTests();
    window.localStorage.clear();
  });

  it('evaluates D1 writes, D1 reads, and server limits accurately', () => {
    const healthy = buildPublicQuotaStatusSnapshot({
      todayUtcDay: '2027-01-01',
      resetAtIso: '2027-01-02T00:00:00.000Z',
      resetCountdownLabel: '5h 10m',
      source: 'cloudflare_graphql',
      d1Configured: true,
      d1RowsWritten: 12_000,
      d1RowsRead: 400_000,
      serverConfigured: true,
      serverRequests: 8_500,
    });
    expect(evaluateQuotaLimits(healthy).anyLimitHit).toBe(false);

    const dbLimit = buildPublicQuotaStatusSnapshot({
      todayUtcDay: '2027-01-01',
      resetAtIso: '2027-01-02T00:00:00.000Z',
      resetCountdownLabel: '5h 10m',
      source: 'cloudflare_graphql',
      d1Configured: true,
      d1RowsWritten: 100_000,
      d1RowsRead: 120_000,
      serverConfigured: true,
      serverRequests: 15_000,
    });
    const dbEval = evaluateQuotaLimits(dbLimit);
    expect(dbEval.anyLimitHit).toBe(true);
    expect(dbEval.d1WritesHit).toBe(true);
    expect(dbEval.serverLimitHit).toBe(false);
    expect(dbEval.headline).toContain('Database writes');

    const serverLimit = buildPublicQuotaStatusSnapshot({
      todayUtcDay: '2027-01-01',
      resetAtIso: '2027-01-02T00:00:00.000Z',
      resetCountdownLabel: '5h 10m',
      source: 'cloudflare_graphql',
      d1Configured: true,
      d1RowsWritten: 5_000,
      d1RowsRead: 50_000,
      serverConfigured: true,
      serverRequests: 100_250,
    });
    const srvEval = evaluateQuotaLimits(serverLimit);
    expect(srvEval.anyLimitHit).toBe(true);
    expect(srvEval.serverLimitHit).toBe(true);
    expect(srvEval.headline).toBe('Server hit daily quota');
  });

  it('detects Cloudflare HTTP 1027 and rate limit errors cleanly', () => {
    expect(isHardServerQuota1027(1027)).toBe(true);
    expect(isHardServerQuota1027(429, 'Error 1027: You have exceeded your daily request limit')).toBe(true);
    expect(isHardServerQuota1027(404, 'Not found')).toBe(false);

    expect(isServerQuotaFallbackStatus(1027)).toBe(true);
    expect(isServerQuotaFallbackStatus(429)).toBe(true);
    expect(isServerQuotaFallbackStatus(503)).toBe(true);
    expect(isServerQuotaFallbackStatus(200)).toBe(false);
  });

  it('enforces the 15-minute browser cache TTL and UTC day boundary', () => {
    expect(QUOTA_BROWSER_CACHE_TTL_MS).toBe(15 * 60 * 1000);
    const baseNow = Date.parse('2027-01-01T12:00:00.000Z');
    const status = buildPublicQuotaStatusSnapshot({
      todayUtcDay: '2027-01-01',
      resetAtIso: '2027-01-02T00:00:00.000Z',
      resetCountdownLabel: '12h 0m',
      source: 'cloudflare_graphql',
      d1Configured: true,
      d1RowsWritten: 200,
      d1RowsRead: 500,
      serverConfigured: true,
      serverRequests: 300,
    });

    expect(isBrowserQuotaCacheFresh({ cachedAtMs: baseNow, status }, baseNow + 60_000)).toBe(true);
    expect(
      isBrowserQuotaCacheFresh({ cachedAtMs: baseNow, status }, baseNow + QUOTA_BROWSER_CACHE_TTL_MS),
    ).toBe(false);
    // Crossed UTC midnight
    expect(
      isBrowserQuotaCacheFresh(
        { cachedAtMs: Date.parse('2027-01-01T23:58:00.000Z'), status },
        Date.parse('2027-01-02T00:01:00.000Z'),
      ),
    ).toBe(false);
  });

  it('caches fetched quota status in browser for 15 minutes and prints to console on boot', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify(
          buildPublicQuotaStatusSnapshot({
            todayUtcDay: new Date().toISOString().slice(0, 10),
            resetAtIso: new Date(Date.now() + 3600_000).toISOString(),
            resetCountdownLabel: '4h 12m',
            source: 'cloudflare_graphql',
            d1Configured: true,
            d1RowsWritten: 1000,
            d1RowsRead: 25_000,
            serverConfigured: true,
            serverRequests: 1450,
          }),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const first = await loadQuotaStatusForSession({ fetchImpl: fetchMock as unknown as typeof fetch });
    expect(first.fromCache).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(infoSpy).toHaveBeenCalledTimes(1);

    // Second call uses the 15-minute browser cache without calling fetch again
    const second = await loadQuotaStatusForSession({ fetchImpl: fetchMock as unknown as typeof fetch });
    expect(second.fromCache).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Forced console print for fresh session tab
    printQuotaStatusToConsole(second.status, { fromCache: true, force: true });
    expect(infoSpy).toHaveBeenCalledTimes(2);
    infoSpy.mockRestore();
  });

  it('bails immediately from openChunkedPdfSession on HTTP 1027 and marks server quota hit', async () => {
    const fetch1027 = vi.fn(async () => ({
      ok: false,
      status: 1027,
      headers: new Headers(),
      text: async () => 'Cloudflare Error 1027: You have exceeded your daily request limit',
    }));
    let caught: unknown = null;
    try {
      await openChunkedPdfSession({
        url: '/api/resources/download?id=abc',
        fileId: 'abc',
        knownTotalBytes: 2_000_000,
        fetchImpl: fetch1027 as unknown as typeof fetch,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect(isHardQuota1027Error(caught)).toBe(true);
    expect(fetch1027).toHaveBeenCalledTimes(1);
    expect(isServerQuotaCurrentlyHit()).toBe(true);
  });
});

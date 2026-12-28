import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetDevConsoleForTests,
  logDevBootBanner,
  logDevEvent,
  registerDevStatusHelper,
} from "./dev-console";

describe("dev-console", () => {
  beforeEach(() => {
    __resetDevConsoleForTests();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { __lambdaStatus?: unknown }).__lambdaStatus;
  });

  it("logs the startup banner exactly once per session", () => {
    logDevBootBanner({ route: "/resources", online: true, ttlDays: 7 });
    logDevBootBanner({ route: "/admin", online: true, ttlDays: 7 });
    expect(console.info).toHaveBeenCalledTimes(1);
    const firstArg = String(vi.mocked(console.info).mock.calls[0]?.[0] ?? "");
    expect(firstArg).toContain("lambda.prep");
    expect(firstArg).toContain("__lambdaStatus()");
  });

  it("routes ok/info logs to console.info and warn logs to console.warn", () => {
    logDevEvent("cache", "Housekeeping complete", { detail: "evicted 2" });
    logDevEvent("pdf", "Rate-limited after 3 retries", { level: "warn" });
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(console.info).mock.calls[0]?.[0])).toContain("Housekeeping complete");
    expect(String(vi.mocked(console.warn).mock.calls[0]?.[0])).toContain("Rate-limited after 3 retries");
  });

  it("deduplicates repeated calls sharing the same onceKey", () => {
    logDevEvent("sw", "Service worker active", { onceKey: "sw:init" });
    logDevEvent("sw", "Service worker active", { onceKey: "sw:init" });
    expect(console.info).toHaveBeenCalledTimes(1);
  });

  it("exposes window.__lambdaStatus() and returns the live snapshot", async () => {
    registerDevStatusHelper(async () => ({
      online: true,
      route: "/offline",
      offlineCacheTtlDays: 7,
      chunkCacheTtlDays: 7,
      serviceWorkerActive: true,
      offlinePdfCount: 3,
      offlineBytes: 1024,
      chunkCacheEntries: 12,
    }));
    const fn = (window as unknown as { __lambdaStatus: () => Promise<{ offlinePdfCount: number }> })
      .__lambdaStatus;
    const snap = await fn();
    expect(snap.offlinePdfCount).toBe(3);
    expect(console.info).toHaveBeenCalledTimes(1);
  });
});

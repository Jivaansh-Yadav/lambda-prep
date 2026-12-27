import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetHoverPrefetchForTests,
  cancelPdfHoverPrefetch,
  HOVER_PREFETCH_DELAY_MS,
  schedulePdfHoverPrefetch,
  shouldAllowHoverPrefetch,
} from "./pdf-hover-prefetch";

describe("pdf-hover-prefetch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetHoverPrefetchForTests();
  });

  afterEach(() => {
    __resetHoverPrefetchForTests();
    vi.useRealTimers();
  });

  it("skips hover prefetch on Data Saver or 2g/slow-2g connections", () => {
    expect(shouldAllowHoverPrefetch({ saveData: true, effectiveType: "4g" })).toBe(false);
    expect(shouldAllowHoverPrefetch({ saveData: false, effectiveType: "2g" })).toBe(false);
    expect(shouldAllowHoverPrefetch({ saveData: false, effectiveType: "slow-2g" })).toBe(false);
    expect(shouldAllowHoverPrefetch({ saveData: false, effectiveType: "4g" })).toBe(true);
    expect(shouldAllowHoverPrefetch(null)).toBe(true);
  });

  it("waits 200ms before fetching and cancels cleanly if pointer leaves early", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(new Uint8Array(512 * 1024), { status: 206 }),
    );

    schedulePdfHoverPrefetch({
      fileId: "1P38qHG5QmfjUzCDhVlkgCQWZUy6TDG9W",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await vi.advanceTimersByTimeAsync(100);
    cancelPdfHoverPrefetch("1P38qHG5QmfjUzCDhVlkgCQWZUy6TDG9W");
    await vi.advanceTimersByTimeAsync(300);
    expect(fetchMock).not.toHaveBeenCalled();

    schedulePdfHoverPrefetch({
      fileId: "1P38qHG5QmfjUzCDhVlkgCQWZUy6TDG9W",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await vi.advanceTimersByTimeAsync(HOVER_PREFETCH_DELAY_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("range")).toBe("bytes=0-524287");
  });

  it("enforces at most 1 active hover prefetch by aborting previous uncompleted request", async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init!.signal!);
      await new Promise(() => {}); // hold open
      return new Response(new Uint8Array(512 * 1024), { status: 206 });
    });

    schedulePdfHoverPrefetch({
      fileId: "1P38qHG5QmfjUzCDhVlkgCQWZUy6TDG9W",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await vi.advanceTimersByTimeAsync(HOVER_PREFETCH_DELAY_MS);
    expect(signals.length).toBe(1);
    expect(signals[0]!.aborted).toBe(false);

    schedulePdfHoverPrefetch({
      fileId: "1d9_nIVdwk8l1oalBUrUrLldxCT9Y5WxQ",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    // Aborted immediately on new hover scheduling!
    expect(signals[0]!.aborted).toBe(true);
  });
});

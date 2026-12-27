import { describe, expect, it } from "vitest";
import {
  DEFAULT_PDF_CHUNK_SIZE,
  classifyPageNavigation,
  computeAdaptiveChunkProfile,
  formatCompactBytes,
  openChunkedPdfSession,
  parseContentRangeHeader,
  PdfRangeHttpError,
  resolveAdaptiveFetchWindow,
} from "./pdf-range-transport";

describe("pdf-range-transport", () => {
  it("parses Content-Range headers strictly", () => {
    expect(parseContentRangeHeader("bytes 0-262143/146605313")).toEqual({
      start: 0,
      end: 262143,
      total: 146605313,
    });
    expect(parseContentRangeHeader("bytes */146605313")).toBeNull();
    expect(parseContentRangeHeader("bytes 100-50/1000")).toBeNull();
    expect(parseContentRangeHeader(null)).toBeNull();
  });

  it("formats compact byte telemetry labels", () => {
    expect(formatCompactBytes(0)).toBe("0 B");
    expect(formatCompactBytes(512)).toBe("512 B");
    expect(formatCompactBytes(256 * 1024)).toBe("256 KB");
    expect(formatCompactBytes(14.5 * 1024 * 1024)).toBe("14.5 MB");
  });

  it("fetches only the requested Range chunks and serves overlapping slices from RAM", async () => {
    const fullBuffer = new Uint8Array(1024 * 1024);
    for (let i = 0; i < fullBuffer.length; i++) {
      fullBuffer[i] = i % 251;
    }

    const recordedRanges: Array<string | null> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      const range = headers.get("range");
      recordedRanges.push(range);
      const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
      if (!match) {
        return new Response(fullBuffer, { status: 200 });
      }
      const start = Number.parseInt(match[1]!, 10);
      const end = Math.min(fullBuffer.length - 1, Number.parseInt(match[2]!, 10));
      const slice = fullBuffer.slice(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${fullBuffer.length}`,
          "Content-Length": String(slice.byteLength),
        },
      });
    };

    const progressUpdates: number[] = [];
    const session = await openChunkedPdfSession({
      url: "https://lambda-prep.pages.dev/api/resources/download?id=abc123456789&mode=inline",
      chunkSize: 256 * 1024,
      fetchImpl: mockFetch,
      onProgress: (snap) => progressUpdates.push(snap.chunksLoaded),
    });

    expect(session.totalBytes).toBe(1024 * 1024);
    expect(session.initialData.byteLength).toBe(256 * 1024);
    expect(session.progressiveDone).toBe(false);
    expect(recordedRanges).toEqual(["bytes=0-262143"]);

    // Overlapping read inside initial chunk hits RAM with zero network call.
    const cachedSlice = await session.fetchRange(1024, 2048);
    expect(cachedSlice.byteLength).toBe(1024);
    expect(cachedSlice[0]).toBe(fullBuffer[1024]);
    expect(recordedRanges).toEqual(["bytes=0-262143"]);

    // Trailer/EOF read fetches only the tail chunk.
    const tailSlice = await session.fetchRange(768 * 1024, 1024 * 1024);
    expect(tailSlice.byteLength).toBe(256 * 1024);
    expect(tailSlice[0]).toBe(fullBuffer[768 * 1024]);
    expect(recordedRanges).toEqual(["bytes=0-262143", "bytes=786432-1048575"]);
    expect(progressUpdates).toEqual([1, 2]);
  });

  it("throws PdfRangeHttpError on non-200/206 status", async () => {
    const mockFetch: typeof fetch = async () => new Response("Not found", { status: 404 });
    await expect(
      openChunkedPdfSession({
        url: "https://lambda-prep.pages.dev/api/resources/download?id=abc123456789&mode=inline",
        fetchImpl: mockFetch,
      }),
    ).rejects.toBeInstanceOf(PdfRangeHttpError);
  });

  it("bounds simultaneous range fetches to prevent flat-page-tree burst saturation", async () => {
    let active = 0;
    let maxActive = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 12));
      active -= 1;
      const range = new Headers(init?.headers).get("range") ?? "bytes=0-65535";
      const [, s, e] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? ["", "0", "65535"];
      const len = Number(e) - Number(s) + 1;
      return new Response(new Uint8Array(len), {
        status: 206,
        headers: {
          "Content-Range": `bytes ${s}-${e}/4194304`,
          "Content-Length": String(len),
        },
      });
    };

    expect(DEFAULT_PDF_CHUNK_SIZE).toBe(2 * 1024 * 1024);

    const session = await openChunkedPdfSession({
      url: "https://lambda-prep.pages.dev/api/resources/download?id=abc123456789&mode=inline",
      chunkSize: 64 * 1024,
      fetchImpl: mockFetch,
    });
    expect(session.initialData.byteLength).toBe(64 * 1024);

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        session.fetchRange((i + 1) * 64 * 1024, (i + 2) * 64 * 1024),
      ),
    );
    expect(maxActive).toBeLessThanOrEqual(8);
  });

  it("prioritizes later-queued active page chunks (LIFO) ahead of earlier background prefetches", async () => {
    const startOrder: number[] = [];
    const resolvers: Array<() => void> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const range = new Headers(init?.headers).get("range") ?? "bytes=0-65535";
      const [, s, e] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? ["", "0", "65535"];
      const begin = Number(s);
      if (begin > 0) {
        startOrder.push(begin);
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
      }
      const len = Number(e) - begin + 1;
      return new Response(new Uint8Array(len), {
        status: 206,
        headers: {
          "Content-Range": `bytes ${s}-${e}/4194304`,
          "Content-Length": String(len),
        },
      });
    };

    const session = await openChunkedPdfSession({
      url: "https://lambda-prep.pages.dev/api/resources/download?id=abc123456789&mode=inline",
      chunkSize: 64 * 1024,
      fetchImpl: mockFetch,
    });

    // Queue 8 background chunks (occupying all 8 active slots), then 2 queued background
    // chunks, then a high-priority Page 1 chunk at offset 65536 (queued last).
    const pending: Array<Promise<Uint8Array>> = [];
    for (let i = 2; i <= 11; i++) {
      pending.push(session.fetchRange(i * 64 * 1024, (i + 1) * 64 * 1024));
    }
    const page1Offset = 64 * 1024;
    pending.push(session.fetchRange(page1Offset, 2 * 64 * 1024));

    await new Promise((r) => setTimeout(r, 10));
    expect(startOrder.length).toBe(8);

    // Finish one active slot: the next chunk to start must be the last-queued Page 1 offset.
    resolvers.shift()?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(startOrder[8]).toBe(page1Offset);

    while (resolvers.length > 0) {
      resolvers.shift()?.();
      await new Promise((r) => setTimeout(r, 2));
    }
    await Promise.all(pending);
  });

  it("adapts chunk sizes to PDF file size across small, medium, large, and huge documents", () => {
    const small = computeAdaptiveChunkProfile(600 * 1024);
    expect(small.coverChunkBytes).toBe(600 * 1024);
    expect(small.jumpChunkBytes).toBe(256 * 1024);

    const medium = computeAdaptiveChunkProfile(5 * 1024 * 1024);
    expect(medium.coverChunkBytes).toBe(1 * 1024 * 1024);
    expect(medium.maxSequentialChunkBytes).toBe(2 * 1024 * 1024);
    expect(medium.jumpChunkBytes).toBe(256 * 1024);

    const large = computeAdaptiveChunkProfile(30 * 1024 * 1024);
    expect(large.coverChunkBytes).toBe(1536 * 1024);
    expect(large.maxSequentialChunkBytes).toBe(3 * 1024 * 1024);
    expect(large.jumpChunkBytes).toBe(384 * 1024);

    const huge = computeAdaptiveChunkProfile(70 * 1024 * 1024);
    expect(huge.coverChunkBytes).toBe(2 * 1024 * 1024);
    expect(huge.maxSequentialChunkBytes).toBe(4 * 1024 * 1024);
    expect(huge.jumpChunkBytes).toBe(512 * 1024);
  });

  it("switches from cover expansion to high sequential chunks and shrinks tightly on page jumps", async () => {
    const totalSize = 70 * 1024 * 1024;
    const requestedRanges: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const range = new Headers(init?.headers).get("range") ?? "";
      requestedRanges.push(range);
      const [, s, e] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? ["", "0", "0"];
      const len = Number(e) - Number(s) + 1;
      return new Response(new Uint8Array(len), {
        status: 206,
        headers: {
          "Content-Range": `bytes ${s}-${e}/${totalSize}`,
          "Content-Length": String(len),
        },
      });
    };

    const session = await openChunkedPdfSession({
      url: "https://lambda-prep.pages.dev/api/resources/download?id=abc123456789&mode=inline",
      knownTotalBytes: totalSize,
      fetchImpl: mockFetch,
    });
    // Cover fetch uses 2 MiB for >50 MiB PDFs while exposing 512 KiB jump rangeChunkSize.
    expect(session.initialData.byteLength).toBe(2 * 1024 * 1024);
    expect(session.rangeChunkSize).toBe(512 * 1024);

    // Simulate far page jump: shrinks tightly to requested 512 KiB slice.
    expect(classifyPageNavigation(1, 45)).toBe("jump");
    session.setNavigationMode("jump", 45);
    const jumpSlice = await session.fetchRange(30 * 1024 * 1024, 30 * 1024 * 1024 + 512 * 1024);
    expect(jumpSlice.byteLength).toBe(512 * 1024);
    expect(requestedRanges[1]).toBe(`bytes=${30 * 1024 * 1024}-${30 * 1024 * 1024 + 512 * 1024 - 1}`);

    // Simulate sequential scroll forward: expands to 2 MiB window while returning requested 512 KiB slice,
    // and next contiguous 512 KiB read hits RAM cache with zero extra network call!
    expect(classifyPageNavigation(45, 46)).toBe("sequential");
    session.setNavigationMode("sequential", 46);
    const seq1 = await session.fetchRange(32 * 1024 * 1024, 32 * 1024 * 1024 + 512 * 1024);
    expect(seq1.byteLength).toBe(512 * 1024);
    expect(requestedRanges[2]).toBe(`bytes=${32 * 1024 * 1024}-${34 * 1024 * 1024 - 1}`);

    const seq2 = await session.fetchRange(32 * 1024 * 1024 + 512 * 1024, 33 * 1024 * 1024);
    expect(seq2.byteLength).toBe(512 * 1024);
    expect(requestedRanges.length).toBe(3);

    // After sequential streak builds, chunk expands further up to 4 MiB ceiling.
    session.setNavigationMode("sequential", 47);
    session.setNavigationMode("sequential", 48);
    session.setNavigationMode("sequential", 49);
    const win = resolveAdaptiveFetchWindow({
      begin: 40 * 1024 * 1024,
      end: 40 * 1024 * 1024 + 512 * 1024,
      totalBytes: totalSize,
      mode: "sequential",
      sequentialStreak: 4,
      profile: session.profile,
    });
    expect(win.fetchEnd - win.fetchBegin).toBe(4 * 1024 * 1024);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  EDGE_BLOCK_BYTES,
  FALLBACK_CACHE_CONTROL,
  FALLBACK_RANGE_CACHE_CONTROL,
  IMMUTABLE_CACHE_CONTROL,
  MAX_EDGE_CACHE_BYTES,
  buildCanonicalPdfBlockCacheUrl,
  buildCanonicalPdfCacheUrl,
  buildCanonicalPdfRangeCacheUrl,
  buildPdfCacheControlHeader,
  handleResourceDownload,
  isDriveQuotaError,
  parseByteRangeHeader,
} from "./download-server";
import { buildCanonicalFilesListCacheUrl } from "./files-list-server";
import { resolveFileMetadata } from "./resource-lookup-server";

describe("download-proxy & files-list helpers", () => {
  it("normalizes PDF cache keys by stripping mode and arbitrary query params", () => {
    const hash = "0123456789ABCDEF0123456789abcdef";
    const key = buildCanonicalPdfCacheUrl(
      "https://lambda-prep.pages.dev",
      "10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
      hash,
    );
    expect(key).toBe(
      "https://lambda-prep.pages.dev/api/resources/download?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&v=0123456789abcdef0123456789abcdef",
    );

    const chunkKey = buildCanonicalPdfRangeCacheUrl(
      "https://lambda-prep.pages.dev",
      "10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
      hash,
      "BYTES=0-262143",
    );
    expect(chunkKey).toBe(
      "https://lambda-prep.pages.dev/api/resources/download?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&v=0123456789abcdef0123456789abcdef&range=bytes%3D0-262143",
    );

    const blockKey = buildCanonicalPdfBlockCacheUrl(
      "https://lambda-prep.pages.dev",
      "10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
      hash,
      3,
    );
    expect(blockKey).toBe(
      "https://lambda-prep.pages.dev/api/resources/download?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&v=0123456789abcdef0123456789abcdef&block=3",
    );

    const noMd5BlockKey = buildCanonicalPdfBlockCacheUrl(
      "https://lambda-prep.pages.dev",
      "10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
      null,
      0,
    );
    expect(noMd5BlockKey).toBe(
      "https://lambda-prep.pages.dev/api/resources/download?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&v=nomd5&block=0",
    );

    const noVersion = buildCanonicalPdfCacheUrl(
      "https://lambda-prep.pages.dev",
      "10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
      "not-an-md5",
    );
    expect(noVersion).toBe(
      "https://lambda-prep.pages.dev/api/resources/download?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
    );
  });

  it("parses byte ranges strictly, defaults to 0-524287, clamps end, and rejects out-of-bounds", () => {
    const total = 5 * 1024 * 1024;
    expect(parseByteRangeHeader(null, total)).toEqual({ ok: true, start: 0, end: 524287 });
    expect(parseByteRangeHeader("bytes=0-100", total)).toEqual({ ok: true, start: 0, end: 100 });
    expect(parseByteRangeHeader(`bytes=10-${total + 999}`, total)).toEqual({
      ok: true,
      start: 10,
      end: total - 1,
    });
    expect(parseByteRangeHeader("bytes=-1024", total)).toEqual({
      ok: true,
      start: total - 1024,
      end: total - 1,
    });
    expect(parseByteRangeHeader(`bytes=${total}-${total + 10}`, total)).toEqual({ ok: false });
    expect(parseByteRangeHeader("bytes=500-100", total)).toEqual({ ok: false });
    expect(parseByteRangeHeader("items=0-10", total)).toEqual({ ok: false });
  });

  it("normalizes /api/files cache keys", () => {
    expect(
      buildCanonicalFilesListCacheUrl("https://lambda-prep.pages.dev", null),
    ).toBe("https://lambda-prep.pages.dev/api/files");

    expect(
      buildCanonicalFilesListCacheUrl(
        "https://lambda-prep.pages.dev",
        "1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc",
      ),
    ).toBe(
      "https://lambda-prep.pages.dev/api/files?folderId=1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc",
    );

    expect(
      buildCanonicalFilesListCacheUrl("https://lambda-prep.pages.dev", "../bad"),
    ).toBe("https://lambda-prep.pages.dev/api/files");
  });

  it("detects Google Drive quota/bandwidth locks cleanly", () => {
    expect(isDriveQuotaError(429, "")).toBe(true);
    expect(isDriveQuotaError(403, '{"error":{"errors":[{"reason":"downloadQuotaExceeded"}]}}')).toBe(true);
    expect(isDriveQuotaError(403, "userRateLimitExceeded")).toBe(true);
    expect(isDriveQuotaError(403, "insufficientFilePermissions")).toBe(false);
    expect(isDriveQuotaError(500, "downloadQuotaExceeded")).toBe(false);
  });

  it("matches Cloudflare Free Plan 512 MiB edge cache ceiling", () => {
    expect(MAX_EDGE_CACHE_BYTES).toBe(512 * 1024 * 1024);
  });

  it("returns 1-hour client browser cache headers by default and immutable headers when md5 versioned", () => {
    expect(FALLBACK_CACHE_CONTROL).toContain("public");
    expect(FALLBACK_CACHE_CONTROL).toContain("max-age=3600");
    expect(FALLBACK_CACHE_CONTROL).toContain("s-maxage=86400");
    expect(FALLBACK_RANGE_CACHE_CONTROL).toBe("public, max-age=3600, s-maxage=86400");
    expect(IMMUTABLE_CACHE_CONTROL).toBe("public, max-age=31536000, s-maxage=31536000, immutable");

    expect(buildPdfCacheControlHeader(null, 200)).toBe(FALLBACK_CACHE_CONTROL);
    expect(buildPdfCacheControlHeader(null, 206)).toBe("public, max-age=3600, s-maxage=86400");
    expect(buildPdfCacheControlHeader("0123456789abcdef0123456789abcdef", 200)).toBe(IMMUTABLE_CACHE_CONTROL);
    expect(buildPdfCacheControlHeader("0123456789abcdef0123456789abcdef", 206)).toBe(IMMUTABLE_CACHE_CONTROL);
  });

  it("slices 2 MB aligned blocks, handles multi-block spans, prefetches tail, rejects 416, and prevents cache poisoning", async () => {
    // Use real catalog entry `1n2N01HwjQBLTWZB8tSbSVDCQgLw_B1PS` (size 67,756,209 bytes)
    const fileId = "1n2N01HwjQBLTWZB8tSbSVDCQgLw_B1PS";
    const totalSize = 67_756_209;
    const validMd5 = "0123456789abcdef0123456789abcdef";
    const catalogMeta = await resolveFileMetadata(fileId);
    const expectedMd5 = catalogMeta?.md5Checksum?.trim().toLowerCase() || validMd5;

    const store = new Map<string, { body: ArrayBuffer; headers: Headers }>();
    const fakeEdgeCache = {
      match: async (req: Request | string) => {
        const key = typeof req === "string" ? req : req.url;
        const entry = store.get(key);
        if (!entry) return undefined;
        return new Response(entry.body.slice(0), { status: 200, headers: new Headers(entry.headers) });
      },
      put: async (req: Request | string, res: Response) => {
        const key = typeof req === "string" ? req : req.url;
        const body = await res.arrayBuffer();
        store.set(key, { body, headers: new Headers(res.headers) });
      },
      delete: async (req: Request | string) => {
        const key = typeof req === "string" ? req : req.url;
        return store.delete(key);
      },
    };

    const g = globalThis as unknown as { caches?: { default?: unknown }; fetch: typeof fetch };
    const prevCaches = g.caches;
    const prevFetch = g.fetch;
    g.caches = { default: fakeEdgeCache };

    const upstreamRanges: string[] = [];
    let simulateErrorStatus: number | null = null;
    let simulateTruncate = false;

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range") ?? "";
      upstreamRanges.push(range);
      if (simulateErrorStatus !== null) {
        return new Response("rate limit", { status: simulateErrorStatus });
      }
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      const start = Number(m?.[1] ?? 0);
      const end = Number(m?.[2] ?? 0);
      const len = end - start + 1;
      const buf = new Uint8Array(simulateTruncate ? Math.max(1, len - 10) : len);
      for (let i = 0; i < buf.length; i++) buf[i] = (start + i) % 251;
      return new Response(buf, {
        status: 206,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Range": `bytes ${start}-${start + buf.length - 1}/${totalSize}`,
          "Content-Length": String(buf.length),
        },
      });
    });
    g.fetch = mockFetch as unknown as typeof fetch;

    const pendingWaitUntil: Array<Promise<unknown>> = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => {
        pendingWaitUntil.push(p);
      },
    };

    try {
      const makeReq = (range?: string, ip = "10.0.0.1") =>
        new Request(
          `https://lambda-prep.pages.dev/api/resources/download?id=${fileId}&v=${validMd5}&mode=inline`,
          {
            headers: {
              "cf-connecting-ip": ip,
              ...(range ? { Range: range } : {}),
            },
          },
        );

      // 1) Out-of-bounds range returns HTTP 416 with bytes */totalSize
      const oobRes = await handleResourceDownload(makeReq(`bytes=${totalSize}-${totalSize + 10}`), ctx);
      expect(oobRes.status).toBe(416);
      expect(oobRes.headers.get("content-range")).toBe(`bytes */${totalSize}`);
      expect(upstreamRanges.length).toBe(0);

      // 2) First 512 KB request fetches Block 0 (2 MB), caches immutable, and triggers tail prefetch
      const res1 = await handleResourceDownload(makeReq("bytes=0-524287"), ctx);
      expect(res1.status).toBe(206);
      expect(res1.headers.get("x-lambda-cache")).toBe("MISS");
      expect(res1.headers.get("cache-control")).toBe(IMMUTABLE_CACHE_CONTROL);
      expect(res1.headers.get("content-range")).toBe(`bytes 0-524287/${totalSize}`);
      const bytes1 = new Uint8Array(await res1.arrayBuffer());
      expect(bytes1.byteLength).toBe(524288);
      await Promise.all(pendingWaitUntil);
      pendingWaitUntil.length = 0;

      const lastBlockIdx = Math.floor((totalSize - 1) / EDGE_BLOCK_BYTES);
      expect(store.has(buildCanonicalPdfBlockCacheUrl("https://lambda-prep.pages.dev", fileId, expectedMd5, 0))).toBe(true);
      expect(store.has(buildCanonicalPdfBlockCacheUrl("https://lambda-prep.pages.dev", fileId, expectedMd5, lastBlockIdx))).toBe(true);

      // 3) Different byte slice inside Block 0 hits Edge Cache directly with 0 Drive calls
      const beforeHitCalls = upstreamRanges.length;
      const res2 = await handleResourceDownload(makeReq("bytes=1024-2047"), ctx);
      expect(res2.status).toBe(206);
      expect(res2.headers.get("x-lambda-cache")).toBe("HIT");
      expect(upstreamRanges.length).toBe(beforeHitCalls);
      const bytes2 = new Uint8Array(await res2.arrayBuffer());
      expect(bytes2[0]).toBe(1024 % 251);

      // 4) Multi-block span crossing 2 MB boundary slices accurately from Block 0 (HIT) + Block 1 (MISS)
      const spanStart = EDGE_BLOCK_BYTES - 10;
      const spanEnd = EDGE_BLOCK_BYTES + 15;
      const resSpan = await handleResourceDownload(makeReq(`bytes=${spanStart}-${spanEnd}`), ctx);
      expect(resSpan.status).toBe(206);
      expect(resSpan.headers.get("content-range")).toBe(`bytes ${spanStart}-${spanEnd}/${totalSize}`);
      const spanBytes = new Uint8Array(await resSpan.arrayBuffer());
      expect(spanBytes.byteLength).toBe(spanEnd - spanStart + 1);
      expect(spanBytes[0]).toBe(spanStart % 251);
      expect(spanBytes[spanBytes.length - 1]).toBe(spanEnd % 251);
      await Promise.all(pendingWaitUntil);

      // 5) Concurrent requests for uncached Block 2 each run isolated request-scoped I/O
      //    (never sharing unresolved Promises across requests, which throws 502 on Cloudflare Workers)
      const b2Start = 2 * EDGE_BLOCK_BYTES;
      const [h1, h2] = await Promise.all([
        handleResourceDownload(makeReq(`bytes=${b2Start}-${b2Start + 100}`, "10.0.0.2"), ctx),
        handleResourceDownload(makeReq(`bytes=${b2Start + 50}-${b2Start + 150}`, "10.0.0.3"), ctx),
      ]);
      expect(h1.status).toBe(206);
      expect(h2.status).toBe(206);
      expect((await h1.arrayBuffer()).byteLength).toBe(101);
      expect((await h2.arrayBuffer()).byteLength).toBe(101);
      await Promise.all(pendingWaitUntil);

      // 6) Zero cache poisoning on Drive 429 or truncated response for uncached Block 3 & Block 4
      const b3Key = buildCanonicalPdfBlockCacheUrl("https://lambda-prep.pages.dev", fileId, validMd5, 3);
      simulateErrorStatus = 429;
      const errRes = await handleResourceDownload(makeReq(`bytes=${3 * EDGE_BLOCK_BYTES}-${3 * EDGE_BLOCK_BYTES + 50}`), ctx);
      expect(errRes.status).toBe(503);
      expect(store.has(b3Key)).toBe(false);

      simulateErrorStatus = null;
      simulateTruncate = true;
      const b4Key = buildCanonicalPdfBlockCacheUrl("https://lambda-prep.pages.dev", fileId, validMd5, 4);
      const truncRes = await handleResourceDownload(makeReq(`bytes=${4 * EDGE_BLOCK_BYTES}-${4 * EDGE_BLOCK_BYTES + 50}`), ctx);
      expect(truncRes.status).toBe(502);
      expect(store.has(b4Key)).toBe(false);
    } finally {
      if (prevCaches === undefined) {
        delete g.caches;
      } else {
        g.caches = prevCaches;
      }
      g.fetch = prevFetch;
    }
  });

  it("sets X-Lambda-Linearized: 1 and skips 2 MB tail prefetch for linearized PDFs", async () => {
    const fileId = "1n2N01HwjQBLTWZB8tSbSVDCQgLw_B1PS";
    const totalSize = 67_756_209;
    const validMd5 = "0123456789abcdef0123456789abcdef";
    const catalogMeta = await resolveFileMetadata(fileId);
    const expectedMd5 = catalogMeta?.md5Checksum?.trim().toLowerCase() || validMd5;

    const store = new Map<string, { body: ArrayBuffer; headers: Headers }>();
    const fakeEdgeCache = {
      match: async (req: Request | string) => {
        const key = typeof req === "string" ? req : req.url;
        const entry = store.get(key);
        if (!entry) return undefined;
        return new Response(entry.body.slice(0), { status: 200, headers: new Headers(entry.headers) });
      },
      put: async (req: Request | string, res: Response) => {
        const key = typeof req === "string" ? req : req.url;
        const body = await res.arrayBuffer();
        store.set(key, { body, headers: new Headers(res.headers) });
      },
      delete: async (req: Request | string) => {
        const key = typeof req === "string" ? req : req.url;
        return store.delete(key);
      },
    };

    const g = globalThis as unknown as { caches?: { default?: unknown }; fetch: typeof fetch };
    const prevCaches = g.caches;
    const prevFetch = g.fetch;
    g.caches = { default: fakeEdgeCache };

    const upstreamRanges: string[] = [];
    const headerText = "%PDF-1.7\n1 0 obj\n<< /Linearized 1 /L 67756209 /E 600000 /N 400 /H [ 512 1024 ] >>\nendobj\n";
    g.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range") ?? "";
      upstreamRanges.push(range);
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      const start = Number(m?.[1] ?? 0);
      const end = Number(m?.[2] ?? 0);
      const len = end - start + 1;
      const buf = new Uint8Array(len);
      if (start === 0) {
        for (let i = 0; i < headerText.length; i++) {
          buf[i] = headerText.charCodeAt(i);
        }
      }
      return new Response(buf, {
        status: 206,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Range": `bytes ${start}-${end}/${totalSize}`,
          "Content-Length": String(len),
        },
      });
    }) as unknown as typeof fetch;

    const pendingWaitUntil: Array<Promise<unknown>> = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => {
        pendingWaitUntil.push(p);
      },
    };

    try {
      const req = new Request(
        `https://lambda-prep.pages.dev/api/resources/download?id=${fileId}&v=${validMd5}&mode=inline`,
        {
          headers: {
            "cf-connecting-ip": "10.0.0.99",
            "cf-ray": "8f3a1c2d4e5f6789-BOM",
            Range: "bytes=0-524287",
          },
        },
      );
      const res = await handleResourceDownload(req, ctx);
      expect(res.status).toBe(206);
      expect(res.headers.get("x-lambda-linearized")).toBe("1");
      expect(res.headers.get("x-lambda-cache")).toBe("MISS");
      expect(res.headers.get("x-lambda-edge-colo")).toBe("BOM");
      await Promise.all(pendingWaitUntil);

      const lastBlockIdx = Math.floor((totalSize - 1) / EDGE_BLOCK_BYTES);
      expect(
        store.has(buildCanonicalPdfBlockCacheUrl("https://lambda-prep.pages.dev", fileId, expectedMd5, 0)),
      ).toBe(true);
      expect(
        store.has(buildCanonicalPdfBlockCacheUrl("https://lambda-prep.pages.dev", fileId, expectedMd5, lastBlockIdx)),
      ).toBe(false);
      // Only Block 0 was fetched from upstream — zero wasted tail request.
      expect(upstreamRanges).toEqual([`bytes=0-${EDGE_BLOCK_BYTES - 1}`]);
    } finally {
      if (prevCaches === undefined) {
        delete g.caches;
      } else {
        g.caches = prevCaches;
      }
      g.fetch = prevFetch;
    }
  });
});

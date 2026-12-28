import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  __resetPdfCacheStateForTests,
  buildBrowserChunkCacheUrl,
  PDF_CACHE_NAME,
  PDF_CHUNK_CACHE_TTL_MS,
  readCachedPdfChunk,
  runPdfCacheHousekeeping,
  writeCachedPdfChunk,
} from "./pdf-cache-api";

function makeMemoryCacheStorage() {
  const buckets = new Map<string, Map<string, Response>>();
  let throwQuotaOnPutCount = 0;

  const storage = {
    open: async (name: string) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const map = buckets.get(name)!;
      return {
        match: async (req: Request | string) => {
          const key = typeof req === "string" ? req : req.url;
          const res = map.get(key);
          return res ? res.clone() : undefined;
        },
        put: async (req: Request | string, res: Response) => {
          if (throwQuotaOnPutCount > 0) {
            throwQuotaOnPutCount -= 1;
            const err = new Error("Quota exceeded");
            err.name = "QuotaExceededError";
            throw err;
          }
          const key = typeof req === "string" ? req : req.url;
          map.set(key, res.clone());
        },
        delete: async (req: Request | string) => {
          const key = typeof req === "string" ? req : req.url;
          return map.delete(key);
        },
        keys: async () => Array.from(map.keys()).map((u) => new Request(u)),
      } as unknown as Cache;
    },
    keys: async () => Array.from(buckets.keys()),
    delete: async (name: string) => buckets.delete(name),
  };

  return {
    storage: storage as unknown as CacheStorage,
    buckets,
    failNextPutsWithQuota: (n: number) => {
      throwQuotaOnPutCount = n;
    },
  };
}

describe("pdf-cache-api", () => {
  const win = window as unknown as { caches?: CacheStorage | undefined };
  const originalCaches = win.caches;

  beforeEach(() => {
    __resetPdfCacheStateForTests();
  });

  afterEach(() => {
    if (originalCaches === undefined) {
      delete win.caches;
    } else {
      win.caches = originalCaches;
    }
    __resetPdfCacheStateForTests();
  });

  it("round-trips exact byte chunks and rejects/deletes corrupt or truncated entries", async () => {
    const mem = makeMemoryCacheStorage();
    win.caches = mem.storage;

    const payload = new Uint8Array([10, 20, 30, 40]);
    const written = await writeCachedPdfChunk("fileABC1234567", null, 0, 3, payload);
    expect(written).toBe(true);

    const hit = await readCachedPdfChunk("fileABC1234567", null, 0, 3);
    expect(Array.from(hit ?? [])).toEqual([10, 20, 30, 40]);

    // Insert a corrupt truncated entry manually and confirm it gets deleted on read.
    const cache = await mem.storage.open(PDF_CACHE_NAME);
    const key = buildBrowserChunkCacheUrl("fileABC1234567", null, 100, 109);
    await cache.put(key, new Response(new Uint8Array([1, 2])));
    const corrupt = await readCachedPdfChunk("fileABC1234567", null, 100, 109);
    expect(corrupt).toBeNull();
    expect(await cache.match(key)).toBeUndefined();

    // Mutating the caller buffer synchronously after invoking writeCachedPdfChunk must not corrupt the cached copy.
    const mutable = new Uint8Array([5, 6, 7, 8]);
    const writePromise = writeCachedPdfChunk("fileABC1234567", null, 200, 203, mutable);
    mutable.fill(0);
    expect(await writePromise).toBe(true);
    const isolated = await readCachedPdfChunk("fileABC1234567", null, 200, 203);
    expect(Array.from(isolated ?? [])).toEqual([5, 6, 7, 8]);
  });

  it("evicts oldest chunks on QuotaExceededError and retries once cleanly", async () => {
    const mem = makeMemoryCacheStorage();
    win.caches = mem.storage;

    for (let i = 0; i < 40; i++) {
      await writeCachedPdfChunk("fileABC1234567", null, i * 4, i * 4 + 3, new Uint8Array([i, 1, 2, 3]));
    }

    mem.failNextPutsWithQuota(1);
    const ok = await writeCachedPdfChunk("fileABC1234567", null, 900, 903, new Uint8Array([9, 9, 9, 9]));
    expect(ok).toBe(true);

    const cache = await mem.storage.open(PDF_CACHE_NAME);
    const remainingKeys = await cache.keys();
    // 40 - 35 evicted + 1 newly written = 6
    expect(remainingKeys.length).toBe(6);
    const recovered = await readCachedPdfChunk("fileABC1234567", null, 900, 903);
    expect(Array.from(recovered ?? [])).toEqual([9, 9, 9, 9]);
  });

  it("deletes legacy cache buckets and trims entries exceeding maxEntries", async () => {
    const mem = makeMemoryCacheStorage();
    win.caches = mem.storage;

    await mem.storage.open("pdf-chunks-v0");
    await mem.storage.open("other-unrelated-cache");
    for (let i = 0; i < 5; i++) {
      await writeCachedPdfChunk("fileABC1234567", null, i * 2, i * 2 + 1, new Uint8Array([i, i]));
    }

    const res = await runPdfCacheHousekeeping(3);
    expect(res.deletedLegacyBuckets).toBe(1);
    expect(res.evictedEntries).toBe(2);
    expect(mem.buckets.has("pdf-chunks-v0")).toBe(false);
    expect(mem.buckets.has("other-unrelated-cache")).toBe(true);
  });

  it("falls back silently when caches.open() throws SecurityError", async () => {
    win.caches = {
      open: async () => {
        const err = new Error("Blocked");
        err.name = "SecurityError";
        throw err;
      },
    } as unknown as CacheStorage;

    expect(await readCachedPdfChunk("fileABC1234567", null, 0, 3)).toBeNull();
    expect(await writeCachedPdfChunk("fileABC1234567", null, 0, 3, new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });

  it("expires cached PDF chunks older than 7 days on read and housekeeping", async () => {
    expect(PDF_CHUNK_CACHE_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    const mem = makeMemoryCacheStorage();
    win.caches = mem.storage;
    const cache = await mem.storage.open(PDF_CACHE_NAME);

    const expiredTs = String(Date.now() - PDF_CHUNK_CACHE_TTL_MS - 5_000);
    const staleKey1 = buildBrowserChunkCacheUrl("fileTTL123456", null, 0, 3);
    const staleKey2 = buildBrowserChunkCacheUrl("fileTTL123456", null, 4, 7);
    await cache.put(
      staleKey1,
      new Response(new Uint8Array([1, 2, 3, 4]), {
        headers: { "X-Lambda-Cached-At": expiredTs },
      }),
    );
    await cache.put(
      staleKey2,
      new Response(new Uint8Array([5, 6, 7, 8]), {
        headers: { "X-Lambda-Cached-At": expiredTs },
      }),
    );
    await writeCachedPdfChunk("fileTTL123456", null, 8, 11, new Uint8Array([9, 10, 11, 12]));

    // Reading staleKey1 deletes it and returns null.
    expect(await readCachedPdfChunk("fileTTL123456", null, 0, 3)).toBeNull();
    expect(await cache.match(staleKey1)).toBeUndefined();

    // Housekeeping purges staleKey2 even when under maxEntries, keeping fresh chunk intact.
    const res = await runPdfCacheHousekeeping(50);
    expect(res.evictedEntries).toBe(1);
    expect(await cache.match(staleKey2)).toBeUndefined();
    expect(Array.from((await readCachedPdfChunk("fileTTL123456", null, 8, 11)) ?? [])).toEqual([
      9, 10, 11, 12,
    ]);
  });
});

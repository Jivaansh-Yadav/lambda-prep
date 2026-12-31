import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OFFLINE_PDF_CACHE_NAME,
  OFFLINE_PDF_INDEX_KEY,
  OFFLINE_PDF_TTL_MS,
  buildOfflinePdfCacheKey,
  getOfflinePdfMeta,
  getOfflineStorageUsedBytes,
  isOfflineMetaExpired,
  isPdfSavedOffline,
  listOfflinePdfs,
  pruneExpiredOfflinePdfs,
  readOfflinePdfBytes,
  removeOfflinePdf,
  savePdfOffline,
} from "./offline-pdf-store";

function createFakeCaches() {
  const store = new Map<string, Response>();
  const cacheObj = {
    put: vi.fn(async (key: string, res: Response) => {
      store.set(key, res);
    }),
    match: vi.fn(async (key: string) => store.get(key) ?? undefined),
    delete: vi.fn(async (key: string) => store.delete(key)),
  };
  return {
    store,
    cacheObj,
    api: {
      open: vi.fn(async (name: string) => {
        expect(name).toBe(OFFLINE_PDF_CACHE_NAME);
        return cacheObj;
      }),
    },
  };
}

const SAMPLE_PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");

describe("offline-pdf-store", () => {
  let fakeCaches: ReturnType<typeof createFakeCaches>;

  beforeEach(() => {
    window.localStorage.clear();
    fakeCaches = createFakeCaches();
    Object.defineProperty(window, "caches", {
      value: fakeCaches.api,
      configurable: true,
    });
  });

  it("saves a valid PDF offline, lists it, reads bytes back, and computes total storage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(SAMPLE_PDF_BYTES.slice(), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Length": String(SAMPLE_PDF_BYTES.byteLength),
          },
        }),
      ),
    );

    const progressMarks: number[] = [];
    const result = await savePdfOffline({
      fileId: "file_123",
      url: "/api/resources/download?id=file_123",
      name: "ICSE Physics Notes.pdf",
      classLabel: "Class 10",
      onProgress: (p) => progressMarks.push(p),
    });

    expect(result.ok).toBe(true);
    expect(isPdfSavedOffline("file_123")).toBe(true);
    expect(getOfflinePdfMeta("file_123")?.name).toBe("ICSE Physics Notes.pdf");
    expect(listOfflinePdfs()).toHaveLength(1);
    expect(getOfflineStorageUsedBytes()).toBe(SAMPLE_PDF_BYTES.byteLength);
    expect(progressMarks.at(-1)).toBe(1);

    const bytes = await readOfflinePdfBytes("file_123");
    expect(bytes).not.toBeNull();
    expect(bytes!.byteLength).toBe(SAMPLE_PDF_BYTES.byteLength);
    expect(fakeCaches.store.has(buildOfflinePdfCacheKey("file_123"))).toBe(true);

    const removed = await removeOfflinePdf("file_123");
    expect(removed).toBe(true);
    expect(isPdfSavedOffline("file_123")).toBe(false);
    expect(listOfflinePdfs()).toHaveLength(0);
    expect(getOfflineStorageUsedBytes()).toBe(0);

    vi.unstubAllGlobals();
  });

  it("rejects non-PDF payloads cleanly without polluting the offline index", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>not a pdf</html>", { status: 200 })),
    );

    const result = await savePdfOffline({
      fileId: "bad_file",
      url: "/api/resources/download?id=bad_file",
      name: "Bad.pdf",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid");
    }
    expect(listOfflinePdfs()).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it("self-heals stale metadata if the browser evicted the cached PDF", async () => {
    window.localStorage.setItem(
      OFFLINE_PDF_INDEX_KEY,
      JSON.stringify([
        {
          fileId: "evicted_1",
          name: "Old Notes.pdf",
          sizeBytes: 1234,
          savedAt: Date.now(),
        },
      ]),
    );
    expect(isPdfSavedOffline("evicted_1")).toBe(true);

    const bytes = await readOfflinePdfBytes("evicted_1");
    expect(bytes).toBeNull();
    expect(isPdfSavedOffline("evicted_1")).toBe(false);
    expect(listOfflinePdfs()).toHaveLength(0);
  });

  it("rejects HTTP 206 partial responses so truncated 512 KiB slices are never saved offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(SAMPLE_PDF_BYTES.slice(), {
          status: 206,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Range": `bytes 0-${SAMPLE_PDF_BYTES.byteLength - 1}/9000000`,
          },
        }),
      ),
    );

    const result = await savePdfOffline({
      fileId: "partial_1",
      url: "/api/resources/download?id=partial_1",
      name: "Partial.pdf",
      knownSizeBytes: 9_000_000,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid");
    }
    expect(isPdfSavedOffline("partial_1")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("rejects truncated 200 responses shorter than knownSizeBytes and self-heals stale truncated cache entries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(SAMPLE_PDF_BYTES.slice(), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Length": String(SAMPLE_PDF_BYTES.byteLength),
          },
        }),
      ),
    );

    const result = await savePdfOffline({
      fileId: "short_1",
      url: "/api/resources/download?id=short_1",
      name: "Short.pdf",
      knownSizeBytes: SAMPLE_PDF_BYTES.byteLength + 10_000,
    });
    expect(result.ok).toBe(false);
    expect(isPdfSavedOffline("short_1")).toBe(false);

    // Seed an old truncated cache entry and verify readOfflinePdfBytes removes it.
    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    await cache.put(
      buildOfflinePdfCacheKey("legacy_trunc"),
      new Response(SAMPLE_PDF_BYTES.slice(), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      }),
    );
    window.localStorage.setItem(
      OFFLINE_PDF_INDEX_KEY,
      JSON.stringify([
        {
          fileId: "legacy_trunc",
          name: "Legacy.pdf",
          sizeBytes: SAMPLE_PDF_BYTES.byteLength,
          savedAt: Date.now(),
        },
      ]),
    );

    const readBack = await readOfflinePdfBytes("legacy_trunc", 5_000_000);
    expect(readBack).toBeNull();
    expect(isPdfSavedOffline("legacy_trunc")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("saves and reads back valid PNG images while rejecting invalid image bytes", async () => {
    const samplePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(samplePng.slice(), {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Content-Length": String(samplePng.byteLength),
          },
        }),
      ),
    );

    const saved = await savePdfOffline({
      fileId: "img_1",
      url: "/api/resources/download?id=img_1&full=1",
      name: "diagram.png",
      mimeType: "image/png",
      knownSizeBytes: samplePng.byteLength,
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.meta.mimeType).toBe("image/png");
    }

    const bytes = await readOfflinePdfBytes("img_1", samplePng.byteLength, { kind: "image" });
    expect(bytes?.byteLength).toBe(samplePng.byteLength);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(new TextEncoder().encode("<html>not an image</html>"), {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      ),
    );
    const bad = await savePdfOffline({
      fileId: "img_bad",
      url: "/api/resources/download?id=img_bad&full=1",
      name: "broken.png",
      mimeType: "image/png",
    });
    expect(bad.ok).toBe(false);
    expect(isPdfSavedOffline("img_bad")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("retains offline PDFs for 30 days (1 month) and expires stale entries on list, read, and prune", async () => {
    expect(OFFLINE_PDF_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(SAMPLE_PDF_BYTES.slice(), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Length": String(SAMPLE_PDF_BYTES.byteLength),
          },
        }),
      ),
    );

    const saved = await savePdfOffline({
      fileId: "ttl_fresh",
      url: "/api/resources/download?id=ttl_fresh",
      name: "Fresh.pdf",
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.meta.expiresAt).toBe(saved.meta.savedAt + OFFLINE_PDF_TTL_MS);
      expect(isOfflineMetaExpired(saved.meta, saved.meta.savedAt + OFFLINE_PDF_TTL_MS - 1)).toBe(false);
      expect(isOfflineMetaExpired(saved.meta, saved.meta.savedAt + OFFLINE_PDF_TTL_MS + 1)).toBe(true);
    }

    // Seed an expired entry (> 7 days old) in both cache and index.
    const expiredSavedAt = Date.now() - OFFLINE_PDF_TTL_MS - 60_000;
    const cache = await window.caches.open(OFFLINE_PDF_CACHE_NAME);
    await cache.put(
      buildOfflinePdfCacheKey("ttl_old"),
      new Response(SAMPLE_PDF_BYTES.slice(), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "X-Lambda-Saved-At": String(expiredSavedAt),
          "X-Lambda-Expires-At": String(expiredSavedAt + OFFLINE_PDF_TTL_MS),
        },
      }),
    );
    const currentIndex = JSON.parse(window.localStorage.getItem(OFFLINE_PDF_INDEX_KEY) ?? "[]");
    window.localStorage.setItem(
      OFFLINE_PDF_INDEX_KEY,
      JSON.stringify([
        ...currentIndex,
        {
          fileId: "ttl_old",
          name: "Expired.pdf",
          sizeBytes: SAMPLE_PDF_BYTES.byteLength,
          savedAt: expiredSavedAt,
          expiresAt: expiredSavedAt + OFFLINE_PDF_TTL_MS,
        },
      ]),
    );

    // listOfflinePdfs hides expired entries immediately; readOfflinePdfBytes rejects expired ones.
    expect(listOfflinePdfs().map((m) => m.fileId)).toEqual(["ttl_fresh"]);
    expect(isPdfSavedOffline("ttl_old")).toBe(false);

    // Even if cache has an entry without metadata or stale headers, readOfflinePdfBytes purges it.
    await cache.put(
      buildOfflinePdfCacheKey("ttl_header_old"),
      new Response(SAMPLE_PDF_BYTES.slice(), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "X-Lambda-Expires-At": String(Date.now() - 1000),
        },
      }),
    );
    expect(await readOfflinePdfBytes("ttl_header_old")).toBeNull();
    expect(fakeCaches.store.has(buildOfflinePdfCacheKey("ttl_header_old"))).toBe(false);

    // Re-seed an expired index entry and verify pruneExpiredOfflinePdfs removes it explicitly.
    window.localStorage.setItem(
      OFFLINE_PDF_INDEX_KEY,
      JSON.stringify([
        ...JSON.parse(window.localStorage.getItem(OFFLINE_PDF_INDEX_KEY) ?? "[]"),
        {
          fileId: "ttl_prune",
          name: "Prune.pdf",
          sizeBytes: SAMPLE_PDF_BYTES.byteLength,
          savedAt: expiredSavedAt,
          expiresAt: expiredSavedAt + OFFLINE_PDF_TTL_MS,
        },
      ]),
    );
    await cache.put(
      buildOfflinePdfCacheKey("ttl_prune"),
      new Response(SAMPLE_PDF_BYTES.slice(), { status: 200 }),
    );
    expect(await pruneExpiredOfflinePdfs()).toBe(1);
    expect(fakeCaches.store.has(buildOfflinePdfCacheKey("ttl_prune"))).toBe(false);
    expect(listOfflinePdfs().map((m) => m.fileId)).toEqual(["ttl_fresh"]);

    vi.unstubAllGlobals();
  });
});

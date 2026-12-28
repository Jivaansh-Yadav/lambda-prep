import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OFFLINE_PDF_CACHE_NAME,
  OFFLINE_PDF_INDEX_KEY,
  buildOfflinePdfCacheKey,
  getOfflinePdfMeta,
  getOfflineStorageUsedBytes,
  isPdfSavedOffline,
  listOfflinePdfs,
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
});

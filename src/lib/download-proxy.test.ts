import { describe, expect, it } from "vitest";
import {
  FALLBACK_CACHE_CONTROL,
  FALLBACK_RANGE_CACHE_CONTROL,
  IMMUTABLE_CACHE_CONTROL,
  MAX_EDGE_CACHE_BYTES,
  buildCanonicalPdfCacheUrl,
  buildCanonicalPdfRangeCacheUrl,
  buildPdfCacheControlHeader,
  isDriveQuotaError,
} from "./download-server";
import { buildCanonicalFilesListCacheUrl } from "./files-list-server";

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

    const noVersion = buildCanonicalPdfCacheUrl(
      "https://lambda-prep.pages.dev",
      "10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
      "not-an-md5",
    );
    expect(noVersion).toBe(
      "https://lambda-prep.pages.dev/api/resources/download?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh",
    );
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
    expect(FALLBACK_RANGE_CACHE_CONTROL).toBe("public, max-age=3600");
    expect(IMMUTABLE_CACHE_CONTROL).toBe("public, max-age=31536000, immutable");

    expect(buildPdfCacheControlHeader(null, 200)).toBe(FALLBACK_CACHE_CONTROL);
    expect(buildPdfCacheControlHeader(null, 206)).toBe("public, max-age=3600");
    expect(buildPdfCacheControlHeader("0123456789abcdef0123456789abcdef", 200)).toBe(IMMUTABLE_CACHE_CONTROL);
    expect(buildPdfCacheControlHeader("0123456789abcdef0123456789abcdef", 206)).toBe(IMMUTABLE_CACHE_CONTROL);
  });
});

import { describe, expect, it } from "vitest";
import {
  isGoogleWorkspaceFile,
  mergeDriveMetadata,
  needsMetadataBackfill,
  normalizeMd5Checksum,
  parseByteSize,
  summarizeMd5Coverage,
} from "../../scripts/drive-crawl/metadata-utils.js";

describe("drive-crawl metadata-utils", () => {
  it("normalizes valid 32-char MD5 checksums and rejects invalid values", () => {
    expect(normalizeMd5Checksum("  D41D8CD98F00B204E9800998ECF8427E ")).toBe(
      "d41d8cd98f00b204e9800998ecf8427e",
    );
    expect(normalizeMd5Checksum("not-an-md5")).toBeNull();
    expect(normalizeMd5Checksum(null)).toBeNull();
  });

  it("identifies binary files that need metadata backfill while skipping Google Docs and folders", () => {
    expect(
      needsMetadataBackfill({
        id: "1",
        mimeType: "application/pdf",
        size: "1234",
        md5Checksum: null,
      }),
    ).toBe(true);
    expect(
      needsMetadataBackfill({
        id: "2",
        mimeType: "image/png",
        size: null,
        md5Checksum: "d41d8cd98f00b204e9800998ecf8427e",
      }),
    ).toBe(true);
    expect(
      needsMetadataBackfill({
        id: "3",
        mimeType: "application/pdf",
        size: "5000",
        md5Checksum: "d41d8cd98f00b204e9800998ecf8427e",
      }),
    ).toBe(false);
    expect(
      needsMetadataBackfill({
        id: "4",
        mimeType: "application/vnd.google-apps.document",
        size: "4000",
        md5Checksum: null,
      }),
    ).toBe(false);
    expect(
      needsMetadataBackfill({
        id: "5",
        mimeType: "application/vnd.google-apps.folder",
      }),
    ).toBe(false);
  });

  it("merges backfill metadata without erasing known values", () => {
    const merged = mergeDriveMetadata(
      {
        id: "img1",
        name: "diagram.png",
        mimeType: "image/png",
        createdTime: "2026-01-01T00:00:00Z",
        modifiedTime: null,
        size: null,
        md5Checksum: null,
      },
      {
        id: "img1",
        mimeType: "image/png",
        modifiedTime: "2026-02-01T00:00:00Z",
        size: "39649",
        md5Checksum: "EA99A5EEC8F1E54DB93AE99204D2CEA1",
      },
    );
    expect(merged.size).toBe(39649);
    expect(parseByteSize(merged.size)).toBe(39649);
    expect(merged.md5Checksum).toBe("ea99a5eec8f1e54db93ae99204d2cea1");
    expect(merged.createdTime).toBe("2026-01-01T00:00:00Z");
    expect(merged.modifiedTime).toBe("2026-02-01T00:00:00Z");
  });

  it("summarizes binary MD5 coverage separately from native Google Workspace docs", () => {
    expect(isGoogleWorkspaceFile("application/vnd.google-apps.document")).toBe(true);
    expect(isGoogleWorkspaceFile("application/vnd.google-apps.folder")).toBe(false);
    expect(isGoogleWorkspaceFile("image/png")).toBe(false);

    const stats = summarizeMd5Coverage([
      { mimeType: "application/pdf", size: 100, md5Checksum: "d41d8cd98f00b204e9800998ecf8427e" },
      { mimeType: "image/png", size: 200, md5Checksum: "ea99a5eec8f1e54db93ae99204d2cea1" },
      { mimeType: "application/pdf", size: null, md5Checksum: null },
      { mimeType: "application/vnd.google-apps.document", size: 500, md5Checksum: null },
    ]);
    expect(stats).toEqual({
      totalFiles: 4,
      binaryFiles: 3,
      binaryWithMd5: 2,
      binaryMissingMd5: 1,
      workspaceFiles: 1,
      missingSize: 1,
      binaryCoveragePct: 66.67,
    });
  });
});

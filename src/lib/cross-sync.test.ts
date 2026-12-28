import { describe, expect, it } from "vitest";
import {
  LOCAL_MD5_FILENAME,
  SYNC_LOG_FILENAME,
  buildDatedLocalMd5Filename,
  buildDatedManifestFilename,
  buildDatedSyncLogFilename,
  computeCrossSyncDiff,
  computeSyncTargetPath,
  formatSyncArtifactTimestamp,
  formatSyncLogText,
  isSyncSystemPath,
  resolveLambdaPrepBase,
  type LocalFileMd5Record,
} from "./cross-sync";
import { SYNC_MANIFEST_FILENAME, type SyncFileEntry } from "./resource-sync";

function makeDriveFile(
  id: string,
  name: string,
  folderPath: string,
  md5Checksum: string | null,
  size: number | null = 1000,
): SyncFileEntry {
  return {
    id,
    name,
    folderPath,
    relativePath: `${folderPath}/${name}`,
    source: "community",
    md5Checksum,
    size,
    mimeType: "application/pdf",
    createdTime: null,
    modifiedTime: null,
    driveUrl: `https://drive.google.com/file/d/${id}/view`,
  };
}

function makeLocalFile(
  relativePath: string,
  md5: string,
  size = 1000,
): LocalFileMd5Record {
  const idx = relativePath.lastIndexOf("/");
  const folderPath = idx === -1 ? "" : relativePath.slice(0, idx);
  const name = idx === -1 ? relativePath : relativePath.slice(idx + 1);
  return {
    relativePath,
    baseRelativePath: relativePath,
    folderPath,
    name,
    size,
    lastModified: 1700000000000,
    md5,
  };
}

describe("cross-sync helpers", () => {
  it("places md5-index.json and sync-log.txt inside the Lambda Prep folder alongside ICSE and ISC", () => {
    // Admin picked the Lambda Prep folder directly (contains ICSE/ISC).
    const direct = resolveLambdaPrepBase({
      localRootName: "Jivaansh",
      driveRootName: "Lambda Prep",
      localTopLevelDirs: ["ICSE", "ISC"],
    });
    expect(direct.metaSubdirSegments).toEqual([]);
    expect(direct.stripPrefix).toBe("Lambda Prep");

    const targetDirect = computeSyncTargetPath(
      makeDriveFile("f1", "Maths.pdf", "Lambda Prep/ICSE/10", "a".repeat(32)),
      direct.stripPrefix,
    );
    expect(targetDirect.relativePath).toBe("ICSE/10/Maths.pdf");

    // Admin picked a parent directory containing "Lambda Prep/".
    const parent = resolveLambdaPrepBase({
      localRootName: "Backups",
      driveRootName: "Lambda Prep",
      localTopLevelDirs: ["Lambda Prep", "OtherStuff"],
    });
    expect(parent.metaSubdirSegments).toEqual(["Lambda Prep"]);
    expect(parent.stripPrefix).toBeNull();
    expect(parent.displayLabel).toBe("Backups/Lambda Prep");
  });

  it("classifies unchanged, missing, changed MD5, size mismatch, and extra local files cleanly", () => {
    const driveFiles = [
      makeDriveFile("1", "Same.pdf", "Lambda Prep/ICSE/10", "1".repeat(32), 100),
      makeDriveFile("2", "Updated.pdf", "Lambda Prep/ICSE/10", "2".repeat(32), 200),
      makeDriveFile("3", "BrandNew.pdf", "Lambda Prep/ISC/12", "3".repeat(32), 300),
      makeDriveFile("4", "NoHashChanged.pdf", "Lambda Prep/ISC/12", null, 500),
    ];

    const localFiles = [
      makeLocalFile("ICSE/10/Same.pdf", "1".repeat(32), 100),
      makeLocalFile("ICSE/10/Updated.pdf", "f".repeat(32), 195),
      makeLocalFile("ISC/12/NoHashChanged.pdf", "e".repeat(32), 450),
      makeLocalFile("ICSE/10/StaleOld.pdf", "9".repeat(32), 80),
      // System files must never be flagged as extra.
      makeLocalFile(SYNC_MANIFEST_FILENAME, "0".repeat(32), 50),
      makeLocalFile(LOCAL_MD5_FILENAME, "0".repeat(32), 50),
      makeLocalFile(SYNC_LOG_FILENAME, "0".repeat(32), 50),
      makeLocalFile(".DS_Store", "0".repeat(32), 10),
      // File outside scoped folder prefixes must not be removed.
      makeLocalFile("Personal/Notes.pdf", "8".repeat(32), 99),
    ];

    const diff = computeCrossSyncDiff({
      driveFiles,
      localFiles,
      stripPrefix: "Lambda Prep",
      driveRootName: "Lambda Prep",
      syncBasePath: "Jivaansh",
      scopedFolderPrefixes: ["ICSE", "ISC"],
    });

    expect(diff.unchanged.map((x) => x.relativePath)).toEqual(["ICSE/10/Same.pdf"]);
    expect(diff.toDownload.map((x) => x.relativePath)).toEqual(["ISC/12/BrandNew.pdf"]);
    expect(diff.toReplace.map((x) => [x.relativePath, x.reason])).toEqual([
      ["ICSE/10/Updated.pdf", "md5-mismatch"],
      ["ISC/12/NoHashChanged.pdf", "size-mismatch"],
    ]);
    expect(diff.extraLocal.map((x) => x.relativePath)).toEqual(["ICSE/10/StaleOld.pdf"]);
    expect(diff.stats.downloadBytes).toBe(300);
    expect(diff.stats.replaceBytes).toBe(700);
    expect(diff.stats.extraBytes).toBe(80);
  });

  it("formats exportable sync log text chronologically with metadata header", () => {
    const text = formatSyncLogText(
      [
        { ts: "19:00:02", level: "ok", message: "Done" },
        { ts: "19:00:01", level: "info", message: "Start" },
      ],
      {
        rootName: "Jivaansh",
        basePath: "Jivaansh/Lambda Prep",
        startedAt: "2026-12-28T19:00:01Z",
      },
    );
    expect(text).toContain("Lambda Prep — Sync Log");
    expect(text).toContain("Lambda Prep folder: Jivaansh/Lambda Prep");
    expect(text.indexOf("[19:00:01]")).toBeLessThan(text.indexOf("[19:00:02]"));
  });

  it("formats dated sync artifacts, excludes sync/ files, enforces scopeMode none, and scopes extra sources inside parent subdir", () => {
    const stamp = formatSyncArtifactTimestamp(new Date(2026, 11, 28, 6, 33, 29));
    expect(stamp).toBe("2026-12-28_06-33-29");
    expect(buildDatedManifestFilename(stamp)).toBe("md5-index-2026-12-28_06-33-29.json");
    expect(buildDatedLocalMd5Filename(stamp)).toBe("local-md5-index-2026-12-28_06-33-29.json");
    expect(buildDatedSyncLogFilename(stamp)).toBe("sync-log-2026-12-28_06-33-29.txt");

    expect(isSyncSystemPath(`sync/${buildDatedManifestFilename(stamp)}`)).toBe(true);
    expect(isSyncSystemPath(`Lambda Prep/sync/${buildDatedSyncLogFilename(stamp)}`, "Lambda Prep")).toBe(true);
    expect(isSyncSystemPath("ICSE/10/Physics.pdf", "Lambda Prep")).toBe(false);

    const extraEntry: SyncFileEntry = {
      ...makeDriveFile("ex1", "Formulae.pdf", "Extra Sources/Ref", "7".repeat(32), 250),
      source: "extra",
    };
    const extraTarget = computeSyncTargetPath(extraEntry, null, "Lambda Prep");
    expect(extraTarget.relativePath).toBe("Lambda Prep/Extra Sources/Ref/Formulae.pdf");

    const localFiles = [
      makeLocalFile("Lambda Prep/Extra Sources/Ref/Formulae.pdf", "7".repeat(32), 250),
      makeLocalFile(`Lambda Prep/sync/${buildDatedManifestFilename(stamp)}`, "0".repeat(32), 100),
      makeLocalFile("Lambda Prep/ICSE/10/KeepWhenUnloaded.pdf", "5".repeat(32), 500),
    ];

    // scopeMode: "none" must flag ZERO extra files even when local files aren't matched.
    const safeDiff = computeCrossSyncDiff({
      driveFiles: [extraEntry],
      localFiles,
      stripPrefix: null,
      driveRootName: "Lambda Prep",
      syncBasePath: "Backups/Lambda Prep",
      scopedFolderPrefixes: [],
      scopeMode: "none",
      metaSubdirPrefix: "Lambda Prep",
    });
    expect(safeDiff.unchanged.map((x) => x.relativePath)).toEqual([
      "Lambda Prep/Extra Sources/Ref/Formulae.pdf",
    ]);
    expect(safeDiff.extraLocal).toHaveLength(0);
    // Dated artifacts inside sync/ are excluded from totalLocalFiles too.
    expect(safeDiff.stats.totalLocalFiles).toBe(2);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  applyLiveChildrenToDriveNode,
  buildFolderTreeFromFiles,
  buildMd5Manifest,
  collectLiveDriveFiles,
  collectUnloadedLiveDriveFolderIds,
  computeMd5Audit,
  computeSafeScopedPrefixes,
  createRootLiveDriveNode,
  createTokenBucketLimiter,
  extractDriveFolderId,
  getFolderSelectionState,
  liveDriveNodeToSyncFolderNode,
  selectFilesForSync,
  toggleFolderSubtree,
  type SyncFileEntry,
} from "./resource-sync";
import {
  ADMIN_SYNC_DOWNLOAD_ENDPOINT,
  buildSyncFileDownloadUrl,
  createProgressEmitter,
  getSyncArtifactSubdirSegments,
} from "./browser-folder-sync";
import { remapRelativeFolderForBase } from "./cross-sync";

function makeFile(overrides: Partial<SyncFileEntry> & { id: string; name: string; folderPath: string }): SyncFileEntry {
  return {
    relativePath: `${overrides.folderPath}/${overrides.name}`,
    source: "community",
    md5Checksum: null,
    size: 1024,
    mimeType: "application/pdf",
    createdTime: "2026-01-01T00:00:00Z",
    modifiedTime: "2026-01-02T00:00:00Z",
    driveUrl: `https://drive.google.com/file/d/${overrides.id}/view`,
    ...overrides,
  };
}

describe("resource-sync pure helpers", () => {
  it("extracts Google Drive folder IDs from raw IDs and common Drive URLs", () => {
    expect(extractDriveFolderId("1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc")).toBe(
      "1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc",
    );
    expect(
      extractDriveFolderId(
        "https://drive.google.com/drive/u/0/folders/1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc?usp=sharing",
      ),
    ).toBe("1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc");
    expect(
      extractDriveFolderId("https://drive.google.com/open?id=1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc"),
    ).toBe("1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc");
    expect(extractDriveFolderId("https://example.com/drive/folders/1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc")).toBeNull();
    expect(extractDriveFolderId("not valid")).toBeNull();
  });

  it("builds nested selectable folder trees and computes checked/indeterminate/unchecked states", () => {
    const files: SyncFileEntry[] = [
      makeFile({
        id: "f1",
        name: "a.pdf",
        folderPath: "Community Resources/ICSE Class 10/Chemistry/General",
        md5Checksum: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        size: 1000,
      }),
      makeFile({
        id: "f2",
        name: "b.pdf",
        folderPath: "Community Resources/ICSE Class 10/Physics/PYQs",
        md5Checksum: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        size: 2000,
      }),
    ];
    const tree = buildFolderTreeFromFiles(files);
    expect(tree).toHaveLength(1);
    const root = tree[0]!;
    expect(root.fileCount).toBe(2);
    expect(root.md5Count).toBe(2);
    expect(root.totalBytes).toBe(3000);

    const allChecked = toggleFolderSubtree(new Set(), root, true);
    expect(getFolderSelectionState(allChecked, root)).toBe("checked");

    const chemNode = root.children[0]!.children[0]!;
    const partial = toggleFolderSubtree(allChecked, chemNode, false);
    expect(getFolderSelectionState(partial, root)).toBe("indeterminate");
    expect(getFolderSelectionState(partial, chemNode)).toBe("unchecked");
  });

  it("deduplicates files by Drive ID and MD5 when merging extra Drive subfolder links", () => {
    const dupMd5 = "cccccccccccccccccccccccccccccccc";
    const baseFiles: SyncFileEntry[] = [
      makeFile({
        id: "orig_1",
        name: "Notes.pdf",
        folderPath: "Community/ICSE 10/Chemistry",
        md5Checksum: dupMd5,
        size: 5000,
      }),
    ];
    const tree = buildFolderTreeFromFiles(baseFiles);
    const selected = toggleFolderSubtree(new Set(), tree[0]!, true);
    selected.add("Community/ICSE 10/Extra");

    const result = selectFilesForSync({
      tree,
      selectedFolderPaths: selected,
      dedupeByMd5: true,
      extraSources: [
        {
          id: "ext_1",
          label: "Shared Extra",
          driveInput: "1AbcdefghijKLMN",
          folderId: "1AbcdefghijKLMN",
          targetSubfolderPath: "Community/ICSE 10/Extra",
          addedAt: "2026-01-01T00:00:00Z",
          files: [
            makeFile({
              id: "orig_1",
              name: "Notes.pdf",
              folderPath: "Community/ICSE 10/Extra",
              md5Checksum: dupMd5,
              source: "extra",
            }),
            makeFile({
              id: "copy_2",
              name: "Notes Copy.pdf",
              folderPath: "Community/ICSE 10/Extra",
              md5Checksum: dupMd5,
              size: 5000,
              source: "extra",
            }),
            makeFile({
              id: "unique_3",
              name: "Fresh.pdf",
              folderPath: "Community/ICSE 10/Extra",
              md5Checksum: "dddddddddddddddddddddddddddddddd",
              size: 2048,
              source: "extra",
            }),
            makeFile({
              id: "gdoc_4",
              name: "INDEX",
              folderPath: "Community/ICSE 10/Extra",
              mimeType: "application/vnd.google-apps.document",
              source: "extra",
            }),
          ],
        },
      ],
    });

    expect(result.files.map((f) => f.id)).toEqual(["orig_1", "unique_3"]);
    expect(result.skippedDuplicateIds).toBe(1);
    expect(result.skippedDuplicateMd5).toBe(1);
    expect(result.skippedGoogleApps).toBe(1);
  });

  it("computes MD5 coverage, missing files, duplicate groups, and builds md5-index.json manifest", () => {
    const files: SyncFileEntry[] = [
      makeFile({
        id: "1",
        name: "a.pdf",
        folderPath: "A",
        md5Checksum: "11111111111111111111111111111111",
        size: 1000,
      }),
      makeFile({
        id: "2",
        name: "a-dup.pdf",
        folderPath: "B",
        md5Checksum: "11111111111111111111111111111111",
        size: 1000,
      }),
      makeFile({
        id: "3",
        name: "missing.pdf",
        folderPath: "C",
        md5Checksum: null,
        size: 2000,
      }),
      makeFile({
        id: "4",
        name: "Doc",
        folderPath: "D",
        mimeType: "application/vnd.google-apps.document",
        md5Checksum: null,
        size: null,
      }),
    ];

    const audit = computeMd5Audit(files);
    expect(audit.totalFiles).toBe(4);
    expect(audit.binaryFiles).toBe(3);
    expect(audit.withMd5).toBe(2);
    expect(audit.missingMd5).toBe(1);
    expect(audit.skippedGoogleApps).toBe(1);
    expect(audit.duplicateGroups).toHaveLength(1);
    expect(audit.duplicateExtraCopies).toBe(1);
    expect(audit.wastedBytes).toBe(1000);

    const manifest = buildMd5Manifest({
      files,
      rootFolderName: "LambdaPrep",
    });
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.rootFolderName).toBe("LambdaPrep");
    expect(manifest.summary.withMd5).toBe(2);
    expect(manifest.files[0]?.driveUrl).toContain("drive.google.com/file/d/");
  });

  it("token-bucket limiter passes immediately when speed cap is unlimited (0)", async () => {
    const consume = createTokenBucketLimiter(() => 0);
    const start = Date.now();
    await consume(10_000_000);
    expect(Date.now() - start).toBeLessThan(100);
  });

  it("mirrors live Google Drive folders, preserves loaded subtrees on refresh, and rebases renamed paths", () => {
    const root0 = createRootLiveDriveNode("drive_root", "Lambda Prep Drive", [
      {
        id: "folder_icse",
        name: "ICSE Class 10",
        mimeType: "application/vnd.google-apps.folder",
        isFolder: true,
        size: null,
        md5Checksum: null,
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/drive/folders/folder_icse",
      },
      {
        id: "file_root_readme",
        name: "README.pdf",
        mimeType: "application/pdf",
        isFolder: false,
        size: 512,
        md5Checksum: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/file/d/file_root_readme/view",
      },
    ]);

    expect(root0.loaded).toBe(true);
    expect(root0.fullyLoaded).toBe(false);
    expect(root0.fileCount).toBe(1);
    expect(collectUnloadedLiveDriveFolderIds(root0)).toEqual(["folder_icse"]);

    const root1 = applyLiveChildrenToDriveNode(root0, "folder_icse", [
      {
        id: "file_math",
        name: "Maths Prelim.pdf",
        mimeType: "application/pdf",
        isFolder: false,
        size: 2048,
        md5Checksum: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/file/d/file_math/view",
      },
    ]);

    expect(root1.fullyLoaded).toBe(true);
    expect(root1.fileCount).toBe(2);
    expect(root1.md5Count).toBe(2);
    expect(root1.totalBytes).toBe(2560);
    expect(collectLiveDriveFiles(root1).map((f) => f.relativePath)).toEqual([
      "Lambda Prep Drive/README.pdf",
      "Lambda Prep Drive/ICSE Class 10/Maths Prelim.pdf",
    ]);

    // Refreshing root with a renamed folder preserves already-loaded children and rebases paths.
    const root2 = applyLiveChildrenToDriveNode(root1, "drive_root", [
      {
        id: "folder_icse",
        name: "ICSE 10 Boards",
        mimeType: "application/vnd.google-apps.folder",
        isFolder: true,
        size: null,
        md5Checksum: null,
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/drive/folders/folder_icse",
      },
    ]);

    expect(root2.fullyLoaded).toBe(true);
    expect(root2.children[0]?.name).toBe("ICSE 10 Boards");
    expect(root2.children[0]?.files[0]?.relativePath).toBe("Lambda Prep Drive/ICSE 10 Boards/Maths Prelim.pdf");

    const syncNode = liveDriveNodeToSyncFolderNode(root2);
    expect(syncNode.fileCount).toBe(1);
    expect(syncNode.children[0]?.name).toBe("ICSE 10 Boards");
  });

  it("routes all admin sync download URLs through the passcode-gated live Drive proxy", () => {
    const validMd5 = "0123456789ABCDEF0123456789abcdef";
    for (const source of ["community", "cisce", "extra"] as const) {
      const url = buildSyncFileDownloadUrl(
        makeFile({
          id: "1AbcDefGhiJklMnoPqr",
          name: "Waste Management - 2026-12-13 09-22-59.pdf",
          folderPath: "Lambda Prep Drive/Submissions",
          source,
          md5Checksum: validMd5,
        }),
      );
      expect(url).toBe(
        `${ADMIN_SYNC_DOWNLOAD_ENDPOINT}?id=1AbcDefGhiJklMnoPqr&v=${validMd5.toLowerCase()}`,
      );
    }

    const withoutMd5 = buildSyncFileDownloadUrl(
      makeFile({
        id: "1AbcDefGhiJklMnoPqr",
        name: "Biology_2027.pdf",
        folderPath: "Lambda Prep Drive/Biology",
        source: "community",
        md5Checksum: "invalid",
      }),
    );
    expect(withoutMd5).toBe(`${ADMIN_SYNC_DOWNLOAD_ENDPOINT}?id=1AbcDefGhiJklMnoPqr`);
  });

  it("does not silently include unselected Extra Drive sources when selectedFolderPaths is empty", () => {
    const res = selectFilesForSync({
      tree: [],
      selectedFolderPaths: new Set(),
      extraSources: [
        {
          id: "ext_1",
          label: "Shared Extra",
          driveInput: "1AbcdefghijKLMN",
          folderId: "1AbcdefghijKLMN",
          targetSubfolderPath: "Extra Sources/Shared Extra",
          addedAt: "2026-01-01T00:00:00Z",
          files: [
            makeFile({
              id: "ex_1",
              name: "Notes.pdf",
              folderPath: "Extra Sources/Shared Extra",
              source: "extra",
            }),
          ],
        },
      ],
    });
    expect(res.files).toHaveLength(0);
  });

  it("computes explicit safe cleanup scopes for unloaded, partial, and fully-loaded trees", () => {
    const unloadedRoot = createRootLiveDriveNode("drive_root", "Lambda Prep", [
      {
        id: "f_icse",
        name: "ICSE",
        mimeType: "application/vnd.google-apps.folder",
        isFolder: true,
        size: null,
        md5Checksum: null,
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/drive/folders/f_icse",
      },
      {
        id: "f_isc",
        name: "ISC",
        mimeType: "application/vnd.google-apps.folder",
        isFolder: true,
        size: null,
        md5Checksum: null,
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/drive/folders/f_isc",
      },
    ]);

    // Selecting unloaded ICSE must return mode: "none" (never treat disk as all extra).
    const unloadedPlan = computeSafeScopedPrefixes({
      driveRoot: unloadedRoot,
      selectedPaths: new Set(["Lambda Prep/ICSE"]),
      stripPrefix: "Lambda Prep",
      metaSubdirSegments: [],
      remapFolder: remapRelativeFolderForBase,
    });
    expect(unloadedPlan).toEqual({ mode: "none", prefixes: [] });

    // Load ICSE completely while keeping ISC unloaded -> scopes strictly to "ICSE".
    const partialRoot = applyLiveChildrenToDriveNode(unloadedRoot, "f_icse", [
      {
        id: "p1",
        name: "Physics.pdf",
        mimeType: "application/pdf",
        isFolder: false,
        size: 100,
        md5Checksum: "a".repeat(32),
        createdTime: null,
        modifiedTime: null,
        driveUrl: "https://drive.google.com/file/d/p1/view",
      },
    ]);
    const partialPlan = computeSafeScopedPrefixes({
      driveRoot: partialRoot,
      selectedPaths: new Set(["Lambda Prep/ICSE"]),
      stripPrefix: "Lambda Prep",
      metaSubdirSegments: [],
      remapFolder: remapRelativeFolderForBase,
    });
    expect(partialPlan).toEqual({ mode: "prefixes", prefixes: ["ICSE"] });

    // Full root loaded & selected at direct base -> mode: "all".
    const fullRoot = applyLiveChildrenToDriveNode(partialRoot, "f_isc", []);
    const fullAllPlan = computeSafeScopedPrefixes({
      driveRoot: fullRoot,
      selectedPaths: new Set(["Lambda Prep", "Lambda Prep/ICSE", "Lambda Prep/ISC"]),
      stripPrefix: "Lambda Prep",
      metaSubdirSegments: [],
      remapFolder: remapRelativeFolderForBase,
    });
    expect(fullAllPlan).toEqual({ mode: "all", prefixes: [] });

    // Full root inside parent subdir -> scoped strictly to "Lambda Prep".
    const parentSubdirPlan = computeSafeScopedPrefixes({
      driveRoot: fullRoot,
      selectedPaths: new Set(["Lambda Prep", "Lambda Prep/ICSE", "Lambda Prep/ISC"]),
      stripPrefix: null,
      metaSubdirSegments: ["Lambda Prep"],
      remapFolder: remapRelativeFolderForBase,
    });
    expect(parentSubdirPlan).toEqual({ mode: "prefixes", prefixes: ["Lambda Prep"] });

    expect(getSyncArtifactSubdirSegments([])).toEqual(["sync"]);
    expect(getSyncArtifactSubdirSegments(["Lambda Prep"])).toEqual(["Lambda Prep", "sync"]);
  });

  it("flushes throttled progress updates via trailing timer instead of dropping them", () => {
    vi.useFakeTimers();
    try {
      const emissions: number[] = [];
      let state = 0;
      const emitter = createProgressEmitter(() => {
        emissions.push(state);
      }, 100);

      // Leading emit fires immediately.
      state = 1;
      emitter.emit();
      expect(emissions).toEqual([1]);

      // Rapid updates inside the 100ms window must NOT be dropped.
      state = 2;
      emitter.emit();
      state = 3;
      emitter.emit();
      expect(emissions).toEqual([1]);

      vi.advanceTimersByTime(99);
      expect(emissions).toEqual([1]);

      vi.advanceTimersByTime(1);
      expect(emissions).toEqual([1, 3]);

      // Force emit flushes immediately and cancels any pending trailing timer.
      state = 4;
      emitter.emit();
      state = 5;
      emitter.emit(true);
      expect(emissions).toEqual([1, 3, 5]);

      vi.advanceTimersByTime(200);
      expect(emissions).toEqual([1, 3, 5]);

      // Dispose cancels a pending trailing emit inside the window and ignores later emits.
      state = 6;
      emitter.emit(true);
      expect(emissions).toEqual([1, 3, 5, 6]);
      state = 7;
      emitter.emit();
      emitter.dispose();
      vi.advanceTimersByTime(200);
      expect(emissions).toEqual([1, 3, 5, 6]);
      state = 8;
      emitter.emit(true);
      expect(emissions).toEqual([1, 3, 5, 6]);
    } finally {
      vi.useRealTimers();
    }
  });
});

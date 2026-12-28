import { describe, expect, it } from "vitest";
import {
  buildFolderTreeFromFiles,
  buildMd5Manifest,
  computeMd5Audit,
  createTokenBucketLimiter,
  extractDriveFolderId,
  getFolderSelectionState,
  selectFilesForSync,
  toggleFolderSubtree,
  type SyncFileEntry,
} from "./resource-sync";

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
});

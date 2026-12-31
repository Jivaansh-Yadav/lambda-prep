import { describe, expect, it } from "vitest";
import {
  buildAltFingerprint,
  getCatalogDuplicateSummary,
  getCatalogMd5Coverage,
  resolveDuplicateFiles,
  resolveFileByMd5,
} from "./resource-lookup-server";
import { buildResourceShareUrl, findItemInSubjectByMd5 } from "./resources-data";

describe("getCatalogMd5Coverage", () => {
  it("reports real MD5 checksum counts, excludes Google Docs, and supports O(1) MD5 lookup", async () => {
    const coverage = await getCatalogMd5Coverage();
    expect(coverage.total).toBeGreaterThan(0);
    expect(coverage.withMd5 + coverage.missingMd5).toBe(coverage.total);
    expect(coverage.skippedGoogleApps).toBeGreaterThan(0);
    expect(coverage.percent).toBeGreaterThanOrEqual(0);
    expect(coverage.percent).toBeLessThanOrEqual(100);
    expect(coverage.datasets.length).toBeGreaterThan(0);
    const sum = coverage.datasets.reduce((acc, d) => acc + d.total, 0);
    expect(sum).toBe(coverage.total);

    // Invalid MD5 returns null
    expect(await resolveFileByMd5("not-an-md5")).toBeNull();
  });

  it("builds deterministic alternate fingerprints for non-MD5 files and summarizes duplicates", async () => {
    const fp1 = buildAltFingerprint({
      source: "community",
      classSlug: "icse-10",
      name: "  Physics   Notes ",
      mimeType: "application/vnd.google-apps.document",
      size: null,
    });
    const fp2 = buildAltFingerprint({
      source: "community",
      classSlug: "icse-10",
      name: "physics notes",
      mimeType: "application/vnd.google-apps.document",
      size: 0,
    });
    expect(fp1).toBe("alt:community:icse-10:physics notes:application/vnd.google-apps.document:");
    expect(fp1).toBe(fp2);

    const summary = await getCatalogDuplicateSummary();
    expect(summary.duplicateGroups).toBeGreaterThanOrEqual(0);
    expect(summary.altKeyCount).toBeLessThanOrEqual(summary.nonMd5Count);

    const unknown = await resolveDuplicateFiles("nonexistent-drive-id-xyz");
    expect(unknown.keySource).toBe("file_id");
    expect(unknown.duplicates).toEqual([]);
  });

  it("builds canonical ?md5= share URLs and falls back to ?file= when MD5 is absent", () => {
    const md5 = "d41d8cd98f00b204e9800998ecf8427e";
    expect(
      buildResourceShareUrl({
        origin: "https://lambdaprep.example",
        sourcePath: "/resources/community",
        classSlug: "icse-10",
        subject: "Physics",
        item: { id: "drive123456", md5Checksum: md5.toUpperCase() },
      })
    ).toBe(`https://lambdaprep.example/resources/community?class=icse-10&subject=Physics&md5=${md5}`);

    expect(
      buildResourceShareUrl({
        origin: "https://lambdaprep.example",
        sourcePath: "/resources/community",
        classSlug: "icse-10",
        subject: "Physics",
        item: { id: "doc12345678", md5Checksum: null },
      })
    ).toBe("https://lambdaprep.example/resources/community?class=icse-10&subject=Physics&file=doc12345678");

    const found = findItemInSubjectByMd5(
      [{ id: "drive123456", name: "Sample.pdf", group: "General", md5Checksum: md5 }],
      undefined,
      md5
    );
    expect(found?.item.id).toBe("drive123456");
  });
});

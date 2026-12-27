import { describe, expect, it } from "vitest";
import { getCatalogMd5Coverage } from "./resource-lookup-server";

describe("getCatalogMd5Coverage", () => {
  it("reports real MD5 checksum counts and surfaces datasets missing checksums", async () => {
    const coverage = await getCatalogMd5Coverage();
    expect(coverage.total).toBeGreaterThan(0);
    expect(coverage.withMd5 + coverage.missingMd5).toBe(coverage.total);
    expect(coverage.percent).toBeGreaterThanOrEqual(0);
    expect(coverage.percent).toBeLessThanOrEqual(100);
    expect(coverage.datasets.length).toBeGreaterThan(0);
    const sum = coverage.datasets.reduce((acc, d) => acc + d.total, 0);
    expect(sum).toBe(coverage.total);
  });
});

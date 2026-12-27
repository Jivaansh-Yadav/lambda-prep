import { describe, expect, it } from "vitest";
import {
  RESOURCE_DOWNLOAD_ENDPOINT,
  TOOLBAR_IDLE_HIDE_MS,
  TOOLBAR_LEAVE_HIDE_MS,
  buildContentDisposition,
  buildContentDispositionAttachment,
  buildDriveDownloadUpstreamUrl,
  buildResourceDownloadUrl,
  extractDriveConfirmToken,
  inferDownloadContentType,
  isValidDriveFileId,
  isValidMd5Checksum,
  normalizeMd5Checksum,
  sanitizeDownloadFilename,
} from "./download-url";

describe("download-url helpers", () => {
  it("validates Google Drive file ids strictly", () => {
    expect(isValidDriveFileId("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh")).toBe(true);
    expect(isValidDriveFileId("abc_def-123456")).toBe(true);
    expect(isValidDriveFileId("short")).toBe(false);
    expect(isValidDriveFileId("../etc/passwd")).toBe(false);
    expect(isValidDriveFileId("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh?foo=bar")).toBe(false);
  });

  it("builds same-origin download URLs so Android does not hijack to Drive app", () => {
    const url = buildResourceDownloadUrl("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh");
    expect(url).toBe(`${RESOURCE_DOWNLOAD_ENDPOINT}?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh`);
    expect(url.startsWith("/")).toBe(true);
    expect(url).not.toContain("drive.google.com");

    const inlineUrl = buildResourceDownloadUrl("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh", "inline");
    expect(inlineUrl).toBe(`${RESOURCE_DOWNLOAD_ENDPOINT}?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&mode=inline`);

    const md5 = "D41D8CD98F00B204E9800998ECF8427E";
    expect(isValidMd5Checksum(md5)).toBe(true);
    expect(normalizeMd5Checksum(md5)).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(isValidMd5Checksum("short")).toBe(false);
    expect(
      buildResourceDownloadUrl("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh", "inline", md5),
    ).toBe(
      `${RESOURCE_DOWNLOAD_ENDPOINT}?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&mode=inline&v=d41d8cd98f00b204e9800998ecf8427e`,
    );
    expect(
      buildResourceDownloadUrl("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh", "inline", "invalid!"),
    ).toBe(`${RESOURCE_DOWNLOAD_ENDPOINT}?id=10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh&mode=inline`);
  });

  it("builds upstream drive.usercontent.google.com download URLs", () => {
    const url = new URL(buildDriveDownloadUpstreamUrl("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh"));
    expect(url.hostname).toBe("drive.usercontent.google.com");
    expect(url.pathname).toBe("/download");
    expect(url.searchParams.get("id")).toBe("10t2FDtiAyxHVfqT0Mz849f3F3NMQOHWh");
    expect(url.searchParams.get("export")).toBe("download");
    expect(url.searchParams.get("confirm")).toBe("t");
  });

  it("sanitizes filenames and emits safe RFC 5987 Content-Disposition headers", () => {
    expect(sanitizeDownloadFilename('Physics\r\n"2026"/Set:1?.pdf')).toBe("Physics_2026_Set_1_.pdf");
    expect(sanitizeDownloadFilename("   ")).toBe("resource.pdf");
    const header = buildContentDispositionAttachment("ICSE Physics — 2026.pdf");
    expect(header).toContain('attachment; filename="ICSE Physics _ 2026.pdf"');
    expect(header).toContain("filename*=UTF-8''ICSE%20Physics%20%E2%80%94%202026.pdf");

    const inlineHeader = buildContentDisposition("ICSE Physics.pdf", "inline");
    expect(inlineHeader).toBe('inline; filename="ICSE Physics.pdf"; filename*=UTF-8\'\'ICSE%20Physics.pdf');
  });

  it("infers application/pdf when Drive responds with application/octet-stream", () => {
    expect(inferDownloadContentType("paper.pdf", "application/octet-stream")).toBe("application/pdf");
    expect(inferDownloadContentType("notes.png", null)).toBe("image/png");
    expect(inferDownloadContentType("doc.bin", "application/pdf; charset=binary")).toBe("application/pdf");
  });

  it("extracts confirm and uuid tokens from Drive interstitial HTML", () => {
    const html = `
      <form action="https://drive.usercontent.google.com/download">
        <input type="hidden" name="confirm" value="t" />
        <input type="hidden" name="uuid" value="a1b2c3-d4e5" />
      </form>
    `;
    expect(extractDriveConfirmToken(html)).toEqual({ confirm: "t", uuid: "a1b2c3-d4e5" });
    expect(extractDriveConfirmToken("<html>no tokens</html>")).toBeNull();
  });

  it("defines sane auto-hide timings matching Drive preview behavior", () => {
    expect(TOOLBAR_IDLE_HIDE_MS).toBeGreaterThanOrEqual(2000);
    expect(TOOLBAR_IDLE_HIDE_MS).toBeLessThanOrEqual(4000);
    expect(TOOLBAR_LEAVE_HIDE_MS).toBeGreaterThan(0);
    expect(TOOLBAR_LEAVE_HIDE_MS).toBeLessThan(TOOLBAR_IDLE_HIDE_MS);
  });
});

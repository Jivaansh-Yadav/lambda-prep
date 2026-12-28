import { describe, expect, it } from "vitest";
import {
  LINEARIZED_PAGE_CHUNK_BYTES,
  isLinearizedPdfHeader,
  parseLinearizedPdfHeader,
} from "./pdf-linearization";

function encode(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i);
  }
  return out;
}

describe("pdf-linearization", () => {
  it("parses valid ISO 32000-1 Annex F linearization dictionaries", () => {
    const header = encode(
      "%PDF-1.7\n%\xE2\xE3\xCF\xD3\n1 0 obj\n<< /Linearized 1 /L 72269171 /H [ 1024 4096 ] /O 4 /E 684000 /N 412 /T 72200000 >>\nendobj\n",
    );
    expect(isLinearizedPdfHeader(header)).toBe(true);
    expect(parseLinearizedPdfHeader(header)).toEqual({
      version: 1,
      fileLength: 72269171,
      hintOffset: 1024,
      hintLength: 4096,
      endOfFirstPage: 684000,
      pageCount: 412,
    });
    expect(LINEARIZED_PAGE_CHUNK_BYTES).toBe(256 * 1024);
  });

  it("handles float /Linearized version and partial fields", () => {
    const header = encode("%PDF-1.5\n1 0 obj\n<</Linearized 1.0/L 500000/E 120000>>\nendobj\n");
    expect(parseLinearizedPdfHeader(header)).toEqual({
      version: 1,
      fileLength: 500000,
      endOfFirstPage: 120000,
    });
  });

  it("returns null for unlinearized, empty, malformed, or late /Linearized markers", () => {
    expect(parseLinearizedPdfHeader(null)).toBeNull();
    expect(parseLinearizedPdfHeader(new Uint8Array(0))).toBeNull();
    expect(isLinearizedPdfHeader(encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"))).toBe(false);
    expect(isLinearizedPdfHeader(encode("%PDF-1.7\n/Linearized 1\n"))).toBe(false);
    expect(isLinearizedPdfHeader(encode("%PDF-1.7\n<< /Linearized 0 >>\n"))).toBe(false);

    // Token past 4096-byte Annex F header window must be ignored.
    const late = new Uint8Array(6000);
    late.fill(32);
    late.set(encode("%PDF-1.7\n"), 0);
    late.set(encode("<< /Linearized 1 /L 6000 >>"), 4500);
    expect(isLinearizedPdfHeader(late)).toBe(false);
  });
});

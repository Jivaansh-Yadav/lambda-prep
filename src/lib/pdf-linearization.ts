/**
 * Zero-dependency ISO 32000-1 Annex F PDF linearization header parser shared
 * between the Cloudflare/Express download proxy and the browser range transport.
 */

/** Tight page-level chunk size (256 KiB) used by PDF.js when streaming linearized PDFs. */
export const LINEARIZED_PAGE_CHUNK_BYTES = 256 * 1024;

/** ISO 32000-1 Annex F places the linearization dictionary within the opening bytes of the file. */
export const LINEARIZED_HEADER_SCAN_BYTES = 4096;

/** Upper bound (2 MiB) for the optional non-blocking `/E` Page 1 remainder warmup. */
export const LINEARIZED_FIRST_PAGE_WARMUP_MAX_BYTES = 2 * 1024 * 1024;

export interface LinearizedPdfInfo {
  /** Value of `/Linearized` (typically `1` or `1.0`). */
  version: number;
  /** `/L` — total file length in bytes. */
  fileLength?: number;
  /** `/E` — byte offset of the end of Page 1 (first page section). */
  endOfFirstPage?: number;
  /** `/N` — total number of pages in the document. */
  pageCount?: number;
  /** `/H` — primary hint stream `[offset, length]`. */
  hintOffset?: number;
  hintLength?: number;
}

function decodeAsciiPrefix(bytes: Uint8Array, maxBytes: number): string {
  const len = Math.min(bytes.byteLength, maxBytes);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function parsePositiveInt(match: RegExpExecArray | null): number | undefined {
  if (!match?.[1]) return undefined;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Parses an ISO 32000-1 Annex F linearization dictionary from the leading bytes
 * of a PDF buffer. Returns `null` for unlinearized, truncated, or non-PDF data.
 */
export function parseLinearizedPdfHeader(
  bytes: Uint8Array | null | undefined,
): LinearizedPdfInfo | null {
  if (!bytes || bytes.byteLength < 16) return null;

  const prefix = decodeAsciiPrefix(bytes, LINEARIZED_HEADER_SCAN_BYTES);
  const linearizedMatch = /\/Linearized\s+(\d+(?:\.\d+)?)\b/.exec(prefix);
  if (!linearizedMatch) return null;

  const version = Number.parseFloat(linearizedMatch[1]!);
  if (!Number.isFinite(version) || version <= 0) return null;

  // Ensure the token appears inside a PDF dictionary `<< ... >>`.
  const dictStart = prefix.lastIndexOf("<<", linearizedMatch.index);
  if (dictStart === -1) return null;
  const dictEnd = prefix.indexOf(">>", linearizedMatch.index);
  if (dictEnd === -1 || dictEnd <= linearizedMatch.index) return null;

  const dictBody = prefix.slice(dictStart + 2, dictEnd);
  const info: LinearizedPdfInfo = { version };

  const fileLength = parsePositiveInt(/\/L\s+(\d+)\b/.exec(dictBody));
  if (fileLength !== undefined) info.fileLength = fileLength;

  const endOfFirstPage = parsePositiveInt(/\/E\s+(\d+)\b/.exec(dictBody));
  if (endOfFirstPage !== undefined) info.endOfFirstPage = endOfFirstPage;

  const pageCount = parsePositiveInt(/\/N\s+(\d+)\b/.exec(dictBody));
  if (pageCount !== undefined) info.pageCount = pageCount;

  const hintMatch = /\/H\s*\[\s*(\d+)\s+(\d+)\s*\]/.exec(dictBody);
  if (hintMatch) {
    const hintOffset = Number.parseInt(hintMatch[1]!, 10);
    const hintLength = Number.parseInt(hintMatch[2]!, 10);
    if (
      Number.isFinite(hintOffset) &&
      Number.isFinite(hintLength) &&
      hintOffset > 0 &&
      hintLength > 0
    ) {
      info.hintOffset = hintOffset;
      info.hintLength = hintLength;
    }
  }

  return info;
}

/** Returns `true` if the leading bytes contain a valid `/Linearized` dictionary. */
export function isLinearizedPdfHeader(bytes: Uint8Array | null | undefined): boolean {
  return parseLinearizedPdfHeader(bytes) !== null;
}

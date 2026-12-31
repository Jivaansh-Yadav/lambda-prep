/**
 * Pure, client-safe routing, sanitization, Markdown, and preference helpers
 * for Lambda Prep's multi-format document readers (PDF, Image, DOCX, PPTX,
 * Spreadsheet, Text/Markdown, Google Workspace exports, and Legacy fallback).
 */

export type ReaderKind =
  | "pdf"
  | "image"
  | "docx"
  | "pptx"
  | "spreadsheet"
  | "text"
  | "legacy"
  | "unsupported";

export type DocxViewMode = "reader" | "page";
export type PptxViewMode = "outline" | "visual";

export const MOBILE_READER_BREAKPOINT_PX = 860;

export const MIME_DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MIME_DOC_LEGACY = "application/msword";
export const MIME_PPTX =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const MIME_PPT_LEGACY = "application/vnd.ms-powerpoint";
export const MIME_XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const MIME_XLS_LEGACY = "application/vnd.ms-excel";
export const MIME_GOOGLE_DOC = "application/vnd.google-apps.document";
export const MIME_GOOGLE_SLIDES = "application/vnd.google-apps.presentation";
export const MIME_GOOGLE_SHEETS = "application/vnd.google-apps.spreadsheet";

export const GOOGLE_EXPORT_TARGETS: Record<
  string,
  { mimeType: string; extension: string; readerKind: ReaderKind }
> = {
  [MIME_GOOGLE_DOC]: {
    mimeType: "application/pdf",
    extension: ".pdf",
    readerKind: "pdf",
  },
  [MIME_GOOGLE_SLIDES]: {
    mimeType: "application/pdf",
    extension: ".pdf",
    readerKind: "pdf",
  },
  [MIME_GOOGLE_SHEETS]: {
    mimeType: MIME_XLSX,
    extension: ".xlsx",
    readerKind: "spreadsheet",
  },
};

export function getGoogleWorkspaceExportTarget(
  mimeType?: string | null,
): { mimeType: string; extension: string; readerKind: ReaderKind } | null {
  if (!mimeType) return null;
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return GOOGLE_EXPORT_TARGETS[normalized] ?? null;
}

export function isGoogleWorkspaceExportableMime(mimeType?: string | null): boolean {
  return getGoogleWorkspaceExportTarget(mimeType) !== null;
}

function getLowerExtension(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  return match?.[1]?.toLowerCase() ?? "";
}

/**
 * Resolves which native reader should open a resource, checking MIME type
 * first (critical for extensionless Google Docs/Slides/Sheets) and falling
 * back to the filename extension.
 */
export function resolveReaderKind(
  name: string,
  mimeType?: string | null,
): ReaderKind {
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = getLowerExtension(name);

  // Google Workspace native files export directly to PDF or XLSX via our proxy.
  const googleTarget = getGoogleWorkspaceExportTarget(mime);
  if (googleTarget) return googleTarget.readerKind;

  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime === MIME_DOCX) return "docx";
  if (mime === MIME_PPTX) return "pptx";
  if (mime === MIME_XLSX || mime === "text/csv" || mime === "application/csv") {
    return "spreadsheet";
  }
  if (mime === MIME_DOC_LEGACY || mime === MIME_PPT_LEGACY) {
    return "legacy";
  }
  if (mime === MIME_XLS_LEGACY) {
    // SheetJS reads legacy BIFF `.xls` cleanly in the browser!
    return "spreadsheet";
  }
  if (
    mime === "text/plain" ||
    mime === "text/markdown" ||
    mime === "text/x-markdown" ||
    mime === "application/json"
  ) {
    return "text";
  }

  // Fallback by filename extension when MIME type is absent or generic octet-stream.
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"].includes(ext)) {
    return "image";
  }
  if (ext === "docx") return "docx";
  if (ext === "pptx") return "pptx";
  if (ext === "xlsx" || ext === "xls" || ext === "csv" || ext === "tsv") {
    return "spreadsheet";
  }
  if (ext === "txt" || ext === "md" || ext === "markdown" || ext === "log" || ext === "json") {
    return "text";
  }
  if (ext === "doc" || ext === "ppt" || ext === "rtf") {
    return "legacy";
  }

  // If no MIME and no recognized extension, avoid breaking PDF.js for unknown blobs.
  if (mime && mime !== "application/octet-stream") {
    return "unsupported";
  }
  return ext ? "unsupported" : "pdf";
}

export function isMobileReaderViewport(widthPx?: number): boolean {
  if (typeof widthPx === "number" && Number.isFinite(widthPx)) {
    return widthPx <= MOBILE_READER_BREAKPOINT_PX;
  }
  if (typeof window !== "undefined") {
    return window.innerWidth <= MOBILE_READER_BREAKPOINT_PX;
  }
  return false;
}

/** Reader mode is default on mobile phones; Page View is default on desktop. */
export function getDefaultDocxViewMode(isMobile: boolean): DocxViewMode {
  return isMobile ? "reader" : "page";
}

/** Fast JSZip + XML reflowable outline is always the default for PPTX. */
export function getDefaultPptxViewMode(): PptxViewMode {
  return "outline";
}

export function getReaderFormatLabel(
  name: string,
  mimeType?: string | null,
): string {
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = getLowerExtension(name);
  if (mime === MIME_GOOGLE_DOC) return "Google Doc";
  if (mime === MIME_GOOGLE_SLIDES) return "Google Slides";
  if (mime === MIME_GOOGLE_SHEETS) return "Google Sheets";
  if (mime === MIME_DOCX || ext === "docx") return "Word Document (.docx)";
  if (mime === MIME_DOC_LEGACY || ext === "doc") return "Legacy Word (.doc)";
  if (mime === MIME_PPTX || ext === "pptx") return "PowerPoint Deck (.pptx)";
  if (mime === MIME_PPT_LEGACY || ext === "ppt") return "Legacy PowerPoint (.ppt)";
  if (mime === MIME_XLSX || ext === "xlsx") return "Excel Workbook (.xlsx)";
  if (mime === MIME_XLS_LEGACY || ext === "xls") return "Excel Spreadsheet (.xls)";
  if (mime === "text/csv" || ext === "csv") return "CSV Spreadsheet";
  if (ext === "tsv") return "TSV Spreadsheet";
  if (ext === "md" || ext === "markdown" || mime.includes("markdown")) return "Markdown Document";
  if (ext === "json" || mime === "application/json") return "JSON File";
  if (ext === "txt" || ext === "log" || mime === "text/plain") return "Plain Text File";
  if (ext === "rtf") return "Rich Text File (.rtf)";
  if (mime === "application/pdf" || ext === "pdf") return "PDF Document";
  return ext ? `${ext.toUpperCase()} File` : "Document";
}

export function isZipMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  // Standard ZIP / OOXML local file header: PK\x03\x04 (or empty archive PK\x05\x06)
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

export function isOle2MagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  // Legacy Microsoft Office OLE2 compound binary header (.doc/.ppt/.xls)
  return (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

export function isOfflineSupportedDocumentMime(
  name: string,
  mimeType?: string | null,
): boolean {
  const kind = resolveReaderKind(name, mimeType);
  return kind === "docx" || kind === "pptx" || kind === "spreadsheet" || kind === "text";
}

export function validateSafeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("#")) return trimmed;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^blob:/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, "https://lambda-prep.local");
    if (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:") {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export interface DocumentHeading {
  id: string;
  level: number;
  text: string;
}

/**
 * Strips scripts, iframes, inline event handlers, and unsafe URL schemes from
 * untrusted HTML produced by `mammoth` or our Markdown renderer.
 */
export function sanitizeDocumentHtml(
  rawHtml: string,
  sanitizer?: { sanitize: (dirty: string, cfg?: Record<string, unknown>) => string },
): string {
  const stripFallback = (html: string): string =>
    html
      .replace(/<(script|iframe|object|embed|style|svg|math|form|input|button|textarea|select)[\s\S]*?<\/\1>/gi, "")
      .replace(/<(script|iframe|object|embed|link|meta|base|input)\b[^>]*\/?>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\s+(href|src|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data:(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^"]*"|'\s*(?:javascript|vbscript|data:(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^']*')/gi, "");

  if (sanitizer) {
    return sanitizer.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: [
        "script",
        "style",
        "iframe",
        "object",
        "embed",
        "form",
        "input",
        "button",
        "textarea",
        "select",
        "svg",
        "math",
        "base",
        "meta",
        "link",
      ],
      FORBID_ATTR: ["style", "srcdoc", "formaction", "xlink:href"],
      ALLOWED_URI_REGEXP:
        /^(?:(?:https?|mailto|blob):|data:image\/(?:png|jpeg|jpg|gif|webp);base64,|#)/i,
    });
  }
  return stripFallback(rawHtml);
}

/**
 * Adds deterministic heading IDs and extracts a Table of Contents list from
 * sanitized DOCX or Markdown HTML.
 */
export function extractHeadingsAndAnnotateHtml(html: string): {
  html: string;
  headings: DocumentHeading[];
} {
  const headings: DocumentHeading[] = [];
  let idx = 0;
  const annotated = html.replace(
    /<h([1-4])(\s[^>]*)?>([\s\S]*?)<\/h\1>/gi,
    (full, levelStr: string, attrs = "", inner: string) => {
      const level = Number(levelStr);
      const plainText = inner
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
      if (!plainText) return full;
      idx += 1;
      const id = `doc-heading-${idx}`;
      headings.push({ id, level, text: plainText });
      const cleanedAttrs = attrs.replace(/\s+id\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      return `<h${level}${cleanedAttrs} id="${id}">${inner}</h${level}>`;
    },
  );
  return { html: annotated, headings };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(text: string): string {
  let out = escapeHtml(text);
  // Inline code first
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Links [label](url) with strict scheme validation
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const safe = validateSafeUrl(url);
    if (!safe) return label;
    const target = /^https?:/i.test(safe) ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${escapeHtml(safe)}"${target}>${label}</a>`;
  });
  // Bold + italic
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,;:!?)"]|$)/g, "$1<em>$2</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return out;
}

/**
 * Lightweight, safe Markdown-to-HTML renderer (zero external deps, always
 * escapes raw HTML before formatting and passes through `sanitizeDocumentHtml`).
 */
export function renderMarkdownToSafeHtml(
  markdown: string,
  sanitizer?: { sanitize: (dirty: string, cfg?: Record<string, unknown>) => string },
): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = /^```([a-z0-9_-]*)/i.exec(trimmed);
    if (fence) {
      const lang = fence[1] ? ` class="language-${escapeHtml(fence[1])}"` : "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i]!.trim())) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre><code${lang}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Heading
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = heading[1]!.length;
      blocks.push(`<h${level}>${renderInlineMarkdown(heading[2]!)}</h${level}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push("<hr />");
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        `<blockquote>${quoteLines.map((l) => `<p>${renderInlineMarkdown(l)}</p>`).join("")}</blockquote>`,
      );
      continue;
    }

    // Pipe table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]!.trim())
    ) {
      const parseRow = (raw: string) =>
        raw
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().includes("|")) {
        bodyRows.push(parseRow(lines[i]!));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map((row) => `<tr>${row.map((c) => `<td>${renderInlineMarkdown(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      blocks.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]!.trim())) {
        items.push(renderInlineMarkdown(lines[i]!.trim().replace(/^[-*+]\s+/, "")));
        i += 1;
      }
      blocks.push(`<ul>${items.map((it) => `<li>${it}</li>`).join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(renderInlineMarkdown(lines[i]!.trim().replace(/^\d+\.\s+/, "")));
        i += 1;
      }
      blocks.push(`<ol>${items.map((it) => `<li>${it}</li>`).join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !/^(#{1,6}\s+|```|>|[-*+]\s+|\d+\.\s+|---+$|\*\*\*+$)/.test(lines[i]!.trim())
    ) {
      paraLines.push(lines[i]!.trim());
      i += 1;
    }
    blocks.push(`<p>${paraLines.map((l) => renderInlineMarkdown(l)).join("<br />")}</p>`);
  }

  return sanitizeDocumentHtml(blocks.join("\n"), sanitizer);
}

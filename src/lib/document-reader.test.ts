import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  MIME_DOCX,
  MIME_DOC_LEGACY,
  MIME_GOOGLE_DOC,
  MIME_GOOGLE_SHEETS,
  MIME_GOOGLE_SLIDES,
  MIME_PPTX,
  MIME_PPT_LEGACY,
  MIME_XLSX,
  extractHeadingsAndAnnotateHtml,
  getDefaultDocxViewMode,
  getDefaultPptxViewMode,
  getGoogleWorkspaceExportTarget,
  getReaderFormatLabel,
  isMobileReaderViewport,
  isOle2MagicHeader,
  isZipMagicHeader,
  renderMarkdownToSafeHtml,
  resolveReaderKind,
  sanitizeDocumentHtml,
  validateSafeUrl,
} from "./document-reader";
import { parsePptxOutline } from "./pptx-parser";

describe("document-reader routing & device defaults", () => {
  it("routes every supported format accurately by MIME and extension", () => {
    expect(resolveReaderKind("paper.pdf", "application/pdf")).toBe("pdf");
    expect(resolveReaderKind("diagram.png", "image/png")).toBe("image");
    expect(resolveReaderKind("DAY - 07.docx", MIME_DOCX)).toBe("docx");
    expect(resolveReaderKind("Electrolysis.pptx", MIME_PPTX)).toBe("pptx");
    expect(resolveReaderKind("Available Papers.xlsx", MIME_XLSX)).toBe("spreadsheet");
    expect(resolveReaderKind("marks.csv", "text/csv")).toBe("spreadsheet");
    expect(resolveReaderKind("old.xls", "application/vnd.ms-excel")).toBe("spreadsheet");
    expect(resolveReaderKind("readme.md", "text/markdown")).toBe("text");
    expect(resolveReaderKind("notes.txt", "text/plain")).toBe("text");
    expect(resolveReaderKind("legacy.doc", MIME_DOC_LEGACY)).toBe("legacy");
    expect(resolveReaderKind("slides.ppt", MIME_PPT_LEGACY)).toBe("legacy");
    expect(resolveReaderKind("archive.bin", "application/octet-stream")).toBe("unsupported");
  });

  it("maps Google Workspace native docs without extensions", () => {
    expect(resolveReaderKind("0_CA_INDEX", MIME_GOOGLE_DOC)).toBe("pdf");
    expect(resolveReaderKind("Deck_Index", MIME_GOOGLE_SLIDES)).toBe("pdf");
    expect(resolveReaderKind("Tracker", MIME_GOOGLE_SHEETS)).toBe("spreadsheet");
    expect(getGoogleWorkspaceExportTarget(MIME_GOOGLE_DOC)?.mimeType).toBe("application/pdf");
    expect(getGoogleWorkspaceExportTarget(MIME_GOOGLE_SHEETS)?.extension).toBe(".xlsx");
    expect(getGoogleWorkspaceExportTarget("application/pdf")).toBeNull();
  });

  it("chooses mobile-first Reader Mode for DOCX and Outline default for PPTX", () => {
    expect(isMobileReaderViewport(390)).toBe(true);
    expect(isMobileReaderViewport(1440)).toBe(false);
    expect(getDefaultDocxViewMode(true)).toBe("reader");
    expect(getDefaultDocxViewMode(false)).toBe("page");
    expect(getDefaultPptxViewMode()).toBe("outline");
  });

  it("validates ZIP and OLE2 magic headers", () => {
    expect(isZipMagicHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(isZipMagicHeader(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(false);
    expect(isOle2MagicHeader(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe(true);
  });

  it("provides friendly format labels", () => {
    expect(getReaderFormatLabel("DAY - 07.docx", MIME_DOCX)).toBe("Word Document (.docx)");
    expect(getReaderFormatLabel("0_CA_INDEX", MIME_GOOGLE_DOC)).toBe("Google Doc");
    expect(getReaderFormatLabel("old.doc", MIME_DOC_LEGACY)).toBe("Legacy Word (.doc)");
  });
});

describe("document-reader sanitization & Markdown", () => {
  it("strips dangerous markup and unsafe URL schemes", () => {
    expect(validateSafeUrl("javascript:alert(1)")).toBeNull();
    expect(validateSafeUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(validateSafeUrl("https://example.com/notes")).toBe("https://example.com/notes");
    expect(validateSafeUrl("data:image/png;base64,iVBORw0KGgo=")).toContain("data:image/png;base64,");

    const dirty =
      '<h1>Title</h1><script>alert(1)</script><p onclick="evil()">Hi</p><a href="javascript:bad()">Click</a>';
    const clean = sanitizeDocumentHtml(dirty);
    expect(clean).toContain("<h1>Title</h1>");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onclick=");
    expect(clean).not.toContain("javascript:");
  });

  it("renders safe Markdown with headings, tables, code, and extracts TOC headings", () => {
    const md = [
      "# Chapter 1",
      "",
      "Some **bold** and `code` text with [link](https://example.com) and [bad](javascript:alert(1)).",
      "",
      "| Ion | Color |",
      "| --- | --- |",
      "| Cu2+ | Blue |",
      "",
      "## Key Reaction",
      "- HCl + NaOH -> NaCl + H2O",
    ].join("\n");

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<td>Cu2+</td>");

    const { headings, html: annotated } = extractHeadingsAndAnnotateHtml(html);
    expect(headings).toEqual([
      { id: "doc-heading-1", level: 1, text: "Chapter 1" },
      { id: "doc-heading-2", level: 2, text: "Key Reaction" },
    ]);
    expect(annotated).toContain('id="doc-heading-1"');
  });
});

describe("pptx-parser JSZip + XML outline extraction", () => {
  it("parses slides, titles, bullets, tables, chart flags, and speaker notes from a .pptx archive", async () => {
    const zip = new JSZip();
    zip.file(
      "docProps/core.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
       <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
         <dc:title>Electrolysis Revision</dc:title>
       </cp:coreProperties>`,
    );
    zip.file(
      "ppt/presentation.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
       <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
         <p:sldSz cx="12192000" cy="6858000"/>
         <p:sldIdLst>
           <p:sldId id="256" r:id="rId1"/>
         </p:sldIdLst>
       </p:presentation>`,
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `<?xml version="1.0" encoding="UTF-8"?>
       <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
         <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
       </Relationships>`,
    );
    zip.file(
      "ppt/slides/slide1.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
       <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
              xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
              xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
         <p:cSld>
           <p:spTree>
             <p:sp>
               <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
               <p:txBody><a:p><a:r><a:t>Electrolysis Basics</a:t></a:r></a:p></p:txBody>
             </p:sp>
             <p:sp>
               <p:nvSpPr><p:nvPr/></p:nvSpPr>
               <p:txBody>
                 <a:p><a:pPr lvl="0"><a:buChar char="•"/></a:pPr><a:r><a:rPr b="1"/><a:t>Anode:</a:t></a:r><a:r><a:t> Positive electrode</a:t></a:r></a:p>
                 <a:p><a:pPr lvl="1"><a:buChar char="◦"/></a:pPr><a:r><a:t>Oxidation happens here</a:t></a:r></a:p>
               </p:txBody>
             </p:sp>
             <p:graphicFrame>
               <a:graphic><a:graphicData><a:tbl>
                 <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Electrode</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Charge</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
                 <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Cathode</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Negative</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
               </a:tbl></a:graphicData></a:graphic>
             </p:graphicFrame>
           </p:spTree>
         </p:cSld>
       </p:sld>`,
    );
    zip.file(
      "ppt/slides/_rels/slide1.xml.rels",
      `<?xml version="1.0" encoding="UTF-8"?>
       <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
         <Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
         <Relationship Id="rIdC" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
       </Relationships>`,
    );
    zip.file(
      "ppt/notesSlides/notesSlide1.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
       <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
         <p:cSld><p:spTree><p:sp><p:txBody>
           <a:p><a:r><a:t>Remember PANIC: Positive Anode, Negative Is Cathode.</a:t></a:r></a:p>
         </p:txBody></p:sp></p:spTree></p:cSld>
       </p:notes>`,
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const deck = await parsePptxOutline(bytes, "fallback.pptx");

    expect(deck.title).toBe("Electrolysis Revision");
    expect(deck.slideCount).toBe(1);
    expect(deck.hasChartsOrDiagrams).toBe(true);
    expect(deck.aspectRatio).toBeCloseTo(16 / 9, 2);

    const slide = deck.slides[0]!;
    expect(slide.title).toBe("Electrolysis Basics");
    expect(slide.paragraphs).toHaveLength(2);
    expect(slide.paragraphs[0]?.runs[0]).toEqual({ text: "Anode:", bold: true });
    expect(slide.paragraphs[1]?.level).toBe(1);
    expect(slide.tables[0]?.rows).toEqual([
      ["Electrode", "Charge"],
      ["Cathode", "Negative"],
    ]);
    expect(slide.notes).toContain("PANIC");
    expect(slide.hasCharts).toBe(true);
  });
});

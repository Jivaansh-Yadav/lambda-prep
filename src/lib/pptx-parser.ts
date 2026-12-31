/**
 * Lightweight, safe JSZip + XML parser for PowerPoint (.pptx) presentations.
 *
 * Extracts a fast, reflowable slide-by-slide outline including titles, body
 * paragraphs/bullets (with nesting levels & inline formatting), tables,
 * embedded raster images (safe base64 data URIs), chart/diagram flags, and
 * speaker notes — ideal for mobile reading and quick revision.
 */

import JSZip from "jszip";

export interface PptxTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface PptxParagraph {
  runs: PptxTextRun[];
  text: string;
  level: number;
  isBullet: boolean;
}

export interface PptxTable {
  rows: string[][];
}

export interface PptxImage {
  name: string;
  dataUrl: string;
}

export interface PptxSlideOutline {
  index: number; // 1-based display index
  title: string;
  subtitle: string;
  paragraphs: PptxParagraph[];
  tables: PptxTable[];
  images: PptxImage[];
  notes: string;
  hasCharts: boolean;
  shapeCount: number;
}

export interface PptxDeckOutline {
  title: string;
  aspectRatio: number; // width / height (default 16/9)
  widthEmu: number;
  heightEmu: number;
  slideCount: number;
  slides: PptxSlideOutline[];
  totalImages: number;
  hasChartsOrDiagrams: boolean;
  truncated?: boolean;
}

const MAX_SLIDES = 250;
const MAX_MEDIA_BYTES_TOTAL = 24 * 1024 * 1024;
const MAX_SINGLE_IMAGE_BYTES = 4 * 1024 * 1024;

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function resolveZipRelativePath(baseXmlPath: string, target: string): string | null {
  const cleaned = target.trim().replace(/\\/g, "/");
  if (!cleaned || /^[a-z]+:/i.test(cleaned)) return null;
  const parts = cleaned.startsWith("/")
    ? cleaned.slice(1).split("/")
    : [...baseXmlPath.split("/").slice(0, -1), ...cleaned.split("/")];
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  const normalized = stack.join("/");
  if (!normalized.startsWith("ppt/")) return null;
  return normalized;
}

function getLocalTagName(el: Element): string {
  const name = el.localName || el.nodeName || "";
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function getElementsByLocalName(root: Element | Document, localName: string): Element[] {
  const results: Element[] = [];
  const all = root.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (el && getLocalTagName(el) === localName) {
      results.push(el);
    }
  }
  return results;
}

function getDirectChild(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (child && getLocalTagName(child) === localName) return child;
  }
  return null;
}

function getDirectChildren(parent: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (child && getLocalTagName(child) === localName) out.push(child);
  }
  return out;
}

function parseXmlDoc(xml: string): Document | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return null;
  return doc;
}

function parseRelationships(xml: string | null): Map<string, { type: string; target: string }> {
  const map = new Map<string, { type: string; target: string }>();
  if (!xml) return map;
  const doc = parseXmlDoc(xml);
  if (!doc) return map;
  for (const rel of getElementsByLocalName(doc, "Relationship")) {
    const id = rel.getAttribute("Id");
    const type = rel.getAttribute("Type") ?? "";
    const target = rel.getAttribute("Target") ?? "";
    if (id && target) {
      map.set(id, { type, target });
    }
  }
  return map;
}

function parseParagraphsFromBody(txBody: Element): PptxParagraph[] {
  const out: PptxParagraph[] = [];
  for (const pEl of getDirectChildren(txBody, "p")) {
    const pPr = getDirectChild(pEl, "pPr");
    const levelRaw = pPr?.getAttribute("lvl");
    const level = levelRaw ? Math.min(4, Math.max(0, Number.parseInt(levelRaw, 10) || 0)) : 0;
    const hasBulletNone = pPr ? getDirectChild(pPr, "buNone") !== null : false;
    const hasExplicitBullet =
      pPr !== null &&
      (getDirectChild(pPr, "buChar") !== null ||
        getDirectChild(pPr, "buAutoNum") !== null ||
        getDirectChild(pPr, "buBlip") !== null);

    const runs: PptxTextRun[] = [];
    for (const child of Array.from(pEl.children)) {
      const local = getLocalTagName(child);
      if (local === "r") {
        const tEl = getDirectChild(child, "t");
        const text = tEl?.textContent ?? "";
        if (!text) continue;
        const rPr = getDirectChild(child, "rPr");
        const bold = rPr?.getAttribute("b") === "1" || rPr?.getAttribute("b") === "true";
        const italic = rPr?.getAttribute("i") === "1" || rPr?.getAttribute("i") === "true";
        const underlineAttr = rPr?.getAttribute("u");
        const underline = Boolean(underlineAttr && underlineAttr !== "none");
        runs.push({
          text,
          ...(bold ? { bold: true } : {}),
          ...(italic ? { italic: true } : {}),
          ...(underline ? { underline: true } : {}),
        });
      } else if (local === "fld") {
        const tEl = getDirectChild(child, "t");
        const text = tEl?.textContent ?? "";
        if (text) runs.push({ text });
      } else if (local === "br") {
        runs.push({ text: "\n" });
      }
    }

    const fullText = runs.map((r) => r.text).join("").replace(/[ \t]+/g, " ").trim();
    if (!fullText) continue;
    out.push({
      runs,
      text: fullText,
      level,
      isBullet: !hasBulletNone && (hasExplicitBullet || level > 0),
    });
  }
  return out;
}

function parseTablesFromGraphicFrame(frameEl: Element): PptxTable[] {
  const tables: PptxTable[] = [];
  for (const tblEl of getElementsByLocalName(frameEl, "tbl")) {
    const rows: string[][] = [];
    for (const trEl of getDirectChildren(tblEl, "tr")) {
      const cells: string[] = [];
      for (const tcEl of getDirectChildren(trEl, "tc")) {
        const texts = getElementsByLocalName(tcEl, "t")
          .map((t) => t.textContent ?? "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        cells.push(texts);
      }
      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    }
    if (rows.length > 0) {
      tables.push({ rows });
    }
  }
  return tables;
}

function extractNoteText(noteXml: string | null): string {
  if (!noteXml) return "";
  const doc = parseXmlDoc(noteXml);
  if (!doc) return "";
  const chunks: string[] = [];
  for (const sp of getElementsByLocalName(doc, "sp")) {
    const ph = getElementsByLocalName(sp, "ph")[0];
    const phType = ph?.getAttribute("type")?.toLowerCase() ?? "";
    if (phType === "sldnum" || phType === "hdr" || phType === "ftr" || phType === "dt") {
      continue;
    }
    const txBody = getDirectChild(sp, "txBody");
    if (!txBody) continue;
    for (const p of parseParagraphsFromBody(txBody)) {
      if (p.text && !/^\d+$/.test(p.text)) {
        chunks.push(p.text);
      }
    }
  }
  return chunks.join("\n");
}

function getEmbeddedRelId(el: Element): string | null {
  for (const attr of Array.from(el.attributes)) {
    if (attr.localName === "embed" || attr.name === "r:embed") {
      return attr.value || null;
    }
  }
  return null;
}

/**
 * Parses a `.pptx` binary buffer into a structured deck outline suitable for
 * instant mobile-friendly reading, speaker notes, and outline search.
 */
export async function parsePptxOutline(
  buffer: ArrayBuffer | Uint8Array,
  fallbackTitle = "Presentation",
): Promise<PptxDeckOutline> {
  const zip = await JSZip.loadAsync(buffer);

  // Read slide size and ordered slide list from presentation.xml
  let widthEmu = 12192000; // Standard 16:9 widescreen
  let heightEmu = 6858000;
  let slidePaths: string[] = [];

  const presXml = await zip.file("ppt/presentation.xml")?.async("string").catch(() => null);
  const presRelsXml = await zip
    .file("ppt/_rels/presentation.xml.rels")
    ?.async("string")
    .catch(() => null);
  const presRels = parseRelationships(presRelsXml ?? null);

  if (presXml) {
    const presDoc = parseXmlDoc(presXml);
    if (presDoc) {
      const sldSz = getElementsByLocalName(presDoc, "sldSz")[0];
      const cx = Number.parseInt(sldSz?.getAttribute("cx") ?? "", 10);
      const cy = Number.parseInt(sldSz?.getAttribute("cy") ?? "", 10);
      if (Number.isFinite(cx) && cx > 0 && Number.isFinite(cy) && cy > 0) {
        widthEmu = cx;
        heightEmu = cy;
      }
      for (const sldId of getElementsByLocalName(presDoc, "sldId")) {
        let rid: string | null = null;
        for (const attr of Array.from(sldId.attributes)) {
          if (attr.localName === "id" && attr.prefix === "r") {
            rid = attr.value;
            break;
          }
          if (attr.name === "r:id") {
            rid = attr.value;
            break;
          }
        }
        const rel = rid ? presRels.get(rid) : null;
        const resolved = rel ? resolveZipRelativePath("ppt/presentation.xml", rel.target) : null;
        if (resolved && zip.file(resolved)) {
          slidePaths.push(resolved);
        }
      }
    }
  }

  // Fallback discovery when presentation.xml is missing or lacks sldId order.
  if (slidePaths.length === 0) {
    slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number.parseInt(/(\d+)\.xml$/i.exec(a)?.[1] ?? "0", 10);
        const nb = Number.parseInt(/(\d+)\.xml$/i.exec(b)?.[1] ?? "0", 10);
        return na - nb;
      });
  }

  const truncated = slidePaths.length > MAX_SLIDES;
  if (truncated) slidePaths = slidePaths.slice(0, MAX_SLIDES);

  let deckTitle = fallbackTitle.replace(/\.pptx?$/i, "").trim() || "Presentation";
  const coreXml = await zip.file("docProps/core.xml")?.async("string").catch(() => null);
  if (coreXml) {
    const coreDoc = parseXmlDoc(coreXml);
    const titleText = coreDoc ? getElementsByLocalName(coreDoc, "title")[0]?.textContent?.trim() : "";
    if (titleText) deckTitle = titleText;
  }

  let totalMediaBytes = 0;
  let totalImages = 0;
  let hasChartsOrDiagrams = false;
  const mediaCache = new Map<string, string>();
  const slides: PptxSlideOutline[] = [];

  for (let i = 0; i < slidePaths.length; i += 1) {
    const slidePath = slidePaths[i]!;
    const slideXml = await zip.file(slidePath)?.async("string").catch(() => null);
    if (!slideXml) continue;
    const doc = parseXmlDoc(slideXml);
    if (!doc) continue;

    const fileName = slidePath.split("/").pop() ?? "";
    const relsPath = `ppt/slides/_rels/${fileName}.rels`;
    const relsXml = await zip.file(relsPath)?.async("string").catch(() => null);
    const rels = parseRelationships(relsXml ?? null);

    let title = "";
    let subtitle = "";
    const paragraphs: PptxParagraph[] = [];
    const tables: PptxTable[] = [];
    const images: PptxImage[] = [];
    const shapeEls = getElementsByLocalName(doc, "sp");
    const shapeCount = shapeEls.length;

    for (const sp of shapeEls) {
      const ph = getElementsByLocalName(sp, "ph")[0];
      const phType = ph?.getAttribute("type")?.toLowerCase() ?? "";
      if (phType === "sldnum" || phType === "ftr" || phType === "dt") continue;

      const txBody = getDirectChild(sp, "txBody");
      if (!txBody) continue;
      const parsed = parseParagraphsFromBody(txBody);
      if (parsed.length === 0) continue;

      if (!title && (phType === "title" || phType === "ctrtitle")) {
        title = parsed.map((p) => p.text).join(" ").trim();
      } else if (!subtitle && phType === "subtitle") {
        subtitle = parsed.map((p) => p.text).join(" ").trim();
      } else {
        paragraphs.push(...parsed);
      }
    }

    // If no explicit title placeholder exists, promote the first short paragraph.
    if (!title && paragraphs.length > 0 && paragraphs[0]!.text.length <= 120) {
      title = paragraphs[0]!.text;
      paragraphs.shift();
    }

    for (const frame of getElementsByLocalName(doc, "graphicFrame")) {
      tables.push(...parseTablesFromGraphicFrame(frame));
    }

    const hasCharts =
      getElementsByLocalName(doc, "chart").length > 0 ||
      Array.from(rels.values()).some(
        (r) => r.type.toLowerCase().includes("/chart") || r.type.toLowerCase().includes("/diagram"),
      );
    if (hasCharts) hasChartsOrDiagrams = true;

    // Extract safe raster images referenced by this slide (capped for memory safety).
    for (const blip of getElementsByLocalName(doc, "blip")) {
      const rid = getEmbeddedRelId(blip);
      const rel = rid ? rels.get(rid) : null;
      if (!rel) continue;
      const mediaPath = resolveZipRelativePath(slidePath, rel.target);
      if (!mediaPath) continue;
      const ext = mediaPath.split(".").pop()?.toLowerCase() ?? "";
      const mime = MEDIA_MIME_BY_EXT[ext];
      if (!mime) continue;
      const cachedUrl = mediaCache.get(mediaPath);
      if (cachedUrl) {
        images.push({ name: mediaPath.split("/").pop() ?? "image", dataUrl: cachedUrl });
        continue;
      }
      if (totalMediaBytes >= MAX_MEDIA_BYTES_TOTAL) continue;
      const entry = zip.file(mediaPath);
      if (!entry) continue;
      try {
        const bytes = await entry.async("uint8array");
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_SINGLE_IMAGE_BYTES) continue;
        if (totalMediaBytes + bytes.byteLength > MAX_MEDIA_BYTES_TOTAL) continue;
        let binary = "";
        const chunkSize = 0x8000;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
        }
        const base64 = typeof btoa === "function"
          ? btoa(binary)
          : Buffer.from(bytes).toString("base64");
        const dataUrl = `data:${mime};base64,${base64}`;
        mediaCache.set(mediaPath, dataUrl);
        totalMediaBytes += bytes.byteLength;
        totalImages += 1;
        images.push({ name: mediaPath.split("/").pop() ?? "image", dataUrl });
      } catch {
        // Skip unreadable image entry
      }
    }

    // Parse speaker notes when linked via slide rels.
    let notes = "";
    for (const rel of rels.values()) {
      if (!rel.type.toLowerCase().includes("notesslide")) continue;
      const notePath = resolveZipRelativePath(slidePath, rel.target);
      if (!notePath) continue;
      const noteXml = await zip.file(notePath)?.async("string").catch(() => null);
      notes = extractNoteText(noteXml ?? null);
      if (notes) break;
    }

    slides.push({
      index: i + 1,
      title: title || `Slide ${i + 1}`,
      subtitle,
      paragraphs,
      tables,
      images,
      notes,
      hasCharts,
      shapeCount,
    });
  }

  return {
    title: deckTitle,
    aspectRatio: widthEmu > 0 && heightEmu > 0 ? widthEmu / heightEmu : 16 / 9,
    widthEmu,
    heightEmu,
    slideCount: slides.length,
    slides,
    totalImages,
    hasChartsOrDiagrams,
    ...(truncated ? { truncated: true } : {}),
  };
}

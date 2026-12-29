/**
 * Exports a copy of the original PDF with user ink annotations embedded
 * directly onto the original vector pages using `pdf-lib`.
 *
 * Dynamically imports `pdf-lib` so the library stays out of the initial
 * reader bundle and only loads when the user clicks "Download with annotations".
 */

import { INK_COLORS, type InkDocumentMap } from "./pdf-viewer";

function hexToRgbUnit(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return { r: 0.15, g: 0.39, b: 0.92 };
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n)) return { r: 0.15, g: 0.39, b: 0.92 };
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

function getHighlighterOpacity(color: string): number {
  const match = INK_COLORS.find((c) => c.value.toLowerCase() === color.toLowerCase());
  return match?.highlighterAlpha ?? 0.34;
}

function buildAnnotatedFilename(originalName: string): string {
  const trimmed = originalName.trim() || "document.pdf";
  if (/\.pdf$/i.test(trimmed)) {
    return trimmed.replace(/\.pdf$/i, " (annotated).pdf");
  }
  return `${trimmed} (annotated).pdf`;
}

export async function exportAnnotatedPdf(
  sourceUrl: string,
  inkDoc: InkDocumentMap,
  originalFilename: string,
  sourceBytes?: Uint8Array | null,
): Promise<void> {
  const [{ PDFDocument, StandardFonts, rgb, LineCapStyle }, pdfBytes] = await Promise.all([
    import("pdf-lib"),
    sourceBytes && sourceBytes.byteLength > 0
      ? Promise.resolve(
          sourceBytes.buffer.slice(
            sourceBytes.byteOffset,
            sourceBytes.byteOffset + sourceBytes.byteLength,
          ) as ArrayBuffer,
        )
      : fetch(sourceUrl).then(async (response) => {
          if (!response.ok) {
            throw new Error(`Could not fetch PDF (${response.status})`);
          }
          return response.arrayBuffer();
        }),
  ]);

  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const fontCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedFont>>>();
  const getExportFont = async (fontFamily?: string) => {
    const key =
      fontFamily === "serif" ? "serif" : fontFamily === "mono" ? "mono" : "sans";
    const cached = fontCache.get(key);
    if (cached) return cached;
    const standard =
      key === "serif"
        ? StandardFonts.TimesRomanBold
        : key === "mono"
          ? StandardFonts.CourierBold
          : StandardFonts.HelveticaBold;
    const embedded = await pdfDoc.embedFont(standard);
    fontCache.set(key, embedded);
    return embedded;
  };
  const pages = pdfDoc.getPages();

  for (const [pageKey, strokes] of Object.entries(inkDoc)) {
    const pageIndex = Number(pageKey) - 1;
    const page = pages[pageIndex];
    if (!page || strokes.length === 0) continue;

    const { width, height } = page.getSize();

    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      const { r, g, b } = hexToRgbUnit(stroke.color);
      const color = rgb(r, g, b);

      if (stroke.tool === "text") {
        const pt = stroke.points[0];
        const rawText = stroke.text?.trim();
        if (!pt || !rawText) continue;
        const fontSize = Math.max(8, (stroke.fontSize ?? 0.022) * height);
        const lineHeight = fontSize * 1.26;
        const textFont = await getExportFont(stroke.fontFamily);
        const lines = rawText.split("\n");
        lines.forEach((line, idx) => {
          page.drawText(line, {
            x: pt.x * width,
            y: height - pt.y * height - fontSize - idx * lineHeight,
            size: fontSize,
            font: textFont,
            color,
          });
        });
        continue;
      }

      const thickness = Math.max(0.8, stroke.width * width);
      const opacity = stroke.tool === "highlighter" ? getHighlighterOpacity(stroke.color) : 1;
      const lineCap =
        stroke.tool === "highlighter" ? LineCapStyle.Projecting : LineCapStyle.Round;

      if (stroke.points.length === 1) {
        const pt = stroke.points[0];
        if (!pt) continue;
        page.drawCircle({
          x: pt.x * width,
          y: height - pt.y * height,
          size: thickness * 0.5,
          color,
          opacity,
        });
        continue;
      }

      for (let i = 1; i < stroke.points.length; i += 1) {
        const prev = stroke.points[i - 1];
        const curr = stroke.points[i];
        if (!prev || !curr) continue;
        page.drawLine({
          start: { x: prev.x * width, y: height - prev.y * height },
          end: { x: curr.x * width, y: height - curr.y * height },
          thickness,
          color,
          opacity,
          lineCap,
        });
      }
    }
  }

  const outBytes = await pdfDoc.save();
  const copy = new Uint8Array(outBytes.byteLength);
  copy.set(outBytes);
  const blob = new Blob([copy.buffer], { type: "application/pdf" });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = buildAnnotatedFilename(originalFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

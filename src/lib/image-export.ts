import { drawStroke } from "@/components/lambda-prep/pdf-ink-layer";
import type { InkStroke } from "@/lib/pdf-viewer";

export interface ExportAnnotatedImageOptions {
  /** Image element already decoded in the viewer (or a URL loaded via Blob). */
  image: HTMLImageElement;
  strokes: readonly InkStroke[];
  rotationDeg: number;
  title: string;
}

function buildAnnotatedImageFilename(title: string): string {
  const base = title
    .trim()
    .replace(/\.(png|jpe?g|webp|gif|svg)$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim() || "image";
  return `${base} (annotated).png`;
}

/**
 * Composites an image (respecting 90-degree rotation) together with all
 * pen, highlighter, and text annotations into a single downloadable PNG.
 * Always draws at natural image resolution so fine handwriting stays sharp.
 */
export async function exportAnnotatedImage({
  image,
  strokes,
  rotationDeg,
  title,
}: ExportAnnotatedImageOptions): Promise<void> {
  const naturalW = image.naturalWidth;
  const naturalH = image.naturalHeight;
  if (naturalW <= 0 || naturalH <= 0) {
    throw new Error("Image is not ready to export.");
  }

  const normRot = ((rotationDeg % 360) + 360) % 360;
  const rotatedQuarter = normRot === 90 || normRot === 270;
  const outW = rotatedQuarter ? naturalH : naturalW;
  const outH = rotatedQuarter ? naturalW : naturalH;

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not create export canvas.");
  }

  // Draw base image rotated cleanly around canvas center.
  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  if (normRot !== 0) {
    ctx.rotate((normRot * Math.PI) / 180);
  }
  ctx.drawImage(image, -naturalW / 2, -naturalH / 2, naturalW, naturalH);
  ctx.restore();

  // Annotations live in normalized [0,1] coordinates of the displayed (post-rotation) box.
  for (const stroke of strokes) {
    drawStroke(ctx, stroke, outW, outH, false);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error("PNG encoding failed."));
    }, "image/png");
  });

  const blobUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = buildAnnotatedImageFilename(title);
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  }
}

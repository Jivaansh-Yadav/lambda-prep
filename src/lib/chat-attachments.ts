// Client-side file extractor for Fliky Talkie & Admin AI Chat:
//  - Images: resized/compressed to compact JPEG data URLs for Nemotron Super VL
//  - PDFs: extracts text via pdfjs-dist; sends text only for text-rich PDFs and
//    renders up to 6 JPEG pages client-side only for scanned/image-heavy PDFs
//  - Videos: extracts duration/resolution metadata and captures up to 3 JPEG keyframes
//  - Text/code/markdown/CSV/JSON: reads UTF-8 text safely

import { MAX_EXTRACTED_TEXT_CHARS } from './ai-markdown';
import type { AiAttachment, AiMessage } from './ai-types';
import { logDevEvent } from './dev-console';

export const MAX_PDF_AUTO_IMPORT_PAGES = 50;
const MAX_IMAGE_EDGE_PX = 960;
const IMAGE_JPEG_QUALITY = 0.66;
const SCANNED_PDF_JPEG_QUALITY = 0.62;
const MAX_PDF_RENDER_PAGES_SCANNED = 6;
const MAX_PDF_RENDER_PAGES_TEXT = 0;
const MAX_PDF_TEXT_PAGES = 50;
const MAX_VIDEO_FRAMES = 3;
const MAX_RAW_FILE_BYTES = 35 * 1024 * 1024; // 35 MB safety cap in browser

export const CHAT_FILE_ACCEPT =
  'image/*,.pdf,application/pdf,video/*,.txt,.md,.csv,.json,.js,.ts,.tsx,.py,.java,.html,.css,.sql';

function makeAttachmentId(): string {
  return `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

function compressImageDataUrl(src: string, maxEdge = MAX_IMAGE_EDGE_PX): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(src);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      try {
        resolve(canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY));
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

async function processImageFile(file: File): Promise<AiAttachment> {
  const rawUrl = await readAsDataUrl(file);
  const compactUrl = await compressImageDataUrl(rawUrl);
  return {
    id: makeAttachmentId(),
    name: file.name,
    mimeType: 'image/jpeg',
    size: file.size,
    kind: 'image',
    imageDataUrls: [compactUrl],
    metaLabel: 'Image',
  };
}

async function processPdfFile(file: File, options?: { maxPages?: number }): Promise<AiAttachment> {
  const buffer = await file.arrayBuffer();
  const pdfjsLib = await import('pdfjs-dist');
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  let pdf: Awaited<typeof loadingTask.promise>;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/invalid\s*pdf/i.test(msg)) {
      throw new Error(
        `"${file.name}" looks incomplete or corrupted. Please try attaching it again or downloading a fresh copy.`,
      );
    }
    throw err;
  }
  const totalPages = pdf.numPages;

  if (options?.maxPages && totalPages > options.maxPages) {
    try {
      await pdf.destroy();
    } catch {
      // ignore cleanup errors
    }
    throw new Error(
      `"${file.name}" has ${totalPages} pages. Auto PDF import supports up to ${options.maxPages} pages.`,
    );
  }

  const textChunks: string[] = [];
  let totalChars = 0;
  let imageOnlyPages = 0;
  const imageDataUrls: string[] = [];

  try {
    // 1) Extract text from up to MAX_PDF_TEXT_PAGES (50) pages.
    const pagesToRead = Math.min(totalPages, MAX_PDF_TEXT_PAGES);
    for (let p = 1; p <= pagesToRead; p += 1) {
      if (totalChars >= MAX_EXTRACTED_TEXT_CHARS) break;
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const pageText = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText.length < 40) {
        imageOnlyPages += 1;
      }
      if (pageText) {
        const chunk = `[Page ${p}]\n${pageText}`;
        textChunks.push(chunk);
        totalChars += chunk.length;
      }
    }

    // 2) Detect scanned/image-based PDFs (low average text or mostly image-only pages)
    //    and render up to 6 pages as compressed JPEGs so Super VL can read them.
    const avgCharsPerPage = pagesToRead > 0 ? totalChars / pagesToRead : 0;
    const isImageBased =
      totalChars < Math.max(400, pagesToRead * 100) ||
      avgCharsPerPage < 120 ||
      imageOnlyPages >= Math.max(1, Math.ceil(pagesToRead * 0.5));
    const renderLimit = isImageBased ? MAX_PDF_RENDER_PAGES_SCANNED : MAX_PDF_RENDER_PAGES_TEXT;
    const pagesToRender = Math.min(totalPages, renderLimit);
    const renderQuality = isImageBased && pagesToRender > 3 ? SCANNED_PDF_JPEG_QUALITY : IMAGE_JPEG_QUALITY;
    const renderMaxEdge = isImageBased && pagesToRender > 3 ? 820 : MAX_IMAGE_EDGE_PX;

    for (let p = 1; p <= pagesToRender; p += 1) {
      const page = await pdf.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(1.35, renderMaxEdge / Math.max(baseViewport.width || 1, baseViewport.height || 1));
      const viewport = page.getViewport({ scale: targetScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      imageDataUrls.push(canvas.toDataURL('image/jpeg', renderQuality));
    }

    const extractedText = textChunks.join('\n\n').slice(0, MAX_EXTRACTED_TEXT_CHARS);
    const metaParts = [`${totalPages} ${totalPages === 1 ? 'page' : 'pages'}`];
    if (isImageBased) metaParts.push('image-based');
    if (imageDataUrls.length > 0) metaParts.push(`${imageDataUrls.length} img${imageDataUrls.length === 1 ? '' : 's'}`);
    if (extractedText.length > 0) metaParts.push(`${extractedText.length.toLocaleString()} chars`);

    logDevEvent('pdf', 'PDF attachment processed', {
      detail: `${totalPages}p · ${isImageBased ? 'scanned/img' : 'text'} · ${imageDataUrls.length} imgs · ${extractedText.length} chars`,
    });

    return {
      id: makeAttachmentId(),
      name: file.name,
      mimeType: 'application/pdf',
      size: file.size,
      kind: 'pdf',
      extractedText: extractedText || undefined,
      imageDataUrls: imageDataUrls.length > 0 ? imageDataUrls : undefined,
      metaLabel: metaParts.join(' · '),
    };
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // ignore cleanup errors
    }
  }
}

function captureVideoFrames(file: File): Promise<{ durationSec: number; width: number; height: number; frames: string[] }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.src = objectUrl;

    const cleanup = () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
    };

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Could not read video frames in time.'));
    }, 12_000);

    video.onloadedmetadata = async () => {
      const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 360;
      const scale = Math.min(1, 800 / Math.max(vw, vh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');
      const frames: string[] = [];

      const times =
        durationSec > 1
          ? [0.1, 0.5, 0.85].slice(0, MAX_VIDEO_FRAMES).map((frac) => Math.min(durationSec - 0.1, durationSec * frac))
          : [0];

      const seekTo = (t: number) =>
        new Promise<void>((res) => {
          const onSeek = () => {
            video.removeEventListener('seeked', onSeek);
            res();
          };
          video.addEventListener('seeked', onSeek);
          try {
            video.currentTime = Math.max(0, t);
          } catch {
            video.removeEventListener('seeked', onSeek);
            res();
          }
        });

      try {
        for (const t of times) {
          await seekTo(t);
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            frames.push(canvas.toDataURL('image/jpeg', 0.68));
          }
        }
        window.clearTimeout(timer);
        cleanup();
        resolve({ durationSec, width: vw, height: vh, frames });
      } catch (err) {
        window.clearTimeout(timer);
        cleanup();
        reject(err instanceof Error ? err : new Error('Failed to capture video frames.'));
      }
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Unsupported video format in this browser.'));
    };
  });
}

async function processVideoFile(file: File): Promise<AiAttachment> {
  const { durationSec, width, height, frames } = await captureVideoFrames(file);
  const mins = Math.floor(durationSec / 60);
  const secs = Math.floor(durationSec % 60);
  const durLabel = `${mins}:${String(secs).padStart(2, '0')}`;
  return {
    id: makeAttachmentId(),
    name: file.name,
    mimeType: file.type || 'video/mp4',
    size: file.size,
    kind: 'video',
    imageDataUrls: frames.length > 0 ? frames : undefined,
    extractedText: `Video clip "${file.name}" (${durLabel}, ${width}×${height}). ${frames.length} representative keyframe(s) extracted for visual analysis.`,
    metaLabel: `${durLabel} · ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'}`,
  };
}

async function processTextFile(file: File): Promise<AiAttachment> {
  const raw = await file.text();
  const clipped = raw.slice(0, MAX_EXTRACTED_TEXT_CHARS);
  return {
    id: makeAttachmentId(),
    name: file.name,
    mimeType: file.type || 'text/plain',
    size: file.size,
    kind: 'text',
    extractedText: clipped,
    metaLabel: `${clipped.length.toLocaleString()} chars`,
  };
}

/** Converts a user-selected File into a model-ready AiAttachment (with PDF text+image and video frame extraction). */
export async function extractChatAttachment(
  file: File,
  options?: { maxPdfPages?: number },
): Promise<AiAttachment> {
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`"${file.name}" is larger than 35 MB. Please pick a smaller file.`);
  }
  const type = (file.type || '').toLowerCase();
  const lowerName = file.name.toLowerCase();

  if (type.startsWith('image/')) {
    return processImageFile(file);
  }
  if (type === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return processPdfFile(file, { maxPages: options?.maxPdfPages });
  }
  if (type.startsWith('video/')) {
    return processVideoFile(file);
  }
  return processTextFile(file);
}

/**
 * Strips heavy base64 `imageDataUrls` from all earlier conversation turns before
 * sending follow-up requests, preserving filenames, metadata, extracted text, and
 * keeping visual bytes only on the latest user message for fast mobile uploads.
 */
export function stripHistoryAttachmentImages(messages: readonly AiMessage[]): AiMessage[] {
  let latestUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') {
      latestUserIdx = i;
      break;
    }
  }
  if (latestUserIdx <= 0) return [...messages];

  return messages.map((msg, idx) => {
    if (idx === latestUserIdx || !msg.attachments?.length) return msg;
    const hasImages = msg.attachments.some((att) => att.imageDataUrls && att.imageDataUrls.length > 0);
    if (!hasImages) return msg;
    return {
      ...msg,
      attachments: msg.attachments.map((att) => {
        if (!att.imageDataUrls || att.imageDataUrls.length === 0) return att;
        const { imageDataUrls: _dropped, ...rest } = att;
        return rest;
      }),
    };
  });
}

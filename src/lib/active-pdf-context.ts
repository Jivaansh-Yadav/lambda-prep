import { buildResourceDownloadUrl, inferDownloadContentType } from '@/lib/download-url';
import { getNormalizedItemMd5, type ResourceItem, type ResourceSource } from '@/lib/resources-data';

export const FLIKY_OPEN_CHAT_EVENT = 'lambda-prep:open-fliky-chat';
const MAX_IMPORT_PDF_BYTES = 20 * 1024 * 1024; // 20 MB safety guard for mobile memory

export interface ActiveStudyPdf {
  fileId: string;
  name: string;
  source: ResourceSource;
  sourcePath: '/resources/cisce' | '/resources/community';
  classSlug: string;
  subject: string;
  md5Checksum?: string | null | undefined;
  mimeType?: string | null | undefined;
  sizeBytes?: number | null | undefined;
  /** Relative in-app URL that opens this exact file directly. */
  url: string;
}

export interface FlikyOpenChatDetail {
  importActivePdf?: boolean | undefined;
  prefillPrompt?: string | undefined;
  attachFiles?: File[] | undefined;
  openPdfPicker?: boolean | undefined;
}

let currentActivePdf: ActiveStudyPdf | null = null;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const fn of listeners) fn();
}

/** Updates the currently active study PDF in memory (zero D1 writes). */
export function setActiveStudyPdf(next: ActiveStudyPdf | null): void {
  if (
    currentActivePdf?.fileId === next?.fileId &&
    currentActivePdf?.url === next?.url &&
    currentActivePdf?.name === next?.name
  ) {
    return;
  }
  currentActivePdf = next;
  emitChange();
}

export function getActiveStudyPdf(): ActiveStudyPdf | null {
  return currentActivePdf;
}

export function subscribeActiveStudyPdf(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Builds a relative in-app deep link (`/resources/cisce?...` or `/resources/community?...`). */
export function buildActivePdfPath(params: {
  sourcePath: '/resources/cisce' | '/resources/community';
  classSlug?: string | undefined;
  subject?: string | undefined;
  item: Pick<ResourceItem, 'id' | 'md5Checksum'>;
}): string {
  const q = new URLSearchParams();
  if (params.classSlug) q.set('class', params.classSlug);
  if (params.subject) q.set('subject', params.subject);
  const md5 = getNormalizedItemMd5(params.item);
  if (md5) q.set('md5', md5);
  else q.set('file', params.item.id);
  return `${params.sourcePath}?${q.toString()}`;
}

/** Fires the client event to expand Fliky's floating chat and optionally import the active PDF. */
export function dispatchOpenFlikyChat(detail?: FlikyOpenChatDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<FlikyOpenChatDetail>(FLIKY_OPEN_CHAT_EVENT, { detail }));
}

export interface AiPageContextPayload {
  pathname?: string | undefined;
  activePdf?:
    | {
        fileId: string;
        name: string;
        source: ResourceSource;
        classSlug: string;
        subject: string;
        url: string;
      }
    | undefined;
}

/** Builds a tiny, sanitized page + open PDF context payload for `askFlickyTalkie`. */
export function buildAiPageContext(
  pathname: string | undefined,
  activePdf: ActiveStudyPdf | null,
): AiPageContextPayload | undefined {
  const cleanPath = pathname?.trim().slice(0, 120);
  if (!cleanPath && !activePdf) return undefined;
  return {
    pathname: cleanPath || undefined,
    activePdf: activePdf
      ? {
          fileId: activePdf.fileId,
          name: activePdf.name.slice(0, 160),
          source: activePdf.source,
          classSlug: activePdf.classSlug.slice(0, 40),
          subject: activePdf.subject.slice(0, 80),
          url: activePdf.url.slice(0, 260),
        }
      : undefined,
  };
}

/** Formats live page + open PDF context as a compact 1–2 line system prompt suffix. */
export function formatActivePageContextForPrompt(
  ctx: AiPageContextPayload | null | undefined,
): string {
  if (!ctx) return '';
  const lines: string[] = [];
  if (ctx.pathname) {
    lines.push(`Current page: \`${ctx.pathname.slice(0, 120)}\``);
  }
  if (ctx.activePdf?.name) {
    const pdf = ctx.activePdf;
    lines.push(
      `Open PDF: "${pdf.name.slice(0, 140)}" (${pdf.source.toUpperCase()} · ${pdf.classSlug} · ${pdf.subject}) — link: \`${pdf.url.slice(0, 240)}\``,
    );
  }
  if (lines.length === 0) return '';
  return `\n\n[Live context — use naturally when relevant, no need to repeat it verbatim]\n${lines.join('\n')}`;
}

/** Loads an active/selected library file as a `File` object (offline cache first, then same-origin proxy). */
export async function loadStudyPdfAsFile(
  pdf: Pick<ActiveStudyPdf, 'fileId' | 'name' | 'md5Checksum' | 'mimeType' | 'sizeBytes'>,
): Promise<File> {
  if (pdf.sizeBytes && pdf.sizeBytes > MAX_IMPORT_PDF_BYTES) {
    throw new Error('This file is over 20 MB. Please download and attach specific pages or a smaller PDF.');
  }

  const { readOfflinePdfBytes } = await import('@/lib/offline-pdf-store');
  const cachedBytes = await readOfflinePdfBytes(pdf.fileId, pdf.sizeBytes, { kind: 'any' }).catch(
    () => null,
  );
  if (cachedBytes && cachedBytes.byteLength > 0) {
    if (cachedBytes.byteLength > MAX_IMPORT_PDF_BYTES) {
      throw new Error('This file is over 20 MB. Please attach specific pages instead.');
    }
    const mime = inferDownloadContentType(pdf.name, pdf.mimeType ?? null);
    const copy = new Uint8Array(cachedBytes.byteLength);
    copy.set(cachedBytes);
    return new File([copy.buffer], pdf.name, { type: mime });
  }

  const url = `${buildResourceDownloadUrl(pdf.fileId, 'attachment', pdf.md5Checksum)}&full=1`;
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`Could not load "${pdf.name}" (HTTP ${res.status}).`);
  }
  if (res.status === 206) {
    throw new Error(`Received only a partial copy of "${pdf.name}". Please retry.`);
  }
  const blob = await res.blob();
  if (blob.size === 0) {
    throw new Error('That file appears to be empty.');
  }
  if (blob.size > MAX_IMPORT_PDF_BYTES) {
    throw new Error('This file is over 20 MB. Please attach specific pages instead.');
  }
  const mime = inferDownloadContentType(pdf.name, blob.type || pdf.mimeType || null);
  return new File([blob], pdf.name, { type: mime });
}

export interface ParsedInternalLink {
  /** Relative path + query + hash, e.g. `/resources/cisce?class=icse-10&subject=Physics&md5=...`. */
  href: string;
  /** True when the link jumps directly to a specific PDF/resource (`?md5=` or `?file=`). */
  isPdfDeepLink: boolean;
}

const KNOWN_INTERNAL_PREFIXES = [
  '/resources',
  '/classes',
  '/timetables',
  '/bookmarks',
  '/offline',
  '/contribute',
  '/fliky-talkie',
] as const;

/** Parses same-origin or `lambda-prep.pages.dev` links for instant in-app navigation. */
export function parseInternalResourceLink(safeHref: string): ParsedInternalLink | null {
  if (!safeHref) return null;
  let rel = '';

  if (safeHref.startsWith('/') && !safeHref.startsWith('//')) {
    rel = safeHref;
  } else {
    try {
      const parsed = new URL(safeHref);
      const isCanonical = parsed.hostname === 'lambda-prep.pages.dev';
      const isSameOrigin =
        typeof window !== 'undefined' && parsed.origin === window.location.origin;
      if (!isCanonical && !isSameOrigin) return null;
      rel = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return null;
    }
  }

  const pathname = rel.split(/[?#]/, 1)[0] ?? '';
  const isKnown =
    pathname === '/' ||
    KNOWN_INTERNAL_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (!isKnown) return null;

  const isPdfDeepLink =
    (pathname === '/resources/cisce' || pathname === '/resources/community') &&
    /[?&](md5|file)=/.test(rel);

  return { href: rel, isPdfDeepLink };
}

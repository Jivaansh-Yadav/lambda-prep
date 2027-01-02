import type { AiAttachment } from './ai-types';

/** Exact NVIDIA NIM & Groq model IDs used for automatic routing and fallbacks. */
export const NEMOTRON_LIGHTNING_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
export const NEMOTRON_SUPER_VL_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const GROQ_FAST_MODEL = 'openai/gpt-oss-20b';
export const GROQ_STRONG_MODEL = 'openai/gpt-oss-120b';
export const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';

export const STREAM_MODEL_IDS = {
  groqFast: `groq:${GROQ_FAST_MODEL}`,
  groqStrong: `groq:${GROQ_STRONG_MODEL}`,
  groqVision: `groq:${GROQ_VISION_MODEL}`,
  nimLightning: `nim:${NEMOTRON_LIGHTNING_MODEL}`,
  nimSuperVl: `nim:${NEMOTRON_SUPER_VL_MODEL}`,
} as const;

export const MAX_ATTACHMENTS_PER_MESSAGE = 6;
export const MAX_IMAGES_PER_MESSAGE = 8;
export const MAX_EXTRACTED_TEXT_CHARS = 24_000;
export const MAX_SINGLE_IMAGE_DATA_URL_CHARS = 3_500_000;

/**
 * Automatically selects the fast text model or the multimodal Super VL model
 * when any image, PDF page render, or video keyframe is present.
 */
export function selectNemotronModel(hasImages: boolean): string {
  return hasImages ? NEMOTRON_SUPER_VL_MODEL : NEMOTRON_LIGHTNING_MODEL;
}

/** True when any attachment includes visual image frames for Nemotron Super VL. */
export function messageHasVisualAttachments(attachments?: ReadonlyArray<AiAttachment>): boolean {
  if (!attachments || attachments.length === 0) return false;
  return attachments.some((a) => Array.isArray(a.imageDataUrls) && a.imageDataUrls.length > 0);
}

/**
 * Cleans and normalizes common LLM Markdown / LaTeX / diagram formatting quirks
 * so replies render predictably in react-markdown + remark-math + KaTeX + Mermaid.
 */
function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      out += input[i];
    }
  }
  return out;
}

export function normalizeAssistantMarkdown(raw: string): string {
  if (!raw) return '';

  // Normalize line endings and strip stray null/control bytes (keep tab/newline).
  let text = stripControlChars(raw.replace(/\r\n?/g, '\n'));

  // Strip leaked thinking tags if a reasoning model emits them.
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trimStart();

  // Auto-close an unclosed fenced code block BEFORE normalizing fence language labels.
  const fenceMatches = text.match(/```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    text = `${text}\n\`\`\``;
  }

  // Protect fenced code blocks while applying math & layout fixes outside them.
  const segments = text.split(/(```[\s\S]*?```)/g);
  const fixedSegments = segments.map((segment, idx) => {
    if (idx % 2 === 1) {
      // Normalize mermaid / svg / ascii code fence language labels.
      return segment
        .replace(/^```mermaidjs\b/i, '```mermaid')
        .replace(/^```mmd\b/i, '```mermaid')
        .replace(/^```xml\+svg\b/i, '```svg');
    }

    let s = segment;

    // Unwrap display math wrapped in single backticks: `$$ ... $$` -> display block.
    s = s.replace(/`\s*\$\$([\s\S]*?)\$\$\s*`/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `\n\n$$\n${trimmed}\n$$\n\n` : '';
    });

    // Unwrap inline math wrapped in single backticks: `$ ... $` -> $...$.
    s = s.replace(/`\s*\$([^$\n]+?)\$\s*`/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `$${trimmed}$` : '';
    });

    // If a response was truncated right inside an opening `$$ ... backtick-math line, drop the dangling backtick.
    s = s.replace(/`\s*\$\$([^\n`$]*)$/, (_match, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `\n\n$$\n${trimmed}\n$$\n\n` : '';
    });

    // Convert LaTeX display brackets \[ ... \] to $$ ... $$ on their own lines.
    s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `\n\n$$\n${trimmed}\n$$\n\n` : '';
    });

    // Convert LaTeX inline parens \( ... \) to $...$.
    s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_match, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `$${trimmed}$` : '';
    });

    // Ensure headings have a blank line before them when glued to the prior sentence.
    s = s.replace(/([^\n])\n(#{1,6}\s+)/g, '$1\n\n$2');

    // Ensure markdown tables have a blank line before the header row.
    s = s.replace(/([^\n|])\n(\|[^\n]+\|\n\|[\s:|-]+\|)/g, '$1\n\n$2');

    // Collapse excessive blank lines.
    s = s.replace(/\n{3,}/g, '\n\n');

    return s;
  });

  text = fixedSegments.join('');

  return text.trim();
}

/** Validates image data URLs so only safe raster image payloads are forwarded to the API. */
export function isSafeImageDataUrl(value: string): boolean {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_SINGLE_IMAGE_DATA_URL_CHARS) return false;
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
}

/** Builds a safe href check for markdown links to block javascript:/data: schemes. */
export function sanitizeMarkdownUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (trimmed.startsWith('#')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Generates a concise conversation title from the first user prompt. */
export function deriveConversationTitle(firstText: string, attachments?: ReadonlyArray<AiAttachment>): string {
  const cleaned = firstText.replace(/\s+/g, ' ').trim();
  if (cleaned) {
    return cleaned.length > 48 ? `${cleaned.slice(0, 45).trimEnd()}…` : cleaned;
  }
  if (attachments && attachments.length > 0) {
    return attachments[0]!.name.slice(0, 48);
  }
  return 'New chat';
}

/** Formats attachment text blocks cleanly into the user message text sent to the model. */
export function buildAttachmentTextContext(attachments?: ReadonlyArray<AiAttachment>): string {
  if (!attachments || attachments.length === 0) return '';
  const parts: string[] = [];
  for (const att of attachments) {
    const header = `[Attached ${att.kind.toUpperCase()}: ${att.name}${att.metaLabel ? ` (${att.metaLabel})` : ''}]`;
    if (att.extractedText && att.extractedText.trim()) {
      const clipped = att.extractedText.trim().slice(0, MAX_EXTRACTED_TEXT_CHARS);
      parts.push(`${header}\n${clipped}`);
    } else if (att.imageDataUrls && att.imageDataUrls.length > 0) {
      parts.push(`${header} — ${att.imageDataUrls.length} visual frame${att.imageDataUrls.length === 1 ? '' : 's'} attached for inspection.`);
    } else {
      parts.push(header);
    }
  }
  return parts.join('\n\n');
}

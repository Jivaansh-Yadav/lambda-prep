import { createServerOnlyFn } from '@tanstack/react-start';
import { getEnvVar } from './db';
import {
  MAX_IMAGES_PER_MESSAGE,
  buildAttachmentTextContext,
  isSafeImageDataUrl,
  messageHasVisualAttachments,
  selectNemotronModel,
} from './ai-markdown';
import { formatFlickyHttpError } from './ai-error-format';
import type { AiChatResponse, AiMessage } from './ai-types';

const NVIDIA_CHAT_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_HISTORY_MESSAGES = 20;

export type NemotronKeyName = 'NVIDIA_FLICKY_API_KEY' | 'NVIDIA_ADMIN_API_KEY';

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type OpenAiMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAiContentPart[];
};

/** True when the requested NVIDIA API key is set in the runtime environment. */
export const isNemotronKeyConfigured = createServerOnlyFn((keyName: NemotronKeyName): boolean => {
  const value = getEnvVar(keyName)?.trim();
  return Boolean(value && value.length > 0);
});

export type AiErrorStyle = 'flicky' | 'exact';

function extractUpstreamErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return 'Empty response body.';
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: string | { message?: string; type?: string; code?: string | number };
      detail?: string;
      message?: string;
      title?: string;
    };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (parsed.error && typeof parsed.error === 'object') {
      const parts = [parsed.error.type, parsed.error.code, parsed.error.message]
        .filter((v) => v != null && String(v).trim().length > 0)
        .map((v) => String(v).trim());
      if (parts.length > 0) return parts.join(' · ');
    }
    const fallback = parsed.detail ?? parsed.message ?? parsed.title;
    if (typeof fallback === 'string' && fallback.trim()) return fallback.trim();
  } catch {
    // Plain text or HTML gateway body
  }
  if (/<\s*(?:!doctype|html|head|body|title|h1)\b/i.test(trimmed)) {
    return trimmed
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320);
  }
  return trimmed.slice(0, 420);
}

/**
 * Calls NVIDIA Nemotron via the OpenAI-compatible Chat Completions endpoint.
 * Automatically picks Lightning for text-only turns and Super VL whenever any
 * image / PDF page render / video frame is attached. Never leaks internal keys.
 */
export const callNemotronChat = createServerOnlyFn(
  async (params: {
    keyName: NemotronKeyName;
    systemPrompt: string;
    messages: AiMessage[];
    maxTokens?: number;
    temperature?: number;
    errorStyle?: AiErrorStyle;
  }): Promise<AiChatResponse> => {
    const errorStyle: AiErrorStyle = params.errorStyle ?? 'flicky';
    const apiKey = getEnvVar(params.keyName)?.trim();
    if (!apiKey) {
      return {
        ok: false,
        errorCode: 'missing_key',
        errorMessage: `AI assistant is not configured yet. Add ${params.keyName} to your server secrets and restart.`,
      };
    }

    const recent = params.messages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.isError)
      .slice(-MAX_HISTORY_MESSAGES);

    if (recent.length === 0) {
      return {
        ok: false,
        errorCode: 'invalid_input',
        errorMessage: 'Please enter a message or attach a file first.',
      };
    }

    // Detect visual attachments across the latest turn (and keep historical text context compact).
    let turnHasImages = false;
    let remainingImages = MAX_IMAGES_PER_MESSAGE;

    const apiMessages: OpenAiMessage[] = [{ role: 'system', content: params.systemPrompt }];

    for (let i = 0; i < recent.length; i += 1) {
      const msg = recent[i]!;
      const isLatestUser = i === recent.length - 1 && msg.role === 'user';
      const attachmentText = buildAttachmentTextContext(msg.attachments);
      const combinedText = [msg.content.trim(), attachmentText].filter(Boolean).join('\n\n');

      if (msg.role === 'user' && isLatestUser && messageHasVisualAttachments(msg.attachments)) {
        const parts: OpenAiContentPart[] = [
          {
            type: 'text',
            text: combinedText || 'Please examine the attached image(s) carefully and help explain them.',
          },
        ];
        for (const att of msg.attachments ?? []) {
          for (const url of att.imageDataUrls ?? []) {
            if (remainingImages <= 0) break;
            if (!isSafeImageDataUrl(url)) continue;
            parts.push({ type: 'image_url', image_url: { url } });
            remainingImages -= 1;
            turnHasImages = true;
          }
        }
        apiMessages.push({
          role: 'user',
          content: parts.length > 1 ? parts : combinedText,
        });
      } else {
        apiMessages.push({
          role: msg.role,
          content: combinedText || '...',
        });
      }
    }

    const model = selectNemotronModel(turnHasImages);
    const maxTokens = params.maxTokens ?? (turnHasImages ? 2400 : 2400);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(NVIDIA_CHAT_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
          accept: 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: apiMessages,
          temperature: params.temperature ?? (turnHasImages ? 0.25 : 0.45),
          top_p: 0.9,
          max_tokens: maxTokens,
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const status = response.status;
        const rawDetail = await response.text().catch(() => '');
        const cleanDetail = extractUpstreamErrorDetail(rawDetail);
        console.error(`[nemotron] HTTP ${status} for ${model}: ${cleanDetail.slice(0, 300)}`);

        const exactMessage = `HTTP ${status}${response.statusText ? ` ${response.statusText}` : ''} (${model}): ${cleanDetail}`;
        if (status === 401 || status === 403) {
          return {
            ok: false,
            errorCode: 'unauthorized',
            errorMessage: errorStyle === 'exact' ? exactMessage : formatFlickyHttpError(status),
          };
        }
        if (status === 429) {
          return {
            ok: false,
            errorCode: 'rate_limited',
            errorMessage: errorStyle === 'exact' ? exactMessage : formatFlickyHttpError(429),
          };
        }
        return {
          ok: false,
          errorCode: 'upstream',
          errorMessage: errorStyle === 'exact' ? exactMessage : formatFlickyHttpError(status),
        };
      }

      const data = (await response.json()) as {
        error?: unknown;
        choices?: Array<{
          finish_reason?: string | null;
          message?: {
            content?: string | null;
            reasoning_content?: string | null;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      if (data.error) {
        const errDetail = extractUpstreamErrorDetail(JSON.stringify({ error: data.error }));
        console.error(`[nemotron] API error payload for ${model}: ${errDetail}`);
        return {
          ok: false,
          errorCode: 'upstream',
          errorMessage:
            errorStyle === 'exact'
              ? `NVIDIA NIM API error (${model}): ${errDetail}`
              : formatFlickyHttpError(502),
        };
      }

      const choice = data.choices?.[0];
      const rawReply = choice?.message?.content;
      const visibleReply =
        typeof rawReply === 'string'
          ? rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/gi, '').trim()
          : '';

      if (!visibleReply) {
        const finishReason = choice?.finish_reason ?? 'none';
        const reasoningLen =
          typeof choice?.message?.reasoning_content === 'string'
            ? choice.message.reasoning_content.length
            : 0;
        const rawHadThink = typeof rawReply === 'string' && /<think>/i.test(rawReply);
        const promptTokens = data.usage?.prompt_tokens;
        const completionTokens = data.usage?.completion_tokens;

        console.error(
          `[nemotron] Empty visible content (${model}): finish_reason=${finishReason}, prompt_tokens=${promptTokens ?? '?'}, completion_tokens=${completionTokens ?? '?'}/${maxTokens}, reasoning_chars=${reasoningLen}, raw_len=${typeof rawReply === 'string' ? rawReply.length : 'null'}`,
        );

        return {
          ok: false,
          errorCode: 'upstream',
          errorMessage:
            errorStyle === 'exact'
              ? `Empty model output from ${model} (finish_reason=${finishReason}, choices=${data.choices?.length ?? 0}, prompt_tokens=${promptTokens ?? '?'}, completion_tokens=${completionTokens ?? '?'}/${maxTokens}, reasoning_chars=${reasoningLen}${rawHadThink ? ', unclosed_or_think_only=true' : ''}).`
              : 'Panik Panik!! Flicky opened its mouth and… silence came out! Try rephrasing your question once more.',
        };
      }

      return {
        ok: true,
        reply: rawReply!.trim(),
      };
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      const detail = error instanceof Error ? error.message : String(error);
      if (!isAbort) {
        console.error('[nemotron] request failed:', detail);
      }
      return {
        ok: false,
        errorCode: 'upstream',
        errorMessage:
          errorStyle === 'exact'
            ? isAbort
              ? `Upstream request timed out after ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s calling ${model}.`
              : `Upstream fetch error (${model}): ${detail}`
            : isAbort
              ? formatFlickyHttpError(504)
              : formatFlickyHttpError(502),
      };
    } finally {
      clearTimeout(timeoutId);
    }
  },
);

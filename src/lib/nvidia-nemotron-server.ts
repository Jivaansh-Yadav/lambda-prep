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
  }): Promise<AiChatResponse> => {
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
          max_tokens: params.maxTokens ?? (turnHasImages ? 2048 : 1600),
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const status = response.status;
        if (status === 401 || status === 403) {
          return {
            ok: false,
            errorCode: 'unauthorized',
            errorMessage: formatFlickyHttpError(status),
          };
        }
        if (status === 429) {
          return {
            ok: false,
            errorCode: 'rate_limited',
            errorMessage: formatFlickyHttpError(429),
          };
        }
        const detail = await response.text().catch(() => '');
        console.error(`[nemotron] HTTP ${status} for ${model}: ${detail.slice(0, 300)}`);
        return {
          ok: false,
          errorCode: 'upstream',
          errorMessage: formatFlickyHttpError(status),
        };
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const rawReply = data.choices?.[0]?.message?.content;
      if (typeof rawReply !== 'string' || !rawReply.trim()) {
        return {
          ok: false,
          errorCode: 'upstream',
          errorMessage:
            'Panik Panik!! Flicky opened its mouth and… silence came out! Try rephrasing your question once more.',
        };
      }

      return {
        ok: true,
        reply: rawReply.trim(),
      };
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      if (!isAbort) {
        console.error('[nemotron] request failed:', error instanceof Error ? error.message : String(error));
      }
      return {
        ok: false,
        errorCode: 'upstream',
        errorMessage: isAbort ? formatFlickyHttpError(504) : formatFlickyHttpError(502),
      };
    } finally {
      clearTimeout(timeoutId);
    }
  },
);

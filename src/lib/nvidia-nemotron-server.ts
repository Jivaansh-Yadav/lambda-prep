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
import {
  searchWebSearxng,
  shouldOfferWebSearch,
} from './ai-web-search-server';
import {
  fetchPublicGithubRawFile,
  shouldOfferGithubFileTool,
} from './fliky-public-wiki-server';
import type { AiChatResponse, AiMessage, AiSourceItem, AiStatusEventPayload } from './ai-types';

const NVIDIA_CHAT_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const TOOL_DECISION_TIMEOUT_MS = 14_000;

export const AI_DEFAULT_CONFIG = {
  requestTimeoutMs: 90_000,
  studentTimeoutMs: 90_000,
  maxHistoryMessages: 12,
  historyAttachmentTextCap: 2_400,
  studentMaxTokens: 2_800,
  adminMaxTokens: 4_096,
  adminSummaryMaxTokens: 4_096,
  studentTextTemp: 0.35,
  studentVisionTemp: 0.2,
  adminChatTemp: 0.25,
  adminSummaryTemp: 0.2,
  topP: 0.88,
} as const;

const REQUEST_TIMEOUT_MS = AI_DEFAULT_CONFIG.requestTimeoutMs;
const MAX_HISTORY_MESSAGES = AI_DEFAULT_CONFIG.maxHistoryMessages;
const HISTORY_ATTACHMENT_TEXT_CAP = AI_DEFAULT_CONFIG.historyAttachmentTextCap;

export type NemotronKeyName = 'NVIDIA_API_KEY' | 'NVIDIA_FLICKY_API_KEY' | 'NVIDIA_ADMIN_API_KEY' | 'NVIDIA_NIM_API_KEY';

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type OpenAiToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

type OpenAiMessage =
  | { role: 'system' | 'user'; content: string | OpenAiContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const WEB_SEARCH_TOOL = {
  type: 'function',
  function: {
    name: 'search_web',
    description:
      'Search the live web ONLY for time-sensitive updates (latest CISCE circulars, 2026/2027 exam announcements, recent news) or when the user explicitly asks to search online. Do NOT call for standard textbook concepts, math, or Lambda Prep UI actions.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Concise search query' },
      },
      required: ['query'],
    },
  },
} as const;

const GITHUB_FILE_TOOL = {
  type: 'function',
  function: {
    name: 'fetch_github_file',
    description:
      'Fetch a public frontend UI component, hook, helper, or student wiki file from the public Lambda Prep repository on GitHub (never admin/server/database files).',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Repo-relative public path (e.g. src/components/lambda-prep/footer-doodles.tsx or wiki/Timetables-and-Fliky.md)',
        },
      },
      required: ['path'],
    },
  },
} as const;

/** True when the requested NVIDIA API key is set in the runtime environment. */
export const isNemotronKeyConfigured = createServerOnlyFn((keyName: NemotronKeyName): boolean => {
  const primary = getEnvVar('NVIDIA_API_KEY')?.trim();
  if (primary) return true;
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
 * Incrementally strips `<think>...</think>` blocks from streamed tokens so
 * internal reasoning never flashes into the student/admin chat UI.
 */
export function createThinkTagFilter() {
  let pending = '';
  let insideThink = false;
  let sawThink = false;

  const push = (chunk: string): string => {
    if (!chunk) return '';
    pending += chunk;
    let out = '';

    while (pending.length > 0) {
      if (insideThink) {
        const endIdx = pending.search(/<\/think>/i);
        if (endIdx === -1) {
          // Retain short tail in case `</think>` splits across SSE chunks.
          if (pending.length > 8) pending = pending.slice(-8);
          return out;
        }
        const match = pending.slice(endIdx).match(/^<\/think>/i);
        pending = pending.slice(endIdx + (match?.[0].length ?? 8));
        insideThink = false;
        continue;
      }

      const startIdx = pending.search(/<think>/i);
      if (startIdx === -1) {
        // Hold back a potential partial `<think>` prefix at the chunk boundary.
        const lt = pending.lastIndexOf('<');
        if (lt !== -1 && pending.length - lt < 7) {
          const tail = pending.slice(lt).toLowerCase();
          if ('<think>'.startsWith(tail)) {
            out += pending.slice(0, lt);
            pending = pending.slice(lt);
            return out;
          }
        }
        out += pending;
        pending = '';
        return out;
      }

      out += pending.slice(0, startIdx);
      const match = pending.slice(startIdx).match(/^<think>/i);
      pending = pending.slice(startIdx + (match?.[0].length ?? 7));
      insideThink = true;
      sawThink = true;
    }

    return out;
  };

  const flush = (): string => {
    if (insideThink) {
      pending = '';
      return '';
    }
    const rest = pending;
    pending = '';
    return rest;
  };

  return {
    push,
    flush,
    get sawThink() {
      return sawThink;
    },
  };
}

export function prepareNemotronRequest(params: {
  keyName: NemotronKeyName;
  systemPrompt: string;
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  errorStyle?: AiErrorStyle;
  skipKeyCheck?: boolean;
}):
  | { ok: false; response: AiChatResponse }
  | {
      ok: true;
      apiKey: string;
      model: string;
      maxTokens: number;
      temperature: number;
      turnHasImages: boolean;
      lastUserText: string;
      apiMessages: OpenAiMessage[];
      errorStyle: AiErrorStyle;
    } {
  const errorStyle: AiErrorStyle = params.errorStyle ?? 'flicky';
  const apiKey =
    getEnvVar(params.keyName)?.trim() ||
    getEnvVar('NVIDIA_API_KEY')?.trim() ||
    getEnvVar('NVIDIA_NIM_API_KEY')?.trim() ||
    getEnvVar('NVIDIA_FLICKY_API_KEY')?.trim() ||
    getEnvVar('NVIDIA_ADMIN_API_KEY')?.trim() ||
    '';
  if (!apiKey && !params.skipKeyCheck) {
    return {
      ok: false,
      response: {
        ok: false,
        httpStatus: 503,
        errorCode: 'missing_key',
        errorMessage: `AI assistant is not configured yet. Add NVIDIA_API_KEY (or ${params.keyName}) to your server secrets and restart.`,
      },
    };
  }

  const recent = params.messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.isError)
    .slice(-MAX_HISTORY_MESSAGES);

  if (recent.length === 0) {
    return {
      ok: false,
      response: {
        ok: false,
        httpStatus: 400,
        errorCode: 'invalid_input',
        errorMessage: 'Please enter a message or attach a file first.',
      },
    };
  }

  let turnHasImages = false;
  let remainingImages = MAX_IMAGES_PER_MESSAGE;

  const apiMessages: OpenAiMessage[] = [{ role: 'system', content: params.systemPrompt }];

  for (let i = 0; i < recent.length; i += 1) {
    const msg = recent[i]!;
    const isLatestUser = i === recent.length - 1 && msg.role === 'user';
    const isRecentTurn = i >= recent.length - 4;
    const rawAttachmentText =
      isLatestUser || isRecentTurn
        ? buildAttachmentTextContext(msg.attachments)
        : (msg.attachments ?? [])
            .map((a) => `[Previously attached ${a.kind.toUpperCase()}: ${a.name}]`)
            .join(' ');
    const attachmentText =
      !isLatestUser && rawAttachmentText.length > HISTORY_ATTACHMENT_TEXT_CAP
        ? `${rawAttachmentText.slice(0, HISTORY_ATTACHMENT_TEXT_CAP)}\n…[truncated from earlier turn]`
        : rawAttachmentText;
    const combinedText = [msg.content.trim(), attachmentText].filter(Boolean).join('\n\n');

    if (msg.role === 'user' && isLatestUser && messageHasVisualAttachments(msg.attachments)) {
      const parts: OpenAiContentPart[] = [
        {
          type: 'text',
          text:
            combinedText ||
            'Please examine the attached image(s) carefully and help explain them.',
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
  const maxTokens = params.maxTokens ?? AI_DEFAULT_CONFIG.studentMaxTokens;
  const temperature =
    params.temperature ??
    (turnHasImages ? AI_DEFAULT_CONFIG.studentVisionTemp : AI_DEFAULT_CONFIG.studentTextTemp);
  const lastMsg = recent[recent.length - 1];
  const lastUserText = lastMsg?.role === 'user' ? lastMsg.content.trim() : '';

  return {
    ok: true,
    apiKey,
    model,
    maxTokens,
    temperature,
    turnHasImages,
    lastUserText,
    apiMessages,
    errorStyle,
  };
}

type SseChunkPayload = {
  error?: unknown;
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
};

/**
 * Streams NVIDIA Nemotron chat completions (`stream: true`) and invokes `onDelta`
 * for each visible text chunk as soon as it arrives. Strips `<think>...</think>` live.
 */
export const streamNemotronChat = createServerOnlyFn(
  async (params: {
    keyName: NemotronKeyName;
    systemPrompt: string;
    messages: AiMessage[];
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
    errorStyle?: AiErrorStyle;
    enableWebSearch?: boolean;
    enableGithubTool?: boolean;
    disableThinking?: boolean;
    onStatus?: (status: AiStatusEventPayload) => void;
    onSources?: (items: AiSourceItem[]) => void;
    onDelta?: (delta: string) => void;
    signal?: AbortSignal;
  }): Promise<AiChatResponse> => {
    const prepared = prepareNemotronRequest(params);
    if (!prepared.ok) return prepared.response;

    const { apiKey, model, maxTokens, temperature, turnHasImages, lastUserText, errorStyle } =
      prepared;
    const apiMessages: OpenAiMessage[] = [...prepared.apiMessages];
    const collectedSources: AiSourceItem[] = [];
    const effectiveTimeoutMs =
      params.timeoutMs === 0
        ? 0
        : typeof params.timeoutMs === 'number' &&
            Number.isFinite(params.timeoutMs) &&
            params.timeoutMs > 0
          ? params.timeoutMs
          : REQUEST_TIMEOUT_MS;

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId =
      effectiveTimeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, effectiveTimeoutMs)
        : null;
    const onExternalAbort = () => controller.abort();
    if (params.signal) {
      if (params.signal.aborted) controller.abort();
      else params.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      // Optional grounded web search + public UI GitHub file tool-call step.
      const offerWebTool = Boolean(params.enableWebSearch && !turnHasImages && shouldOfferWebSearch(lastUserText));
      const offerGithubTool = Boolean(params.enableGithubTool && !turnHasImages && shouldOfferGithubFileTool(lastUserText));
      const activeTools = [
        ...(offerGithubTool ? [GITHUB_FILE_TOOL] : []),
        ...(offerWebTool ? [WEB_SEARCH_TOOL] : []),
      ];

      if (activeTools.length > 0) {
        try {
          const decisionCtrl = new AbortController();
          const decisionTimer = setTimeout(() => decisionCtrl.abort(), TOOL_DECISION_TIMEOUT_MS);
          const forwardAbort = () => decisionCtrl.abort();
          controller.signal.addEventListener('abort', forwardAbort, { once: true });

          let decisionRes: Response | null = null;
          try {
            decisionRes = await fetch(NVIDIA_CHAT_ENDPOINT, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${apiKey}`,
              },
              body: JSON.stringify({
                model,
                messages: apiMessages,
                tools: activeTools,
                tool_choice: 'auto',
                max_tokens: 220,
                temperature: 0.1,
                stream: false,
              }),
              signal: decisionCtrl.signal,
            });
          } finally {
            clearTimeout(decisionTimer);
            controller.signal.removeEventListener('abort', forwardAbort);
          }

          if (decisionRes?.ok) {
            const decisionData = (await decisionRes.json()) as {
              choices?: Array<{
                message?: {
                  role?: string;
                  content?: string | null;
                  tool_calls?: OpenAiToolCall[];
                };
              }>;
            };
            const msg = decisionData.choices?.[0]?.message;
            const calls = (msg?.tool_calls ?? []).filter(
              (c) =>
                (offerWebTool && c.function?.name === 'search_web') ||
                (offerGithubTool && c.function?.name === 'fetch_github_file'),
            );

            if (calls.length > 0) {
              apiMessages.push({
                role: 'assistant',
                content: msg?.content ?? null,
                tool_calls: calls.slice(0, 3),
              });

              for (const call of calls.slice(0, 3)) {
                if (call.function.name === 'fetch_github_file') {
                  let repoPath = '';
                  try {
                    const parsedArgs = JSON.parse(call.function.arguments) as { path?: string };
                    if (typeof parsedArgs.path === 'string') repoPath = parsedArgs.path.trim();
                  } catch {
                    repoPath = '';
                  }

                  params.onStatus?.({
                    step: 'reading_sources',
                    message: repoPath ? `Checking UI guide (${repoPath})…` : 'Checking public site code…',
                  });

                  const fetched = await fetchPublicGithubRawFile(repoPath, controller.signal);
                  if (fetched.ok) {
                    const githubSource: AiSourceItem = {
                      kind: 'repo',
                      title: `Public UI: ${fetched.path}`,
                      url: `https://github.com/Jivaansh-Yadav/lambda-prep/blob/main/${fetched.path}`,
                      domain: 'github.com',
                    };
                    collectedSources.push(githubSource);
                    params.onSources?.([githubSource]);
                  }

                  apiMessages.push({
                    role: 'tool',
                    tool_call_id: call.id,
                    content: fetched.ok
                      ? fetched.content
                      : JSON.stringify({ error: fetched.error ?? 'Unavailable' }),
                  });
                  continue;
                }

                let searchQuery = lastUserText.slice(0, 140);
                try {
                  const parsedArgs = JSON.parse(call.function.arguments) as { query?: string };
                  if (typeof parsedArgs.query === 'string' && parsedArgs.query.trim()) {
                    searchQuery = parsedArgs.query.trim().slice(0, 200);
                  }
                } catch {
                  // Fallback to user text
                }

                params.onStatus?.({
                  step: 'searching_web',
                  message: `Searching other books & web: "${searchQuery}"`,
                });

                const { snippets, sources } = await searchWebSearxng(
                  searchQuery,
                  4,
                  controller.signal,
                );

                if (sources.length > 0) {
                  collectedSources.push(...sources);
                  params.onSources?.(sources);
                  params.onStatus?.({
                    step: 'reading_sources',
                    message: `Reading ${sources.length} source${sources.length === 1 ? '' : 's'}…`,
                  });

                  apiMessages.push({
                    role: 'tool',
                    tool_call_id: call.id,
                    content: JSON.stringify(snippets),
                  });
                } else {
                  apiMessages.push({
                    role: 'tool',
                    tool_call_id: call.id,
                    content: JSON.stringify([]),
                  });
                }
              }
            }
          }
        } catch {
          // Graceful fallback: skip search/tool step and stream directly.
        }
      }

      params.onStatus?.({ step: 'writing', message: 'Writing answer…' });

      const buildChatBody = (includeNoThink: boolean) =>
        JSON.stringify({
          model,
          messages: apiMessages,
          temperature,
          top_p: AI_DEFAULT_CONFIG.topP,
          max_tokens: maxTokens,
          stream: true,
          ...(includeNoThink ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        });

      const doChatFetch = (includeNoThink: boolean) =>
        fetch(NVIDIA_CHAT_ENDPOINT, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
            accept: 'text/event-stream, application/json',
          },
          body: buildChatBody(includeNoThink),
          signal: controller.signal,
        });

      let response = await doChatFetch(Boolean(params.disableThinking));

      if (!response.ok && response.status === 400 && params.disableThinking) {
        const retryCheck = await response.clone().text().catch(() => '');
        if (/chat_template_kwargs|enable_thinking|extra|unknown|unrecognized/i.test(retryCheck)) {
          response = await doChatFetch(false);
        }
      }

      if (!response.ok) {
        const status = response.status;
        const rawDetail = await response.text().catch(() => '');
        const cleanDetail = extractUpstreamErrorDetail(rawDetail);
        console.error(`[nemotron] HTTP ${status} for ${model}: ${cleanDetail.slice(0, 300)}`);

        const exactMessage = `HTTP ${status}${response.statusText ? ` ${response.statusText}` : ''} (${model}): ${cleanDetail}`;
        if (status === 401 || status === 403) {
          return {
            ok: false,
            httpStatus: status,
            errorCode: 'unauthorized',
            errorMessage: errorStyle === 'exact' ? exactMessage : formatFlickyHttpError(status),
          };
        }
        if (status === 429) {
          return {
            ok: false,
            httpStatus: 429,
            errorCode: 'rate_limited',
            errorMessage: errorStyle === 'exact' ? exactMessage : formatFlickyHttpError(429),
          };
        }
        return {
          ok: false,
          httpStatus: status,
          errorCode: 'upstream',
          errorMessage: errorStyle === 'exact' ? exactMessage : formatFlickyHttpError(status),
        };
      }

      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      const thinkFilter = createThinkTagFilter();
      let visibleReply = '';
      let finishReason = 'none';
      let reasoningLen = 0;
      let rawHadThink = false;
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;

      const emitVisible = (rawChunk: string) => {
        if (!rawChunk) return;
        const filtered = thinkFilter.push(rawChunk);
        if (filtered) {
          // Trim leading whitespace before the very first visible character.
          const piece = visibleReply.length === 0 ? filtered.trimStart() : filtered;
          if (piece) {
            visibleReply += piece;
            params.onDelta?.(piece);
          }
        }
      };

      // Handle rare non-SSE JSON response gracefully if upstream ignores stream=true.
      if (!contentType.includes('text/event-stream') || !response.body) {
        const data = (await response.json()) as SseChunkPayload;
        if (data.error) {
          const errDetail = extractUpstreamErrorDetail(JSON.stringify({ error: data.error }));
          return {
            ok: false,
            httpStatus: 502,
            errorCode: 'upstream',
            errorMessage:
              errorStyle === 'exact'
                ? `NVIDIA NIM API error (${model}): ${errDetail}`
                : formatFlickyHttpError(502),
          };
        }
        const choice = data.choices?.[0];
        finishReason = choice?.finish_reason ?? 'none';
        promptTokens = data.usage?.prompt_tokens;
        completionTokens = data.usage?.completion_tokens;
        const content = choice?.message?.content ?? choice?.delta?.content ?? '';
        reasoningLen = (choice?.message?.reasoning_content ?? '').length;
        emitVisible(content);
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let newlineIdx = buffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx).trim();
            buffer = buffer.slice(newlineIdx + 1);
            newlineIdx = buffer.indexOf('\n');

            if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;

            let parsed: SseChunkPayload;
            try {
              parsed = JSON.parse(dataStr) as SseChunkPayload;
            } catch {
              continue;
            }

            if (parsed.error) {
              const errDetail = extractUpstreamErrorDetail(JSON.stringify({ error: parsed.error }));
              return {
                ok: false,
                httpStatus: 502,
                errorCode: 'upstream',
                errorMessage:
                  errorStyle === 'exact'
                    ? `NVIDIA NIM API error (${model}): ${errDetail}`
                    : formatFlickyHttpError(502),
              };
            }

            if (parsed.usage?.prompt_tokens !== undefined) promptTokens = parsed.usage.prompt_tokens;
            if (parsed.usage?.completion_tokens !== undefined) {
              completionTokens = parsed.usage.completion_tokens;
            }

            const choice = parsed.choices?.[0];
            if (!choice) continue;
            if (choice.finish_reason) finishReason = choice.finish_reason;
            if (typeof choice.delta?.reasoning_content === 'string') {
              reasoningLen += choice.delta.reasoning_content.length;
            }
            const chunkText = choice.delta?.content ?? choice.message?.content ?? '';
            if (chunkText) emitVisible(chunkText);
          }
        }
      }

      const tail = thinkFilter.flush();
      if (tail) {
        const piece = visibleReply.length === 0 ? tail.trimStart() : tail;
        if (piece) {
          visibleReply += piece;
          params.onDelta?.(piece);
        }
      }
      rawHadThink = thinkFilter.sawThink;
      const finalReply = visibleReply.trim();

      if (!finalReply) {
        console.error(
          `[nemotron] Empty visible streamed content (${model}): finish_reason=${finishReason}, prompt_tokens=${promptTokens ?? '?'}, completion_tokens=${completionTokens ?? '?'}/${maxTokens}, reasoning_chars=${reasoningLen}`,
        );
        return {
          ok: false,
          httpStatus: 502,
          errorCode: 'upstream',
          errorMessage:
            errorStyle === 'exact'
              ? `Empty model output from ${model} (finish_reason=${finishReason}, prompt_tokens=${promptTokens ?? '?'}, completion_tokens=${completionTokens ?? '?'}/${maxTokens}, reasoning_chars=${reasoningLen}${rawHadThink ? ', unclosed_or_think_only=true' : ''}).`
              : 'Panik Panik!! Fliky opened its mouth and… silence came out! Try rephrasing your question once more.',
        };
      }

      return {
        ok: true,
        httpStatus: 200,
        reply: finalReply,
        sources: collectedSources.length > 0 ? collectedSources : undefined,
      };
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      const detail = error instanceof Error ? error.message : String(error);
      if (!isAbort) {
        console.error('[nemotron] streamed request failed:', detail);
      }
      const abortStatus = timedOut ? 504 : 499;
      return {
        ok: false,
        httpStatus: isAbort ? abortStatus : 502,
        errorCode: 'upstream',
        errorMessage:
          errorStyle === 'exact'
            ? isAbort
              ? timedOut
                ? `Upstream request timed out after ${Math.round(effectiveTimeoutMs / 1000)}s calling ${model}.`
                : `Request cancelled while calling ${model}.`
              : `Upstream fetch error (${model}): ${detail}`
            : isAbort
              ? formatFlickyHttpError(abortStatus)
              : formatFlickyHttpError(502),
      };
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (params.signal) {
        params.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  },
);

/**
 * Convenience wrapper used by non-SSE server functions (e.g. Admin executive summary)
 * — still executes with `stream: true` upstream for faster response handling.
 */
export const callNemotronChat = createServerOnlyFn(
  async (params: {
    keyName: NemotronKeyName;
    systemPrompt: string;
    messages: AiMessage[];
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
    errorStyle?: AiErrorStyle;
    enableGithubTool?: boolean;
    disableThinking?: boolean;
  }): Promise<AiChatResponse> => streamNemotronChat(params),
);

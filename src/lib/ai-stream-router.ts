import { STREAM_MODEL_IDS } from './ai-markdown';
import type { RouteMode } from './client-model-filter';

const RETRYABLE_STATUSES = new Set([400, 404, 408, 413, 429, 500, 502, 503, 504]);

const VISION_CAPABLE_MODELS = new Set<string>([
  STREAM_MODEL_IDS.nimSuperVl,
  STREAM_MODEL_IDS.groqVision,
]);

export const ROUTE_QUEUES: Record<RouteMode, readonly string[]> = {
  'text-only': [
    STREAM_MODEL_IDS.groqFast,
    STREAM_MODEL_IDS.nimLightning,
    STREAM_MODEL_IDS.groqStrong,
  ],
  'pdf-text': [
    STREAM_MODEL_IDS.groqStrong,
    STREAM_MODEL_IDS.nimSuperVl,
    STREAM_MODEL_IDS.nimLightning,
  ],
  vision: [
    STREAM_MODEL_IDS.nimSuperVl,
    STREAM_MODEL_IDS.groqVision,
  ],
  admin: [
    STREAM_MODEL_IDS.nimSuperVl,
    STREAM_MODEL_IDS.groqStrong,
    STREAM_MODEL_IDS.groqFast,
    STREAM_MODEL_IDS.nimLightning,
  ],
};

export interface StreamRouterEnv {
  GROQ_API_KEY?: string | undefined;
  GROK_API_KEY?: string | undefined;
  NVIDIA_API_KEY?: string | undefined;
  NVIDIA_NIM_API_KEY?: string | undefined;
  NVIDIA_FLICKY_API_KEY?: string | undefined;
  NVIDIA_ADMIN_API_KEY?: string | undefined;
}

/** Strips multimodal `image_url` parts when falling back to a text-only model so upstream never throws HTTP 400. */
export function adaptMessagesForModel(messages: unknown[], modelEntry: string): unknown[] {
  if (VISION_CAPABLE_MODELS.has(modelEntry)) {
    return messages;
  }
  return messages.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const msg = raw as { role?: string; content?: unknown };
    if (!Array.isArray(msg.content)) return raw;
    const textParts: string[] = [];
    let droppedImages = 0;
    for (const part of msg.content) {
      if (!part || typeof part !== 'object') continue;
      const p = part as { type?: string; text?: string };
      if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) {
        textParts.push(p.text.trim());
      } else if (p.type === 'image_url') {
        droppedImages += 1;
      }
    }
    if (droppedImages > 0) {
      textParts.push(
        `[Note: ${droppedImages} image attachment${droppedImages === 1 ? '' : 's'} omitted because the visual model is temporarily unavailable.]`,
      );
    }
    return {
      ...msg,
      content: textParts.join('\n\n') || '...',
    };
  });
}

function resolveProviderApiKey(provider: string, isAdmin: boolean, env: StreamRouterEnv): string | undefined {
  if (provider === 'groq') {
    return env.GROQ_API_KEY?.trim() || env.GROK_API_KEY?.trim() || undefined;
  }
  if (isAdmin) {
    return (
      env.NVIDIA_ADMIN_API_KEY?.trim() ||
      env.NVIDIA_API_KEY?.trim() ||
      env.NVIDIA_NIM_API_KEY?.trim() ||
      env.NVIDIA_FLICKY_API_KEY?.trim() ||
      undefined
    );
  }
  return (
    env.NVIDIA_FLICKY_API_KEY?.trim() ||
    env.NVIDIA_API_KEY?.trim() ||
    env.NVIDIA_NIM_API_KEY?.trim() ||
    env.NVIDIA_ADMIN_API_KEY?.trim() ||
    undefined
  );
}

export function resolveCandidateQueue(
  routeMode: RouteMode,
  options?: { isAdmin?: boolean | undefined; preferredModel?: string | undefined; excludeModels?: string[] | undefined },
): string[] {
  const baseQueue = ROUTE_QUEUES[routeMode] ?? ROUTE_QUEUES['text-only'];
  let candidates: string[] = [...baseQueue];
  if (
    options?.isAdmin &&
    options.preferredModel &&
    options.preferredModel !== 'auto' &&
    baseQueue.includes(options.preferredModel)
  ) {
    candidates = [options.preferredModel, ...baseQueue.filter((m) => m !== options.preferredModel)];
  }
  const excluded = options?.excludeModels ?? [];
  const filtered = candidates.filter((entry) => !excluded.includes(entry));
  return filtered.length > 0 ? filtered : candidates;
}

export async function fetchUpstreamStreamWithFallback(opts: {
  routeMode: RouteMode;
  excludeModels?: string[] | undefined;
  preferredModel?: string | undefined;
  isAdmin?: boolean | undefined;
  messages: unknown[];
  temperature?: number | undefined;
  maxTokens?: number | undefined;
  env: StreamRouterEnv;
  externalSignal?: AbortSignal | undefined;
}): Promise<{ upstreamResponse: Response; modelUsed: string }> {
  const {
    routeMode,
    excludeModels = [],
    preferredModel,
    isAdmin = false,
    messages,
    temperature = 0.4,
    maxTokens = 2800,
    env,
    externalSignal,
  } = opts;

  const finalCandidates = resolveCandidateQueue(routeMode, {
    isAdmin,
    preferredModel,
    excludeModels,
  });

  let lastError = 'No upstream models available';
  let lastHttpStatus: number | null = null;
  let missingKeyCount = 0;

  for (const entry of finalCandidates) {
    const colonIdx = entry.indexOf(':');
    const provider = entry.slice(0, colonIdx);
    const model = entry.slice(colonIdx + 1);
    const isGroq = provider === 'groq';

    const endpoint = isGroq
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://integrate.api.nvidia.com/v1/chat/completions';

    const apiKey = resolveProviderApiKey(provider, isAdmin, env);

    if (!apiKey) {
      missingKeyCount += 1;
      lastError = `Missing API key for ${provider}`;
      continue;
    }

    const adaptedMessages = adaptMessagesForModel(messages, entry);

    // 8-second timeout to establish connection & receive response headers
    const connectController = new AbortController();
    const connectTimer = setTimeout(() => connectController.abort(), 8000);

    const onExternalAbort = () => connectController.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify({
          model,
          messages: adaptedMessages,
          stream: true,
          temperature,
          max_tokens: maxTokens,
        }),
        signal: connectController.signal,
      });

      clearTimeout(connectTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (!res.ok || !res.body) {
        const rawErr = await res.text().catch(() => '');
        const snippet = rawErr.replace(/\s+/g, ' ').trim().slice(0, 240);
        lastHttpStatus = res.status || 502;
        lastError = `${entry} returned HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`;
        console.warn(`[ai-stream-router] ${lastError}`);
        if (RETRYABLE_STATUSES.has(res.status)) continue;
        const err = new Error(lastError) as Error & { httpStatus?: number };
        err.httpStatus = lastHttpStatus;
        throw err;
      }

      return { upstreamResponse: res, modelUsed: entry };
    } catch (err) {
      clearTimeout(connectTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (externalSignal?.aborted) {
        const abortErr = new Error('Client aborted request') as Error & { httpStatus?: number };
        abortErr.httpStatus = 499;
        throw abortErr;
      }

      if (err instanceof Error && err.name === 'AbortError') {
        lastHttpStatus = 504;
      }
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[ai-stream-router] ${entry} failed: ${lastError}`);
      continue;
    }
  }

  const finalStatus =
    missingKeyCount === finalCandidates.length && finalCandidates.length > 0
      ? 503
      : (lastHttpStatus ?? 502);
  const finalErr = new Error(`All fallback models failed: ${lastError}`) as Error & {
    httpStatus?: number;
  };
  finalErr.httpStatus = finalStatus;
  throw finalErr;
}

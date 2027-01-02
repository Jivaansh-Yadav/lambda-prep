import type { RouteMode } from './client-model-filter';

const RETRYABLE_STATUSES = new Set([400, 408, 413, 429, 500, 502, 503, 504]);

const ROUTE_QUEUES: Record<RouteMode, readonly string[]> = {
  'text-only': [
    'groq:openai/gpt-oss-20b',
    'nim:nvidia/nemotron-3.5-lightning',
    'groq:openai/gpt-oss-120b',
  ],
  'pdf-text': [
    'groq:openai/gpt-oss-120b',
    'nim:nvidia/nemotron-3.5-super-vl',
  ],
  vision: [
    'nim:nvidia/nemotron-3.5-super-vl',
    'groq:qwen/qwen3.8-27b',
  ],
  admin: [
    'nim:nvidia/nemotron-3.5-super-vl',
    'groq:openai/gpt-oss-120b',
    'groq:openai/gpt-oss-20b',
  ],
};

export interface StreamRouterEnv {
  GROQ_API_KEY?: string;
  GROK_API_KEY?: string;
  NVIDIA_API_KEY?: string;
  NVIDIA_NIM_API_KEY?: string;
  NVIDIA_FLICKY_API_KEY?: string;
  NVIDIA_ADMIN_API_KEY?: string;
}

export async function fetchUpstreamStreamWithFallback(opts: {
  routeMode: RouteMode;
  excludeModels?: string[];
  preferredModel?: string;
  isAdmin?: boolean;
  messages: unknown[];
  temperature?: number;
  maxTokens?: number;
  env: StreamRouterEnv;
  externalSignal?: AbortSignal;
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

  const baseQueue = ROUTE_QUEUES[routeMode] ?? ROUTE_QUEUES['text-only'];

  let candidates: string[] = [...baseQueue];
  if (isAdmin && preferredModel && preferredModel !== 'auto' && baseQueue.includes(preferredModel)) {
    candidates = [preferredModel, ...baseQueue.filter((m) => m !== preferredModel)];
  }

  const queue = candidates.filter((entry) => !excludeModels.includes(entry));
  const finalCandidates = queue.length > 0 ? queue : candidates;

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

    const apiKey = isGroq
      ? (env.GROQ_API_KEY?.trim() || env.GROK_API_KEY?.trim())
      : (env.NVIDIA_API_KEY?.trim() || env.NVIDIA_NIM_API_KEY?.trim() || env.NVIDIA_FLICKY_API_KEY?.trim() || env.NVIDIA_ADMIN_API_KEY?.trim());

    if (!apiKey) {
      missingKeyCount += 1;
      lastError = `Missing API key for ${provider}`;
      continue;
    }

    // 6-second timeout to establish connection & receive headers
    const connectController = new AbortController();
    const connectTimer = setTimeout(() => connectController.abort(), 6000);

    const onExternalAbort = () => connectController.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          temperature,
          max_tokens: maxTokens,
        }),
        signal: connectController.signal,
      });

      clearTimeout(connectTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (!res.ok || !res.body) {
        lastHttpStatus = res.status || 502;
        lastError = `${entry} returned HTTP ${res.status}`;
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

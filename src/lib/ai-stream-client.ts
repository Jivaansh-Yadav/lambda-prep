import type { AiChatResponse, AiSourceItem, AiStatusEventPayload } from './ai-types';
import { logDevEvent, logHttpError, logSilentError } from './dev-console';

export const FLICKY_STREAM_ENDPOINT = '/api/ai/flicky-stream';
export const ADMIN_STREAM_ENDPOINT = '/api/ai/admin-stream';

export type AiStreamEvent =
  | { type: 'status'; step: string; message: string }
  | { type: 'sources'; items: AiSourceItem[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; httpStatus?: number | undefined; cached?: boolean | undefined; modelUsed?: string | undefined }
  | { type: 'error'; message: string; httpStatus?: number | undefined; errorCode?: AiChatResponse['errorCode'] };

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError';
}

function formatTimeoutSeconds(timeoutMs?: number): number {
  return Math.max(1, Math.round((timeoutMs ?? 95_000) / 1000));
}

/**
 * Consumes an SSE stream from `/api/ai/flicky-stream` or `/api/ai/admin-stream`,
 * forwarding live status steps, cited sources, and coalescing token renders via
 * `requestAnimationFrame` for smooth 60fps updates.
 */
export async function streamAiChatRequest(params: {
  endpoint: string;
  body: Record<string, unknown>;
  onUpdate: (fullText: string) => void;
  onStatus?: (status: AiStatusEventPayload) => void;
  onSources?: (items: AiSourceItem[]) => void;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<AiChatResponse> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId =
    typeof params.timeoutMs === 'number' && Number.isFinite(params.timeoutMs) && params.timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, params.timeoutMs)
      : null;
  const onExternalAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) controller.abort();
    else params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const cleanupTimers = () => {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    if (params.signal) params.signal.removeEventListener('abort', onExternalAbort);
  };

  let response: Response;
  try {
    response = await fetch(params.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body: JSON.stringify(params.body),
      credentials: 'same-origin',
      signal: controller.signal,
    });
  } catch (err) {
    cleanupTimers();
    const elapsedMs = Math.round(nowMs() - startedAt);
    if (timedOut) {
      const secs = formatTimeoutSeconds(params.timeoutMs);
      logHttpError('ai', {
        status: 504,
        endpoint: params.endpoint,
        method: 'POST',
        elapsedMs,
        reason: `Timed out after ${secs}s before response headers`,
      });
      return {
        ok: false,
        httpStatus: 504,
        elapsedMs,
        errorCode: 'upstream',
        errorMessage: '504',
      };
    }
    if (isAbortError(err)) {
      logHttpError('ai', {
        status: 499,
        endpoint: params.endpoint,
        method: 'POST',
        elapsedMs,
        reason: 'Request cancelled before response',
      });
      return {
        ok: false,
        httpStatus: 499,
        elapsedMs,
        errorCode: 'upstream',
        errorMessage: 'Request cancelled.',
      };
    }
    throw err;
  }

  if (!response.ok) {
    cleanupTimers();
    const elapsedMs = Math.round(nowMs() - startedAt);
    const raw = await response.text().catch((err) => {
      logSilentError('ai', `Failed reading error body from ${params.endpoint}`, err);
      return '';
    });
    const reason = raw.trim() || response.statusText || `HTTP ${response.status}`;
    logHttpError('ai', {
      status: response.status,
      endpoint: params.endpoint,
      method: 'POST',
      elapsedMs,
      retryAfter: response.headers.get('retry-after'),
      reason,
    });
    return {
      ok: false,
      httpStatus: response.status,
      elapsedMs,
      errorCode:
        response.status === 401 || response.status === 403
          ? 'unauthorized'
          : response.status === 429
            ? 'rate_limited'
            : 'upstream',
      errorMessage: raw.trim() || `HTTP ${response.status}`,
    };
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('text/event-stream') || !response.body) {
    cleanupTimers();
    const elapsedMs = Math.round(nowMs() - startedAt);
    const fallback = (await response.json().catch((err) => {
      logSilentError('ai', `Unexpected non-SSE body from ${params.endpoint}`, err);
      return null;
    })) as AiChatResponse | null;
    if (!fallback) {
      logHttpError('ai', {
        status: 502,
        endpoint: params.endpoint,
        method: 'POST',
        elapsedMs,
        reason: 'Unexpected non-streaming response',
      });
      return {
        ok: false,
        httpStatus: 502,
        elapsedMs,
        errorCode: 'upstream',
        errorMessage: 'Unexpected non-streaming response from AI endpoint.',
      };
    }
    return { ...fallback, elapsedMs: fallback.elapsedMs ?? elapsedMs };
  }

  const cacheHeader = response.headers.get('x-fliky-cache');
  const modelUsed = response.headers.get('x-fliky-model') ?? undefined;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let sources: AiSourceItem[] = [];
  let rafId: number | null = null;
  let dirty = false;
  let lastError: AiChatResponse | null = null;
  let doneStatus = 200;
  let resolvedModelUsed = modelUsed;
  let cacheHit = cacheHeader === 'HIT';
  let firstDeltaMs: number | null = null;
  let chunkCount = 0;
  let streamReadFailure: 'timeout' | 'abort' | 'input' | null = null;

  const mergeSources = (incoming: AiSourceItem[]) => {
    const seen = new Set(sources.map((s) => `${s.url}|${s.title}`));
    const next = [...sources];
    for (const item of incoming) {
      if (!item || typeof item.url !== 'string' || typeof item.title !== 'string') continue;
      const key = `${item.url}|${item.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      next.push(item);
    }
    sources = next.slice(0, 12);
    params.onSources?.(sources);
  };

  const flushUi = () => {
    rafId = null;
    if (!dirty) return;
    dirty = false;
    params.onUpdate(fullText);
  };

  const scheduleUi = () => {
    dirty = true;
    if (rafId !== null) return;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(flushUi);
    } else {
      flushUi();
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunkCount += 1;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        sepIdx = buffer.indexOf('\n\n');

        const dataLines = frame
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length === 0) continue;

        let ev: AiStreamEvent;
        try {
          ev = JSON.parse(dataLines.join('')) as AiStreamEvent;
        } catch (err) {
          logSilentError('stream', 'Skipped malformed SSE frame', err);
          continue;
        }

        if (ev.type === 'status' && typeof ev.message === 'string') {
          params.onStatus?.({ step: ev.step || 'working', message: ev.message });
        } else if (ev.type === 'sources' && Array.isArray(ev.items)) {
          mergeSources(ev.items);
        } else if (ev.type === 'delta' && typeof ev.text === 'string' && ev.text.length > 0) {
          if (firstDeltaMs === null) {
            firstDeltaMs = Math.round(nowMs() - startedAt);
          }
          fullText += ev.text;
          scheduleUi();
        } else if (ev.type === 'done') {
          if (ev.httpStatus) doneStatus = ev.httpStatus;
          if (ev.cached) cacheHit = true;
          if (typeof ev.modelUsed === 'string' && ev.modelUsed) resolvedModelUsed = ev.modelUsed;
        } else if (ev.type === 'error') {
          const status = ev.httpStatus ?? 502;
          logHttpError('ai', {
            status,
            endpoint: params.endpoint,
            method: 'POST',
            elapsedMs: Math.round(nowMs() - startedAt),
            reason: ev.message,
          });
          lastError = {
            ok: false,
            httpStatus: status,
            elapsedMs: Math.round(nowMs() - startedAt),
            errorCode: ev.errorCode ?? 'upstream',
            errorMessage: ev.message,
          };
        }
      }
    }
  } catch (err) {
    if (timedOut) {
      streamReadFailure = 'timeout';
      logDevEvent('stream', `Stream timed out mid-reply (${formatTimeoutSeconds(params.timeoutMs)}s)`, {
        level: 'warn',
        detail: `${fullText.length} chars received`,
      });
    } else if (isAbortError(err)) {
      streamReadFailure = 'abort';
      logDevEvent('stream', 'Stream cancelled by caller', {
        level: 'warn',
        detail: `${fullText.length} chars received`,
      });
    } else {
      streamReadFailure = 'input';
      logSilentError('stream', `Input stream interrupted (${params.endpoint})`, err);
    }
  } finally {
    cleanupTimers();
    try {
      void reader.cancel().catch(() => {});
    } catch {
      // already closed
    }
    if (rafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (dirty && fullText) {
      params.onUpdate(fullText);
    }
  }

  const totalMs = Math.round(nowMs() - startedAt);

  if (streamReadFailure === 'timeout') {
    const secs = formatTimeoutSeconds(params.timeoutMs);
    logHttpError('stream', {
      status: fullText.trim() ? 206 : 504,
      endpoint: params.endpoint,
      method: 'POST',
      elapsedMs: totalMs,
      reason: `Stream timeout after ${secs}s (${fullText.length} chars received)`,
    });
    if (fullText.trim()) {
      params.onUpdate(fullText.trimEnd());
      return {
        ok: true,
        httpStatus: 206,
        cached: cacheHit || undefined,
        elapsedMs: totalMs,
        modelUsed,
        reply: fullText.trimEnd(),
        sources: sources.length > 0 ? sources : undefined,
      };
    }
    return {
      ok: false,
      httpStatus: 504,
      elapsedMs: totalMs,
      modelUsed,
      errorCode: 'upstream',
      errorMessage: '504',
    };
  }

  if (streamReadFailure === 'input') {
    logHttpError('stream', {
      status: fullText.trim().length > 40 ? 206 : 502,
      endpoint: params.endpoint,
      method: 'POST',
      elapsedMs: totalMs,
      reason: `Input stream interrupted (${fullText.length} chars received)`,
    });
    if (fullText.trim().length > 40) {
      params.onUpdate(fullText.trimEnd());
      return {
        ok: true,
        httpStatus: 206,
        cached: cacheHit || undefined,
        elapsedMs: totalMs,
        modelUsed,
        reply: fullText.trimEnd(),
        sources: sources.length > 0 ? sources : undefined,
      };
    }
    return {
      ok: false,
      httpStatus: 502,
      elapsedMs: totalMs,
      modelUsed,
      errorCode: 'upstream',
      errorMessage: '502',
    };
  }

  if (streamReadFailure === 'abort') {
    if (fullText.trim()) {
      logHttpError('stream', {
        status: 206,
        endpoint: params.endpoint,
        method: 'POST',
        elapsedMs: totalMs,
        reason: `Stream cancelled mid-reply (${fullText.length} chars received)`,
      });
      return {
        ok: true,
        httpStatus: 206,
        cached: cacheHit || undefined,
        elapsedMs: totalMs,
        modelUsed,
        reply: fullText,
        sources: sources.length > 0 ? sources : undefined,
      };
    }
    logHttpError('stream', {
      status: 499,
      endpoint: params.endpoint,
      method: 'POST',
      elapsedMs: totalMs,
      reason: 'Stream aborted before output',
    });
    return {
      ok: false,
      httpStatus: 499,
      elapsedMs: totalMs,
      modelUsed,
      errorCode: 'upstream',
      errorMessage: 'Request cancelled.',
    };
  }

  if (lastError) {
    if (!fullText.trim()) {
      return { ...lastError, modelUsed: modelUsed ?? lastError.modelUsed, elapsedMs: lastError.elapsedMs ?? totalMs };
    }
    const partialReply = fullText.trimEnd();
    params.onUpdate(partialReply);
    return {
      ok: true,
      httpStatus: 206,
      cached: cacheHit || undefined,
      elapsedMs: totalMs,
      modelUsed,
      reply: partialReply,
      sources: sources.length > 0 ? sources : undefined,
    };
  }
  if (!fullText.trim()) {
    logHttpError('stream', {
      status: 502,
      endpoint: params.endpoint,
      method: 'POST',
      elapsedMs: totalMs,
      reason: 'Empty streamed response',
    });
    return {
      ok: false,
      httpStatus: 502,
      elapsedMs: totalMs,
      modelUsed,
      errorCode: 'upstream',
      errorMessage: 'Empty streamed response.',
    };
  }

  if (cacheHit) {
    logDevEvent('cache', 'Fliky quick-notes HIT', {
      detail: `${totalMs}ms · ${fullText.length} chars · ${chunkCount} chunks`,
    });
  } else {
    logDevEvent('stream', 'SSE reply complete', {
      detail: `TTFT ${firstDeltaMs ?? totalMs}ms · total ${totalMs}ms · ${chunkCount} chunks · ${fullText.length} chars`,
    });
  }

  return {
    ok: true,
    httpStatus: doneStatus,
    cached: cacheHit || undefined,
    elapsedMs: totalMs,
    modelUsed: resolvedModelUsed,
    reply: fullText,
    sources: sources.length > 0 ? sources : undefined,
  };
}

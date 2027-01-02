import { ADMIN_SESSION_COOKIE, verifyAdminSessionToken } from './admin-token';
import { buildAdminChatPromptBundle } from './ai-admin-context-server';
import {
  buildStudentAnswerCacheKey,
  getCachedStudentAnswer,
  setCachedStudentAnswer,
} from './ai-answer-cache';
import { buildFlickySystemPrompt } from './ai-context-server';
import { buildFlikyLibrarySteps, isCasualOrSiteControlQuery } from './ai-web-search-server';
import { searchAndReadCisceLibrary } from './cisce-rag-server';
import { selectPublicWikiContext } from './fliky-public-wiki-server';
import type { AiPageContextPayload } from './active-pdf-context';
import type { AiStreamEvent } from './ai-stream-client';
import type { AdminAnalyticsContextPayload, AiAttachment, AiMessage } from './ai-types';
import { getDb, getEnvVar, nowIso, todayIST } from './db';
import {
  buildServerFallbackUserId,
  extractLatestStudentPrompt,
  normalizeFlickyPromptOutcome,
  sanitizeFlickyUserId,
} from './flicky-prompt-log';
import { STREAM_MODEL_IDS } from './ai-markdown';
import { fetchUpstreamStreamWithFallback } from './ai-stream-router';
import type { RouteMode } from './client-model-filter';
import { AI_DEFAULT_CONFIG, createThinkTagFilter, prepareNemotronRequest } from './nvidia-nemotron-server';
import { RateLimiter, formatRetryAfter } from './rate-limit';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';

const MAX_BODY_BYTES = 2.5 * 1024 * 1024;
const STUDENT_MINUTE_LIMIT = { max: 10, windowMs: 60_000 };
const studentMinuteLimiter = new RateLimiter({ maxEntries: 5_000 });
const activeStudentStreams = new Set<string>();

function readClientIpFromRequest(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get('x-forwarded-for');
  const firstHop = forwarded?.split(',')[0]?.trim();
  if (firstHop) return firstHop;
  return 'unknown';
}

function readCookieFromRequest(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (!header) return undefined;
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length);
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}

/** Raw-Worker-safe admin cookie check (never calls TanStack Start ALS getCookie). */
async function isAdminAuthenticatedFromRequest(request: Request): Promise<boolean> {
  const secret = getEnvVar('ADMIN_SESSION_SECRET')?.trim() || getEnvVar('ADMIN_PASSCODE')?.trim();
  if (!secret) return false;
  const token = readCookieFromRequest(request, ADMIN_SESSION_COOKIE);
  if (!token) return false;
  try {
    return await verifyAdminSessionToken(token, secret);
  } catch (err) {
    console.error('[ai-stream] admin token verification failed:', err);
    return false;
  }
}

function sanitizeSelectedFiles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 180)
    .map((v) => v.trim())
    .slice(0, 8);
}

function sanitizeAttachments(raw: unknown): AiAttachment[] {
  if (!Array.isArray(raw)) return [];
  const clean: AiAttachment[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<AiAttachment>;
    if (!obj.name || typeof obj.name !== 'string') continue;
    const kind =
      obj.kind === 'image' || obj.kind === 'pdf' || obj.kind === 'video' || obj.kind === 'text'
        ? obj.kind
        : 'text';
    clean.push({
      id: typeof obj.id === 'string' ? obj.id.slice(0, 64) : `att-${clean.length}`,
      name: obj.name.slice(0, 140),
      mimeType: typeof obj.mimeType === 'string' ? obj.mimeType.slice(0, 100) : 'application/octet-stream',
      size: typeof obj.size === 'number' && Number.isFinite(obj.size) ? Math.max(0, Math.trunc(obj.size)) : 0,
      kind,
      imageDataUrls: Array.isArray(obj.imageDataUrls)
        ? obj.imageDataUrls.filter((u): u is string => typeof u === 'string').slice(0, 4)
        : undefined,
      extractedText: typeof obj.extractedText === 'string' ? obj.extractedText.slice(0, 22_000) : undefined,
      metaLabel: typeof obj.metaLabel === 'string' ? obj.metaLabel.slice(0, 80) : undefined,
    });
  }
  return clean;
}

function sanitizeMessages(raw: unknown): AiMessage[] {
  if (!Array.isArray(raw)) return [];
  const clean: AiMessage[] = [];
  for (const item of raw.slice(-24)) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Partial<AiMessage>;
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const content = typeof msg.content === 'string' ? msg.content.slice(0, 16_000) : '';
    const attachments = sanitizeAttachments(msg.attachments);
    if (!content.trim() && attachments.length === 0) continue;
    clean.push({
      id: typeof msg.id === 'string' ? msg.id.slice(0, 64) : `m-${clean.length}`,
      role: msg.role,
      content,
      createdAt: typeof msg.createdAt === 'string' ? msg.createdAt : new Date().toISOString(),
      attachments: attachments.length > 0 ? attachments : undefined,
      isError: Boolean(msg.isError),
    });
  }
  return clean;
}

function sanitizePageContext(raw: unknown): AiPageContextPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const pathname =
    typeof obj.pathname === 'string' && obj.pathname.startsWith('/')
      ? obj.pathname.slice(0, 120)
      : undefined;
  let activePdf: AiPageContextPayload['activePdf'];
  if (obj.activePdf && typeof obj.activePdf === 'object') {
    const p = obj.activePdf as Record<string, unknown>;
    const fileId = typeof p.fileId === 'string' ? p.fileId.slice(0, 128) : '';
    const name = typeof p.name === 'string' ? p.name.slice(0, 160) : '';
    const url = typeof p.url === 'string' && p.url.startsWith('/resources/') ? p.url.slice(0, 260) : '';
    const source = p.source === 'cisce' || p.source === 'community' ? p.source : 'community';
    if (fileId && name && url) {
      activePdf = {
        fileId,
        name,
        source,
        classSlug: typeof p.classSlug === 'string' ? p.classSlug.slice(0, 40) : '',
        subject: typeof p.subject === 'string' ? p.subject.slice(0, 80) : '',
        url,
      };
    }
  }
  if (!pathname && !activePdf) return null;
  return { pathname, activePdf };
}

async function logStudentPrompt(
  userId: string,
  messages: readonly AiMessage[],
  outcome: { ok: boolean; httpStatus?: number | null | undefined; errorCode?: string | undefined },
): Promise<void> {
  const db = getDb();
  if (!db) return;
  const info = extractLatestStudentPrompt(messages);
  if (!info) return;
  const nowDate = new Date();
  const { responded, httpStatus } = normalizeFlickyPromptOutcome(outcome);
  try {
    await ensureV6PromptAndInboxSchema(db);
    await db
      .prepare(
        `INSERT INTO flicky_student_prompts
           (user_id, prompt, has_attachment, attachment_signal, responded, http_status, day, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        userId,
        info.prompt,
        info.hasAttachment ? 1 : 0,
        info.attachmentSignal,
        responded,
        httpStatus,
        todayIST(nowDate),
        nowIso(nowDate),
      )
      .run();
  } catch (err) {
    console.warn('[flicky-stream] failed to log student prompt:', err);
  }
}

function createSseResponse(
  run: (emit: (ev: AiStreamEvent) => void, signal: AbortSignal) => Promise<void>,
  extraHeaders?: Record<string, string>,
): Response {
  const encoder = new TextEncoder();
  const controller = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    start(streamCtrl) {
      let closed = false;
      const safeClose = () => {
        if (closed) return;
        closed = true;
        try {
          streamCtrl.close();
        } catch {
          // already closed by client cancel
        }
      };
      const emit = (ev: AiStreamEvent) => {
        if (closed) return;
        try {
          streamCtrl.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        } catch {
          closed = true;
          controller.abort();
        }
      };

      void run(emit, controller.signal).finally(safeClose);
    },
    cancel() {
      controller.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
      ...extraHeaders,
    },
  });
}

/** Raw SSE handler for `POST /api/ai/flicky-stream` (1 single D1 log write after completion). */
export async function handleFlickyStream(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return new Response('Request payload too large (max 2.5 MB).', { status: 413 });
  }

  let body: {
    messages?: unknown;
    userId?: unknown;
    pageContext?: unknown;
    routeMode?: unknown;
    excludeModels?: unknown;
    preferredModel?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const messages = sanitizeMessages(body.messages);
  if (messages.length === 0) {
    return new Response('Type a question or attach a study file first.', { status: 400 });
  }

  const routeMode = (typeof body.routeMode === 'string' && ['text-only', 'pdf-text', 'vision'].includes(body.routeMode)
    ? body.routeMode
    : 'text-only') as RouteMode;
  const excludeModels = Array.isArray(body.excludeModels)
    ? body.excludeModels.filter((v): v is string => typeof v === 'string')
    : [];

  const callerIp = readClientIpFromRequest(request);
  const distinctUserId =
    sanitizeFlickyUserId(body.userId) ?? buildServerFallbackUserId(callerIp);
  const isAdmin = await isAdminAuthenticatedFromRequest(request);

  // Exam-time surge protection (0 D1 reads/writes; bypass for authenticated admin).
  if (!isAdmin) {
    const rateKey = `${distinctUserId}|${callerIp}`;
    if (activeStudentStreams.has(rateKey)) {
      return new Response('Fliky is still answering your previous question — give it a second.', {
        status: 429,
        headers: { 'retry-after': '2' },
      });
    }
    const minCheck = studentMinuteLimiter.hit(rateKey, STUDENT_MINUTE_LIMIT);
    if (minCheck.limited) {
      return new Response(
        `Whoa, quick fingers! Please wait ${formatRetryAfter(minCheck.retryAfterMs)} before asking again.`,
        {
          status: 429,
          headers: { 'retry-after': String(Math.ceil(minCheck.retryAfterMs / 1000)) },
        },
      );
    }
  }

  const pageContext = sanitizePageContext(body.pageContext);
  const answerCacheKey = buildStudentAnswerCacheKey(messages, pageContext);
  const cachedAnswer = getCachedStudentAnswer(answerCacheKey);
  if (cachedAnswer) {
    return createSseResponse(
      async (emit) => {
        emit({ type: 'status', step: 'cache', message: "Found in Fliky's quick notes…" });
        if (cachedAnswer.sources && cachedAnswer.sources.length > 0) {
          emit({ type: 'sources', items: cachedAnswer.sources });
        }
        // Send in compact slices so the UI reveal animation stays crisp (< 100ms total).
        const stepSize = Math.max(48, Math.ceil(cachedAnswer.reply.length / 4));
        for (let i = 0; i < cachedAnswer.reply.length; i += stepSize) {
          emit({ type: 'delta', text: cachedAnswer.reply.slice(i, i + stepSize) });
        }
        if (!isAdmin) {
          await logStudentPrompt(distinctUserId, messages, { ok: true, httpStatus: 200 });
        }
        emit({ type: 'done', httpStatus: 200, cached: true });
      },
      { 'x-fliky-cache': 'HIT' },
    );
  }

  const lastQuery = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const { steps, internalSources, doxxmarksContext } = buildFlikyLibrarySteps(
    lastQuery,
    pageContext?.activePdf?.name ?? null,
    pageContext?.activePdf?.classSlug ?? null,
    pageContext?.activePdf?.subject ?? null,
  );
  const lockKey = `${distinctUserId}|${callerIp}`;

  let selectedModelUsed: string = STREAM_MODEL_IDS.groqFast;

  return createSseResponse(
    async (emit, signal) => {
      if (!isAdmin) activeStudentStreams.add(lockKey);
      let collectedReply = '';
      const collectedSources = [...internalSources];
      let promptLogged = false;
      const logOnce = async (outcome: {
        ok: boolean;
        httpStatus?: number | null | undefined;
        errorCode?: string | undefined;
      }) => {
        if (isAdmin || promptLogged) return;
        promptLogged = true;
        await logStudentPrompt(distinctUserId, messages, outcome);
      };
      try {
        for (const st of steps) {
          emit({ type: 'status', step: st.step, message: st.message });
        }
        if (internalSources.length > 0) {
          emit({ type: 'sources', items: internalSources });
        }

        const skipHeavyLookup = isCasualOrSiteControlQuery(lastQuery);
        const cisceRag = skipHeavyLookup
          ? { matches: [], sources: [], contextText: '', extractedCount: 0 }
          : await searchAndReadCisceLibrary({
              query: lastQuery,
              activeClassSlug: pageContext?.activePdf?.classSlug ?? null,
              activeSubject: pageContext?.activePdf?.subject ?? null,
              onStatus: (message) => emit({ type: 'status', step: 'cisce_pdf', message }),
              signal,
            }).catch(() => ({ matches: [], sources: [], contextText: '', extractedCount: 0 }));

        if (cisceRag.sources.length > 0) {
          collectedSources.push(...cisceRag.sources);
          emit({ type: 'sources', items: cisceRag.sources });
        }

        const publicWikiContext = skipHeavyLookup
          ? ''
          : selectPublicWikiContext(lastQuery, pageContext?.pathname);
        const groundedSystemPrompt = `${buildFlickySystemPrompt(pageContext)}${doxxmarksContext}${cisceRag.contextText}${publicWikiContext}`;

        const prepared = prepareNemotronRequest({
          keyName: 'NVIDIA_FLICKY_API_KEY',
          systemPrompt: groundedSystemPrompt,
          messages,
          maxTokens: AI_DEFAULT_CONFIG.studentMaxTokens,
          errorStyle: 'flicky',
          skipKeyCheck: true,
        });

        if (!prepared.ok) {
          emit({
            type: 'error',
            message: prepared.response.errorMessage ?? 'AI preparation failed.',
            httpStatus: prepared.response.httpStatus ?? 500,
            errorCode: prepared.response.errorCode ?? 'invalid_input',
          });
          await logOnce({ ok: false, httpStatus: prepared.response.httpStatus ?? 500, errorCode: 'invalid_input' });
          return;
        }

        if (!skipHeavyLookup) {
          emit({ type: 'status', step: 'writing', message: 'Writing answer…' });
        }

        const effectiveRouteMode: RouteMode = prepared.turnHasImages ? 'vision' : routeMode;
        const { upstreamResponse, modelUsed } = await fetchUpstreamStreamWithFallback({
          routeMode: effectiveRouteMode,
          excludeModels,
          preferredModel:
            isAdmin && typeof body.preferredModel === 'string'
              ? body.preferredModel.trim()
              : undefined,
          isAdmin,
          messages: prepared.apiMessages,
          temperature: prepared.temperature,
          maxTokens: prepared.maxTokens,
          env: {
            GROQ_API_KEY: getEnvVar('GROQ_API_KEY') ?? getEnvVar('GROK_API_KEY') ?? undefined,
            GROK_API_KEY: getEnvVar('GROK_API_KEY') ?? undefined,
            NVIDIA_API_KEY: getEnvVar('NVIDIA_API_KEY') ?? undefined,
            NVIDIA_NIM_API_KEY: getEnvVar('NVIDIA_NIM_API_KEY') ?? undefined,
            NVIDIA_FLICKY_API_KEY: getEnvVar('NVIDIA_FLICKY_API_KEY') ?? undefined,
            NVIDIA_ADMIN_API_KEY: getEnvVar('NVIDIA_ADMIN_API_KEY') ?? undefined,
          },
          externalSignal: signal,
        });

        selectedModelUsed = modelUsed;

        const reader = upstreamResponse.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const thinkFilter = createThinkTagFilter();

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

            let parsed: {
              choices?: Array<{
                delta?: { content?: string | null };
              }>;
            };
            try {
              parsed = JSON.parse(dataStr);
            } catch {
              continue;
            }

            const chunkText = parsed.choices?.[0]?.delta?.content ?? '';
            if (chunkText) {
              const filtered = thinkFilter.push(chunkText);
              if (filtered) {
                const piece = collectedReply.length === 0 ? filtered.trimStart() : filtered;
                if (piece) {
                  collectedReply += piece;
                  emit({ type: 'delta', text: piece });
                }
              }
            }
          }
        }

        const tail = thinkFilter.flush();
        if (tail) {
          const piece = collectedReply.length === 0 ? tail.trimStart() : tail;
          if (piece) {
            collectedReply += piece;
            emit({ type: 'delta', text: piece });
          }
        }

        const hasVisibleReply = collectedReply.trim().length > 0;
        const normalized = normalizeFlickyPromptOutcome({
          ok: hasVisibleReply,
          httpStatus: hasVisibleReply ? 200 : 502,
          errorCode: hasVisibleReply ? undefined : 'upstream',
        });
        const isTrueSuccess = normalized.responded === 1;

        if (isTrueSuccess && answerCacheKey && hasVisibleReply) {
          const dedupedSources = Array.from(
            new Map(collectedSources.map((s) => [`${s.url}|${s.title}`, s])).values(),
          );
          setCachedStudentAnswer(answerCacheKey, collectedReply, dedupedSources);
        }

        await logOnce({
          ok: isTrueSuccess,
          httpStatus: normalized.httpStatus,
          errorCode: isTrueSuccess ? undefined : 'upstream',
        });

        if (isTrueSuccess) {
          emit({ type: 'done', httpStatus: 200, modelUsed: selectedModelUsed });
        } else {
          emit({
            type: 'error',
            message: 'Fliky hit a snag. Try once more.',
            httpStatus: 502,
            errorCode: 'upstream',
          });
        }
      } catch (err) {
        const errStatus =
          typeof (err as { httpStatus?: unknown })?.httpStatus === 'number'
            ? (err as { httpStatus: number }).httpStatus
            : null;
        const failStatus = signal.aborted ? 499 : (errStatus ?? 502);
        console.error('[flicky-stream] unexpected error:', err);
        await logOnce({
          ok: false,
          httpStatus: failStatus,
          errorCode: failStatus === 503 ? 'missing_key' : failStatus === 429 ? 'rate_limited' : 'upstream',
        });
        emit({
          type: 'error',
          message: signal.aborted ? 'Request cancelled.' : 'Fliky hit a snag. Try once more.',
          httpStatus: failStatus,
          errorCode: failStatus === 503 ? 'missing_key' : failStatus === 429 ? 'rate_limited' : 'upstream',
        });
      } finally {
        activeStudentStreams.delete(lockKey);
      }
    },
    { 'x-fliky-cache': 'MISS', 'x-fliky-model': selectedModelUsed },
  );
}

/** Passcode-gated raw SSE handler for `POST /api/ai/admin-stream` with hybrid Repomix routing & exact errors. */
export async function handleAdminStream(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  }

  const authed = await isAdminAuthenticatedFromRequest(request);
  if (!authed) {
    return new Response('Unauthorized', { status: 401 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return new Response('Request payload too large (max 2.5 MB).', { status: 413 });
  }

  let body: {
    messages?: unknown;
    analytics?: AdminAnalyticsContextPayload | null;
    selectedFiles?: unknown;
    preferredModel?: unknown;
    routeMode?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const messages = sanitizeMessages(body.messages);
  if (messages.length === 0) {
    return new Response('Enter a codebase or analytics question first.', { status: 400 });
  }

  const preferredModel = typeof body.preferredModel === 'string' ? body.preferredModel.trim() : undefined;
  const routeMode = typeof body.routeMode === 'string' && body.routeMode === 'admin' ? 'admin' : 'admin';

  const lastUserQuery = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const selectedFiles = sanitizeSelectedFiles(body.selectedFiles);
  const bundle = buildAdminChatPromptBundle(
    lastUserQuery,
    body.analytics ?? null,
    selectedFiles,
  );

  let selectedModelUsed: string = STREAM_MODEL_IDS.nimSuperVl;

  return createSseResponse(
    async (emit, signal) => {
      emit({
        type: 'status',
        step: 'docs',
        message: `Reading ${bundle.docsCount} repo & wiki docs…`,
      });
      if (bundle.codeFilesInjected.length > 0) {
        emit({
          type: 'status',
          step: 'repomix',
          message: `Scanning Repomix XML (${bundle.codeFilesInjected.length} code file${bundle.codeFilesInjected.length === 1 ? '' : 's'})…`,
        });
      }
      if (bundle.usedSources.length > 0) {
        emit({ type: 'sources', items: bundle.usedSources });
      }
      emit({ type: 'status', step: 'writing', message: 'Drafting engineering reply…' });

      const prepared = prepareNemotronRequest({
        keyName: 'NVIDIA_ADMIN_API_KEY',
        systemPrompt: bundle.systemPrompt,
        messages,
        maxTokens: AI_DEFAULT_CONFIG.adminMaxTokens,
        temperature: AI_DEFAULT_CONFIG.adminChatTemp,
        errorStyle: 'exact',
        skipKeyCheck: true,
      });

      if (!prepared.ok) {
        emit({
          type: 'error',
          message: prepared.response.errorMessage ?? 'Admin AI preparation failed.',
          httpStatus: prepared.response.httpStatus ?? 500,
          errorCode: prepared.response.errorCode ?? 'invalid_input',
        });
        return;
      }

      const { upstreamResponse, modelUsed } = await fetchUpstreamStreamWithFallback({
        routeMode,
        preferredModel,
        isAdmin: true,
        messages: prepared.apiMessages,
        temperature: prepared.temperature,
        maxTokens: prepared.maxTokens,
        env: {
          GROQ_API_KEY: getEnvVar('GROQ_API_KEY') ?? getEnvVar('GROK_API_KEY') ?? undefined,
          GROK_API_KEY: getEnvVar('GROK_API_KEY') ?? undefined,
          NVIDIA_API_KEY: getEnvVar('NVIDIA_API_KEY') ?? undefined,
          NVIDIA_NIM_API_KEY: getEnvVar('NVIDIA_NIM_API_KEY') ?? undefined,
          NVIDIA_FLICKY_API_KEY: getEnvVar('NVIDIA_FLICKY_API_KEY') ?? undefined,
          NVIDIA_ADMIN_API_KEY: getEnvVar('NVIDIA_ADMIN_API_KEY') ?? undefined,
        },
        externalSignal: signal,
      });

      selectedModelUsed = modelUsed;

      const reader = upstreamResponse.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const thinkFilter = createThinkTagFilter();
      let collectedReply = '';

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

          let parsed: {
            choices?: Array<{
              delta?: { content?: string | null };
            }>;
          };
          try {
            parsed = JSON.parse(dataStr);
          } catch {
            continue;
          }

          const chunkText = parsed.choices?.[0]?.delta?.content ?? '';
          if (chunkText) {
            const filtered = thinkFilter.push(chunkText);
            if (filtered) {
              const piece = collectedReply.length === 0 ? filtered.trimStart() : filtered;
              if (piece) {
                collectedReply += piece;
                emit({ type: 'delta', text: piece });
              }
            }
          }
        }
      }

      const tail = thinkFilter.flush();
      if (tail) {
        const piece = collectedReply.length === 0 ? tail.trimStart() : tail;
        if (piece) {
          collectedReply += piece;
          emit({ type: 'delta', text: piece });
        }
      }

      const hasVisibleReply = collectedReply.trim().length > 0;
      if (hasVisibleReply) {
        emit({ type: 'done', httpStatus: 200, modelUsed: selectedModelUsed });
      } else {
        emit({
          type: 'error',
          message: 'Empty response from admin model.',
          httpStatus: 502,
          errorCode: 'upstream',
        });
      }
    },
    { 'x-fliky-model': selectedModelUsed },
  );
}

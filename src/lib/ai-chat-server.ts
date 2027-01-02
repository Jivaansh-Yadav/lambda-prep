import { createServerFn } from '@tanstack/react-start';
import { isAdminRequestAuthenticated, requirePasscode } from './admin-auth-server';
import { clientIp } from './client-ip';
import { getDb, nowIso, todayIST } from './db';
import {
  buildServerFallbackUserId,
  extractLatestStudentPrompt,
  normalizeFlickyPromptOutcome,
  sanitizeFlickyUserId,
} from './flicky-prompt-log';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';
import {
  buildAdminChatPromptBundle,
  buildAdminSummarySystemPrompt,
  buildAdminSummaryUserPrompt,
  getAdminDocsCount,
  getAdminRepomixFileList,
} from './ai-admin-context-server';
import {
  buildStudentAnswerCacheKey,
  getCachedStudentAnswer,
  setCachedStudentAnswer,
} from './ai-answer-cache';
import { buildFlickySystemPrompt } from './ai-context-server';
import { buildFlikyLibrarySteps } from './ai-web-search-server';
import { searchAndReadCisceLibrary } from './cisce-rag-server';
import { selectPublicWikiContext } from './fliky-public-wiki-server';
import { AI_DEFAULT_CONFIG, callNemotronChat, isNemotronKeyConfigured } from './nvidia-nemotron-server';
import type { AiPageContextPayload } from './active-pdf-context';
import type {
  AdminAnalyticsContextPayload,
  AiAttachment,
  AiChatResponse,
  AiMessage,
  AiStatusResponse,
} from './ai-types';


async function recordStudentFlickyPrompt(
  userId: string,
  messages: readonly AiMessage[],
  outcome: { ok: boolean; httpStatus?: number | null | undefined; errorCode?: string | undefined },
): Promise<void> {
  const extracted = extractLatestStudentPrompt(messages);
  if (!extracted) return;

  const db = getDb();
  if (!db) return;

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
        extracted.prompt,
        extracted.hasAttachment ? 1 : 0,
        extracted.attachmentSignal,
        responded,
        httpStatus,
        todayIST(),
        nowIso(),
      )
      .run();
  } catch (err) {
    console.warn('[flicky-prompt-log] could not persist student prompt', err);
  }
}

function sanitizeIncomingMessages(raw: unknown): AiMessage[] {
  if (!Array.isArray(raw)) return [];
  const clean: AiMessage[] = [];
  for (const item of raw.slice(-16)) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as Partial<AiMessage>;
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const content = typeof msg.content === 'string' ? msg.content.slice(0, 16_000) : '';
    const attachments: AiAttachment[] = [];
    if (Array.isArray(msg.attachments)) {
      for (const att of msg.attachments.slice(0, 6)) {
        if (!att || typeof att !== 'object') continue;
        const a = att as Partial<AiAttachment>;
        if (typeof a.name !== 'string' || typeof a.kind !== 'string') continue;
        if (a.kind !== 'image' && a.kind !== 'pdf' && a.kind !== 'video' && a.kind !== 'text') continue;
        attachments.push({
          id: typeof a.id === 'string' ? a.id.slice(0, 64) : `att-${attachments.length}`,
          name: a.name.slice(0, 160),
          mimeType: typeof a.mimeType === 'string' ? a.mimeType.slice(0, 80) : 'application/octet-stream',
          size: typeof a.size === 'number' && Number.isFinite(a.size) ? Math.max(0, a.size) : 0,
          kind: a.kind,
          metaLabel: typeof a.metaLabel === 'string' ? a.metaLabel.slice(0, 120) : undefined,
          extractedText: typeof a.extractedText === 'string' ? a.extractedText.slice(0, 24_000) : undefined,
          imageDataUrls: Array.isArray(a.imageDataUrls)
            ? a.imageDataUrls.filter((u): u is string => typeof u === 'string').slice(0, 6)
            : undefined,
        });
      }
    }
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

/** Public status check: returns whether Fliky Talkie's key is configured. */
export const getFlickyTalkieStatus = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AiStatusResponse> => ({
    configured: isNemotronKeyConfigured('NVIDIA_FLICKY_API_KEY'),
  }),
);

function sanitizePageContext(raw: unknown): AiPageContextPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const pathname = typeof obj.pathname === 'string' && obj.pathname.startsWith('/')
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

/** Student Fliky Talkie chat endpoint powered by NVIDIA_FLICKY_API_KEY (single D1 write logging status & HTTP code; no cooldown). */
import { RateLimiter, formatRetryAfter } from './rate-limit';

const studentMinuteLimiter = new RateLimiter();
const studentHourLimiter = new RateLimiter();
const STUDENT_MINUTE_LIMIT = { max: 12, windowMs: 60_000 };
const STUDENT_HOUR_LIMIT = { max: 80, windowMs: 60 * 60_000 };

export const askFlickyTalkie = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      messages: AiMessage[];
      userId?: string;
      pageContext?: AiPageContextPayload | null;
    }) => data,
  )
  .handler(async ({ data }): Promise<AiChatResponse> => {
    const messages = sanitizeIncomingMessages(data?.messages);
    if (messages.length === 0) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: 'invalid_input',
        errorMessage: 'Type a question or attach a study file first.',
      };
    }

    const isAdmin = await isAdminRequestAuthenticated();
    const distinctUserId = sanitizeFlickyUserId(data?.userId) ?? buildServerFallbackUserId(clientIp());

    if (!isAdmin) {
      const ip = clientIp();
      const minuteCheck = studentMinuteLimiter.hit(`${ip}:${distinctUserId}`, STUDENT_MINUTE_LIMIT);
      const hourCheck = studentHourLimiter.hit(`${ip}:${distinctUserId}`, STUDENT_HOUR_LIMIT);
      if (minuteCheck.limited || hourCheck.limited) {
        const retryAfter = Math.max(minuteCheck.retryAfterMs, hourCheck.retryAfterMs);
        return {
          ok: false,
          httpStatus: 429,
          errorCode: 'rate_limited',
          errorMessage: `Fliky is resting. Please try again in ${formatRetryAfter(retryAfter)}.`,
        };
      }
    }

    const pageContext = sanitizePageContext(data?.pageContext);
    const cacheKey = buildStudentAnswerCacheKey(messages, pageContext);
    const cached = getCachedStudentAnswer(cacheKey);
    if (cached) {
      if (!isAdmin) {
        await recordStudentFlickyPrompt(distinctUserId, messages, { ok: true, httpStatus: 200 });
      }
      return {
        ok: true,
        httpStatus: 200,
        reply: cached.reply,
        sources: cached.sources,
      };
    }

    const lastQuery = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const { internalSources, doxxmarksContext } = buildFlikyLibrarySteps(
      lastQuery,
      pageContext?.activePdf?.name ?? null,
      pageContext?.activePdf?.classSlug ?? null,
      pageContext?.activePdf?.subject ?? null,
    );
    const cisceRag = await searchAndReadCisceLibrary({
      query: lastQuery,
      activeClassSlug: pageContext?.activePdf?.classSlug ?? null,
      activeSubject: pageContext?.activePdf?.subject ?? null,
    }).catch(() => ({ matches: [], sources: [], contextText: '', extractedCount: 0 }));
    const publicWikiContext = selectPublicWikiContext(lastQuery, pageContext?.pathname);
    const response = await callNemotronChat({
      keyName: 'NVIDIA_FLICKY_API_KEY',
      systemPrompt: `${buildFlickySystemPrompt(pageContext)}${doxxmarksContext}${cisceRag.contextText}${publicWikiContext}`,
      messages,
      maxTokens: AI_DEFAULT_CONFIG.studentMaxTokens,
      timeoutMs: AI_DEFAULT_CONFIG.studentTimeoutMs,
      errorStyle: 'flicky',
      enableGithubTool: true,
    });
    const combinedSources = [...internalSources, ...cisceRag.sources, ...(response.sources ?? [])];
    if (combinedSources.length > 0 && response.ok) {
      response.sources = Array.from(
        new Map(combinedSources.map((s) => [`${s.url}|${s.title}`, s])).values(),
      );
    }

    const hasReply = Boolean(response.reply && response.reply.trim().length > 0);
    const normalized = normalizeFlickyPromptOutcome({
      ok: response.ok && hasReply,
      httpStatus:
        response.httpStatus ?? (response.ok && !hasReply ? 502 : undefined),
      errorCode:
        response.errorCode ?? (response.ok && !hasReply ? 'upstream' : undefined),
    });
    const isTrueSuccess = normalized.responded === 1;

    if (isTrueSuccess && normalized.httpStatus === 200 && response.reply && cacheKey) {
      setCachedStudentAnswer(cacheKey, response.reply, response.sources);
    }

    if (!isAdmin) {
      await recordStudentFlickyPrompt(distinctUserId, messages, {
        ok: isTrueSuccess,
        httpStatus: normalized.httpStatus,
        errorCode: isTrueSuccess ? undefined : (response.errorCode ?? 'upstream'),
      });
    }

    if (!isTrueSuccess && response.ok) {
      return {
        ok: false,
        httpStatus: normalized.httpStatus ?? 502,
        errorCode: 'upstream',
        errorMessage: 'Fliky returned an empty reply. Please try once more.',
      };
    }

    return response;
  });

/** Passcode-gated status check for Admin AI features (includes packed Repomix file list). */
export const getAdminAiStatus = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AiStatusResponse> => {
    await requirePasscode();
    return {
      configured: isNemotronKeyConfigured('NVIDIA_ADMIN_API_KEY'),
      docCount: getAdminDocsCount(),
      availableContextFiles: getAdminRepomixFileList(),
    };
  },
);

/** Passcode-gated Admin AI Chat grounded in README, AGENTS, schema.sql, wiki/*, hybrid Repomix XML, and live analytics. */
export const askAdminAiChat = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      messages: AiMessage[];
      analytics?: AdminAnalyticsContextPayload | null;
      selectedFiles?: string[];
    }) => data,
  )
  .handler(async ({ data }): Promise<AiChatResponse> => {
    await requirePasscode();

    const messages = sanitizeIncomingMessages(data?.messages);
    if (messages.length === 0) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: 'invalid_input',
        errorMessage: 'Enter a codebase or analytics question first.',
      };
    }

    const lastUserQuery = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const bundle = buildAdminChatPromptBundle(
      lastUserQuery,
      data?.analytics ?? null,
      data?.selectedFiles ?? null,
    );

    const res = await callNemotronChat({
      keyName: 'NVIDIA_ADMIN_API_KEY',
      systemPrompt: bundle.systemPrompt,
      messages,
      maxTokens: AI_DEFAULT_CONFIG.adminMaxTokens,
      temperature: AI_DEFAULT_CONFIG.adminChatTemp,
      timeoutMs: 0,
      errorStyle: 'exact',
    });

    return {
      ...res,
      sources: bundle.usedSources.length > 0 ? bundle.usedSources : res.sources,
    };
  });

const ADMIN_SUMMARY_CACHE_TTL_MS = 5 * 60_000;
const ADMIN_SUMMARY_CACHE_MAX_ENTRIES = 16;
const adminSummaryCache = new Map<string, { expiresAt: number; response: AiChatResponse }>();

function buildAdminSummaryCacheKey(analytics: AdminAnalyticsContextPayload): string {
  return JSON.stringify({
    r: analytics.rangeLabel,
    t: analytics.traffic?.totalPageLoads ?? null,
    v: analytics.traffic?.totalVisits ?? null,
    e: analytics.engagement?.sessions ?? null,
    rv: analytics.resourceStats?.totalViews ?? null,
    d1w: analytics.d1Usage?.rowsWritten24h ?? null,
    fnReq: analytics.functionsUsage?.requests24h ?? null,
    oi: analytics.ops?.openIssuesCount ?? null,
    pc: analytics.ops?.pendingContributionsCount ?? null,
    um: analytics.ops?.unreadMessagesCount ?? null,
    fp: analytics.flickyPrompts?.totalPrompts ?? null,
  });
}

/** Passcode-gated executive summary of the latest Admin Overview analytics snapshot (cached 5 min). */
export const generateAdminAnalyticsSummary = createServerFn({ method: 'POST' })
  .validator((data: { analytics: AdminAnalyticsContextPayload }) => data)
  .handler(async ({ data }): Promise<AiChatResponse> => {
    await requirePasscode();

    if (!data?.analytics) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: 'invalid_input',
        errorMessage: 'Analytics snapshot is not loaded yet.',
      };
    }

    const cacheKey = buildAdminSummaryCacheKey(data.analytics);
    const nowMs = Date.now();
    const cached = adminSummaryCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return cached.response;
    }

    const promptText = buildAdminSummaryUserPrompt(data.analytics);

    const res = await callNemotronChat({
      keyName: 'NVIDIA_ADMIN_API_KEY',
      systemPrompt: buildAdminSummarySystemPrompt(),
      messages: [
        {
          id: 'summary-prompt',
          role: 'user',
          content: promptText,
          createdAt: new Date().toISOString(),
        },
      ],
      maxTokens: AI_DEFAULT_CONFIG.adminSummaryMaxTokens,
      temperature: AI_DEFAULT_CONFIG.adminSummaryTemp,
      timeoutMs: 0,
      errorStyle: 'exact',
      disableThinking: true,
    });

    if (res.ok && res.reply) {
      if (adminSummaryCache.size >= ADMIN_SUMMARY_CACHE_MAX_ENTRIES && !adminSummaryCache.has(cacheKey)) {
        const oldestKey = adminSummaryCache.keys().next().value;
        if (typeof oldestKey === 'string') adminSummaryCache.delete(oldestKey);
      }
      adminSummaryCache.set(cacheKey, {
        expiresAt: nowMs + ADMIN_SUMMARY_CACHE_TTL_MS,
        response: res,
      });
    }

    return res;
  });

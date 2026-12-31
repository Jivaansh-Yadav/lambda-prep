import { createServerFn } from '@tanstack/react-start';
import { isAdminRequestAuthenticated, requirePasscode } from './admin-auth-server';
import { clientIp } from './client-ip';
import { getDb, nowIso, todayIST } from './db';
import {
  buildServerFallbackUserId,
  extractLatestStudentPrompt,
  sanitizeFlickyUserId,
} from './flicky-prompt-log';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';
import {
  buildAdminChatSystemPrompt,
  buildAdminSummarySystemPrompt,
  formatAnalyticsContext,
  getAdminDocsCount,
} from './ai-admin-context-server';
import { buildFlickySystemPrompt } from './ai-context-server';
import { callNemotronChat, isNemotronKeyConfigured } from './nvidia-nemotron-server';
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
): Promise<void> {
  const extracted = extractLatestStudentPrompt(messages);
  if (!extracted) return;

  const db = getDb();
  if (!db) return;

  try {
    await ensureV6PromptAndInboxSchema(db);
    await db
      .prepare(
        `INSERT INTO flicky_student_prompts
           (user_id, prompt, has_attachment, attachment_signal, day, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        userId,
        extracted.prompt,
        extracted.hasAttachment ? 1 : 0,
        extracted.attachmentSignal,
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
  for (const item of raw.slice(-24)) {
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

/** Public status check: returns whether Flicky-Talkie's key is configured. */
export const getFlickyTalkieStatus = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AiStatusResponse> => ({
    configured: isNemotronKeyConfigured('NVIDIA_FLICKY_API_KEY'),
  }),
);

/** Student Flicky-Talkie chat endpoint powered by NVIDIA_FLICKY_API_KEY (logs student prompts per user ID; no cooldown). */
export const askFlickyTalkie = createServerFn({ method: 'POST' })
  .validator((data: { messages: AiMessage[]; userId?: string }) => data)
  .handler(async ({ data }): Promise<AiChatResponse> => {
    const messages = sanitizeIncomingMessages(data?.messages);
    if (messages.length === 0) {
      return {
        ok: false,
        errorCode: 'invalid_input',
        errorMessage: 'Type a question or attach a study file first.',
      };
    }

    const distinctUserId = sanitizeFlickyUserId(data?.userId) ?? buildServerFallbackUserId(clientIp());
    const isAdmin = await isAdminRequestAuthenticated();
    if (!isAdmin) {
      await recordStudentFlickyPrompt(distinctUserId, messages);
    }

    return callNemotronChat({
      keyName: 'NVIDIA_FLICKY_API_KEY',
      systemPrompt: buildFlickySystemPrompt(),
      messages,
      maxTokens: 2400,
      errorStyle: 'flicky',
    });
  });

/** Passcode-gated status check for Admin AI features. */
export const getAdminAiStatus = createServerFn({ method: 'GET' }).handler(
  async (): Promise<AiStatusResponse> => {
    await requirePasscode();
    return {
      configured: isNemotronKeyConfigured('NVIDIA_ADMIN_API_KEY'),
      docCount: getAdminDocsCount(),
    };
  },
);

/** Passcode-gated Admin AI Chat grounded in README, AGENTS, schema.sql, wiki/*, and live analytics. */
export const askAdminAiChat = createServerFn({ method: 'POST' })
  .validator(
    (data: { messages: AiMessage[]; analytics?: AdminAnalyticsContextPayload | null }) => data,
  )
  .handler(async ({ data }): Promise<AiChatResponse> => {
    await requirePasscode();

    const messages = sanitizeIncomingMessages(data?.messages);
    if (messages.length === 0) {
      return {
        ok: false,
        errorCode: 'invalid_input',
        errorMessage: 'Enter a codebase or analytics question first.',
      };
    }

    const lastUserQuery = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const systemPrompt = buildAdminChatSystemPrompt(lastUserQuery, data?.analytics ?? null);

    return callNemotronChat({
      keyName: 'NVIDIA_ADMIN_API_KEY',
      systemPrompt,
      messages,
      maxTokens: 4096,
      temperature: 0.3,
      errorStyle: 'exact',
    });
  });

/** Passcode-gated executive summary of the latest Admin Overview analytics snapshot. */
export const generateAdminAnalyticsSummary = createServerFn({ method: 'POST' })
  .validator((data: { analytics: AdminAnalyticsContextPayload }) => data)
  .handler(async ({ data }): Promise<AiChatResponse> => {
    await requirePasscode();

    if (!data?.analytics) {
      return {
        ok: false,
        errorCode: 'invalid_input',
        errorMessage: 'Analytics snapshot is not loaded yet.',
      };
    }

    const promptText = `Analyze this live Lambda Prep analytics snapshot and produce the executive brief:\n\n${formatAnalyticsContext(data.analytics)}`;

    return callNemotronChat({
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
      maxTokens: 2048,
      temperature: 0.25,
      errorStyle: 'exact',
    });
  });

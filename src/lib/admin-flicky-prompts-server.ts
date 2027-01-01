import { createServerFn } from '@tanstack/react-start';
import {
  ADMIN_DEFAULT_RANGE,
  isAnalyticsRange,
  resolveAnalyticsWindow,
  type AnalyticsRange,
} from './admin-ranges';
import { requirePasscode } from './admin-server';
import { getDb } from './db';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';

// ---------------------------------------------------------------------
// Admin reader for logged student Fliky Talkie prompts (passcode-gated).
// Privacy-preserving: stores/returns ONLY user_id, prompt text, attachment
// signal, response status + HTTP code, IST day, and UTC created_at.
// Never contains file bytes, filenames, or extracted file contents.
// ---------------------------------------------------------------------

export type FlickyPromptUserSummary = {
  userId: string;
  promptCount: number;
  attachmentCount: number;
  respondedCount: number;
  firstPromptAt: string;
  lastPromptAt: string;
};

export type FlickyPromptLogRow = {
  id: number;
  userId: string;
  prompt: string;
  hasAttachment: boolean;
  attachmentSignal: string | null;
  responded: boolean;
  httpStatus: number | null;
  day: string;
  createdAt: string;
};

export type AdminFlickyPromptsResult =
  | {
      configured: true;
      totalPrompts: number;
      uniqueUsers: number;
      withAttachmentCount: number;
      respondedCount: number;
      failedCount: number;
      successRatePct: number;
      users: FlickyPromptUserSummary[];
      prompts: FlickyPromptLogRow[];
    }
  | { configured: false; reason: string };

/** Reads per-user student Fliky Talkie prompt logs from D1 for the selected analytics window. */
export const getAdminFlickyPrompts = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data && typeof data === 'object' ? data : {}) as {
      range?: unknown;
      from?: unknown;
      to?: unknown;
    };
    if (d.range !== undefined && !isAnalyticsRange(d.range)) {
      throw new Error('Invalid range');
    }
    const range = (d.range as AnalyticsRange | undefined) ?? ADMIN_DEFAULT_RANGE;
    const window = resolveAnalyticsWindow(
      range,
      d.from as string | undefined,
      d.to as string | undefined,
    );
    return {
      range,
      from: d.from as string | undefined,
      to: d.to as string | undefined,
      window,
    };
  })
  .handler(async ({ data }): Promise<AdminFlickyPromptsResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) {
      return {
        configured: false,
        reason: "Database isn't configured (missing D1 DB binding).",
      };
    }

    const since = data.window.since.toISOString();
    const until = data.window.until.toISOString();
    const isAllTime = data.range === 'all';
    const whereClause = isAllTime ? '' : 'WHERE created_at >= ? AND created_at < ?';
    const bindArgs = isAllTime ? [] : [since, until];

    try {
      await ensureV6PromptAndInboxSchema(db);

      const summaryStmt = db.prepare(
        `SELECT
           COUNT(*) AS total_prompts,
           COUNT(DISTINCT user_id) AS unique_users,
           COALESCE(SUM(has_attachment), 0) AS with_attachment_count,
           COALESCE(
             SUM(
               CASE
                 WHEN (responded = 1 OR (responded IS NULL AND http_status >= 200 AND http_status < 400))
                  AND (http_status IS NULL OR (http_status >= 200 AND http_status < 400))
                   THEN 1
                 ELSE 0
               END
             ),
             0
           ) AS responded_count
         FROM flicky_student_prompts
         ${whereClause}`,
      );
      const usersStmt = db.prepare(
        `SELECT
           user_id,
           COUNT(*) AS prompt_count,
           COALESCE(SUM(has_attachment), 0) AS attachment_count,
           COALESCE(
             SUM(
               CASE
                 WHEN (responded = 1 OR (responded IS NULL AND http_status >= 200 AND http_status < 400))
                  AND (http_status IS NULL OR (http_status >= 200 AND http_status < 400))
                   THEN 1
                 ELSE 0
               END
             ),
             0
           ) AS responded_count,
           MIN(created_at) AS first_prompt_at,
           MAX(created_at) AS last_prompt_at
         FROM flicky_student_prompts
         ${whereClause}
         GROUP BY user_id
         ORDER BY last_prompt_at DESC, prompt_count DESC
         LIMIT 200`,
      );
      const promptsStmt = db.prepare(
        `SELECT id, user_id, prompt, has_attachment, attachment_signal, responded, http_status, day, created_at
         FROM flicky_student_prompts
         ${whereClause}
         ORDER BY created_at DESC, id DESC
         LIMIT 300`,
      );

      const [summaryRow, usersRes, promptsRes] = await Promise.all([
        (bindArgs.length > 0 ? summaryStmt.bind(...bindArgs) : summaryStmt).first<{
          total_prompts?: number;
          unique_users?: number;
          with_attachment_count?: number;
          responded_count?: number;
        }>(),
        (bindArgs.length > 0 ? usersStmt.bind(...bindArgs) : usersStmt).all<{
          user_id: string;
          prompt_count: number;
          attachment_count: number;
          responded_count: number;
          first_prompt_at: string;
          last_prompt_at: string;
        }>(),
        (bindArgs.length > 0 ? promptsStmt.bind(...bindArgs) : promptsStmt).all<{
          id: number;
          user_id: string;
          prompt: string;
          has_attachment: number;
          attachment_signal: string | null;
          responded: number | null;
          http_status: number | null;
          day: string;
          created_at: string;
        }>(),
      ]);

      const totalPrompts = Number(summaryRow?.total_prompts ?? 0);
      const respondedCount = Number(summaryRow?.responded_count ?? 0);
      const failedCount = Math.max(0, totalPrompts - respondedCount);
      const successRatePct =
        totalPrompts > 0 ? Math.round((respondedCount / totalPrompts) * 1000) / 10 : 0;

      return {
        configured: true,
        totalPrompts,
        uniqueUsers: Number(summaryRow?.unique_users ?? 0),
        withAttachmentCount: Number(summaryRow?.with_attachment_count ?? 0),
        respondedCount,
        failedCount,
        successRatePct,
        users: usersRes.results.map((u) => ({
          userId: String(u.user_id),
          promptCount: Number(u.prompt_count ?? 0),
          attachmentCount: Number(u.attachment_count ?? 0),
          respondedCount: Number(u.responded_count ?? 0),
          firstPromptAt: String(u.first_prompt_at ?? ''),
          lastPromptAt: String(u.last_prompt_at ?? ''),
        })),
        prompts: promptsRes.results.map((p) => {
          const statusRaw = p.http_status == null ? null : Number(p.http_status);
          const httpStatus =
            statusRaw !== null && Number.isFinite(statusRaw) ? Math.trunc(statusRaw) : null;
          const statusOk = httpStatus === null || (httpStatus >= 200 && httpStatus < 400);
          const responded =
            statusOk &&
            (p.responded !== null
              ? Number(p.responded) === 1
              : httpStatus !== null && httpStatus >= 200 && httpStatus < 400);
          return {
            id: Number(p.id),
            userId: String(p.user_id),
            prompt: String(p.prompt ?? ''),
            hasAttachment: Number(p.has_attachment ?? 0) === 1,
            attachmentSignal: p.attachment_signal ? String(p.attachment_signal) : null,
            responded,
            httpStatus,
            day: String(p.day ?? ''),
            createdAt: String(p.created_at ?? ''),
          };
        }),
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/no such table/i.test(msg)) {
        return {
          configured: false,
          reason:
            "Student Fliky prompt table isn't created yet. Run node scripts/d1-migrate-v7.mjs --remote to enable logs.",
        };
      }
      return {
        configured: false,
        reason: `Could not load Fliky prompts from D1: ${msg}`,
      };
    }
  });

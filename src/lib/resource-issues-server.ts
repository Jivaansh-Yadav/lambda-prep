import { createServerFn } from '@tanstack/react-start';
import { getDb, nowIso } from './db';
import { requirePasscode } from './admin-server';
import { RateLimiter } from './rate-limit';
import { clientIp } from './client-ip';
import { sanitizeFlickyUserId } from './flicky-prompt-log';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';

export const RESOURCE_ISSUE_TYPES = [
  'broken_link',
  'wrong_paper',
  'typo',
  'missing_pages',
  'other',
] as const;
export type ResourceIssueType = (typeof RESOURCE_ISSUE_TYPES)[number];

export const RESOURCE_ISSUE_STATUSES = ['open', 'reviewing', 'resolved', 'dismissed'] as const;
export type ResourceIssueStatus = (typeof RESOURCE_ISSUE_STATUSES)[number];

export const RESOURCE_ISSUE_TYPE_LABELS: Record<ResourceIssueType, string> = {
  broken_link: 'Broken / unreachable link',
  wrong_paper: 'Wrong paper / mislabelled',
  typo: 'Typo or formatting error',
  missing_pages: 'Missing or blurry pages',
  other: 'Other issue',
};

export type ResourceIssueRow = {
  id: number;
  fileId: string;
  fileName: string;
  classLabel: string | null;
  pageUrl: string | null;
  issueType: ResourceIssueType;
  details: string;
  reporterEmail: string | null;
  status: ResourceIssueStatus;
  adminReply: string | null;
  createdAt: string;
  updatedAt: string;
};

const issueLimiter = new RateLimiter();
const ISSUE_WINDOW_MS = 10 * 60 * 1000;
const MAX_ISSUES_PER_IP = 10;

function isIssueType(value: unknown): value is ResourceIssueType {
  return (
    typeof value === 'string' &&
    (RESOURCE_ISSUE_TYPES as readonly string[]).includes(value)
  );
}

function isIssueStatus(value: unknown): value is ResourceIssueStatus {
  return (
    typeof value === 'string' &&
    (RESOURCE_ISSUE_STATUSES as readonly string[]).includes(value)
  );
}

function sanitizeSafeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

/** Public endpoint for students to flag a broken link, wrong paper, or typo. */
export const submitResourceIssue = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data ?? {}) as Record<string, unknown>;
    const fileId = typeof d['fileId'] === 'string' ? d['fileId'].trim().slice(0, 128) : '';
    const fileName = typeof d['fileName'] === 'string' ? d['fileName'].trim().slice(0, 240) : '';
    const classLabel =
      typeof d['classLabel'] === 'string' && d['classLabel'].trim()
        ? d['classLabel'].trim().slice(0, 120)
        : null;
    const pageUrl = sanitizeSafeUrl(d['pageUrl']);
    const issueType = isIssueType(d['issueType']) ? d['issueType'] : 'other';
    const details = typeof d['details'] === 'string' ? d['details'].trim().slice(0, 1500) : '';
    const reporterEmail =
      typeof d['reporterEmail'] === 'string' && d['reporterEmail'].trim()
        ? d['reporterEmail'].trim().slice(0, 160)
        : null;
    const userId = sanitizeFlickyUserId(d['userId']);

    if (!fileId || !fileName) throw new Error('File details are missing.');
    if (details.length < 5) throw new Error('Please describe the issue in at least a few words.');
    if (reporterEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reporterEmail)) {
      throw new Error('Please enter a valid email address or leave it blank.');
    }

    return { fileId, fileName, classLabel, pageUrl, issueType, details, reporterEmail, userId };
  })
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const ip = clientIp();
    const limit = issueLimiter.hit(`issue:${ip}`, {
      max: MAX_ISSUES_PER_IP,
      windowMs: ISSUE_WINDOW_MS,
    });
    if (limit.limited) {
      return { ok: false, error: 'Too many reports sent recently. Please try again in a few minutes.' };
    }

    const db = getDb();
    if (!db) {
      return { ok: false, error: 'Issue reporting is temporarily unavailable.' };
    }

    const now = nowIso();
    try {
      await ensureV6PromptAndInboxSchema(db);
      await db
        .prepare(
          `INSERT INTO resource_issues
             (file_id, file_name, class_label, page_url, issue_type, details, reporter_email, user_id, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
        )
        .bind(
          data.fileId,
          data.fileName,
          data.classLabel,
          data.pageUrl,
          data.issueType,
          data.details,
          data.reporterEmail,
          data.userId,
          now,
          now,
        )
        .run();
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no such table/i.test(msg)) {
        return { ok: false, error: 'Issue reporting table has not been applied to D1 yet.' };
      }
      return { ok: false, error: 'Could not save your report right now.' };
    }
  });

export type AdminResourceIssuesResult =
  | { configured: true; rows: ResourceIssueRow[]; openCount: number }
  | { configured: false; reason: string };

/** Lists student-reported resource issues for the Admin Panel inbox. */
export const listAdminResourceIssues = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { status?: unknown };
    const status =
      d.status === 'all' || d.status === undefined
        ? 'all'
        : isIssueStatus(d.status)
          ? d.status
          : 'all';
    return { status };
  })
  .handler(async ({ data }): Promise<AdminResourceIssuesResult> => {
    await requirePasscode();
    const db = getDb();
    if (!db) {
      return { configured: false, reason: "Database isn't configured (missing D1 DB binding)." };
    }

    try {
      await ensureV6PromptAndInboxSchema(db);
      const [rowsRes, openRes] = await Promise.all([
        data.status === 'all'
          ? db
              .prepare(
                `SELECT id, file_id, file_name, class_label, page_url, issue_type, details, reporter_email, status, admin_reply, created_at, updated_at
                 FROM resource_issues
                 ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'reviewing' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END, created_at DESC
                 LIMIT 200`,
              )
              .all<Record<string, unknown>>()
          : db
              .prepare(
                `SELECT id, file_id, file_name, class_label, page_url, issue_type, details, reporter_email, status, admin_reply, created_at, updated_at
                 FROM resource_issues
                 WHERE status = ?
                 ORDER BY created_at DESC
                 LIMIT 200`,
              )
              .bind(data.status)
              .all<Record<string, unknown>>(),
        db
          .prepare(`SELECT COUNT(*) AS count FROM resource_issues WHERE status = 'open'`)
          .first<{ count?: number }>(),
      ]);

      const rows: ResourceIssueRow[] = rowsRes.results.map((r) => ({
        id: Number(r['id']),
        fileId: String(r['file_id'] ?? ''),
        fileName: String(r['file_name'] ?? ''),
        classLabel: typeof r['class_label'] === 'string' ? r['class_label'] : null,
        pageUrl: typeof r['page_url'] === 'string' ? r['page_url'] : null,
        issueType: isIssueType(r['issue_type']) ? r['issue_type'] : 'other',
        details: String(r['details'] ?? ''),
        reporterEmail: typeof r['reporter_email'] === 'string' ? r['reporter_email'] : null,
        status: isIssueStatus(r['status']) ? r['status'] : 'open',
        adminReply:
          typeof r['admin_reply'] === 'string' && r['admin_reply'].trim()
            ? r['admin_reply']
            : null,
        createdAt: String(r['created_at'] ?? ''),
        updatedAt: String(r['updated_at'] ?? ''),
      }));

      return {
        configured: true,
        rows,
        openCount: Number(openRes?.count ?? 0),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no such table/i.test(msg)) {
        return {
          configured: false,
          reason:
            'The resource_issues table is not created yet. Apply the updated schema.sql to your D1 database.',
        };
      }
      return { configured: false, reason: `Could not load resource issues: ${msg}` };
    }
  });

/** Updates the triage status and optional note of a student-reported resource issue. */
export const updateAdminResourceIssueStatus = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { id?: unknown; status?: unknown; adminReply?: unknown };
    const id = typeof d.id === 'number' && Number.isInteger(d.id) && d.id > 0 ? d.id : 0;
    if (!id) throw new Error('Invalid issue id');
    if (!isIssueStatus(d.status)) throw new Error('Invalid issue status');
    const adminReply =
      typeof d.adminReply === 'string' && d.adminReply.trim()
        ? d.adminReply.trim().slice(0, 600)
        : null;
    return { id, status: d.status, adminReply };
  })
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    await requirePasscode();
    const db = getDb();
    if (!db) throw new Error("Database isn't configured.");
    await ensureV6PromptAndInboxSchema(db);
    await db
      .prepare(
        `UPDATE resource_issues
         SET status = ?, admin_reply = COALESCE(?, admin_reply), updated_at = ?
         WHERE id = ?`,
      )
      .bind(data.status, data.adminReply, nowIso(), data.id)
      .run();
    return { ok: true };
  });

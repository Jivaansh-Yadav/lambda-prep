import { createServerFn } from '@tanstack/react-start';
import { getDb } from './db';
import { sanitizeFlickyUserId } from './flicky-prompt-log';
import { ensureV6PromptAndInboxSchema } from './schema-compat-server';

export type StudentInboxNotificationKind =
  | 'contribution_approved'
  | 'contribution_rejected'
  | 'message_reply'
  | 'report_status';

export interface StudentInboxNotification {
  id: string;
  kind: StudentInboxNotificationKind;
  title: string;
  detail: string | null;
  statusLabel: string;
  tone: 'green' | 'rose' | 'blue' | 'amber' | 'neutral';
  updatedAt: string;
  linkTo?: '/contribute' | '/resources';
}

export interface StudentNotificationsResponse {
  notifications: StudentInboxNotification[];
}

const REPORT_STATUS_LABEL: Record<string, { label: string; tone: StudentInboxNotification['tone'] }> = {
  reviewing: { label: 'Reviewing', tone: 'blue' },
  resolved: { label: 'Resolved', tone: 'green' },
  dismissed: { label: 'Dismissed', tone: 'neutral' },
  open: { label: 'Open', tone: 'amber' },
};

/**
 * Fetches personal status updates and admin replies belonging strictly to the
 * requesting browser's persistent student ID (`userId`):
 *  - Accepted or rejected resource contributions
 *  - Replies to contact messages
 *  - Status updates / notes on resource issue reports
 */
export const getStudentNotifications = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { userId?: unknown };
    return { userId: sanitizeFlickyUserId(d.userId) };
  })
  .handler(async ({ data }): Promise<StudentNotificationsResponse> => {
    if (!data.userId) return { notifications: [] };

    const db = getDb();
    if (!db) return { notifications: [] };

    try {
      await ensureV6PromptAndInboxSchema(db);

      const [contribRes, msgRes, issueRes] = await Promise.all([
        db
          .prepare(
            `SELECT id, file_name, class_slug, subject, status, review_note, reviewed_at, created_at
             FROM resource_contributions
             WHERE user_id = ? AND status IN ('approved', 'rejected')
             ORDER BY COALESCE(reviewed_at, created_at) DESC
             LIMIT 12`,
          )
          .bind(data.userId)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT id, subject, admin_reply, replied_at, reviewed_at, created_at
             FROM contact_messages
             WHERE user_id = ? AND admin_reply IS NOT NULL AND length(trim(admin_reply)) > 0
             ORDER BY COALESCE(replied_at, reviewed_at, created_at) DESC
             LIMIT 12`,
          )
          .bind(data.userId)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            `SELECT id, file_name, status, admin_reply, updated_at, created_at
             FROM resource_issues
             WHERE user_id = ? AND (status != 'open' OR (admin_reply IS NOT NULL AND length(trim(admin_reply)) > 0))
             ORDER BY updated_at DESC
             LIMIT 12`,
          )
          .bind(data.userId)
          .all<Record<string, unknown>>(),
      ]);

      const items: StudentInboxNotification[] = [];

      for (const row of contribRes.results) {
        const status = String(row['status'] ?? '');
        const approved = status === 'approved';
        const fileName = String(row['file_name'] ?? 'Contribution');
        const classLabel = String(row['class_slug'] ?? '');
        const subject = String(row['subject'] ?? '');
        const reviewNote =
          typeof row['review_note'] === 'string' && row['review_note'].trim()
            ? row['review_note'].trim()
            : null;
        const updatedAt = String(row['reviewed_at'] ?? row['created_at'] ?? '');
        const subtitleParts = [classLabel, subject].filter(Boolean).join(' · ');
        items.push({
          id: `contrib-${row['id']}`,
          kind: approved ? 'contribution_approved' : 'contribution_rejected',
          title: fileName,
          detail: reviewNote ? (subtitleParts ? `${subtitleParts} — ${reviewNote}` : reviewNote) : subtitleParts || null,
          statusLabel: approved ? 'Contribution Accepted' : 'Contribution Rejected',
          tone: approved ? 'green' : 'rose',
          updatedAt,
          linkTo: '/contribute',
        });
      }

      for (const row of msgRes.results) {
        const subject = String(row['subject'] ?? 'Your message');
        const reply = String(row['admin_reply'] ?? '').trim();
        const updatedAt = String(row['replied_at'] ?? row['reviewed_at'] ?? row['created_at'] ?? '');
        items.push({
          id: `msg-${row['id']}`,
          kind: 'message_reply',
          title: `Reply: ${subject}`,
          detail: reply || null,
          statusLabel: 'Team Reply',
          tone: 'blue',
          updatedAt,
        });
      }

      for (const row of issueRes.results) {
        const status = String(row['status'] ?? 'open');
        const meta = REPORT_STATUS_LABEL[status] ?? { label: status, tone: 'neutral' as const };
        const fileName = String(row['file_name'] ?? 'Reported file');
        const note =
          typeof row['admin_reply'] === 'string' && row['admin_reply'].trim()
            ? row['admin_reply'].trim()
            : null;
        const updatedAt = String(row['updated_at'] ?? row['created_at'] ?? '');
        items.push({
          id: `issue-${row['id']}`,
          kind: 'report_status',
          title: fileName,
          detail: note,
          statusLabel: `Report ${meta.label}`,
          tone: meta.tone,
          updatedAt,
          linkTo: '/resources',
        });
      }

      items.sort((a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0'));

      return { notifications: items.slice(0, 20) };
    } catch {
      return { notifications: [] };
    }
  });

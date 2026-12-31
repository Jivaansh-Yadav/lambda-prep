import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { getDb, nowIso } from "./db";
import { requirePasscode } from "./admin-server";
import { sanitizeFlickyUserId } from "./flicky-prompt-log";
import { RateLimiter } from "./rate-limit";
import { ensureV6PromptAndInboxSchema } from "./schema-compat-server";

// ---------------------------------------------------------------------
// Footer "Send us a message" contact form: a lightweight way for any
// visitor to reach the Lambda Prep team without needing to know a
// Discord/Reddit handle. Every submission becomes one row in Cloudflare D1
// (table: contact_messages) for the admin to read later — no email is
// sent automatically, this is just durable storage + an admin read
// surface, mirroring resource_contributions in contribute-server.ts.
// ---------------------------------------------------------------------

const MAX_NAME_LENGTH = 200;
const MAX_EMAIL_LENGTH = 320; // RFC 5321 max mailbox length
const MAX_SUBJECT_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_SOCIAL_HANDLE_LENGTH = 200;

// Light per-IP throttle — same shape as the contribute-server limiter: a
// brake on casual spam/abuse, not a hard security boundary. In-memory
// only, resets on deploy/restart.
const RATE_RULE = { max: 5, windowMs: 30 * 60 * 1000 }; // 5 messages / 30 min
const contactLimiter = new RateLimiter();

function getClientIp(): string {
  try {
    return getRequestIP({ xForwardedFor: true }) ?? "unknown";
  } catch {
    return "unknown";
  }
}

function isRateLimited(ip: string): boolean {
  return contactLimiter.hit(ip, RATE_RULE).limited;
}

// Deliberately permissive (not a strict RFC 5322 implementation) — just
// enough to catch obvious typos ("name without an @ or domain") without
// rejecting real addresses a stricter regex might choke on.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ContactMessageInput = {
  name: string;
  email: string;
  subject: string;
  message: string;
  /** Optional Discord/Reddit handle — lets the team reach out on-platform
   * if a reply there is easier than email. Empty string when omitted. */
  socialHandle: string;
  userId: string | null;
};

function validateContactMessage(d: Record<string, unknown>): ContactMessageInput {
  const name = typeof d["name"] === "string" ? d["name"].trim() : "";
  const email = typeof d["email"] === "string" ? d["email"].trim() : "";
  const subject = typeof d["subject"] === "string" ? d["subject"].trim() : "";
  const message = typeof d["message"] === "string" ? d["message"].trim() : "";
  const socialHandle = typeof d["socialHandle"] === "string" ? d["socialHandle"].trim() : "";
  const userId = sanitizeFlickyUserId(d["userId"]);

  if (!name) throw new Error("Name is required.");
  if (name.length > MAX_NAME_LENGTH) throw new Error("Name is too long.");
  if (!email) throw new Error("Email is required.");
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    throw new Error("Please enter a valid email address.");
  }
  if (!subject) throw new Error("Subject is required.");
  if (subject.length > MAX_SUBJECT_LENGTH) throw new Error("Subject is too long.");
  if (!message) throw new Error("Message is required.");
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new Error(`Message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`);
  }
  if (socialHandle.length > MAX_SOCIAL_HANDLE_LENGTH) throw new Error("Discord/Reddit handle is too long.");

  return { name, email, subject, message, socialHandle, userId };
}

export type SubmitContactMessageResult = { ok: true; id: number } | { ok: false; reason: string };

/** Saves a footer "Send us a message" submission. Never touches email —
 * the admin reads these and can reply in-app via Fliky notifications. */
export const submitContactMessage = createServerFn({ method: "POST" })
  .validator((data: unknown) => validateContactMessage(data as Record<string, unknown>))
  .handler(async ({ data }): Promise<SubmitContactMessageResult> => {
    const db = getDb();
    if (!db) return { ok: false, reason: "Messaging isn't configured right now." };
    if (isRateLimited(getClientIp())) {
      return { ok: false, reason: "Too many messages sent — please try again later." };
    }

    try {
      await ensureV6PromptAndInboxSchema(db);
      const row = await db
        .prepare(
          `INSERT INTO contact_messages (name, email, subject, message, social_handle, user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           RETURNING id`
        )
        .bind(data.name, data.email, data.subject, data.message, data.socialHandle || null, data.userId, nowIso())
        .first<{ id: number }>();
      return { ok: true, id: Number(row?.id ?? 0) };
    } catch (error) {
      console.error("[contact] failed to insert message", error);
      return { ok: false, reason: "Could not send your message. Try again." };
    }
  });

// ---------------------------------------------------------------------
// Admin-facing read surface, same requirePasscode() gate as every other
// admin read (see contribute-server.ts / admin-server.ts). Lets the
// admin review submitted messages from /admin without needing direct
// database access.
// ---------------------------------------------------------------------

export type ContactMessageStatus = "unread" | "read" | "archived";

export type AdminContactMessageRow = {
  id: number;
  createdAt: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: ContactMessageStatus;
  socialHandle: string | null;
  adminReply: string | null;
  repliedAt: string | null;
};

export type AdminContactMessagesResult =
  | { configured: true; messages: AdminContactMessageRow[] }
  | { configured: false; reason: string };

function mapContactMessageRow(r: Record<string, unknown>): AdminContactMessageRow {
  return {
    id: Number(r["id"]),
    createdAt: r["created_at"] as string,
    name: r["name"] as string,
    email: r["email"] as string,
    subject: r["subject"] as string,
    message: r["message"] as string,
    status: r["status"] as ContactMessageStatus,
    socialHandle: (r["social_handle"] as string | null) ?? null,
    adminReply: typeof r["admin_reply"] === "string" && r["admin_reply"].trim() ? r["admin_reply"] : null,
    repliedAt: typeof r["replied_at"] === "string" ? r["replied_at"] : null,
  };
}

export const getAdminContactMessages = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const _d = data as Record<string, unknown>;
    void _d;
    return {};
  })
  .handler(async (): Promise<AdminContactMessagesResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) {
      return { configured: false, reason: "Database isn't configured (missing D1 DB binding)." };
    }

    try {
      await ensureV6PromptAndInboxSchema(db);
      const result = await db
        .prepare(
          `SELECT id, created_at, name, email, subject, message, status, social_handle, admin_reply, replied_at
           FROM contact_messages
           ORDER BY created_at DESC`
        )
        .all<Record<string, unknown>>();
      return { configured: true, messages: result.results.map(mapContactMessageRow) };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not load messages: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

export type UpdateContactMessageStatusResult = { ok: true } | { ok: false; reason: string };

export const updateContactMessageStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { id?: unknown; status?: unknown };
    if (typeof d?.id !== "number") throw new Error("Missing id");
    if (d.status !== "unread" && d.status !== "read" && d.status !== "archived") {
      throw new Error("Invalid status");
    }
    return { id: d.id, status: d.status };
  })
  .handler(async ({ data }): Promise<UpdateContactMessageStatusResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) return { ok: false, reason: "Database isn't configured." };

    try {
      await db
        .prepare(
          `UPDATE contact_messages
           SET status = ?, reviewed_at = ?
           WHERE id = ?`
        )
        .bind(data.status, nowIso(), data.id)
        .run();
      return { ok: true };
    } catch (error) {
      console.error("[contact] failed to update status", error);
      return { ok: false, reason: "Could not update the status. Try again." };
    }
  });

export type ReplyContactMessageResult =
  | { ok: true; repliedAt: string }
  | { ok: false; reason: string };

/** Saves an admin reply to a contact message so the submitting user receives a notification in Fliky. */
export const replyToContactMessage = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = (data ?? {}) as { id?: unknown; reply?: unknown };
    if (typeof d.id !== "number" || !Number.isInteger(d.id) || d.id <= 0) {
      throw new Error("Missing id");
    }
    const reply = typeof d.reply === "string" ? d.reply.trim().slice(0, 2000) : "";
    if (!reply) throw new Error("Reply message cannot be empty.");
    return { id: d.id, reply };
  })
  .handler(async ({ data }): Promise<ReplyContactMessageResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) return { ok: false, reason: "Database isn't configured." };

    const timestamp = nowIso();
    try {
      await ensureV6PromptAndInboxSchema(db);
      await db
        .prepare(
          `UPDATE contact_messages
           SET admin_reply = ?,
               replied_at = ?,
               reviewed_at = COALESCE(reviewed_at, ?),
               status = CASE WHEN status = 'unread' THEN 'read' ELSE status END
           WHERE id = ?`
        )
        .bind(data.reply, timestamp, timestamp, data.id)
        .run();
      return { ok: true, repliedAt: timestamp };
    } catch (error) {
      console.error("[contact] failed to save reply", error);
      return { ok: false, reason: "Could not save your reply. Try again." };
    }
  });

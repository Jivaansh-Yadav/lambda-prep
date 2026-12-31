import { createServerFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { chunkArray, getDb, nowIso, placeholders } from "./db";
import {
  createUploadSession,
  findDriveFileByName,
  getDriveIntegrationConfig,
  getUploadSessionStatus,
  isDriveUploadSessionUrl,
  listDriveFilesCreatedBefore,
  trashDriveFile,
  type DriveFileEntry,
  type DriveIntegrationConfig,
  type UploadSessionStatus,
} from "./drive-integration-server";
import { requirePasscode } from "./admin-server";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_LABEL,
  allowedExtensionList,
  fileExtension,
  isTrustedDriveLink,
  resolveUploadType,
} from "./upload-policy";
import { resolveFileByMd5 } from "./resource-lookup-server";
import { sanitizeFlickyUserId } from "./flicky-prompt-log";
import { RateLimiter } from "./rate-limit";
import { ensureV6PromptAndInboxSchema } from "./schema-compat-server";

// ---------------------------------------------------------------------
// Community "Contribute a resource" flow: lets any visitor submit a
// study-material file (or a link to one already on Drive) for the admin
// to review and fold into the real resource datasets. Every submission
// becomes one row in Cloudflare D1 (table: resource_contributions) — never
// written straight into the live resource JSON — so nothing public-facing
// changes until an admin reviews it from the "Manage resources" panel.
//
// Two submission paths, both land in the same table:
//   - "upload": the file goes into the Drive "Contributions" folder
//     (CONTRIBUTIONS_FOLDER_ID below) and the row records the resulting
//     drive_file_id/drive_file_link. The bytes travel browser -> Google
//     directly against a resumable upload session this server opens
//     (createContributionUploadSession); the server then reads the
//     session's real outcome back from Drive (submitContributionUploaded)
//     instead of trusting the browser's word for it. That is one network
//     round trip instead of two, no file buffered in the Worker, and a
//     progress bar that reflects actual bytes sent.
//   - "drive_link": the contributor already has the file somewhere in
//     Drive (their own copy) and just pastes a shareable link instead of
//     fighting an upload — the table row records shared_drive_link with
//     no Drive write on our side at all.
// ---------------------------------------------------------------------

// The Drive folder contributions get uploaded into — a fixed subfolder of
// the same Drive tree the admin's Manage Resources panel already reads
// from (see drive-integration-server.ts), kept separate from the root so
// unreviewed submissions never mix with the live, crawled resource
// folders (ICSE/ISC class folders etc.).
const CONTRIBUTIONS_FOLDER_ID = "1X5rsacL42GgcwllB2VTSE1NYkWEVll-f";

const MAX_TEXT_LENGTH = 2000;
const MAX_ALIAS_LENGTH = 200;
const MAX_CONTACT_LENGTH = 300;
// Short by design: these end up in the admin queue and, after review, in
// Drive folder/filename positions.
const MAX_FILE_NAME_LENGTH = 180;
const MAX_CLASS_LENGTH = 40;
const MAX_CLASS_LABEL_LENGTH = 80;
const MAX_SUBJECT_LENGTH = 80;
const MAX_LINK_LENGTH = 512;

// Light per-IP throttle — same shape as the resource-comments limiter:
// a brake on casual spam/abuse, not a hard security boundary. In-memory
// only, resets on deploy/restart.
const RATE_RULE = { max: 5, windowMs: 30 * 60 * 1000 }; // 5 submissions / 30 min
const contributionLimiter = new RateLimiter();

function getClientIp(): string {
  try {
    return getRequestIP({ xForwardedFor: true }) ?? "unknown";
  } catch {
    return "unknown";
  }
}

function isRateLimited(ip: string): boolean {
  return contributionLimiter.hit(ip, RATE_RULE).limited;
}


// Formats a Date as "YYYY-MM-DD HH-mm-ss" for embedding in a filename —
// no colons or slashes, which Drive (and most filesystems) tolerate fine
// but look odd/break on some clients.
function formatTimestampForFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

// Every file actually written to the Drive "Contributions" folder gets a
// "{contributor's file name} - {submission date+time}" name, so the
// admin can tell submissions apart in Drive itself even when several
// contributors reuse the same generic file name (e.g. "Notes.pdf").
// Keeps the original extension intact when there is one.
function withContributionTimestamp(fileName: string, when: Date): string {
  const stamp = formatTimestampForFilename(when);
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < fileName.length - 1) {
    return `${fileName.slice(0, dotIndex)} - ${stamp}${fileName.slice(dotIndex)}`;
  }
  return `${fileName} - ${stamp}`;
}

export type ContributeDetails = {
  fileName: string;
  classSlug: string;
  classLabel: string;
  subject: string;
  description: string;
  contributorAlias: string;
  contactMethod: string;
  userId: string | null;
};

function validateDetails(d: Record<string, unknown>): ContributeDetails {
  const fileName = typeof d["fileName"] === "string" ? d["fileName"].trim() : "";
  const classSlug = typeof d["classSlug"] === "string" ? d["classSlug"].trim() : "";
  const classLabel = typeof d["classLabel"] === "string" ? d["classLabel"].trim() : "";
  const subject = typeof d["subject"] === "string" ? d["subject"].trim() : "";
  const description = typeof d["description"] === "string" ? d["description"].trim() : "";
  const contributorAlias = typeof d["contributorAlias"] === "string" ? d["contributorAlias"].trim() : "";
  const contactMethod = typeof d["contactMethod"] === "string" ? d["contactMethod"].trim() : "";
  const userId = sanitizeFlickyUserId(d["userId"]);

  if (!fileName) throw new Error("File name is required.");
  if (!classSlug) throw new Error("Class is required.");
  if (!subject) throw new Error("Subject is required.");
  if (!contactMethod) throw new Error("A way to reach you is required.");
  if (fileName.length > MAX_FILE_NAME_LENGTH) throw new Error("That file name is too long.");
  if (classSlug.length > MAX_CLASS_LENGTH) throw new Error("Invalid class.");
  if (classLabel.length > MAX_CLASS_LABEL_LENGTH) throw new Error("Invalid class label.");
  if (subject.length > MAX_SUBJECT_LENGTH) throw new Error("Subject is too long.");
  if (description.length > MAX_TEXT_LENGTH) throw new Error(`Description must be ${MAX_TEXT_LENGTH} characters or fewer.`);
  if (contributorAlias.length > MAX_ALIAS_LENGTH) throw new Error("Alias is too long.");
  if (contactMethod.length > MAX_CONTACT_LENGTH) throw new Error("Contact details are too long.");

  return { fileName, classSlug, classLabel, subject, description, contributorAlias, contactMethod, userId };
}

export type SubmitContributionResult =
  | { ok: true; id: number }
  | { ok: false; reason: string };

/** What the browser needs to run the transfer itself: the (single-use)
 * session URI, the token the confirm step proves ownership with, and the
 * name the file was minted under. */
export type UploadSessionResult =
  | { ok: true; uploadUrl: string; token: string; driveFileName: string }
  | { ok: false; reason: string };

/**
 * Path 1, step 1: open a Drive upload session for a contribution.
 *
 * The file bytes never touch this server. The browser PUTs them straight
 * to Google against the session URL returned here, which is what makes a
 * truthful progress bar possible (and one transfer instead of two). Every
 * decision that matters is fixed at session creation and cannot be changed
 * by the client afterwards: the destination folder, the stored file name,
 * the MIME type derived from the extension, and a correlation token that
 * proves a finished file came from a session we minted.
 */
export const createContributionUploadSession = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as Record<string, unknown>;
    if (!d || typeof d !== "object") throw new Error("Invalid request.");
    const size = typeof d["size"] === "number" ? Math.trunc(d["size"]) : Number.NaN;
    if (!Number.isFinite(size) || size <= 0) throw new Error("Missing file size.");
    if (size > MAX_UPLOAD_BYTES) {
      throw new Error(`That file is too large (max ${MAX_UPLOAD_LABEL}).`);
    }
    // The file's own name, not the caption typed into "File name" — the
    // extension that decides the type has to come from the bytes that are
    // actually being uploaded.
    const uploadName = typeof d["uploadName"] === "string" ? d["uploadName"].trim() : "";
    if (!uploadName) throw new Error("Missing file name.");
    const details = validateDetails(d);
    return { size, uploadName, details };
  })
  .handler(async ({ data }): Promise<UploadSessionResult> => {
    if (!getDb()) return { ok: false, reason: "Contribution storage isn't configured." };
    if (isRateLimited(getClientIp())) {
      return { ok: false, reason: "Too many submissions — please try again later." };
    }

    // The extension decides the stored type; the browser's `file.type` is
    // caller-controlled and is never trusted (GH #2).
    const resolved = resolveUploadType(data.uploadName);
    if (!resolved) {
      return {
        ok: false,
        reason: `Unsupported file type. Upload a ${allowedExtensionList()} file, or share a Drive link instead.`,
      };
    }

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "File uploads aren't available right now. Try sharing a Drive link instead." };
    }

    const token = crypto.randomUUID();
    // The caption is what the admin queue shows; the extension comes from
    // the real file, so a caption like "Chemistry notes" still lands in
    // Drive as something Drive (and the admin) can actually open.
    const labelledName = fileExtension(data.details.fileName)
      ? data.details.fileName
      : `${data.details.fileName}.${resolved.extension}`;
    const driveFileName = withContributionTimestamp(labelledName, new Date());

    // The sweep runs alongside session creation rather than after it: the
    // visitor is about to spend seconds uploading, so anything under a few
    // hundred milliseconds here is invisible, and a failure must never stop
    // their submission.
    const [uploadUrl] = await Promise.all([
      createUploadSession(
        config,
        { name: driveFileName, mimeType: resolved.mimeType, size: data.size, token },
        CONTRIBUTIONS_FOLDER_ID
      ),
      sweepOrphanedContributionUploads(config).catch((error) => {
        console.error("[contribute] orphan sweep failed", error);
      }),
    ]);

    return { ok: true, uploadUrl, token, driveFileName };
  });

/** How long a finished-but-unconfirmed upload may sit in Drive before the
 * sweep is allowed to trash it — long enough for a slow confirm or a
 * retry, short enough that junk doesn't accumulate. */
const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
/** Per-run cap: the sweep is housekeeping, not a bulk delete. */
const ORPHAN_SWEEP_LIMIT = 5;
/**
 * The suffix withContributionTimestamp() appends. Only files that look like
 * contributions are ever swept, so anything an admin drops into the folder
 * by hand is left alone even if no row references it.
 */
const CONTRIBUTION_NAME_SUFFIX = / - \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}(?:\.[A-Za-z0-9]+)?$/;

/**
 * Trashes contribution uploads that completed in Drive but never became a
 * row — the leftover of a browser that died between the final chunk and
 * the confirm call. A file is only touched when it is older than the grace
 * period, carries the contribution name stamp, and no resource_contributions
 * row claims its Drive ID. Trashing (not deleting) keeps the mistake
 * reversible for 30 days.
 */
async function sweepOrphanedContributionUploads(config: DriveIntegrationConfig): Promise<void> {
  const db = getDb();
  if (!db) return;
  const cutoff = new Date(Date.now() - ORPHAN_GRACE_MS).toISOString();
  const candidates = (await listDriveFilesCreatedBefore(config, CONTRIBUTIONS_FOLDER_ID, cutoff, 20))
    .filter((entry) => CONTRIBUTION_NAME_SUFFIX.test(entry.name))
    .slice(0, ORPHAN_SWEEP_LIMIT * 4);
  if (candidates.length === 0) return;

  const claimed = new Set<string>();
  const candidateIds = candidates.map((entry) => entry.id);
  for (const chunk of chunkArray(candidateIds)) {
    const known = await db
      .prepare(
        `SELECT drive_file_id FROM resource_contributions WHERE drive_file_id IN (${placeholders(chunk.length)})`
      )
      .bind(...chunk)
      .all<{ drive_file_id: string | null }>();
    for (const row of known.results) {
      if (row.drive_file_id) claimed.add(String(row.drive_file_id));
    }
  }

  const orphans = candidates.filter((entry) => !claimed.has(entry.id)).slice(0, ORPHAN_SWEEP_LIMIT);
  for (const orphan of orphans) {
    try {
      await trashDriveFile(config, orphan.id);
      console.log(`[contribute] swept orphaned upload ${orphan.id}`);
    } catch (error) {
      console.error(`[contribute] could not trash orphaned upload ${orphan.id}`, error);
    }
  }
}

export type SubmitUploadedResult =
  | { ok: true; id: number }
  | { ok: false; reason: string; uploadedBytes?: number };

/**
 * Path 1, step 2: confirm a browser-direct upload and record it.
 *
 * The browser says "done" — but a browser can say anything, and the final
 * chunk of a cross-origin upload is answered without CORS headers, so
 * its own success signal isn't even readable reliably. Instead the server
 * asks Google how the session actually ended: a completed session returns
 * the file's metadata, which is then checked against what we minted
 * (destination folder, byte size, correlation token, allowed extension)
 * before a single row is written.
 */
export const submitContributionUploaded = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as Record<string, unknown>;
    const uploadUrl = typeof d["uploadUrl"] === "string" ? d["uploadUrl"].trim() : "";
    if (!isDriveUploadSessionUrl(uploadUrl)) throw new Error("Invalid upload session.");
    const token = typeof d["token"] === "string" ? d["token"].trim() : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
      throw new Error("Invalid upload token.");
    }
    const size = typeof d["size"] === "number" ? Math.trunc(d["size"]) : Number.NaN;
    if (!Number.isFinite(size) || size <= 0) throw new Error("Missing file size.");
    if (size > MAX_UPLOAD_BYTES) {
      throw new Error(`File is too large (max ${MAX_UPLOAD_LABEL}).`);
    }
    const driveFileName = typeof d["driveFileName"] === "string" ? d["driveFileName"].trim() : "";
    if (!driveFileName) throw new Error("Missing upload name.");
    const details = validateDetails(d);
    return { uploadUrl, token, size, driveFileName, details };
  })
  .handler(async ({ data }): Promise<SubmitUploadedResult> => {
    if (!getDb()) return { ok: false, reason: "Contribution storage isn't configured." };

    const config = await getDriveIntegrationConfig();
    if (!config) {
      return { ok: false, reason: "File uploads aren't available right now. Try sharing a Drive link instead." };
    }

    let status: UploadSessionStatus;
    try {
      status = await getUploadSessionStatus(data.uploadUrl, data.size);
    } catch (error) {
      console.error("[contribute] upload status check failed", error);
      return { ok: false, reason: "Could not reach Google to confirm the upload. Please try again." };
    }

    let uploaded: DriveFileEntry | null = null;
    if (status.state === "complete") {
      uploaded = status.entry;
    } else if (status.state === "gone") {
      // The session was consumed (or expired) before we looked. The file
      // may well exist, so fall back to the exact name we minted.
      uploaded = await findDriveFileByName(config, data.driveFileName, CONTRIBUTIONS_FOLDER_ID).catch(
        (error) => {
          console.error("[contribute] fallback lookup failed", error);
          return null;
        }
      );
    }

    if (!uploaded) {
      return {
        ok: false,
        reason: "The upload hasn't finished yet. Check your connection and try again.",
        ...(status.state === "partial" ? { uploadedBytes: status.uploadedBytes } : {}),
      };
    }

    // What Google says landed has to match what we asked for at session
    // creation — otherwise a caller could claim a different file.
    const parents = uploaded.parents ?? [];
    if (!parents.includes(CONTRIBUTIONS_FOLDER_ID)) {
      console.error("[contribute] upload landed outside the contributions folder", uploaded.id);
      return { ok: false, reason: "We couldn't verify where that file was saved. Please try again." };
    }
    if (uploaded.appProperties?.["contributionToken"] !== data.token) {
      console.error("[contribute] upload token mismatch", uploaded.id);
      return { ok: false, reason: "We couldn't verify that upload. Please try again." };
    }
    if (Number(uploaded.size) !== data.size) {
      console.error("[contribute] upload size mismatch", uploaded.id, uploaded.size, data.size);
      return { ok: false, reason: "The file that reached Drive doesn't match what was sent. Please try again." };
    }
    if (!resolveUploadType(uploaded.name)) {
      console.error("[contribute] upload has a disallowed extension", uploaded.id);
      return { ok: false, reason: "That file type isn't accepted." };
    }

    const db = getDb();
    if (!db) {
      return { ok: false, reason: "The file uploaded, but contribution storage isn't configured." };
    }

    try {
      await ensureV6PromptAndInboxSchema(db);
      // Idempotent: a retried confirm (or a double submit) returns the row
      // that already exists instead of creating a second one.
      const existingRow = await db
        .prepare("SELECT id FROM resource_contributions WHERE drive_file_id = ? LIMIT 1")
        .bind(uploaded.id)
        .first<{ id: number }>();
      if (existingRow) return { ok: true, id: Number(existingRow.id) };

      const row = await db
        .prepare(
          `INSERT INTO resource_contributions
             (submission_type, file_name, class_slug, subject, description, contributor_alias,
              drive_file_id, drive_file_link, contact_method, user_id, created_at)
           VALUES ('upload', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`
        )
        .bind(
          data.details.fileName,
          data.details.classLabel || data.details.classSlug,
          data.details.subject,
          data.details.description || null,
          data.details.contributorAlias || null,
          uploaded.id,
          uploaded.webViewLink,
          data.details.contactMethod,
          data.details.userId,
          nowIso()
        )
        .first<{ id: number }>();
      return { ok: true, id: row ? Number(row.id) : 0 };
    } catch (error) {
      console.error("[contribute] failed to insert upload contribution", error);
      return { ok: false, reason: "The file uploaded, but we couldn't save your submission. Try again." };
    }
  });

/**
 * Path 2: contributor already has the file in their own Drive and just
 * shares a link — no Drive write on our side, just a DB row for the
 * admin to review and copy from.
 */
export const submitContributionLink = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as Record<string, unknown>;
    const driveLink = typeof d["driveLink"] === "string" ? d["driveLink"].trim() : "";
    if (!driveLink) throw new Error("A Drive link is required.");
    if (driveLink.length > MAX_LINK_LENGTH) throw new Error("That link is too long.");
    // Drive/Docs hosts only: this queue is clicked by admins, so it must not
    // become a parking spot for arbitrary links (GH #2).
    if (!isTrustedDriveLink(driveLink)) {
      throw new Error("Share an https link from drive.google.com or docs.google.com.");
    }
    const details = validateDetails(d);
    return { driveLink, details };
  })
  .handler(async ({ data }): Promise<SubmitContributionResult> => {
    const db = getDb();
    if (!db) return { ok: false, reason: "Contribution storage isn't configured." };
    if (isRateLimited(getClientIp())) {
      return { ok: false, reason: "Too many submissions — please try again later." };
    }

    try {
      await ensureV6PromptAndInboxSchema(db);
      const row = await db
        .prepare(
          `INSERT INTO resource_contributions
             (submission_type, file_name, class_slug, subject, description, contributor_alias,
              shared_drive_link, contact_method, user_id, created_at)
           VALUES ('drive_link', ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`
        )
        .bind(
          data.details.fileName,
          data.details.classLabel || data.details.classSlug,
          data.details.subject,
          data.details.description || null,
          data.details.contributorAlias || null,
          data.driveLink,
          data.details.contactMethod,
          data.details.userId,
          nowIso()
        )
        .first<{ id: number }>();
      return { ok: true, id: Number(row?.id ?? 0) };
    } catch (error) {
      console.error("[contribute] failed to insert link contribution", error);
      return { ok: false, reason: "Could not save your submission. Try again." };
    }
  });

// ---------------------------------------------------------------------
// Admin-facing read/update surface — listed in the "Manage resources"
// section of /admin as a "Contributed resources" card. Reuses the same
// requirePasscode() gate as every other admin server function (imported
// from admin-server.ts to avoid duplicating the passcode/rate-limit
// logic in two places).
// ---------------------------------------------------------------------

export type ContributionStatus = "pending" | "approved" | "rejected";

export type AdminContributionRow = {
  id: number;
  createdAt: string;
  submissionType: "upload" | "drive_link";
  fileName: string;
  classLabel: string;
  subject: string;
  description: string | null;
  contributorAlias: string | null;
  driveFileId: string | null;
  driveFileLink: string | null;
  sharedDriveLink: string | null;
  contactMethod: string;
  status: ContributionStatus;
  reviewNote: string | null;
};

export type AdminContributionsResult =
  | { configured: true; contributions: AdminContributionRow[] }
  | { configured: false; reason: string };

function mapContributionRow(r: Record<string, unknown>): AdminContributionRow {
  return {
    id: Number(r["id"]),
    createdAt: r["created_at"] as string,
    submissionType: r["submission_type"] as "upload" | "drive_link",
    fileName: r["file_name"] as string,
    classLabel: r["class_slug"] as string,
    subject: r["subject"] as string,
    description: (r["description"] as string | null) ?? null,
    contributorAlias: (r["contributor_alias"] as string | null) ?? null,
    driveFileId: (r["drive_file_id"] as string | null) ?? null,
    driveFileLink: (r["drive_file_link"] as string | null) ?? null,
    sharedDriveLink: (r["shared_drive_link"] as string | null) ?? null,
    contactMethod: r["contact_method"] as string,
    status: r["status"] as ContributionStatus,
    reviewNote: typeof r["review_note"] === "string" && r["review_note"].trim() ? r["review_note"] : null,
  };
}

/** Lists every contribution, newest first — called by the admin
 * "Contributed resources" card. Requires the passcode, same as every
 * other admin read. */
export const getAdminContributions = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const _d = data as Record<string, unknown>;
    void _d;
    return {};
  })
  .handler(async (): Promise<AdminContributionsResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) {
      return { configured: false, reason: "Database isn't configured (missing D1 DB binding)." };
    }

    try {
      await ensureV6PromptAndInboxSchema(db);
      const result = await db
        .prepare(
          `SELECT id, created_at, submission_type, file_name, class_slug, subject, description,
                  contributor_alias, drive_file_id, drive_file_link, shared_drive_link, contact_method,
                  status, review_note
           FROM resource_contributions
           ORDER BY created_at DESC`
        )
        .all<Record<string, unknown>>();
      return { configured: true, contributions: result.results.map(mapContributionRow) };
    } catch (error) {
      return {
        configured: false,
        reason: `Could not load contributions: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  });

export type UpdateContributionStatusResult = { ok: true } | { ok: false; reason: string };

/** Updates a single contribution's status (approved/rejected/pending) and
 * optional reviewer note (delivered to the contributor's Fliky notifications). */
export const updateContributionStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const d = data as { id?: unknown; status?: unknown; reviewNote?: unknown };
    if (typeof d?.id !== "number") throw new Error("Missing id");
    if (d.status !== "pending" && d.status !== "approved" && d.status !== "rejected") {
      throw new Error("Invalid status");
    }
    const reviewNote =
      typeof d.reviewNote === "string" && d.reviewNote.trim()
        ? d.reviewNote.trim().slice(0, 600)
        : null;
    return { id: d.id, status: d.status, reviewNote };
  })
  .handler(async ({ data }): Promise<UpdateContributionStatusResult> => {
    await requirePasscode();

    const db = getDb();
    if (!db) return { ok: false, reason: "Database isn't configured." };

    try {
      await ensureV6PromptAndInboxSchema(db);
      await db
        .prepare(
          `UPDATE resource_contributions
           SET status = ?, review_note = COALESCE(?, review_note), reviewed_at = ?
           WHERE id = ?`
        )
        .bind(data.status, data.reviewNote, nowIso(), data.id)
        .run();
      return { ok: true };
    } catch (error) {
      console.error("[contribute] failed to update status", error);
      return { ok: false, reason: "Could not update the status. Try again." };
    }
  });

export type DuplicateMd5CheckResult =
  | { found: false }
  | {
      found: true;
      fileName: string;
      classLabel: string;
      subject: string | null;
      url: string;
      md5: string;
    };

/**
 * Checks whether a dropped/selected file's MD5 already exists in the live
 * Lambda Prep library so contributors can skip duplicate uploads.
 */
export const checkDuplicateResourceMd5 = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const raw = (data as { md5?: unknown })?.md5;
    const md5 = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!/^[a-f0-9]{32}$/.test(md5)) {
      throw new Error("Invalid MD5 checksum.");
    }
    return { md5 };
  })
  .handler(async ({ data }): Promise<DuplicateMd5CheckResult> => {
    const hit = await resolveFileByMd5(data.md5);
    if (!hit) return { found: false };
    const routePath = hit.source === "cisce" ? "/resources/cisce" : "/resources/community";
    const params = new URLSearchParams();
    if (hit.classSlug) params.set("class", hit.classSlug);
    if (hit.subject) params.set("subject", hit.subject);
    params.set("md5", data.md5);
    return {
      found: true,
      fileName: hit.name,
      classLabel: hit.classLabel,
      subject: hit.subject,
      url: `${routePath}?${params.toString()}`,
      md5: data.md5,
    };
  });

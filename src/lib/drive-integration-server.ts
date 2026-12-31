// drive-integration-server.ts
//
// Server-only Google Drive client for the admin "Manage Resources" panel.
// Reads the service-account credentials + target folder ID from Neon
// (table: drive_integration) for *read* access (listing folders/files),
// signing a JWT assertion with `jose` (edge/Workers-compatible, unlike
// the heavier `googleapis` package used by the Node-only
// scripts/drive-crawl crawler) and exchanging it for an OAuth2 access
// token.
//
// *Write* operations (upload/rename/delete) instead prefer a real Google
// account's OAuth credentials, also stored in the same drive_integration
// row (oauth_client_id/oauth_client_secret/oauth_refresh_token columns,
// via getWriteAccessToken below) when configured, falling back to the
// same service account otherwise. This matters because a service account
// has no storage quota of its own — Google rejects file creation from one
// in a regular "shared with me" folder with storageQuotaExceeded even
// with Editor access (only a Shared Drive or a real account's own quota
// lets writes succeed there) — whereas a real account with Editor access
// can write into the target folder as-is.
//
// Scope is the full `drive` scope (not drive.readonly) for both paths,
// since this panel uploads/renames/deletes files in addition to listing
// them — actual permission enforcement still depends on whichever
// credential actually being granted Editor access to the target folder
// in Drive's own sharing settings.

import { SignJWT, importPKCS8 } from "jose";
import { getDb, parseJsonColumn } from "./db";
import { getReadOnlyDriveAccessToken } from "./drive-webcrypto-auth";
import { sanitizeMimeType } from "./upload-policy";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";


export type ServiceAccountJson = {
  client_email: string;
  private_key: string;
  token_uri?: string;
};

export type DriveIntegrationConfig = {
  serviceAccount: ServiceAccountJson;
  folderId: string;
  oauth: OAuthCredentials | null;
};

export type DriveFileEntry = {
  id: string;
  name: string;
  mimeType: string;
  size: string | null;
  createdTime: string | null;
  modifiedTime: string | null;
  webViewLink: string | null;
  /** MD5 hex digest reported by Drive for binary files (omitted for Google Docs). */
  md5Checksum?: string | null;
  /** True when the Drive item has been moved to trash. */
  trashed?: boolean;
  /** Parent folder IDs. Only requested by the resumable-upload flow, which
   * verifies a finished file actually landed in the Contributions folder. */
  parents?: string[] | null;
  /** Private per-app metadata. Only populated for upload sessions, which
   * stamp a correlation token on the file (see the resumable-upload block
   * at the bottom of this file). */
  appProperties?: Record<string, string> | null;
};

const DRIVE_CONFIG_TTL_MS = 5 * 60_000;
let driveConfigCache: { value: DriveIntegrationConfig | null; expiresAt: number } | null = null;

/**
 * Reads the single-row Drive integration config (service account JSON +
 * target folder ID + optional real-account OAuth credentials) from D1.
 * Briefly cached in memory per isolate so chunked 206 PDF streaming does not
 * repeat identical DB reads on every byte range.
 */
export async function getDriveIntegrationConfig(): Promise<DriveIntegrationConfig | null> {
  const now = Date.now();
  if (driveConfigCache && driveConfigCache.expiresAt > now) {
    return driveConfigCache.value;
  }
  const db = getDb();
  if (!db) return null;
  const row = await db
    .prepare(
      "SELECT service_account_json, folder_id, oauth_client_id, oauth_client_secret, oauth_refresh_token FROM drive_integration WHERE id = 1 LIMIT 1"
    )
    .first<{
      service_account_json: string | ServiceAccountJson;
      folder_id: string;
      oauth_client_id: string | null;
      oauth_client_secret: string | null;
      oauth_refresh_token: string | null;
    }>();
  if (!row) {
    driveConfigCache = { value: null, expiresAt: now + DRIVE_CONFIG_TTL_MS };
    return null;
  }
  const serviceAccount = parseJsonColumn<ServiceAccountJson>(row.service_account_json);
  if (!serviceAccount) {
    driveConfigCache = { value: null, expiresAt: now + DRIVE_CONFIG_TTL_MS };
    return null;
  }
  const oauth =
    row.oauth_client_id && row.oauth_client_secret && row.oauth_refresh_token
      ? {
          clientId: row.oauth_client_id,
          clientSecret: row.oauth_client_secret,
          refreshToken: row.oauth_refresh_token,
        }
      : null;
  const value = { serviceAccount, folderId: row.folder_id, oauth };
  driveConfigCache = { value, expiresAt: now + DRIVE_CONFIG_TTL_MS };
  return value;
}

// Access tokens are valid for ~1h; cache in module scope so repeated
// requests within the same server instance don't re-mint a token every
// time. Keyed by client_email in case credentials ever change at runtime.
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export type OAuthCredentials = { clientId: string; clientSecret: string; refreshToken: string };

/** True when the drive_integration row has oauth_client_id/secret/refresh_token all set. */
export function hasOAuthCredentials(config: DriveIntegrationConfig | null): boolean {
  return config?.oauth != null;
}

let oauthTokenCache: { cacheKey: string; token: string; expiresAt: number } | null = null;

/**
 * Exchanges the OAuth refresh token for a short-lived access token via
 * the standard `refresh_token` grant, caching it in memory until shortly
 * before expiry — keyed by credential pair so updating credentials in the DB
 * never serves a stale token.
 */
async function getOAuthAccessToken(creds: OAuthCredentials): Promise<string> {
  const cacheKey = `${creds.clientId}|${creds.refreshToken.slice(-16)}`;
  if (
    oauthTokenCache &&
    oauthTokenCache.cacheKey === cacheKey &&
    oauthTokenCache.expiresAt > Date.now() + 60_000
  ) {
    return oauthTokenCache.token;
  }

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    oauthTokenCache = null;
    throw new Error(`Google OAuth token refresh failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }

  const json = (await response.json()) as { access_token: string; expires_in: number };
  oauthTokenCache = {
    cacheKey,
    token: json.access_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  };
  return json.access_token;
}

/**
 * Exchanges the service-account JSON for a short-lived Drive OAuth2 access
 * token via the standard JWT-bearer grant, caching it in memory until
 * shortly before expiry.
 */
export async function getDriveAccessToken(serviceAccount: ServiceAccountJson): Promise<string> {
  const cached = tokenCache.get(serviceAccount.client_email);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return cached.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const privateKey = await importPKCS8(serviceAccount.private_key, "RS256");

  const assertion = await new SignJWT({ scope: DRIVE_SCOPE })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(serviceAccount.client_email)
    .setAudience(serviceAccount.token_uri ?? TOKEN_URL)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(privateKey);

  const response = await fetch(serviceAccount.token_uri ?? TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    throw new Error(`Google token exchange failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }

  const json = (await response.json()) as { access_token: string; expires_in: number };
  tokenCache.set(serviceAccount.client_email, {
    token: json.access_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  });
  return json.access_token;
}

const FILE_FIELDS = "id, name, mimeType, size, createdTime, modifiedTime, webViewLink, md5Checksum";

export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

/** True if a Drive entry is itself a (navigable) folder rather than a file. */
export function isDriveFolder(entry: DriveFileEntry): boolean {
  return entry.mimeType === DRIVE_FOLDER_MIME;
}

type RawDriveFile = DriveFileEntry & {
  shortcutDetails?: { targetId: string; targetMimeType: string };
};

/**
 * Drive "shortcuts" (`application/vnd.google-apps.shortcut`) are pointer
 * objects, not the real folder/file — their own mimeType/id never match
 * the target, so without resolving them a shortcut to a folder renders as
 * an inert, un-openable file. This fetches the shortcut's real target
 * (one `files.get` call) and returns an entry carrying the target's actual
 * id/mimeType/size/dates/link, so shortcuts to folders drill down exactly
 * like real folders and shortcuts to files open the real file.
 */
async function resolveShortcut(token: string, raw: RawDriveFile): Promise<DriveFileEntry> {
  const targetId = raw.shortcutDetails?.targetId;
  if (!targetId) return raw;
  try {
    const url = new URL(`${DRIVE_FILES_URL}/${targetId}`);
    url.searchParams.set("fields", FILE_FIELDS);
    url.searchParams.set("supportsAllDrives", "true");
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const target = (await response.json()) as DriveFileEntry;
    // Keep the shortcut's own display name (normally identical to the
    // target's anyway), but adopt everything else from the real target.
    return { ...target, name: raw.name };
  } catch {
    // Target deleted/moved/inaccessible — fall back to the raw shortcut
    // entry so the list still renders (it just won't be navigable).
    return raw;
  }
}

/**
 * Drive file/folder IDs are opaque, but they only ever use a URL-safe
 * alphabet: letters, digits, `-` and `_` (e.g.
 * `1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms`). Bounded length because
 * real IDs are well under 100 chars.
 *
 * This is a validation allowlist rather than an escaping routine on
 * purpose: folder IDs are interpolated into a Drive `q` search expression
 * below, which is its own little query language with quoted literals,
 * `and`/`or` and `in parents`. Rejecting anything that isn't a bare ID is
 * far easier to reason about than trying to escape every metacharacter.
 */
const DRIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

/** True when `value` looks like a well-formed Drive file/folder ID. */
export function isDriveId(value: string): boolean {
  return DRIVE_ID_PATTERN.test(value);
}

/**
 * Lists the (non-trashed) items directly inside a Drive folder, newest-
 * modified first. Defaults to the configured root folder, but accepts any
 * folder ID so the admin panel can drill down into subfolders returned by
 * a previous call (one level at a time, mirroring the Editor's Choice
 * folder navigator used on the public resources pages). Shortcuts are
 * transparently resolved to their real target, so shortcuts to folders
 * behave like real folders.
 */
export async function listDriveFolderFiles(
  config: DriveIntegrationConfig,
  folderId: string = config.folderId
): Promise<DriveFileEntry[]> {
  // Validate here as well as at the server-function boundary: this is the
  // one place that builds the Drive query, so no caller can route an
  // unvalidated ID into it. The value is deliberately not echoed back —
  // it may be attacker-controlled and ends up in a UI error message.
  if (!isDriveId(folderId)) {
    throw new Error("Invalid Drive folder ID: expected letters, digits, '-' and '_' only.");
  }

  const token = await getWriteAccessToken(config);

  const rawFiles: RawDriveFile[] = [];
  let pageToken: string | undefined;

  do {
    const url = new URL(DRIVE_FILES_URL);
    url.searchParams.set("q", `'${folderId}' in parents and trashed=false`);
    url.searchParams.set("fields", `nextPageToken, files(${FILE_FIELDS}, shortcutDetails)`);
    url.searchParams.set("orderBy", "modifiedTime desc");
    url.searchParams.set("pageSize", "100");
    // Required for the folder to resolve when it lives inside a Shared
    // Drive (service accounts have no storage quota of their own and
    // can only own/write content inside a Shared Drive — see
    // uploadDriveFile below for the write-side half of this).
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) {
      const bodyText = await response.text().catch(() => "<unreadable>");
      throw new Error(`Drive files.list failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
    }

    const json = (await response.json()) as { files: RawDriveFile[]; nextPageToken?: string };
    rawFiles.push(...json.files);
    pageToken = json.nextPageToken;
  } while (pageToken);

  const files = await Promise.all(
    rawFiles.map((f) => (f.mimeType === DRIVE_SHORTCUT_MIME ? resolveShortcut(token, f) : f))
  );

  // Folders first (so the navigator always surfaces subfolders ahead of
  // loose files), each group still newest-modified first.
  return files.sort((a, b) => {
    const aFolder = isDriveFolder(a) ? 0 : 1;
    const bFolder = isDriveFolder(b) ? 0 : 1;
    return aFolder - bFolder;
  });
}

/**
 * Returns an access token for Drive write operations, preferring the
 * OAuth-authenticated real Google account (oauth_client_id/secret/
 * refresh_token on the drive_integration row) over the Neon-stored
 * service account when both are configured. A real account has its own
 * storage quota and can create files in a folder it merely has Editor
 * access to — a service account cannot (see the storageQuotaExceeded
 * note below) — so uploads/deletes/renames should always prefer it when
 * available.
 */
async function getWriteAccessToken(config: DriveIntegrationConfig): Promise<string> {
  if (config.oauth) return getOAuthAccessToken(config.oauth);
  return getDriveAccessToken(config.serviceAccount);
}

/**
 * Uploads a single file into a Drive folder via a multipart upload
 * (metadata + content in one request). Defaults to the configured root
 * folder, but accepts any folder ID so uploads can target whatever
 * subfolder the admin is currently browsing. Returns the newly created
 * file's basic metadata.
 */
export async function uploadDriveFile(
  config: DriveIntegrationConfig,
  file: { name: string; mimeType: string; data: ArrayBuffer },
  folderId: string = config.folderId
): Promise<DriveFileEntry> {
  if (!isDriveId(folderId)) {
    throw new Error("Invalid Drive folder ID: expected letters, digits, '-' and '_' only.");
  }
  const token = await getWriteAccessToken(config);

  const boundary = `lp-upload-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({ name: file.name, parents: [folderId] });

  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [
    encoder.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: ${sanitizeMimeType(file.mimeType)}\r\n\r\n`
    ),
    new Uint8Array(file.data),
    encoder.encode(`\r\n--${boundary}--`),
  ];
  const totalLength = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const body = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }

  const url = new URL(DRIVE_UPLOAD_URL);
  url.searchParams.set("uploadType", "multipart");
  url.searchParams.set("fields", FILE_FIELDS);
  // Required for the destination folder to accept writes when it lives
  // inside a Shared Drive. With a real OAuth account (its own storage
  // quota) this flag is only needed for the folder to resolve at all when
  // it's inside a Shared Drive; with the service-account fallback it's
  // also what's required (on top of Editor access) to avoid
  // storageQuotaExceeded in the first place — see the catch below.
  url.searchParams.set("supportsAllDrives", "true");

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    if (bodyText.includes("storageQuotaExceeded")) {
      throw new Error(
        "Google rejected the upload: service accounts have no storage quota in a regular \"My Drive\" " +
          "folder. Set oauth_client_id/oauth_client_secret/oauth_refresh_token on the drive_integration row for a real Google " +
          "account with Editor access instead, or move the target folder into a Shared Drive."
      );
    }
    throw new Error(`Drive upload failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }

  return (await response.json()) as DriveFileEntry;
}

/**
 * Renames a single file or folder in place (metadata-only PATCH — doesn't
 * touch content, parents, or any other field). Returns the updated
 * entry's basic metadata.
 */
export async function renameDriveFile(
  config: DriveIntegrationConfig,
  fileId: string,
  newName: string
): Promise<DriveFileEntry> {
  if (!isDriveId(fileId)) {
    throw new Error("Invalid Drive file ID: expected letters, digits, '-' and '_' only.");
  }
  const token = await getWriteAccessToken(config);

  const url = new URL(`${DRIVE_FILES_URL}/${fileId}`);
  url.searchParams.set("fields", FILE_FIELDS);
  url.searchParams.set("supportsAllDrives", "true");

  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: newName }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    throw new Error(`Drive rename failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }

  return (await response.json()) as DriveFileEntry;
}

/**
 * Moves a single file or folder to the Drive trash (not a permanent
 * delete — `trashed: true` is reversible from Drive's own UI/trash for
 * 30 days, which is safer than `files.delete`'s immediate, irreversible
 * removal for an admin-triggered action with no undo in this app).
 */
export async function trashDriveFile(config: DriveIntegrationConfig, fileId: string): Promise<void> {
  if (!isDriveId(fileId)) {
    throw new Error("Invalid Drive file ID: expected letters, digits, '-' and '_' only.");
  }
  const token = await getWriteAccessToken(config);

  const url = new URL(`${DRIVE_FILES_URL}/${fileId}`);
  url.searchParams.set("supportsAllDrives", "true");

  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ trashed: true }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    throw new Error(`Drive delete failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }
}


/**
 * Creates a new (empty) folder inside `parentId`, defaulting to the
 * configured root folder. Mirrors trashDriveFile's driveId validation and
 * uses the write credential, since a service account without quota can't
 * create anything in a regular "My Drive" folder (see the file header).
 */
export async function createDriveFolder(
  config: DriveIntegrationConfig,
  name: string,
  parentId: string = config.folderId
): Promise<DriveFileEntry> {
  if (!isDriveId(parentId)) {
    throw new Error("Invalid Drive folder ID: expected letters, digits, '-' and '_' only.");
  }
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Folder name cannot be empty.");
  const token = await getWriteAccessToken(config);

  const url = new URL(DRIVE_FILES_URL);
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("fields", FILE_FIELDS);

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: trimmed,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    throw new Error(`Drive create folder failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }

  return (await response.json()) as DriveFileEntry;
}

// ---------------------------------------------------------------------
// Resumable uploads, driven from the browser
//
// The contribute form used to POST its file to this Worker, which then
// POSTed the whole thing to Drive (uploadDriveFile above) — every byte
// crossed the network twice, the Worker held ~2x the file in memory, and
// the visitor saw one opaque spinner for the whole round trip.
//
// Instead: this module can *create* a resumable upload session (metadata
// only, no bytes) and hand its URI to the browser, which PUTs the file
// itself in 256-KiB-multiple chunks straight to Google. One transfer, and
// upload progress the browser can actually measure.
//
// The session URI is a capability — whoever holds it can finish that one
// upload — so it's minted per submission, never logged, and only ever
// handed to the browser that is about to use it. Everything else stays
// server-side: the Worker sets the destination folder, the file name and
// a correlation token, and `getUploadSessionStatus` reads the result back
// without needing the browser to tell it anything it could lie about.
// ---------------------------------------------------------------------

const DRIVE_UPLOAD_SESSION_PATH = "/upload/drive/v3/files";

/** Fields requested on the file the upload session creates. */
const UPLOAD_SESSION_FIELDS =
  "id, name, mimeType, size, createdTime, modifiedTime, webViewLink, parents, appProperties";

/**
 * True for a Google Drive resumable-upload session URI. Used as an SSRF
 * guard before the server ever PUTs to a client-supplied URL — anything
 * that isn't exactly Google's upload endpoint is refused.
 */
export function isDriveUploadSessionUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname !== "www.googleapis.com") return false;
  // The upload_id query parameter is what makes it a live session rather
  // than the bare (unauthenticated) endpoint.
  return url.pathname === DRIVE_UPLOAD_SESSION_PATH && !!url.searchParams.get("upload_id");
}

export type ResumableUploadRequest = {
  name: string;
  mimeType: string;
  /** Exact byte length the browser is going to send; Drive rejects a
   * final chunk whose total doesn't match this. */
  size: number;
  /** Correlation token stamped on the created file, so the confirm step
   * can prove this file came from a session *we* minted. */
  token: string;
};

/**
 * Creates a resumable upload session and returns its URI. No file content
 * is sent here — the returned URL is what the browser PUTs to, and it
 * stays valid (and empty) until the upload completes or Google expires it.
 */
export async function createUploadSession(
  config: DriveIntegrationConfig,
  file: ResumableUploadRequest,
  folderId: string = config.folderId
): Promise<string> {
  if (!isDriveId(folderId)) {
    throw new Error("Invalid Drive folder ID: expected letters, digits, '-' and '_' only.");
  }
  const token = await getWriteAccessToken(config);

  const url = new URL(DRIVE_UPLOAD_URL);
  url.searchParams.set("uploadType", "resumable");
  url.searchParams.set("fields", UPLOAD_SESSION_FIELDS);
  url.searchParams.set("supportsAllDrives", "true");

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": sanitizeMimeType(file.mimeType),
      "X-Upload-Content-Length": String(file.size),
    },
    body: JSON.stringify({
      name: file.name,
      parents: [folderId],
      mimeType: sanitizeMimeType(file.mimeType),
      appProperties: { contributionToken: file.token },
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    if (bodyText.includes("storageQuotaExceeded")) {
      throw new Error(
        "Google rejected the upload: service accounts have no storage quota in a regular \"My Drive\" " +
          "folder. Set oauth_client_id/oauth_client_secret/oauth_refresh_token on the drive_integration row for a real Google " +
          "account with Editor access instead, or move the target folder into a Shared Drive."
      );
    }
    throw new Error(`Could not start the Drive upload (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }

  const sessionUrl = response.headers.get("location");
  if (!sessionUrl || !isDriveUploadSessionUrl(sessionUrl)) {
    throw new Error("Drive did not return a usable upload session.");
  }
  return sessionUrl;
}

export type UploadSessionStatus =
  /** Every byte arrived; `entry` is the finished file. */
  | { state: "complete"; entry: DriveFileEntry }
  /** Still missing bytes; `uploadedBytes` is what Drive has durably. */
  | { state: "partial"; uploadedBytes: number }
  /** Google no longer knows this session (expired, or already consumed). */
  | { state: "gone" };

/**
 * Asks Google how much of the upload it actually has. A resumable session
 * is queried with a `Content-Range: bytes *\/<total>` PUT and no body:
 * 200/201 means the file is complete and the response *is* the new file's
 * metadata, 308 carries a `Range: bytes=0-N` header with the offset so
 * far. This is the truthful answer the confirm step validates against —
 * the browser never gets to assert that it finished.
 */
export async function getUploadSessionStatus(uploadUrl: string, totalBytes: number): Promise<UploadSessionStatus> {
  if (!isDriveUploadSessionUrl(uploadUrl)) {
    throw new Error("Not a Drive upload session URL.");
  }
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Range": `bytes */${Math.max(0, Math.trunc(totalBytes))}`,
    },
  });

  if (response.status === 200 || response.status === 201) {
    return { state: "complete", entry: (await response.json()) as DriveFileEntry };
  }
  if (response.status === 308) {
    // No Range header means zero bytes landed — a resumed upload starts at 0.
    const range = response.headers.get("range");
    const match = range ? /bytes=\d+-(\d+)/.exec(range) : null;
    return { state: "partial", uploadedBytes: match ? Number(match[1]) + 1 : 0 };
  }
  if (response.status === 404 || response.status === 410) {
    return { state: "gone" };
  }
  const bodyText = await response.text().catch(() => "<unreadable>");
  throw new Error(`Could not check the Drive upload (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
}

/**
 * Finds a file by exact name inside one folder. Only used as the fallback
 * when a session query comes back `gone` — i.e. the upload finished but
 * Google no longer remembers the session — so a finished submission is
 * not reported as a failure.
 */
export async function findDriveFileByName(
  config: DriveIntegrationConfig,
  name: string,
  folderId: string = config.folderId
): Promise<DriveFileEntry | null> {
  if (!isDriveId(folderId)) {
    throw new Error("Invalid Drive folder ID: expected letters, digits, '-' and '_' only.");
  }
  const token = await getWriteAccessToken(config);
  // Drive's query language quotes strings with single quotes; both quote
  // and backslash need escaping inside the literal.
  const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const url = new URL(DRIVE_FILES_URL);
  url.searchParams.set("q", `name = '${escaped}' and trashed = false and '${folderId}' in parents`);
  url.searchParams.set("fields", `files(${UPLOAD_SESSION_FIELDS})`);
  url.searchParams.set("pageSize", "5");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");

  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    throw new Error(`Drive search failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }
  const data = (await response.json()) as { files?: DriveFileEntry[] };
  return data.files?.[0] ?? null;
}

/**
 * Lists files in one folder that were created before `createdBefore`
 * (ISO timestamp), oldest first, capped at `limit`. Used by the
 * contribution orphan sweep, which only ever has to look at files older
 * than its grace period — a plain listDriveFolderFiles() would page
 * through every reviewed contribution to find them.
 */
export async function listDriveFilesCreatedBefore(
  config: DriveIntegrationConfig,
  folderId: string,
  createdBefore: string,
  limit: number
): Promise<DriveFileEntry[]> {
  if (!isDriveId(folderId)) {
    throw new Error("Invalid Drive folder ID: expected letters, digits, '-' and '_' only.");
  }
  // Drive's query language wants RFC 3339; a stray quote would break out of
  // the string literal, so only accept the canonical timestamp shape.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(createdBefore)) {
    throw new Error("Invalid timestamp for a Drive query.");
  }
  const token = await getWriteAccessToken(config);

  const url = new URL(DRIVE_FILES_URL);
  url.searchParams.set(
    "q",
    `'${folderId}' in parents and trashed = false and createdTime < '${createdBefore}'`
  );
  url.searchParams.set("fields", `files(${FILE_FIELDS})`);
  url.searchParams.set("orderBy", "createdTime");
  url.searchParams.set("pageSize", String(Math.min(Math.max(limit, 1), 100)));
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");

  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "<unreadable>");
    throw new Error(`Drive files.list failed (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
  }
  const data = (await response.json()) as { files?: DriveFileEntry[] };
  return data.files ?? [];
}

// ---------------------------------------------------------------------
// Read-only Web Crypto helpers for public PDF streaming & /api/files
//
// Uses `getReadOnlyDriveAccessToken` (raw Web Crypto RS256, `drive.readonly`
// scope) instead of `jose` + full `drive` scope so the public proxy stays
// least-privilege and fast within Cloudflare Workers Free Plan limits.
// ---------------------------------------------------------------------

const READONLY_META_FIELDS = "id, name, mimeType, size, createdTime, modifiedTime, md5Checksum, parents, trashed";
const READONLY_LIST_FIELDS = "id, name, mimeType, size, createdTime, modifiedTime, md5Checksum, shortcutDetails";
const VERIFIED_PARENT_TTL_MS = 10 * 60 * 1000;
const verifiedHierarchyCache = new Map<string, { expiresAt: number; entry?: DriveFileEntry }>();

/** Fetches lightweight metadata (5 quota units) for a single Drive file or folder. */
export async function getDriveFileMetadataReadOnly(
  config: DriveIntegrationConfig,
  fileId: string,
  preferOAuth = false,
): Promise<DriveFileEntry | null> {
  if (!isDriveId(fileId)) {
    throw new Error("Invalid Drive file ID.");
  }
  const token =
    preferOAuth && config.oauth
      ? await getOAuthAccessToken(config.oauth)
      : await getReadOnlyDriveAccessToken(config.serviceAccount);
  const url = new URL(`${DRIVE_FILES_URL}/${fileId}`);
  url.searchParams.set("fields", READONLY_META_FIELDS);
  url.searchParams.set("supportsAllDrives", "true");

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Drive metadata lookup failed (HTTP ${response.status}).`);
  }
  return (await response.json()) as DriveFileEntry;
}

/**
 * Verifies that `targetId` is either `rootFolderId` itself or lives inside its
 * descendant folder tree, preventing arbitrary Drive ID enumeration.
 * Positive checks (with entry metadata) are cached per isolate so subsequent
 * `206` byte-range chunks skip redundant Drive `files.get` round-trips.
 */
export async function isDescendantOfRootFolder(
  config: DriveIntegrationConfig,
  targetId: string,
  maxDepth = 12,
): Promise<{ allowed: boolean; entry: DriveFileEntry | null }> {
  if (!isDriveId(targetId) || !isDriveId(config.folderId)) {
    return { allowed: false, entry: null };
  }

  const now = Date.now();
  const cachedKey = `${config.folderId}|${targetId}`;
  const cachedHit = verifiedHierarchyCache.get(cachedKey);
  if (cachedHit && cachedHit.expiresAt > now && cachedHit.entry) {
    return { allowed: true, entry: cachedHit.entry };
  }

  const entry = await getDriveFileMetadataReadOnly(config, targetId);
  if (!entry || entry.trashed) {
    return { allowed: false, entry: null };
  }

  if (entry.id === config.folderId) {
    return { allowed: true, entry };
  }

  const visited = new Set<string>([entry.id]);
  let frontier: string[] = [...(entry.parents ?? [])];

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const nextFrontier: string[] = [];
    for (const parentId of frontier) {
      if (parentId === config.folderId) {
        verifiedHierarchyCache.set(cachedKey, { expiresAt: now + VERIFIED_PARENT_TTL_MS, entry });
        return { allowed: true, entry };
      }
      if (!isDriveId(parentId) || visited.has(parentId)) continue;
      visited.add(parentId);

      const parentCache = verifiedHierarchyCache.get(`${config.folderId}|${parentId}`);
      if (parentCache && parentCache.expiresAt > now) {
        verifiedHierarchyCache.set(cachedKey, { expiresAt: now + VERIFIED_PARENT_TTL_MS, entry });
        return { allowed: true, entry };
      }

      const parentMeta = await getDriveFileMetadataReadOnly(config, parentId);
      if (!parentMeta || parentMeta.trashed) continue;
      verifiedHierarchyCache.set(`${config.folderId}|${parentId}`, {
        expiresAt: now + VERIFIED_PARENT_TTL_MS,
      });
      if (parentMeta.parents?.length) {
        nextFrontier.push(...parentMeta.parents);
      }
    }
    frontier = nextFrontier;
  }

  return { allowed: false, entry: null };
}

/**
 * Lists non-trashed children inside `folderId` using the read-only Web Crypto
 * token, requesting `md5Checksum` and `modifiedTime` for content-addressable
 * caching. Resolves Drive shortcuts to their real target metadata.
 */
export async function listDriveFolderFilesReadOnly(
  config: DriveIntegrationConfig,
  folderId: string = config.folderId,
  preferOAuth = false,
): Promise<DriveFileEntry[]> {
  if (!isDriveId(folderId)) {
    throw new Error("Invalid Drive folder ID.");
  }

  const token =
    preferOAuth && config.oauth
      ? await getOAuthAccessToken(config.oauth)
      : await getReadOnlyDriveAccessToken(config.serviceAccount);
  const rawFiles: RawDriveFile[] = [];
  let pageToken: string | undefined;

  do {
    const url = new URL(DRIVE_FILES_URL);
    url.searchParams.set("q", `'${folderId}' in parents and trashed=false`);
    url.searchParams.set("fields", `nextPageToken, files(${READONLY_LIST_FIELDS})`);
    url.searchParams.set("orderBy", "modifiedTime desc");
    url.searchParams.set("pageSize", "100");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new Error(`Drive files.list failed (HTTP ${response.status}).`);
    }

    const json = (await response.json()) as { files?: RawDriveFile[]; nextPageToken?: string };
    rawFiles.push(...(json.files ?? []));
    pageToken = json.nextPageToken;
  } while (pageToken);

  const resolved = await Promise.all(
    rawFiles.map(async (file) => {
      if (file.mimeType !== DRIVE_SHORTCUT_MIME) return file;
      const targetId = file.shortcutDetails?.targetId;
      if (!targetId || !isDriveId(targetId)) return file;
      try {
        const target = await getDriveFileMetadataReadOnly(config, targetId, preferOAuth);
        if (!target || target.trashed) return file;
        return { ...target, name: file.name };
      } catch {
        return file;
      }
    }),
  );

  return resolved.sort((a, b) => {
    const aFolder = isDriveFolder(a) ? 0 : 1;
    const bFolder = isDriveFolder(b) ? 0 : 1;
    return aFolder - bFolder;
  });
}

/**
 * Streams raw file bytes from Google Drive API v3 (`files.get?alt=media`)
 * using the read-only Web Crypto token. Returns the raw `Response` directly
 * so callers pipe `response.body` without buffering inside the 128 MB RAM cap.
 */
export async function streamDriveFileReadOnly(
  config: DriveIntegrationConfig,
  fileId: string,
  method: "GET" | "HEAD" = "GET",
  rangeHeader?: string | null,
  preferOAuth = false,
): Promise<Response> {
  if (!isDriveId(fileId)) {
    throw new Error("Invalid Drive file ID.");
  }
  const token =
    preferOAuth && config.oauth
      ? await getOAuthAccessToken(config.oauth)
      : await getReadOnlyDriveAccessToken(config.serviceAccount);
  const url = new URL(`${DRIVE_FILES_URL}/${fileId}`);
  url.searchParams.set("alt", "media");
  url.searchParams.set("supportsAllDrives", "true");

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (rangeHeader) {
    headers["Range"] = rangeHeader;
  }

  return fetch(url, {
    method,
    headers,
  });
}

const ALLOWED_EXPORT_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

/**
 * Exports a native Google Workspace file (Docs / Slides / Sheets) via Drive API v3
 * `files.export` using an allowlisted target MIME type.
 */
export async function exportDriveFileReadOnly(
  config: DriveIntegrationConfig,
  fileId: string,
  exportMimeType: string,
  method: "GET" | "HEAD" = "GET",
  preferOAuth = false,
): Promise<Response> {
  if (!isDriveId(fileId)) {
    throw new Error("Invalid Drive file ID.");
  }
  const normalizedMime = exportMimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_EXPORT_MIMES.has(normalizedMime)) {
    throw new Error("Unsupported export MIME type.");
  }
  const token =
    preferOAuth && config.oauth
      ? await getOAuthAccessToken(config.oauth)
      : await getReadOnlyDriveAccessToken(config.serviceAccount);
  const url = new URL(`${DRIVE_FILES_URL}/${fileId}/export`);
  url.searchParams.set("mimeType", normalizedMime);
  url.searchParams.set("supportsAllDrives", "true");

  return fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
}

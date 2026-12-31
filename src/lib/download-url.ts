/**
 * Pure, client-safe helpers for same-origin PDF downloads and synchronized
 * PDF viewer toolbar auto-hide timing.
 *
 * Routing downloads through `/api/resources/download?id=<fileId>` keeps the
 * link on our own origin so Android browsers download the file directly
 * instead of handing a `drive.google.com` URL to the Google Drive app.
 */

export const RESOURCE_DOWNLOAD_ENDPOINT = "/api/resources/download";
export const FILES_LIST_ENDPOINT = "/api/files";

/** Matches Google Drive's embedded preview toolbar idle fade (~2.8–3s). */
export const TOOLBAR_IDLE_HIDE_MS = 2800;

/** Short grace delay before fading out when the pointer leaves the viewer frame. */
export const TOOLBAR_LEAVE_HIDE_MS = 500;

const DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,128}$/;

/** Strictly validates a Google Drive file ID before proxying or linking. */
export function isValidDriveFileId(fileId: string): boolean {
  return DRIVE_FILE_ID_PATTERN.test(fileId.trim());
}

const MD5_HEX_PATTERN = /^[a-f0-9]{32}$/i;

/** Normalizes a Google Drive `md5Checksum` to lowercase 32-char hex, or null if invalid. */
export function normalizeMd5Checksum(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  return MD5_HEX_PATTERN.test(trimmed) ? trimmed : null;
}

/** True when `value` is a valid 32-character hexadecimal MD5 checksum. */
export function isValidMd5Checksum(value: string | null | undefined): value is string {
  return normalizeMd5Checksum(value) !== null;
}

export type DownloadDispositionMode = "attachment" | "inline";

/**
 * Builds the same-origin download or inline-stream URL for a Drive resource.
 * When `version` is a valid Drive `md5Checksum`, appends `&v=<md5>` so
 * Cloudflare Edge Cache can cache the PDF immutably until its bytes change.
 */
export function buildResourceDownloadUrl(
  fileId: string,
  mode: DownloadDispositionMode = "attachment",
  version?: string | null | undefined,
): string {
  const params = new URLSearchParams({ id: fileId.trim() });
  if (mode === "inline") {
    params.set("mode", "inline");
  }
  const normalizedVersion = normalizeMd5Checksum(version);
  if (normalizedVersion) {
    params.set("v", normalizedVersion);
  }
  return `${RESOURCE_DOWNLOAD_ENDPOINT}?${params.toString()}`;
}

/** Builds the upstream direct-download URL on `drive.usercontent.google.com`. */
export function buildDriveDownloadUpstreamUrl(
  fileId: string,
  confirmToken?: string | undefined,
): string {
  const params = new URLSearchParams({
    id: fileId.trim(),
    export: "download",
    confirm: confirmToken && confirmToken.trim() ? confirmToken.trim() : "t",
  });
  return `https://drive.usercontent.google.com/download?${params.toString()}`;
}

/**
 * Sanitizes a catalog filename for safe use in HTTP `Content-Disposition`
 * headers (no CR/LF injection, path separators, quotes, or control characters).
 */
export function sanitizeDownloadFilename(name: string, fallback = "resource.pdf"): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fallback;
  }

  return cleaned.length > 180 ? cleaned.slice(0, 180).trim() : cleaned;
}

/**
 * Builds an RFC 5987-compliant `Content-Disposition` header (`attachment` or
 * `inline`) with both an ASCII fallback `filename` and UTF-8 `filename*`.
 */
export function buildContentDisposition(
  rawName: string,
  mode: DownloadDispositionMode = "attachment",
): string {
  const safeName = sanitizeDownloadFilename(rawName);
  const asciiFallback = safeName
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_")
    .trim() || "resource.pdf";
  const encoded = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/** Backwards-compatible alias for `buildContentDisposition(rawName, "attachment")`. */
export function buildContentDispositionAttachment(rawName: string): string {
  return buildContentDisposition(rawName, "attachment");
}

/**
 * Infers a browser-friendly download MIME type when Google Drive responds with
 * generic `application/octet-stream`.
 */
export function inferDownloadContentType(
  filename: string,
  upstreamContentType: string | null,
): string {
  const normalized = upstreamContentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized && normalized !== "application/octet-stream") {
    return normalized;
  }
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".doc")) return "application/msword";
  if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (lower.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
  if (lower.endsWith(".csv")) return "text/csv; charset=utf-8";
  if (lower.endsWith(".tsv")) return "text/tab-separated-values; charset=utf-8";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".txt") || lower.endsWith(".log")) return "text/plain; charset=utf-8";
  if (lower.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

/**
 * Extracts a `confirm` or `uuid` token from Google Drive's large-file
 * virus-scan HTML interstitial, if returned.
 */
export function extractDriveConfirmToken(html: string): {
  confirm?: string | undefined;
  uuid?: string | undefined;
} | null {
  const confirmMatch =
    html.match(/name=["']confirm["']\s+value=["']([^"']+)["']/i) ??
    html.match(/[?&]confirm=([0-9A-Za-z_-]+)/i);
  const uuidMatch = html.match(/name=["']uuid["']\s+value=["']([^"']+)["']/i);
  if (!confirmMatch && !uuidMatch) return null;
  return {
    confirm: confirmMatch?.[1],
    uuid: uuidMatch?.[1],
  };
}

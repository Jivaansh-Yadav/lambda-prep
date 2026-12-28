/**
 * Pure metadata helpers for the Google Drive crawler (`generate-drive-json.js`).
 *
 * Ensures binary files (PDF, DOCX, images, PPTX, XLSX, etc.) always include
 * `size` and normalized 32-char lowercase `md5Checksum`, while accurately
 * classifying native Google Workspace items (Docs/Sheets/Slides) that never
 * have a binary MD5 checksum from Drive.
 */

export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
export const DRIVE_SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
export const DRIVE_WORKSPACE_MIME_PREFIX = "application/vnd.google-apps.";
const MD5_HEX_RE = /^[a-f0-9]{32}$/i;

export function parseByteSize(raw) {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
}

export function normalizeMd5Checksum(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return MD5_HEX_RE.test(trimmed) ? trimmed : null;
}

export function isGoogleWorkspaceFile(mimeType) {
  return (
    typeof mimeType === "string" &&
    mimeType.startsWith(DRIVE_WORKSPACE_MIME_PREFIX) &&
    mimeType !== DRIVE_FOLDER_MIME &&
    mimeType !== DRIVE_SHORTCUT_MIME
  );
}

/**
 * True when a non-folder, non-Google-Workspace file from `files.list` is
 * missing either `md5Checksum` or `size` and should be re-fetched via
 * `files.get` with `supportsAllDrives: true`.
 */
export function needsMetadataBackfill(file) {
  if (!file || typeof file !== "object") return false;
  const mimeType = typeof file.mimeType === "string" ? file.mimeType : "";
  if (mimeType === DRIVE_FOLDER_MIME || mimeType === DRIVE_SHORTCUT_MIME) return false;
  if (isGoogleWorkspaceFile(mimeType)) return false;
  return normalizeMd5Checksum(file.md5Checksum) === null || parseByteSize(file.size) === null;
}

/**
 * Merges a primary Drive file object with a `files.get` backfill object,
 * preferring populated values from `backfill` without erasing known fields.
 */
export function mergeDriveMetadata(primary, backfill) {
  if (!backfill || typeof backfill !== "object") {
    return {
      ...primary,
      size: parseByteSize(primary?.size),
      md5Checksum: normalizeMd5Checksum(primary?.md5Checksum),
    };
  }
  const mergedMime = backfill.mimeType || primary.mimeType;
  return {
    ...primary,
    mimeType: mergedMime,
    createdTime: backfill.createdTime ?? primary.createdTime ?? null,
    modifiedTime: backfill.modifiedTime ?? primary.modifiedTime ?? null,
    size: parseByteSize(backfill.size) ?? parseByteSize(primary.size),
    md5Checksum:
      normalizeMd5Checksum(backfill.md5Checksum) ??
      normalizeMd5Checksum(primary.md5Checksum),
  };
}

/**
 * Summarizes MD5 coverage across a flattened list of crawled file nodes,
 * separating binary files (which Drive always hashes) from native Google
 * Workspace documents (which Drive never hashes).
 */
export function summarizeMd5Coverage(flatFiles) {
  let totalFiles = 0;
  let binaryFiles = 0;
  let binaryWithMd5 = 0;
  let binaryMissingMd5 = 0;
  let workspaceFiles = 0;
  let missingSize = 0;

  for (const file of flatFiles) {
    if (!file || typeof file !== "object") continue;
    totalFiles += 1;
    if (parseByteSize(file.size) === null) missingSize += 1;
    if (isGoogleWorkspaceFile(file.mimeType)) {
      workspaceFiles += 1;
      continue;
    }
    binaryFiles += 1;
    if (normalizeMd5Checksum(file.md5Checksum) !== null) {
      binaryWithMd5 += 1;
    } else {
      binaryMissingMd5 += 1;
    }
  }

  return {
    totalFiles,
    binaryFiles,
    binaryWithMd5,
    binaryMissingMd5,
    workspaceFiles,
    missingSize,
    binaryCoveragePct:
      binaryFiles > 0 ? Number(((binaryWithMd5 / binaryFiles) * 100).toFixed(2)) : 100,
  };
}

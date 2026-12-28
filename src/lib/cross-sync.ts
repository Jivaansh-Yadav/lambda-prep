/**
 * Pure helpers for Lambda Prep folder layout resolution (placing `md5-index.json`,
 * `local-md5-index.json`, and `sync-log.txt` alongside `ICSE` and `ISC`),
 * cross-sync diffing against live Google Drive MD5 checksums, and exportable
 * sync log formatting.
 */

import {
  SYNC_MANIFEST_FILENAME,
  normalizeSyncMd5,
  sanitizePathSegment,
  sanitizeRelativeFolderPath,
  type SyncFileEntry,
} from "./resource-sync";

export const LOCAL_MD5_FILENAME = "local-md5-index.json";
export const SYNC_LOG_FILENAME = "sync-log.txt";
export const SYNC_ARTIFACT_DIRNAME = "sync";

export const SYNC_SYSTEM_FILENAMES = new Set([
  SYNC_MANIFEST_FILENAME.toLowerCase(),
  LOCAL_MD5_FILENAME.toLowerCase(),
  SYNC_LOG_FILENAME.toLowerCase(),
  ".ds_store",
  "thumbs.db",
  "desktop.ini",
]);

const DATED_SYSTEM_FILE_RE =
  /^(?:md5-index|local-md5-index|sync-log)(?:-\d{4}-\d{2}-\d{2}(?:_\d{2}-\d{2}-\d{2})?)?\.(?:json|txt)$/i;

export function isSyncSystemFile(name: string): boolean {
  const clean = name.trim().toLowerCase();
  return SYNC_SYSTEM_FILENAMES.has(clean) || DATED_SYSTEM_FILE_RE.test(clean);
}

/**
 * Formats a compact filesystem-safe timestamp (`YYYY-MM-DD_HH-mm-ss`) used
 * when naming dated MD5 snapshots and logs inside `<Lambda Prep>/sync/`.
 */
export function formatSyncArtifactTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export function buildDatedManifestFilename(stamp: string): string {
  return `md5-index-${stamp}.json`;
}

export function buildDatedLocalMd5Filename(stamp: string): string {
  return `local-md5-index-${stamp}.json`;
}

export function buildDatedSyncLogFilename(stamp: string): string {
  return `sync-log-${stamp}.txt`;
}

export function isSyncSystemPath(
  relativePath: string,
  metaSubdirPrefix?: string | null,
): boolean {
  const cleanRel = sanitizeRelativeFolderPath(relativePath).toLowerCase();
  if (!cleanRel) return false;
  const parts = cleanRel.split("/").filter(Boolean);
  if (parts.length === 0) return false;
  if (isSyncSystemFile(parts[parts.length - 1]!)) return true;

  const metaParts = metaSubdirPrefix
    ? sanitizeRelativeFolderPath(metaSubdirPrefix).toLowerCase().split("/").filter(Boolean)
    : [];
  if (
    metaParts.length === 0 &&
    parts[0] === SYNC_ARTIFACT_DIRNAME
  ) {
    return true;
  }
  if (
    metaParts.length > 0 &&
    parts.length > metaParts.length &&
    metaParts.every((seg, i) => parts[i] === seg) &&
    parts[metaParts.length] === SYNC_ARTIFACT_DIRNAME
  ) {
    return true;
  }
  return false;
}

export interface LocalFileMd5Record {
  /** Path relative to the chosen local root folder handle (`/`-separated). */
  relativePath: string;
  /** Path relative to the Lambda Prep base folder where `ICSE`/`ISC` live. */
  baseRelativePath: string;
  folderPath: string;
  name: string;
  size: number;
  lastModified: number;
  md5: string;
}

export interface LocalMd5Inventory {
  schemaVersion: 1;
  generatedAt: string;
  rootFolderName: string;
  /** Subdirectory inside `rootFolderName` where `ICSE`/`ISC` and manifests live (`""` if root itself). */
  lambdaPrepSubdir: string;
  totalFiles: number;
  totalBytes: number;
  files: LocalFileMd5Record[];
}

export interface LambdaPrepBaseResolution {
  /** Leading Drive-root folder segment to strip when writing synced files (`null` if kept). */
  stripPrefix: string | null;
  /** Subfolder segments inside the chosen local root handle where manifests & logs are saved. */
  metaSubdirSegments: string[];
  /** Human-readable path label showing where `md5-index.json` / `sync-log.txt` live. */
  displayLabel: string;
}

/**
 * Determines where `md5-index.json`, `local-md5-index.json`, and `sync-log.txt`
 * belong so they sit directly inside the Lambda Prep folder alongside `ICSE`
 * and `ISC`, whether the admin picked the Lambda Prep folder itself or a parent
 * directory above it.
 */
export function resolveLambdaPrepBase(options: {
  localRootName?: string | null | undefined;
  driveRootName?: string | null | undefined;
  localTopLevelDirs?: readonly string[] | undefined;
}): LambdaPrepBaseResolution {
  const localRootClean = (options.localRootName ?? "").trim();
  const driveSeg = options.driveRootName ? sanitizePathSegment(options.driveRootName, "") : "";
  const topDirsLower = new Set(
    (options.localTopLevelDirs ?? []).map((d) => d.trim().toLowerCase()),
  );

  const hasBoardDirsAtRoot = topDirsLower.has("icse") || topDirsLower.has("isc");
  const rootMatchesDriveName =
    Boolean(driveSeg) &&
    localRootClean.length > 0 &&
    sanitizePathSegment(localRootClean).toLowerCase() === driveSeg.toLowerCase();

  // Case 1: Admin selected the Lambda Prep folder directly (contains ICSE/ISC or matches Drive root name).
  if (rootMatchesDriveName || hasBoardDirsAtRoot || !driveSeg) {
    const label = localRootClean || driveSeg || "Selected folder";
    return {
      stripPrefix: driveSeg || null,
      metaSubdirSegments: [],
      displayLabel: label,
    };
  }

  // Case 2: Admin selected a parent directory (e.g. "Jivaansh"), so files + manifests go in "<root>/<driveSeg>/".
  return {
    stripPrefix: null,
    metaSubdirSegments: [driveSeg],
    displayLabel: localRootClean ? `${localRootClean}/${driveSeg}` : driveSeg,
  };
}

/** Strips the duplicate leading Drive-root folder segment when syncing directly into the Lambda Prep folder. */
export function remapRelativeFolderForBase(
  rawFolderPath: string,
  stripPrefix: string | null,
): string {
  const cleaned = sanitizeRelativeFolderPath(rawFolderPath);
  if (!cleaned || !stripPrefix) return cleaned;
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length === 0) return "";
  if (parts[0]!.toLowerCase() === stripPrefix.trim().toLowerCase()) {
    return parts.slice(1).join("/");
  }
  return cleaned;
}

/** Computes the target relative file path inside the chosen local root handle. */
export function computeSyncTargetPath(
  entry: SyncFileEntry,
  stripPrefix: string | null,
  metaSubdirPrefix?: string | null,
): { folders: string[]; filename: string; relativePath: string } {
  let remapped = remapRelativeFolderForBase(entry.folderPath, stripPrefix);
  const metaClean = metaSubdirPrefix ? sanitizeRelativeFolderPath(metaSubdirPrefix) : "";
  if (
    metaClean &&
    entry.source === "extra" &&
    remapped.toLowerCase() !== metaClean.toLowerCase() &&
    !remapped.toLowerCase().startsWith(`${metaClean.toLowerCase()}/`)
  ) {
    remapped = remapped ? `${metaClean}/${remapped}` : metaClean;
  }
  const folders = remapped ? remapped.split("/").filter(Boolean) : [];
  const filename = sanitizePathSegment(entry.name, `file-${entry.id.slice(0, 8)}`);
  const relativePath = folders.length > 0 ? `${folders.join("/")}/${filename}` : filename;
  return { folders, filename, relativePath };
}

export interface CrossSyncChangedItem {
  entry: SyncFileEntry;
  relativePath: string;
  localMd5: string;
  driveMd5: string | null;
  localSize: number;
  driveSize: number | null;
  reason: "md5-mismatch" | "size-mismatch";
}

export interface CrossSyncUnchangedItem {
  entry: SyncFileEntry;
  relativePath: string;
  localMd5: string;
  driveMd5: string | null;
  localSize: number;
}

export interface CrossSyncMissingItem {
  entry: SyncFileEntry;
  relativePath: string;
  driveMd5: string | null;
  driveSize: number | null;
}

export interface CrossSyncDiffReport {
  generatedAt: string;
  driveRootName: string;
  syncBasePath: string;
  unchanged: CrossSyncUnchangedItem[];
  toDownload: CrossSyncMissingItem[];
  toReplace: CrossSyncChangedItem[];
  extraLocal: LocalFileMd5Record[];
  stats: {
    totalDriveFiles: number;
    totalLocalFiles: number;
    unchangedCount: number;
    downloadCount: number;
    replaceCount: number;
    extraCount: number;
    downloadBytes: number;
    replaceBytes: number;
    extraBytes: number;
  };
}

/**
 * Compares live Google Drive file entries against real locally hashed MD5
 * records and classifies every file as unchanged, missing (download), changed
 * (replace), or extra local (remove at end of sync).
 */
export function computeCrossSyncDiff(options: {
  driveFiles: readonly SyncFileEntry[];
  localFiles: readonly LocalFileMd5Record[];
  stripPrefix: string | null;
  driveRootName: string;
  syncBasePath: string;
  /** Optional relative folder prefixes inside the local root handle; when provided, only local files inside these prefixes can be flagged as extra. */
  scopedFolderPrefixes?: readonly string[] | undefined;
  /** Explicit extra-detection scope: `"all"` scans entire base, `"prefixes"` scans `scopedFolderPrefixes`, `"none"` skips extra-file flagging when tree is unloaded/partial. */
  scopeMode?: "all" | "prefixes" | "none" | undefined;
  /** Optional Lambda Prep subfolder prefix (when a parent dir is selected) so extra sources stay inside the scanned base. */
  metaSubdirPrefix?: string | null | undefined;
}): CrossSyncDiffReport {
  const { driveFiles, localFiles, stripPrefix, driveRootName, syncBasePath, metaSubdirPrefix } = options;

  // Build exact and lowercase maps for Windows/macOS case-insensitive compatibility.
  const localExact = new Map<string, LocalFileMd5Record>();
  const localLower = new Map<string, LocalFileMd5Record>();
  for (const lf of localFiles) {
    if (isSyncSystemPath(lf.relativePath, metaSubdirPrefix)) continue;
    localExact.set(lf.relativePath, lf);
    localLower.set(lf.relativePath.toLowerCase(), lf);
  }

  const matchedLocalPaths = new Set<string>();
  const unchanged: CrossSyncUnchangedItem[] = [];
  const toDownload: CrossSyncMissingItem[] = [];
  const toReplace: CrossSyncChangedItem[] = [];

  for (const entry of driveFiles) {
    const target = computeSyncTargetPath(entry, stripPrefix, metaSubdirPrefix);
    const local =
      localExact.get(target.relativePath) ??
      localLower.get(target.relativePath.toLowerCase()) ??
      null;
    const driveMd5 = normalizeSyncMd5(entry.md5Checksum);
    const driveSize = entry.size && entry.size > 0 ? Math.trunc(entry.size) : null;

    if (!local) {
      toDownload.push({
        entry,
        relativePath: target.relativePath,
        driveMd5,
        driveSize,
      });
      continue;
    }

    matchedLocalPaths.add(local.relativePath);
    const localMd5 = local.md5.trim().toLowerCase();

    if (driveMd5) {
      if (localMd5 === driveMd5) {
        unchanged.push({
          entry,
          relativePath: target.relativePath,
          localMd5,
          driveMd5,
          localSize: local.size,
        });
      } else {
        toReplace.push({
          entry,
          relativePath: target.relativePath,
          localMd5,
          driveMd5,
          localSize: local.size,
          driveSize,
          reason: "md5-mismatch",
        });
      }
    } else if (driveSize !== null && local.size !== driveSize) {
      toReplace.push({
        entry,
        relativePath: target.relativePath,
        localMd5,
        driveMd5: null,
        localSize: local.size,
        driveSize,
        reason: "size-mismatch",
      });
    } else {
      unchanged.push({
        entry,
        relativePath: target.relativePath,
        localMd5,
        driveMd5: null,
        localSize: local.size,
      });
    }
  }

  const normalizedScopes = (options.scopedFolderPrefixes ?? [])
    .map((s) => sanitizeRelativeFolderPath(s).toLowerCase())
    .filter(Boolean);

  const effectiveScopeMode: "all" | "prefixes" | "none" =
    options.scopeMode ?? (normalizedScopes.length > 0 ? "prefixes" : "all");

  const extraLocal = localFiles.filter((lf) => {
    if (isSyncSystemPath(lf.relativePath, metaSubdirPrefix)) return false;
    if (matchedLocalPaths.has(lf.relativePath)) return false;
    if (effectiveScopeMode === "none") return false;
    if (effectiveScopeMode === "all") return true;
    if (normalizedScopes.length === 0) return false;
    const relLower = lf.relativePath.toLowerCase();
    return normalizedScopes.some(
      (prefix) => relLower === prefix || relLower.startsWith(`${prefix}/`),
    );
  });

  const downloadBytes = toDownload.reduce((sum, x) => sum + (x.driveSize ?? 0), 0);
  const replaceBytes = toReplace.reduce((sum, x) => sum + (x.driveSize ?? 0), 0);
  const extraBytes = extraLocal.reduce((sum, x) => sum + x.size, 0);

  return {
    generatedAt: new Date().toISOString(),
    driveRootName,
    syncBasePath,
    unchanged,
    toDownload,
    toReplace,
    extraLocal,
    stats: {
      totalDriveFiles: driveFiles.length,
      totalLocalFiles: localFiles.filter((lf) => !isSyncSystemPath(lf.relativePath, metaSubdirPrefix)).length,
      unchangedCount: unchanged.length,
      downloadCount: toDownload.length,
      replaceCount: toReplace.length,
      extraCount: extraLocal.length,
      downloadBytes,
      replaceBytes,
      extraBytes,
    },
  };
}

/** Builds a serializable `local-md5-index.json` inventory object. */
export function buildLocalMd5Inventory(options: {
  rootFolderName: string;
  lambdaPrepSubdir: string;
  files: readonly LocalFileMd5Record[];
}): LocalMd5Inventory {
  const sorted = [...options.files].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const totalBytes = sorted.reduce((sum, f) => sum + f.size, 0);
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    rootFolderName: options.rootFolderName,
    lambdaPrepSubdir: options.lambdaPrepSubdir,
    totalFiles: sorted.length,
    totalBytes,
    files: sorted,
  };
}

/** Formats sync log records into a plain-text, exportable `sync-log.txt` document. */
export function formatSyncLogText(
  entries: readonly { ts: string; level: string; message: string }[],
  meta?: {
    rootName?: string | undefined;
    basePath?: string | undefined;
    startedAt?: string | null | undefined;
    finishedAt?: string | null | undefined;
  },
): string {
  const header = [
    "Lambda Prep — Sync Log",
    meta?.rootName ? `Target root: ${meta.rootName}` : null,
    meta?.basePath ? `Lambda Prep folder: ${meta.basePath}` : null,
    meta?.startedAt ? `Started: ${meta.startedAt}` : null,
    meta?.finishedAt ? `Finished: ${meta.finishedAt}` : null,
    `Exported: ${new Date().toISOString()}`,
    `Entries: ${entries.length}`,
    "------------------------------------------------------------",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  // Logs are stored newest-first in UI state; export chronologically oldest-first.
  const ordered = [...entries].reverse();
  const lines = ordered.map(
    (item) => `[${item.ts}] [${item.level.toUpperCase().padEnd(5, " ")}] ${item.message}`,
  );
  return `${header}\n${lines.join("\n")}\n`;
}

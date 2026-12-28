/**
 * Pure data structures, tree selection logic, MD5 audit / duplicate detection,
 * Drive URL parsing, token-bucket bandwidth throttling, and manifest generation
 * for Admin → Manage Resources → Sync resources.
 */

export interface SyncFileEntry {
  id: string;
  name: string;
  /** Logical catalog folder path joined with `/`, e.g. `"Community Resources/ICSE Class 10/Chemistry/General"`. */
  folderPath: string;
  /** Full relative file path inside the chosen local root folder. */
  relativePath: string;
  source: "cisce" | "community" | "extra";
  classLabel?: string | null | undefined;
  subject?: string | null | undefined;
  md5Checksum: string | null;
  size: number | null;
  mimeType: string | null;
  createdTime: string | null;
  modifiedTime: string | null;
  driveUrl: string;
  extraSourceId?: string | undefined;
}

export interface SyncFolderNode {
  path: string;
  name: string;
  files: SyncFileEntry[];
  children: SyncFolderNode[];
  /** Recursive count of all files under this folder. */
  fileCount: number;
  /** Recursive count of files with a known 32-char MD5 checksum. */
  md5Count: number;
  /** Recursive sum of known file sizes in bytes. */
  totalBytes: number;
}

export interface ExtraDriveSource {
  id: string;
  label: string;
  /** Raw Google Drive folder URL or ID entered by the admin. */
  driveInput: string;
  folderId: string;
  /** Target relative subfolder inside the local sync root. */
  targetSubfolderPath: string;
  addedAt: string;
  lastScannedAt?: string | null | undefined;
  files: SyncFileEntry[];
}

export interface Md5DuplicateGroup {
  md5: string;
  fileSize: number | null;
  wastedBytes: number;
  files: SyncFileEntry[];
}

export interface Md5AuditReport {
  totalFiles: number;
  binaryFiles: number;
  withMd5: number;
  missingMd5: number;
  skippedGoogleApps: number;
  coveragePct: number;
  duplicateGroups: Md5DuplicateGroup[];
  duplicateExtraCopies: number;
  wastedBytes: number;
  missingFiles: SyncFileEntry[];
}

export interface SyncManifestFileRecord {
  filename: string;
  path: string;
  folderPath: string;
  md5: string | null;
  size: number | null;
  createdTime: string | null;
  modifiedTime: string | null;
  mimeType: string | null;
  driveId: string;
  driveUrl: string;
  source: "cisce" | "community" | "extra";
  extraSourceId?: string | undefined;
}

export interface SyncManifest {
  schemaVersion: 1;
  generatedAt: string;
  rootFolderName: string;
  summary: {
    totalFiles: number;
    withMd5: number;
    missingMd5: number;
    skippedGoogleApps: number;
    duplicateGroups: number;
    totalBytes: number;
  };
  extraSources: Array<{
    id: string;
    label: string;
    folderId: string;
    targetSubfolderPath: string;
    fileCount: number;
  }>;
  files: SyncManifestFileRecord[];
}

export interface PersistedSyncSettings {
  selectedFolderPaths: string[];
  workerCount: number;
  /** Max aggregate download speed in bytes/sec (`0` = unlimited). */
  speedCapBytesPerSec: number;
  dedupeByMd5: boolean;
  verifyLocalMd5First: boolean;
  removeExtraLocalFiles: boolean;
  extraSources: ExtraDriveSource[];
  lastSavedAt: string | null;
}

export const SYNC_MANIFEST_FILENAME = "md5-index.json";
export const SYNC_SETTINGS_STORAGE_KEY = "lambda-prep:admin-sync-settings:v1";

const MD5_RE = /^[a-f0-9]{32}$/i;
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,128}$/;

export function normalizeSyncMd5(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return MD5_RE.test(trimmed) ? trimmed : null;
}

export function isGoogleWorkspaceMime(mimeType: string | null | undefined): boolean {
  return (
    typeof mimeType === "string" &&
    mimeType.toLowerCase().startsWith("application/vnd.google-apps.") &&
    mimeType.toLowerCase() !== "application/vnd.google-apps.folder" &&
    mimeType.toLowerCase() !== "application/vnd.google-apps.shortcut"
  );
}

/** Sanitizes a single folder or filename segment for safe storage across Windows/macOS/Linux. */
export function sanitizePathSegment(raw: string, fallback = "item"): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") return fallback;
  return cleaned.length > 140 ? cleaned.slice(0, 140).trim() : cleaned;
}

export function sanitizeRelativeFolderPath(raw: string): string {
  return raw
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== "." && part !== "..")
    .map((part) => sanitizePathSegment(part))
    .join("/");
}

export function buildDriveFileUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId.trim())}/view`;
}

export function buildDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId.trim())}`;
}

/**
 * Extracts a Google Drive folder ID from a pasted Drive URL or raw ID.
 * Supports:
 * - raw ID (`1Dref01UoCLaP6DrQHRxqY1Nrj-f5illc`)
 * - `https://drive.google.com/drive/folders/<ID>`
 * - `https://drive.google.com/drive/u/0/folders/<ID>?usp=sharing`
 * - `https://drive.google.com/open?id=<ID>`
 */
export function extractDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (DRIVE_ID_RE.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (!/(^|\.)google\.com$/i.test(parsed.hostname)) return null;
    const folderMatch = parsed.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,128})/);
    if (folderMatch?.[1] && DRIVE_ID_RE.test(folderMatch[1])) return folderMatch[1];
    const queryId = parsed.searchParams.get("id");
    if (queryId && DRIVE_ID_RE.test(queryId.trim())) return queryId.trim();
    return null;
  } catch {
    return null;
  }
}

/** Recomputes recursive `fileCount`, `md5Count`, and `totalBytes` on a folder tree. */
export function finalizeFolderNode(node: Omit<SyncFolderNode, "fileCount" | "md5Count" | "totalBytes">): SyncFolderNode {
  const children = node.children
    .map((child) => finalizeFolderNode(child))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  let fileCount = node.files.length;
  let md5Count = 0;
  let totalBytes = 0;

  for (const file of node.files) {
    if (normalizeSyncMd5(file.md5Checksum)) md5Count += 1;
    if (file.size && file.size > 0) totalBytes += file.size;
  }
  for (const child of children) {
    fileCount += child.fileCount;
    md5Count += child.md5Count;
    totalBytes += child.totalBytes;
  }

  return {
    path: node.path,
    name: node.name,
    files: [...node.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    children,
    fileCount,
    md5Count,
    totalBytes,
  };
}

/** Builds a nested `SyncFolderNode[]` tree from flat `SyncFileEntry[]` records. */
export function buildFolderTreeFromFiles(files: readonly SyncFileEntry[]): SyncFolderNode[] {
  interface MutableNode {
    path: string;
    name: string;
    files: SyncFileEntry[];
    childMap: Map<string, MutableNode>;
  }

  const rootMap = new Map<string, MutableNode>();

  for (const file of files) {
    const segments = sanitizeRelativeFolderPath(file.folderPath)
      .split("/")
      .filter(Boolean);
    if (segments.length === 0) segments.push("Unsorted");

    let currentMap = rootMap;
    let runningPath = "";
    let leafNode: MutableNode | null = null;

    for (const seg of segments) {
      runningPath = runningPath ? `${runningPath}/${seg}` : seg;
      let existing = currentMap.get(seg);
      if (!existing) {
        existing = {
          path: runningPath,
          name: seg,
          files: [],
          childMap: new Map(),
        };
        currentMap.set(seg, existing);
      }
      leafNode = existing;
      currentMap = existing.childMap;
    }

    if (leafNode) {
      leafNode.files.push(file);
    }
  }

  const convert = (node: MutableNode): SyncFolderNode =>
    finalizeFolderNode({
      path: node.path,
      name: node.name,
      files: node.files,
      children: Array.from(node.childMap.values()).map(convert),
    });

  return Array.from(rootMap.values())
    .map(convert)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function collectAllFolderPaths(nodes: readonly SyncFolderNode[]): string[] {
  const out: string[] = [];
  const walk = (node: SyncFolderNode) => {
    out.push(node.path);
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return out;
}

export function flattenTreeFiles(nodes: readonly SyncFolderNode[]): SyncFileEntry[] {
  const out: SyncFileEntry[] = [];
  const walk = (node: SyncFolderNode) => {
    out.push(...node.files);
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return out;
}

/** Toggles a folder and every descendant folder in the selection set. */
export function toggleFolderSubtree(
  current: ReadonlySet<string>,
  node: SyncFolderNode,
  checked: boolean,
): Set<string> {
  const next = new Set(current);
  const paths = collectAllFolderPaths([node]);
  for (const p of paths) {
    if (checked) next.add(p);
    else next.delete(p);
  }
  return next;
}

export type FolderSelectionState = "checked" | "unchecked" | "indeterminate";

export function getFolderSelectionState(
  selected: ReadonlySet<string>,
  node: SyncFolderNode,
): FolderSelectionState {
  const paths = collectAllFolderPaths([node]);
  let checkedCount = 0;
  for (const p of paths) {
    if (selected.has(p)) checkedCount += 1;
  }
  if (checkedCount === 0) return "unchecked";
  if (checkedCount === paths.length) return "checked";
  return "indeterminate";
}

/**
 * Resolves the exact list of files to sync from selected folder paths +
 * extra Drive subfolder links, skipping duplicate Drive IDs (and optionally
 * duplicate 32-char MD5 checksums so shortcuts never create redundant copies).
 */
export function selectFilesForSync(params: {
  tree: readonly SyncFolderNode[];
  selectedFolderPaths: ReadonlySet<string>;
  extraSources?: readonly ExtraDriveSource[] | undefined;
  dedupeByMd5?: boolean | undefined;
}): {
  files: SyncFileEntry[];
  skippedDuplicateIds: number;
  skippedDuplicateMd5: number;
  skippedGoogleApps: number;
} {
  const { tree, selectedFolderPaths, extraSources = [], dedupeByMd5 = true } = params;
  const seenIds = new Set<string>();
  const seenMd5s = new Set<string>();
  const files: SyncFileEntry[] = [];
  let skippedDuplicateIds = 0;
  let skippedDuplicateMd5 = 0;
  let skippedGoogleApps = 0;

  const pushCandidate = (entry: SyncFileEntry) => {
    if (isGoogleWorkspaceMime(entry.mimeType)) {
      skippedGoogleApps += 1;
      return;
    }
    if (seenIds.has(entry.id)) {
      skippedDuplicateIds += 1;
      return;
    }
    const md5 = normalizeSyncMd5(entry.md5Checksum);
    if (dedupeByMd5 && md5 && seenMd5s.has(md5)) {
      skippedDuplicateMd5 += 1;
      return;
    }
    seenIds.add(entry.id);
    if (md5) seenMd5s.add(md5);
    files.push(entry);
  };

  const walk = (node: SyncFolderNode) => {
    if (selectedFolderPaths.has(node.path)) {
      for (const file of node.files) pushCandidate(file);
    }
    for (const child of node.children) walk(child);
  };
  for (const root of tree) walk(root);

  for (const src of extraSources) {
    for (const file of src.files) {
      // Extra Drive sources are included only when explicitly selected.
      if (
        selectedFolderPaths.has(file.folderPath) ||
        selectedFolderPaths.has(src.targetSubfolderPath) ||
        selectedFolderPaths.has(`Extra Sources/${sanitizePathSegment(src.label)}`)
      ) {
        pushCandidate(file);
      }
    }
  }

  return { files, skippedDuplicateIds, skippedDuplicateMd5, skippedGoogleApps };
}

/**
 * Computes comprehensive MD5 coverage, missing-MD5 inventory, and exact
 * duplicate MD5 groups across all files (catalog + extra Drive sources).
 */
export function computeMd5Audit(files: readonly SyncFileEntry[]): Md5AuditReport {
  const byMd5 = new Map<string, SyncFileEntry[]>();
  const missingFiles: SyncFileEntry[] = [];
  let binaryFiles = 0;
  let withMd5 = 0;
  let skippedGoogleApps = 0;

  for (const file of files) {
    if (isGoogleWorkspaceMime(file.mimeType)) {
      skippedGoogleApps += 1;
      continue;
    }
    binaryFiles += 1;
    const md5 = normalizeSyncMd5(file.md5Checksum);
    if (!md5) {
      missingFiles.push(file);
      continue;
    }
    withMd5 += 1;
    const bucket = byMd5.get(md5);
    if (bucket) bucket.push(file);
    else byMd5.set(md5, [file]);
  }

  const duplicateGroups: Md5DuplicateGroup[] = [];
  let duplicateExtraCopies = 0;
  let wastedBytes = 0;

  for (const [md5, group] of byMd5.entries()) {
    if (group.length < 2) continue;
    const knownSize = group.find((f) => f.size && f.size > 0)?.size ?? null;
    const extraCount = group.length - 1;
    const groupWasted = knownSize ? knownSize * extraCount : 0;
    duplicateExtraCopies += extraCount;
    wastedBytes += groupWasted;
    duplicateGroups.push({
      md5,
      fileSize: knownSize,
      wastedBytes: groupWasted,
      files: [...group].sort((a, b) => a.relativePath.localeCompare(b.relativePath)),
    });
  }

  duplicateGroups.sort((a, b) => {
    if (b.wastedBytes !== a.wastedBytes) return b.wastedBytes - a.wastedBytes;
    return b.files.length - a.files.length;
  });

  const missingMd5 = binaryFiles - withMd5;
  const coveragePct =
    binaryFiles > 0 ? Math.round((withMd5 / binaryFiles) * 1000) / 10 : 100;

  return {
    totalFiles: files.length,
    binaryFiles,
    withMd5,
    missingMd5,
    skippedGoogleApps,
    coveragePct,
    duplicateGroups,
    duplicateExtraCopies,
    wastedBytes,
    missingFiles: missingFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath)),
  };
}

/** Builds the canonical root `md5-index.json` manifest written to disk. */
export function buildMd5Manifest(params: {
  files: readonly SyncFileEntry[];
  rootFolderName: string;
  extraSources?: readonly ExtraDriveSource[] | undefined;
}): SyncManifest {
  const { files, rootFolderName, extraSources = [] } = params;
  const audit = computeMd5Audit(files);
  let totalBytes = 0;
  const records: SyncManifestFileRecord[] = files.map((f) => {
    if (f.size && f.size > 0) totalBytes += f.size;
    return {
      filename: f.name,
      path: f.relativePath,
      folderPath: f.folderPath,
      md5: normalizeSyncMd5(f.md5Checksum),
      size: f.size && f.size > 0 ? Math.trunc(f.size) : null,
      createdTime: f.createdTime ?? null,
      modifiedTime: f.modifiedTime ?? null,
      mimeType: f.mimeType ?? null,
      driveId: f.id,
      driveUrl: f.driveUrl || buildDriveFileUrl(f.id),
      source: f.source,
      ...(f.extraSourceId ? { extraSourceId: f.extraSourceId } : {}),
    };
  });

  records.sort((a, b) => a.path.localeCompare(b.path));

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    rootFolderName,
    summary: {
      totalFiles: audit.totalFiles,
      withMd5: audit.withMd5,
      missingMd5: audit.missingMd5,
      skippedGoogleApps: audit.skippedGoogleApps,
      duplicateGroups: audit.duplicateGroups.length,
      totalBytes,
    },
    extraSources: extraSources.map((src) => ({
      id: src.id,
      label: src.label,
      folderId: src.folderId,
      targetSubfolderPath: src.targetSubfolderPath,
      fileCount: src.files.length,
    })),
    files: records,
  };
}

/**
 * Shared token-bucket bandwidth limiter used across parallel sync workers.
 * Dynamically reads `getCapBytesPerSec()` so admins can adjust the speed cap
 * mid-sync without restarting workers. `0` disables throttling.
 */
export function createTokenBucketLimiter(getCapBytesPerSec: () => number) {
  let available = 0;
  let lastRefillMs = Date.now();

  return async function consume(bytes: number, signal?: AbortSignal): Promise<void> {
    if (bytes <= 0) return;
    let remaining = bytes;
    while (remaining > 0) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const cap = getCapBytesPerSec();
      if (!Number.isFinite(cap) || cap <= 0) {
        return;
      }
      const now = Date.now();
      const elapsedSec = Math.max(0, (now - lastRefillMs) / 1000);
      lastRefillMs = now;
      available = Math.min(cap, available + elapsedSec * cap);

      if (available >= remaining) {
        available -= remaining;
        return;
      }
      if (available > 0) {
        remaining -= available;
        available = 0;
      }
      const waitMs = Math.min(250, Math.max(20, Math.ceil((remaining / cap) * 1000)));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, waitMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  };
}

export function loadPersistedSyncSettings(): PersistedSyncSettings {
  const defaults: PersistedSyncSettings = {
    selectedFolderPaths: [],
    workerCount: 3,
    speedCapBytesPerSec: 0,
    dedupeByMd5: true,
    verifyLocalMd5First: true,
    removeExtraLocalFiles: true,
    extraSources: [],
    lastSavedAt: null,
  };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(SYNC_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedSyncSettings>;
    return {
      selectedFolderPaths: Array.isArray(parsed.selectedFolderPaths)
        ? parsed.selectedFolderPaths.filter((p): p is string => typeof p === "string")
        : [],
      workerCount:
        typeof parsed.workerCount === "number" && Number.isFinite(parsed.workerCount)
          ? Math.min(8, Math.max(1, Math.trunc(parsed.workerCount)))
          : 3,
      speedCapBytesPerSec:
        typeof parsed.speedCapBytesPerSec === "number" && Number.isFinite(parsed.speedCapBytesPerSec) && parsed.speedCapBytesPerSec >= 0
          ? Math.trunc(parsed.speedCapBytesPerSec)
          : 0,
      dedupeByMd5: parsed.dedupeByMd5 !== false,
      verifyLocalMd5First: parsed.verifyLocalMd5First !== false,
      removeExtraLocalFiles: parsed.removeExtraLocalFiles !== false,
      extraSources: Array.isArray(parsed.extraSources) ? parsed.extraSources : [],
      lastSavedAt: typeof parsed.lastSavedAt === "string" ? parsed.lastSavedAt : null,
    };
  } catch {
    return defaults;
  }
}

export function savePersistedSyncSettings(settings: PersistedSyncSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SYNC_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota restrictions
  }
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

// ---------------------------------------------------------------------
// Live Google Drive folder tree (mirrors exact Drive hierarchy, zero static catalog)
// ---------------------------------------------------------------------

export interface LiveDriveEntry {
  id: string;
  name: string;
  mimeType: string | null;
  isFolder: boolean;
  size: number | null;
  md5Checksum: string | null;
  createdTime: string | null;
  modifiedTime: string | null;
  driveUrl: string;
}

export interface LiveDriveFolderNode {
  folderId: string;
  /** Exact relative Drive folder path joined with `/` using sanitized cross-OS segments. */
  path: string;
  /** Exact folder name as returned by Google Drive. */
  name: string;
  isRoot?: boolean | undefined;
  /** True once direct children of this folder have been live-fetched from Google Drive. */
  loaded: boolean;
  loading?: boolean | undefined;
  error?: string | null | undefined;
  lastFetchedAt?: string | null | undefined;
  files: SyncFileEntry[];
  children: LiveDriveFolderNode[];
  /** Recursive count of currently loaded files under this folder. */
  fileCount: number;
  /** Recursive count of currently loaded files with a valid 32-char MD5 checksum. */
  md5Count: number;
  /** Recursive sum of known file sizes across loaded files. */
  totalBytes: number;
  /** Recursive count of currently known subfolders (including unloaded descendants). */
  subfolderCount: number;
  /** True when this folder AND every discovered descendant folder have been live-fetched. */
  fullyLoaded: boolean;
}

function recomputeLiveDriveStats(
  node: Omit<LiveDriveFolderNode, "fileCount" | "md5Count" | "totalBytes" | "subfolderCount" | "fullyLoaded">,
): LiveDriveFolderNode {
  const children = node.children
    .map((child) => recomputeLiveDriveStats(child))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  let fileCount = node.files.length;
  let md5Count = 0;
  let totalBytes = 0;
  let subfolderCount = children.length;
  let fullyLoaded = node.loaded;

  for (const file of node.files) {
    if (normalizeSyncMd5(file.md5Checksum)) md5Count += 1;
    if (file.size && file.size > 0) totalBytes += file.size;
  }
  for (const child of children) {
    fileCount += child.fileCount;
    md5Count += child.md5Count;
    totalBytes += child.totalBytes;
    subfolderCount += child.subfolderCount;
    if (!child.fullyLoaded) fullyLoaded = false;
  }

  return {
    ...node,
    files: [...node.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    children,
    fileCount,
    md5Count,
    totalBytes,
    subfolderCount,
    fullyLoaded,
  };
}

export function createRootLiveDriveNode(
  folderId: string,
  name: string,
  initialChildren?: readonly LiveDriveEntry[],
  fetchedAt?: string | null,
): LiveDriveFolderNode {
  const safeName = sanitizePathSegment(name, "Google Drive");
  const base: LiveDriveFolderNode = {
    folderId,
    path: safeName,
    name: name.trim() || "Google Drive",
    isRoot: true,
    loaded: false,
    loading: false,
    error: null,
    lastFetchedAt: null,
    files: [],
    children: [],
    fileCount: 0,
    md5Count: 0,
    totalBytes: 0,
    subfolderCount: 0,
    fullyLoaded: false,
  };
  if (!initialChildren) return base;
  return applyLiveChildrenToDriveNode(base, folderId, initialChildren, fetchedAt);
}

/**
 * Immutably updates `targetFolderId` with freshly fetched Google Drive children,
 * using exact Drive folder and file names (sanitized only for local disk paths).
 * Preserves already-loaded descendant state for subfolders that still exist.
 */
export function applyLiveChildrenToDriveNode(
  root: LiveDriveFolderNode,
  targetFolderId: string,
  entries: readonly LiveDriveEntry[],
  fetchedAt: string | null = new Date().toISOString(),
): LiveDriveFolderNode {
  const update = (node: LiveDriveFolderNode): LiveDriveFolderNode => {
    if (node.folderId === targetFolderId) {
      const existingById = new Map<string, LiveDriveFolderNode>();
      for (const child of node.children) existingById.set(child.folderId, child);

      const nextChildren: LiveDriveFolderNode[] = [];
      const nextFiles: SyncFileEntry[] = [];
      const safeFolderPath = sanitizeRelativeFolderPath(node.path) || sanitizePathSegment(node.name, "Drive");

      for (const entry of entries) {
        if (entry.isFolder) {
          const safeChildSeg = sanitizePathSegment(entry.name, entry.id);
          const childPath = `${safeFolderPath}/${safeChildSeg}`;
          const prev = existingById.get(entry.id);
          if (prev) {
            // Rebase descendant paths if folder was renamed on Google Drive.
            const rebase = (sub: LiveDriveFolderNode, newPath: string): LiveDriveFolderNode => ({
              ...sub,
              path: newPath,
              files: sub.files.map((f) => ({
                ...f,
                folderPath: newPath,
                relativePath: `${newPath}/${sanitizePathSegment(f.name, f.id)}`,
              })),
              children: sub.children.map((gc) =>
                rebase(gc, `${newPath}/${sanitizePathSegment(gc.name, gc.folderId)}`),
              ),
            });
            nextChildren.push(rebase({ ...prev, name: entry.name }, childPath));
          } else {
            nextChildren.push({
              folderId: entry.id,
              path: childPath,
              name: entry.name,
              loaded: false,
              loading: false,
              error: null,
              lastFetchedAt: null,
              files: [],
              children: [],
              fileCount: 0,
              md5Count: 0,
              totalBytes: 0,
              subfolderCount: 0,
              fullyLoaded: false,
            });
          }
          continue;
        }

        const safeFileName = sanitizePathSegment(entry.name, entry.id);
        nextFiles.push({
          id: entry.id,
          name: entry.name,
          folderPath: safeFolderPath,
          relativePath: `${safeFolderPath}/${safeFileName}`,
          source: "community",
          md5Checksum: normalizeSyncMd5(entry.md5Checksum),
          size: entry.size && entry.size > 0 ? Math.trunc(entry.size) : null,
          mimeType: entry.mimeType ?? null,
          createdTime: entry.createdTime ?? null,
          modifiedTime: entry.modifiedTime ?? null,
          driveUrl: entry.driveUrl || buildDriveFileUrl(entry.id),
        });
      }

      return recomputeLiveDriveStats({
        ...node,
        loaded: true,
        loading: false,
        error: null,
        lastFetchedAt: fetchedAt,
        files: nextFiles,
        children: nextChildren,
      });
    }

    let changed = false;
    const updatedChildren = node.children.map((child) => {
      const next = update(child);
      if (next !== child) changed = true;
      return next;
    });
    if (!changed) return node;
    return recomputeLiveDriveStats({ ...node, children: updatedChildren });
  };

  return update(root);
}

/** Updates only the loading/error flags for a single live Drive folder node. */
export function setLiveDriveNodeStatus(
  root: LiveDriveFolderNode,
  targetFolderId: string,
  status: { loading?: boolean; error?: string | null },
): LiveDriveFolderNode {
  const update = (node: LiveDriveFolderNode): LiveDriveFolderNode => {
    if (node.folderId === targetFolderId) {
      return {
        ...node,
        ...(status.loading !== undefined ? { loading: status.loading } : {}),
        ...(status.error !== undefined ? { error: status.error } : {}),
      };
    }
    let changed = false;
    const nextChildren = node.children.map((child) => {
      const next = update(child);
      if (next !== child) changed = true;
      return next;
    });
    return changed ? { ...node, children: nextChildren } : node;
  };
  return update(root);
}

/** Finds a live Drive folder node by its Drive folder ID. */
export function findLiveDriveNode(
  root: LiveDriveFolderNode | null,
  folderId: string,
): LiveDriveFolderNode | null {
  if (!root) return null;
  if (root.folderId === folderId) return root;
  for (const child of root.children) {
    const found = findLiveDriveNode(child, folderId);
    if (found) return found;
  }
  return null;
}

/** Lists all unloaded Drive folder IDs under a subtree (breadth-first). */
export function collectUnloadedLiveDriveFolderIds(node: LiveDriveFolderNode): string[] {
  const out: string[] = [];
  const queue: LiveDriveFolderNode[] = [node];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (!current.loaded) {
      out.push(current.folderId);
      continue;
    }
    for (const child of current.children) queue.push(child);
  }
  return out;
}

/** Collects all loaded files inside a live Drive subtree. */
export function collectLiveDriveFiles(node: LiveDriveFolderNode | null): SyncFileEntry[] {
  if (!node) return [];
  const out: SyncFileEntry[] = [];
  const walk = (n: LiveDriveFolderNode) => {
    out.push(...n.files);
    for (const child of n.children) walk(child);
  };
  walk(node);
  return out;
}

/** Adapts a `LiveDriveFolderNode` to `SyncFolderNode` so shared selection/sync helpers stay DRY. */
export function liveDriveNodeToSyncFolderNode(node: LiveDriveFolderNode): SyncFolderNode {
  return {
    path: node.path,
    name: node.name,
    files: node.files,
    children: node.children.map(liveDriveNodeToSyncFolderNode),
    fileCount: node.fileCount,
    md5Count: node.md5Count,
    totalBytes: node.totalBytes,
  };
}

export type ScopedCleanupPlan = {
  mode: "all" | "prefixes" | "none";
  prefixes: string[];
};

/**
 * Computes strictly safe local folder prefixes eligible for extra-file cleanup.
 * Returns an explicit `mode` (`"all"`, `"prefixes"`, or `"none"`) so unchecked
 * or unloaded subfolders are never accidentally flagged for deletion.
 */
export function computeSafeScopedPrefixes(params: {
  driveRoot: LiveDriveFolderNode | null;
  selectedPaths: ReadonlySet<string>;
  stripPrefix: string | null;
  metaSubdirSegments: readonly string[];
  remapFolder: (rawFolderPath: string, stripPrefix: string | null) => string;
  extraSources?: readonly ExtraDriveSource[] | undefined;
}): ScopedCleanupPlan {
  const { driveRoot, selectedPaths, stripPrefix, metaSubdirSegments, remapFolder, extraSources = [] } = params;
  const metaPrefix = metaSubdirSegments.join("/");

  const out = new Set<string>();

  if (driveRoot) {
    const rootSync = liveDriveNodeToSyncFolderNode(driveRoot);
    const rootState = getFolderSelectionState(selectedPaths, rootSync);
    if (driveRoot.fullyLoaded && rootState === "checked") {
      // Whole Drive tree is loaded & selected — scope strictly to the Lambda Prep base folder (or all if direct root).
      if (metaPrefix) out.add(metaPrefix);
      else return { mode: "all", prefixes: [] };
    } else {
      // Partial or still-unloaded selection: only allow cleanup inside fully-loaded checked subtrees.
      const collectSafe = (node: LiveDriveFolderNode) => {
        const nodeSync = liveDriveNodeToSyncFolderNode(node);
        const state = getFolderSelectionState(selectedPaths, nodeSync);
        if (state === "unchecked") return;

        if (node.fullyLoaded && state === "checked") {
          const remapped = remapFolder(node.path, stripPrefix);
          if (remapped) out.add(remapped);
          return;
        }
        // Only descend into loaded children; never touch unloaded descendants.
        if (!node.loaded) return;
        for (const child of node.children) collectSafe(child);
      };
      collectSafe(driveRoot);
    }
  }

  for (const src of extraSources) {
    const selectedTarget =
      selectedPaths.has(src.targetSubfolderPath) ||
      src.files.some((f) => selectedPaths.has(f.folderPath));
    if (!selectedTarget) continue;
    const baseExtra = sanitizeRelativeFolderPath(src.targetSubfolderPath);
    if (!baseExtra) continue;
    out.add(metaPrefix && !baseExtra.toLowerCase().startsWith(`${metaPrefix.toLowerCase()}/`)
      ? `${metaPrefix}/${baseExtra}`
      : baseExtra);
  }

  const prefixes = [...out];
  return prefixes.length > 0
    ? { mode: "prefixes", prefixes }
    : { mode: "none", prefixes: [] };
}



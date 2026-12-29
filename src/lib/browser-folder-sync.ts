/**
 * Client-side persistent local folder sync engine using the File System Access API
 * (`window.showDirectoryPicker`) backed by IndexedDB handle persistence.
 *
 * Features:
 * - Saves the chosen disk/folder handle in IndexedDB so reloads remember it
 *   (and prompts cleanly for re-authorization via `requestPermission`).
 * - Places `md5-index.json`, `local-md5-index.json`, and `sync-log.txt` right
 *   inside the Lambda Prep folder alongside `ICSE` and `ISC`.
 * - Verifies local files with real streaming RFC 1321 MD5 hashing first,
 *   saves `local-md5-index.json`, skips unchanged files, replaces only those
 *   with changed MD5s, downloads missing files, and removes extra local files
 *   at the end (when enabled).
 * - Parallel worker pool (1–8 workers) with live Pause / Resume / Cancel and
 *   dynamic aggregate speed cap (token bucket shared across all workers).
 * - Writes full chronological `sync-log.txt` right alongside `md5-index.json`
 *   on pause, cancel, error, and completion, plus direct browser export helpers.
 */

import {
  LOCAL_MD5_FILENAME,
  SYNC_ARTIFACT_DIRNAME,
  SYNC_LOG_FILENAME,
  buildDatedLocalMd5Filename,
  buildDatedManifestFilename,
  buildDatedSyncLogFilename,
  buildLocalMd5Inventory,
  computeCrossSyncDiff,
  computeSyncTargetPath,
  formatSyncArtifactTimestamp,
  formatSyncLogText,
  isSyncSystemFile,
  isSyncSystemPath,
  resolveLambdaPrepBase,
  type CrossSyncDiffReport,
  type LocalFileMd5Record,
  type LocalMd5Inventory,
} from "./cross-sync";
import { Md5Hasher, computeBlobMd5Hex } from "./md5-hash";
import {
  SYNC_MANIFEST_FILENAME,
  buildMd5Manifest,
  createTokenBucketLimiter,
  normalizeSyncMd5,
  sanitizeRelativeFolderPath,
  type ExtraDriveSource,
  type SyncFileEntry,
  type SyncManifest,
} from "./resource-sync";

export const ADMIN_SYNC_DOWNLOAD_ENDPOINT = "/api/admin/sync-download";

const HANDLE_DB_NAME = "lambda-prep-sync-handles-v1";
const HANDLE_STORE_NAME = "handles";
const ROOT_HANDLE_KEY = "sync-root";

export type FileSystemPermissionState = "granted" | "denied" | "prompt";

interface PermissionCapableHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<FileSystemPermissionState>;
  requestPermission?: (desc?: { mode?: "read" | "readwrite" }) => Promise<FileSystemPermissionState>;
}

interface IterableDirectoryHandle extends FileSystemDirectoryHandle {
  entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
}

interface WindowWithDirPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: "desktop" | "documents" | "downloads" | "music" | "pictures" | "videos";
  }) => Promise<FileSystemDirectoryHandle>;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== "undefined" && typeof (window as WindowWithDirPicker).showDirectoryPicker === "function";
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        db.createObjectStore(HANDLE_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open local folder handle store."));
  });
}

export async function saveRootDirHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(HANDLE_STORE_NAME, "readwrite");
    tx.objectStore(HANDLE_STORE_NAME).put(handle, ROOT_HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Could not save folder handle."));
  });
  db.close();
}

export async function loadRootDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openHandleDb();
    const result = await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE_NAME, "readonly");
      const req = tx.objectStore(HANDLE_STORE_NAME).get(ROOT_HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearRootDirHandle(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE_NAME, "readwrite");
      tx.objectStore(HANDLE_STORE_NAME).delete(ROOT_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore cleanup failures
  }
}

export async function queryDirPermission(
  handle: FileSystemDirectoryHandle,
): Promise<FileSystemPermissionState> {
  const capable = handle as PermissionCapableHandle;
  if (typeof capable.queryPermission !== "function") return "granted";
  try {
    return await capable.queryPermission({ mode: "readwrite" });
  } catch {
    return "prompt";
  }
}

export async function requestDirPermission(
  handle: FileSystemDirectoryHandle,
): Promise<FileSystemPermissionState> {
  const capable = handle as PermissionCapableHandle;
  if (typeof capable.requestPermission !== "function") return "granted";
  try {
    return await capable.requestPermission({ mode: "readwrite" });
  } catch {
    return "denied";
  }
}

export async function pickSyncRootDirectory(): Promise<FileSystemDirectoryHandle> {
  const win = window as WindowWithDirPicker;
  if (typeof win.showDirectoryPicker !== "function") {
    throw new Error(
      "This browser does not support choosing a local folder directly. Use Chrome, Edge, or Brave on desktop.",
    );
  }
  const handle = await win.showDirectoryPicker({
    id: "lambda-prep-resources-sync",
    mode: "readwrite",
  });
  await saveRootDirHandle(handle);
  return handle;
}

/** Lists immediate child directory names inside `root` (for detecting `ICSE`/`ISC`). */
export async function listTopLevelDirNames(root: FileSystemDirectoryHandle): Promise<string[]> {
  const names: string[] = [];
  const iterable = root as IterableDirectoryHandle;
  if (typeof iterable.entries !== "function") return names;
  try {
    for await (const [name, handle] of iterable.entries()) {
      if (handle.kind === "directory") names.push(name);
    }
  } catch {
    // ignore unreadable directory listing
  }
  return names;
}

async function getOrCreateSubdir(
  root: FileSystemDirectoryHandle,
  segments: readonly string[],
): Promise<FileSystemDirectoryHandle> {
  let current = root;
  for (const seg of segments) {
    current = await current.getDirectoryHandle(seg, { create: true });
  }
  return current;
}

async function getExistingSubdir(
  root: FileSystemDirectoryHandle,
  segments: readonly string[],
): Promise<FileSystemDirectoryHandle | null> {
  let current = root;
  for (const seg of segments) {
    try {
      current = await current.getDirectoryHandle(seg, { create: false });
    } catch {
      return null;
    }
  }
  return current;
}

async function fileExistsWithNonZeroSize(
  root: FileSystemDirectoryHandle,
  folders: readonly string[],
  filename: string,
): Promise<number | null> {
  try {
    const dir = await getExistingSubdir(root, folders);
    if (!dir) return null;
    const fh = await dir.getFileHandle(filename, { create: false });
    const file = await fh.getFile();
    return file.size;
  } catch {
    return null;
  }
}

export async function writeTextFileInSubdir(
  root: FileSystemDirectoryHandle,
  subdirSegments: readonly string[],
  filename: string,
  content: string,
): Promise<void> {
  const dir = await getOrCreateSubdir(root, subdirSegments);
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(content);
  await writable.close();
}

export function getSyncArtifactSubdirSegments(
  metaSubdirSegments: readonly string[] = [],
): string[] {
  return [...metaSubdirSegments, SYNC_ARTIFACT_DIRNAME];
}

export async function readExistingManifest(
  root: FileSystemDirectoryHandle,
  metaSubdirSegments: readonly string[] = [],
): Promise<SyncManifest | null> {
  const candidates = [getSyncArtifactSubdirSegments(metaSubdirSegments), [...metaSubdirSegments]];
  for (const subdirSegments of candidates) {
    try {
      const dir = await getExistingSubdir(root, subdirSegments);
      if (!dir) continue;
      const fh = await dir.getFileHandle(SYNC_MANIFEST_FILENAME, { create: false });
      const file = await fh.getFile();
      const text = await file.text();
      const parsed = JSON.parse(text) as SyncManifest;
      if (!parsed || !Array.isArray(parsed.files)) continue;
      return parsed;
    } catch {
      // try fallback
    }
  }
  return null;
}

export async function writeManifestToRoot(
  root: FileSystemDirectoryHandle,
  manifest: SyncManifest,
  metaSubdirSegments: readonly string[] = [],
  artifactStamp?: string,
): Promise<{ datedFilename: string }> {
  const syncSubdir = getSyncArtifactSubdirSegments(metaSubdirSegments);
  const stamp = artifactStamp || formatSyncArtifactTimestamp(new Date());
  const datedFilename = buildDatedManifestFilename(stamp);
  const json = JSON.stringify(manifest, null, 2);
  await writeTextFileInSubdir(root, syncSubdir, SYNC_MANIFEST_FILENAME, json);
  await writeTextFileInSubdir(root, syncSubdir, datedFilename, json);
  return { datedFilename };
}

export async function writeLocalMd5ToSyncDir(
  root: FileSystemDirectoryHandle,
  inventory: LocalMd5Inventory,
  metaSubdirSegments: readonly string[] = [],
  artifactStamp?: string,
): Promise<{ datedFilename: string }> {
  const syncSubdir = getSyncArtifactSubdirSegments(metaSubdirSegments);
  const stamp = artifactStamp || formatSyncArtifactTimestamp(new Date());
  const datedFilename = buildDatedLocalMd5Filename(stamp);
  const json = JSON.stringify(inventory, null, 2);
  await writeTextFileInSubdir(root, syncSubdir, LOCAL_MD5_FILENAME, json);
  await writeTextFileInSubdir(root, syncSubdir, datedFilename, json);
  return { datedFilename };
}

export async function writeSyncLogToSyncDir(
  root: FileSystemDirectoryHandle,
  logText: string,
  metaSubdirSegments: readonly string[] = [],
  artifactStamp?: string,
): Promise<{ datedFilename: string }> {
  const syncSubdir = getSyncArtifactSubdirSegments(metaSubdirSegments);
  const stamp = artifactStamp || formatSyncArtifactTimestamp(new Date());
  const datedFilename = buildDatedSyncLogFilename(stamp);
  await writeTextFileInSubdir(root, syncSubdir, SYNC_LOG_FILENAME, logText);
  await writeTextFileInSubdir(root, syncSubdir, datedFilename, logText);
  return { datedFilename };
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = "text/plain; charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadManifestJson(manifest: SyncManifest): void {
  downloadTextFile(
    SYNC_MANIFEST_FILENAME,
    JSON.stringify(manifest, null, 2),
    "application/json",
  );
}

export function downloadJsonFile(filename: string, data: unknown): void {
  downloadTextFile(filename, JSON.stringify(data, null, 2), "application/json");
}

export interface LocalScanProgress {
  phase: "discovering" | "hashing";
  scanned: number;
  total: number;
  currentFile: string;
}

/**
 * Walks the Lambda Prep folder inside `rootHandle`, computes real streaming
 * MD5 checksums for every non-system file, writes `local-md5-index.json`
 * right alongside `ICSE` and `ISC`, and returns the complete inventory.
 */
export async function scanLocalFolderMd5s(
  rootHandle: FileSystemDirectoryHandle,
  options?: {
    metaSubdirSegments?: readonly string[] | undefined;
    signal?: AbortSignal | undefined;
    writeInventoryFile?: boolean | undefined;
    artifactTimestamp?: string | undefined;
    waitIfPaused?: (() => Promise<void>) | undefined;
    onProgress?: ((progress: LocalScanProgress) => void) | undefined;
  },
): Promise<LocalMd5Inventory> {
  const metaSubdirSegments = options?.metaSubdirSegments ?? [];
  const baseHandle =
    metaSubdirSegments.length > 0
      ? await getExistingSubdir(rootHandle, metaSubdirSegments)
      : rootHandle;

  const discovered: Array<{
    relativePath: string;
    baseRelativePath: string;
    folderPath: string;
    name: string;
    handle: FileSystemFileHandle;
  }> = [];

  const metaPrefix = metaSubdirSegments.join("/");
  let lastDiscoverEmitMs = 0;
  let lastYieldMs = Date.now();

  if (baseHandle) {
    const walk = async (dir: FileSystemDirectoryHandle, relSegments: string[]) => {
      if (options?.signal?.aborted) {
        throw new DOMException("Verification cancelled", "AbortError");
      }
      const iterable = dir as IterableDirectoryHandle;
      if (typeof iterable.entries !== "function") return;
      for await (const [name, entry] of iterable.entries()) {
        await options?.waitIfPaused?.();
        if (options?.signal?.aborted) {
          throw new DOMException("Verification cancelled", "AbortError");
        }
        if (entry.kind === "directory") {
          // Never scan the dedicated `<Lambda Prep>/sync/` folder as PDF content.
          if (relSegments.length === 0 && name.trim().toLowerCase() === SYNC_ARTIFACT_DIRNAME) {
            continue;
          }
          await walk(entry as FileSystemDirectoryHandle, [...relSegments, name]);
          continue;
        }
        if (isSyncSystemFile(name)) continue;
        const baseFolder = relSegments.join("/");
        const baseRelativePath = baseFolder ? `${baseFolder}/${name}` : name;
        const relativePath = metaPrefix ? `${metaPrefix}/${baseRelativePath}` : baseRelativePath;
        if (isSyncSystemPath(relativePath, metaPrefix)) continue;
        const folderPath = metaPrefix
          ? baseFolder
            ? `${metaPrefix}/${baseFolder}`
            : metaPrefix
          : baseFolder;
        discovered.push({
          relativePath,
          baseRelativePath,
          folderPath,
          name,
          handle: entry as FileSystemFileHandle,
        });
        const now = Date.now();
        if (
          discovered.length === 1 ||
          discovered.length % 25 === 0 ||
          now - lastDiscoverEmitMs >= 100
        ) {
          lastDiscoverEmitMs = now;
          options?.onProgress?.({
            phase: "discovering",
            scanned: discovered.length,
            total: 0,
            currentFile: baseRelativePath,
          });
        }
        if (now - lastYieldMs >= 16) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          lastYieldMs = Date.now();
        }
      }
    };
    await walk(baseHandle, []);
  }

  options?.onProgress?.({
    phase: "hashing",
    scanned: 0,
    total: discovered.length,
    currentFile: discovered[0]?.baseRelativePath ?? "",
  });

  const records: LocalFileMd5Record[] = [];
  for (let i = 0; i < discovered.length; i++) {
    await options?.waitIfPaused?.();
    if (options?.signal?.aborted) {
      throw new DOMException("Verification cancelled", "AbortError");
    }
    const item = discovered[i]!;
    options?.onProgress?.({
      phase: "hashing",
      scanned: i,
      total: discovered.length,
      currentFile: item.baseRelativePath,
    });
    const file = await item.handle.getFile();
    const md5 = await computeBlobMd5Hex(file, { signal: options?.signal });
    records.push({
      relativePath: item.relativePath,
      baseRelativePath: item.baseRelativePath,
      folderPath: item.folderPath,
      name: item.name,
      size: file.size,
      lastModified: file.lastModified,
      md5,
    });
    options?.onProgress?.({
      phase: "hashing",
      scanned: i + 1,
      total: discovered.length,
      currentFile: item.baseRelativePath,
    });
    if (Date.now() - lastYieldMs >= 16) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYieldMs = Date.now();
    }
  }

  const inventory = buildLocalMd5Inventory({
    rootFolderName: rootHandle.name,
    lambdaPrepSubdir: metaPrefix,
    files: records,
  });

  if (options?.writeInventoryFile !== false) {
    try {
      await writeLocalMd5ToSyncDir(
        rootHandle,
        inventory,
        metaSubdirSegments,
        options?.artifactTimestamp,
      );
    } catch {
      // Non-fatal if read-only permission during dry-run; still return computed inventory.
    }
  }

  return inventory;
}

/**
 * Deletes an extra file at `relativePath` inside `rootHandle` and prunes any
 * parent directories left completely empty, never climbing above `stopAtDepth`.
 */
export async function deleteLocalRelativeFile(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string,
  stopAtDepth = 0,
): Promise<boolean> {
  const parts = sanitizeRelativeFolderPath(relativePath).split("/").filter(Boolean);
  if (parts.length === 0) return false;
  const filename = parts.pop()!;
  const dir = await getExistingSubdir(rootHandle, parts);
  if (!dir) return false;

  try {
    await dir.removeEntry(filename, { recursive: false });
  } catch {
    return false;
  }

  // Prune newly emptied parent folders cleanly without touching the Lambda Prep base folder.
  while (parts.length > stopAtDepth) {
    const folderName = parts.pop()!;
    const parent = await getExistingSubdir(rootHandle, parts);
    if (!parent) break;
    try {
      const child = await parent.getDirectoryHandle(folderName, { create: false });
      const iterable = child as IterableDirectoryHandle;
      let hasAny = false;
      if (typeof iterable.entries === "function") {
        for await (const _entry of iterable.entries()) {
          hasAny = true;
          break;
        }
      }
      if (hasAny) break;
      await parent.removeEntry(folderName, { recursive: false });
    } catch {
      break;
    }
  }

  return true;
}

export type SyncWorkerState = {
  id: number;
  status: "idle" | "downloading" | "verifying" | "paused" | "done" | "error";
  fileName: string | null;
  relativePath: string | null;
  bytesDone: number;
  bytesTotal: number | null;
  speedBps: number;
  error: string | null;
};

export type SyncLogEntry = {
  ts: string;
  level: "info" | "skip" | "ok" | "error";
  message: string;
};

export type SyncRunStatus = "idle" | "running" | "paused" | "completed" | "cancelled" | "error";
export type SyncRunPhase = "verifying" | "syncing" | "cleaning" | "done";

export interface SyncProgressSnapshot {
  status: SyncRunStatus;
  phase: SyncRunPhase;
  totalFiles: number;
  processedFiles: number;
  downloadedFiles: number;
  replacedFiles: number;
  skippedFiles: number;
  removedExtraFiles: number;
  extraTotal: number;
  extraProcessed: number;
  failedFiles: number;
  bytesTransferred: number;
  totalBytesKnown: number;
  aggregateSpeedBps: number;
  etaSeconds: number | null;
  workers: SyncWorkerState[];
  recentLog: SyncLogEntry[];
  fullLog: SyncLogEntry[];
  verifyProgress: LocalScanProgress | null;
  metaDisplayPath: string;
  syncDirDisplayPath: string;
  artifactStamp: string;
  manifestWrittenAt: string | null;
  logWrittenAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export interface SyncController {
  pause: () => void;
  resume: () => void;
  cancel: () => void;
}

export function buildSyncFileDownloadUrl(entry: SyncFileEntry): string {
  // Always stream through the passcode-gated live Google Drive proxy (using
  // the OAuth refresh token when configured) so unindexed uploads and Drive
  // shortcut targets never hit 404 on the public `/api/resources/download` route.
  const params = new URLSearchParams({ id: entry.id });
  const md5 = normalizeSyncMd5(entry.md5Checksum);
  if (md5) params.set("v", md5);
  return `${ADMIN_SYNC_DOWNLOAD_ENDPOINT}?${params.toString()}`;
}

export interface RunFolderSyncOptions {
  rootHandle: FileSystemDirectoryHandle;
  filesToSync: readonly SyncFileEntry[];
  /** Full set of live Drive + extra files written into `md5-index.json`. */
  manifestFiles: readonly SyncFileEntry[];
  extraSources: readonly ExtraDriveSource[];
  workerCount: number;
  getSpeedCapBps: () => number;
  onProgress: (snapshot: SyncProgressSnapshot) => void;
  driveRootName?: string | null | undefined;
  /** Optional pre-resolved base folder config; auto-detected if omitted. */
  metaSubdirSegments?: readonly string[] | undefined;
  stripPrefix?: string | null | undefined;
  /** Run real local MD5 verification and write `local-md5-index.json` before syncing. */
  verifyLocalMd5First?: boolean | undefined;
  /** Delete extra local files absent from selected Drive tree at the end of sync. */
  removeExtraLocalFiles?: boolean | undefined;
  /** Optional precomputed Cross-Sync diff plan to execute directly without rehashing. */
  precomputedDiff?: CrossSyncDiffReport | null | undefined;
  /** Optional precomputed local MD5 inventory from Cross-Sync so incremental saves retain all records. */
  precomputedLocalInventory?: LocalMd5Inventory | null | undefined;
  /** Restrict extra-file removal strictly to these folder prefixes inside `rootHandle`. */
  scopedFolderPrefixes?: readonly string[] | undefined;
  /** Explicit extra-detection scope (`"all" | "prefixes" | "none"`). */
  scopeMode?: "all" | "prefixes" | "none" | undefined;
}

const CHECKPOINT_INTERVAL_MS = 15_000;
const CHECKPOINT_EVERY_FILES = 15;
const PROGRESS_EMIT_INTERVAL_MS = 100;
const PROGRESS_HEARTBEAT_MS = 500;

export interface ProgressEmitter {
  emit: (force?: boolean) => void;
  dispose: () => void;
}

/**
 * Leading + trailing throttle for sync progress snapshots.
 * Bursts inside `intervalMs` schedule a single trailing flush instead of
 * dropping updates so the UI never freezes on a stale snapshot.
 */
export function createProgressEmitter(
  onEmit: () => void,
  intervalMs = PROGRESS_EMIT_INTERVAL_MS,
): ProgressEmitter {
  let lastEmitMs = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const emitNow = () => {
    clearTimer();
    if (disposed) return;
    lastEmitMs = Date.now();
    onEmit();
  };

  return {
    emit(force = false) {
      if (disposed) return;
      if (force) {
        emitNow();
        return;
      }
      const now = Date.now();
      const elapsed = now - lastEmitMs;
      if (elapsed >= intervalMs && timer === null) {
        emitNow();
        return;
      }
      if (timer === null) {
        timer = setTimeout(emitNow, Math.max(0, intervalMs - elapsed));
      }
    },
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}

/**
 * Starts a parallel folder sync job writing files straight to the chosen local
 * directory handle, verifying local MD5s first, updating only changed files,
 * removing extra local files at the end, and auto-saving manifests + logs
 * periodically into `<Lambda Prep>/sync/` with dated history snapshots.
 */
export function startFolderSync(options: RunFolderSyncOptions): {
  controller: SyncController;
  done: Promise<SyncProgressSnapshot>;
} {
  const {
    rootHandle,
    filesToSync,
    manifestFiles,
    extraSources,
    getSpeedCapBps,
    onProgress,
    driveRootName,
    verifyLocalMd5First = true,
    removeExtraLocalFiles = true,
    precomputedDiff = null,
    precomputedLocalInventory = null,
    scopedFolderPrefixes,
    scopeMode,
  } = options;
  const workerCount = Math.min(8, Math.max(1, Math.trunc(options.workerCount)));

  const abortController = new AbortController();
  let isPaused = false;
  let isCancelled = false;
  let pauseResolvers: Array<() => void> = [];

  const waitIfPaused = async () => {
    while (isPaused && !isCancelled) {
      await new Promise<void>((resolve) => {
        pauseResolvers.push(resolve);
      });
    }
    if (isCancelled) {
      throw new DOMException("Sync cancelled", "AbortError");
    }
  };

  const wakePaused = () => {
    const list = pauseResolvers;
    pauseResolvers = [];
    for (const resolve of list) resolve();
  };

  const startedAtDate = new Date();
  const startedAt = startedAtDate.toISOString();
  const artifactStamp = formatSyncArtifactTimestamp(startedAtDate);

  let totalFilesCount = filesToSync.length;
  let totalBytesKnown = filesToSync.reduce((acc, f) => acc + (f.size && f.size > 0 ? f.size : 0), 0);
  const workers: SyncWorkerState[] = Array.from({ length: workerCount }, (_, idx) => ({
    id: idx + 1,
    status: "idle",
    fileName: null,
    relativePath: null,
    bytesDone: 0,
    bytesTotal: null,
    speedBps: 0,
    error: null,
  }));

  let downloadedFiles = 0;
  let replacedFiles = 0;
  let skippedFiles = 0;
  let removedExtraFiles = 0;
  let extraTotal = 0;
  let extraProcessed = 0;
  let failedFiles = 0;
  let authExpired = false;
  let bytesTransferred = 0;
  let manifestWrittenAt: string | null = null;
  let logWrittenAt: string | null = null;
  let runStatus: SyncRunStatus = "running";
  let runPhase: SyncRunPhase = verifyLocalMd5First && !precomputedDiff ? "verifying" : "syncing";
  let runError: string | null = null;
  let verifyProgress: LocalScanProgress | null = null;
  let metaDisplayPath = rootHandle.name;
  let syncDirDisplayPath = `${rootHandle.name}/${SYNC_ARTIFACT_DIRNAME}`;
  let activeMetaSubdir: string[] = [...(options.metaSubdirSegments ?? [])];
  let activeStripPrefix: string | null = options.stripPrefix ?? null;

  const localRecordsByRelPath = new Map<string, LocalFileMd5Record>();
  if (precomputedLocalInventory) {
    for (const rec of precomputedLocalInventory.files) {
      localRecordsByRelPath.set(rec.relativePath.toLowerCase(), rec);
    }
  }

  const fullLog: SyncLogEntry[] = [];
  let recentLog: SyncLogEntry[] = [];

  const speedSamples: Array<{ t: number; bytes: number }> = [];
  let bytesSinceLastEmit = 0;
  let lastCheckpointMs = Date.now();
  let filesSinceCheckpoint = 0;
  let checkpointInFlight = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const pushLog = (level: SyncLogEntry["level"], message: string) => {
    const entry: SyncLogEntry = {
      ts: new Date().toLocaleTimeString([], { hour12: false }),
      level,
      message,
    };
    fullLog.unshift(entry);
    recentLog = [entry, ...recentLog].slice(0, 120);
  };

  const computeSpeedAndEta = () => {
    const now = Date.now();
    while (speedSamples.length > 0 && now - speedSamples[0]!.t > 3000) {
      speedSamples.shift();
    }
    let windowBytes = 0;
    for (const s of speedSamples) windowBytes += s.bytes;
    const aggregateSpeedBps =
      speedSamples.length > 0
        ? windowBytes / Math.max(0.5, (now - speedSamples[0]!.t) / 1000)
        : 0;
    const remainingBytes = Math.max(0, totalBytesKnown - bytesTransferred);
    const etaSeconds =
      aggregateSpeedBps > 50 && remainingBytes > 0
        ? Math.ceil(remainingBytes / aggregateSpeedBps)
        : null;
    return { aggregateSpeedBps, etaSeconds };
  };

  const snapshot = (finishedAt: string | null = null): SyncProgressSnapshot => {
    const { aggregateSpeedBps, etaSeconds } = computeSpeedAndEta();
    return {
      status: runStatus,
      phase: runPhase,
      totalFiles: totalFilesCount,
      processedFiles: downloadedFiles + replacedFiles + skippedFiles + failedFiles,
      downloadedFiles,
      replacedFiles,
      skippedFiles,
      removedExtraFiles,
      extraTotal,
      extraProcessed,
      failedFiles,
      bytesTransferred,
      totalBytesKnown,
      aggregateSpeedBps: runStatus === "running" && runPhase === "syncing" ? aggregateSpeedBps : 0,
      etaSeconds: runStatus === "running" && runPhase === "syncing" ? etaSeconds : null,
      workers: workers.map((w) => ({ ...w })),
      recentLog: [...recentLog],
      fullLog: [...fullLog],
      verifyProgress: verifyProgress ? { ...verifyProgress } : null,
      metaDisplayPath,
      syncDirDisplayPath,
      artifactStamp,
      manifestWrittenAt,
      logWrittenAt,
      startedAt,
      finishedAt,
      error: runError,
    };
  };

  const flushProgress = (finishedAt: string | null = null) => {
    const now = Date.now();
    if (bytesSinceLastEmit > 0) {
      speedSamples.push({ t: now, bytes: bytesSinceLastEmit });
      bytesSinceLastEmit = 0;
    }
    onProgress(snapshot(finishedAt));
  };

  const progressEmitter = createProgressEmitter(() => flushProgress(null), PROGRESS_EMIT_INTERVAL_MS);

  const emit = (force = false, finishedAt: string | null = null) => {
    if (finishedAt !== null) {
      progressEmitter.dispose();
      flushProgress(finishedAt);
      return;
    }
    progressEmitter.emit(force);
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const startHeartbeat = () => {
    if (heartbeatTimer !== null || isCancelled || isPaused || runStatus !== "running") return;
    heartbeatTimer = setInterval(() => {
      if (isCancelled || isPaused || runStatus !== "running") {
        stopHeartbeat();
        return;
      }
      emit(true);
    }, PROGRESS_HEARTBEAT_MS);
  };

  const finalizeAndEmit = (finishedAt: string) => {
    stopHeartbeat();
    progressEmitter.dispose();
    const now = Date.now();
    if (bytesSinceLastEmit > 0) {
      speedSamples.push({ t: now, bytes: bytesSinceLastEmit });
      bytesSinceLastEmit = 0;
    }
    const finalSnap = snapshot(finishedAt);
    onProgress(finalSnap);
    return finalSnap;
  };

  let writeLock: Promise<void> = Promise.resolve();
  const writeCurrentManifestAndLog = (
    finishedAt: string | null = null,
    includeLocalInventory = false,
  ): Promise<void> => {
    const run = async () => {
      try {
        const manifest = buildMd5Manifest({
          files: manifestFiles,
          rootFolderName: driveRootName ?? rootHandle.name,
          extraSources,
        });
        await writeManifestToRoot(rootHandle, manifest, activeMetaSubdir, artifactStamp);
        manifestWrittenAt = manifest.generatedAt;
      } catch (err) {
        pushLog(
          "error",
          `Could not write ${SYNC_MANIFEST_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      if (includeLocalInventory && localRecordsByRelPath.size > 0) {
        try {
          const inventory = buildLocalMd5Inventory({
            rootFolderName: rootHandle.name,
            lambdaPrepSubdir: activeMetaSubdir.join("/"),
            files: [...localRecordsByRelPath.values()],
          });
          await writeLocalMd5ToSyncDir(rootHandle, inventory, activeMetaSubdir, artifactStamp);
        } catch (err) {
          pushLog(
            "error",
            `Could not write ${LOCAL_MD5_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      try {
        const logText = formatSyncLogText(fullLog, {
          rootName: rootHandle.name,
          basePath: metaDisplayPath,
          startedAt,
          finishedAt,
        });
        await writeSyncLogToSyncDir(rootHandle, logText, activeMetaSubdir, artifactStamp);
        logWrittenAt = new Date().toISOString();
      } catch (err) {
        pushLog(
          "error",
          `Could not write ${SYNC_LOG_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    };
    writeLock = writeLock.then(run, run);
    return writeLock;
  };

  const maybeAutoSaveCheckpoint = () => {
    filesSinceCheckpoint += 1;
    const now = Date.now();
    if (
      checkpointInFlight ||
      (filesSinceCheckpoint < CHECKPOINT_EVERY_FILES &&
        now - lastCheckpointMs < CHECKPOINT_INTERVAL_MS)
    ) {
      return;
    }
    checkpointInFlight = true;
    filesSinceCheckpoint = 0;
    lastCheckpointMs = now;
    void writeCurrentManifestAndLog(null, true)
      .then(() => emit(true))
      .finally(() => {
        checkpointInFlight = false;
      });
  };

  const controller: SyncController = {
    pause: () => {
      if (runStatus !== "running") return;
      isPaused = true;
      runStatus = "paused";
      stopHeartbeat();
      for (const w of workers) {
        if (w.status === "downloading" || w.status === "verifying") {
          w.status = "paused";
          w.speedBps = 0;
        }
      }
      pushLog("info", "Sync paused by admin.");
      emit(true);
      void writeCurrentManifestAndLog(null, true).then(() => emit(true));
    },
    resume: () => {
      if (runStatus !== "paused") return;
      isPaused = false;
      runStatus = "running";
      for (const w of workers) {
        if (w.status === "paused") {
          w.status = w.relativePath ? "downloading" : "idle";
        }
      }
      pushLog("info", "Sync resumed.");
      wakePaused();
      startHeartbeat();
      emit(true);
    },
    cancel: () => {
      if (runStatus !== "running" && runStatus !== "paused") return;
      isCancelled = true;
      isPaused = false;
      runStatus = "cancelled";
      stopHeartbeat();
      abortController.abort();
      wakePaused();
      pushLog("info", "Sync cancelled by admin.");
      emit(true);
    },
  };

  const done = (async (): Promise<SyncProgressSnapshot> => {
    const consumeTokens = createTokenBucketLimiter(getSpeedCapBps);
    startHeartbeat();

    // Resolve the Lambda Prep base folder (where ICSE and ISC live) so
    // the `sync/` artifact folder sits directly alongside `ICSE` and `ISC`.
    if (!options.metaSubdirSegments) {
      const topDirs = await listTopLevelDirNames(rootHandle);
      const base = resolveLambdaPrepBase({
        localRootName: rootHandle.name,
        driveRootName: driveRootName ?? null,
        localTopLevelDirs: topDirs,
      });
      activeMetaSubdir = base.metaSubdirSegments;
      activeStripPrefix = base.stripPrefix;
      metaDisplayPath = base.displayLabel;
    } else {
      metaDisplayPath =
        activeMetaSubdir.length > 0
          ? `${rootHandle.name}/${activeMetaSubdir.join("/")}`
          : rootHandle.name;
    }
    syncDirDisplayPath = `${metaDisplayPath}/${SYNC_ARTIFACT_DIRNAME}`;

    pushLog(
      "info",
      `Starting sync of ${filesToSync.length} selected files to "${metaDisplayPath}" with ${workerCount} worker${workerCount === 1 ? "" : "s"} (artifacts -> "${syncDirDisplayPath}").`,
    );
    emit(true);
    // Initial checkpoint so run start + Drive manifest snapshot exist immediately in `sync/`.
    await writeCurrentManifestAndLog(null, false);
    emit(true);

    // Phase 1: Real local MD5 verification (writes `sync/local-md5-index.json` + dated copy first).
    let workQueue: Array<{ entry: SyncFileEntry; action: "download" | "replace"; reason?: string }> = [];
    let extraToRemove: LocalFileMd5Record[] = [];

    try {
      let diff = precomputedDiff;
      if (!diff && verifyLocalMd5First) {
        runPhase = "verifying";
        pushLog("info", `Scanning local folder and building ${SYNC_ARTIFACT_DIRNAME}/${LOCAL_MD5_FILENAME}…`);
        emit(true);

        const inventory = await scanLocalFolderMd5s(rootHandle, {
          metaSubdirSegments: activeMetaSubdir,
          signal: abortController.signal,
          writeInventoryFile: true,
          artifactTimestamp: artifactStamp,
          waitIfPaused,
          onProgress: (p) => {
            verifyProgress = p;
            emit();
          },
        });
        verifyProgress = null;

        localRecordsByRelPath.clear();
        for (const rec of inventory.files) {
          localRecordsByRelPath.set(rec.relativePath.toLowerCase(), rec);
        }

        const metaPrefix = activeMetaSubdir.join("/") || null;
        diff = computeCrossSyncDiff({
          driveFiles: filesToSync,
          localFiles: inventory.files,
          stripPrefix: activeStripPrefix,
          driveRootName: driveRootName ?? rootHandle.name,
          syncBasePath: metaDisplayPath,
          scopedFolderPrefixes,
          scopeMode,
          metaSubdirPrefix: metaPrefix,
        });
        pushLog(
          "info",
          `Local MD5 check complete (${inventory.totalFiles} local files hashed -> ${SYNC_ARTIFACT_DIRNAME}/${buildDatedLocalMd5Filename(artifactStamp)}): ${diff.stats.unchangedCount} unchanged, ${diff.stats.replaceCount} changed, ${diff.stats.downloadCount} new, ${diff.stats.extraCount} extra.`,
        );
        emit(true);
      }

      if (diff) {
        skippedFiles = diff.unchanged.length;
        for (const item of diff.unchanged) {
          bytesTransferred += item.localSize;
        }
        workQueue = [
          ...diff.toReplace.map((r) => ({
            entry: r.entry,
            action: "replace" as const,
            reason:
              r.reason === "md5-mismatch"
                ? `MD5 changed (${r.localMd5.slice(0, 8)} → ${r.driveMd5?.slice(0, 8) ?? "?"})`
                : `Size changed (${r.localSize} → ${r.driveSize ?? "?"})`,
          })),
          ...diff.toDownload.map((m) => ({
            entry: m.entry,
            action: "download" as const,
          })),
        ];
        extraToRemove = [...diff.extraLocal];
        totalFilesCount = skippedFiles + workQueue.length;
        totalBytesKnown =
          diff.unchanged.reduce((s, x) => s + x.localSize, 0) +
          diff.stats.replaceBytes +
          diff.stats.downloadBytes;
      } else {
        // Fallback when verification toggle is explicitly disabled: use md5-index.json matching.
        const existingManifest = await readExistingManifest(rootHandle, activeMetaSubdir);
        const existingByDriveId = new Map(
          (existingManifest?.files ?? []).map((f) => [f.driveId, f]),
        );
        const metaPrefix = activeMetaSubdir.join("/") || null;
        for (const entry of filesToSync) {
          const target = computeSyncTargetPath(entry, activeStripPrefix, metaPrefix);
          const prev = existingByDriveId.get(entry.id);
          const entryMd5 = normalizeSyncMd5(entry.md5Checksum);
          const prevMatches =
            prev &&
            ((entryMd5 && prev.md5 === entryMd5) ||
              (!entryMd5 && entry.size && prev.size === entry.size));
          if (prevMatches) {
            const onDiskSize = await fileExistsWithNonZeroSize(
              rootHandle,
              target.folders,
              target.filename,
            );
            if (onDiskSize !== null && onDiskSize > 0) {
              skippedFiles += 1;
              bytesTransferred += onDiskSize;
              continue;
            }
          }
          workQueue.push({ entry, action: prev ? "replace" : "download" });
        }
      }
    } catch (err) {
      if (isCancelled || (err instanceof DOMException && err.name === "AbortError")) {
        runStatus = "cancelled";
        runPhase = "done";
        verifyProgress = null;
        stopHeartbeat();
        const fin = new Date().toISOString();
        await writeCurrentManifestAndLog(fin, true);
        return finalizeAndEmit(fin);
      }
      runStatus = "error";
      runPhase = "done";
      verifyProgress = null;
      runError = err instanceof Error ? err.message : String(err);
      pushLog("error", `Verification failed: ${runError}`);
      stopHeartbeat();
      const fin = new Date().toISOString();
      await writeCurrentManifestAndLog(fin, true);
      return finalizeAndEmit(fin);
    }

    // Phase 2: Download missing files & replace only changed-MD5 files.
    runPhase = "syncing";
    emit(true);
    let nextIndex = 0;

    const runWorker = async (worker: SyncWorkerState) => {
      while (!isCancelled) {
        try {
          await waitIfPaused();
        } catch {
          break;
        }

        const idx = nextIndex++;
        if (idx >= workQueue.length) break;
        const job = workQueue[idx]!;
        const entry = job.entry;
        const metaPrefix = activeMetaSubdir.join("/") || null;
        const { folders, filename, relativePath } = computeSyncTargetPath(entry, activeStripPrefix, metaPrefix);

        worker.status = "downloading";
        worker.fileName = entry.name;
        worker.relativePath = relativePath;
        worker.bytesDone = 0;
        worker.bytesTotal = entry.size && entry.size > 0 ? entry.size : null;
        worker.speedBps = 0;
        worker.error = null;
        emit();

        let fileStartMs = Date.now();
        let fileBytes = 0;
        const fileMd5Hasher = new Md5Hasher();
        try {
          const url = buildSyncFileDownloadUrl(entry);
          let response: Response | null = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            await waitIfPaused();
            const candidate = await fetch(url, {
              method: "GET",
              credentials: "same-origin",
              signal: abortController.signal,
            });
            if (candidate.ok) {
              response = candidate;
              break;
            }
            if ((candidate.status === 429 || candidate.status === 503) && attempt < 2) {
              const delayMs = 1500 * (attempt + 1);
              pushLog(
                "info",
                `Rate limited (${candidate.status}) on ${entry.name} — retrying in ${delayMs / 1000}s`,
              );
              emit();
              await new Promise<void>((resolve, reject) => {
                const onAbort = () => {
                  clearTimeout(timer);
                  reject(new DOMException("Sync cancelled", "AbortError"));
                };
                const timer = setTimeout(() => {
                  abortController.signal.removeEventListener("abort", onAbort);
                  resolve();
                }, delayMs);
                abortController.signal.addEventListener("abort", onAbort, { once: true });
              });
              continue;
            }
            response = candidate;
            break;
          }

          if (!response || !response.ok) {
            const status = response?.status ?? 0;
            if (status === 401) {
              authExpired = true;
              isCancelled = true;
              runError = "Admin session expired — sign in again to continue syncing.";
              abortController.abort();
              wakePaused();
              throw new Error(runError);
            }
            const rawDetail = response
              ? (await response.text().catch(() => ""))
                  .replace(/<[^>]*>/g, "")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 80)
              : "";
            throw new Error(rawDetail ? `HTTP ${status}: ${rawDetail}` : `HTTP ${status}`);
          }

          const contentLength = Number(response.headers.get("content-length") ?? 0);
          if (contentLength > 0) {
            if (worker.bytesTotal === null) totalBytesKnown += contentLength;
            worker.bytesTotal = contentLength;
          }

          const dirHandle = await getOrCreateSubdir(rootHandle, folders);
          const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
          const writable = await fileHandle.createWritable();

          try {
            const reader = response.body?.getReader();
            if (reader) {
              fileStartMs = Date.now();
              while (true) {
                await waitIfPaused();
                const { done: streamDone, value } = await reader.read();
                if (streamDone) break;
                if (!value || value.byteLength === 0) continue;

                await consumeTokens(value.byteLength, abortController.signal);
                await writable.write(value);
                fileMd5Hasher.update(value);

                fileBytes += value.byteLength;
                bytesTransferred += value.byteLength;
                bytesSinceLastEmit += value.byteLength;
                worker.bytesDone = fileBytes;
                const elapsed = Math.max(0.2, (Date.now() - fileStartMs) / 1000);
                worker.speedBps = fileBytes / elapsed;
                emit();
              }
            } else {
              const buf = new Uint8Array(await response.arrayBuffer());
              await consumeTokens(buf.byteLength, abortController.signal);
              await writable.write(buf);
              fileMd5Hasher.update(buf);
              fileBytes = buf.byteLength;
              bytesTransferred += buf.byteLength;
              bytesSinceLastEmit += buf.byteLength;
              worker.bytesDone = fileBytes;
            }
            await writable.close();
          } catch (streamErr) {
            await writable.abort().catch(() => undefined);
            throw streamErr;
          }

          const actualMd5 = fileMd5Hasher.digestHex();
          const folderRel = folders.join("/");
          const basePrefix = activeMetaSubdir.join("/");
          const baseRelativePath =
            basePrefix && relativePath.toLowerCase().startsWith(`${basePrefix.toLowerCase()}/`)
              ? relativePath.slice(basePrefix.length + 1)
              : relativePath;

          localRecordsByRelPath.set(relativePath.toLowerCase(), {
            relativePath,
            baseRelativePath,
            folderPath: folderRel,
            name: filename,
            size: fileBytes,
            lastModified: Date.now(),
            md5: actualMd5,
          });

          if (job.action === "replace") {
            replacedFiles += 1;
            pushLog(
              "ok",
              `Replaced: ${relativePath}${job.reason ? ` [${job.reason}]` : ""}`,
            );
          } else {
            downloadedFiles += 1;
            pushLog("ok", `Downloaded: ${relativePath}`);
          }
          emit();
          maybeAutoSaveCheckpoint();
        } catch (err) {
          if (isCancelled || (err instanceof DOMException && err.name === "AbortError")) {
            worker.status = "idle";
            worker.speedBps = 0;
            break;
          }
          const msg = err instanceof Error ? err.message : String(err);
          failedFiles += 1;
          worker.status = "error";
          worker.error = msg;
          worker.speedBps = 0;
          pushLog("error", `Failed: ${relativePath} (${msg})`);
          emit(true);
          maybeAutoSaveCheckpoint();
        }
      }

      if (!isCancelled) {
        worker.status = "done";
        worker.fileName = null;
        worker.relativePath = null;
        worker.bytesDone = 0;
        worker.bytesTotal = null;
        worker.speedBps = 0;
        emit(true);
      }
    };

    try {
      await Promise.all(workers.map((w) => runWorker(w)));

      // Flush checkpoint at end of downloads before cleanup so logs & local MD5s are safe even if cleanup stops.
      await writeCurrentManifestAndLog(null, true);
      emit(true);

      // Phase 3: Remove extra local files absent from Google Drive ONLY when
      // sync completed cleanly with zero download/session failures.
      if (!isCancelled && !authExpired && removeExtraLocalFiles && extraToRemove.length > 0) {
        if (failedFiles > 0) {
          pushLog(
            "info",
            `Skipped extra-file cleanup (${extraToRemove.length} file(s)) because ${failedFiles} download(s) failed.`,
          );
        } else {
          runPhase = "cleaning";
          extraTotal = extraToRemove.length;
          extraProcessed = 0;
          pushLog("info", `Removing ${extraToRemove.length} extra local file(s)…`);
          emit(true);
          for (const extra of extraToRemove) {
            if (isCancelled) break;
            await waitIfPaused();
            const deleted = await deleteLocalRelativeFile(
              rootHandle,
              extra.relativePath,
              activeMetaSubdir.length,
            );
            extraProcessed += 1;
            if (deleted) {
              removedExtraFiles += 1;
              localRecordsByRelPath.delete(extra.relativePath.toLowerCase());
              pushLog("info", `Removed extra: ${extra.relativePath}`);
            } else {
              failedFiles += 1;
              pushLog("error", `Could not remove extra: ${extra.relativePath}`);
            }
            emit();
            maybeAutoSaveCheckpoint();
          }
        }
      }

      runPhase = "done";
      const finishedAt = new Date().toISOString();
      if (authExpired) {
        runStatus = "error";
      } else if (isCancelled) {
        runStatus = "cancelled";
      } else {
        runStatus = "completed";
        pushLog(
          "info",
          `Sync finished: ${downloadedFiles} downloaded, ${replacedFiles} replaced, ${skippedFiles} unchanged, ${removedExtraFiles} extra removed, ${failedFiles} failed. Saved ${SYNC_MANIFEST_FILENAME}, ${LOCAL_MD5_FILENAME}, and ${SYNC_LOG_FILENAME} (plus ${artifactStamp} snapshots) in "${syncDirDisplayPath}".`,
        );
      }
      stopHeartbeat();
      await writeCurrentManifestAndLog(finishedAt, true);
      return finalizeAndEmit(finishedAt);
    } catch (err) {
      runPhase = "done";
      const finishedAt = new Date().toISOString();
      if (isCancelled || (err instanceof DOMException && err.name === "AbortError")) {
        runStatus = "cancelled";
      } else {
        runStatus = "error";
        runError = err instanceof Error ? err.message : String(err);
        pushLog("error", `Sync stopped: ${runError}`);
      }
      stopHeartbeat();
      await writeCurrentManifestAndLog(finishedAt, true);
      return finalizeAndEmit(finishedAt);
    }
  })();

  return { controller, done };
}

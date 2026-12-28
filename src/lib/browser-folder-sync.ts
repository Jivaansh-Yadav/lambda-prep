/**
 * Client-side persistent local folder sync engine using the File System Access API
 * (`window.showDirectoryPicker`) backed by IndexedDB handle persistence.
 *
 * Features:
 * - Saves the chosen disk/folder handle in IndexedDB so reloads remember it
 *   (and prompts cleanly for re-authorization via `requestPermission`).
 * - Parallel worker pool (1–8 workers) with live Pause / Resume / Cancel.
 * - Dynamic aggregate speed cap (token bucket shared across all workers).
 * - Resumable / incremental sync: reads existing `md5-index.json` at the root
 *   folder and skips files whose `driveId` + `md5`/`size` already match AND
 *   whose file actually exists on disk.
 * - Writes an up-to-date `md5-index.json` to the root of the chosen folder
 *   whenever sync pauses, cancels, or completes (plus direct browser download
 *   fallback for browsers without File System Access API).
 */

import { buildResourceDownloadUrl } from "./download-url";
import {
  SYNC_MANIFEST_FILENAME,
  buildMd5Manifest,
  createTokenBucketLimiter,
  normalizeSyncMd5,
  sanitizePathSegment,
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

/** Splits a sanitized relative file path into nested folder segments + safe filename. */
function splitRelativeTarget(entry: SyncFileEntry): { folders: string[]; filename: string } {
  const folders = sanitizeRelativeFolderPath(entry.folderPath)
    .split("/")
    .filter(Boolean);
  const filename = sanitizePathSegment(entry.name, `file-${entry.id.slice(0, 8)}`);
  return { folders, filename };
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

async function fileExistsWithNonZeroSize(
  root: FileSystemDirectoryHandle,
  folders: readonly string[],
  filename: string,
): Promise<number | null> {
  try {
    let current = root;
    for (const seg of folders) {
      current = await current.getDirectoryHandle(seg, { create: false });
    }
    const fh = await current.getFileHandle(filename, { create: false });
    const file = await fh.getFile();
    return file.size;
  } catch {
    return null;
  }
}

export async function readExistingManifest(
  root: FileSystemDirectoryHandle,
): Promise<SyncManifest | null> {
  try {
    const fh = await root.getFileHandle(SYNC_MANIFEST_FILENAME, { create: false });
    const file = await fh.getFile();
    const text = await file.text();
    const parsed = JSON.parse(text) as SyncManifest;
    if (!parsed || !Array.isArray(parsed.files)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeManifestToRoot(
  root: FileSystemDirectoryHandle,
  manifest: SyncManifest,
): Promise<void> {
  const fh = await root.getFileHandle(SYNC_MANIFEST_FILENAME, { create: true });
  const writable = await fh.createWritable();
  await writable.write(JSON.stringify(manifest, null, 2));
  await writable.close();
}

export function downloadManifestJson(manifest: SyncManifest): void {
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = SYNC_MANIFEST_FILENAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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

export interface SyncProgressSnapshot {
  status: SyncRunStatus;
  totalFiles: number;
  processedFiles: number;
  downloadedFiles: number;
  skippedFiles: number;
  failedFiles: number;
  bytesTransferred: number;
  totalBytesKnown: number;
  aggregateSpeedBps: number;
  etaSeconds: number | null;
  workers: SyncWorkerState[];
  recentLog: SyncLogEntry[];
  manifestWrittenAt: string | null;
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
  if (entry.source === "extra") {
    const params = new URLSearchParams({ id: entry.id });
    const md5 = normalizeSyncMd5(entry.md5Checksum);
    if (md5) params.set("v", md5);
    return `${ADMIN_SYNC_DOWNLOAD_ENDPOINT}?${params.toString()}`;
  }
  const base = buildResourceDownloadUrl(entry.id, "attachment", entry.md5Checksum);
  return `${base}&full=1`;
}

export interface RunFolderSyncOptions {
  rootHandle: FileSystemDirectoryHandle;
  filesToSync: readonly SyncFileEntry[];
  /** Full set of catalog + extra files written into root `md5-index.json`. */
  manifestFiles: readonly SyncFileEntry[];
  extraSources: readonly ExtraDriveSource[];
  workerCount: number;
  getSpeedCapBps: () => number;
  onProgress: (snapshot: SyncProgressSnapshot) => void;
}

/**
 * Starts a parallel folder sync job writing files straight to the chosen local
 * directory handle. Returns a controller for mid-sync Pause / Resume / Cancel.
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

  const startedAt = new Date().toISOString();
  const totalBytesKnown = filesToSync.reduce((acc, f) => acc + (f.size && f.size > 0 ? f.size : 0), 0);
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
  let skippedFiles = 0;
  let failedFiles = 0;
  let bytesTransferred = 0;
  let manifestWrittenAt: string | null = null;
  let runStatus: SyncRunStatus = "running";
  let runError: string | null = null;
  let recentLog: SyncLogEntry[] = [];

  // Sliding window for accurate live aggregate speed (last 3 seconds).
  const speedSamples: Array<{ t: number; bytes: number }> = [];
  let bytesSinceLastEmit = 0;
  let lastEmitMs = 0;

  const pushLog = (level: SyncLogEntry["level"], message: string) => {
    recentLog = [
      { ts: new Date().toLocaleTimeString([], { hour12: false }), level, message },
      ...recentLog,
    ].slice(0, 60);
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
      totalFiles: filesToSync.length,
      processedFiles: downloadedFiles + skippedFiles + failedFiles,
      downloadedFiles,
      skippedFiles,
      failedFiles,
      bytesTransferred,
      totalBytesKnown,
      aggregateSpeedBps: runStatus === "running" ? aggregateSpeedBps : 0,
      etaSeconds: runStatus === "running" ? etaSeconds : null,
      workers: workers.map((w) => ({ ...w })),
      recentLog: [...recentLog],
      manifestWrittenAt,
      startedAt,
      finishedAt,
      error: runError,
    };
  };

  const emit = (force = false, finishedAt: string | null = null) => {
    const now = Date.now();
    if (!force && now - lastEmitMs < 140) return;
    lastEmitMs = now;
    if (bytesSinceLastEmit > 0) {
      speedSamples.push({ t: now, bytes: bytesSinceLastEmit });
      bytesSinceLastEmit = 0;
    }
    onProgress(snapshot(finishedAt));
  };

  const writeCurrentManifest = async () => {
    try {
      const manifest = buildMd5Manifest({
        files: manifestFiles,
        rootFolderName: rootHandle.name,
        extraSources,
      });
      await writeManifestToRoot(rootHandle, manifest);
      manifestWrittenAt = manifest.generatedAt;
    } catch (err) {
      pushLog(
        "error",
        `Could not write ${SYNC_MANIFEST_FILENAME}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const controller: SyncController = {
    pause: () => {
      if (runStatus !== "running") return;
      isPaused = true;
      runStatus = "paused";
      for (const w of workers) {
        if (w.status === "downloading" || w.status === "verifying") {
          w.status = "paused";
          w.speedBps = 0;
        }
      }
      pushLog("info", "Sync paused by admin.");
      emit(true);
      void writeCurrentManifest().then(() => emit(true));
    },
    resume: () => {
      if (runStatus !== "paused") return;
      isPaused = false;
      runStatus = "running";
      for (const w of workers) {
        if (w.status === "paused") {
          w.status = "downloading";
        }
      }
      pushLog("info", "Sync resumed.");
      wakePaused();
      emit(true);
    },
    cancel: () => {
      if (runStatus !== "running" && runStatus !== "paused") return;
      isCancelled = true;
      isPaused = false;
      runStatus = "cancelled";
      abortController.abort();
      wakePaused();
      pushLog("info", "Sync cancelled by admin.");
      emit(true);
    },
  };

  const done = (async (): Promise<SyncProgressSnapshot> => {
    const consumeTokens = createTokenBucketLimiter(getSpeedCapBps);
    const existingManifest = await readExistingManifest(rootHandle);
    const existingByDriveId = new Map(
      (existingManifest?.files ?? []).map((f) => [f.driveId, f]),
    );

    pushLog(
      "info",
      `Starting sync of ${filesToSync.length} files to "${rootHandle.name}" with ${workerCount} worker${workerCount === 1 ? "" : "s"}.`,
    );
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
        if (idx >= filesToSync.length) break;
        const entry = filesToSync[idx]!;
        const { folders, filename } = splitRelativeTarget(entry);

        worker.status = "verifying";
        worker.fileName = entry.name;
        worker.relativePath = `${folders.join("/")}/${filename}`;
        worker.bytesDone = 0;
        worker.bytesTotal = entry.size && entry.size > 0 ? entry.size : null;
        worker.speedBps = 0;
        worker.error = null;
        emit();

        // Incremental skip: if root md5-index.json matches driveId + md5/size AND file is on disk.
        const prev = existingByDriveId.get(entry.id);
        const entryMd5 = normalizeSyncMd5(entry.md5Checksum);
        const prevMatches =
          prev &&
          ((entryMd5 && prev.md5 === entryMd5) ||
            (!entryMd5 && entry.size && prev.size === entry.size));
        if (prevMatches) {
          const onDiskSize = await fileExistsWithNonZeroSize(rootHandle, folders, filename);
          if (onDiskSize !== null && (entry.size == null || onDiskSize === entry.size || onDiskSize > 0)) {
            skippedFiles += 1;
            bytesTransferred += onDiskSize;
            pushLog("skip", `Skipped (unchanged): ${entry.name}`);
            emit();
            continue;
          }
        }

        // Download & stream straight to nested disk folder with dynamic token-bucket throttling.
        let fileStartMs = Date.now();
        let fileBytes = 0;
        try {
          await waitIfPaused();
          worker.status = "downloading";
          emit();

          const url = buildSyncFileDownloadUrl(entry);
          const response = await fetch(url, {
            method: "GET",
            credentials: "same-origin",
            signal: abortController.signal,
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }

          const contentLength = Number(response.headers.get("content-length") ?? 0);
          if (contentLength > 0) worker.bytesTotal = contentLength;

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

          downloadedFiles += 1;
          pushLog("ok", `Synced: ${entry.name}`);
          emit();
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
          pushLog("error", `Failed: ${entry.name} (${msg})`);
          emit(true);
        }
      }

      if (!isCancelled) {
        worker.status = "done";
        worker.fileName = null;
        worker.relativePath = null;
        worker.bytesDone = 0;
        worker.bytesTotal = null;
        worker.speedBps = 0;
      }
    };

    try {
      await Promise.all(workers.map((w) => runWorker(w)));
      await writeCurrentManifest();
      if (isCancelled) {
        runStatus = "cancelled";
      } else {
        runStatus = "completed";
        pushLog(
          "info",
          `Sync finished: ${downloadedFiles} downloaded, ${skippedFiles} skipped, ${failedFiles} failed. Wrote ${SYNC_MANIFEST_FILENAME}.`,
        );
      }
    } catch (err) {
      runStatus = "error";
      runError = err instanceof Error ? err.message : String(err);
      pushLog("error", `Sync stopped: ${runError}`);
    }

    const finalSnap = snapshot(new Date().toISOString());
    onProgress(finalSnap);
    return finalSnap;
  })();

  return { controller, done };
}

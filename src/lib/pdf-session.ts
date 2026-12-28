/**
 * Dual-layer PDF reader session persistence (`localStorage` + IndexedDB mirror)
 * and pure page-stacking / layout preference helpers.
 *
 * Writes are throttled by the reader (every 15s + on hide/unmount when dirty)
 * so drawing or fast scrolling never stalls the main thread. When the browser
 * has granted persistent storage in the Bookmarks menu, IndexedDB holds a
 * durable copy safe from automatic eviction.
 */

import type { InkDocumentMap, InkPoint, InkStroke } from "./pdf-viewer";

export type PdfScrollMode = "vertical" | "horizontal" | "wrapped";
export type PdfSpreadMode = "single" | "odd" | "even";

export interface PdfLayoutPrefs {
  scrollMode: PdfScrollMode;
  spreadMode: PdfSpreadMode;
}

export interface PdfSessionRecord {
  version: 1;
  fileId: string;
  page: number;
  zoom: number;
  ink: InkDocumentMap;
  updatedAt: number;
}

/** Periodic autosave interval (15s — balances safety and low-end device load). */
export const PDF_AUTOSAVE_INTERVAL_MS = 15_000;

export const PDF_SESSION_PREFIX = "lambda-prep:pdf-session:";
export const PDF_LAYOUT_PREFS_KEY = "lambda-prep:pdf-layout-prefs";

const SESSION_IDB_NAME = "lambda-prep-pdf-sessions";
const SESSION_IDB_STORE = "sessions";

export const DEFAULT_PDF_LAYOUT_PREFS: PdfLayoutPrefs = {
  scrollMode: "vertical",
  spreadMode: "single",
};

/**
 * Groups 1-based page numbers into display rows/spreads:
 * - `single`: `[1], [2], [3], ...`
 * - `odd`: `[1], [2, 3], [4, 5], ...` (book cover alone, then facing pairs)
 * - `even`: `[1, 2], [3, 4], [5, 6], ...`
 */
export function groupPagesForSpread(
  totalPages: number,
  spreadMode: PdfSpreadMode,
): number[][] {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return [];
  const count = Math.floor(totalPages);
  const rows: number[][] = [];

  if (spreadMode === "single") {
    for (let p = 1; p <= count; p += 1) rows.push([p]);
    return rows;
  }

  let start = 1;
  if (spreadMode === "odd") {
    rows.push([1]);
    start = 2;
  }

  for (let p = start; p <= count; p += 2) {
    if (p + 1 <= count) rows.push([p, p + 1]);
    else rows.push([p]);
  }
  return rows;
}

export function countInkStrokes(ink: InkDocumentMap): number {
  let total = 0;
  for (const list of Object.values(ink)) {
    total += list.length;
  }
  return total;
}

/** Returns true when a stored session has meaningful progress or ink to restore. */
export function hasRestorableSession(session: PdfSessionRecord | null): boolean {
  if (!session) return false;
  return (
    session.page > 1 ||
    Math.abs(session.zoom - 1) > 0.02 ||
    countInkStrokes(session.ink) > 0
  );
}

/** Builds a concise user-facing summary message for the restore toast. */
export function formatRestoreToastMessage(session: PdfSessionRecord): string {
  const strokes = countInkStrokes(session.ink);
  const hasProgress = session.page > 1 || Math.abs(session.zoom - 1) > 0.02;

  if (hasProgress && strokes > 0) {
    return `Restored page ${session.page} & ${strokes} annotation${strokes === 1 ? "" : "s"}`;
  }
  if (strokes > 0) {
    return `Restored ${strokes} saved annotation${strokes === 1 ? "" : "s"}`;
  }
  return `Restored progress at page ${session.page}`;
}

export function getPdfSessionKey(fileId: string): string {
  return `${PDF_SESSION_PREFIX}${fileId.trim()}`;
}

function sanitizeInkMap(raw: unknown): InkDocumentMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: InkDocumentMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const pageNum = Number(k);
    if (!Number.isInteger(pageNum) || pageNum < 1 || !Array.isArray(v)) continue;
    const strokes: InkStroke[] = [];
    for (const item of v) {
      if (!item || typeof item !== "object") continue;
      const s = item as Record<string, unknown>;
      const tool = s["tool"];
      if (
        typeof s["id"] !== "string" ||
        (tool !== "pen" && tool !== "highlighter" && tool !== "text") ||
        typeof s["color"] !== "string" ||
        typeof s["width"] !== "number" ||
        !Number.isFinite(s["width"]) ||
        !Array.isArray(s["points"])
      ) {
        continue;
      }
      if (tool === "text" && (typeof s["text"] !== "string" || !s["text"].trim())) {
        continue;
      }
      const points: InkPoint[] = [];
      for (const pt of s["points"]) {
        if (
          pt &&
          typeof pt === "object" &&
          typeof (pt as Record<string, unknown>)["x"] === "number" &&
          typeof (pt as Record<string, unknown>)["y"] === "number"
        ) {
          const x = (pt as Record<string, unknown>)["x"] as number;
          const y = (pt as Record<string, unknown>)["y"] as number;
          const rawW = (pt as Record<string, unknown>)["w"];
          if (Number.isFinite(x) && Number.isFinite(y)) {
            points.push(
              typeof rawW === "number" && Number.isFinite(rawW) ? { x, y, w: rawW } : { x, y },
            );
          }
        }
      }
      if (points.length > 0) {
        const stroke: InkStroke = {
          id: s["id"],
          tool,
          color: s["color"],
          width: s["width"],
          points,
        };
        if (s["inkStyle"] === "relative" || s["inkStyle"] === "uniform") {
          stroke.inkStyle = s["inkStyle"];
        }
        if (tool === "text" && typeof s["text"] === "string") {
          stroke.text = s["text"];
          if (typeof s["fontSize"] === "number" && Number.isFinite(s["fontSize"])) {
            stroke.fontSize = s["fontSize"];
          }
        }
        strokes.push(stroke);
      }
    }
    if (strokes.length > 0) {
      result[pageNum] = strokes;
    }
  }
  return result;
}

function parseSession(raw: unknown, fileId: string): PdfSessionRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const page = typeof r["page"] === "number" && Number.isFinite(r["page"]) ? Math.max(1, Math.floor(r["page"])) : 1;
  const zoom = typeof r["zoom"] === "number" && Number.isFinite(r["zoom"]) ? r["zoom"] : 1;
  const updatedAt = typeof r["updatedAt"] === "number" && Number.isFinite(r["updatedAt"]) ? r["updatedAt"] : 0;
  return {
    version: 1,
    fileId: fileId.trim(),
    page,
    zoom,
    ink: sanitizeInkMap(r["ink"]),
    updatedAt,
  };
}

function openSessionDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(SESSION_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SESSION_IDB_STORE)) {
          db.createObjectStore(SESSION_IDB_STORE, { keyPath: "fileId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function isPersistentStorageGranted(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persisted) return false;
  try {
    return await navigator.storage.persisted();
  } catch {
    return false;
  }
}

function readLocalSession(fileId: string): PdfSessionRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(getPdfSessionKey(fileId));
    if (!raw) return null;
    return parseSession(JSON.parse(raw), fileId);
  } catch {
    return null;
  }
}

async function readIdbSession(fileId: string): Promise<PdfSessionRecord | null> {
  const db = await openSessionDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SESSION_IDB_STORE, "readonly");
      const req = tx.objectStore(SESSION_IDB_STORE).get(fileId.trim());
      req.onsuccess = () => resolve(parseSession(req.result, fileId));
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      txSafeClose(db);
    }
  });
}

function txSafeClose(db: IDBDatabase) {
  window.setTimeout(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
  }, 50);
}

/** Loads the freshest session record from IndexedDB (persistent) or localStorage. */
export async function loadPdfSession(fileId: string): Promise<{
  session: PdfSessionRecord | null;
  storageKind: "persistent" | "local";
}> {
  const persisted = await isPersistentStorageGranted();
  const [localRec, idbRec] = await Promise.all([
    Promise.resolve(readLocalSession(fileId)),
    readIdbSession(fileId),
  ]);

  let best: PdfSessionRecord | null = null;
  if (localRec && idbRec) {
    best = idbRec.updatedAt >= localRec.updatedAt ? idbRec : localRec;
  } else {
    best = idbRec ?? localRec;
  }

  return {
    session: best,
    storageKind: persisted ? "persistent" : "local",
  };
}

/**
 * Saves session progress & annotations to `localStorage` and mirrors to
 * IndexedDB when available (honoring persistent storage grants cleanly).
 */
export async function savePdfSession(record: PdfSessionRecord): Promise<boolean> {
  if (typeof window === "undefined") return false;
  let localOk = false;
  const key = getPdfSessionKey(record.fileId);
  try {
    if (!hasRestorableSession(record)) {
      window.localStorage.removeItem(key);
      localOk = true;
    } else {
      window.localStorage.setItem(key, JSON.stringify(record));
      localOk = true;
    }
  } catch {
    localOk = false;
  }

  const db = await openSessionDb();
  if (!db) return localOk;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SESSION_IDB_STORE, "readwrite");
      const store = tx.objectStore(SESSION_IDB_STORE);
      if (!hasRestorableSession(record)) {
        store.delete(record.fileId.trim());
      } else {
        store.put(record);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(localOk);
    } catch {
      resolve(localOk);
    } finally {
      txSafeClose(db);
    }
  });
}

/** Removes saved session progress & annotations from both local and IndexedDB stores. */
export async function clearPdfSession(fileId: string): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(getPdfSessionKey(fileId));
    window.localStorage.removeItem(`lambda-prep:pdf-ink:${fileId.trim()}`);
  } catch {
    // ignore
  }
  const db = await openSessionDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SESSION_IDB_STORE, "readwrite");
      tx.objectStore(SESSION_IDB_STORE).delete(fileId.trim());
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      txSafeClose(db);
    }
  });
}

export function loadPdfLayoutPrefs(): PdfLayoutPrefs {
  if (typeof window === "undefined") return DEFAULT_PDF_LAYOUT_PREFS;
  try {
    const raw = window.localStorage.getItem(PDF_LAYOUT_PREFS_KEY);
    if (!raw) return DEFAULT_PDF_LAYOUT_PREFS;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const scrollMode = parsed["scrollMode"];
    const spreadMode = parsed["spreadMode"];
    return {
      scrollMode:
        scrollMode === "horizontal" || scrollMode === "wrapped" || scrollMode === "vertical"
          ? scrollMode
          : "vertical",
      spreadMode:
        spreadMode === "odd" || spreadMode === "even" || spreadMode === "single"
          ? spreadMode
          : "single",
    };
  } catch {
    return DEFAULT_PDF_LAYOUT_PREFS;
  }
}

export function savePdfLayoutPrefs(prefs: PdfLayoutPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PDF_LAYOUT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

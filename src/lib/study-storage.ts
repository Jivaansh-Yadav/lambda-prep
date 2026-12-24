// Zero-account persistent client storage for student QoL features:
//  - Recently Viewed / Continue Studying (capped at 8 items, tracks last page/note)
//  - Personal Bookmarks & Custom Labels (default "Pre-boards" and "Revision")
//  - Resilient dual-layer persistence: versioned localStorage + IndexedDB mirror
//    plus automatic navigator.storage.persist() so browsers avoid evicting data.
//  - Shareable link export/import using URL-safe base64 hash payloads
//    (`#study-list=...` for one label, `#bookmarks=...` for all labels)
//    and downloadable JSON backup/restore files.

export type RecentStudyItem = {
  fileId: string;
  fileName: string;
  classLabel?: string | undefined;
  href: string;
  lastPage?: number | undefined;
  openedAt: string;
};

export type StudyListItem = {
  fileId: string;
  fileName: string;
  classLabel?: string | undefined;
  href: string;
  addedAt: string;
};

export type StudyList = {
  id: string;
  name: string;
  items: StudyListItem[];
};

export type UniqueBookmarkEntry = {
  fileId: string;
  fileName: string;
  classLabel?: string | undefined;
  href: string;
  addedAt: string;
  labelIds: string[];
};

export type StoragePersistenceState = 'persisted' | 'best-effort' | 'blocked' | 'unsupported';

type PersistedListsEnvelope = {
  v: 2;
  updatedAt: string;
  lists: StudyList[];
};

const RECENT_KEY = 'lp_recently_viewed_v1';
const LISTS_KEY_V1 = 'lp_study_lists_v1';
const LISTS_KEY_V2 = 'lp_study_lists_v2';
const IDB_NAME = 'lambda-prep-study-db';
const IDB_STORE = 'kv';
const IDB_LISTS_KEY = 'study_lists_v2';
const STUDY_EVENT = 'lambda-prep:study-storage';
const MAX_RECENT = 8;
const MAX_LISTS = 50;
const MAX_ITEMS_PER_LIST = 250;

const DEFAULT_LISTS: StudyList[] = [
  { id: 'pre-boards', name: 'Pre-boards', items: [] },
  { id: 'revision', name: 'Revision', items: [] },
];

let hydrateStarted = false;

function cloneDefaultLists(): StudyList[] {
  return DEFAULT_LISTS.map((l) => ({ ...l, items: [] }));
}

function emitChange() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(STUDY_EVENT));
}

export function subscribeStudyStorage(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onEvent = () => cb();
  window.addEventListener(STUDY_EVENT, onEvent);
  window.addEventListener('storage', onEvent);
  return () => {
    window.removeEventListener(STUDY_EVENT, onEvent);
    window.removeEventListener('storage', onEvent);
  };
}

function isSafeHref(href: string): boolean {
  if (!href) return false;
  if (href.startsWith('/')) return true;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeLists(raw: unknown): StudyList[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const seenListIds = new Set<string>();
  const lists: StudyList[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as { id?: unknown; name?: unknown; items?: unknown };
    if (typeof obj.id !== 'string' || typeof obj.name !== 'string' || !Array.isArray(obj.items)) {
      continue;
    }
    const id = obj.id.trim().slice(0, 80);
    const name = obj.name.trim().slice(0, 60);
    if (!id || !name || seenListIds.has(id)) continue;
    seenListIds.add(id);

    const seenFiles = new Set<string>();
    const items: StudyListItem[] = [];
    for (const item of obj.items) {
      if (!item || typeof item !== 'object') continue;
      const it = item as {
        fileId?: unknown;
        fileName?: unknown;
        classLabel?: unknown;
        href?: unknown;
        addedAt?: unknown;
      };
      if (typeof it.fileId !== 'string' || typeof it.fileName !== 'string') continue;
      const href = String(it.href ?? '');
      if (!isSafeHref(href)) continue;
      const fileId = it.fileId.trim().slice(0, 128);
      if (!fileId || seenFiles.has(fileId)) continue;
      seenFiles.add(fileId);
      items.push({
        fileId,
        fileName: it.fileName.trim().slice(0, 180) || 'Untitled resource',
        classLabel:
          typeof it.classLabel === 'string' && it.classLabel.trim()
            ? it.classLabel.trim().slice(0, 80)
            : undefined,
        href,
        addedAt: typeof it.addedAt === 'string' && it.addedAt ? it.addedAt : new Date().toISOString(),
      });
      if (items.length >= MAX_ITEMS_PER_LIST) break;
    }

    lists.push({ id, name, items });
    if (lists.length >= MAX_LISTS) break;
  }
  return lists.length > 0 ? lists : null;
}

function parseEnvelope(raw: string | null): PersistedListsEnvelope | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as { v?: unknown; updatedAt?: unknown; lists?: unknown };
      const lists = sanitizeLists(obj.lists);
      if (!lists) return null;
      return {
        v: 2,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
        lists,
      };
    }
    const legacy = sanitizeLists(parsed);
    if (!legacy) return null;
    return { v: 2, updatedAt: '', lists: legacy };
  } catch {
    return null;
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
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

async function readIdbEnvelope(): Promise<PersistedListsEnvelope | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_LISTS_KEY);
      req.onsuccess = () => {
        const value = req.result;
        if (!value) {
          resolve(null);
          return;
        }
        if (typeof value === 'string') {
          resolve(parseEnvelope(value));
          return;
        }
        if (typeof value === 'object') {
          const obj = value as { updatedAt?: unknown; lists?: unknown };
          const lists = sanitizeLists(obj.lists);
          if (!lists) {
            resolve(null);
            return;
          }
          resolve({
            v: 2,
            updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
            lists,
          });
          return;
        }
        resolve(null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeIdbEnvelope(envelope: PersistedListsEnvelope): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(envelope, IDB_LISTS_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function readLocalEnvelope(): PersistedListsEnvelope | null {
  if (typeof window === 'undefined') return null;
  try {
    const v2 = parseEnvelope(window.localStorage.getItem(LISTS_KEY_V2));
    if (v2) return v2;
    const v1 = parseEnvelope(window.localStorage.getItem(LISTS_KEY_V1));
    if (v1) return v1;
    return null;
  } catch {
    return null;
  }
}

function writeLocalEnvelope(envelope: PersistedListsEnvelope): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LISTS_KEY_V2, JSON.stringify(envelope));
    // Mirror into v1 key for backwards compatibility with older tabs/builds.
    window.localStorage.setItem(LISTS_KEY_V1, JSON.stringify(envelope.lists));
  } catch {
    // Ignore storage quota or private-mode errors — IndexedDB mirror still runs.
  }
}

/** Asks the browser to keep this origin's localStorage/IndexedDB protected from eviction. */
export async function requestPersistentStorage(): Promise<StoragePersistenceState> {
  if (typeof window === 'undefined') return 'unsupported';
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return getStoragePersistenceState();
  }
  try {
    await navigator.storage.persist();
  } catch {
    // Ignore errors and report the real state below.
  }
  return getStoragePersistenceState();
}

export type StorageHealth = {
  persistence: StoragePersistenceState;
  localWritable: boolean;
  idbAvailable: boolean;
  permissionState: 'granted' | 'prompt' | 'denied' | 'unsupported';
};

/** Probes live localStorage writability, IndexedDB access, persisted(), and permission state. */
export async function checkStorageHealth(): Promise<StorageHealth> {
  if (typeof window === 'undefined') {
    return {
      persistence: 'unsupported',
      localWritable: false,
      idbAvailable: false,
      permissionState: 'unsupported',
    };
  }

  let localWritable = false;
  try {
    const probeKey = '__lp_storage_probe__';
    window.localStorage.setItem(probeKey, '1');
    localWritable = window.localStorage.getItem(probeKey) === '1';
    window.localStorage.removeItem(probeKey);
  } catch {
    localWritable = false;
  }

  const idb = await openIdb();
  const idbAvailable = Boolean(idb);
  if (idb) idb.close();

  let permissionState: StorageHealth['permissionState'] = 'unsupported';
  if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({
        name: 'persistent-storage' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
        permissionState = status.state;
      }
    } catch {
      permissionState = 'unsupported';
    }
  }

  if (!localWritable && !idbAvailable) {
    return {
      persistence: 'blocked',
      localWritable,
      idbAvailable,
      permissionState,
    };
  }

  if (typeof navigator === 'undefined' || !navigator.storage?.persisted) {
    return {
      persistence: 'unsupported',
      localWritable,
      idbAvailable,
      permissionState,
    };
  }

  try {
    const persisted = await navigator.storage.persisted();
    if (permissionState === 'denied' || !persisted) {
      return {
        persistence: 'best-effort',
        localWritable,
        idbAvailable,
        permissionState,
      };
    }
    return {
      persistence: 'persisted',
      localWritable,
      idbAvailable,
      permissionState,
    };
  } catch {
    return {
      persistence: 'unsupported',
      localWritable,
      idbAvailable,
      permissionState,
    };
  }
}

export async function getStoragePersistenceState(): Promise<StoragePersistenceState> {
  const health = await checkStorageHealth();
  return health.persistence;
}

function countAllItems(lists: StudyList[]): number {
  return new Set(lists.flatMap((l) => l.items.map((i) => i.fileId))).size;
}

/**
 * Restores bookmarks from IndexedDB if localStorage was wiped or is older,
 * and ensures both layers stay mirrored. Safe to call multiple times.
 */
export async function hydrateStudyStorage(force = false): Promise<StudyList[]> {
  if (typeof window === 'undefined') return cloneDefaultLists();
  if (hydrateStarted && !force) return loadStudyLists();
  hydrateStarted = true;

  const localEnv = readLocalEnvelope();
  const idbEnv = await readIdbEnvelope();

  if (idbEnv && (!localEnv || (idbEnv.updatedAt && (!localEnv.updatedAt || idbEnv.updatedAt > localEnv.updatedAt)))) {
    const localCount = localEnv ? countAllItems(localEnv.lists) : 0;
    const idbCount = countAllItems(idbEnv.lists);
    if (!localEnv || idbCount > 0 || localCount === 0) {
      writeLocalEnvelope(idbEnv);
      emitChange();
      return idbEnv.lists;
    }
  }

  if (localEnv) {
    const normalized: PersistedListsEnvelope = {
      v: 2,
      updatedAt: localEnv.updatedAt || new Date().toISOString(),
      lists: localEnv.lists,
    };
    writeLocalEnvelope(normalized);
    if (!idbEnv || normalized.updatedAt > (idbEnv.updatedAt || '')) {
      await writeIdbEnvelope(normalized);
    }
    return normalized.lists;
  }

  return cloneDefaultLists();
}

export function loadRecentlyViewed(): RecentStudyItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentStudyItem =>
          Boolean(x && typeof x.fileId === 'string' && typeof x.fileName === 'string' && isSafeHref(String(x.href ?? ''))),
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function recordRecentlyViewed(item: Omit<RecentStudyItem, 'openedAt'>) {
  if (typeof window === 'undefined' || !item.fileId || !item.fileName || !isSafeHref(item.href)) return;
  try {
    const existing = loadRecentlyViewed();
    const prev = existing.find((x) => x.fileId === item.fileId);
    const next: RecentStudyItem[] = [
      {
        fileId: item.fileId,
        fileName: item.fileName.slice(0, 180),
        classLabel: item.classLabel?.slice(0, 80),
        href: item.href,
        lastPage: item.lastPage ?? prev?.lastPage,
        openedAt: new Date().toISOString(),
      },
      ...existing.filter((x) => x.fileId !== item.fileId),
    ].slice(0, MAX_RECENT);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function updateRecentLastPage(fileId: string, page: number) {
  if (typeof window === 'undefined' || !Number.isFinite(page) || page < 1) return;
  try {
    const existing = loadRecentlyViewed();
    const next = existing.map((x) =>
      x.fileId === fileId ? { ...x, lastPage: Math.floor(page) } : x,
    );
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    // Ignore storage errors.
  }
}

export function removeRecentlyViewed(fileId: string) {
  if (typeof window === 'undefined') return;
  try {
    const next = loadRecentlyViewed().filter((x) => x.fileId !== fileId);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    // Ignore storage errors.
  }
}

export function clearRecentlyViewed() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(RECENT_KEY);
    emitChange();
  } catch {
    // Ignore storage errors.
  }
}

export function loadStudyLists(): StudyList[] {
  if (typeof window === 'undefined') return cloneDefaultLists();
  const env = readLocalEnvelope();
  return env?.lists ?? cloneDefaultLists();
}

function saveStudyLists(lists: StudyList[]) {
  if (typeof window === 'undefined') return;
  const safeLists = lists.length > 0 ? lists.slice(0, MAX_LISTS) : cloneDefaultLists();
  const envelope: PersistedListsEnvelope = {
    v: 2,
    updatedAt: new Date().toISOString(),
    lists: safeLists,
  };
  writeLocalEnvelope(envelope);
  void writeIdbEnvelope(envelope);
  emitChange();
}

export function isBookmarkedAnywhere(fileId: string, lists = loadStudyLists()): boolean {
  return lists.some((l) => l.items.some((i) => i.fileId === fileId));
}

export function getUniqueBookmarkCount(lists = loadStudyLists()): number {
  return countAllItems(lists);
}

/** Returns every uniquely bookmarked file across all labels, newest first. */
export function getUniqueBookmarkedItems(lists = loadStudyLists()): UniqueBookmarkEntry[] {
  const byFile = new Map<string, UniqueBookmarkEntry>();
  for (const list of lists) {
    for (const item of list.items) {
      const existing = byFile.get(item.fileId);
      if (existing) {
        if (!existing.labelIds.includes(list.id)) existing.labelIds.push(list.id);
        if (item.addedAt > existing.addedAt) existing.addedAt = item.addedAt;
      } else {
        byFile.set(item.fileId, {
          fileId: item.fileId,
          fileName: item.fileName,
          classLabel: item.classLabel,
          href: item.href,
          addedAt: item.addedAt,
          labelIds: [list.id],
        });
      }
    }
  }
  return Array.from(byFile.values()).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

export function createStudyList(name: string): StudyList | null {
  const trimmed = name.trim().slice(0, 60);
  if (!trimmed) return null;
  const lists = loadStudyLists();
  const existing = lists.find((l) => l.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;
  const id = `${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24) || 'label'}-${Date.now().toString(36)}`;
  const created: StudyList = { id, name: trimmed, items: [] };
  saveStudyLists([...lists, created]);
  return created;
}

export function renameStudyList(listId: string, nextName: string) {
  const trimmed = nextName.trim().slice(0, 60);
  if (!trimmed) return;
  const lists = loadStudyLists().map((l) => (l.id === listId ? { ...l, name: trimmed } : l));
  saveStudyLists(lists);
}

export function deleteStudyList(listId: string) {
  const lists = loadStudyLists().filter((l) => l.id !== listId);
  saveStudyLists(lists.length > 0 ? lists : cloneDefaultLists());
}

export function toggleItemInList(listId: string, item: Omit<StudyListItem, 'addedAt'>): boolean {
  const lists = loadStudyLists();
  let added = false;
  const next = lists.map((l) => {
    if (l.id !== listId) return l;
    const exists = l.items.some((i) => i.fileId === item.fileId);
    if (exists) {
      return { ...l, items: l.items.filter((i) => i.fileId !== item.fileId) };
    }
    added = true;
    return {
      ...l,
      items: [
        {
          fileId: item.fileId,
          fileName: item.fileName.slice(0, 180),
          classLabel: item.classLabel?.slice(0, 80),
          href: item.href,
          addedAt: new Date().toISOString(),
        },
        ...l.items,
      ].slice(0, MAX_ITEMS_PER_LIST),
    };
  });
  saveStudyLists(next);
  return added;
}

export function removeBookmarkCompletely(fileId: string) {
  const lists = loadStudyLists().map((l) => ({
    ...l,
    items: l.items.filter((i) => i.fileId !== fileId),
  }));
  saveStudyLists(lists);
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string | null {
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export const SHARE_LIST_HASH = '#study-list=';
export const SHARE_ALL_HASH = '#bookmarks=';

export function hasBookmarkShareHash(hash: string): boolean {
  return hash.includes(SHARE_LIST_HASH) || hash.includes(SHARE_ALL_HASH);
}

export function exportStudyListShareUrl(list: StudyList): string {
  const payload = {
    v: 1,
    name: list.name,
    items: list.items.map((i) => ({
      f: i.fileId,
      n: i.fileName,
      c: i.classLabel ?? '',
      h: i.href,
    })),
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/bookmarks${SHARE_LIST_HASH}${encoded}`;
}

export function exportAllBookmarksShareUrl(lists: StudyList[]): string {
  const nonEmpty = lists.filter((l) => l.items.length > 0);
  const payload = {
    v: 2,
    lists: nonEmpty.map((l) => ({
      name: l.name,
      items: l.items.map((i) => ({
        f: i.fileId,
        n: i.fileName,
        c: i.classLabel ?? '',
        h: i.href,
      })),
    })),
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/bookmarks${SHARE_ALL_HASH}${encoded}`;
}

function parsePackedItems(rawItems: unknown): StudyListItem[] {
  if (!Array.isArray(rawItems)) return [];
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const out: StudyListItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const i = raw as { f?: unknown; n?: unknown; c?: unknown; h?: unknown };
    if (typeof i.f !== 'string' || typeof i.n !== 'string' || typeof i.h !== 'string' || !isSafeHref(i.h)) {
      continue;
    }
    const fileId = i.f.trim().slice(0, 128);
    if (!fileId || seen.has(fileId)) continue;
    seen.add(fileId);
    out.push({
      fileId,
      fileName: i.n.trim().slice(0, 180) || 'Untitled resource',
      classLabel: typeof i.c === 'string' && i.c.trim() ? i.c.trim().slice(0, 80) : undefined,
      href: i.h,
      addedAt: now,
    });
    if (out.length >= MAX_ITEMS_PER_LIST) break;
  }
  return out;
}

export function parseStudyListShareInput(
  raw: string,
): Array<{ name: string; items: StudyListItem[] }> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let encoded = trimmed;
  const allIdx = trimmed.indexOf(SHARE_ALL_HASH);
  const singleIdx = trimmed.indexOf(SHARE_LIST_HASH);
  if (allIdx >= 0) {
    encoded = trimmed.slice(allIdx + SHARE_ALL_HASH.length).split('&')[0]!;
  } else if (singleIdx >= 0) {
    encoded = trimmed.slice(singleIdx + SHARE_LIST_HASH.length).split('&')[0]!;
  }

  const decoded = fromBase64Url(encoded);
  if (!decoded) return null;

  try {
    const parsed = JSON.parse(decoded) as {
      v?: unknown;
      name?: unknown;
      items?: unknown;
      lists?: Array<{ name?: unknown; items?: unknown }>;
    };
    if (!parsed || typeof parsed !== 'object') return null;

    if (Array.isArray(parsed.lists)) {
      const result: Array<{ name: string; items: StudyListItem[] }> = [];
      for (const l of parsed.lists.slice(0, MAX_LISTS)) {
        if (!l || typeof l.name !== 'string') continue;
        result.push({
          name: l.name.trim().slice(0, 60) || 'Shared label',
          items: parsePackedItems(l.items),
        });
      }
      return result.length > 0 ? result : null;
    }

    if (typeof parsed.name === 'string' && Array.isArray(parsed.items)) {
      return [
        {
          name: parsed.name.trim().slice(0, 60) || 'Shared label',
          items: parsePackedItems(parsed.items),
        },
      ];
    }

    return null;
  } catch {
    return null;
  }
}

function mergeParsedLists(
  existingLists: StudyList[],
  incoming: Array<{ name: string; items: StudyListItem[] }>,
): { next: StudyList[]; importedLabels: number; importedItems: number; lastId: string | null } {
  const next = existingLists.map((l) => ({ ...l, items: [...l.items] }));
  let importedLabels = 0;
  let importedItems = 0;
  let lastId: string | null = null;

  for (const group of incoming) {
    const existing = next.find((l) => l.name.toLowerCase() === group.name.toLowerCase());
    if (existing) {
      lastId = existing.id;
      const seen = new Set(existing.items.map((i) => i.fileId));
      for (const item of group.items) {
        if (seen.has(item.fileId)) continue;
        seen.add(item.fileId);
        existing.items.push(item);
        importedItems += 1;
      }
      if (existing.items.length > MAX_ITEMS_PER_LIST) {
        existing.items = existing.items.slice(0, MAX_ITEMS_PER_LIST);
      }
    } else if (next.length < MAX_LISTS) {
      const id = `shared-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      next.push({ id, name: group.name, items: group.items });
      importedLabels += 1;
      importedItems += group.items.length;
      lastId = id;
    }
  }

  return { next, importedLabels, importedItems, lastId };
}

export type ImportBookmarksSummary = {
  importedLabels: number;
  importedItems: number;
  targetListId: string | null;
  primaryName: string;
};

/**
 * Imports a `#study-list=...` or `#bookmarks=...` share link into local storage,
 * merging items into matching label names without duplicating files.
 */
export function importSharedStudyList(raw: string): ImportBookmarksSummary | null {
  const parsed = parseStudyListShareInput(raw);
  if (!parsed || parsed.length === 0) return null;
  const { next, importedLabels, importedItems, lastId } = mergeParsedLists(loadStudyLists(), parsed);
  saveStudyLists(next);
  return {
    importedLabels,
    importedItems,
    targetListId: lastId,
    primaryName: parsed[0]!.name,
  };
}

/** Exports all labels and bookmarks as a downloadable JSON backup string. */
export function exportBookmarksJson(lists = loadStudyLists()): string {
  return JSON.stringify(
    {
      app: 'lambda-prep',
      type: 'bookmarks-backup',
      v: 2,
      exportedAt: new Date().toISOString(),
      lists,
    },
    null,
    2,
  );
}

/** Restores/merges bookmarks from a previously exported JSON backup file. */
export function importBookmarksJson(raw: string): ImportBookmarksSummary | null {
  try {
    const parsed = JSON.parse(raw) as { lists?: unknown };
    const candidate = Array.isArray(parsed) ? parsed : parsed?.lists;
    const sanitized = sanitizeLists(candidate);
    if (!sanitized) return null;
    const incoming = sanitized.map((l) => ({ name: l.name, items: l.items }));
    const { next, importedLabels, importedItems, lastId } = mergeParsedLists(loadStudyLists(), incoming);
    saveStudyLists(next);
    return {
      importedLabels,
      importedItems,
      targetListId: lastId,
      primaryName: incoming[0]?.name ?? 'Backup',
    };
  } catch {
    return null;
  }
}

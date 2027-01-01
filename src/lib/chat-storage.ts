// Dual-layer persistent client storage for Flicky-Talkie & Admin AI chats:
//  - Mirrors the resilient localStorage + IndexedDB architecture from study-storage.ts
//  - Supports navigator.storage.persist() opt-in ("Persistent storage")
//  - Keeps separate isolated stores for 'flicky' and 'admin'
//  - Strips raw high-res base64 image payloads when writing to disk so quotas stay healthy,
//    while preserving filenames, attachment kinds, metadata, and extracted text summaries.

import type {
  AiAttachment,
  AiChatScope,
  AiConversation,
  AiMessage,
  AiResponseMeta,
  AiSourceItem,
  AiStatusEventPayload,
} from './ai-types';
import { logSilentError } from './dev-console';

export type ChatStoragePersistenceState = 'persisted' | 'best-effort' | 'blocked' | 'unsupported';

export interface ChatStorageHealth {
  localWritable: boolean;
  idbAvailable: boolean;
  idbSynced: boolean;
  persistence: ChatStoragePersistenceState;
  conversationCount: number;
}

type PersistedEnvelope = {
  v: 1;
  updatedAt: string;
  conversations: AiConversation[];
};

const IDB_NAME = 'lambda-prep-chat-db';
const IDB_STORE = 'kv';
const MAX_CONVERSATIONS = 80;
const MAX_MESSAGES_PER_CONV = 120;
const ADMIN_SUMMARY_KEY_PREFIX = 'lp_admin_ai_summary_v1:';

const SCOPE_CONFIG: Record<
  AiChatScope,
  { localKey: string; idbKey: string; eventName: string }
> = {
  flicky: {
    localKey: 'lp_flicky_chats_v1',
    idbKey: 'flicky_chats_v1',
    eventName: 'lambda-prep:chat-storage-flicky',
  },
  admin: {
    localKey: 'lp_admin_ai_chats_v1',
    idbKey: 'admin_ai_chats_v1',
    eventName: 'lambda-prep:chat-storage-admin',
  },
};

const hydratedScopes = new Set<AiChatScope>();

function emitChange(scope: AiChatScope) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(SCOPE_CONFIG[scope].eventName));
}

export function subscribeChatStorage(scope: AiChatScope, cb: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const ev = SCOPE_CONFIG[scope].eventName;
  const onEvent = () => cb();
  window.addEventListener(ev, onEvent);
  window.addEventListener('storage', onEvent);
  return () => {
    window.removeEventListener(ev, onEvent);
    window.removeEventListener('storage', onEvent);
  };
}

function stripHeavyAttachmentData(attachments?: AiAttachment[]): AiAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((att) => ({
    id: att.id,
    name: att.name,
    mimeType: att.mimeType,
    size: att.size,
    kind: att.kind,
    metaLabel: att.metaLabel,
    extractedText: att.extractedText ? att.extractedText.slice(0, 6_000) : undefined,
    // Omit full base64 image data URLs from persisted disk records to avoid exhausting storage quota.
    imageDataUrls: undefined,
  }));
}

function sanitizeSources(raw: unknown): AiSourceItem[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AiSourceItem[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Partial<AiSourceItem>;
    if (typeof s.title !== 'string' || typeof s.url !== 'string') continue;
    const kind =
      s.kind === 'web' || s.kind === 'library' || s.kind === 'repo' || s.kind === 'wiki'
        ? s.kind
        : undefined;
    out.push({
      title: s.title.slice(0, 180),
      url: s.url.slice(0, 500),
      domain: typeof s.domain === 'string' ? s.domain.slice(0, 120) : '',
      kind,
    });
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeStatusLog(raw: unknown): AiStatusEventPayload[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AiStatusEventPayload[] = [];
  for (const item of raw.slice(-12)) {
    if (!item || typeof item !== 'object') continue;
    const st = item as Partial<AiStatusEventPayload>;
    if (typeof st.message !== 'string' || !st.message.trim()) continue;
    out.push({
      step: typeof st.step === 'string' && st.step.trim() ? st.step.trim().slice(0, 40) : 'working',
      message: st.message.trim().slice(0, 180),
    });
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeResponseMeta(raw: unknown): AiResponseMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const m = raw as Partial<AiResponseMeta>;
  const meta: AiResponseMeta = {};
  if (typeof m.httpStatus === 'number' && Number.isFinite(m.httpStatus)) {
    meta.httpStatus = Math.trunc(m.httpStatus);
  }
  if (typeof m.cached === 'boolean') meta.cached = m.cached;
  if (typeof m.partial === 'boolean') meta.partial = m.partial;
  if (typeof m.elapsedMs === 'number' && Number.isFinite(m.elapsedMs) && m.elapsedMs >= 0) {
    meta.elapsedMs = Math.round(m.elapsedMs);
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function sanitizeConversations(raw: unknown): AiConversation[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: AiConversation[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<AiConversation>;
    if (typeof obj.id !== 'string' || !obj.id.trim() || seenIds.has(obj.id)) continue;
    seenIds.add(obj.id);
    const messages: AiMessage[] = [];
    if (Array.isArray(obj.messages)) {
      for (const m of obj.messages.slice(-MAX_MESSAGES_PER_CONV)) {
        if (!m || typeof m !== 'object') continue;
        const msg = m as Partial<AiMessage>;
        if (msg.role !== 'user' && msg.role !== 'assistant') continue;
        if (typeof msg.content !== 'string') continue;
        const sources = sanitizeSources(msg.sources);
        const statusLog = sanitizeStatusLog(msg.statusLog);
        const responseMeta = sanitizeResponseMeta(msg.responseMeta);
        messages.push({
          id: typeof msg.id === 'string' && msg.id ? msg.id : `m-${messages.length}`,
          role: msg.role,
          content: msg.content,
          createdAt: typeof msg.createdAt === 'string' ? msg.createdAt : new Date().toISOString(),
          attachments: stripHeavyAttachmentData(Array.isArray(msg.attachments) ? msg.attachments : undefined),
          sources,
          statusLog,
          responseMeta,
          isError: Boolean(msg.isError),
        });
      }
    }
    const createdAt = typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString();
    out.push({
      id: obj.id.trim().slice(0, 80),
      title: (typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'New chat').slice(0, 80),
      createdAt,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : createdAt,
      messages,
    });
    if (out.length >= MAX_CONVERSATIONS) break;
  }
  out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return out;
}

function parseEnvelope(raw: string | null): PersistedEnvelope | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as { v?: unknown; updatedAt?: unknown; conversations?: unknown };
      return {
        v: 1,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
        conversations: sanitizeConversations(obj.conversations),
      };
    }
    return { v: 1, updatedAt: '', conversations: sanitizeConversations(parsed) };
  } catch (err) {
    logSilentError('storage', 'Failed parsing persisted chat envelope', err);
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
      req.onerror = () => {
        logSilentError('storage', 'IndexedDB open failed for chat storage', req.error);
        resolve(null);
      };
    } catch (err) {
      logSilentError('storage', 'IndexedDB open threw for chat storage', err);
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<PersistedEnvelope | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const val = req.result as PersistedEnvelope | string | undefined;
        if (!val) {
          resolve(null);
          return;
        }
        if (typeof val === 'string') resolve(parseEnvelope(val));
        else resolve(parseEnvelope(JSON.stringify(val)));
      };
      req.onerror = () => {
        logSilentError('storage', `IndexedDB read failed (${key})`, req.error);
        resolve(null);
      };
    } catch (err) {
      logSilentError('storage', `IndexedDB read threw (${key})`, err);
      resolve(null);
    }
  });
}

async function idbSet(key: string, envelope: PersistedEnvelope): Promise<boolean> {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(envelope, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => {
        logSilentError('storage', `IndexedDB write failed (${key})`, tx.error);
        resolve(false);
      };
    } catch (err) {
      logSilentError('storage', `IndexedDB write threw (${key})`, err);
      resolve(false);
    }
  });
}

function isLocalStorageWritable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const probe = '__lp_chat_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function loadConversations(scope: AiChatScope): AiConversation[] {
  if (typeof window === 'undefined') return [];
  try {
    const env = parseEnvelope(window.localStorage.getItem(SCOPE_CONFIG[scope].localKey));
    return env?.conversations ?? [];
  } catch {
    return [];
  }
}

function persistEnvelope(scope: AiChatScope, conversations: AiConversation[]): void {
  if (typeof window === 'undefined') return;
  const sanitized = sanitizeConversations(conversations);
  const envelope: PersistedEnvelope = {
    v: 1,
    updatedAt: new Date().toISOString(),
    conversations: sanitized,
  };
  try {
    window.localStorage.setItem(SCOPE_CONFIG[scope].localKey, JSON.stringify(envelope));
  } catch (err) {
    // Fallback to IndexedDB mirror even if localStorage quota is full.
    logSilentError('storage', `localStorage write failed for ${scope} chats (using IndexedDB mirror)`, err);
  }
  void idbSet(SCOPE_CONFIG[scope].idbKey, envelope);
  emitChange(scope);
}

/** Hydrates localStorage from IndexedDB mirror if IndexedDB holds a newer copy. */
export async function hydrateChatStorage(scope: AiChatScope): Promise<AiConversation[]> {
  if (typeof window === 'undefined') return [];
  if (hydratedScopes.has(scope)) return loadConversations(scope);
  hydratedScopes.add(scope);

  const localEnv = (() => {
    try {
      return parseEnvelope(window.localStorage.getItem(SCOPE_CONFIG[scope].localKey));
    } catch {
      return null;
    }
  })();
  const idbEnv = await idbGet(SCOPE_CONFIG[scope].idbKey);

  const localTime = localEnv?.updatedAt ? Date.parse(localEnv.updatedAt) : 0;
  const idbTime = idbEnv?.updatedAt ? Date.parse(idbEnv.updatedAt) : 0;

  if (idbEnv && (!localEnv || idbTime > localTime)) {
    try {
      window.localStorage.setItem(SCOPE_CONFIG[scope].localKey, JSON.stringify(idbEnv));
    } catch {
      // ignore quota errors
    }
    emitChange(scope);
    return idbEnv.conversations;
  }

  if (localEnv && localEnv.conversations.length > 0 && (!idbEnv || localTime > idbTime)) {
    await idbSet(SCOPE_CONFIG[scope].idbKey, localEnv);
  }

  return localEnv?.conversations ?? [];
}

export function createConversationRecord(title = 'New chat'): AiConversation {
  const now = new Date().toISOString();
  return {
    id: `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function upsertConversation(scope: AiChatScope, conv: AiConversation): AiConversation[] {
  const existing = loadConversations(scope).filter((c) => c.id !== conv.id);
  const next = [{ ...conv, updatedAt: new Date().toISOString() }, ...existing].slice(
    0,
    MAX_CONVERSATIONS,
  );
  persistEnvelope(scope, next);
  return next;
}

export function renameConversation(
  scope: AiChatScope,
  id: string,
  title: string,
): AiConversation[] {
  const trimmed = title.trim().slice(0, 80);
  if (!trimmed) return loadConversations(scope);
  const next = loadConversations(scope).map((c) =>
    c.id === id ? { ...c, title: trimmed, updatedAt: new Date().toISOString() } : c,
  );
  persistEnvelope(scope, next);
  return next;
}

export function deleteConversation(scope: AiChatScope, id: string): AiConversation[] {
  const next = loadConversations(scope).filter((c) => c.id !== id);
  persistEnvelope(scope, next);
  return next;
}

export function clearAllConversations(scope: AiChatScope): void {
  persistEnvelope(scope, []);
}

export function exportConversationsJson(scope: AiChatScope): string {
  return JSON.stringify(
    {
      app: 'lambda-prep',
      type: `${scope}-chats-backup`,
      v: 1,
      exportedAt: new Date().toISOString(),
      conversations: loadConversations(scope),
    },
    null,
    2,
  );
}

export function importConversationsJson(
  scope: AiChatScope,
  raw: string,
): { imported: number; total: number } | null {
  try {
    const parsed = JSON.parse(raw) as { conversations?: unknown } | unknown[];
    const candidate = Array.isArray(parsed) ? parsed : parsed?.conversations;
    const incoming = sanitizeConversations(candidate);
    if (incoming.length === 0) return null;
    const existing = loadConversations(scope);
    const byId = new Map<string, AiConversation>();
    for (const c of existing) byId.set(c.id, c);
    let imported = 0;
    for (const c of incoming) {
      if (!byId.has(c.id)) imported += 1;
      byId.set(c.id, c);
    }
    const merged = Array.from(byId.values())
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, MAX_CONVERSATIONS);
    persistEnvelope(scope, merged);
    return { imported, total: merged.length };
  } catch (err) {
    logSilentError('storage', `Failed importing ${scope} chat backup JSON`, err);
    return null;
  }
}

export async function checkChatStorageHealth(scope: AiChatScope): Promise<ChatStorageHealth> {
  const localWritable = isLocalStorageWritable();
  const idbAvailable = typeof window !== 'undefined' && 'indexedDB' in window;
  let idbSynced = false;
  if (idbAvailable) {
    const env: PersistedEnvelope = {
      v: 1,
      updatedAt: new Date().toISOString(),
      conversations: loadConversations(scope),
    };
    idbSynced = await idbSet(SCOPE_CONFIG[scope].idbKey, env);
  }

  let persistence: ChatStoragePersistenceState = 'unsupported';
  if (!localWritable && !idbAvailable) {
    persistence = 'blocked';
  } else if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
    try {
      const persisted = await navigator.storage.persisted();
      persistence = persisted ? 'persisted' : 'best-effort';
    } catch {
      persistence = 'best-effort';
    }
  }

  return {
    localWritable,
    idbAvailable,
    idbSynced,
    persistence,
    conversationCount: loadConversations(scope).length,
  };
}

export async function requestChatPersistentStorage(
  scope: AiChatScope,
): Promise<ChatStorageHealth> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      await navigator.storage.persist();
    } catch {
      // Browser declined or unavailable.
    }
  }
  return checkChatStorageHealth(scope);
}

/** Disk cache for Admin Overview AI Summary keyed by timeframe label. */
export function loadCachedAdminSummary(rangeKey: string): { text: string; createdAt: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${ADMIN_SUMMARY_KEY_PREFIX}${rangeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { text?: unknown; createdAt?: unknown };
    if (typeof parsed.text === 'string' && parsed.text.trim()) {
      return {
        text: parsed.text,
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedAdminSummary(rangeKey: string, text: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${ADMIN_SUMMARY_KEY_PREFIX}${rangeKey}`,
      JSON.stringify({ text, createdAt: new Date().toISOString() }),
    );
  } catch (err) {
    logSilentError('storage', `Failed saving cached admin summary (${rangeKey})`, err);
  }
}

import { Link } from '@tanstack/react-router';
import {
  Check,
  CloudOff,
  Copy,
  Download,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  Maximize2,
  MessageSquarePlus,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiGhostLoader, AiMarkdown } from '@/components/lambda-prep/ai-markdown';
import { LambdaMascot } from '@/components/lambda-prep/lambda-mascot';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  deriveConversationTitle,
} from '@/lib/ai-markdown';
import type {
  AiAttachment,
  AiChatResponse,
  AiChatScope,
  AiConversation,
  AiMessage,
} from '@/lib/ai-types';
import { formatClientAiError, formatExactAdminAiError } from '@/lib/ai-error-format';
import { getOrCreateFlickyUserId } from '@/lib/flicky-prompt-log';
import { CHAT_FILE_ACCEPT, extractChatAttachment } from '@/lib/chat-attachments';
import {
  checkChatStorageHealth,
  clearAllConversations,
  createConversationRecord,
  deleteConversation,
  exportConversationsJson,
  hydrateChatStorage,
  importConversationsJson,
  loadConversations,
  renameConversation,
  requestChatPersistentStorage,
  subscribeChatStorage,
  upsertConversation,
  type ChatStorageHealth,
} from '@/lib/chat-storage';

export interface AiChatStarter {
  label: string;
  prompt: string;
}

export interface AiChatPanelProps {
  scope: AiChatScope;
  variant: 'compact' | 'full';
  title: string;
  subtitle?: string | undefined;
  placeholder?: string | undefined;
  starters?: readonly AiChatStarter[] | undefined;
  configured?: boolean | null | undefined;
  unconfiguredHint?: string | undefined;
  expandTo?: string | undefined;
  onExpandNavigate?: (() => void) | undefined;
  sendMessage: (messages: AiMessage[], meta?: { userId: string }) => Promise<AiChatResponse>;
}

function makeMessageId(): string {
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function AttachmentIcon({ kind }: { kind: AiAttachment['kind'] }) {
  if (kind === 'image') return <ImageIcon size={12} />;
  if (kind === 'video') return <Film size={12} />;
  return <FileText size={12} />;
}

export function AiChatPanel({
  scope,
  variant,
  title,
  subtitle,
  placeholder = 'Ask anything, drop a screenshot, PDF, or video…',
  starters = [],
  configured = null,
  unconfiguredHint,
  expandTo,
  onExpandNavigate,
  sendMessage,
}: AiChatPanelProps) {
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<AiAttachment[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [sending, setSending] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<ChatStorageHealth | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [sidebarOpenDesktop, setSidebarOpenDesktop] = useState(true);
  const [historyOpenMobile, setHistoryOpenMobile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importJsonRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const attachmentsRef = useRef<AiAttachment[]>([]);
  const dragDepthRef = useRef(0);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const cancelledRenameRef = useRef(false);
  attachmentsRef.current = attachments;

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Hydrate dual-layer disk storage (localStorage + IndexedDB) on mount.
  useEffect(() => {
    let cancelled = false;
    const initial = loadConversations(scope);
    setConversations(initial);
    setActiveId((prev) => prev ?? initial[0]?.id ?? null);

    void hydrateChatStorage(scope).then((hydrated) => {
      if (cancelled) return;
      setConversations(hydrated);
      setActiveId((prev) => prev ?? hydrated[0]?.id ?? null);
    });

    void checkChatStorageHealth(scope).then((health) => {
      if (!cancelled) setStorageHealth(health);
    });

    const unsub = subscribeChatStorage(scope, () => {
      setConversations(loadConversations(scope));
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [scope]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [conversations, searchQuery]);

  // Keep latest reply visible smoothly.
  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConversation?.messages.length, sending]);

  // Auto-size textarea gently.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = variant === 'compact' ? 68 : 168;
    el.style.height = `${Math.min(maxH, el.scrollHeight)}px`;
  }, [draft, variant]);

  // Dismiss mobile sidebar drawer when pressing Escape or tapping anywhere outside the sidebar.
  useEffect(() => {
    if (!historyOpenMobile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHistoryOpenMobile(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target) return;
      if (sidebarRef.current?.contains(target)) return;
      if (target.closest('.lp-ai-sidebar-toggle-btn')) return;
      setHistoryOpenMobile(false);
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [historyOpenMobile]);

  const flashNotice = (msg: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setStorageNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setStorageNotice((cur) => (cur === msg ? null : cur));
      noticeTimerRef.current = null;
    }, 3200);
  };

  const handleFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setAttachError(null);
    setExtracting(true);
    try {
      const existingCount = attachmentsRef.current.length;
      const room = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - existingCount);
      if (room === 0) {
        setAttachError(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
        return;
      }
      if (files.length > room) {
        setAttachError(`Only the first ${room} file${room === 1 ? '' : 's'} were added (limit ${MAX_ATTACHMENTS_PER_MESSAGE} per message).`);
      }
      const next: AiAttachment[] = [];
      for (const file of files.slice(0, room)) {
        const extracted = await extractChatAttachment(file);
        next.push(extracted);
      }
      if (next.length > 0) {
        setAttachments((prev) => [...prev, ...next].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
      }
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : 'Could not read that file.');
    } finally {
      setExtracting(false);
    }
  }, []);

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (e.dataTransfer?.files?.length) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void handleFiles(pastedFiles);
    }
  };

  const handleNewChat = () => {
    setActiveId(null);
    setDraft('');
    setAttachments([]);
    setAttachError(null);
    setHistoryOpenMobile(false);
    textareaRef.current?.focus();
  };

  const dispatchTurn = async (textToSend: string, attachedToSend: AiAttachment[], existingConv?: AiConversation | null) => {
    const trimmed = textToSend.trim();
    if ((!trimmed && attachedToSend.length === 0) || sending) return;

    setAttachError(null);
    const nowIso = new Date().toISOString();
    const userMsg: AiMessage = {
      id: makeMessageId(),
      role: 'user',
      content: trimmed,
      createdAt: nowIso,
      attachments: attachedToSend.length > 0 ? attachedToSend : undefined,
    };

    const baseConv =
      existingConv ??
      activeConversation ??
      createConversationRecord(deriveConversationTitle(trimmed, attachedToSend));
    const isFresh = baseConv.messages.length === 0;
    const convWithUser: AiConversation = {
      ...baseConv,
      title: isFresh ? deriveConversationTitle(trimmed, attachedToSend) : baseConv.title,
      updatedAt: nowIso,
      messages: [...baseConv.messages, userMsg],
    };

    setActiveId(convWithUser.id);
    setConversations(upsertConversation(scope, convWithUser));
    setDraft('');
    setAttachments([]);
    setSending(true);

    const formatErr = scope === 'admin' ? formatExactAdminAiError : formatClientAiError;

    try {
      const response = await sendMessage(convWithUser.messages, {
        userId: getOrCreateFlickyUserId(),
      });
      const replyText = response.ok && response.reply
        ? response.reply
        : formatErr(response.errorMessage ?? 'Could not get a response right now. Please try again.');
      const assistantMsg: AiMessage = {
        id: makeMessageId(),
        role: 'assistant',
        content: replyText,
        createdAt: new Date().toISOString(),
        isError: !response.ok,
      };
      const convWithReply: AiConversation = {
        ...convWithUser,
        updatedAt: new Date().toISOString(),
        messages: [...convWithUser.messages, assistantMsg],
      };
      setConversations(upsertConversation(scope, convWithReply));
    } catch (err) {
      const assistantMsg: AiMessage = {
        id: makeMessageId(),
        role: 'assistant',
        content: formatErr(err),
        createdAt: new Date().toISOString(),
        isError: true,
      };
      setConversations(
        upsertConversation(scope, {
          ...convWithUser,
          updatedAt: new Date().toISOString(),
          messages: [...convWithUser.messages, assistantMsg],
        }),
      );
    } finally {
      setSending(false);
    }
  };

  const handleRetryLast = () => {
    if (!activeConversation || sending) return;
    const msgs = [...activeConversation.messages];
    if (msgs[msgs.length - 1]?.isError) msgs.pop();
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    const trimmedMsgs = msgs.slice(0, -1);
    void dispatchTurn(lastUser.content, lastUser.attachments ?? [], {
      ...activeConversation,
      messages: trimmedMsgs,
    });
  };

  const handleCopyMessage = (msg: AiMessage) => {
    void navigator.clipboard?.writeText(msg.content).then(() => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      setCopiedMsgId(msg.id);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMsgId((cur) => (cur === msg.id ? null : cur));
        copyTimerRef.current = null;
      }, 1600);
    });
  };

  const handleEnablePersistence = async () => {
    setStorageBusy(true);
    try {
      const health = await requestChatPersistentStorage(scope);
      setStorageHealth(health);
      flashNotice(
        health.persistence === 'persisted'
          ? 'Persistent disk storage is active.'
          : 'Synced locally. Browser is using standard storage.',
      );
    } finally {
      setStorageBusy(false);
    }
  };

  const handleExportJson = () => {
    const json = exportConversationsJson(scope);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lambda-prep-${scope}-chats-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    flashNotice('Downloaded chat backup JSON.');
  };

  const handleImportJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = importConversationsJson(scope, text);
      if (!res) {
        flashNotice('That file is not a valid chat backup.');
        return;
      }
      const next = loadConversations(scope);
      setConversations(next);
      setActiveId(next[0]?.id ?? null);
      flashNotice(`Imported ${res.imported} chat${res.imported === 1 ? '' : 's'} (${res.total} total).`);
    } catch {
      flashNotice('Could not import backup file.');
    }
  };

  const handleDeleteConv = (id: string) => {
    const next = deleteConversation(scope, id);
    setConversations(next);
    if (activeId === id) setActiveId(next[0]?.id ?? null);
  };

  const handleCommitRename = () => {
    if (cancelledRenameRef.current) {
      cancelledRenameRef.current = false;
      setEditingId(null);
      setEditingTitle('');
      return;
    }
    if (!editingId) return;
    setConversations(renameConversation(scope, editingId, editingTitle));
    setEditingId(null);
    setEditingTitle('');
  };

  const composerBar = (
    <div
      className={`lp-ai-composer${variant === 'compact' ? ' is-compact' : ''}${dragOver ? ' is-drag-over' : ''}`}
    >
      {attachError && <p className="lp-ai-attach-error">{attachError}</p>}
      {(attachments.length > 0 || extracting) && (
        <div className="lp-ai-attach-tray">
          {attachments.map((att) => (
            <div key={att.id} className="lp-ai-attach-chip">
              {att.imageDataUrls?.[0] ? (
                <img
                  src={att.imageDataUrls[0]}
                  alt=""
                  className="lp-ai-attach-thumb"
                />
              ) : (
                <AttachmentIcon kind={att.kind} />
              )}
              <span className="min-w-0 truncate">{att.name}</span>
              <button
                type="button"
                className="lp-ai-attach-remove"
                aria-label={`Remove ${att.name}`}
                onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
              >
                <X size={11} />
              </button>
            </div>
          ))}
          {extracting && (
            <span className="lp-ai-attach-loading">Reading file…</span>
          )}
        </div>
      )}

      <div className="lp-ai-composer-row">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={CHAT_FILE_ACCEPT}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="lp-ai-plus-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={extracting || sending}
          aria-label="Import images, PDFs, videos, or text files"
          title="Import or drop multiple images, PDFs, videos, or notes"
        >
          <Plus size={variant === 'compact' ? 15 : 17} strokeWidth={2.3} />
        </button>

        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void dispatchTurn(draft, attachments);
            }
          }}
          rows={1}
          placeholder={placeholder}
          className="lp-ai-input"
          aria-label="Message input"
        />

        <button
          type="button"
          className="lp-ai-send-btn"
          disabled={
            sending ||
            extracting ||
            (!draft.trim() && attachments.length === 0)
          }
          onClick={() => void dispatchTurn(draft, attachments)}
          aria-label="Send message"
          title="Send message"
        >
          <Send size={variant === 'compact' ? 13 : 15} />
        </button>
      </div>
    </div>
  );

  const messagesFeed = (
    <div className={`lp-ai-messages${variant === 'compact' ? ' is-compact' : ''}`}>
      {configured === false && (
        <div className="lp-ai-setup-note">
          <ShieldAlert size={14} className="shrink-0" />
          <span>
            {unconfiguredHint ?? 'AI service key is not configured yet in server secrets.'}
          </span>
        </div>
      )}

      {!activeConversation || activeConversation.messages.length === 0 ? (
        <div className={`lp-ai-empty${variant === 'compact' ? ' is-compact' : ''}`}>
          {variant === 'full' && (
            <div className="lp-ai-empty-mascot">
              <LambdaMascot size={56} mood="happy" trackPointer />
            </div>
          )}
          <p className="lp-ai-empty-title">
            {variant === 'compact' ? 'Hey! Ask Flicky anything.' : title}
          </p>
          {subtitle && variant === 'full' && (
            <p className="lp-ai-empty-sub">{subtitle}</p>
          )}
          {starters.length > 0 && (
            <div className={`lp-ai-starters${variant === 'compact' ? ' is-compact' : ''}`}>
              {starters.slice(0, variant === 'compact' ? 2 : 4).map((s) => (
                <button
                  key={s.label}
                  type="button"
                  className="lp-ai-starter-btn"
                  disabled={sending}
                  onClick={() => void dispatchTurn(s.prompt, [])}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        activeConversation.messages.map((msg) => (
          <article
            key={msg.id}
            className={`lp-ai-msg is-${msg.role}${msg.isError ? ' is-error' : ''}${variant === 'compact' ? ' is-compact' : ''}`}
          >
            {msg.role === 'assistant' && variant === 'full' && (
              <div className="lp-ai-msg-avatar" aria-hidden="true">
                <LambdaMascot size={24} mood={msg.isError ? 'angry' : 'idle'} />
              </div>
            )}
            <div className="lp-ai-msg-body">
              {msg.attachments && msg.attachments.length > 0 && (
                <div className="lp-ai-msg-attachments">
                  {msg.attachments.map((att) => (
                    <span key={att.id} className="lp-ai-msg-att-item">
                      {att.imageDataUrls?.[0] ? (
                        <img src={att.imageDataUrls[0]} alt={att.name} className="lp-ai-msg-att-img" />
                      ) : (
                        <AttachmentIcon kind={att.kind} />
                      )}
                      <span className="truncate">{att.name}</span>
                      {att.metaLabel && (
                        <span className="lp-ai-msg-att-meta">· {att.metaLabel}</span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {msg.role === 'assistant' ? (
                <AiMarkdown content={msg.content} compact={variant === 'compact'} />
              ) : (
                <p className="lp-ai-user-text">{msg.content}</p>
              )}

              <div className="lp-ai-msg-meta">
                <span>{formatShortTime(msg.createdAt)}</span>
                {msg.role === 'assistant' && (
                  <button
                    type="button"
                    className="lp-ai-meta-btn"
                    onClick={() => handleCopyMessage(msg)}
                    aria-label="Copy response"
                  >
                    {copiedMsgId === msg.id ? <Check size={11} /> : <Copy size={11} />}
                    {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                  </button>
                )}
                {msg.isError && (
                  <button
                    type="button"
                    className="lp-ai-meta-btn"
                    onClick={handleRetryLast}
                  >
                    <RefreshCw size={11} /> Retry
                  </button>
                )}
              </div>
            </div>
          </article>
        ))
      )}

      {sending && (
        <div className={`lp-ai-msg is-assistant${variant === 'compact' ? ' is-compact' : ''}`}>
          {variant === 'full' && (
            <div className="lp-ai-msg-avatar" aria-hidden="true">
              <LambdaMascot size={24} mood="focus" />
            </div>
          )}
          <div className="lp-ai-msg-body">
            <AiGhostLoader
              label="Thinking…"
              lines={variant === 'compact' ? 2 : 4}
              compact={variant === 'compact'}
            />
          </div>
        </div>
      )}
      <div ref={scrollEndRef} />
    </div>
  );

  // Compact Fliky panel mode
  if (variant === 'compact') {
    return (
      <div
        className={`lp-ai-compact-shell${dragOver ? ' is-drag-over' : ''}`}
        data-testid="flicky-talkie-compact"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragOver && (
          <div className="lp-ai-drop-overlay is-compact" aria-hidden="true">
            <Upload size={18} />
            <span>Drop files for Flicky</span>
          </div>
        )}
        <div className="lp-ai-compact-bar">
          <button
            type="button"
            className="lp-ai-compact-action"
            onClick={handleNewChat}
            title="Start new chat"
          >
            <MessageSquarePlus size={12} />
            New
          </button>
          {expandTo && (
            <Link
              to={expandTo}
              onClick={onExpandNavigate}
              className="lp-ai-compact-expand"
              aria-label="Expand Flicky-Talkie to full page"
              title="Open full Flicky-Talkie page"
            >
              <Maximize2 size={12} />
              Expand
            </Link>
          )}
        </div>
        {messagesFeed}
        {composerBar}
      </div>
    );
  }

  // Full desktop / page mode (used by /flicky-talkie AND Admin AI Chat)
  const persistenceOk = storageHealth?.persistence === 'persisted';
  const handleToggleSidebar = () => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches) {
      setHistoryOpenMobile((prev) => !prev);
      return;
    }
    setSidebarOpenDesktop((prev) => !prev);
  };

  const sidebarContent = (
    <aside
      ref={sidebarRef}
      className="lp-ai-sidebar"
      onTouchStart={(e) => {
        const touch = e.touches[0];
        if (touch) swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
      }}
      onTouchEnd={(e) => {
        const start = swipeStartRef.current;
        const touch = e.changedTouches[0];
        swipeStartRef.current = null;
        if (!start || !touch) return;
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        if (dx < -48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          setHistoryOpenMobile(false);
        }
      }}
    >
      <div className="lp-ai-sidebar-top">
        <div className="lp-ai-sidebar-top-row">
          <button
            type="button"
            className="lp-ai-new-chat-btn"
            onClick={() => {
              handleNewChat();
              setHistoryOpenMobile(false);
            }}
          >
            <MessageSquarePlus size={15} />
            New chat
          </button>
          <button
            type="button"
            className="lp-ai-sidebar-close-mobile"
            onClick={() => setHistoryOpenMobile(false)}
            aria-label="Hide chat history sidebar"
            title="Hide history"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>
        <div className="lp-ai-search-box">
          <Search size={13} className="lp-ai-search-icon" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats…"
            aria-label="Search saved chats"
          />
        </div>
      </div>

      <div className="lp-ai-history-list" role="list" aria-label="Saved conversations">
        {filteredConversations.length === 0 ? (
          <p className="lp-ai-history-empty">
            {searchQuery.trim() ? 'No matching chats.' : 'Your chats save here automatically.'}
          </p>
        ) : (
          filteredConversations.map((conv) => {
            const isActive = conv.id === activeId;
            const isEditing = conv.id === editingId;
            return (
              <div
                key={conv.id}
                role="listitem"
                className={`lp-ai-history-item${isActive ? ' is-active' : ''}`}
              >
                {isEditing ? (
                  <form
                    className="flex flex-1 items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleCommitRename();
                    }}
                  >
                    <input
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      autoFocus
                      className="min-w-0 flex-1 rounded border border-primary/50 bg-background px-1.5 py-0.5 text-xs text-foreground"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelledRenameRef.current = true;
                          setEditingId(null);
                          setEditingTitle('');
                        }
                      }}
                      onBlur={handleCommitRename}
                    />
                  </form>
                ) : (
                  <button
                    type="button"
                    className="lp-ai-history-select"
                    onClick={() => {
                      setActiveId(conv.id);
                      setHistoryOpenMobile(false);
                    }}
                  >
                    <span className="block truncate">{conv.title}</span>
                    <span className="lp-ai-history-sub">
                      {conv.messages.length} msg{conv.messages.length === 1 ? '' : 's'}
                    </span>
                  </button>
                )}
                {!isEditing && (
                  <div className="lp-ai-history-actions">
                    <button
                      type="button"
                      aria-label={`Rename ${conv.title}`}
                      onClick={() => {
                        setEditingId(conv.id);
                        setEditingTitle(conv.title);
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${conv.title}`}
                      onClick={() => handleDeleteConv(conv.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Persistent Storage Card (friendly status badges, no jargon) */}
      <div className="lp-ai-storage-card">
        <div className="lp-ai-storage-head">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            {persistenceOk ? (
              <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400" />
            ) : (
              <HardDrive size={14} className="text-primary" />
            )}
            Chat storage
          </span>
          <span className="tabular-nums text-[11px] font-semibold text-muted-foreground">
            {conversations.length} saved
          </span>
        </div>

        <div className="lp-ai-sync-badges" aria-live="polite">
          {!storageHealth ? (
            <span className="lp-ai-sync-badge is-syncing">
              <RefreshCw size={11} className="animate-spin" /> Syncing…
            </span>
          ) : storageHealth.localWritable || storageHealth.idbSynced ? (
            <span className="lp-ai-sync-badge is-synced">
              <Check size={11} strokeWidth={2.6} /> Chats synced
            </span>
          ) : (
            <span className="lp-ai-sync-badge is-error">
              <CloudOff size={11} /> Device only
            </span>
          )}
          {persistenceOk && (
            <span className="lp-ai-sync-badge is-protected">
              <ShieldCheck size={11} /> Protected
            </span>
          )}
        </div>

        {!persistenceOk && (
          <button
            type="button"
            className="lp-ai-persist-btn"
            disabled={storageBusy}
            onClick={() => void handleEnablePersistence()}
          >
            <ShieldCheck size={13} />
            {storageBusy ? 'Turning on…' : 'Protect chat history'}
          </button>
        )}

        <div className="lp-ai-storage-actions">
          <button type="button" className="is-export" onClick={handleExportJson} title="Export chats backup JSON">
            <Download size={12} /> Export
          </button>
          <button
            type="button"
            className="is-import"
            onClick={() => importJsonRef.current?.click()}
            title="Import chats backup JSON"
          >
            <Upload size={12} /> Import
          </button>
          {conversations.length > 0 && (
            <button
              type="button"
              className="is-clear"
              onClick={() => {
                clearAllConversations(scope);
                setActiveId(null);
                flashNotice('Cleared saved chats.');
              }}
              title="Clear all saved chats"
            >
              <Trash2 size={12} /> Clear
            </button>
          )}
          <input
            ref={importJsonRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              void handleImportJson(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
        {storageNotice && <p className="lp-ai-storage-notice">{storageNotice}</p>}
      </div>
    </aside>
  );

  return (
    <div
      className={`lp-ai-full-shell${historyOpenMobile ? ' is-sidebar-open' : ''}${sidebarOpenDesktop ? '' : ' is-sidebar-collapsed'}${dragOver ? ' is-drag-over' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragOver && (
        <div className="lp-ai-drop-overlay" aria-hidden="true">
          <div className="lp-ai-drop-card">
            <Upload size={26} />
            <p className="text-base font-bold">Drop files right here</p>
            <p className="text-xs text-muted-foreground">
              Upload multiple images, PDFs, videos, or text notes at once
            </p>
          </div>
        </div>
      )}
      {historyOpenMobile && (
        <button
          type="button"
          className="lp-ai-sidebar-backdrop"
          aria-label="Close chat history"
          onClick={() => setHistoryOpenMobile(false)}
        />
      )}
      {sidebarContent}
      <section className="lp-ai-main">
        <header className="lp-ai-main-head">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              className="lp-ai-sidebar-toggle-btn"
              onClick={handleToggleSidebar}
              aria-label="Toggle chat history sidebar"
              title="Toggle history"
            >
              <span className="lp-ai-toggle-icon-desktop" aria-hidden="true">
                {sidebarOpenDesktop ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
              </span>
              <span className="lp-ai-toggle-icon-mobile" aria-hidden="true">
                {historyOpenMobile ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
              </span>
            </button>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-bold text-foreground">
                {activeConversation?.title || title}
              </h2>
              {subtitle && (
                <p className="lp-ai-head-sub truncate text-xs text-muted-foreground">{subtitle}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="lp-ai-head-sync-badge">
              <Check size={11} strokeWidth={2.5} />
              {persistenceOk ? 'Protected' : 'Chats synced'}
            </span>
            <button
              type="button"
              className={`lp-ai-head-new-btn${sidebarOpenDesktop ? '' : ' is-desktop-visible'}`}
              onClick={handleNewChat}
              aria-label="Start new chat"
              title="New chat"
            >
              <MessageSquarePlus size={14} />
              <span className="hidden sm:inline">New chat</span>
            </button>
          </div>
        </header>

        {messagesFeed}
        <div className="lp-ai-composer-wrap">{composerBar}</div>
      </section>
    </div>
  );
}

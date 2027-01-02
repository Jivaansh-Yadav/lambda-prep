import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CloudOff,
  Code2,
  Copy,
  Download,
  FileText,
  Film,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Loader2,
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
  Shuffle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { classifyPromptClientSide, type RouteMode } from '@/lib/client-model-filter';
import { AiGhostLoader, AiMarkdown } from '@/components/lambda-prep/ai-markdown';
import { LambdaMascot } from '@/components/lambda-prep/lambda-mascot';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  STREAM_MODEL_IDS,
  deriveConversationTitle,
} from '@/lib/ai-markdown';
import type {
  AiAttachment,
  AiChatResponse,
  AiChatScope,
  AiConversation,
  AiMessage,
  AiSourceItem,
  AiStatusEventPayload,
} from '@/lib/ai-types';
import { executeFrontendAction } from '@/lib/ai-action-executor';
import {
  extractAiActionsFromContent,
  extractAndStripSiteActions,
  resolveDirectSiteControlIntent,
  sanitizeStreamingText,
} from '@/lib/ai-genui';
import { formatClientAiError, formatExactAdminAiError } from '@/lib/ai-error-format';
import {
  buildActivePdfPath,
  getActiveStudyPdf,
  loadStudyPdfAsFile,
  subscribeActiveStudyPdf,
  type ActiveStudyPdf,
} from '@/lib/active-pdf-context';
import { useTheme } from '@/lib/theme';
import { getOrCreateFlickyUserId } from '@/lib/flicky-prompt-log';
import {
  CHAT_FILE_ACCEPT,
  MAX_PDF_AUTO_IMPORT_PAGES,
  extractChatAttachment,
  stripHistoryAttachmentImages,
} from '@/lib/chat-attachments';
import { logDevEvent, logHttpError, logSilentError } from '@/lib/dev-console';
import { pickRandomStarters } from '@/lib/fliky-starters';
import { classes } from '@/lib/lambda-prep';
import { loadAllLibraryFiles, type ResourceSearchHit } from '@/lib/resources-data';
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

export interface AiChatIncomingAction {
  nonce: number;
  prefillPrompt?: string | undefined;
  attachFiles?: File[] | undefined;
  openPdfPicker?: boolean | undefined;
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
  autoImportSignal?: number | undefined;
  incomingAction?: AiChatIncomingAction | null | undefined;
  availableContextFiles?: readonly string[] | undefined;
  selectedContextFiles?: readonly string[] | undefined;
  onChangeSelectedContextFiles?: ((next: string[]) => void) | undefined;
  preferredModel?: string | undefined;
  sendMessage: (messages: AiMessage[], meta?: { userId: string }) => Promise<AiChatResponse>;
  streamMessage?: (
    messages: AiMessage[],
    onUpdate: (fullText: string) => void,
    meta?: {
      userId: string;
      routeMode?: RouteMode;
      excludeModels?: string[];
      escalate?: boolean;
      preferredModel?: string;
      onStatus?: (status: AiStatusEventPayload) => void;
      onSources?: (items: AiSourceItem[]) => void;
    },
  ) => Promise<AiChatResponse>;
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

/** Mini stage-synced hand-drawn doodle icon shown inside Fliky's live status pill. */
function FlikyStatusDoodle({ step }: { step: string }) {
  if (step === 'library' || step === 'searching_book') {
    return (
      <svg className="lp-ai-mini-doodle is-book" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="M10 4.5C7.6 3.1 4.5 3 2.5 3.6V15.5C4.5 14.9 7.6 15 10 16.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        <path className="lp-ai-doodle-page-flip" d="M10 4.5C12.4 3.1 15.5 3 17.5 3.6V15.5C15.5 14.9 12.4 15 10 16.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M10 4.5V16.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (step === 'searching_web' || step === 'reading_sources') {
    return (
      <svg className="lp-ai-mini-doodle is-plane" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="M17.5 3.5L2.5 9.4L8.6 11.4L10.6 17.5L17.5 3.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M17.5 3.5L8.6 11.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (step === 'chapter' || step === 'docs' || step === 'repomix') {
    return (
      <svg className="lp-ai-mini-doodle is-magnifier" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="8.8" cy="8.8" r="5" stroke="currentColor" strokeWidth="1.7" />
        <path d="M12.6 12.6L16.8 16.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        <path d="M6.8 7.5C7.3 6.5 8.5 6 9.6 6.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.65" />
      </svg>
    );
  }
  return (
    <svg className="lp-ai-mini-doodle is-pencil" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M13.8 3.2L16.8 6.2L7.3 15.7L3.2 16.8L4.3 12.7L13.8 3.2Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M11.6 5.4L14.6 8.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** Playful hand-drawn doodle ribbon that animates while a response is generating or streaming. */
function FlikyStreamDoodles({ step, streaming }: { step?: string; streaming: boolean }) {
  return (
    <div className={`lp-ai-doodle-stage${streaming ? ' is-writing' : ' is-thinking'}`} aria-hidden="true">
      <svg className="lp-ai-doodle-wave" viewBox="0 0 120 16" fill="none">
        <path
          d="M2 10C12 3 22 15 32 8C42 1 52 14 62 8C72 2 82 14 92 8C102 2 110 12 118 7"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <span className="lp-ai-doodle-float is-lambda">λ</span>
      <svg className="lp-ai-doodle-float is-spark-a" width="12" height="12" viewBox="0 0 14 14" fill="none">
        <path d="M7 1L8.5 5.5L13 7L8.5 8.5L7 13L5.5 8.5L1 7L5.5 5.5L7 1Z" fill="currentColor" />
      </svg>
      <svg className="lp-ai-doodle-float is-spark-b" width="9" height="9" viewBox="0 0 14 14" fill="none">
        <path d="M7 1L8.5 5.5L13 7L8.5 8.5L7 13L5.5 8.5L1 7L5.5 5.5L7 1Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
      {step === 'searching_web' ? (
        <span className="lp-ai-doodle-float is-dot-orbit" />
      ) : (
        <svg className="lp-ai-doodle-float is-scribble-pencil" width="16" height="16" viewBox="0 0 20 20" fill="none">
          <path d="M13.5 3L17 6.5L7.5 16L3 17L4 12.5L13.5 3Z" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M11.4 5.1L14.9 8.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )}
    </div>
  );
}

/** Brief celebratory sparkle pop when a streamed reply finishes cleanly. */
function FlikySettleSparkles() {
  return (
    <span className="lp-ai-settle-sparkles" aria-hidden="true">
      <svg className="is-s1" width="11" height="11" viewBox="0 0 14 14" fill="none">
        <path d="M7 1L8.4 5.6L13 7L8.4 8.4L7 13L5.6 8.4L1 7L5.6 5.6L7 1Z" fill="currentColor" />
      </svg>
      <svg className="is-s2" width="8" height="8" viewBox="0 0 14 14" fill="none">
        <path d="M7 1L8.4 5.6L13 7L8.4 8.4L7 13L5.6 8.4L1 7L5.6 5.6L7 1Z" fill="currentColor" />
      </svg>
      <span className="is-s3">λ</span>
    </span>
  );
}

function formatDurationCompact(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function AiResponseStatusRow({
  msg,
  compact,
  scope,
  onEscalate,
}: {
  msg: AiMessage;
  compact: boolean;
  scope: AiChatScope;
  onEscalate?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const meta = msg.responseMeta;
  const log = msg.statusLog;
  if (!meta && (!log || log.length === 0)) return null;

  const isStudent = scope === 'flicky';
  const badgeLabel = isStudent
    ? null
    : meta?.cached
      ? 'Cached'
      : meta?.partial || meta?.httpStatus === 206
        ? 'Partial 206'
        : typeof meta?.httpStatus === 'number'
          ? `${meta.httpStatus}`
          : null;
  const isHttpError =
    typeof meta?.httpStatus === 'number' && (meta.httpStatus < 200 || meta.httpStatus >= 400);
  const badgeTone = msg.isError || isHttpError
    ? 'is-error'
    : meta?.cached
      ? 'is-cached'
      : meta?.partial || meta?.httpStatus === 206
        ? 'is-partial'
        : 'is-ok';

  const modelUsed = meta?.modelUsed;
  const showThinkHarder =
    modelUsed === STREAM_MODEL_IDS.groqFast || modelUsed === STREAM_MODEL_IDS.nimLightning;
  const showTryStronger = modelUsed === STREAM_MODEL_IDS.groqStrong;

  return (
    <div className={`lp-ai-persisted-status${compact ? ' is-compact' : ''}`} data-testid="ai-persisted-status">
      <div className="lp-ai-persisted-status-head flex flex-wrap items-center gap-2">
        {badgeLabel && (
          <span className={`lp-ai-status-code ${badgeTone}`}>
            <span className="lp-ai-status-code-dot" aria-hidden="true" />
            {badgeLabel}
          </span>
        )}
        {!isStudent && modelUsed && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground" title={modelUsed}>
            {modelUsed.replace(/^(groq:|nim:)/, '')}
          </span>
        )}
        {typeof meta?.elapsedMs === 'number' && Number.isFinite(meta.elapsedMs) && (
          <span className="lp-ai-status-elapsed">{formatDurationCompact(meta.elapsedMs)}</span>
        )}
        {log && log.length > 0 && (
          <button
            type="button"
            className="lp-ai-status-trace-btn inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/20 transition-all shadow-xs"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" aria-hidden="true" />
            {expanded ? 'Hide thinking steps' : `View ${log.length} thinking step${log.length === 1 ? '' : 's'}`}
          </button>
        )}
        {onEscalate && (showThinkHarder || showTryStronger) && (
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20 transition-colors"
            onClick={onEscalate}
          >
            {showThinkHarder ? '✨ Not satisfied? Think harder' : '✨ Try stronger model'}
          </button>
        )}
      </div>
      {expanded && log && log.length > 0 && (
        <div className="mt-2 rounded-lg border border-primary/20 bg-card/90 p-3 shadow-md backdrop-blur-sm animate-in fade-in slide-in-from-top-1 duration-200">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-primary">Fliky Working Trace</p>
          <ol className="space-y-2">
            {log.map((entry, idx) => (
              <li key={`${entry.step}-${idx}`} className="flex items-start gap-2 text-xs text-foreground/90">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[10px] font-bold text-primary">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1">{entry.message}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function AiSourcesStrip({
  sources,
  compact,
  onNavigateInternal,
}: {
  sources: readonly AiSourceItem[];
  compact: boolean;
  onNavigateInternal: (href: string) => void;
}) {
  if (!sources || sources.length === 0) return null;
  return (
    <div
      className={`lp-ai-sources-strip${compact ? ' is-compact' : ''}`}
      aria-label="Cited sources"
      data-testid="ai-sources-strip"
    >
      <span className="lp-ai-sources-label">Sources</span>
      <div className="lp-ai-sources-scroll">
        {sources.map((src, idx) => {
          const isExternal = src.url.startsWith('http://') || src.url.startsWith('https://');
          const isInternal = src.url.startsWith('/') && !src.url.startsWith('//');
          const icon =
            src.kind === 'web' && src.domain ? (
              <img
                src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(src.domain)}&sz=32`}
                alt=""
                width={13}
                height={13}
                loading="lazy"
                className="lp-ai-source-favicon"
              />
            ) : src.kind === 'library' ? (
              <BookOpen size={11} className="shrink-0" aria-hidden="true" />
            ) : src.kind === 'wiki' ? (
              <Globe size={11} className="shrink-0" aria-hidden="true" />
            ) : (
              <Code2 size={11} className="shrink-0" aria-hidden="true" />
            );

          if (isExternal) {
            return (
              <a
                key={`${src.url}-${idx}`}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="lp-ai-source-pill"
                title={src.title}
              >
                {icon}
                <span className="lp-ai-source-text">{src.kind === 'web' ? src.domain : src.title}</span>
                <ArrowUpRight size={10} className="shrink-0 opacity-65" aria-hidden="true" />
              </a>
            );
          }
          if (isInternal) {
            return (
              <button
                key={`${src.url}-${idx}`}
                type="button"
                className="lp-ai-source-pill"
                title={src.title}
                onClick={() => onNavigateInternal(src.url)}
              >
                {icon}
                <span className="lp-ai-source-text">{src.title}</span>
              </button>
            );
          }
          return (
            <span key={`${src.title}-${idx}`} className="lp-ai-source-pill is-static" title={src.title}>
              {icon}
              <span className="lp-ai-source-text">{src.title}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function AiChatPanel({
  scope,
  variant,
  title,
  subtitle,
  placeholder = 'Ask Fliky a doubt',
  starters = [],
  configured = null,
  unconfiguredHint,
  expandTo,
  onExpandNavigate,
  autoImportSignal = 0,
  incomingAction = null,
  availableContextFiles = [],
  selectedContextFiles = [],
  onChangeSelectedContextFiles,
  preferredModel,
  sendMessage,
  streamMessage,
}: AiChatPanelProps) {
  const navigate = useNavigate();
  const { setTheme, toggleTheme } = useTheme();
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<AiAttachment[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [streamingStatus, setStreamingStatus] = useState<AiStatusEventPayload | null>(null);
  const [streamingSources, setStreamingSources] = useState<AiSourceItem[]>([]);
  const [settledMsgId, setSettledMsgId] = useState<string | null>(null);
  const [codePickerOpen, setCodePickerOpen] = useState(false);
  const [codePickerQuery, setCodePickerQuery] = useState('');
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
  const [activePdf, setActivePdf] = useState<ActiveStudyPdf | null>(() =>
    scope === 'flicky' ? getActiveStudyPdf() : null,
  );
  const [importingPdfId, setImportingPdfId] = useState<string | null>(null);
  const [pdfPickerOpen, setPdfPickerOpen] = useState(false);
  const [pdfPickerQuery, setPdfPickerQuery] = useState('');
  const [libraryHits, setLibraryHits] = useState<ResourceSearchHit[] | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importJsonRef = useRef<HTMLInputElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const executedActionMsgIdsRef = useRef<Set<string>>(new Set());
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const lastAutoImportRef = useRef(0);
  const lastIncomingNonceRef = useRef(0);
  const attachmentsRef = useRef<AiAttachment[]>([]);
  const streamingStatusLogRef = useRef<AiStatusEventPayload[]>([]);
  const dragDepthRef = useRef(0);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const cancelledRenameRef = useRef(false);
  attachmentsRef.current = attachments;

  // Show 4 random starter prompts from the full pool (deterministic on SSR, shuffled on mount).
  const [visibleStarters, setVisibleStarters] = useState<AiChatStarter[]>(() =>
    starters.slice(0, 4),
  );
  const reshuffleStarters = useCallback(() => {
    setVisibleStarters((prev) => {
      if (starters.length <= 4) return [...starters];
      const exclude = new Set(prev.map((s) => s.label));
      return pickRandomStarters(starters, 4, exclude);
    });
  }, [starters]);

  useEffect(() => {
    if (starters.length > 4) {
      setVisibleStarters(pickRandomStarters(starters, 4));
    } else {
      setVisibleStarters([...starters]);
    }
  }, [starters]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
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

  // Keep live thinking status, animations, and latest reply completely inside the scroll viewport.
  useEffect(() => {
    const container = messagesScrollRef.current;
    if (!container) return;
    const pinBottom = () => {
      container.scrollTop = container.scrollHeight;
    };
    pinBottom();
    let rafId = window.requestAnimationFrame(() => {
      pinBottom();
      rafId = window.requestAnimationFrame(pinBottom);
    });
    let ro: ResizeObserver | null = null;
    if (sending && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(pinBottom);
      for (const child of Array.from(container.children)) {
        ro.observe(child);
      }
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [
    activeConversation?.id,
    activeConversation?.messages.length,
    sending,
    streamingStatus?.step,
    streamingStatus?.message,
    streamingSources.length,
    streamingText,
  ]);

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

  const handleFiles = useCallback(async (fileList: FileList | File[], options?: { maxPdfPages?: number }) => {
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
        const extracted = await extractChatAttachment(file, options);
        next.push(extracted);
      }
      if (next.length > 0) {
        setAttachments((prev) => [...prev, ...next].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
      }
    } catch (err) {
      logSilentError('ai', 'Failed reading attached file', err);
      setAttachError(err instanceof Error ? err.message : 'Could not read that file.');
    } finally {
      setExtracting(false);
    }
  }, []);

  // Track the active PDF viewed elsewhere in the app (zero D1 reads/writes).
  useEffect(() => {
    if (scope !== 'flicky') return;
    setActivePdf(getActiveStudyPdf());
    return subscribeActiveStudyPdf(() => setActivePdf(getActiveStudyPdf()));
  }, [scope]);

  const handleImportStudyPdf = useCallback(
    async (
      pdf: Pick<ActiveStudyPdf, 'fileId' | 'name' | 'md5Checksum' | 'mimeType' | 'sizeBytes'>,
    ) => {
      if (attachmentsRef.current.some((a) => a.name === pdf.name)) {
        textareaRef.current?.focus();
        return;
      }
      setAttachError(null);
      setImportingPdfId(pdf.fileId);
      try {
        const file = await loadStudyPdfAsFile(pdf);
        await handleFiles([file], { maxPdfPages: MAX_PDF_AUTO_IMPORT_PAGES });
        setPdfPickerOpen(false);
        textareaRef.current?.focus();
      } catch (err) {
        logSilentError('ai', `Failed auto-importing study PDF "${pdf.name}"`, err);
        setAttachError(err instanceof Error ? err.message : 'Could not import that PDF.');
      } finally {
        setImportingPdfId(null);
      }
    },
    [handleFiles],
  );

  // Trigger auto-import when the PDF viewer's "Ask Fliky" button expands the chat.
  useEffect(() => {
    if (scope !== 'flicky' || !autoImportSignal || autoImportSignal === lastAutoImportRef.current) {
      return;
    }
    const pdf = getActiveStudyPdf();
    if (!pdf) return;
    lastAutoImportRef.current = autoImportSignal;
    void handleImportStudyPdf(pdf);
  }, [scope, autoImportSignal, handleImportStudyPdf]);

  // Lazily load the client-side library catalog JSON only when "Find PDF" is opened (0 D1 reads).
  const openPdfPickerPanel = useCallback(() => {
    setPdfPickerOpen(true);
    if (libraryHits === null && !libraryLoading) {
      setLibraryLoading(true);
      void loadAllLibraryFiles(classes.map((c) => c.slug))
        .then((hits) => setLibraryHits(hits))
        .catch((err) => {
          logSilentError('ai', 'Failed loading library catalog for PDF picker', err);
          setLibraryHits([]);
        })
        .finally(() => setLibraryLoading(false));
    }
  }, [libraryHits, libraryLoading]);

  const handleTogglePdfPicker = useCallback(() => {
    setPdfPickerOpen((prev) => {
      const next = !prev;
      if (next && libraryHits === null && !libraryLoading) {
        setLibraryLoading(true);
        void loadAllLibraryFiles(classes.map((c) => c.slug))
          .then((hits) => setLibraryHits(hits))
          .catch((err) => {
            logSilentError('ai', 'Failed loading library catalog for PDF picker', err);
            setLibraryHits([]);
          })
          .finally(() => setLibraryLoading(false));
      }
      return next;
    });
  }, [libraryHits, libraryLoading]);

  // Handle incoming PDF text explain, region snip screenshots, or action tool triggers.
  useEffect(() => {
    if (!incomingAction || incomingAction.nonce === lastIncomingNonceRef.current) return;
    lastIncomingNonceRef.current = incomingAction.nonce;

    if (typeof incomingAction.prefillPrompt === 'string' && incomingAction.prefillPrompt.trim()) {
      setDraft(incomingAction.prefillPrompt);
      window.setTimeout(() => textareaRef.current?.focus(), 60);
    }
    if (incomingAction.attachFiles && incomingAction.attachFiles.length > 0) {
      void handleFiles(incomingAction.attachFiles);
    }
    if (incomingAction.openPdfPicker) {
      openPdfPickerPanel();
    }
  }, [incomingAction, handleFiles, openPdfPickerPanel]);

  const filteredPdfHits = useMemo(() => {
    if (!libraryHits) return [];
    const tokens = pdfPickerQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const list =
      tokens.length === 0
        ? libraryHits
        : libraryHits.filter((h) => {
            const hay = `${h.item.name} ${h.subject} ${h.classSlug} ${h.source}`.toLowerCase();
            return tokens.every((tk) => hay.includes(tk));
          });
    return list.slice(0, variant === 'compact' ? 5 : 8);
  }, [libraryHits, pdfPickerQuery, variant]);

  const filteredContextFiles = useMemo(() => {
    const q = codePickerQuery.trim().toLowerCase();
    const list = !q
      ? availableContextFiles
      : availableContextFiles.filter((f) => f.toLowerCase().includes(q));
    return list.slice(0, 40);
  }, [availableContextFiles, codePickerQuery]);

  const toggleContextFile = useCallback(
    (filePath: string) => {
      if (!onChangeSelectedContextFiles) return;
      if (selectedContextFiles.includes(filePath)) {
        onChangeSelectedContextFiles(selectedContextFiles.filter((f) => f !== filePath));
      } else if (selectedContextFiles.length < 8) {
        onChangeSelectedContextFiles([...selectedContextFiles, filePath]);
      }
    },
    [onChangeSelectedContextFiles, selectedContextFiles],
  );

  const handleOpenResourceHit = useCallback(
    (url: string) => {
      setPdfPickerOpen(false);
      onExpandNavigate?.();
      void navigate({ href: url });
    },
    [navigate, onExpandNavigate],
  );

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
    reshuffleStarters();
    textareaRef.current?.focus();
  };

  const dispatchTurn = async (
    textToSend: string,
    attachedToSend: AiAttachment[],
    existingConv?: AiConversation | null,
    options?: { escalate?: boolean; excludeModels?: string[] },
  ) => {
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
    setStreamingMsgId(null);
    setStreamingText('');
    setStreamingStatus(null);
    setStreamingSources([]);
    streamingStatusLogRef.current = [];

    const formatErr = scope === 'admin' ? formatExactAdminAiError : formatClientAiError;
    const assistantMsgId = makeMessageId();
    const userId = getOrCreateFlickyUserId();
    const turnStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const hasImage = attachedToSend.some(
      (a) => a.kind === 'image' || (a.imageDataUrls && a.imageDataUrls.length > 0),
    );
    const pdfExtracted = attachedToSend.find((a) => a.extractedText)?.extractedText;
    const classified = classifyPromptClientSide({
      prompt: trimmed,
      hasImageFile: hasImage,
      pdfExtractedText: pdfExtracted,
      escalate: options?.escalate,
    });

    const outboundMessages = stripHistoryAttachmentImages(convWithUser.messages);
    logDevEvent('ai', `Dispatching ${scope} turn`, {
      level: 'info',
      detail: `${outboundMessages.length} msg${outboundMessages.length === 1 ? '' : 's'} · ${attachedToSend.length} attachment${attachedToSend.length === 1 ? '' : 's'}`,
    });

    try {
      const response = streamMessage
        ? await streamMessage(
            outboundMessages,
            (fullText) => {
              setStreamingMsgId(assistantMsgId);
              setStreamingText(fullText);
            },
            {
              userId,
              routeMode: classified.routeMode,
              excludeModels: options?.excludeModels,
              escalate: options?.escalate,
              preferredModel,
              onStatus: (st) => {
                setStreamingStatus(st);
                const log = streamingStatusLogRef.current;
                const prev = log[log.length - 1];
                if (!prev || prev.step !== st.step || prev.message !== st.message) {
                  log.push({ step: st.step, message: st.message });
                  if (log.length > 12) log.shift();
                }
              },
              onSources: (items) => setStreamingSources(items),
            },
          )
        : await sendMessage(outboundMessages, { userId });

      const turnElapsedMs =
        typeof response.elapsedMs === 'number'
          ? response.elapsedMs
          : Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartedAt);

      if (!streamMessage && !response.ok) {
        logHttpError('ai', {
          status: response.httpStatus ?? 500,
          endpoint: scope === 'admin' ? 'askAdminAi' : 'askFlickyTalkie',
          method: 'POST',
          elapsedMs: turnElapsedMs,
          reason: response.errorMessage ?? 'Request failed',
        });
      }

      const capturedLog =
        streamingStatusLogRef.current.length > 0 ? [...streamingStatusLogRef.current] : undefined;
      const replyText = response.ok && response.reply
        ? response.reply
        : formatErr(response.errorMessage ?? 'Could not get a response right now. Please try again.');
      const assistantMsg: AiMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: replyText,
        createdAt: new Date().toISOString(),
        sources: response.sources,
        statusLog: capturedLog,
        responseMeta: {
          httpStatus: response.httpStatus ?? (response.ok ? 200 : undefined),
          cached: response.cached || undefined,
          elapsedMs: turnElapsedMs,
          partial: response.httpStatus === 206 || undefined,
          modelUsed: response.modelUsed,
        },
        isError: !response.ok,
      };
      const convWithReply: AiConversation = {
        ...convWithUser,
        updatedAt: new Date().toISOString(),
        messages: [...convWithUser.messages, assistantMsg],
      };
      setConversations(upsertConversation(scope, convWithReply));

      if (response.ok) {
        if (scope === 'flicky' && !executedActionMsgIdsRef.current.has(assistantMsgId)) {
          executedActionMsgIdsRef.current.add(assistantMsgId);
          const isPdfGeneratorReply =
            /```(?:python|py|latex|tex|html)\b[\s\S]*(?:fpdf|reportlab|weasyprint|pypdf|document\.pdf|pdfkit)/i.test(
              replyText,
            );
          const parsedActions = extractAiActionsFromContent(replyText);
          const toRun =
            parsedActions.length > 0 ? parsedActions : resolveDirectSiteControlIntent(trimmed);
          // Never auto-execute navigate actions (especially during PDF generation
          // or for hallucinated paths) — users click rendered action chips/links instead.
          const safeAutoActions = isPdfGeneratorReply
            ? []
            : toRun.filter((act) => act.action !== 'navigate');
          for (const act of safeAutoActions) {
            executeFrontendAction(act, { setTheme, toggleTheme, navigate });
          }
        }
        if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
        setSettledMsgId(assistantMsgId);
        settleTimerRef.current = window.setTimeout(() => {
          setSettledMsgId((cur) => (cur === assistantMsgId ? null : cur));
          settleTimerRef.current = null;
        }, 1250);
      }
    } catch (err) {
      const turnElapsedMs = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartedAt,
      );
      logSilentError('ai', `Chat turn failed (${scope})`, err);
      const capturedLog =
        streamingStatusLogRef.current.length > 0 ? [...streamingStatusLogRef.current] : undefined;
      const assistantMsg: AiMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: formatErr(err),
        createdAt: new Date().toISOString(),
        statusLog: capturedLog,
        responseMeta: {
          httpStatus: 500,
          elapsedMs: turnElapsedMs,
        },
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
      streamingStatusLogRef.current = [];
      setStreamingMsgId(null);
      setStreamingText('');
      setStreamingStatus(null);
      setStreamingSources([]);
      setSending(false);
    }
  };

  const handleEscalateMessage = (msg: AiMessage) => {
    if (!activeConversation || sending) return;
    const msgs = [...activeConversation.messages];
    const msgIdx = msgs.findIndex((m) => m.id === msg.id);
    if (msgIdx === -1) return;
    const previousModelUsed = msg.responseMeta?.modelUsed;
    const priorUserMsg = [...msgs.slice(0, msgIdx)].reverse().find((m) => m.role === 'user');
    if (!priorUserMsg) return;
    const trimmedMsgs = msgs.slice(0, msgIdx);
    void dispatchTurn(
      priorUserMsg.content,
      priorUserMsg.attachments ?? [],
      {
        ...activeConversation,
        messages: trimmedMsgs,
      },
      {
        escalate: true,
        excludeModels: previousModelUsed ? [previousModelUsed] : undefined,
      },
    );
  };

  const handleRetryLast = (targetMsg?: AiMessage) => {
    if (!activeConversation || sending) return;
    const msgs = [...activeConversation.messages];
    const msgIdx = targetMsg ? msgs.findIndex((m) => m.id === targetMsg.id) : msgs.length - 1;
    if (msgIdx === -1) return;
    const priorUserMsg = [...msgs.slice(0, msgIdx + 1)].reverse().find((m) => m.role === 'user');
    if (!priorUserMsg) return;
    const trimmedMsgs = msgs.slice(0, msgIdx);
    void dispatchTurn(
      priorUserMsg.content,
      priorUserMsg.attachments ?? [],
      {
        ...activeConversation,
        messages: trimmedMsgs,
      },
    );
  };

  const handleCopyMessage = (msg: AiMessage) => {
    void navigator.clipboard
      ?.writeText(msg.content)
      .then(() => {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        setCopiedMsgId(msg.id);
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedMsgId((cur) => (cur === msg.id ? null : cur));
          copyTimerRef.current = null;
        }, 1600);
      })
      .catch((err) => {
        logSilentError('ai', 'Failed copying message to clipboard', err);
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
    } catch (err) {
      logSilentError('ai', 'Failed importing chat backup file', err);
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

  const activePdfAlreadyAttached = Boolean(
    activePdf && attachments.some((a) => a.name === activePdf.name),
  );

  const composerBar = (
    <div
      className={`lp-ai-composer${variant === 'compact' ? ' is-compact' : ''}${dragOver ? ' is-drag-over' : ''}`}
    >
      {scope === 'flicky' && activePdf && !activePdfAlreadyAttached && (
        <div className="lp-ai-active-pdf-bar">
          <FileText size={12} className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">{activePdf.name}</span>
          <button
            type="button"
            className="lp-ai-active-pdf-btn is-primary"
            disabled={extracting || sending || importingPdfId === activePdf.fileId}
            onClick={() => void handleImportStudyPdf(activePdf)}
            title="Import the open PDF into this chat"
          >
            {importingPdfId === activePdf.fileId ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <Download size={11} />
            )}
            <span>Import</span>
          </button>
          <button
            type="button"
            className="lp-ai-active-pdf-btn"
            onClick={() => handleOpenResourceHit(activePdf.url)}
            title="Open this PDF"
          >
            <ArrowUpRight size={11} />
            <span>Open</span>
          </button>
        </div>
      )}

      {scope === 'flicky' && pdfPickerOpen && (
        <div className="lp-ai-pdf-picker">
          <div className="lp-ai-pdf-picker-head">
            <Search size={12} className="shrink-0 text-muted-foreground" />
            <input
              type="search"
              value={pdfPickerQuery}
              onChange={(e) => setPdfPickerQuery(e.target.value)}
              placeholder="Search PDFs or notes to open / attach…"
              aria-label="Search library PDFs"
              autoFocus
            />
            <button
              type="button"
              className="lp-ai-attach-remove"
              onClick={() => setPdfPickerOpen(false)}
              aria-label="Close PDF picker"
            >
              <X size={12} />
            </button>
          </div>
          <div className="lp-ai-pdf-picker-list">
            {libraryLoading ? (
              <p className="lp-ai-pdf-picker-empty">
                <Loader2 size={12} className="animate-spin" /> Loading library…
              </p>
            ) : filteredPdfHits.length === 0 ? (
              <p className="lp-ai-pdf-picker-empty">No matching files.</p>
            ) : (
              filteredPdfHits.map((hit) => {
                const srcPath: '/resources/cisce' | '/resources/community' =
                  hit.source === 'cisce' ? '/resources/cisce' : '/resources/community';
                const href = buildActivePdfPath({
                  sourcePath: srcPath,
                  classSlug: hit.classSlug,
                  subject: hit.subject,
                  item: hit.item,
                });
                const sizeRaw = hit.item.size == null ? null : Number(hit.item.size);
                return (
                  <div key={`${hit.source}-${hit.item.id}`} className="lp-ai-pdf-picker-row">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold text-foreground">
                        {hit.item.name}
                      </p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {hit.classSlug.toUpperCase()} · {hit.subject}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="lp-ai-active-pdf-btn is-primary"
                      disabled={extracting || sending || importingPdfId === hit.item.id}
                      onClick={() =>
                        void handleImportStudyPdf({
                          fileId: hit.item.id,
                          name: hit.item.name,
                          md5Checksum: hit.item.md5Checksum,
                          mimeType: hit.item.mimeType,
                          sizeBytes: sizeRaw !== null && Number.isFinite(sizeRaw) ? sizeRaw : null,
                        })
                      }
                    >
                      {importingPdfId === hit.item.id ? (
                        <Loader2 size={10} className="animate-spin" />
                      ) : (
                        'Attach'
                      )}
                    </button>
                    <button
                      type="button"
                      className="lp-ai-active-pdf-btn"
                      onClick={() => handleOpenResourceHit(href)}
                    >
                      Open
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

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

      {scope === 'admin' && codePickerOpen && availableContextFiles.length > 0 && (
        <div className="lp-ai-pdf-picker">
          <div className="lp-ai-pdf-picker-head">
            <Code2 size={12} className="shrink-0 text-muted-foreground" />
            <input
              type="search"
              value={codePickerQuery}
              onChange={(e) => setCodePickerQuery(e.target.value)}
              placeholder="Select Repomix files to inject (max 8; empty = Auto hybrid)…"
              aria-label="Filter Repomix codebase files"
              autoFocus
            />
            {selectedContextFiles.length > 0 && (
              <button
                type="button"
                className="lp-ai-active-pdf-btn"
                onClick={() => onChangeSelectedContextFiles?.([])}
              >
                Auto
              </button>
            )}
            <button
              type="button"
              className="lp-ai-attach-remove"
              onClick={() => setCodePickerOpen(false)}
              aria-label="Close code file picker"
            >
              <X size={12} />
            </button>
          </div>
          <div className="lp-ai-pdf-picker-list">
            {filteredContextFiles.length === 0 ? (
              <p className="lp-ai-pdf-picker-empty">No matching code files.</p>
            ) : (
              filteredContextFiles.map((filePath) => {
                const checked = selectedContextFiles.includes(filePath);
                return (
                  <button
                    key={filePath}
                    type="button"
                    className={`lp-ai-code-pick-row${checked ? ' is-selected' : ''}`}
                    onClick={() => toggleContextFile(filePath)}
                  >
                    <span className="lp-ai-code-pick-check" aria-hidden="true">
                      {checked && <Check size={10} />}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{filePath}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {scope === 'admin' && selectedContextFiles.length > 0 && (
        <div className="lp-ai-attach-tray">
          {selectedContextFiles.map((filePath) => (
            <div key={filePath} className="lp-ai-attach-chip">
              <Code2 size={11} className="shrink-0 text-primary" />
              <span className="min-w-0 truncate font-mono text-[10.5px]">
                {filePath.split('/').pop()}
              </span>
              <button
                type="button"
                className="lp-ai-attach-remove"
                aria-label={`Remove ${filePath}`}
                onClick={() => toggleContextFile(filePath)}
              >
                <X size={11} />
              </button>
            </div>
          ))}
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
          aria-label="Attach files"
          title="Attach files"
        >
          <Plus size={variant === 'compact' ? 15 : 17} strokeWidth={2.3} />
        </button>

        {scope === 'flicky' && (
          <button
            type="button"
            className={`lp-ai-plus-btn${pdfPickerOpen ? ' is-active' : ''}`}
            onClick={handleTogglePdfPicker}
            disabled={sending}
            aria-label="Find library PDF"
            title="Find & open or attach a library PDF"
          >
            <BookOpen size={variant === 'compact' ? 13 : 15} />
          </button>
        )}

        {scope === 'admin' && availableContextFiles.length > 0 && (
          <button
            type="button"
            className={`lp-ai-plus-btn${codePickerOpen || selectedContextFiles.length > 0 ? ' is-active' : ''}`}
            onClick={() => setCodePickerOpen((o) => !o)}
            disabled={sending}
            aria-label="Inject codebase files"
            title={
              selectedContextFiles.length > 0
                ? `${selectedContextFiles.length} code file(s) pinned`
                : 'Inject Repomix files (Auto hybrid by default)'
            }
            data-testid="admin-inject-files-btn"
          >
            <Code2 size={15} />
          </button>
        )}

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
    <div
      ref={messagesScrollRef}
      className={`lp-ai-messages${variant === 'compact' ? ' is-compact' : ''}`}
    >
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
            {variant === 'compact' ? 'Ask Fliky a doubt' : title}
          </p>
          {subtitle && variant === 'full' && (
            <p className="lp-ai-empty-sub">{subtitle}</p>
          )}
          {visibleStarters.length > 0 && (
            <div className="lp-ai-starters-wrap">
              <div className={`lp-ai-starters${variant === 'compact' ? ' is-compact' : ''}`}>
                {visibleStarters.map((s) => (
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
              {starters.length > 4 && (
                <button
                  type="button"
                  className="lp-ai-starters-shuffle"
                  onClick={reshuffleStarters}
                  disabled={sending}
                  aria-label="Show different prompt suggestions"
                >
                  <Shuffle size={11} />
                  More ideas
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        activeConversation.messages.map((msg) => (
          <article
            key={msg.id}
            className={`lp-ai-msg is-${msg.role}${msg.isError ? ' is-error' : ''}${settledMsgId === msg.id ? ' is-stream-done' : ''}${variant === 'compact' ? ' is-compact' : ''}`}
          >
            {msg.role === 'assistant' && variant === 'full' && (
              <div className="lp-ai-msg-avatar" aria-hidden="true">
                <LambdaMascot size={24} mood={msg.isError ? 'angry' : 'idle'} />
              </div>
            )}
            <div className="lp-ai-msg-body">
              {settledMsgId === msg.id && msg.role === 'assistant' && !msg.isError && (
                <FlikySettleSparkles />
              )}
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
                <>
                  <AiResponseStatusRow
                    msg={msg}
                    compact={variant === 'compact'}
                    scope={scope}
                    onEscalate={msg.role === 'assistant' ? () => handleEscalateMessage(msg) : undefined}
                  />
                  <AiMarkdown content={msg.content} compact={variant === 'compact'} />
                  {msg.sources && msg.sources.length > 0 && (
                    <AiSourcesStrip
                      sources={msg.sources}
                      compact={variant === 'compact'}
                      onNavigateInternal={handleOpenResourceHit}
                    />
                  )}
                </>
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
                    onClick={() => handleRetryLast(msg)}
                  >
                    <RefreshCw size={11} /> Retry
                  </button>
                )}
              </div>
            </div>
          </article>
        ))
      )}

      {sending && streamingMsgId && streamingText && (
        <article
          key={streamingMsgId}
          className={`lp-ai-msg is-assistant is-streaming${variant === 'compact' ? ' is-compact' : ''}`}
          aria-live="polite"
        >
          {variant === 'full' && (
            <div className="lp-ai-msg-avatar" aria-hidden="true">
              <LambdaMascot size={24} mood="focus" />
            </div>
          )}
          <div className="lp-ai-msg-body">
            <div className="lp-ai-stream-head">
              {streamingStatus && (
                <div className="lp-ai-status-pill" data-testid="ai-status-pill">
                  <FlikyStatusDoodle step={streamingStatus.step} />
                  <span>{streamingStatus.message}</span>
                </div>
              )}
              <FlikyStreamDoodles step={streamingStatus?.step} streaming />
            </div>
            <AiMarkdown content={streamingText} compact={variant === 'compact'} />
            <span className="lp-ai-stream-caret is-nib" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 20 20" fill="none">
                <path d="M13.8 2.8L17.2 6.2L7.2 16.2L2.8 17.2L3.8 12.8L13.8 2.8Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
              </svg>
            </span>
            {streamingSources.length > 0 && (
              <AiSourcesStrip
                sources={streamingSources}
                compact={variant === 'compact'}
                onNavigateInternal={handleOpenResourceHit}
              />
            )}
          </div>
        </article>
      )}

      {sending && !(streamingMsgId && streamingText) && (
        <div className={`lp-ai-msg is-assistant${variant === 'compact' ? ' is-compact' : ''}`}>
          {variant === 'full' && (
            <div className="lp-ai-msg-avatar" aria-hidden="true">
              <LambdaMascot size={24} mood="focus" />
            </div>
          )}
          <div className="lp-ai-msg-body">
            <div className="lp-ai-stream-head">
              {streamingStatus && (
                <div className="lp-ai-status-pill" data-testid="ai-status-pill">
                  <FlikyStatusDoodle step={streamingStatus.step} />
                  <span>{streamingStatus.message}</span>
                </div>
              )}
              <FlikyStreamDoodles step={streamingStatus?.step} streaming={false} />
            </div>
            <AiGhostLoader
              label={streamingStatus ? 'Preparing reply…' : 'Thinking…'}
              lines={variant === 'compact' ? 2 : 4}
              compact={variant === 'compact'}
            />
            {streamingSources.length > 0 && (
              <AiSourcesStrip
                sources={streamingSources}
                compact={variant === 'compact'}
                onNavigateInternal={handleOpenResourceHit}
              />
            )}
          </div>
        </div>
      )}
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
            <span>Drop files</span>
          </div>
        )}
        <div className="lp-ai-compact-bar">
          {configured !== null && (
            <span
              className={`lp-fliky-ready-badge is-compact${configured ? ' is-ready' : ' is-offline'}`}
              data-testid="fliky-compact-status-badge"
            >
              <span className="lp-fliky-ready-dot" aria-hidden="true" />
              {configured ? 'Ready' : 'Setup'}
            </span>
          )}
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
              aria-label="Open Fliky Talkie full page"
              title="Open Fliky Talkie"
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
            <p className="text-base font-bold">Drop files here</p>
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

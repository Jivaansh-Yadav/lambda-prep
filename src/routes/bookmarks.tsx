import { createFileRoute, Link } from '@tanstack/react-router';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  FolderPlus,
  Import,
  Link2,
  ListChecks,
  MessageSquare,
  Pencil,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackLink } from '@/components/lambda-prep/back-link';
import { OnboardingTour, OnboardingTourTrigger } from '@/components/lambda-prep/onboarding-tour';
import { BOOKMARKS_TOUR_STEPS } from '@/components/lambda-prep/onboarding-steps';
import { PaperStatusToggle } from '@/components/lambda-prep/paper-status-toggle';
import {
  fetchPreviewStats,
  readCachedStats,
  type PreviewStats,
} from '@/components/lambda-prep/pdf-card-hover-preview';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { trackBookmarkAnalytics } from '@/lib/bookmarks-server';
import { formatFileSize } from '@/lib/format';
import { classes, pageHead } from '@/lib/lambda-prep';
import { formatCompactCount } from '@/lib/pdf-hover-preview';
import {
  PROGRESS_SECTION_ORDER,
  groupProgressCollections,
  type ProgressCollectionItem,
} from '@/lib/progress-collections';
import { loadAllLibraryFiles, type ResourceSearchHit } from '@/lib/resources-data';
import {
  EMPTY_STUDY_COMPANION,
  PAPER_CHECKLIST_META,
  loadStudyCompanion,
  subscribeStudyCompanion,
  type PaperChecklistStatus,
  type StudyCompanionStore,
} from '@/lib/study-companion';
import {
  checkStorageHealth,
  createStudyList,
  deleteStudyList,
  exportAllBookmarksShareUrl,
  exportBookmarksJson,
  exportStudyListShareUrl,
  getUniqueBookmarkedItems,
  hasBookmarkShareHash,
  hydrateStudyStorage,
  importBookmarksJson,
  importSharedStudyList,
  loadStudyLists,
  removeBookmarkCompletely,
  renameStudyList,
  requestPersistentStorage,
  subscribeStudyStorage,
  toggleItemInList,
  type StorageHealth,
  type StudyList,
  type UniqueBookmarkEntry,
} from '@/lib/study-storage';

export const Route = createFileRoute('/bookmarks')({
  head: () =>
    pageHead(
      'My bookmarks',
      'Manage your saved ICSE and ISC notes, papers, and custom labels. Import, export, and share bookmark links.',
      '/bookmarks',
    ),
  component: BookmarksPage,
});

const ALL_VIEW = '__all__';
const PROGRESS_VIEW = '__progress__';

const PROGRESS_SECTION_UI: Record<
  PaperChecklistStatus,
  { title: string; subtitle: string; toneClass: string }
> = {
  will_do: {
    title: 'Will Do',
    subtitle: 'Queued up for your next study session',
    toneClass: 'is-will_do',
  },
  in_progress: {
    title: 'In Progress',
    subtitle: 'Currently working through these files',
    toneClass: 'is-in_progress',
  },
  done: {
    title: 'Done',
    subtitle: 'Completed papers and notes',
    toneClass: 'is-done',
  },
};

function renderProgressIcon(status: PaperChecklistStatus) {
  if (status === 'done') return <Check size={14} strokeWidth={3} aria-hidden="true" />;
  if (status === 'in_progress') return <Clock size={14} strokeWidth={2.6} aria-hidden="true" />;
  return <Flag size={13} strokeWidth={2.4} fill="currentColor" aria-hidden="true" />;
}

/**
 * Bookmark/Progress row using the same inline downward hover expansion style
 * as the resource reader sidebar (no floating card popout).
 */
function BookmarkExpandableRow({
  fileId,
  fileName,
  href,
  classLabel,
  sizeLabel,
  metaLabel,
  subtitleSlot,
  actionsSlot,
  toneClass = '',
}: {
  fileId: string;
  fileName: string;
  href: string;
  classLabel?: string | null;
  sizeLabel?: string;
  metaLabel?: string;
  subtitleSlot?: React.ReactNode;
  actionsSlot: React.ReactNode;
  toneClass?: string;
}) {
  const [stats, setStats] = useState<PreviewStats | null>(() => readCachedStats(fileId));
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const ensureStats = () => {
    const cached = readCachedStats(fileId);
    if (cached) {
      setStats(cached);
      return;
    }
    if (loading) return;
    setLoading(true);
    void fetchPreviewStats(fileId)
      .then((res) => setStats(res))
      .finally(() => setLoading(false));
  };

  const handleShare = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const absUrl =
      typeof window !== 'undefined' ? new URL(href, window.location.origin).toString() : href;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: fileName, url: absUrl });
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(absUrl);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      setCopied(true);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const viewsText = loading ? '…' : stats?.views != null ? formatCompactCount(stats.views) : '—';
  const commentsText = loading
    ? '…'
    : stats?.comments != null
      ? formatCompactCount(stats.comments)
      : '—';
  const ratingText = loading
    ? '…'
    : stats && stats.ratingAvg !== null && stats.ratingCount > 0
      ? stats.ratingAvg.toFixed(1)
      : '—';

  return (
    <li
      className={`lp-bookmark-card content-side-item is-expandable rounded-2xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary/35${toneClass ? ` ${toneClass}` : ''}`}
      onPointerEnter={ensureStats}
      onFocus={ensureStats}
    >
      <div className="lp-bookmark-card-main flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="lp-bookmark-file-icon mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--blue-soft)] text-primary">
            <FileText size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <a
              href={href}
              className="block truncate text-[15px] font-semibold leading-snug text-foreground transition-colors hover:text-primary sm:text-base"
              title={fileName}
            >
              {fileName}
            </a>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {classLabel && (
                <span className="text-xs text-muted-foreground sm:text-[13px]">{classLabel}</span>
              )}
              {subtitleSlot}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">{actionsSlot}</div>
      </div>

      {/* Sidebar-style inline downward reveal on hover/focus */}
      <div className="content-side-expand">
        <div className="content-side-expand-inner">
          <div className="content-side-expand-stats lp-bookmark-expand-stats">
            <span className="content-side-expand-stat" title="Views">
              <Eye size={11} strokeWidth={2.2} />
              <span>{viewsText}</span>
            </span>
            <span className="content-side-expand-stat" title="Comments">
              <MessageSquare size={11} strokeWidth={2.2} />
              <span>{commentsText}</span>
            </span>
            <span className="content-side-expand-stat is-rating" title="Rating">
              <Star size={11} strokeWidth={2.2} />
              <span>{ratingText}</span>
            </span>
            {sizeLabel ? (
              <span className="content-side-expand-size">{sizeLabel}</span>
            ) : metaLabel ? (
              <span className="content-side-expand-size">{metaLabel}</span>
            ) : null}
          </div>
          <span className="content-side-expand-actions">
            <button
              type="button"
              className={`content-side-mini-btn${copied ? ' is-copied' : ''}`}
              onClick={(e) => void handleShare(e)}
              title={copied ? 'Copied!' : 'Share'}
              aria-label={copied ? 'Link copied' : `Share ${fileName}`}
            >
              {copied ? <Check size={12} strokeWidth={2.5} /> : <Share2 size={12} strokeWidth={2.2} />}
            </button>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="content-side-mini-btn"
              data-tooltip="Open this file in a new tab"
              aria-label={`Open ${fileName} in new tab`}
              onClick={(e) => e.stopPropagation()}
            >
              <ArrowUpRight size={13} strokeWidth={2.4} />
            </a>
          </span>
        </div>
      </div>
    </li>
  );
}

function BookmarkLabelEditor({
  entry,
  lists,
}: {
  entry: UniqueBookmarkEntry;
  lists: StudyList[];
}) {
  const [newLabel, setNewLabel] = useState('');

  const handleToggle = (listId: string) => {
    const added = toggleItemInList(listId, {
      fileId: entry.fileId,
      fileName: entry.fileName,
      classLabel: entry.classLabel,
      href: entry.href,
    });
    trackBookmarkAnalytics(added ? 'save' : 'unsave', entry.fileId);
  };

  const handleAddLabel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    const exists = lists.some((l) => l.name.toLowerCase() === trimmed.toLowerCase());
    const created = createStudyList(trimmed);
    if (!created) return;
    setNewLabel('');
    if (!exists) trackBookmarkAnalytics('label_create');
    if (!created.items.some((i) => i.fileId === entry.fileId)) {
      toggleItemInList(created.id, {
        fileId: entry.fileId,
        fileName: entry.fileName,
        classLabel: entry.classLabel,
        href: entry.href,
      });
      trackBookmarkAnalytics('save', entry.fileId);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
          aria-label={`Edit labels for ${entry.fileName}`}
        >
          <Tag size={12} />
          Labels
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 rounded-xl border-border bg-popover p-2.5">
        <div className="mb-2 space-y-1">
          {lists.map((list) => {
            const checked = entry.labelIds.includes(list.id);
            return (
              <button
                key={list.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => handleToggle(list.id)}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                  checked
                    ? 'bg-[var(--blue-soft)] text-primary'
                    : 'text-foreground hover:bg-muted/60'
                }`}
              >
                <span className="truncate">{list.name}</span>
                <Check
                  size={13}
                  className={checked ? 'shrink-0 text-primary' : 'shrink-0 text-transparent'}
                />
              </button>
            );
          })}
        </div>
        <form onSubmit={handleAddLabel} className="flex gap-1.5 border-t border-border pt-2">
          <Input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="New label…"
            maxLength={60}
            className="h-8 min-w-0 flex-1 rounded-lg text-xs"
          />
          <Button type="submit" size="sm" className="h-8 rounded-lg px-2.5 text-xs" disabled={!newLabel.trim()}>
            Add
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function BookmarksPage() {
  const [lists, setLists] = useState<StudyList[]>([]);
  const [selectedId, setSelectedId] = useState<string>(ALL_VIEW);
  const [query, setQuery] = useState('');
  const [newLabelName, setNewLabelName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const [sharedHashBanner, setSharedHashBanner] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<StorageHealth>({
    persistence: 'best-effort',
    localWritable: true,
    idbAvailable: true,
    permissionState: 'unsupported',
  });
  const [syncingStorage, setSyncingStorage] = useState(false);
  const [companion, setCompanion] = useState<StudyCompanionStore>(EMPTY_STUDY_COMPANION);
  const [libraryHits, setLibraryHits] = useState<ResourceSearchHit[]>([]);
  const [loadingLibraryHits, setLoadingLibraryHits] = useState(false);
  const [tourReplay, setTourReplay] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const copiedShareTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      if (copiedShareTimerRef.current !== null) window.clearTimeout(copiedShareTimerRef.current);
    };
  }, []);

  const refreshStorageHealth = async () => {
    const health = await checkStorageHealth();
    setStorageHealth(health);
    return health;
  };

  useEffect(() => {
    const sync = () => setLists(loadStudyLists());
    sync();
    void hydrateStudyStorage(true).then(sync);
    void refreshStorageHealth();

    if (typeof window !== 'undefined' && hasBookmarkShareHash(window.location.hash)) {
      setSharedHashBanner(window.location.hash);
    }

    const onFocus = () => {
      void refreshStorageHealth();
      void hydrateStudyStorage(true).then(sync);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshStorageHealth();
        void hydrateStudyStorage(true).then(sync);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    let permissionStatus: PermissionStatus | null = null;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: 'persistent-storage' as PermissionName })
        .then((status) => {
          permissionStatus = status;
          status.onchange = () => {
            void refreshStorageHealth();
          };
        })
        .catch(() => undefined);
    }

    const unsubscribe = subscribeStudyStorage(sync);
    const syncCompanion = () => setCompanion(loadStudyCompanion());
    syncCompanion();
    const unsubCompanion = subscribeStudyCompanion(syncCompanion);
    return () => {
      unsubscribe();
      unsubCompanion();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      if (permissionStatus) permissionStatus.onchange = null;
    };
  }, []);

  const uniqueEntries = useMemo(() => getUniqueBookmarkedItems(lists), [lists]);

  // Load library index lazily only when Progress collections actually needs
  // metadata for non-bookmarked checklist items (avoids fetching all class shards
  // on mount when viewing regular bookmarks or when every item is bookmarked).
  useEffect(() => {
    if (libraryHits.length > 0) return;
    const checklistIds = Object.keys(companion.checklist);
    if (checklistIds.length === 0) return;
    const bookmarkedIds = new Set(uniqueEntries.map((entry) => entry.fileId));
    const hasUnbookmarkedChecklist = checklistIds.some((id) => !bookmarkedIds.has(id));
    if (selectedId !== PROGRESS_VIEW && !hasUnbookmarkedChecklist) return;
    let cancelled = false;
    setLoadingLibraryHits(true);
    void loadAllLibraryFiles(classes.map((c) => c.slug))
      .then((hits) => {
        if (!cancelled) setLibraryHits(hits);
      })
      .catch(() => {
        // Non-fatal: still show bookmarked progressed files offline
      })
      .finally(() => {
        if (!cancelled) setLoadingLibraryHits(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, companion.checklist, uniqueEntries, libraryHits.length]);

  useEffect(() => {
    if (
      selectedId !== ALL_VIEW &&
      selectedId !== PROGRESS_VIEW &&
      lists.length > 0 &&
      !lists.some((l) => l.id === selectedId)
    ) {
      setSelectedId(ALL_VIEW);
    }
  }, [lists, selectedId]);
  const listNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of lists) map.set(l.id, l.name);
    return map;
  }, [lists]);
  const classLabelBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of classes) map.set(c.slug, `${c.board} ${c.grade}`);
    return map;
  }, []);

  const isProgressView = selectedId === PROGRESS_VIEW;
  const activeList =
    selectedId === ALL_VIEW || isProgressView
      ? null
      : lists.find((l) => l.id === selectedId) ?? null;

  const allProgressCollections = useMemo(
    () =>
      groupProgressCollections({
        checklist: companion.checklist,
        bookmarks: uniqueEntries,
        libraryHits,
        classLabelBySlug,
      }),
    [companion.checklist, uniqueEntries, libraryHits, classLabelBySlug],
  );

  const visibleProgressCollections = useMemo(
    () =>
      groupProgressCollections({
        checklist: companion.checklist,
        bookmarks: uniqueEntries,
        libraryHits,
        classLabelBySlug,
        query,
      }),
    [companion.checklist, uniqueEntries, libraryHits, classLabelBySlug, query],
  );

  const visibleEntries = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return uniqueEntries.filter((entry) => {
      if (selectedId !== ALL_VIEW && !entry.labelIds.includes(selectedId)) return false;
      if (!needle) return true;
      return (
        entry.fileName.toLowerCase().includes(needle) ||
        (entry.classLabel ?? '').toLowerCase().includes(needle) ||
        entry.labelIds.some((id) => (listNameById.get(id) ?? '').toLowerCase().includes(needle))
      );
    });
  }, [uniqueEntries, selectedId, query, listNameById]);

  const flashFeedback = (text: string, tone: 'info' | 'error' = 'info') => {
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    setFeedback({ text, tone });
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
      feedbackTimerRef.current = null;
    }, 4000);
  };

  const handleCreateLabel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabelName.trim();
    if (!trimmed) return;
    const exists = lists.some((l) => l.name.toLowerCase() === trimmed.toLowerCase());
    const created = createStudyList(trimmed);
    if (!created) return;
    setNewLabelName('');
    setSelectedId(created.id);
    if (!exists) trackBookmarkAnalytics('label_create');
    flashFeedback(exists ? `Switched to existing label “${created.name}”.` : `Created label “${created.name}”.`);
  };

  const handleCommitRename = (listId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      renameStudyList(listId, trimmed);
      flashFeedback(`Renamed label to “${trimmed}”.`);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const handleDeleteLabel = (listId: string, name: string) => {
    deleteStudyList(listId);
    setConfirmDeleteId(null);
    if (selectedId === listId) setSelectedId(ALL_VIEW);
    flashFeedback(`Deleted label “${name}”.`);
  };

  const handleShare = async () => {
    const url = activeList
      ? exportStudyListShareUrl(activeList)
      : exportAllBookmarksShareUrl(lists);
    if (!url || uniqueEntries.length === 0) return;
    setShareUrl(url);
    trackBookmarkAnalytics('share_export');
    try {
      await navigator.clipboard.writeText(url);
      if (copiedShareTimerRef.current !== null) window.clearTimeout(copiedShareTimerRef.current);
      setCopiedShare(true);
      copiedShareTimerRef.current = window.setTimeout(() => {
        setCopiedShare(false);
        copiedShareTimerRef.current = null;
      }, 2000);
      flashFeedback(
        activeList
          ? `Share link copied for “${activeList.name}”.`
          : 'Share link copied for all bookmarks.',
      );
    } catch {
      flashFeedback('Share link ready below — copy it manually.');
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      if (copiedShareTimerRef.current !== null) window.clearTimeout(copiedShareTimerRef.current);
      setCopiedShare(true);
      copiedShareTimerRef.current = window.setTimeout(() => {
        setCopiedShare(false);
        copiedShareTimerRef.current = null;
      }, 2000);
      flashFeedback('Share link copied.');
    } catch {
      flashFeedback('Could not copy automatically — select the link and press Ctrl/Cmd+C.', 'error');
    }
  };

  const handleExportJson = () => {
    const json = exportBookmarksJson(lists);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lambda-prep-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    trackBookmarkAnalytics('backup_export');
    flashFeedback('Downloaded bookmarks backup (.json).');
  };

  const handleImportLink = () => {
    const summary = importSharedStudyList(importText);
    if (!summary) {
      flashFeedback('Could not read that share link. Paste the full #study-list= or #bookmarks= link.', 'error');
      return;
    }
    setImportText('');
    if (summary.targetListId) setSelectedId(summary.targetListId);
    trackBookmarkAnalytics('share_import');
    flashFeedback(
      `Imported ${summary.importedItems} bookmark${summary.importedItems === 1 ? '' : 's'} into ${summary.importedLabels > 0 ? `${summary.importedLabels} new label${summary.importedLabels === 1 ? '' : 's'}` : `“${summary.primaryName}”`}.`,
    );
  };

  const handleAcceptHashBanner = () => {
    if (!sharedHashBanner) return;
    const summary = importSharedStudyList(sharedHashBanner);
    setSharedHashBanner(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    if (!summary) {
      flashFeedback('That share link could not be decoded.', 'error');
      return;
    }
    if (summary.targetListId) setSelectedId(summary.targetListId);
    trackBookmarkAnalytics('share_import');
    flashFeedback(
      `Imported ${summary.importedItems} bookmark${summary.importedItems === 1 ? '' : 's'}.`,
    );
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const summary = importBookmarksJson(text);
      if (!summary) {
        flashFeedback('That file is not a valid Lambda Prep bookmarks backup.', 'error');
        return;
      }
      trackBookmarkAnalytics('backup_import');
      flashFeedback(
        `Restored ${summary.importedItems} new bookmark${summary.importedItems === 1 ? '' : 's'} from backup.`,
      );
    } catch {
      flashFeedback('Could not read the selected file.', 'error');
    }
  };

  const handleEnablePersistence = async () => {
    const next = await requestPersistentStorage();
    const health = await refreshStorageHealth();
    if (next === 'persisted' || health.persistence === 'persisted') {
      flashFeedback('Persistent browser storage is now active for this site.');
    } else if (health.persistence === 'blocked') {
      flashFeedback('Browser storage is disabled or blocked. Export Backup JSON to save your bookmarks.', 'error');
    } else {
      flashFeedback('Browser kept standard storage mode. Enable site storage permission in browser settings or use Backup JSON.');
    }
  };

  const handleSyncStorage = async () => {
    if (syncingStorage) return;
    setSyncingStorage(true);
    try {
      const synced = await hydrateStudyStorage(true);
      setLists(synced);
      const health = await refreshStorageHealth();
      if (health.persistence === 'persisted') {
        flashFeedback('Synced bookmarks and verified persistent storage is active.');
      } else if (health.persistence === 'blocked') {
        flashFeedback('Browser storage is currently blocked or disabled.', 'error');
      } else {
        flashFeedback('Synced bookmarks. Browser is currently using standard (non-persistent) storage.');
      }
    } finally {
      setSyncingStorage(false);
    }
  };

  const handleRemoveEntry = (entry: UniqueBookmarkEntry) => {
    if (activeList) {
      toggleItemInList(activeList.id, {
        fileId: entry.fileId,
        fileName: entry.fileName,
        classLabel: entry.classLabel,
        href: entry.href,
      });
      trackBookmarkAnalytics('unsave', entry.fileId);
    } else {
      removeBookmarkCompletely(entry.fileId);
      trackBookmarkAnalytics('unsave', entry.fileId);
    }
  };

  return (
    <main className="hub-page container pb-16">
      <BackLink to="/resources" label="Resource library" />

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">Saved locally</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-[2.6rem]">
            My bookmarks<span className="text-primary">.</span>
          </h1>
          <p className="mt-2 text-base text-muted-foreground">
            {uniqueEntries.length} saved {uniqueEntries.length === 1 ? 'resource' : 'resources'} across{' '}
            {lists.length} {lists.length === 1 ? 'label' : 'labels'}. Stored privately in this browser with an IndexedDB backup mirror.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <OnboardingTourTrigger onClick={() => setTourReplay(n => n + 1)} />
          <div className="flex flex-wrap items-center gap-2" data-tour="bookmarks-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleShare()}
              disabled={activeList ? activeList.items.length === 0 : uniqueEntries.length === 0}
              className="h-10 gap-1.5 rounded-xl px-3.5 text-sm font-semibold"
            >
              {copiedShare ? <Check size={15} /> : <Link2 size={15} />}
              {copiedShare ? 'Link copied' : activeList ? `Share “${activeList.name}”` : 'Share all'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportJson}
              disabled={uniqueEntries.length === 0}
              className="h-10 gap-1.5 rounded-xl px-3.5 text-sm font-semibold"
            >
              <Download size={15} />
              Backup JSON
            </Button>
            <Button
              type="button"
              variant={importOpen ? 'default' : 'outline'}
              size="sm"
              onClick={() => setImportOpen((prev) => !prev)}
              className="h-10 gap-1.5 rounded-xl px-3.5 text-sm font-semibold"
            >
              <Import size={15} />
              Import
            </Button>
          </div>
        </div>
      </div>

      {/* Share-hash auto-detect banner */}
      {sharedHashBanner && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/35 bg-[var(--blue-soft)] px-4 py-3 text-sm text-foreground">
          <span>Someone shared a bookmarks link with you. Add these items to your browser?</span>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={handleAcceptHashBanner} className="h-8 rounded-lg text-xs">
              Import now
            </Button>
            <button
              type="button"
              onClick={() => {
                setSharedHashBanner(null);
                window.history.replaceState(null, '', window.location.pathname + window.location.search);
              }}
              className="rounded-lg px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Feedback banner */}
      {feedback && (
        <div
          className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            feedback.tone === 'error'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-primary/30 bg-[var(--blue-soft)] text-foreground'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
            aria-label="Dismiss message"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Generated share link preview */}
      {shareUrl && (
        <div className="mb-5 space-y-2 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Link2 size={13} className="text-primary" />
              Shareable link {activeList ? `for “${activeList.name}”` : '(all bookmarks)'}
            </p>
            <button
              type="button"
              onClick={() => setShareUrl(null)}
              className="rounded-md p-1 text-muted-foreground hover:text-foreground"
              aria-label="Hide share link"
            >
              <X size={14} />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={shareUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="h-9 min-w-0 flex-1 rounded-xl font-mono text-[11px]"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyShareUrl()}
              className="h-9 shrink-0 gap-1.5 rounded-xl px-3 text-xs font-semibold"
              aria-label="Copy share link"
            >
              {copiedShare ? (
                <Check size={13} className="text-[var(--green-ink)]" />
              ) : (
                <Copy size={13} />
              )}
              {copiedShare ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            The bookmarks are encoded right inside the URL after <code>#</code> — anyone who opens this link can import a copy straight into their own browser with no account needed.
          </p>
        </div>
      )}

      {/* Import panel */}
      {importOpen && (
        <div className="mb-6 grid gap-4 rounded-2xl border border-dashed border-border bg-card p-4 sm:grid-cols-2 sm:p-5">
          <div className="min-w-0 space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Link2 size={13} className="text-primary" /> Import from share link
            </p>
            <div className="flex gap-2">
              <Input
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="Paste #study-list= or #bookmarks= link"
                className="h-9 min-w-0 flex-1 rounded-xl text-xs"
              />
              <Button
                type="button"
                size="sm"
                onClick={handleImportLink}
                disabled={!importText.trim()}
                className="h-9 shrink-0 rounded-xl text-xs"
              >
                Import
              </Button>
            </div>
          </div>

          <div className="min-w-0 space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Upload size={13} className="text-primary" /> Restore from JSON backup
            </p>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="h-9 gap-1.5 rounded-xl text-xs"
              >
                <Upload size={13} /> Choose backup file
              </Button>
              <span className="text-[11px] text-muted-foreground">Merges without duplicates</span>
            </div>
          </div>
        </div>
      )}

      {/* Main layout: Labels sidebar + Bookmarks list */}
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* Labels column */}
        <aside className="min-w-0 space-y-4">
          <div className="rounded-2xl border border-border bg-card p-3.5" data-tour="bookmarks-labels">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
                Labels
              </h2>
              <span className="font-mono text-xs text-muted-foreground">{lists.length}</span>
            </div>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(ALL_VIEW);
                  setShareUrl(null);
                }}
                className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors ${
                  selectedId === ALL_VIEW
                    ? 'bg-[var(--blue-soft)] text-primary'
                    : 'text-foreground hover:bg-muted/50'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Bookmark size={15} /> All bookmarks
                </span>
                <span className="font-mono text-xs opacity-80">{uniqueEntries.length}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedId(PROGRESS_VIEW);
                  setShareUrl(null);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors ${
                  isProgressView
                    ? 'bg-[var(--blue-soft)] text-primary'
                    : 'text-foreground hover:bg-muted/50'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2 truncate">
                  <ListChecks size={15} className="shrink-0" />
                  <span className="truncate">Progress collections</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="inline-flex items-center gap-1" aria-hidden="true">
                    <span className="lp-progress-dot is-will_do" />
                    <span className="lp-progress-dot is-in_progress" />
                    <span className="lp-progress-dot is-done" />
                  </span>
                  <span className="font-mono text-xs opacity-80">{allProgressCollections.total}</span>
                </span>
              </button>

              <div className="my-1.5 border-t border-border/70" aria-hidden="true" />

              {lists.map((list) => {
                const isActive = selectedId === list.id;
                const isRenaming = renamingId === list.id;
                const isConfirmingDelete = confirmDeleteId === list.id;

                if (isRenaming) {
                  return (
                    <form
                      key={list.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleCommitRename(list.id);
                      }}
                      className="flex items-center gap-1.5 rounded-xl border border-primary/40 bg-background p-1.5"
                    >
                      <Input
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setRenamingId(null);
                            setRenameDraft('');
                          }
                        }}
                        maxLength={60}
                        className="h-7 min-w-0 flex-1 rounded-lg border-0 bg-transparent px-2 text-xs shadow-none focus-visible:ring-0"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-primary p-1 text-primary-foreground"
                        aria-label="Save label name"
                      >
                        <Check size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(null);
                          setRenameDraft('');
                        }}
                        className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                        aria-label="Cancel rename"
                      >
                        <X size={12} />
                      </button>
                    </form>
                  );
                }

                return (
                  <div
                    key={list.id}
                    className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-1.5 transition-colors ${
                      isActive ? 'bg-[var(--blue-soft)] text-primary' : 'text-foreground hover:bg-muted/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(list.id);
                        setShareUrl(null);
                        setConfirmDeleteId(null);
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-left text-[15px] font-medium"
                    >
                      <Tag size={14} className="shrink-0 opacity-75" />
                      <span className="truncate">{list.name}</span>
                    </button>

                    {isConfirmingDelete ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteLabel(list.id, list.name)}
                          className="rounded-md bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-destructive-foreground"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md p-0.5 text-muted-foreground hover:text-foreground"
                          aria-label="Cancel delete"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <span className="pr-1 font-mono text-xs opacity-75 group-hover:hidden">
                          {list.items.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(list.id);
                            setRenameDraft(list.name);
                          }}
                          className="hidden rounded-md p-1 text-muted-foreground hover:bg-background hover:text-foreground group-hover:inline-flex"
                          aria-label={`Rename ${list.name}`}
                          title="Rename label"
                        >
                          <Pencil size={12} />
                        </button>
                        {lists.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(list.id)}
                            className="hidden rounded-md p-1 text-muted-foreground hover:bg-background hover:text-destructive group-hover:inline-flex"
                            aria-label={`Delete ${list.name}`}
                            title="Delete label"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleCreateLabel} className="mt-3 flex gap-1.5 border-t border-border pt-3">
              <Input
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                placeholder="New label…"
                maxLength={60}
                className="h-9 min-w-0 flex-1 rounded-xl text-sm"
              />
              <Button
                type="submit"
                size="sm"
                disabled={!newLabelName.trim()}
                className="h-9 shrink-0 rounded-xl px-2.5"
                aria-label="Create label"
              >
                <FolderPlus size={14} />
              </Button>
            </form>
          </div>

          {/* Live storage status & manual sync card */}
          <div className="rounded-2xl border border-border bg-card p-4 text-[13px]" data-tour="bookmarks-storage">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2.5">
                {storageHealth.persistence === 'persisted' ? (
                  <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--green-ink)]" />
                ) : storageHealth.persistence === 'blocked' ? (
                  <ShieldAlert size={16} className="mt-0.5 shrink-0 text-destructive" />
                ) : (
                  <ShieldAlert size={16} className="mt-0.5 shrink-0 text-[var(--amber-ink)]" />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-foreground">
                    {storageHealth.persistence === 'persisted'
                      ? 'Persistent storage active'
                      : storageHealth.persistence === 'blocked'
                        ? 'Storage disabled'
                        : 'Standard browser storage'}
                  </p>
                  <p className="leading-relaxed text-muted-foreground">
                    {storageHealth.persistence === 'persisted'
                      ? 'Protected from automatic browser cleanup and synced with IndexedDB.'
                      : storageHealth.persistence === 'blocked'
                        ? 'Browser blocked local saving. Export Backup JSON to keep your bookmarks safe.'
                        : 'Persistent storage is off. Browser may clear data when idle or low on space.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-xs text-muted-foreground/90">
                    <span>localStorage: {storageHealth.localWritable ? 'OK' : 'Off'}</span>
                    <span>IndexedDB: {storageHealth.idbAvailable ? 'OK' : 'Off'}</span>
                  </div>
                  {storageHealth.persistence === 'best-effort' && (
                    <button
                      type="button"
                      onClick={() => void handleEnablePersistence()}
                      className="pt-0.5 font-semibold text-primary hover:underline"
                    >
                      Request persistent storage
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSyncStorage()}
                disabled={syncingStorage}
                title="Check storage status & sync bookmarks"
                aria-label="Check storage status and sync bookmarks"
                className="shrink-0 cursor-pointer rounded-lg border border-border bg-background p-1.5 text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
              >
                <RefreshCw size={13} className={syncingStorage ? 'animate-spin' : undefined} />
              </button>
            </div>
          </div>
        </aside>

        {/* Bookmarks list column */}
        <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3" data-tour="bookmarks-search">
            <div className="relative min-w-0 flex-1">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isProgressView
                    ? 'Search in Progress collections…'
                    : activeList
                      ? `Search in “${activeList.name}”…`
                      : 'Search saved bookmarks or labels…'
                }
                className="h-11 rounded-xl pl-10 pr-9 text-[15px]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <span className="shrink-0 font-mono text-sm text-muted-foreground">
              {isProgressView
                ? `${visibleProgressCollections.total} ${visibleProgressCollections.total === 1 ? 'item' : 'items'}`
                : `${visibleEntries.length} ${visibleEntries.length === 1 ? 'item' : 'items'}`}
            </span>
          </div>

          {isProgressView ? (
            visibleProgressCollections.total === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
                <ListChecks size={28} className="mx-auto text-muted-foreground/60" />
                <h2 className="mt-3 text-lg font-semibold text-foreground">
                  {loadingLibraryHits
                    ? 'Loading progress collections…'
                    : query.trim()
                      ? 'No matching progress items'
                      : 'No papers marked yet'}
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">
                  {query.trim()
                    ? 'Try clearing your search to see all Will Do, In Progress, and Done files.'
                    : 'Tap the round status circle on any PDF card or reader to track it under Will Do, In Progress, or Done.'}
                </p>
                {!query.trim() && !loadingLibraryHits && (
                  <Button asChild size="sm" className="mt-4 rounded-xl">
                    <Link to="/resources">Browse resources</Link>
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {PROGRESS_SECTION_ORDER.map((status) => {
                  const items: ProgressCollectionItem[] = visibleProgressCollections[status];
                  const meta = PROGRESS_SECTION_UI[status];
                  return (
                    <section
                      key={status}
                      className={`lp-progress-section ${meta.toneClass}`}
                      aria-label={meta.title}
                    >
                      <header className="lp-progress-section-head">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className={`lp-progress-badge-icon ${meta.toneClass}`}>
                            {renderProgressIcon(status)}
                          </span>
                          <div className="min-w-0">
                            <h2 className="text-base font-bold leading-tight text-foreground">
                              {meta.title}
                            </h2>
                            <p className="text-[13px] text-muted-foreground">{meta.subtitle}</p>
                          </div>
                        </div>
                        <span className={`lp-progress-count ${meta.toneClass}`}>
                          {items.length}
                        </span>
                      </header>

                      {items.length === 0 ? (
                        <p className="lp-progress-empty">
                          No files in {meta.title} right now.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {items.map((item) => (
                            <BookmarkExpandableRow
                              key={`${status}:${item.fileId}`}
                              fileId={item.fileId}
                              fileName={item.fileName}
                              href={item.href}
                              classLabel={item.classLabel}
                              sizeLabel={
                                item.sizeBytes != null
                                  ? formatFileSize(item.sizeBytes) ?? undefined
                                  : undefined
                              }
                              metaLabel={PAPER_CHECKLIST_META[status].label}
                              toneClass={`lp-progress-row ${meta.toneClass}`}
                              subtitleSlot={
                                item.isBookmarked ? (
                                  <span className="rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    Bookmarked
                                  </span>
                                ) : null
                              }
                              actionsSlot={
                                <>
                                  <PaperStatusToggle
                                    fileId={item.key}
                                    fileName={item.fileName}
                                    compact
                                  />
                                  <a
                                    href={item.href}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                                    aria-label={`Open ${item.fileName}`}
                                    data-tooltip="Open resource"
                                  >
                                    <ExternalLink size={14} />
                                  </a>
                                </>
                              }
                            />
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            )
          ) : visibleEntries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
              <Bookmark size={28} className="mx-auto text-muted-foreground/60" />
              <h2 className="mt-3 text-lg font-semibold text-foreground">
                {query.trim()
                  ? 'No matching bookmarks'
                  : activeList
                    ? `No bookmarks in “${activeList.name}” yet`
                    : 'No bookmarks saved yet'}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">
                {query.trim()
                  ? 'Try another search term or switch back to All bookmarks.'
                  : 'Open any note or paper and tap the bookmark icon to save it into one or more labels.'}
              </p>
              {!query.trim() && (
                <Button asChild size="sm" className="mt-4 rounded-xl">
                  <Link to="/resources">Explore resources</Link>
                </Button>
              )}
            </div>
          ) : (
            <ul className="space-y-2.5">
              {visibleEntries.map((entry) => (
                <BookmarkExpandableRow
                  key={entry.fileId}
                  fileId={entry.fileId}
                  fileName={entry.fileName}
                  href={entry.href}
                  classLabel={entry.classLabel}
                  metaLabel="Bookmarked"
                  subtitleSlot={entry.labelIds.map((labelId) => {
                    const name = listNameById.get(labelId);
                    if (!name) return null;
                    return (
                      <button
                        key={labelId}
                        type="button"
                        onClick={() => setSelectedId(labelId)}
                        className="cursor-pointer rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                      >
                        {name}
                      </button>
                    );
                  })}
                  actionsSlot={
                    <>
                      <PaperStatusToggle fileId={entry.fileId} fileName={entry.fileName} compact />
                      <BookmarkLabelEditor entry={entry} lists={lists} />
                      <a
                        href={entry.href}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                        aria-label={`Open ${entry.fileName}`}
                        data-tooltip="Open resource"
                      >
                        <ExternalLink size={14} />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleRemoveEntry(entry)}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
                        aria-label={
                          activeList
                            ? `Remove ${entry.fileName} from ${activeList.name}`
                            : `Delete ${entry.fileName}`
                        }
                        data-tooltip={activeList ? `Remove from ${activeList.name}` : 'Remove bookmark'}
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  }
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      <OnboardingTour tourId="bookmarks" steps={BOOKMARKS_TOUR_STEPS} replaySignal={tourReplay} />
    </main>
  );
}

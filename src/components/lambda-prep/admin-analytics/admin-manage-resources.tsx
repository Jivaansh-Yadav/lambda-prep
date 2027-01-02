import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCommit,
  HardDrive,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { SyncResourcesPanel } from '@/components/lambda-prep/admin-analytics/sync-resources-panel';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  createResourceFolder,
  deleteResource,
  getDriveWriteCapability,
  getManageResources,
  renameResource,
  uploadResource,
  type ManageResourcesResult,
} from '@/lib/admin-server';
import {
  ADMIN_TONE_STYLES,
  AdminPanel,
  Md5CopyCell,
  ResourceDeltaBadge,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import { formatDayLabel } from '@/lib/time-labels';
import type { DriveFileEntry } from '@/lib/drive-integration-server';
import { getFileKind } from '@/lib/resources-data';
import { DatasetWorkflowPanel, type WorkflowTabSummary } from './admin-dataset-workflow';
import { AdminResourceSearchPanel } from './admin-resource-search';
import { FILE_KIND_ICON, formatBytes } from './admin-table-sort';
import type { AdminResourceStatsResult } from '@/lib/admin-stats-server';

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
function isDriveFolder(entry: DriveFileEntry): boolean {
  return entry.mimeType === DRIVE_FOLDER_MIME;
}

export function ManageResourcesCard({
  initialTab = 'drive',
  resourceStats,
}: {
  initialTab?: 'drive' | 'workflow' | 'sync' | 'search';
  resourceStats?: AdminResourceStatsResult | null | undefined;
}) {
  const [manageTab, setManageTab] = useState<'drive' | 'workflow' | 'sync' | 'search'>(initialTab);
  const [syncStatus, setSyncStatus] = useState<{ running: boolean; paused: boolean }>({
    running: false,
    paused: false,
  });
  useEffect(() => {
    setManageTab(initialTab);
  }, [initialTab]);
  const [workflowSummary, setWorkflowSummary] = useState<WorkflowTabSummary>({
    isRunning: false,
    delta: null,
    grandTotal: null,
  });
  const [state, setState] = useState<ManageResourcesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasOAuth, setHasOAuth] = useState<boolean | null>(null);

  const [path, setPath] = useState<Array<{ id: string; name: string }>>([]);
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const currentFolderId = path.length ? path[path.length - 1]!.id : undefined;
  const currentFolderIdRef = useRef<string | undefined>(undefined);
  currentFolderIdRef.current = currentFolderId;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DriveFileEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderCreating, setFolderCreating] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  const [filter, setFilter] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'folders' | 'pdf' | 'other'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'modified'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [dragActive, setDragActive] = useState(false);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    setSelectedIds(new Set());
    setBulkDeleteConfirm(false);
  }, [currentFolderId]);

  function showActionNotice(msg: string) {
    setActionNotice(msg);
    setTimeout(() => setActionNotice((cur) => (cur === msg ? null : cur)), 3200);
  }

  function handleSortToggle(col: 'name' | 'size' | 'modified') {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'name' ? 'asc' : 'desc');
    }
  }

  function handleCopyDriveLink(f: DriveFileEntry) {
    if (!f.webViewLink) return;
    void navigator.clipboard?.writeText(f.webViewLink).then(() => {
      setCopiedLinkId(f.id);
      setTimeout(() => setCopiedLinkId((cur) => (cur === f.id ? null : cur)), 1600);
    });
  }

  const [folderPending, setFolderPending] = useState(false);
  const loadSeqRef = useRef(0);

  async function load(folderId?: string, options?: { ghost?: boolean }) {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    if (options?.ghost) setFolderPending(true);
    setError(null);
    try {
      const data = await getManageResources({ data: { folderId } });
      if (seq !== loadSeqRef.current) return;
      setState(data);
    } catch {
      if (seq !== loadSeqRef.current) return;
      setError('Could not load resources.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setFolderPending(false);
      }
    }
  }

  useEffect(() => {
    void load();
    getDriveWriteCapability({ data: {} })
      .then((res) => setHasOAuth(res.hasOAuth))
      .catch(() => setHasOAuth(false));
  }, []);

  function openFolder(folder: DriveFileEntry) {
    setDirection('in');
    setFilter('');
    setPath((p) => [...p, { id: folder.id, name: folder.name }]);
    void load(folder.id, { ghost: true });
  }

  function goToCrumb(index: number) {
    setDirection('out');
    setFilter('');
    const next = index < 0 ? [] : path.slice(0, index + 1);
    setPath(next);
    void load(next.length ? next[next.length - 1]!.id : undefined, { ghost: true });
  }

  async function uploadFiles(files: File[]) {
    if (!files.length || uploading) return;

    setUploading(true);
    setUploadError(null);
    setUploadProgress({ done: 0, total: files.length });
    let uploaded = 0;
    let firstFailure: string | null = null;
    for (const file of files) {
      try {
        const form = new FormData();
        form.set('file', file);
        if (currentFolderId) form.set('folderId', currentFolderId);
        const res = await uploadResource({ data: form });
        if (res.ok) uploaded += 1;
        else firstFailure ??= `${file.name}: ${res.reason}`;
      } catch {
        firstFailure ??= `Could not upload ${file.name}. Try again.`;
      }
      setUploadProgress({ done: uploaded, total: files.length });
    }
    setUploadProgress(null);
    setUploading(false);
    if (firstFailure) setUploadError(firstFailure);
    if (uploaded > 0) {
      showActionNotice(`Uploaded ${uploaded} file${uploaded === 1 ? '' : 's'} to ${currentFolderName}.`);
      void load(currentFolderId);
    }
  }

  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await uploadFiles(files);
  }

  function openNewFolder() {
    setFolderError(null);
    setFolderName('');
    setFolderModalOpen(true);
  }

  async function confirmNewFolder() {
    const name = folderName.trim();
    if (!name) {
      setFolderError('Folder name cannot be empty.');
      return;
    }
    setFolderCreating(true);
    setFolderError(null);
    try {
      const res = await createResourceFolder({ data: { name, parentId: currentFolderId } });
      if (res.ok) {
        setFolderModalOpen(false);
        setFilter('');
        showActionNotice(`Created folder “${name}”.`);
        void load(currentFolderId);
      } else {
        setFolderError(res.reason);
      }
    } catch {
      setFolderError('Could not create the folder. Try again.');
    } finally {
      setFolderCreating(false);
    }
  }

  function startRename(f: DriveFileEntry) {
    setRenameError(null);
    setRenamingId(f.id);
    setRenameValue(f.name);
  }

  async function confirmRename(fileId: string) {
    const newName = renameValue.trim();
    if (!newName) {
      setRenameError('Name cannot be empty.');
      return;
    }
    setRenameSaving(true);
    setRenameError(null);
    try {
      const res = await renameResource({ data: { fileId, newName } });
      if (res.ok) {
        setRenamingId(null);
        showActionNotice(`Renamed to “${newName}”.`);
        void load(currentFolderId);
      } else {
        setRenameError(res.reason);
      }
    } catch {
      setRenameError('Could not rename the file. Try again.');
    } finally {
      setRenameSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const deletedName = deleteTarget.name;
      const res = await deleteResource({ data: { fileId: deleteTarget.id } });
      if (res.ok) {
        setDeleteTarget(null);
        showActionNotice(`Moved “${deletedName}” to Drive trash.`);
        void load(currentFolderId);
      } else {
        setDeleteError(res.reason);
      }
    } catch {
      setDeleteError('Could not delete the file. Try again.');
    } finally {
      setDeleting(false);
    }
  }

  const currentFolderName = path.length ? path[path.length - 1]!.name : 'Root';
  const currentFolderUrl = state?.configured
    ? currentFolderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(currentFolderId)}`
      : state.rootFolderUrl
    : null;
  const query = filter.trim().toLowerCase();
  const folderStats = useMemo(() => {
    if (!state?.configured) return { folders: 0, files: 0, totalBytes: 0 };
    let folders = 0;
    let files = 0;
    let totalBytes = 0;
    for (const f of state.files) {
      if (isDriveFolder(f)) folders += 1;
      else {
        files += 1;
        totalBytes += Number(f.size ?? 0) || 0;
      }
    }
    return { folders, files, totalBytes };
  }, [state]);

  const visibleFiles = useMemo(() => {
    if (!state?.configured) return [];
    const filtered = state.files.filter((f) => {
      if (query && !f.name.toLowerCase().includes(query)) return false;
      const folder = isDriveFolder(f);
      if (kindFilter === 'folders') return folder;
      if (kindFilter === 'pdf') return !folder && f.name.toLowerCase().endsWith('.pdf');
      if (kindFilter === 'other') return !folder && !f.name.toLowerCase().endsWith('.pdf');
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const aFolder = isDriveFolder(a);
      const bFolder = isDriveFolder(b);
      if (aFolder !== bFolder) return aFolder ? -1 : 1;
      if (sortBy === 'size') {
        return ((Number(a.size ?? 0) || 0) - (Number(b.size ?? 0) || 0)) * dir;
      }
      if (sortBy === 'modified') {
        return ((a.modifiedTime ?? '').localeCompare(b.modifiedTime ?? '')) * dir;
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [state, query, kindFilter, sortBy, sortDir]);

  const duplicateMd5Set = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of state?.configured ? state.files : []) {
      if (isDriveFolder(f) || !f.md5Checksum) continue;
      counts.set(f.md5Checksum, (counts.get(f.md5Checksum) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [md5, count] of counts.entries()) {
      if (count > 1) dups.add(md5);
    }
    return dups;
  }, [state]);

  function toggleRowSelected(id: string) {
    setBulkDeleteConfirm(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleBulkCopyLinks() {
    if (!state?.configured) return;
    const links = state.files
      .filter((f) => selectedIds.has(f.id) && f.webViewLink)
      .map((f) => `${f.name}: ${f.webViewLink}`);
    if (!links.length) {
      showActionNotice('No Drive links on selected items.');
      return;
    }
    void navigator.clipboard.writeText(links.join('\n')).then(() => {
      showActionNotice(`Copied ${links.length} Drive link${links.length === 1 ? '' : 's'}.`);
    });
  }

  function handleBulkExportMd5() {
    if (!state?.configured) return;
    const entries = state.files
      .filter((f) => selectedIds.has(f.id))
      .map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        size: f.size ?? null,
        md5Checksum: f.md5Checksum ?? null,
        modifiedTime: f.modifiedTime ?? null,
      }));
    const blob = new Blob([JSON.stringify({ folder: currentFolderName, exportedAt: new Date().toISOString(), entries }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `md5-audit-${currentFolderName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'folder'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showActionNotice(`Exported MD5 audit for ${entries.length} item${entries.length === 1 ? '' : 's'}.`);
  }

  async function handleBulkDelete() {
    if (!state?.configured || selectedIds.size === 0) return;
    setBulkDeleting(true);
    let okCount = 0;
    let failCount = 0;
    for (const id of Array.from(selectedIds)) {
      try {
        const res = await deleteResource({ data: { fileId: id } });
        if (res.ok) okCount += 1;
        else failCount += 1;
      } catch {
        failCount += 1;
      }
    }
    setBulkDeleting(false);
    setBulkDeleteConfirm(false);
    setSelectedIds(new Set());
    showActionNotice(`Trashed ${okCount} item${okCount === 1 ? '' : 's'}${failCount > 0 ? ` (${failCount} failed)` : ''}.`);
    void load(currentFolderId);
  }

  const uploadLabel = uploading
    ? uploadProgress && uploadProgress.total > 1
      ? `Uploading ${Math.min(uploadProgress.done + 1, uploadProgress.total)}/${uploadProgress.total}…`
      : 'Uploading…'
    : 'Upload files';

  return (
    <AdminPanel
      tone={manageTab === 'workflow' ? 'violet' : manageTab === 'sync' ? 'teal' : 'emerald'}
      className="space-y-6"
    >
      <div
        className="flex flex-wrap items-center gap-2.5 border-b border-border/70 pb-4"
        role="tablist"
        aria-label="Manage resources sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'drive'}
          onClick={() => setManageTab('drive')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'drive'
              ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 shadow-xs dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-emerald-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          <FolderOpen size={17} />
          Drive folder resources
          {state?.configured && (
            <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-xs tabular-nums text-foreground/80">
              {state.files.length}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'workflow'}
          onClick={() => setManageTab('workflow')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'workflow'
              ? 'border-violet-500/40 bg-violet-500/12 text-violet-700 shadow-xs dark:border-violet-400/40 dark:bg-violet-400/15 dark:text-violet-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-violet-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          {workflowSummary.isRunning ? (
            <Loader2 size={16} className="animate-spin text-violet-600 dark:text-violet-300" />
          ) : (
            <GitCommit size={17} />
          )}
          GitHub Actions workflow
          <ResourceDeltaBadge delta={workflowSummary.delta} size="xs" />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'sync'}
          onClick={() => setManageTab('sync')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'sync'
              ? 'border-teal-500/40 bg-teal-500/12 text-teal-700 shadow-xs dark:border-teal-400/40 dark:bg-teal-400/15 dark:text-teal-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-teal-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          {syncStatus.running ? (
            <Loader2 size={16} className="animate-spin text-teal-600 dark:text-teal-300" />
          ) : (
            <HardDrive size={17} />
          )}
          Sync resources
          {(syncStatus.running || syncStatus.paused) && (
            <span className="rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground/80">
              {syncStatus.paused ? 'Paused' : 'Syncing'}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={manageTab === 'search'}
          onClick={() => setManageTab('search')}
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm font-semibold transition-all sm:text-[15px] ${
            manageTab === 'search'
              ? 'border-sky-500/40 bg-sky-500/12 text-sky-700 shadow-xs dark:border-sky-400/40 dark:bg-sky-400/15 dark:text-sky-300'
              : 'border-border/60 bg-muted/35 text-muted-foreground hover:border-sky-500/25 hover:bg-muted/60 hover:text-foreground'
          }`}
        >
          <Search size={17} />
          Search resources
        </button>
      </div>

      <div className={manageTab === 'search' ? 'block' : 'hidden'} role="tabpanel" aria-label="Search resources">
        <AdminResourceSearchPanel active={manageTab === 'search'} resourceStats={resourceStats} />
      </div>

      <div className={manageTab === 'workflow' ? 'block' : 'hidden'} role="tabpanel" aria-label="GitHub Actions workflow">
        <DatasetWorkflowPanel
          rootFolderUrl={state?.configured ? state.rootFolderUrl : null}
          onFinished={() => void load(currentFolderIdRef.current)}
          onWorkflowSummary={setWorkflowSummary}
        />
      </div>

      <div className={manageTab === 'sync' ? 'block' : 'hidden'} role="tabpanel" aria-label="Sync resources">
        <SyncResourcesPanel
          active={manageTab === 'sync'}
          onStatusChange={setSyncStatus}
        />
      </div>

      <div
        className={manageTab === 'drive' ? 'block' : 'hidden'}
        role="tabpanel"
        aria-label="Drive folder resources"
        onDragEnter={(e) => {
          if (!state?.configured || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          dragCounterRef.current += 1;
          setDragActive(true);
        }}
        onDragOver={(e) => {
          if (!state?.configured || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
        }}
        onDragLeave={() => {
          dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
          if (dragCounterRef.current === 0) setDragActive(false);
        }}
        onDrop={(e) => {
          if (!state?.configured) return;
          e.preventDefault();
          dragCounterRef.current = 0;
          setDragActive(false);
          const files = Array.from(e.dataTransfer.files ?? []);
          if (files.length > 0) void uploadFiles(files);
        }}
      >
        {dragActive && (
          <div className="mb-4 flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-primary/8 px-4 py-5 text-sm font-medium text-primary">
            <UploadCloud size={18} />
            Drop files to upload into {currentFolderName}
          </div>
        )}

        {actionNotice && (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 size={15} />
            {actionNotice}
          </div>
        )}

        {uploadError && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {uploadError}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {state && !state.configured && (
          <div className="rounded-2xl border border-border/80 bg-muted/30 p-5">
            <p className="text-base font-semibold text-foreground">Drive integration not configured</p>
            <p className="mt-2 text-sm text-muted-foreground">{state.reason}</p>
          </div>
        )}

        {state?.configured && (
          <>
            <div className="manage-resources-header">
              <div className="manage-resources-title-group">
                <h2 className="manage-resources-title flex items-center gap-2.5">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.emerald.iconBg}`}>
                    <FolderOpen size={18} strokeWidth={1.8} />
                  </span>
                  Drive folder
                </h2>
                <p className="manage-resources-subtitle text-sm">
                  <span className="manage-resources-subtitle-name font-medium text-foreground">{currentFolderName}</span>
                  {state.files.length > 0 && (
                    <>
                      {' '}
                      · {folderStats.folders} folder{folderStats.folders === 1 ? '' : 's'} · {folderStats.files} file{folderStats.files === 1 ? '' : 's'}
                      {folderStats.totalBytes > 0 && ` · ${formatBytes(String(folderStats.totalBytes))}`}
                    </>
                  )}
                </p>
              </div>
              <AdminCardInfo title="Manage resources">
                <AdminInfoNote lead="This lists the live Google Drive folder, not the committed JSON datasets.">
                  What you see here is what Drive holds right now; what students see is whatever the last dataset build committed and deployed.
                </AdminInfoNote>
                <AdminInfoNote lead="Upload fills the folder you are currently in.">
                  Renames and deletes are applied to Drive immediately. Uploads need a real Google account with Editor access on the folder.
                </AdminInfoNote>
                <AdminInfoNote lead="Publishing is a second step.">
                  Run the GitHub Actions workflow after a change: it re-crawls this folder, regenerates the datasets, and commits them so the site updates once deployed.
                </AdminInfoNote>
              </AdminCardInfo>
            </div>

            {hasOAuth === false && (
              <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Uploads may fail: no real Google account is configured for Drive writes (only the
                  read-only service account). Set <span className="font-mono">oauth_client_id</span>,{' '}
                  <span className="font-mono">oauth_client_secret</span> and{' '}
                  <span className="font-mono">oauth_refresh_token</span> on the <span className="font-mono">drive_integration</span> row in Neon for an
                  account with Editor access to this folder.
                </p>
              </div>
            )}

            <div className="manage-resources-toolbar" role="toolbar" aria-label="Drive folder actions">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleFilesSelected(e)}
              />
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl border-emerald-500/25 bg-emerald-500/[0.05] text-emerald-700 hover:border-emerald-500/45 hover:bg-emerald-500/10 dark:text-emerald-300"
                onClick={openNewFolder}
                disabled={folderCreating}
                title={`Create a folder inside ${currentFolderName}`}
              >
                <FolderPlus size={14} />
                New folder
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-2xl border-indigo-500/25 bg-indigo-500/[0.05] text-indigo-700 hover:border-indigo-500/45 hover:bg-indigo-500/10 dark:text-indigo-300"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                title="Upload one or more files into the current folder"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <FilePlus2 size={14} />}
                {uploadLabel}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-2xl"
                onClick={() => void load(currentFolderId)}
                disabled={loading}
                title="Refresh folder"
                aria-label="Refresh folder"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
              </Button>
              {currentFolderUrl && (
                <a
                  href={currentFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="manage-resources-open-drive"
                  title="Open this folder in Google Drive"
                >
                  <ExternalLink size={14} />
                  Open in Drive
                </a>
              )}
            </div>

            {path.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 rounded-lg px-2 text-xs"
                  onClick={() => goToCrumb(path.length - 2)}
                  title="Go up one folder"
                >
                  <ArrowLeft size={12} />
                  Up
                </Button>
                <nav className="content-breadcrumb manage-resources-breadcrumb mb-0" aria-label="Breadcrumb">
                  <button type="button" onClick={() => goToCrumb(-1)} className={path.length === 0 ? 'crumb-current' : ''}>
                    Root
                  </button>
                  {path.map((crumb, i) => (
                    <span key={crumb.id} style={{ display: 'contents' }}>
                      <ChevronRight size={14} />
                      <button
                        type="button"
                        onClick={() => goToCrumb(i)}
                        className={i === path.length - 1 ? 'crumb-current' : ''}
                      >
                        {crumb.name}
                      </button>
                    </span>
                  ))}
                </nav>
              </div>
            )}

            {state.files.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="manage-resources-filter mb-0 min-w-[200px] flex-1">
                  <Search size={14} className="manage-resources-filter-icon" />
                  <input
                    type="text"
                    data-admin-search="true"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter this folder by name (/)"
                    aria-label="Filter files in this folder"
                  />
                  {filter && (
                    <button
                      type="button"
                      className="manage-resources-filter-clear"
                      onClick={() => setFilter('')}
                      aria-label="Clear filter"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by type">
                  {(
                    [
                      ['all', 'All'],
                      ['folders', 'Folders'],
                      ['pdf', 'PDFs'],
                      ['other', 'Other'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKindFilter(k)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        kindFilter === k
                          ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1" role="group" aria-label="Sort Drive items">
                  {(
                    [
                      ['name', 'Name'],
                      ['size', 'Size'],
                      ['modified', 'Date'],
                    ] as const
                  ).map(([col, lbl]) => {
                    const active = sortBy === col;
                    return (
                      <button
                        key={col}
                        type="button"
                        onClick={() => handleSortToggle(col)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'border-primary/40 bg-primary/10 text-primary'
                            : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        }`}
                        title={`Sort by ${lbl}`}
                      >
                        {lbl}
                        {active ? (
                          sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                        ) : (
                          <ArrowUpDown size={11} className="opacity-50" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {folderPending ? (
              <div
                className="content-list manage-resources-list"
                aria-busy="true"
                aria-label="Loading folder"
              >
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="content-row manage-resources-row manage-resources-row-ghost"
                    aria-hidden="true"
                  >
                    <span className="manage-resources-row-main">
                      <span className="manage-resources-ghost manage-resources-ghost-icon" />
                      <span
                        className="manage-resources-ghost"
                        style={{ width: `${[62, 44, 71, 38, 55, 48][i]}%` }}
                      />
                    </span>
                    <span
                      className="manage-resources-ghost manage-resources-row-meta"
                      style={{ width: 88, marginLeft: 'auto' }}
                    />
                    <span
                      className="manage-resources-ghost manage-resources-row-meta"
                      style={{ width: 52, marginLeft: 'auto' }}
                    />
                    <span
                      className="manage-resources-ghost manage-resources-row-meta"
                      style={{ width: 74, marginLeft: 'auto' }}
                    />
                    <span className="manage-resources-ghost" style={{ width: 56, marginLeft: 'auto' }} />
                  </div>
                ))}
              </div>
            ) : visibleFiles.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {query ? `No files match “${filter.trim()}” in this folder.` : 'This folder is empty.'}
              </p>
            ) : (
              <>
                {duplicateMd5Set.size > 0 && (
                  <div className="mb-2 flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                    <strong>Duplicate alert:</strong> {duplicateMd5Set.size} duplicate MD5 checksum{duplicateMd5Set.size === 1 ? '' : 's'} detected inside this folder.
                  </div>
                )}
                {selectedIds.size > 0 && (
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/35 bg-primary/8 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{selectedIds.size} selected</span>
                      <button
                        type="button"
                        onClick={() => setSelectedIds(new Set(visibleFiles.map((x) => x.id)))}
                        className="rounded-lg border border-border bg-background px-2 py-1 font-medium text-muted-foreground hover:text-foreground"
                      >
                        Select visible
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSelectedIds(new Set()); setBulkDeleteConfirm(false); }}
                        className="rounded-lg border border-border bg-background px-2 py-1 font-medium text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleBulkCopyLinks}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 font-medium text-foreground hover:border-primary/40"
                      >
                        <Copy size={12} /> Copy links
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkExportMd5}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 font-medium text-foreground hover:border-primary/40"
                      >
                        Export MD5 JSON
                      </button>
                      {!bulkDeleteConfirm ? (
                        <button
                          type="button"
                          onClick={() => setBulkDeleteConfirm(true)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                        >
                          <Trash2 size={12} /> Trash ({selectedIds.size})
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={bulkDeleting}
                            onClick={() => void handleBulkDelete()}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                          >
                            {bulkDeleting ? <Loader2 size={12} className="animate-spin" /> : 'Confirm trash'}
                          </button>
                          <button
                            type="button"
                            disabled={bulkDeleting}
                            onClick={() => setBulkDeleteConfirm(false)}
                            className="rounded-lg border border-border bg-background px-2 py-1 text-muted-foreground hover:text-foreground"
                          >
                            Cancel
                          </button>
                        </span>
                      )}
                    </div>
                  </div>
                )}
              <div key={path.map((p) => p.id).join('/')} className={`content-list manage-resources-list slide-${direction}`}>
                {visibleFiles.map((f) => {
                  const folder = isDriveFolder(f);
                  const Icon = folder ? Folder : FILE_KIND_ICON[getFileKind(f.name)];
                  const isRenaming = renamingId === f.id;
                  const isDupMd5 = !folder && Boolean(f.md5Checksum && duplicateMd5Set.has(f.md5Checksum));
                  const isChecked = selectedIds.has(f.id);
                  return (
                    <div
                      key={f.id}
                      className={`content-row manage-resources-row manage-resources-row-editable${isRenaming ? ' manage-resources-row-renaming' : ''}${isChecked ? ' bg-primary/5' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleRowSelected(f.id)}
                        aria-label={`Select ${f.name}`}
                        className="h-3.5 w-3.5 shrink-0 cursor-pointer justify-self-center accent-primary"
                      />
                      {isRenaming ? (
                        <span className="manage-resources-row-main">
                          <Icon size={18} strokeWidth={1.6} className="manage-resources-row-icon" />
                          <Input
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void confirmRename(f.id);
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            className="h-8"
                          />
                        </span>
                      ) : folder ? (
                        <button
                          type="button"
                          className="manage-resources-row-main manage-resources-row-open"
                          onClick={() => openFolder(f)}
                        >
                          <Icon size={18} strokeWidth={1.6} className="manage-resources-row-icon" />
                          <span className="content-row-title">{f.name}</span>
                        </button>
                      ) : f.webViewLink ? (
                        <a
                          href={f.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="manage-resources-row-main manage-resources-row-open"
                        >
                          <Icon size={18} strokeWidth={1.6} className="manage-resources-row-icon" />
                          <span className="content-row-title">{f.name}</span>
                          {isDupMd5 && (
                            <span
                              className="ml-2 shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300"
                              title="Another file in this folder has the exact same MD5 checksum"
                            >
                              Duplicate
                            </span>
                          )}
                        </a>
                      ) : (
                        <span className="manage-resources-row-main">
                          <Icon size={18} strokeWidth={1.6} className="manage-resources-row-icon" />
                          <span className="content-row-title">{f.name}</span>
                          {isDupMd5 && (
                            <span
                              className="ml-2 shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300"
                              title="Another file in this folder has the exact same MD5 checksum"
                            >
                              Duplicate
                            </span>
                          )}
                        </span>
                      )}

                      {!isRenaming && (
                        <>
                          <span className="manage-resources-row-meta flex justify-end">
                            {folder ? (
                              <span className="font-mono text-xs text-muted-foreground/60">—</span>
                            ) : (
                              <Md5CopyCell md5={f.md5Checksum} />
                            )}
                          </span>
                          <span className="content-row-meta manage-resources-row-meta font-mono tabular-nums">
                            {folder ? '—' : formatBytes(f.size)}
                          </span>
                          <span className="content-row-meta manage-resources-row-meta tabular-nums">
                            {f.modifiedTime ? formatDayLabel(f.modifiedTime) : '—'}
                          </span>
                        </>
                      )}

                      <span className="manage-resources-row-actions">
                        {isRenaming ? (
                          <>
                            <button
                              type="button"
                              className="manage-resources-icon-btn"
                              onClick={() => void confirmRename(f.id)}
                              disabled={renameSaving}
                              aria-label="Save name"
                            >
                              {renameSaving ? <Loader2 size={15} className="animate-spin" /> : '✓'}
                            </button>
                            <button
                              type="button"
                              className="manage-resources-icon-btn"
                              onClick={() => setRenamingId(null)}
                              disabled={renameSaving}
                              aria-label="Cancel rename"
                            >
                              <X size={15} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="manage-resources-icon-btn"
                              onClick={() => startRename(f)}
                              aria-label={`Rename ${f.name}`}
                              title="Rename"
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              type="button"
                              className="manage-resources-icon-btn manage-resources-icon-btn-danger"
                              onClick={() => setDeleteTarget(f)}
                              aria-label={`Delete ${f.name}`}
                              title="Delete"
                            >
                              <Trash2 size={15} />
                            </button>
                            {!folder && f.webViewLink && (
                              <button
                                type="button"
                                className="manage-resources-icon-btn"
                                onClick={() => handleCopyDriveLink(f)}
                                aria-label={`Copy Drive link for ${f.name}`}
                                title={copiedLinkId === f.id ? 'Copied Drive link' : 'Copy Drive link'}
                              >
                                {copiedLinkId === f.id ? (
                                  <Check size={15} className="text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Copy size={15} />
                                )}
                              </button>
                            )}
                            {!folder && f.webViewLink && (
                              <a
                                href={f.webViewLink}
                                target="_blank"
                                rel="noreferrer"
                                className="manage-resources-icon-btn"
                                aria-label={`Open ${f.name}`}
                                title="Open"
                              >
                                <ExternalLink size={15} />
                              </a>
                            )}
                            {folder && (
                              <button
                                type="button"
                                className="manage-resources-icon-btn"
                                onClick={() => openFolder(f)}
                                aria-label={`Open folder ${f.name}`}
                                title="Open"
                              >
                                <ChevronRight size={15} />
                              </button>
                            )}
                          </>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
              </>
            )}
            {renamingId && renameError && <p className="mt-3 text-sm text-destructive">{renameError}</p>}
          </>
        )}
      </div>

      {folderModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
            onClick={() => !folderCreating && setFolderModalOpen(false)}
            role="presentation"
          >
            <div
              className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="New folder"
            >
              <div className="border-b border-border bg-muted/50 px-6 py-5">
                <h3 className="flex items-center gap-2.5 text-lg font-semibold text-foreground">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.emerald.iconBg}`}>
                    <FolderPlus size={18} />
                  </span>
                  New folder
                </h3>
                <p className="mt-1 break-words text-xs text-muted-foreground">
                  Created inside <span className="font-semibold text-foreground">{currentFolderName}</span>
                </p>
              </div>
              <div className="p-6">
                <Input
                  autoFocus
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void confirmNewFolder();
                    if (e.key === 'Escape' && !folderCreating) setFolderModalOpen(false);
                  }}
                  placeholder="Folder name"
                  className="h-11 rounded-2xl text-sm"
                  aria-label="Folder name"
                />
                {folderError && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{folderError}</p>}
                <div className="mt-5 flex justify-end gap-2.5">
                  <Button
                    variant="outline"
                    className="rounded-2xl"
                    onClick={() => setFolderModalOpen(false)}
                    disabled={folderCreating}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="rounded-2xl bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-slate-950"
                    onClick={() => void confirmNewFolder()}
                    disabled={folderCreating}
                  >
                    {folderCreating ? 'Creating…' : 'Create folder'}
                  </Button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {deleteTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4"
            onClick={() => !deleting && setDeleteTarget(null)}
            role="presentation"
          >
            <div
              className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Confirm delete"
            >
              <div className="border-b border-border bg-muted/50 px-6 py-5">
                <h3 className="flex items-center gap-2.5 text-lg font-semibold text-foreground">
                  <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.rose.iconBg}`}>
                    <Trash2 size={18} />
                  </span>
                  Delete this file?
                </h3>
              </div>
              <div className="p-6">
                <p className="break-words text-sm leading-relaxed text-muted-foreground">
                  <span className="font-semibold text-foreground">{deleteTarget.name}</span> will be moved to the Drive trash. It stays recoverable there for 30 days.
                </p>
                {deleteError && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{deleteError}</p>}
                <div className="mt-5 flex justify-end gap-2.5">
                  <Button variant="outline" className="rounded-2xl" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                    Cancel
                  </Button>
                  <Button variant="destructive" className="rounded-2xl" onClick={() => void confirmDelete()} disabled={deleting}>
                    {deleting ? 'Deleting…' : 'Delete'}
                  </Button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </AdminPanel>
  );
}

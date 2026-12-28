import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Folder,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAdminSyncCatalog, scanAdminExtraDriveSource } from '@/lib/admin-server';
import {
  clearRootDirHandle,
  downloadManifestJson,
  loadRootDirHandle,
  pickSyncRootDirectory,
  queryDirPermission,
  requestDirPermission,
  startFolderSync,
  supportsDirectoryPicker,
  writeManifestToRoot,
  type FileSystemPermissionState,
  type SyncController,
  type SyncProgressSnapshot,
} from '@/lib/browser-folder-sync';
import {
  SYNC_MANIFEST_FILENAME,
  buildDriveFolderUrl,
  buildFolderTreeFromFiles,
  buildMd5Manifest,
  collectAllFolderPaths,
  computeMd5Audit,
  extractDriveFolderId,
  formatSpeed,
  getFolderSelectionState,
  loadPersistedSyncSettings,
  sanitizePathSegment,
  sanitizeRelativeFolderPath,
  savePersistedSyncSettings,
  selectFilesForSync,
  toggleFolderSubtree,
  type ExtraDriveSource,
  type SyncFileEntry,
  type SyncFolderNode,
} from '@/lib/resource-sync';
import { formatCompactBytes } from '@/lib/pdf-range-transport';
import { ADMIN_TONE_STYLES } from './admin-ui';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  return formatCompactBytes(bytes);
}

const SPEED_CAP_PRESETS: Array<{ label: string; bps: number }> = [
  { label: 'Unlimited', bps: 0 },
  { label: '256 KB/s', bps: 256 * 1024 },
  { label: '512 KB/s', bps: 512 * 1024 },
  { label: '1 MB/s', bps: 1024 * 1024 },
  { label: '2 MB/s', bps: 2 * 1024 * 1024 },
  { label: '5 MB/s', bps: 5 * 1024 * 1024 },
  { label: '10 MB/s', bps: 10 * 1024 * 1024 },
];

function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function CollapsibleSection({
  id,
  title,
  description,
  icon,
  badge,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/80 bg-background/60">
      <button
        type="button"
        id={`${id}-toggle`}
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-muted/70 text-foreground/85">
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground sm:text-[15px]">{title}</span>
              {badge}
            </div>
            {description && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{description}</p>
            )}
          </div>
        </div>
        <span className="shrink-0 text-muted-foreground">
          {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
        </span>
      </button>
      {open && (
        <div id={`${id}-body`} className="border-t border-border/70 px-4 py-4 sm:px-5">
          {children}
        </div>
      )}
    </div>
  );
}

function FolderTreeCheckbox({
  state,
  label,
  onChange,
}: {
  state: 'checked' | 'unchecked' | 'indeterminate';
  label: string;
  onChange: (nextChecked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = state === 'indeterminate';
    }
  }, [state]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === 'checked'}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={label}
      className="h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    />
  );
}

function FolderTreeBranch({
  node,
  depth,
  selectedPaths,
  expandedPaths,
  onToggleExpand,
  onToggleSelect,
}: {
  node: SyncFolderNode;
  depth: number;
  selectedPaths: ReadonlySet<string>;
  expandedPaths: ReadonlySet<string>;
  onToggleExpand: (path: string) => void;
  onToggleSelect: (node: SyncFolderNode, checked: boolean) => void;
}) {
  const selectionState = getFolderSelectionState(selectedPaths, node);
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedPaths.has(node.path);
  const missingMd5 = Math.max(0, node.fileCount - node.md5Count);

  return (
    <div>
      <div
        className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50"
        style={{ paddingLeft: `${Math.min(depth, 7) * 18 + 8}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggleExpand(node.path)}
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`}
            aria-expanded={isExpanded}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : (
          <span className="h-5 w-5 shrink-0" aria-hidden="true" />
        )}

        <FolderTreeCheckbox
          state={selectionState}
          label={`Select folder ${node.path}`}
          onChange={(checked) => onToggleSelect(node, checked)}
        />

        <button
          type="button"
          onClick={() => (hasChildren ? onToggleExpand(node.path) : onToggleSelect(node, selectionState !== 'checked'))}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {isExpanded && hasChildren ? (
            <FolderOpen size={15} className="shrink-0 text-primary" />
          ) : (
            <Folder size={15} className="shrink-0 text-muted-foreground" />
          )}
          <span className="truncate text-sm font-medium text-foreground">{node.name}</span>
        </button>

        <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
          {missingMd5 > 0 && (
            <span
              className="hidden rounded-full bg-amber-500/12 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300 sm:inline"
              title={`${missingMd5} file${missingMd5 === 1 ? '' : 's'} without MD5 checksum`}
            >
              {missingMd5} no MD5
            </span>
          )}
          <span>{node.fileCount}</span>
          <span className="hidden min-w-[58px] text-right sm:inline">{formatBytes(node.totalBytes)}</span>
        </div>
      </div>

      {hasChildren && isExpanded && (
        <div>
          {node.children.map((child) => (
            <FolderTreeBranch
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPaths={selectedPaths}
              expandedPaths={expandedPaths}
              onToggleExpand={onToggleExpand}
              onToggleSelect={onToggleSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function filterTreeByQuery(nodes: readonly SyncFolderNode[], query: string): SyncFolderNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];
  const out: SyncFolderNode[] = [];
  for (const node of nodes) {
    const selfMatches = node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q);
    if (selfMatches) {
      out.push(node);
      continue;
    }
    const matchingChildren = filterTreeByQuery(node.children, q);
    if (matchingChildren.length > 0) {
      out.push({ ...node, children: matchingChildren });
    }
  }
  return out;
}

export function SyncResourcesPanel({
  active = false,
  onStatusChange,
}: {
  active?: boolean;
  onStatusChange?: (status: { running: boolean; paused: boolean }) => void;
}) {
  const [catalogFiles, setCatalogFiles] = useState<SyncFileEntry[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [treeQuery, setTreeQuery] = useState('');

  const [workerCount, setWorkerCount] = useState(3);
  const [speedCapBps, setSpeedCapBps] = useState(0);
  const [customSpeedKbps, setCustomSpeedKbps] = useState('');
  const [dedupeByMd5, setDedupeByMd5] = useState(true);
  const [extraSources, setExtraSources] = useState<ExtraDriveSource[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const speedCapRef = useRef(0);
  speedCapRef.current = speedCapBps;

  // Persistent local storage folder handle (File System Access API + IndexedDB)
  const pickerSupported = useMemo(() => supportsDirectoryPicker(), []);
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [dirPermission, setDirPermission] = useState<FileSystemPermissionState>('prompt');
  const [dirError, setDirError] = useState<string | null>(null);

  // Collapsible sections
  const [openControls, setOpenControls] = useState(true);
  const [openMonitor, setOpenMonitor] = useState(true);
  const [openTree, setOpenTree] = useState(true);
  const [openExtra, setOpenExtra] = useState(false);
  const [openAudit, setOpenAudit] = useState(true);

  // Extra Drive source form
  const [extraUrl, setExtraUrl] = useState('');
  const [extraLabel, setExtraLabel] = useState('');
  const [extraTargetPath, setExtraTargetPath] = useState('');
  const [extraScanning, setExtraScanning] = useState(false);
  const [extraError, setExtraError] = useState<string | null>(null);
  const [extraNotice, setExtraNotice] = useState<string | null>(null);
  const [rescanningId, setRescanningId] = useState<string | null>(null);

  // MD5 audit panel state
  const [auditTab, setAuditTab] = useState<'duplicates' | 'missing' | 'manifest'>('duplicates');
  const [auditQuery, setAuditQuery] = useState('');
  const [missingLimit, setMissingLimit] = useState(50);
  const [copiedMd5, setCopiedMd5] = useState<string | null>(null);
  const [manifestNotice, setManifestNotice] = useState<string | null>(null);

  // Active sync state
  const controllerRef = useRef<SyncController | null>(null);
  const [progress, setProgress] = useState<SyncProgressSnapshot | null>(null);

  const isRunning = progress?.status === 'running';
  const isPaused = progress?.status === 'paused';
  const isActiveRun = isRunning || isPaused;

  useEffect(() => {
    onStatusChange?.({ running: isRunning, paused: isPaused });
  }, [isRunning, isPaused, onStatusChange]);

  // Load persisted settings + saved folder handle on mount
  useEffect(() => {
    const saved = loadPersistedSyncSettings();
    setSelectedPaths(new Set(saved.selectedFolderPaths));
    setWorkerCount(saved.workerCount);
    setSpeedCapBps(saved.speedCapBytesPerSec);
    setDedupeByMd5(saved.dedupeByMd5);
    setExtraSources(saved.extraSources);
    setLastSavedAt(saved.lastSavedAt);
    if (saved.extraSources.length > 0) setOpenExtra(true);

    if (supportsDirectoryPicker()) {
      void loadRootDirHandle().then(async (handle) => {
        if (!handle) return;
        setRootHandle(handle);
        const perm = await queryDirPermission(handle);
        setDirPermission(perm);
      });
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const res = await getAdminSyncCatalog({ data: {} });
      setCatalogFiles(res.files);
      setCatalogLoaded(true);
      const initialTree = buildFolderTreeFromFiles(res.files);
      setExpandedPaths((prev) => {
        if (prev.size > 0) return prev;
        const defaults = new Set<string>();
        for (const root of initialTree) defaults.add(root.path);
        return defaults;
      });
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Could not load resource catalog.');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active && !catalogLoaded && !catalogLoading) {
      void loadCatalog();
    }
  }, [active, catalogLoaded, catalogLoading, loadCatalog]);

  const allFiles = useMemo(() => {
    const extraFlat = extraSources.flatMap((s) => s.files);
    return [...catalogFiles, ...extraFlat];
  }, [catalogFiles, extraSources]);

  const fullTree = useMemo(() => buildFolderTreeFromFiles(allFiles), [allFiles]);
  const allFolderPaths = useMemo(() => collectAllFolderPaths(fullTree), [fullTree]);

  const visibleTree = useMemo(() => filterTreeByQuery(fullTree, treeQuery), [fullTree, treeQuery]);

  // Auto-expand branches while searching inside the tree
  const effectiveExpandedPaths = useMemo(() => {
    if (!treeQuery.trim()) return expandedPaths;
    return new Set(collectAllFolderPaths(visibleTree));
  }, [expandedPaths, treeQuery, visibleTree]);

  const syncSelection = useMemo(
    () =>
      selectFilesForSync({
        tree: fullTree,
        selectedFolderPaths: selectedPaths,
        extraSources,
        dedupeByMd5,
      }),
    [fullTree, selectedPaths, extraSources, dedupeByMd5],
  );

  const selectedBytes = useMemo(
    () => syncSelection.files.reduce((sum, f) => sum + (f.size && f.size > 0 ? f.size : 0), 0),
    [syncSelection.files],
  );

  const md5Audit = useMemo(() => computeMd5Audit(allFiles), [allFiles]);

  const manifestPreviewObj = useMemo(
    () =>
      buildMd5Manifest({
        files: syncSelection.files.length > 0 ? syncSelection.files : allFiles,
        rootFolderName: rootHandle?.name ?? 'LambdaPrep',
        extraSources,
      }),
    [syncSelection.files, allFiles, rootHandle?.name, extraSources],
  );

  const persistSettings = useCallback(
    (overrides?: Partial<{ selected: Set<string>; extras: ExtraDriveSource[]; workers: number; cap: number; dedupe: boolean }>) => {
      const nextSelected = overrides?.selected ?? selectedPaths;
      const nextExtras = overrides?.extras ?? extraSources;
      const nextWorkers = overrides?.workers ?? workerCount;
      const nextCap = overrides?.cap ?? speedCapBps;
      const nextDedupe = overrides?.dedupe ?? dedupeByMd5;
      const savedAt = new Date().toISOString();
      savePersistedSyncSettings({
        selectedFolderPaths: [...nextSelected],
        workerCount: nextWorkers,
        speedCapBytesPerSec: nextCap,
        dedupeByMd5: nextDedupe,
        extraSources: nextExtras,
        lastSavedAt: savedAt,
      });
      setLastSavedAt(savedAt);
    },
    [selectedPaths, extraSources, workerCount, speedCapBps, dedupeByMd5],
  );

  async function handleChooseFolder(): Promise<FileSystemDirectoryHandle | null> {
    setDirError(null);
    try {
      const handle = await pickSyncRootDirectory();
      setRootHandle(handle);
      setDirPermission('granted');
      return handle;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return null;
      setDirError(err instanceof Error ? err.message : 'Could not select local folder.');
      return null;
    }
  }

  async function handleGrantPermission(): Promise<boolean> {
    if (!rootHandle) return false;
    const perm = await requestDirPermission(rootHandle);
    setDirPermission(perm);
    if (perm !== 'granted') {
      setDirError('Write permission was denied. Choose a folder again to grant access.');
      return false;
    }
    setDirError(null);
    return true;
  }

  async function handleClearFolder() {
    await clearRootDirHandle();
    setRootHandle(null);
    setDirPermission('prompt');
  }

  function handleSaveOnly() {
    persistSettings();
    setSaveNotice(`Saved ${selectedPaths.size} selected folder${selectedPaths.size === 1 ? '' : 's'}.`);
    setTimeout(() => setSaveNotice(null), 3500);
  }

  async function handleSaveAndStartSync() {
    if (isActiveRun) return;
    persistSettings();
    setDirError(null);

    if (syncSelection.files.length === 0) {
      setDirError('Select at least one folder with downloadable files before starting sync.');
      setOpenTree(true);
      return;
    }

    let handle = rootHandle;
    if (!handle) {
      handle = await handleChooseFolder();
      if (!handle) return;
    } else if (dirPermission !== 'granted') {
      const ok = await handleGrantPermission();
      if (!ok) return;
    }

    setOpenMonitor(true);
    const { controller, done } = startFolderSync({
      rootHandle: handle,
      filesToSync: syncSelection.files,
      manifestFiles: allFiles,
      extraSources,
      workerCount,
      getSpeedCapBps: () => speedCapRef.current,
      onProgress: (snap) => setProgress(snap),
    });
    controllerRef.current = controller;
    await done;
    controllerRef.current = null;
  }

  async function handleWriteManifestNow() {
    setManifestNotice(null);
    if (!rootHandle) {
      downloadManifestJson(manifestPreviewObj);
      setManifestNotice(`Downloaded ${SYNC_MANIFEST_FILENAME}.`);
      return;
    }
    if (dirPermission !== 'granted') {
      const ok = await handleGrantPermission();
      if (!ok) return;
    }
    try {
      await writeManifestToRoot(rootHandle, manifestPreviewObj);
      setManifestNotice(`Wrote ${SYNC_MANIFEST_FILENAME} to "${rootHandle.name}".`);
    } catch (err) {
      setManifestNotice(
        `Write failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function handleAddExtraSource(e: React.FormEvent) {
    e.preventDefault();
    setExtraError(null);
    setExtraNotice(null);
    const folderId = extractDriveFolderId(extraUrl);
    if (!folderId) {
      setExtraError('Paste a valid Google Drive folder URL or folder ID.');
      return;
    }
    const label = extraLabel.trim() || `Extra Folder ${extraSources.length + 1}`;
    const targetSubfolderPath = extraTargetPath.trim()
      ? sanitizeRelativeFolderPath(extraTargetPath.trim())
      : `Extra Sources/${sanitizePathSegment(label, 'Extra Folder')}`;

    const sourceId = `extra-${Date.now()}`;
    setExtraScanning(true);
    try {
      const res = await scanAdminExtraDriveSource({
        data: { folderId, label, targetSubfolderPath, extraSourceId: sourceId },
      });
      if (!res.ok) {
        setExtraError(res.reason);
        return;
      }

      const existingIds = new Set(allFiles.map((f) => f.id));
      const existingMd5s = new Set(
        allFiles.map((f) => f.md5Checksum).filter((m): m is string => Boolean(m)),
      );
      let dupCount = 0;
      for (const f of res.files) {
        if (existingIds.has(f.id) || (f.md5Checksum && existingMd5s.has(f.md5Checksum))) {
          dupCount += 1;
        }
      }

      const newSource: ExtraDriveSource = {
        id: sourceId,
        label,
        driveInput: extraUrl.trim(),
        folderId,
        targetSubfolderPath,
        addedAt: new Date().toISOString(),
        lastScannedAt: new Date().toISOString(),
        files: res.files,
      };
      const nextExtras = [...extraSources, newSource];
      const nextSelected = new Set(selectedPaths);
      for (const f of res.files) nextSelected.add(f.folderPath);
      nextSelected.add(targetSubfolderPath);

      setExtraSources(nextExtras);
      setSelectedPaths(nextSelected);
      persistSettings({ extras: nextExtras, selected: nextSelected });
      setExtraUrl('');
      setExtraLabel('');
      setExtraTargetPath('');
      setExtraNotice(
        `Scanned ${res.files.length} files across ${res.foldersScanned} folder${res.foldersScanned === 1 ? '' : 's'}${
          dupCount > 0 ? ` (${dupCount} already in catalog — skipped on sync)` : ''
        }${res.truncated ? ' (capped at 5,000 files)' : ''}.`,
      );
    } catch (err) {
      setExtraError(err instanceof Error ? err.message : 'Could not scan Drive folder.');
    } finally {
      setExtraScanning(false);
    }
  }

  async function handleRescanExtra(src: ExtraDriveSource) {
    setRescanningId(src.id);
    setExtraError(null);
    setExtraNotice(null);
    try {
      const res = await scanAdminExtraDriveSource({
        data: {
          folderId: src.folderId,
          label: src.label,
          targetSubfolderPath: src.targetSubfolderPath,
          extraSourceId: src.id,
        },
      });
      if (!res.ok) {
        setExtraError(res.reason);
        return;
      }
      const nextExtras = extraSources.map((item) =>
        item.id === src.id
          ? { ...item, files: res.files, lastScannedAt: new Date().toISOString() }
          : item,
      );
      setExtraSources(nextExtras);
      persistSettings({ extras: nextExtras });
      setExtraNotice(`Rescanned "${src.label}": ${res.files.length} files found.`);
    } catch (err) {
      setExtraError(err instanceof Error ? err.message : 'Could not rescan folder.');
    } finally {
      setRescanningId(null);
    }
  }

  function handleRemoveExtra(id: string) {
    const nextExtras = extraSources.filter((s) => s.id !== id);
    setExtraSources(nextExtras);
    persistSettings({ extras: nextExtras });
  }

  function handleToggleExpand(path: string) {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function handleToggleSelectNode(node: SyncFolderNode, checked: boolean) {
    setSelectedPaths((prev) => toggleFolderSubtree(prev, node, checked));
  }

  function handleCopyMd5(md5: string) {
    void navigator.clipboard?.writeText(md5).then(() => {
      setCopiedMd5(md5);
      setTimeout(() => setCopiedMd5((cur) => (cur === md5 ? null : cur)), 1600);
    });
  }

  const filteredDuplicates = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return md5Audit.duplicateGroups;
    return md5Audit.duplicateGroups.filter(
      (g) =>
        g.md5.includes(q) ||
        g.files.some(
          (f) => f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q),
        ),
    );
  }, [md5Audit.duplicateGroups, auditQuery]);

  const filteredMissing = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return md5Audit.missingFiles;
    return md5Audit.missingFiles.filter(
      (f) => f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q),
    );
  }, [md5Audit.missingFiles, auditQuery]);

  const overallPct = useMemo(() => {
    if (!progress || progress.totalFiles === 0) return 0;
    return Math.min(100, Math.round((progress.processedFiles / progress.totalFiles) * 100));
  }, [progress]);

  const speedPresetMatch = SPEED_CAP_PRESETS.some((p) => p.bps === speedCapBps);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2.5 text-lg font-semibold text-foreground sm:text-xl">
            <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
              <HardDrive size={18} strokeWidth={1.8} />
            </span>
            Sync resources
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Mirror selected resource folders straight to a local disk folder and generate{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{SYNC_MANIFEST_FILENAME}</code>{' '}
            at the root.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadCatalog()}
            disabled={catalogLoading}
          >
            {catalogLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Refresh catalog
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => downloadManifestJson(manifestPreviewObj)}
          >
            <FileJson size={14} />
            Download {SYNC_MANIFEST_FILENAME}
          </Button>
        </div>
      </div>

      {catalogError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {catalogError}
        </div>
      )}

      {/* 1. Storage & Sync Controls */}
      <CollapsibleSection
        id="sync-controls"
        title="Storage & Sync Controls"
        description={
          rootHandle
            ? `Target folder: ${rootHandle.name} (${dirPermission === 'granted' ? 'write access ready' : 'permission needed'})`
            : 'Choose a persistent disk folder, worker count, and speed cap'
        }
        icon={<HardDrive size={16} />}
        badge={
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {workerCount} worker{workerCount === 1 ? '' : 's'}
          </span>
        }
        open={openControls}
        onToggle={() => setOpenControls((v) => !v)}
      >
        <div className="space-y-4">
          {!pickerSupported && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              Your browser does not expose the File System Access API (`showDirectoryPicker`). Use desktop
              Chrome, Edge, or Brave to write folders directly to disk. Folder selection, extra Drive links, MD5
              audit, and downloading <code className="font-mono">{SYNC_MANIFEST_FILENAME}</code> still work here.
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Local Disk / Folder Storage */}
            <div className="rounded-xl border border-border/70 bg-card p-3.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Local destination folder
              </p>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {rootHandle ? rootHandle.name : 'No folder chosen yet'}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {rootHandle
                      ? dirPermission === 'granted'
                        ? 'Persistent handle saved in browser storage.'
                        : 'Browser needs permission to resume writing here.'
                      : 'Pick any drive and folder on your computer.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {rootHandle && dirPermission !== 'granted' && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => void handleGrantPermission()}>
                      Grant access
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!pickerSupported || isActiveRun}
                    onClick={() => void handleChooseFolder()}
                  >
                    <FolderOpen size={14} />
                    {rootHandle ? 'Change folder' : 'Choose folder'}
                  </Button>
                  {rootHandle && !isActiveRun && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleClearFolder()}
                      aria-label="Clear selected local folder"
                    >
                      <Trash2 size={14} />
                    </Button>
                  )}
                </div>
              </div>
              {dirError && (
                <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{dirError}</p>
              )}
            </div>

            {/* Parallel workers & speed cap */}
            <div className="rounded-xl border border-border/70 bg-card p-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sync-workers-select" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Parallel workers
                  </label>
                  <select
                    id="sync-workers-select"
                    value={workerCount}
                    disabled={isActiveRun}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setWorkerCount(next);
                      persistSettings({ workers: next });
                    }}
                    className="mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    {[1, 2, 3, 4, 5, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} parallel worker{n === 1 ? '' : 's'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="sync-speed-cap" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Speed cap (live)
                  </label>
                  <select
                    id="sync-speed-cap"
                    value={speedPresetMatch ? String(speedCapBps) : 'custom'}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === 'custom') return;
                      const next = Number(raw);
                      setSpeedCapBps(next);
                      setCustomSpeedKbps('');
                      persistSettings({ cap: next });
                    }}
                    className="mt-1.5 h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    {SPEED_CAP_PRESETS.map((preset) => (
                      <option key={preset.bps} value={String(preset.bps)}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="custom">Custom KB/s…</option>
                  </select>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={dedupeByMd5}
                    onChange={(e) => {
                      setDedupeByMd5(e.target.checked);
                      persistSettings({ dedupe: e.target.checked });
                    }}
                    className="h-4 w-4 rounded border-border accent-primary"
                  />
                  Skip duplicate MD5s (avoid shortcut copies)
                </label>

                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    step={64}
                    placeholder="Custom KB/s"
                    aria-label="Custom speed cap in kilobytes per second"
                    value={customSpeedKbps}
                    onChange={(e) => {
                      setCustomSpeedKbps(e.target.value);
                      const kbps = Number(e.target.value);
                      if (Number.isFinite(kbps) && kbps >= 0) {
                        const next = Math.trunc(kbps * 1024);
                        setSpeedCapBps(next);
                        persistSettings({ cap: next });
                      }
                    }}
                    className="h-8 w-28 text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Primary actions bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-4 py-3">
            <div className="text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{syncSelection.files.length}</span> files selected (
              {formatBytes(selectedBytes)})
              {syncSelection.skippedDuplicateIds + syncSelection.skippedDuplicateMd5 > 0 && (
                <span>
                  {' '}
                  · {syncSelection.skippedDuplicateIds + syncSelection.skippedDuplicateMd5} duplicates skipped
                </span>
              )}
              {lastSavedAt && (
                <span className="ml-2">
                  · Saved {new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
              {saveNotice && (
                <span className="ml-2 font-medium text-emerald-700 dark:text-emerald-300">{saveNotice}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={handleSaveOnly}>
                Save selection
              </Button>
              {!isActiveRun ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={!pickerSupported || catalogLoading}
                  onClick={() => void handleSaveAndStartSync()}
                >
                  <Play size={14} />
                  Save & Start Sync
                </Button>
              ) : (
                <>
                  {isRunning ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => controllerRef.current?.pause()}
                    >
                      <Pause size={14} />
                      Pause
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => controllerRef.current?.resume()}
                    >
                      <Play size={14} />
                      Resume
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => controllerRef.current?.cancel()}
                  >
                    <Square size={14} />
                    Stop
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* 2. Live Monitor & Workers */}
      <CollapsibleSection
        id="sync-monitor"
        title="Live Monitor & Workers"
        description={
          progress
            ? `${progress.processedFiles}/${progress.totalFiles} processed · ${formatSpeed(progress.aggregateSpeedBps)}`
            : 'Start a sync to watch parallel worker progress, speed, and ETA'
        }
        icon={
          isRunning ? (
            <Loader2 size={16} className="animate-spin text-primary" />
          ) : (
            <CheckCircle2 size={16} />
          )
        }
        badge={
          progress && (
            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-xs font-semibold capitalize text-primary">
              {progress.status}
            </span>
          )
        }
        open={openMonitor}
        onToggle={() => setOpenMonitor((v) => !v)}
      >
        {!progress ? (
          <p className="text-sm text-muted-foreground">
            No active sync session yet. Pick folders below, choose a local destination folder, and click{' '}
            <strong className="text-foreground">Save & Start Sync</strong>.
          </p>
        ) : (
          <div className="space-y-4">
            {/* Overall summary */}
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  {overallPct}% · {progress.processedFiles}/{progress.totalFiles} files
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {formatBytes(progress.bytesTransferred)} / {formatBytes(progress.totalBytesKnown)} ·{' '}
                  {formatSpeed(progress.aggregateSpeedBps)} · ETA {formatEta(progress.etaSeconds)}
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${overallPct}%` }}
                />
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Downloaded</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {progress.downloadedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Skipped (unchanged)</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {progress.skippedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Failed</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {progress.failedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">{SYNC_MANIFEST_FILENAME}</span>
                  <p className="mt-0.5 truncate text-xs font-semibold text-foreground">
                    {progress.manifestWrittenAt
                      ? `Updated ${new Date(progress.manifestWrittenAt).toLocaleTimeString([], { hour12: false })}`
                      : 'Pending write'}
                  </p>
                </div>
              </div>
            </div>

            {/* Per-worker cards */}
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {progress.workers.map((worker) => {
                const pct =
                  worker.bytesTotal && worker.bytesTotal > 0
                    ? Math.min(100, Math.round((worker.bytesDone / worker.bytesTotal) * 100))
                    : worker.status === 'done'
                      ? 100
                      : 0;
                return (
                  <div
                    key={worker.id}
                    className="rounded-xl border border-border/70 bg-card p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">Worker {worker.id}</span>
                      <span className="capitalize text-muted-foreground">{worker.status}</span>
                    </div>
                    <p className="mt-1 truncate text-foreground/90" title={worker.relativePath ?? undefined}>
                      {worker.fileName ?? 'Waiting for next file'}
                    </p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full transition-[width] duration-150 ${
                          worker.status === 'error' ? 'bg-rose-500' : 'bg-primary'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
                      <span>
                        {formatBytes(worker.bytesDone)}
                        {worker.bytesTotal ? ` / ${formatBytes(worker.bytesTotal)}` : ''}
                      </span>
                      <span>{worker.speedBps > 0 ? formatSpeed(worker.speedBps) : '—'}</span>
                    </div>
                    {worker.error && (
                      <p className="mt-1 truncate text-[11px] text-rose-600 dark:text-rose-400">
                        {worker.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Compact activity log */}
            {progress.recentLog.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-xl border border-border/70 bg-muted/20 p-2.5 font-mono text-[11px]">
                {progress.recentLog.map((item, idx) => (
                  <div
                    key={`${item.ts}-${idx}`}
                    className={`truncate py-0.5 ${
                      item.level === 'error'
                        ? 'text-rose-600 dark:text-rose-400'
                        : item.level === 'ok'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-muted-foreground'
                    }`}
                  >
                    <span className="mr-2 opacity-65">{item.ts}</span>
                    {item.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CollapsibleSection>

      {/* 3. Select Folders to Sync (Tree View) */}
      <CollapsibleSection
        id="sync-folder-tree"
        title="Select Folders to Sync"
        description={`${allFolderPaths.length} folders available · every folder and subfolder is individually selectable`}
        icon={<FolderOpen size={16} />}
        badge={
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-foreground">
            {selectedPaths.size} selected
          </span>
        }
        open={openTree}
        onToggle={() => setOpenTree((v) => !v)}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={treeQuery}
                onChange={(e) => setTreeQuery(e.target.value)}
                placeholder="Search folders, classes, subjects…"
                aria-label="Search sync folders"
                className="h-9 pl-8 text-sm"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedPaths(new Set(allFolderPaths))}
              disabled={allFolderPaths.length === 0}
            >
              Select all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedPaths(new Set())}
              disabled={selectedPaths.size === 0}
            >
              Clear
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setExpandedPaths(new Set(allFolderPaths))}
            >
              Expand all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setExpandedPaths(new Set())}
            >
              Collapse all
            </Button>
          </div>

          <div className="max-h-[420px] overflow-y-auto rounded-xl border border-border/70 bg-card p-2">
            {catalogLoading && !catalogLoaded ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 size={16} className="animate-spin" />
                Loading folder tree…
              </div>
            ) : visibleTree.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {treeQuery.trim() ? 'No folders match that search.' : 'No folders loaded yet.'}
              </p>
            ) : (
              visibleTree.map((root) => (
                <FolderTreeBranch
                  key={root.path}
                  node={root}
                  depth={0}
                  selectedPaths={selectedPaths}
                  expandedPaths={effectiveExpandedPaths}
                  onToggleExpand={handleToggleExpand}
                  onToggleSelect={handleToggleSelectNode}
                />
              ))
            )}
          </div>
        </div>
      </CollapsibleSection>

      {/* 4. Extra Drive Subfolder Links */}
      <CollapsibleSection
        id="sync-extra-links"
        title="Extra Drive Subfolder Links"
        description="Sync shared folders or shortcuts into local subfolders without duplicating existing files"
        icon={<Link2 size={16} />}
        badge={
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-foreground">
            {extraSources.length}
          </span>
        }
        open={openExtra}
        onToggle={() => setOpenExtra((v) => !v)}
      >
        <div className="space-y-4">
          <form onSubmit={(e) => void handleAddExtraSource(e)} className="grid gap-3 rounded-xl border border-border/70 bg-card p-3.5 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <label htmlFor="extra-drive-url" className="text-xs font-semibold text-foreground">
                Google Drive folder URL or ID
              </label>
              <Input
                id="extra-drive-url"
                value={extraUrl}
                onChange={(e) => setExtraUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="mt-1 h-9 text-sm"
              />
            </div>
            <div>
              <label htmlFor="extra-drive-label" className="text-xs font-semibold text-foreground">
                Label
              </label>
              <Input
                id="extra-drive-label"
                value={extraLabel}
                onChange={(e) => setExtraLabel(e.target.value)}
                placeholder="e.g. Biology Shortcuts"
                className="mt-1 h-9 text-sm"
              />
            </div>
            <div>
              <label htmlFor="extra-drive-target" className="text-xs font-semibold text-foreground">
                Target subfolder path
              </label>
              <Input
                id="extra-drive-target"
                value={extraTargetPath}
                onChange={(e) => setExtraTargetPath(e.target.value)}
                placeholder="e.g. Community Resources/ICSE Class 10/Biology/Extra"
                className="mt-1 h-9 text-sm"
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" size="sm" disabled={extraScanning} className="w-full sm:w-auto">
                {extraScanning ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                Scan & Add folder
              </Button>
            </div>
          </form>

          {extraError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {extraError}
            </div>
          )}
          {extraNotice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
              {extraNotice}
            </div>
          )}

          {extraSources.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No extra Drive links added yet. Any shortcut or shared folder you add here is scanned recursively,
              merged into the folder tree above, and deduplicated by Drive ID and MD5 checksum.
            </p>
          ) : (
            <div className="space-y-2">
              {extraSources.map((src) => (
                <div
                  key={src.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">{src.label}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                        {src.files.length} files
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                      → {src.targetSubfolderPath}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={buildDriveFolderUrl(src.folderId)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <ExternalLink size={12} />
                      Open
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={rescanningId === src.id}
                      onClick={() => void handleRescanExtra(src)}
                    >
                      {rescanningId === src.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      Rescan
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${src.label}`}
                      onClick={() => handleRemoveExtra(src.id)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* 5. MD5 Health & Duplicate Checker */}
      <CollapsibleSection
        id="sync-md5-audit"
        title="MD5 Health & Duplicate Checker"
        description={`${md5Audit.coveragePct}% MD5 coverage · ${md5Audit.missingMd5} missing · ${md5Audit.duplicateGroups.length} duplicate groups`}
        icon={
          md5Audit.missingMd5 > 0 || md5Audit.duplicateGroups.length > 0 ? (
            <ShieldAlert size={16} className="text-amber-600 dark:text-amber-400" />
          ) : (
            <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400" />
          )
        }
        badge={
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-foreground">
            {md5Audit.coveragePct}%
          </span>
        }
        open={openAudit}
        onToggle={() => setOpenAudit((v) => !v)}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div className="rounded-xl border border-border/70 bg-card px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">Total files</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-foreground">
                {md5Audit.totalFiles.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-border/70 bg-card px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">With MD5</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                {md5Audit.withMd5.toLocaleString()}
              </p>
              <p className="text-[11px] text-muted-foreground">{md5Audit.coveragePct}% of binary</p>
            </div>
            <div className="rounded-xl border border-border/70 bg-card px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">Missing MD5</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {md5Audit.missingMd5.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-border/70 bg-card px-3 py-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">Google Docs</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-foreground">
                {md5Audit.skippedGoogleApps.toLocaleString()}
              </p>
              <p className="text-[11px] text-muted-foreground">No binary hash</p>
            </div>
            <div className="col-span-2 rounded-xl border border-border/70 bg-card px-3 py-2.5 sm:col-span-1">
              <p className="text-[11px] font-medium text-muted-foreground">Duplicate MD5s</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {md5Audit.duplicateGroups.length.toLocaleString()}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {md5Audit.duplicateExtraCopies} extra · {formatBytes(md5Audit.wastedBytes)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="MD5 audit views">
              <button
                type="button"
                role="tab"
                aria-selected={auditTab === 'duplicates'}
                onClick={() => setAuditTab('duplicates')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  auditTab === 'duplicates'
                    ? 'border-primary/40 bg-primary/12 text-primary'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                Duplicates ({md5Audit.duplicateGroups.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={auditTab === 'missing'}
                onClick={() => setAuditTab('missing')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  auditTab === 'missing'
                    ? 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                Missing MD5 ({md5Audit.missingMd5})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={auditTab === 'manifest'}
                onClick={() => setAuditTab('manifest')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  auditTab === 'manifest'
                    ? 'border-primary/40 bg-primary/12 text-primary'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                {SYNC_MANIFEST_FILENAME}
              </button>
            </div>

            {auditTab !== 'manifest' && (
              <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  placeholder="Filter by filename, path, or MD5…"
                  aria-label="Filter MD5 audit results"
                  className="h-8 pl-8 text-xs"
                />
              </div>
            )}
          </div>

          {auditTab === 'duplicates' && (
            <div className="max-h-[360px] space-y-2.5 overflow-y-auto pr-1">
              {filteredDuplicates.length === 0 ? (
                <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-card p-4 text-sm text-muted-foreground">
                  <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400" />
                  No duplicate MD5 checksums found.
                </div>
              ) : (
                filteredDuplicates.slice(0, 100).map((group) => (
                  <div key={group.md5} className="rounded-xl border border-border/70 bg-card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyMd5(group.md5)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-2 py-1 font-mono text-[11px] font-medium text-foreground hover:bg-muted/80"
                        title="Copy MD5 checksum"
                      >
                        {copiedMd5 === group.md5 ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        {group.md5}
                      </button>
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        {group.files.length} copies · {formatBytes(group.wastedBytes)} extra
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1">
                      {group.files.map((f) => (
                        <li
                          key={`${group.md5}-${f.relativePath}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate font-mono text-[11px] text-foreground/90" title={f.relativePath}>
                            {f.relativePath}
                          </span>
                          <a
                            href={f.driveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="shrink-0 text-[11px] font-medium text-primary hover:underline"
                          >
                            Drive
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
              {filteredDuplicates.length > 100 && (
                <p className="text-center text-xs text-muted-foreground">
                  Showing first 100 of {filteredDuplicates.length} duplicate groups.
                </p>
              )}
            </div>
          )}

          {auditTab === 'missing' && (
            <div className="space-y-2">
              <div className="max-h-[360px] overflow-y-auto rounded-xl border border-border/70 bg-card">
                {filteredMissing.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground">Every binary file has an MD5 checksum.</p>
                ) : (
                  <div className="divide-y divide-border/60">
                    {filteredMissing.slice(0, missingLimit).map((file) => (
                      <div
                        key={`${file.id}-${file.relativePath}`}
                        className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 truncate font-medium text-foreground">
                            <AlertTriangle size={12} className="shrink-0 text-amber-500" />
                            {file.name}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            {file.relativePath}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="hidden sm:inline">{file.size ? formatBytes(file.size) : 'No size'}</span>
                          <a
                            href={file.driveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-primary hover:underline"
                          >
                            Drive
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {filteredMissing.length > missingLimit && (
                <div className="text-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setMissingLimit((n) => n + 100)}
                  >
                    Show more ({filteredMissing.length - missingLimit} remaining)
                  </Button>
                </div>
              )}
            </div>
          )}

          {auditTab === 'manifest' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Includes <strong className="text-foreground">{manifestPreviewObj.files.length}</strong> entries
                  with filename, relative path, MD5, size, created/modified timestamps, and Google Drive links.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => downloadManifestJson(manifestPreviewObj)}
                  >
                    <Download size={14} />
                    Download JSON
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleWriteManifestNow()}
                  >
                    <FileJson size={14} />
                    {rootHandle ? 'Write to root folder' : 'Save JSON'}
                  </Button>
                </div>
              </div>
              {manifestNotice && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{manifestNotice}</p>
              )}
              <pre className="max-h-72 overflow-auto rounded-xl border border-border/70 bg-muted/30 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                {JSON.stringify(
                  {
                    ...manifestPreviewObj,
                    files: manifestPreviewObj.files.slice(0, 5),
                  },
                  null,
                  2,
                )}
              </pre>
            </div>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );
}

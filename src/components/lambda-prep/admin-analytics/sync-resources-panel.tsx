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
  FileCheck2,
  FileDiff,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  getAdminDriveSyncRoot,
  listAdminDriveSyncChildren,
  scanAdminExtraDriveSource,
} from '@/lib/admin-server';
import {
  clearRootDirHandle,
  downloadJsonFile,
  downloadManifestJson,
  downloadTextFile,
  listTopLevelDirNames,
  loadRootDirHandle,
  pickSyncRootDirectory,
  queryDirPermission,
  requestDirPermission,
  scanLocalFolderMd5s,
  startFolderSync,
  supportsDirectoryPicker,
  writeManifestToRoot,
  writeTextFileInSubdir,
  type FileSystemPermissionState,
  type LocalScanProgress,
  type SyncController,
  type SyncProgressSnapshot,
} from '@/lib/browser-folder-sync';
import {
  LOCAL_MD5_FILENAME,
  SYNC_LOG_FILENAME,
  computeCrossSyncDiff,
  formatSyncLogText,
  remapRelativeFolderForBase,
  resolveLambdaPrepBase,
  type CrossSyncDiffReport,
  type LocalMd5Inventory,
} from '@/lib/cross-sync';
import {
  SYNC_MANIFEST_FILENAME,
  applyLiveChildrenToDriveNode,
  buildDriveFolderUrl,
  buildFolderTreeFromFiles,
  buildMd5Manifest,
  collectAllFolderPaths,
  collectLiveDriveFiles,
  collectUnloadedLiveDriveFolderIds,
  computeMd5Audit,
  createRootLiveDriveNode,
  extractDriveFolderId,
  findLiveDriveNode,
  formatSpeed,
  getFolderSelectionState,
  liveDriveNodeToSyncFolderNode,
  loadPersistedSyncSettings,
  sanitizePathSegment,
  sanitizeRelativeFolderPath,
  savePersistedSyncSettings,
  selectFilesForSync,
  setLiveDriveNodeStatus,
  toggleFolderSubtree,
  type ExtraDriveSource,
  type LiveDriveFolderNode,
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

function LiveDriveTreeBranch({
  node,
  depth,
  selectedPaths,
  expandedPaths,
  onToggleExpand,
  onToggleSelect,
  onRefreshFolder,
  onScanSubtree,
  scanning,
}: {
  node: LiveDriveFolderNode;
  depth: number;
  selectedPaths: ReadonlySet<string>;
  expandedPaths: ReadonlySet<string>;
  onToggleExpand: (node: LiveDriveFolderNode) => void;
  onToggleSelect: (node: LiveDriveFolderNode, checked: boolean) => void;
  onRefreshFolder: (node: LiveDriveFolderNode) => void;
  onScanSubtree: (node: LiveDriveFolderNode) => void;
  scanning: boolean;
}) {
  const syncNode = useMemo(() => liveDriveNodeToSyncFolderNode(node), [node]);
  const selectionState = getFolderSelectionState(selectedPaths, syncNode);
  const canExpand = !node.loaded || node.children.length > 0 || node.files.length > 0;
  const isExpanded = expandedPaths.has(node.path);
  const missingMd5 = Math.max(0, node.fileCount - node.md5Count);

  return (
    <div>
      <div
        className="group flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50"
        style={{ paddingLeft: `${Math.min(depth, 8) * 18 + 8}px` }}
      >
        {canExpand ? (
          <button
            type="button"
            onClick={() => onToggleExpand(node)}
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`}
            aria-expanded={isExpanded}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {node.loading ? (
              <Loader2 size={13} className="animate-spin text-primary" />
            ) : isExpanded ? (
              <ChevronDown size={14} />
            ) : (
              <ChevronRight size={14} />
            )}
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
          onClick={() => (canExpand ? onToggleExpand(node) : onToggleSelect(node, selectionState !== 'checked'))}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {isExpanded && canExpand ? (
            <FolderOpen size={15} className="shrink-0 text-primary" />
          ) : (
            <Folder size={15} className="shrink-0 text-muted-foreground" />
          )}
          <span className="truncate text-sm font-medium text-foreground" title={node.name}>
            {node.name}
          </span>
          {node.isRoot && (
            <span className="hidden rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 sm:inline">
              Live Drive
            </span>
          )}
          {!node.loaded && !node.loading && (
            <span className="hidden rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
              Click to load
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground">
          {!node.fullyLoaded && node.loaded && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => onScanSubtree(node)}
              title="Recursively scan all subfolders inside this folder from Google Drive"
              className="hidden rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50 sm:inline-flex"
            >
              Scan subtree
            </button>
          )}
          {missingMd5 > 0 && (
            <span
              className="hidden rounded-full bg-amber-500/12 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300 sm:inline"
              title={`${missingMd5} file${missingMd5 === 1 ? '' : 's'} without MD5 checksum`}
            >
              {missingMd5} no MD5
            </span>
          )}
          <span title={node.loaded ? 'Loaded files' : 'Not fetched yet'}>
            {node.loaded || node.fileCount > 0 ? node.fileCount : '—'}
          </span>
          <span className="hidden min-w-[58px] text-right sm:inline">
            {node.loaded || node.totalBytes > 0 ? formatBytes(node.totalBytes) : '—'}
          </span>
          <button
            type="button"
            onClick={() => onRefreshFolder(node)}
            disabled={node.loading}
            aria-label={`Refresh ${node.name} from Google Drive`}
            title="Refresh this folder live from Google Drive"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground opacity-60 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 disabled:opacity-40"
          >
            <RefreshCw size={12} className={node.loading ? 'animate-spin' : undefined} />
          </button>
          <a
            href={buildDriveFolderUrl(node.folderId)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${node.name} in Google Drive`}
            title="Open in Google Drive"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground opacity-60 transition-opacity hover:bg-muted hover:text-primary group-hover:opacity-100"
          >
            <ExternalLink size={12} />
          </a>
        </div>
      </div>

      {node.error && (
        <div
          className="flex items-center justify-between gap-2 py-1 pr-3 text-xs text-rose-600 dark:text-rose-400"
          style={{ paddingLeft: `${Math.min(depth + 1, 8) * 18 + 20}px` }}
        >
          <span className="truncate">{node.error}</span>
          <button
            type="button"
            onClick={() => onRefreshFolder(node)}
            className="shrink-0 font-semibold hover:underline"
          >
            Retry
          </button>
        </div>
      )}

      {isExpanded && node.loaded && (
        <div>
          {node.children.map((child) => (
            <LiveDriveTreeBranch
              key={child.folderId}
              node={child}
              depth={depth + 1}
              selectedPaths={selectedPaths}
              expandedPaths={expandedPaths}
              onToggleExpand={onToggleExpand}
              onToggleSelect={onToggleSelect}
              onRefreshFolder={onRefreshFolder}
              onScanSubtree={onScanSubtree}
              scanning={scanning}
            />
          ))}

          {node.files.map((file) => (
            <div
              key={file.id}
              className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/35"
              style={{ paddingLeft: `${Math.min(depth + 1, 8) * 18 + 28}px` }}
            >
              <FileText size={13} className="shrink-0 text-muted-foreground/80" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-foreground/85" title={file.name}>
                {file.name}
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                {file.size ? formatBytes(file.size) : '—'}
              </span>
              {file.md5Checksum ? (
                <span className="hidden rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300 sm:inline">
                  MD5
                </span>
              ) : (
                <span className="hidden rounded bg-amber-500/12 px-1.5 py-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-300 sm:inline">
                  No MD5
                </span>
              )}
              <a
                href={file.driveUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${file.name} in Google Drive`}
                title="Open file in Google Drive"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground/70 hover:text-primary"
              >
                <ExternalLink size={11} />
              </a>
            </div>
          ))}

          {node.children.length === 0 && node.files.length === 0 && (
            <p
              className="py-1 text-xs italic text-muted-foreground"
              style={{ paddingLeft: `${Math.min(depth + 1, 8) * 18 + 28}px` }}
            >
              Empty folder on Google Drive
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ExtraFolderTreeBranch({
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
          <span className="hidden rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
            Extra
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
          {missingMd5 > 0 && (
            <span className="hidden rounded-full bg-amber-500/12 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300 sm:inline">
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
            <ExtraFolderTreeBranch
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

function filterLiveTreeByQuery(node: LiveDriveFolderNode, query: string): LiveDriveFolderNode | null {
  const q = query.trim().toLowerCase();
  if (!q) return node;
  if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) {
    return node;
  }
  const matchingFiles = node.files.filter((f) => f.name.toLowerCase().includes(q));
  const matchingChildren = node.children
    .map((child) => filterLiveTreeByQuery(child, q))
    .filter((child): child is LiveDriveFolderNode => child !== null);
  if (matchingChildren.length === 0 && matchingFiles.length === 0) return null;
  return {
    ...node,
    files: matchingFiles,
    children: matchingChildren,
  };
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

function collectLiveFolderPaths(node: LiveDriveFolderNode | null): string[] {
  if (!node) return [];
  const out: string[] = [];
  const walk = (n: LiveDriveFolderNode) => {
    out.push(n.path);
    for (const c of n.children) walk(c);
  };
  walk(node);
  return out;
}

export function SyncResourcesPanel({
  active = false,
  onStatusChange,
}: {
  active?: boolean;
  onStatusChange?: (status: { running: boolean; paused: boolean }) => void;
}) {
  const [driveRoot, setDriveRoot] = useState<LiveDriveFolderNode | null>(null);
  const driveRootRef = useRef<LiveDriveFolderNode | null>(null);
  driveRootRef.current = driveRoot;

  const [rootFolderUrl, setRootFolderUrl] = useState<string | null>(null);
  const [driveAuthMode, setDriveAuthMode] = useState<'oauth' | 'service-account' | null>(null);
  const [driveLoaded, setDriveLoaded] = useState(false);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);

  // Live concurrent Drive BFS scan state
  const [scanningTree, setScanningTree] = useState(false);
  const [scanStats, setScanStats] = useState<{ scanned: number; queued: number; label: string } | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [treeQuery, setTreeQuery] = useState('');

  const [workerCount, setWorkerCount] = useState(3);
  const [speedCapBps, setSpeedCapBps] = useState(0);
  const [customSpeedKbps, setCustomSpeedKbps] = useState('');
  const [dedupeByMd5, setDedupeByMd5] = useState(true);
  const [verifyLocalMd5First, setVerifyLocalMd5First] = useState(true);
  const [removeExtraLocalFiles, setRemoveExtraLocalFiles] = useState(true);
  const [extraSources, setExtraSources] = useState<ExtraDriveSource[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const speedCapRef = useRef(0);
  speedCapRef.current = speedCapBps;

  // Persistent local storage folder handle (File System Access API + IndexedDB)
  const pickerSupported = useMemo(() => supportsDirectoryPicker(), []);
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [localTopDirs, setLocalTopDirs] = useState<string[]>([]);
  const [dirPermission, setDirPermission] = useState<FileSystemPermissionState>('prompt');
  const [dirError, setDirError] = useState<string | null>(null);

  // Collapsible sections
  const [openControls, setOpenControls] = useState(true);
  const [openCrossSync, setOpenCrossSync] = useState(true);
  const [openMonitor, setOpenMonitor] = useState(true);
  const [openTree, setOpenTree] = useState(true);
  const [openExtra, setOpenExtra] = useState(false);
  const [openAudit, setOpenAudit] = useState(true);

  // Cross-Sync verification state
  const [crossScanning, setCrossScanning] = useState(false);
  const [crossScanProgress, setCrossScanProgress] = useState<LocalScanProgress | null>(null);
  const [crossError, setCrossError] = useState<string | null>(null);
  const [localInventory, setLocalInventory] = useState<LocalMd5Inventory | null>(null);
  const [crossDiff, setCrossDiff] = useState<CrossSyncDiffReport | null>(null);
  const [crossTab, setCrossTab] = useState<'changed' | 'missing' | 'extra' | 'unchanged'>('changed');
  const [crossQuery, setCrossQuery] = useState('');
  const crossAbortRef = useRef<AbortController | null>(null);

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
  const [logNotice, setLogNotice] = useState<string | null>(null);

  // Active sync state
  const controllerRef = useRef<SyncController | null>(null);
  const [progress, setProgress] = useState<SyncProgressSnapshot | null>(null);

  const isRunning = progress?.status === 'running';
  const isPaused = progress?.status === 'paused';
  const isActiveRun = isRunning || isPaused;

  useEffect(() => {
    onStatusChange?.({ running: isRunning, paused: isPaused });
  }, [isRunning, isPaused, onStatusChange]);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
      crossAbortRef.current?.abort();
    };
  }, []);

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
        if (perm === 'granted') {
          setLocalTopDirs(await listTopLevelDirNames(handle));
        }
      });
    }
  }, []);

  const loadDriveRoot = useCallback(async () => {
    scanAbortRef.current?.abort();
    setScanningTree(false);
    setScanStats(null);
    setDriveLoading(true);
    setDriveError(null);
    try {
      const res = await getAdminDriveSyncRoot({ data: {} });
      if (!res.configured) {
        setDriveRoot(null);
        setRootFolderUrl(null);
        setDriveAuthMode(null);
        setDriveError(res.reason);
        setDriveLoaded(true);
        return;
      }
      const nextRoot = createRootLiveDriveNode(
        res.rootFolderId,
        res.rootFolderName,
        res.children,
        res.fetchedAt,
      );
      setDriveRoot(nextRoot);
      setRootFolderUrl(res.rootFolderUrl);
      setDriveAuthMode(res.authMode);
      setLastFetchedAt(res.fetchedAt);
      setDriveLoaded(true);
      setExpandedPaths((prev) => {
        const next = new Set(prev);
        next.add(nextRoot.path);
        return next;
      });
    } catch (err) {
      setDriveRoot(null);
      setRootFolderUrl(null);
      setDriveError(err instanceof Error ? err.message : 'Could not fetch Google Drive folder tree.');
      setDriveLoaded(true);
    } finally {
      setDriveLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active && !driveLoaded && !driveLoading) {
      void loadDriveRoot();
    }
  }, [active, driveLoaded, driveLoading, loadDriveRoot]);

  const fetchSingleDriveFolder = useCallback(async (folderId: string): Promise<boolean> => {
    setDriveRoot((prev) => (prev ? setLiveDriveNodeStatus(prev, folderId, { loading: true, error: null }) : prev));
    try {
      const res = await listAdminDriveSyncChildren({ data: { folderId } });
      if (!res.ok) {
        setDriveRoot((prev) =>
          prev ? setLiveDriveNodeStatus(prev, folderId, { loading: false, error: res.reason }) : prev,
        );
        return false;
      }
      setDriveRoot((prev) =>
        prev ? applyLiveChildrenToDriveNode(prev, folderId, res.children, res.fetchedAt) : prev,
      );
      setLastFetchedAt(res.fetchedAt);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load folder from Google Drive.';
      setDriveRoot((prev) =>
        prev ? setLiveDriveNodeStatus(prev, folderId, { loading: false, error: message }) : prev,
      );
      return false;
    }
  }, []);

  const crawlSubtreeLive = useCallback(
    async (startFolderId: string, label: string, options?: { autoSelect?: boolean }) => {
      const autoSelect = Boolean(options?.autoSelect);
      const startNode = findLiveDriveNode(driveRootRef.current, startFolderId);
      if (!startNode) return;

      scanAbortRef.current?.abort();
      const ac = new AbortController();
      scanAbortRef.current = ac;
      setScanningTree(true);

      const queue = new Set<string>(collectUnloadedLiveDriveFolderIds(startNode));
      const visited = new Set<string>();
      let scanned = 0;

      const updateProgress = () => {
        setScanStats({ scanned, queued: queue.size, label });
      };
      updateProgress();

      const runWorker = async () => {
        while (!ac.signal.aborted) {
          const nextId = queue.values().next().value as string | undefined;
          if (!nextId) return;
          queue.delete(nextId);
          if (visited.has(nextId)) continue;
          visited.add(nextId);

          setDriveRoot((prev) => {
            if (!prev) return prev;
            const next = setLiveDriveNodeStatus(prev, nextId, { loading: true, error: null });
            driveRootRef.current = next;
            return next;
          });

          let res: Awaited<ReturnType<typeof listAdminDriveSyncChildren>> | null = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            if (ac.signal.aborted) return;
            try {
              const candidate = await listAdminDriveSyncChildren({ data: { folderId: nextId } });
              if (candidate.ok) {
                res = candidate;
                break;
              }
              if (/429|503|rate/i.test(candidate.reason) && attempt < 2) {
                await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
                continue;
              }
              res = candidate;
              break;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Drive fetch failed.';
              if (/429|503|rate/i.test(msg) && attempt < 2) {
                await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
                continue;
              }
              res = { ok: false, reason: msg };
              break;
            }
          }

          if (ac.signal.aborted) return;

          if (res?.ok) {
            const currentRoot = driveRootRef.current;
            if (currentRoot) {
              const nextRoot = applyLiveChildrenToDriveNode(currentRoot, nextId, res.children, res.fetchedAt);
              driveRootRef.current = nextRoot;
              setDriveRoot(nextRoot);
              if (autoSelect) {
                const startAfter = findLiveDriveNode(nextRoot, startFolderId);
                if (startAfter) {
                  const syncStart = liveDriveNodeToSyncFolderNode(startAfter);
                  setSelectedPaths((prev) => toggleFolderSubtree(prev, syncStart, true));
                }
              }
            }
            setLastFetchedAt(res.fetchedAt);
            for (const child of res.children) {
              if (child.isFolder && !visited.has(child.id)) {
                queue.add(child.id);
              }
            }
          } else if (res) {
            setDriveRoot((prev) => {
              if (!prev) return prev;
              const next = setLiveDriveNodeStatus(prev, nextId, { loading: false, error: res.reason });
              driveRootRef.current = next;
              return next;
            });
          }

          scanned += 1;
          updateProgress();
        }
      };

      try {
        const workers = Array.from({ length: 3 }, () => runWorker());
        await Promise.all(workers);
      } finally {
        if (scanAbortRef.current === ac) {
          scanAbortRef.current = null;
          setScanningTree(false);
          setScanStats(null);
        }
      }
    },
    [],
  );

  const stopTreeScan = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanningTree(false);
    setScanStats(null);
  }, []);

  const liveDriveFiles = useMemo(() => collectLiveDriveFiles(driveRoot), [driveRoot]);
  const extraFiles = useMemo(() => extraSources.flatMap((s) => s.files), [extraSources]);
  const allFiles = useMemo(() => [...liveDriveFiles, ...extraFiles], [liveDriveFiles, extraFiles]);

  const liveSyncTree = useMemo(
    () => (driveRoot ? [liveDriveNodeToSyncFolderNode(driveRoot)] : []),
    [driveRoot],
  );
  const extraTree = useMemo(() => buildFolderTreeFromFiles(extraFiles), [extraFiles]);
  const fullTree = useMemo(() => [...liveSyncTree, ...extraTree], [liveSyncTree, extraTree]);

  const allFolderPaths = useMemo(
    () => [...collectLiveFolderPaths(driveRoot), ...collectAllFolderPaths(extraTree)],
    [driveRoot, extraTree],
  );

  const visibleLiveTree = useMemo(
    () => (driveRoot ? filterLiveTreeByQuery(driveRoot, treeQuery) : null),
    [driveRoot, treeQuery],
  );
  const visibleExtraTree = useMemo(() => filterTreeByQuery(extraTree, treeQuery), [extraTree, treeQuery]);

  // Auto-expand branches while searching inside the tree
  const effectiveExpandedPaths = useMemo(() => {
    if (!treeQuery.trim()) return expandedPaths;
    return new Set([
      ...collectLiveFolderPaths(visibleLiveTree),
      ...collectAllFolderPaths(visibleExtraTree),
    ]);
  }, [expandedPaths, treeQuery, visibleLiveTree, visibleExtraTree]);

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
        rootFolderName: rootHandle?.name ?? driveRoot?.name ?? 'Google Drive',
        extraSources,
      }),
    [syncSelection.files, allFiles, rootHandle?.name, driveRoot?.name, extraSources],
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

  const lambdaPrepBase = useMemo(
    () =>
      resolveLambdaPrepBase({
        localRootName: rootHandle?.name ?? null,
        driveRootName: driveRoot?.name ?? null,
        localTopLevelDirs: localTopDirs,
      }),
    [rootHandle?.name, driveRoot?.name, localTopDirs],
  );

  // Scope extra-file cleanup safely to selected subfolders (or whole Lambda Prep folder when root is selected).
  const scopedFolderPrefixes = useMemo(() => {
    if (!driveRoot) return undefined;
    if (selectedPaths.has(driveRoot.path)) {
      return lambdaPrepBase.metaSubdirSegments.length > 0
        ? [lambdaPrepBase.metaSubdirSegments.join('/')]
        : [];
    }
    const prefixes = [...selectedPaths]
      .map((p) => remapRelativeFolderForBase(p, lambdaPrepBase.stripPrefix))
      .filter(Boolean);
    return prefixes.length > 0 ? prefixes : undefined;
  }, [driveRoot, selectedPaths, lambdaPrepBase]);

  async function handleChooseFolder(): Promise<FileSystemDirectoryHandle | null> {
    setDirError(null);
    setCrossError(null);
    try {
      const handle = await pickSyncRootDirectory();
      setRootHandle(handle);
      setDirPermission('granted');
      setLocalTopDirs(await listTopLevelDirNames(handle));
      setCrossDiff(null);
      setLocalInventory(null);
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
    setLocalTopDirs(await listTopLevelDirNames(rootHandle));
    setDirError(null);
    return true;
  }

  async function handleClearFolder() {
    await clearRootDirHandle();
    setRootHandle(null);
    setLocalTopDirs([]);
    setDirPermission('prompt');
    setCrossDiff(null);
    setLocalInventory(null);
  }

  function handleSaveOnly() {
    persistSettings();
    setSaveNotice(`Saved ${selectedPaths.size} selected folder${selectedPaths.size === 1 ? '' : 's'}.`);
    setTimeout(() => setSaveNotice(null), 3500);
  }

  async function handleRunCrossSyncVerify() {
    if (crossScanning || isActiveRun) return;
    setCrossError(null);
    setDirError(null);

    if (syncSelection.files.length === 0) {
      setCrossError('Select at least one Google Drive folder first (and scan its subfolders if unloaded).');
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

    const topDirs = await listTopLevelDirNames(handle);
    setLocalTopDirs(topDirs);
    const base = resolveLambdaPrepBase({
      localRootName: handle.name,
      driveRootName: driveRoot?.name ?? null,
      localTopLevelDirs: topDirs,
    });

    crossAbortRef.current?.abort();
    const ac = new AbortController();
    crossAbortRef.current = ac;
    setCrossScanning(true);
    setCrossScanProgress(null);
    setOpenCrossSync(true);

    try {
      const inventory = await scanLocalFolderMd5s(handle, {
        metaSubdirSegments: base.metaSubdirSegments,
        signal: ac.signal,
        writeInventoryFile: true,
        onProgress: (p) => setCrossScanProgress(p),
      });
      setLocalInventory(inventory);

      const prefixes =
        driveRoot && selectedPaths.has(driveRoot.path)
          ? base.metaSubdirSegments.length > 0
            ? [base.metaSubdirSegments.join('/')]
            : []
          : [...selectedPaths]
              .map((p) => remapRelativeFolderForBase(p, base.stripPrefix))
              .filter(Boolean);

      const report = computeCrossSyncDiff({
        driveFiles: syncSelection.files,
        localFiles: inventory.files,
        stripPrefix: base.stripPrefix,
        driveRootName: driveRoot?.name ?? handle.name,
        syncBasePath: base.displayLabel,
        scopedFolderPrefixes: prefixes.length > 0 ? prefixes : undefined,
      });
      setCrossDiff(report);
      if (report.stats.replaceCount > 0) setCrossTab('changed');
      else if (report.stats.downloadCount > 0) setCrossTab('missing');
      else if (report.stats.extraCount > 0) setCrossTab('extra');
      else setCrossTab('unchanged');
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setCrossError(err instanceof Error ? err.message : 'Cross-sync verification failed.');
      }
    } finally {
      if (crossAbortRef.current === ac) {
        crossAbortRef.current = null;
        setCrossScanning(false);
        setCrossScanProgress(null);
      }
    }
  }

  async function handleSaveAndStartSync(precomputedDiff?: CrossSyncDiffReport | null) {
    if (isActiveRun) return;
    persistSettings();
    setDirError(null);

    if (syncSelection.files.length === 0 && !precomputedDiff) {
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

    const topDirs = await listTopLevelDirNames(handle);
    setLocalTopDirs(topDirs);
    const base = resolveLambdaPrepBase({
      localRootName: handle.name,
      driveRootName: driveRoot?.name ?? null,
      localTopLevelDirs: topDirs,
    });

    setOpenMonitor(true);
    const { controller, done } = startFolderSync({
      rootHandle: handle,
      filesToSync: syncSelection.files,
      manifestFiles: allFiles,
      extraSources,
      workerCount,
      getSpeedCapBps: () => speedCapRef.current,
      onProgress: (snap) => setProgress(snap),
      driveRootName: driveRoot?.name ?? null,
      metaSubdirSegments: base.metaSubdirSegments,
      stripPrefix: base.stripPrefix,
      verifyLocalMd5First,
      removeExtraLocalFiles,
      precomputedDiff: precomputedDiff ?? null,
      scopedFolderPrefixes,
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
      await writeManifestToRoot(rootHandle, manifestPreviewObj, lambdaPrepBase.metaSubdirSegments);
      setManifestNotice(`Wrote ${SYNC_MANIFEST_FILENAME} to "${lambdaPrepBase.displayLabel}".`);
    } catch (err) {
      setManifestNotice(
        `Write failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  function handleExportSyncLogTxt() {
    if (!progress) return;
    const text = formatSyncLogText(progress.fullLog, {
      rootName: rootHandle?.name,
      basePath: progress.metaDisplayPath,
      startedAt: progress.startedAt,
      finishedAt: progress.finishedAt,
    });
    downloadTextFile(SYNC_LOG_FILENAME, text);
  }

  function handleExportSyncLogJson() {
    if (!progress) return;
    downloadJsonFile('sync-log.json', {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      targetRoot: rootHandle?.name ?? null,
      lambdaPrepFolder: progress.metaDisplayPath,
      startedAt: progress.startedAt,
      finishedAt: progress.finishedAt,
      status: progress.status,
      summary: {
        downloadedFiles: progress.downloadedFiles,
        replacedFiles: progress.replacedFiles,
        skippedFiles: progress.skippedFiles,
        removedExtraFiles: progress.removedExtraFiles,
        failedFiles: progress.failedFiles,
      },
      entries: [...progress.fullLog].reverse(),
    });
  }

  async function handleSaveLogToFolder() {
    if (!progress || !rootHandle) return;
    setLogNotice(null);
    if (dirPermission !== 'granted') {
      const ok = await handleGrantPermission();
      if (!ok) return;
    }
    try {
      const text = formatSyncLogText(progress.fullLog, {
        rootName: rootHandle.name,
        basePath: progress.metaDisplayPath,
        startedAt: progress.startedAt,
        finishedAt: progress.finishedAt,
      });
      await writeTextFileInSubdir(rootHandle, lambdaPrepBase.metaSubdirSegments, SYNC_LOG_FILENAME, text);
      setLogNotice(`Saved ${SYNC_LOG_FILENAME} to "${lambdaPrepBase.displayLabel}".`);
    } catch (err) {
      setLogNotice(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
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

  function handleToggleExpandPath(path: string) {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function handleToggleLiveExpand(node: LiveDriveFolderNode) {
    const currentlyExpanded = expandedPaths.has(node.path);
    handleToggleExpandPath(node.path);
    if (!currentlyExpanded && !node.loaded && !node.loading) {
      void fetchSingleDriveFolder(node.folderId);
    }
  }

  function handleToggleLiveSelect(node: LiveDriveFolderNode, checked: boolean) {
    const syncNode = liveDriveNodeToSyncFolderNode(node);
    setSelectedPaths((prev) => toggleFolderSubtree(prev, syncNode, checked));
    if (checked && !node.fullyLoaded && !scanningTree) {
      void crawlSubtreeLive(node.folderId, node.name, { autoSelect: true });
    }
  }

  function handleRefreshLiveFolder(node: LiveDriveFolderNode) {
    void fetchSingleDriveFolder(node.folderId);
  }

  function handleScanSubtree(node: LiveDriveFolderNode) {
    void crawlSubtreeLive(node.folderId, node.name);
  }

  function handleToggleExtraSelect(node: SyncFolderNode, checked: boolean) {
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
          <h2 className="flex flex-wrap items-center gap-2.5 text-lg font-semibold text-foreground sm:text-xl">
            <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
              <HardDrive size={18} strokeWidth={1.8} />
            </span>
            Sync resources
            {driveAuthMode && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  driveAuthMode === 'oauth'
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                }`}
                title={
                  driveAuthMode === 'oauth'
                    ? 'Using configured Google OAuth client, secret, and refresh token'
                    : 'Using service account fallback (set OAuth credentials in drive_integration for best reliability)'
                }
              >
                <KeyRound size={11} />
                {driveAuthMode === 'oauth' ? 'OAuth refresh token' : 'Service account'}
              </span>
            )}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Mirrors live Google Drive via OAuth, verifies local MD5s first, removes extra files at the end, and saves{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{SYNC_MANIFEST_FILENAME}</code> &amp;{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{SYNC_LOG_FILENAME}</code> inside the
            Lambda Prep folder.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rootFolderUrl && (
            <a
              href={rootFolderUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <ExternalLink size={13} />
              Open Drive root
            </a>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadDriveRoot()}
            disabled={driveLoading}
          >
            {driveLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Refresh from Drive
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

      {driveError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {driveError}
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
              <p className="mt-2.5 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                Checksums &amp; logs folder:{' '}
                <span className="font-semibold text-foreground">{lambdaPrepBase.displayLabel}</span>
                {' '}(alongside ICSE &amp; ISC)
              </p>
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

              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={verifyLocalMd5First}
                      onChange={(e) => setVerifyLocalMd5First(e.target.checked)}
                      className="h-4 w-4 rounded border-border accent-primary"
                    />
                    Verify local MD5s first ({LOCAL_MD5_FILENAME})
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={removeExtraLocalFiles}
                      onChange={(e) => setRemoveExtraLocalFiles(e.target.checked)}
                      className="h-4 w-4 rounded border-border accent-primary"
                    />
                    Remove extra local files at end of sync
                  </label>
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
                  disabled={!pickerSupported || driveLoading || scanningTree}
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

      {/* 1b. Cross-Sync & Verify */}
      <CollapsibleSection
        id="sync-cross-verify"
        title="Cross-Sync & Local MD5 Verification"
        description={
          crossDiff
            ? `${crossDiff.stats.unchangedCount} unchanged · ${crossDiff.stats.replaceCount} changed · ${crossDiff.stats.downloadCount} new · ${crossDiff.stats.extraCount} extra`
            : `Hash your local folder into ${LOCAL_MD5_FILENAME} and preview changes against live Google Drive MD5s`
        }
        icon={<FileDiff size={16} />}
        badge={
          crossDiff && (
            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">
              {crossDiff.stats.replaceCount + crossDiff.stats.downloadCount} updates
            </span>
          )
        }
        open={openCrossSync}
        onToggle={() => setOpenCrossSync((v) => !v)}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Checks every file inside <strong className="font-mono text-foreground">{lambdaPrepBase.displayLabel}</strong>,
              writes <code className="rounded bg-muted px-1 py-0.5 font-mono">{LOCAL_MD5_FILENAME}</code>, and compares
              against live Google Drive MD5 checksums before changing any file on disk.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {crossScanning ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => crossAbortRef.current?.abort()}
                >
                  <Square size={13} />
                  Stop verification
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!pickerSupported || isActiveRun || driveLoading}
                  onClick={() => void handleRunCrossSyncVerify()}
                >
                  <FileCheck2 size={14} />
                  Verify / Cross-Sync Folder
                </Button>
              )}
              {crossDiff && !crossScanning && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => downloadJsonFile('cross-sync-diff.json', crossDiff)}
                  >
                    <Download size={13} />
                    Export diff JSON
                  </Button>
                  {localInventory && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => downloadJsonFile(LOCAL_MD5_FILENAME, localInventory)}
                    >
                      <FileJson size={13} />
                      {LOCAL_MD5_FILENAME}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={isActiveRun || (crossDiff.stats.downloadCount === 0 && crossDiff.stats.replaceCount === 0 && (!removeExtraLocalFiles || crossDiff.stats.extraCount === 0))}
                    onClick={() => void handleSaveAndStartSync(crossDiff)}
                  >
                    <Play size={13} />
                    Sync changes now
                  </Button>
                </>
              )}
            </div>
          </div>

          {crossError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {crossError}
            </div>
          )}

          {crossScanning && crossScanProgress && (
            <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <Loader2 size={14} className="animate-spin text-primary" />
                  {crossScanProgress.phase === 'discovering'
                    ? `Discovering local files (${crossScanProgress.scanned} found)…`
                    : `Hashing local files: ${crossScanProgress.scanned} / ${crossScanProgress.total}`}
                </span>
                {crossScanProgress.phase === 'hashing' && crossScanProgress.total > 0 && (
                  <span className="tabular-nums text-muted-foreground">
                    {Math.round((crossScanProgress.scanned / crossScanProgress.total) * 100)}%
                  </span>
                )}
              </div>
              {crossScanProgress.phase === 'hashing' && crossScanProgress.total > 0 && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-150"
                    style={{ width: `${Math.min(100, Math.round((crossScanProgress.scanned / crossScanProgress.total) * 100))}%` }}
                  />
                </div>
              )}
              <p className="truncate font-mono text-[11px] text-muted-foreground">
                {crossScanProgress.currentFile || 'Starting…'}
              </p>
            </div>
          )}

          {crossDiff && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">MD5 Changed (replace)</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {crossDiff.stats.replaceCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{formatBytes(crossDiff.stats.replaceBytes)}</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">New on Drive (download)</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-primary">
                    {crossDiff.stats.downloadCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{formatBytes(crossDiff.stats.downloadBytes)}</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Extra local {removeExtraLocalFiles ? '(will remove)' : '(keep)'}</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {crossDiff.stats.extraCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{formatBytes(crossDiff.stats.extraBytes)}</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Unchanged (skip)</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {crossDiff.stats.unchangedCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{crossDiff.stats.totalLocalFiles} local total</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Cross-sync diff tabs">
                  {(
                    [
                      ['changed', `Changed (${crossDiff.stats.replaceCount})`],
                      ['missing', `New (${crossDiff.stats.downloadCount})`],
                      ['extra', `Extra (${crossDiff.stats.extraCount})`],
                      ['unchanged', `Unchanged (${crossDiff.stats.unchangedCount})`],
                    ] as const
                  ).map(([tabKey, label]) => (
                    <button
                      key={tabKey}
                      type="button"
                      role="tab"
                      aria-selected={crossTab === tabKey}
                      onClick={() => setCrossTab(tabKey)}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        crossTab === tabKey
                          ? 'border-primary/40 bg-primary/12 text-primary'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={crossQuery}
                    onChange={(e) => setCrossQuery(e.target.value)}
                    placeholder="Filter diff results…"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-border/70 bg-card divide-y divide-border/60 text-xs">
                {(() => {
                  const q = crossQuery.trim().toLowerCase();
                  if (crossTab === 'changed') {
                    const rows = crossDiff.toReplace.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                    if (rows.length === 0) return <p className="p-4 text-muted-foreground">No changed MD5 files found.</p>;
                    return rows.slice(0, 150).map((r) => (
                      <div key={r.relativePath} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground" title={r.relativePath}>
                          {r.relativePath}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-amber-700 dark:text-amber-300">
                          {r.localMd5.slice(0, 8)} → {r.driveMd5 ? r.driveMd5.slice(0, 8) : `${r.driveSize ?? '?'} B`}
                        </span>
                      </div>
                    ));
                  }
                  if (crossTab === 'missing') {
                    const rows = crossDiff.toDownload.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                    if (rows.length === 0) return <p className="p-4 text-muted-foreground">No missing files — everything in Drive is present locally.</p>;
                    return rows.slice(0, 150).map((r) => (
                      <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground" title={r.relativePath}>
                          {r.relativePath}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {r.driveSize ? formatBytes(r.driveSize) : '—'}
                        </span>
                      </div>
                    ));
                  }
                  if (crossTab === 'extra') {
                    const rows = crossDiff.extraLocal.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                    if (rows.length === 0) return <p className="p-4 text-muted-foreground">No extra local files found.</p>;
                    return rows.slice(0, 150).map((r) => (
                      <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-rose-700 dark:text-rose-300" title={r.relativePath}>
                          {r.relativePath}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {r.md5.slice(0, 8)} · {formatBytes(r.size)}
                        </span>
                      </div>
                    ));
                  }
                  const rows = crossDiff.unchanged.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                  if (rows.length === 0) return <p className="p-4 text-muted-foreground">No unchanged files matched yet.</p>;
                  return rows.slice(0, 150).map((r) => (
                    <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/85" title={r.relativePath}>
                        {r.relativePath}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                        {r.localMd5.slice(0, 8)} · {formatBytes(r.localSize)}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* 2. Live Monitor & Workers */}
      <CollapsibleSection
        id="sync-monitor"
        title="Live Monitor & Workers"
        description={
          progress
            ? progress.phase === 'verifying'
              ? 'Verifying local file MD5s before syncing…'
              : progress.phase === 'cleaning'
                ? `Removing extra local files (${progress.removedExtraFiles} removed)…`
                : `${progress.processedFiles}/${progress.totalFiles} processed · ${formatSpeed(progress.aggregateSpeedBps)}`
            : 'Start a sync to watch MD5 verification, parallel worker progress, cleanup, and exportable logs'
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
              {progress.status === 'running' ? progress.phase : progress.status}
            </span>
          )
        }
        open={openMonitor}
        onToggle={() => setOpenMonitor((v) => !v)}
      >
        {!progress ? (
          <p className="text-sm text-muted-foreground">
            No active sync session yet. Pick folders below, choose your local folder, and click{' '}
            <strong className="text-foreground">Verify / Cross-Sync Folder</strong> or{' '}
            <strong className="text-foreground">Save &amp; Start Sync</strong>.
          </p>
        ) : (
          <div className="space-y-4">
            {/* Local MD5 verification progress during phase 1 */}
            {progress.phase === 'verifying' && progress.verifyProgress && (
              <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    <Loader2 size={14} className="animate-spin text-primary" />
                    {progress.verifyProgress.phase === 'discovering'
                      ? `Discovering local files (${progress.verifyProgress.scanned} found)…`
                      : `Creating ${LOCAL_MD5_FILENAME}: ${progress.verifyProgress.scanned} / ${progress.verifyProgress.total}`}
                  </span>
                  {progress.verifyProgress.phase === 'hashing' && progress.verifyProgress.total > 0 && (
                    <span className="tabular-nums text-muted-foreground">
                      {Math.round((progress.verifyProgress.scanned / progress.verifyProgress.total) * 100)}%
                    </span>
                  )}
                </div>
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  {progress.verifyProgress.currentFile || 'Preparing…'}
                </p>
              </div>
            )}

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
              <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Downloaded</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {progress.downloadedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Replaced</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {progress.replacedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Unchanged</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {progress.skippedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Extra removed</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {progress.removedExtraFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Failed</span>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {progress.failedFiles}
                  </p>
                </div>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <span className="text-muted-foreground">Logs &amp; MD5</span>
                  <p className="mt-0.5 truncate text-[11px] font-semibold text-foreground" title={progress.metaDisplayPath}>
                    {progress.logWrittenAt
                      ? `Saved ${new Date(progress.logWrittenAt).toLocaleTimeString([], { hour12: false })}`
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

            {/* Exportable activity log */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <ScrollText size={13} />
                  Session log ({progress.fullLog.length} entries · stored as <code className="font-mono">{SYNC_LOG_FILENAME}</code> in {progress.metaDisplayPath})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={handleExportSyncLogTxt}>
                    <Download size={12} />
                    Export .txt
                  </Button>
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={handleExportSyncLogJson}>
                    <FileJson size={12} />
                    Export .json
                  </Button>
                  {rootHandle && (
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => void handleSaveLogToFolder()}>
                      Save to folder
                    </Button>
                  )}
                </div>
              </div>
              {logNotice && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{logNotice}</p>
              )}
              {progress.recentLog.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-xl border border-border/70 bg-muted/20 p-2.5 font-mono text-[11px]">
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
          </div>
        )}
      </CollapsibleSection>

      {/* 3. Live Google Drive Folder Tree */}
      <CollapsibleSection
        id="sync-folder-tree"
        title="Live Google Drive Folder Tree"
        description={
          driveRoot
            ? `${driveRoot.name} · ${allFolderPaths.length} folders discovered · ${allFiles.length} live files loaded${
                lastFetchedAt
                  ? ` · updated ${new Date(lastFetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                  : ''
              }`
            : 'Exact live folder structure fetched directly from Google Drive'
        }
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
          {scanningTree && scanStats && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2 text-xs text-foreground">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 size={14} className="animate-spin text-primary" />
                Scanning <strong className="truncate">{scanStats.label}</strong> live from Google Drive ·{' '}
                <span className="tabular-nums">
                  {scanStats.scanned} folder{scanStats.scanned === 1 ? '' : 's'} scanned · {scanStats.queued} queued ·{' '}
                  {liveDriveFiles.length} files
                </span>
              </span>
              <Button type="button" size="sm" variant="outline" onClick={stopTreeScan} className="h-7 px-2.5 text-xs">
                <Square size={12} />
                Stop scan
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={treeQuery}
                onChange={(e) => setTreeQuery(e.target.value)}
                placeholder="Filter loaded Drive folders & files…"
                aria-label="Search live Google Drive folders"
                className="h-9 pl-8 text-sm"
              />
            </div>
            {driveRoot && !driveRoot.fullyLoaded && !scanningTree && (
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => void crawlSubtreeLive(driveRoot.folderId, driveRoot.name)}
              >
                <RefreshCw size={13} />
                Scan full tree
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedPaths(new Set(allFolderPaths))}
              disabled={allFolderPaths.length === 0}
            >
              Select loaded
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

          <div className="max-h-[460px] overflow-y-auto rounded-xl border border-border/70 bg-card p-2">
            {driveLoading && !driveLoaded ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 size={16} className="animate-spin" />
                Fetching live folder tree from Google Drive…
              </div>
            ) : !visibleLiveTree && visibleExtraTree.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {treeQuery.trim()
                  ? 'No loaded Drive folders or files match that filter.'
                  : driveError
                    ? 'Google Drive could not be reached. Check Drive integration settings and click Refresh from Drive.'
                    : 'No folders found in Google Drive yet.'}
              </p>
            ) : (
              <>
                {visibleLiveTree && (
                  <LiveDriveTreeBranch
                    node={visibleLiveTree}
                    depth={0}
                    selectedPaths={selectedPaths}
                    expandedPaths={effectiveExpandedPaths}
                    onToggleExpand={handleToggleLiveExpand}
                    onToggleSelect={handleToggleLiveSelect}
                    onRefreshFolder={handleRefreshLiveFolder}
                    onScanSubtree={handleScanSubtree}
                    scanning={scanningTree}
                  />
                )}
                {visibleExtraTree.map((root) => (
                  <ExtraFolderTreeBranch
                    key={root.path}
                    node={root}
                    depth={0}
                    selectedPaths={selectedPaths}
                    expandedPaths={effectiveExpandedPaths}
                    onToggleExpand={handleToggleExpandPath}
                    onToggleSelect={handleToggleExtraSelect}
                  />
                ))}
              </>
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

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileDiff,
  FileJson,
  FileText,
  Filter,
  Folder,
  FolderOpen,
  HardDrive,
  Info,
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
  X,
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
  writeSyncLogToSyncDir,
  type FileSystemPermissionState,
  type LocalScanProgress,
  type SyncController,
  type SyncProgressSnapshot,
} from '@/lib/browser-folder-sync';
import {
  LOCAL_MD5_FILENAME,
  SYNC_ARTIFACT_DIRNAME,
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
  computeSafeScopedPrefixes,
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

/** Hover/focus/tap info icon rendered in a viewport-clamped portal so it never clips off-screen. */
function InfoHint({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 120);
  };

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 8;
    const width = Math.max(180, Math.min(300, vw - margin * 2));

    const popHeight = popoverRef.current?.offsetHeight ?? 140;
    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const placeAbove = spaceBelow < Math.min(popHeight, 160) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(96, placeAbove ? spaceAbove : spaceBelow);
    const renderedHeight = Math.min(popHeight, maxHeight);

    const preferredLeft = rect.left + rect.width / 2 - width / 2;
    const left = Math.min(Math.max(margin, preferredLeft), Math.max(margin, vw - width - margin));
    const top = placeAbove
      ? Math.max(margin, rect.top - gap - renderedHeight)
      : Math.min(vh - margin - renderedHeight, rect.bottom + gap);

    setPos({
      left: Math.round(left),
      top: Math.round(top),
      width: Math.round(width),
      maxHeight: Math.round(maxHeight),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    const onViewportChange = () => updatePosition();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => () => cancelClose(), []);

  return (
    <span
      className="inline-flex items-center align-middle"
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          cancelClose();
          setOpen((v) => !v);
        }}
        onFocus={() => {
          cancelClose();
          setOpen(true);
        }}
        onBlur={scheduleClose}
        aria-label={label}
        aria-expanded={open}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <Info size={13} />
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="tooltip"
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            style={
              pos
                ? {
                    position: 'fixed',
                    left: `${pos.left}px`,
                    top: `${pos.top}px`,
                    width: `${pos.width}px`,
                    maxHeight: `${pos.maxHeight}px`,
                    zIndex: 80,
                  }
                : {
                    position: 'fixed',
                    left: '-9999px',
                    top: '-9999px',
                    width: '280px',
                    zIndex: 80,
                  }
            }
            className="overflow-y-auto rounded-xl border border-border bg-popover p-3 text-xs font-normal leading-relaxed text-popover-foreground shadow-xl"
          >
            {children}
          </div>,
          document.body,
        )}
    </span>
  );
}

/** Clean top-level section card with optional info button and header actions. */
function SectionCard({
  id,
  title,
  icon,
  iconClass,
  infoLabel,
  info,
  badge,
  actions,
  children,
}: {
  id: string;
  title: string;
  icon: React.ReactNode;
  iconClass: string;
  infoLabel: string;
  info: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="rounded-2xl border border-border/80 bg-background/70 p-4 sm:p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${iconClass}`}>
            {icon}
          </span>
          <h3 className="text-sm font-semibold text-foreground sm:text-base">{title}</h3>
          <InfoHint label={infoLabel}>{info}</InfoHint>
          {badge}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Compact inline sub-drawer used inside Cloud Drive for secondary tools. */
function SubDrawer({
  id,
  title,
  icon,
  badge,
  infoLabel,
  info,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  infoLabel: string;
  info: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-card/60">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          id={`${id}-toggle`}
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-semibold text-foreground hover:text-primary"
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {icon}
          <span className="truncate">{title}</span>
          {badge}
        </button>
        <InfoHint label={infoLabel}>{info}</InfoHint>
      </div>
      {open && <div className="border-t border-border/60 p-3">{children}</div>}
    </div>
  );
}

function FolderTreeCheckbox({
  state,
  label,
  disabled = false,
  onChange,
}: {
  state: 'checked' | 'unchecked' | 'indeterminate';
  label: string;
  disabled?: boolean;
  onChange: (nextChecked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'indeterminate';
  }, [state]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === 'checked'}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={label}
      className="h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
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
  selectionDisabled,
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
  selectionDisabled: boolean;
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
          disabled={selectionDisabled}
          onChange={(checked) => onToggleSelect(node, checked)}
        />

        <button
          type="button"
          onClick={() =>
            canExpand
              ? onToggleExpand(node)
              : !selectionDisabled && onToggleSelect(node, selectionState !== 'checked')
          }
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
          {!node.loaded && !node.loading && (
            <span className="hidden rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
              Unloaded
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground">
          {!node.fullyLoaded && node.loaded && (
            <button
              type="button"
              disabled={scanning || selectionDisabled}
              onClick={() => onScanSubtree(node)}
              title="Scan all subfolders inside this folder"
              className="hidden rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50 sm:inline-flex"
            >
              Scan
            </button>
          )}
          {missingMd5 > 0 && (
            <span
              className="hidden rounded-full bg-amber-500/12 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300 sm:inline"
              title={`${missingMd5} without MD5`}
            >
              {missingMd5} no MD5
            </span>
          )}
          <span>{node.loaded || node.fileCount > 0 ? node.fileCount : '—'}</span>
          <span className="hidden min-w-[56px] text-right sm:inline">
            {node.loaded || node.totalBytes > 0 ? formatBytes(node.totalBytes) : '—'}
          </span>
          <button
            type="button"
            onClick={() => onRefreshFolder(node)}
            disabled={node.loading || selectionDisabled}
            aria-label={`Refresh ${node.name}`}
            title="Refresh folder from Google Drive"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground opacity-60 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 disabled:opacity-40"
          >
            <RefreshCw size={12} className={node.loading ? 'animate-spin' : undefined} />
          </button>
          <a
            href={buildDriveFolderUrl(node.folderId)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${node.name} in Google Drive`}
            title="Open in Drive"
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
          <button type="button" onClick={() => onRefreshFolder(node)} className="shrink-0 font-semibold hover:underline">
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
              selectionDisabled={selectionDisabled}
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
              Empty folder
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
  selectionDisabled,
}: {
  node: SyncFolderNode;
  depth: number;
  selectedPaths: ReadonlySet<string>;
  expandedPaths: ReadonlySet<string>;
  onToggleExpand: (path: string) => void;
  onToggleSelect: (node: SyncFolderNode, checked: boolean) => void;
  selectionDisabled: boolean;
}) {
  const selectionState = getFolderSelectionState(selectedPaths, node);
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedPaths.has(node.path);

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
          disabled={selectionDisabled}
          onChange={(checked) => onToggleSelect(node, checked)}
        />

        <button
          type="button"
          onClick={() =>
            hasChildren
              ? onToggleExpand(node.path)
              : !selectionDisabled && onToggleSelect(node, selectionState !== 'checked')
          }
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
          <span>{node.fileCount}</span>
          <span className="hidden min-w-[56px] text-right sm:inline">{formatBytes(node.totalBytes)}</span>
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
              selectionDisabled={selectionDisabled}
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
  if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) return node;
  const matchingFiles = node.files.filter((f) => f.name.toLowerCase().includes(q));
  const matchingChildren = node.children
    .map((child) => filterLiveTreeByQuery(child, q))
    .filter((child): child is LiveDriveFolderNode => child !== null);
  if (matchingChildren.length === 0 && matchingFiles.length === 0) return null;
  return { ...node, files: matchingFiles, children: matchingChildren };
}

function filterTreeByQuery(nodes: readonly SyncFolderNode[], query: string): SyncFolderNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];
  const out: SyncFolderNode[] = [];
  for (const node of nodes) {
    if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) {
      out.push(node);
      continue;
    }
    const matchingChildren = filterTreeByQuery(node.children, q);
    if (matchingChildren.length > 0) out.push({ ...node, children: matchingChildren });
  }
  return out;
}

function formatElapsedMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function filterLiveTreeBySelected(
  node: LiveDriveFolderNode,
  selected: ReadonlySet<string>,
): LiveDriveFolderNode | null {
  if (selected.has(node.path)) return node;
  const matchingChildren = node.children
    .map((child) => filterLiveTreeBySelected(child, selected))
    .filter((child): child is LiveDriveFolderNode => child !== null);
  if (matchingChildren.length === 0) return null;
  return { ...node, files: [], children: matchingChildren };
}

function filterTreeBySelected(
  nodes: readonly SyncFolderNode[],
  selected: ReadonlySet<string>,
): SyncFolderNode[] {
  const out: SyncFolderNode[] = [];
  for (const node of nodes) {
    if (selected.has(node.path)) {
      out.push(node);
      continue;
    }
    const matchingChildren = filterTreeBySelected(node.children, selected);
    if (matchingChildren.length > 0) out.push({ ...node, children: matchingChildren });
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
  // Cloud Drive state
  const [driveRoot, setDriveRoot] = useState<LiveDriveFolderNode | null>(null);
  const driveRootRef = useRef<LiveDriveFolderNode | null>(null);
  driveRootRef.current = driveRoot;

  const [rootFolderUrl, setRootFolderUrl] = useState<string | null>(null);
  const [driveAuthMode, setDriveAuthMode] = useState<'oauth' | 'service-account' | null>(null);
  const [driveLoaded, setDriveLoaded] = useState(false);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);

  const [scanningTree, setScanningTree] = useState(false);
  const [scanStats, setScanStats] = useState<{ scanned: number; queued: number; label: string } | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const autoSelectTargetIdRef = useRef<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [treeQuery, setTreeQuery] = useState('');
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);

  // Sync settings
  const [workerCount, setWorkerCount] = useState(3);
  const [speedCapBps, setSpeedCapBps] = useState(0);
  const [customSpeedMode, setCustomSpeedMode] = useState(false);
  const [customSpeedKbps, setCustomSpeedKbps] = useState('');
  const [dedupeByMd5, setDedupeByMd5] = useState(true);
  const [verifyLocalMd5First, setVerifyLocalMd5First] = useState(true);
  const [removeExtraLocalFiles, setRemoveExtraLocalFiles] = useState(true);
  const [extraSources, setExtraSources] = useState<ExtraDriveSource[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const speedCapRef = useRef(0);
  speedCapRef.current = speedCapBps;

  // Local Folder state
  const pickerSupported = useMemo(() => supportsDirectoryPicker(), []);
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [localTopDirs, setLocalTopDirs] = useState<string[]>([]);
  const [dirPermission, setDirPermission] = useState<FileSystemPermissionState>('prompt');
  const [dirError, setDirError] = useState<string | null>(null);

  // Secondary sub-drawers inside Cloud Drive
  const [openExtra, setOpenExtra] = useState(false);
  const [openAudit, setOpenAudit] = useState(false);

  // Cross-Sync state
  const [crossScanning, setCrossScanning] = useState(false);
  const [crossScanProgress, setCrossScanProgress] = useState<LocalScanProgress | null>(null);
  const [crossError, setCrossError] = useState<string | null>(null);
  const [localInventory, setLocalInventory] = useState<LocalMd5Inventory | null>(null);
  const [crossDiff, setCrossDiff] = useState<CrossSyncDiffReport | null>(null);
  const [crossDiffKey, setCrossDiffKey] = useState<string | null>(null);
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

  // MD5 audit state
  const [auditTab, setAuditTab] = useState<'duplicates' | 'missing' | 'manifest'>('duplicates');
  const [auditQuery, setAuditQuery] = useState('');
  const [missingLimit, setMissingLimit] = useState(50);
  const [copiedMd5, setCopiedMd5] = useState<string | null>(null);
  const [manifestNotice, setManifestNotice] = useState<string | null>(null);
  const [logNotice, setLogNotice] = useState<string | null>(null);
  const [copiedArtifactPath, setCopiedArtifactPath] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const [autoScrollLog, setAutoScrollLog] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const recentLogRef = useRef<HTMLDivElement | null>(null);

  // Active sync state
  const controllerRef = useRef<SyncController | null>(null);
  const [progress, setProgress] = useState<SyncProgressSnapshot | null>(null);

  // Standalone local MD5 refresh state
  const [localMd5Scanning, setLocalMd5Scanning] = useState(false);
  const [localMd5Progress, setLocalMd5Progress] = useState<LocalScanProgress | null>(null);
  const [localMd5Notice, setLocalMd5Notice] = useState<string | null>(null);
  const localMd5AbortRef = useRef<AbortController | null>(null);

  const isRunning = progress?.status === 'running';
  const isPaused = progress?.status === 'paused';
  const isActiveRun = isRunning || isPaused;
  const isBusy = isActiveRun || crossScanning || localMd5Scanning;
  const isTreeBusy = driveLoading || scanningTree;

  useEffect(() => {
    onStatusChange?.({ running: isRunning, paused: isPaused });
  }, [isRunning, isPaused, onStatusChange]);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
      crossAbortRef.current?.abort();
      localMd5AbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!progress?.startedAt) {
      setElapsedSeconds(0);
      return;
    }
    const startMs = Date.parse(progress.startedAt);
    if (!Number.isFinite(startMs)) {
      setElapsedSeconds(0);
      return;
    }
    const computeElapsed = () => {
      const endMs = progress.finishedAt ? Date.parse(progress.finishedAt) : Date.now();
      return Number.isFinite(endMs) ? Math.max(0, Math.floor((endMs - startMs) / 1000)) : 0;
    };
    setElapsedSeconds(computeElapsed());
    if (!isActiveRun) return;
    const id = window.setInterval(() => setElapsedSeconds(computeElapsed()), 1000);
    return () => window.clearInterval(id);
  }, [progress?.startedAt, progress?.finishedAt, isActiveRun]);

  useEffect(() => {
    if (!autoScrollLog || !recentLogRef.current) return;
    recentLogRef.current.scrollTop = 0;
  }, [autoScrollLog, progress?.recentLog.length, progress?.fullLog.length]);

  useEffect(() => {
    const saved = loadPersistedSyncSettings();
    setSelectedPaths(new Set(saved.selectedFolderPaths));
    setWorkerCount(saved.workerCount);
    setSpeedCapBps(saved.speedCapBytesPerSec);
    const matchesPreset = SPEED_CAP_PRESETS.some((p) => p.bps === saved.speedCapBytesPerSec);
    setCustomSpeedMode(!matchesPreset);
    if (!matchesPreset && saved.speedCapBytesPerSec > 0) {
      setCustomSpeedKbps(String(Math.round(saved.speedCapBytesPerSec / 1024)));
    }
    setDedupeByMd5(saved.dedupeByMd5);
    setVerifyLocalMd5First(saved.verifyLocalMd5First);
    setRemoveExtraLocalFiles(saved.removeExtraLocalFiles);
    setExtraSources(saved.extraSources);
    setLastSavedAt(saved.lastSavedAt);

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
    autoSelectTargetIdRef.current = null;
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
      setDriveError(err instanceof Error ? err.message : 'Could not fetch Google Drive.');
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
      const message = err instanceof Error ? err.message : 'Could not load folder.';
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
      autoSelectTargetIdRef.current = autoSelect ? startFolderId : null;
      setScanningTree(true);

      const queue = new Set<string>(collectUnloadedLiveDriveFolderIds(startNode));
      const visited = new Set<string>();
      let scanned = 0;

      const updateProgress = () => setScanStats({ scanned, queued: queue.size, label });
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
              if (autoSelect && autoSelectTargetIdRef.current === startFolderId) {
                const startAfter = findLiveDriveNode(nextRoot, startFolderId);
                if (startAfter) {
                  const syncStart = liveDriveNodeToSyncFolderNode(startAfter);
                  setSelectedPaths((prev) => toggleFolderSubtree(prev, syncStart, true));
                }
              }
            }
            setLastFetchedAt(res.fetchedAt);
            for (const child of res.children) {
              if (child.isFolder && !visited.has(child.id)) queue.add(child.id);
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
        await Promise.all(Array.from({ length: 3 }, () => runWorker()));
      } finally {
        if (scanAbortRef.current === ac) {
          scanAbortRef.current = null;
          autoSelectTargetIdRef.current = null;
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
    autoSelectTargetIdRef.current = null;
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

  const visibleLiveTree = useMemo(() => {
    if (!driveRoot) return null;
    const queried = filterLiveTreeByQuery(driveRoot, treeQuery);
    if (!queried || !showSelectedOnly) return queried;
    return filterLiveTreeBySelected(queried, selectedPaths);
  }, [driveRoot, treeQuery, showSelectedOnly, selectedPaths]);

  const visibleExtraTree = useMemo(() => {
    const queried = filterTreeByQuery(extraTree, treeQuery);
    if (!showSelectedOnly) return queried;
    return filterTreeBySelected(queried, selectedPaths);
  }, [extraTree, treeQuery, showSelectedOnly, selectedPaths]);

  const effectiveExpandedPaths = useMemo(() => {
    if (!treeQuery.trim() && !showSelectedOnly) return expandedPaths;
    return new Set([
      ...collectLiveFolderPaths(visibleLiveTree),
      ...collectAllFolderPaths(visibleExtraTree),
    ]);
  }, [expandedPaths, treeQuery, showSelectedOnly, visibleLiveTree, visibleExtraTree]);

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
        rootFolderName: driveRoot?.name ?? rootHandle?.name ?? 'Google Drive',
        extraSources,
      }),
    [syncSelection.files, allFiles, rootHandle?.name, driveRoot?.name, extraSources],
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

  const currentCrossKey = useMemo(() => {
    const fileSig = syncSelection.files
      .map((f) => `${f.id}:${f.md5Checksum ?? ''}:${f.relativePath}`)
      .sort()
      .join('|');
    return `${rootHandle?.name ?? ''}|${lambdaPrepBase.displayLabel}|${driveRoot?.name ?? ''}|${dedupeByMd5 ? 1 : 0}|${fileSig}`;
  }, [rootHandle?.name, lambdaPrepBase.displayLabel, driveRoot?.name, dedupeByMd5, syncSelection.files]);

  const isCrossDiffStale = Boolean(crossDiff && crossDiffKey && crossDiffKey !== currentCrossKey);

  const persistSettings = useCallback(
    (
      overrides?: Partial<{
        selected: Set<string>;
        extras: ExtraDriveSource[];
        workers: number;
        cap: number;
        dedupe: boolean;
        verifyMd5: boolean;
        removeExtra: boolean;
      }>,
    ) => {
      const nextSelected = overrides?.selected ?? selectedPaths;
      const nextExtras = overrides?.extras ?? extraSources;
      const nextWorkers = overrides?.workers ?? workerCount;
      const nextCap = overrides?.cap ?? speedCapBps;
      const nextDedupe = overrides?.dedupe ?? dedupeByMd5;
      const nextVerify = overrides?.verifyMd5 ?? verifyLocalMd5First;
      const nextRemoveExtra = overrides?.removeExtra ?? removeExtraLocalFiles;
      const savedAt = new Date().toISOString();
      savePersistedSyncSettings({
        selectedFolderPaths: [...nextSelected],
        workerCount: nextWorkers,
        speedCapBytesPerSec: nextCap,
        dedupeByMd5: nextDedupe,
        verifyLocalMd5First: nextVerify,
        removeExtraLocalFiles: nextRemoveExtra,
        extraSources: nextExtras,
        lastSavedAt: savedAt,
      });
      setLastSavedAt(savedAt);
    },
    [selectedPaths, extraSources, workerCount, speedCapBps, dedupeByMd5, verifyLocalMd5First, removeExtraLocalFiles],
  );

  async function handleChooseFolder(): Promise<FileSystemDirectoryHandle | null> {
    setDirError(null);
    setCrossError(null);
    setManifestNotice(null);
    setLogNotice(null);
    try {
      const handle = await pickSyncRootDirectory();
      setRootHandle(handle);
      setDirPermission('granted');
      setLocalTopDirs(await listTopLevelDirNames(handle));
      setCrossDiff(null);
      setCrossDiffKey(null);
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
      setDirError('Write permission denied.');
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
    setCrossDiffKey(null);
    setLocalInventory(null);
    setManifestNotice(null);
    setLogNotice(null);
  }

  function handleSaveOnly() {
    persistSettings();
    setSaveNotice(`Saved (${syncSelection.files.length} files)`);
    setTimeout(() => setSaveNotice(null), 3000);
  }

  async function handleRunCrossSyncVerify() {
    if (crossScanning || isActiveRun) return;
    setCrossError(null);
    setDirError(null);

    if (syncSelection.files.length === 0) {
      setCrossError('Select at least one Drive folder first.');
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

    try {
      const inventory = await scanLocalFolderMd5s(handle, {
        metaSubdirSegments: base.metaSubdirSegments,
        signal: ac.signal,
        writeInventoryFile: true,
        onProgress: (p) => setCrossScanProgress(p),
      });
      setLocalInventory(inventory);

      const cleanupPlan = computeSafeScopedPrefixes({
        driveRoot,
        selectedPaths,
        stripPrefix: base.stripPrefix,
        metaSubdirSegments: base.metaSubdirSegments,
        remapFolder: remapRelativeFolderForBase,
        extraSources,
      });

      const metaPrefix = base.metaSubdirSegments.join('/') || null;
      const report = computeCrossSyncDiff({
        driveFiles: syncSelection.files,
        localFiles: inventory.files,
        stripPrefix: base.stripPrefix,
        driveRootName: driveRoot?.name ?? handle.name,
        syncBasePath: base.displayLabel,
        scopedFolderPrefixes: cleanupPlan.prefixes,
        scopeMode: cleanupPlan.mode,
        metaSubdirPrefix: metaPrefix,
      });
      const fileSig = syncSelection.files
        .map((f) => `${f.id}:${f.md5Checksum ?? ''}:${f.relativePath}`)
        .sort()
        .join('|');
      setCrossDiff(report);
      setCrossDiffKey(`${handle.name}|${base.displayLabel}|${driveRoot?.name ?? ''}|${dedupeByMd5 ? 1 : 0}|${fileSig}`);
      if (report.stats.replaceCount > 0) setCrossTab('changed');
      else if (report.stats.downloadCount > 0) setCrossTab('missing');
      else if (report.stats.extraCount > 0) setCrossTab('extra');
      else setCrossTab('unchanged');
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setCrossError(err instanceof Error ? err.message : 'Verification failed.');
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
    if (isBusy) return;
    if (precomputedDiff && isCrossDiffStale) {
      setCrossError('Selection changed since last comparison. Click Compare Drive vs Local again.');
      return;
    }
    persistSettings();
    setDirError(null);
    setCrossError(null);

    if (syncSelection.files.length === 0 && !precomputedDiff) {
      setDirError('Select at least one Drive folder first.');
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

    const cleanupPlan = computeSafeScopedPrefixes({
      driveRoot,
      selectedPaths,
      stripPrefix: base.stripPrefix,
      metaSubdirSegments: base.metaSubdirSegments,
      remapFolder: remapRelativeFolderForBase,
      extraSources,
    });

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
      precomputedLocalInventory: precomputedDiff ? localInventory : null,
      scopedFolderPrefixes: cleanupPlan.prefixes,
      scopeMode: cleanupPlan.mode,
    });
    controllerRef.current = controller;
    const finalSnap = await done;
    controllerRef.current = null;

    if (precomputedDiff && finalSnap.status === 'completed' && finalSnap.failedFiles === 0) {
      setCrossDiff(null);
      setCrossDiffKey(null);
    }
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
      const { datedFilename } = await writeManifestToRoot(
        rootHandle,
        manifestPreviewObj,
        lambdaPrepBase.metaSubdirSegments,
      );
      setManifestNotice(`Updated ${SYNC_MANIFEST_FILENAME} & ${datedFilename} in ${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}/`);
    } catch (err) {
      setManifestNotice(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleUpdateLocalMd5Only() {
    if (isBusy) return;
    setDirError(null);
    setLocalMd5Notice(null);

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

    localMd5AbortRef.current?.abort();
    const ac = new AbortController();
    localMd5AbortRef.current = ac;
    setLocalMd5Scanning(true);
    setLocalMd5Progress(null);

    try {
      const inventory = await scanLocalFolderMd5s(handle, {
        metaSubdirSegments: base.metaSubdirSegments,
        signal: ac.signal,
        writeInventoryFile: true,
        onProgress: (p) => setLocalMd5Progress(p),
      });
      setLocalInventory(inventory);
      setLocalMd5Notice(
        `Updated ${LOCAL_MD5_FILENAME} (${inventory.totalFiles} files) in ${base.displayLabel}/${SYNC_ARTIFACT_DIRNAME}/`,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setDirError(err instanceof Error ? err.message : 'Local MD5 update failed.');
      }
    } finally {
      if (localMd5AbortRef.current === ac) {
        localMd5AbortRef.current = null;
        setLocalMd5Scanning(false);
        setLocalMd5Progress(null);
      }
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
      syncFolder: progress.syncDirDisplayPath,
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
      const { datedFilename } = await writeSyncLogToSyncDir(
        rootHandle,
        text,
        lambdaPrepBase.metaSubdirSegments,
        progress.artifactStamp,
      );
      setLogNotice(`Saved ${datedFilename} to ${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}`);
    } catch (err) {
      setLogNotice(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleCopyArtifactPath() {
    const artifactPath = `${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}/`;
    try {
      await navigator.clipboard.writeText(artifactPath);
      setCopiedArtifactPath(true);
      window.setTimeout(() => setCopiedArtifactPath(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }

  async function handleCopySyncLog() {
    if (!progress || progress.fullLog.length === 0) return;
    const text = formatSyncLogText(progress.fullLog, {
      rootName: rootHandle?.name,
      basePath: progress.metaDisplayPath,
      startedAt: progress.startedAt,
      finishedAt: progress.finishedAt,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLog(true);
      window.setTimeout(() => setCopiedLog(false), 1800);
    } catch {
      setLogNotice('Clipboard unavailable');
    }
  }

  function handleClearProgress() {
    if (isActiveRun) return;
    setProgress(null);
    setLogNotice(null);
    setElapsedSeconds(0);
  }

  async function handleAddExtraSource(e: React.FormEvent) {
    e.preventDefault();
    setExtraError(null);
    setExtraNotice(null);
    const folderId = extractDriveFolderId(extraUrl);
    if (!folderId) {
      setExtraError('Enter a valid Google Drive folder URL or ID.');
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
      setExtraNotice(`Added ${res.files.length} files.`);
    } catch (err) {
      setExtraError(err instanceof Error ? err.message : 'Scan failed.');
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
        item.id === src.id ? { ...item, files: res.files, lastScannedAt: new Date().toISOString() } : item,
      );
      const nextSelected = new Set(selectedPaths);
      if (nextSelected.has(src.targetSubfolderPath)) {
        for (const f of res.files) nextSelected.add(f.folderPath);
        setSelectedPaths(nextSelected);
      }
      setExtraSources(nextExtras);
      persistSettings({ extras: nextExtras, selected: nextSelected });
      setExtraNotice(`Rescanned: ${res.files.length} files.`);
    } catch (err) {
      setExtraError(err instanceof Error ? err.message : 'Rescan failed.');
    } finally {
      setRescanningId(null);
    }
  }

  function handleRemoveExtra(id: string) {
    const removed = extraSources.find((s) => s.id === id);
    const nextExtras = extraSources.filter((s) => s.id !== id);
    const nextSelected = new Set(selectedPaths);
    if (removed) {
      nextSelected.delete(removed.targetSubfolderPath);
      for (const f of removed.files) nextSelected.delete(f.folderPath);
    }
    setExtraSources(nextExtras);
    setSelectedPaths(nextSelected);
    persistSettings({ extras: nextExtras, selected: nextSelected });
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
    if (isBusy) return;
    const syncNode = liveDriveNodeToSyncFolderNode(node);
    setSelectedPaths((prev) => toggleFolderSubtree(prev, syncNode, checked));
    if (!checked && autoSelectTargetIdRef.current === node.folderId) {
      autoSelectTargetIdRef.current = null;
      return;
    }
    if (checked && !node.fullyLoaded) {
      void crawlSubtreeLive(node.folderId, node.name, { autoSelect: true });
    }
  }

  function handleSelectAllFolders() {
    if (isBusy) return;
    setSelectedPaths(new Set(allFolderPaths));
    if (driveRoot && !driveRoot.fullyLoaded) {
      void crawlSubtreeLive(driveRoot.folderId, driveRoot.name, { autoSelect: true });
    }
  }

  function handleToggleExtraSelect(node: SyncFolderNode, checked: boolean) {
    if (isBusy) return;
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
        g.files.some((f) => f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q)),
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
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`flex h-9 w-9 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.teal.iconBg}`}>
            <HardDrive size={18} strokeWidth={1.8} />
          </span>
          <h2 className="text-lg font-semibold text-foreground sm:text-xl">Sync resources</h2>
          <InfoHint label="About Sync resources">
            <p>
              Mirrors your live Google Drive folders directly to your PC using the browser File System Access API.
            </p>
            <p className="mt-1.5">
              MD5 indexes (<code className="font-mono">{SYNC_MANIFEST_FILENAME}</code>,{' '}
              <code className="font-mono">{LOCAL_MD5_FILENAME}</code>), logs (
              <code className="font-mono">{SYNC_LOG_FILENAME}</code>), and dated historical snapshots are
              auto-saved periodically inside{' '}
              <code className="font-mono">{lambdaPrepBase.displayLabel}/{SYNC_ARTIFACT_DIRNAME}/</code> right beside{' '}
              <strong>ICSE</strong> and <strong>ISC</strong>.
            </p>
          </InfoHint>
          {driveAuthMode && (
            <span
              title={
                driveAuthMode === 'oauth'
                  ? 'Using OAuth 2.0 client/secret/refresh token for reliable Drive access'
                  : 'Using read-only Google service account (configure OAuth in Drive settings for full reliability)'
              }
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                driveAuthMode === 'oauth'
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
              }`}
            >
              <KeyRound size={11} />
              {driveAuthMode === 'oauth' ? 'OAuth' : 'Service acct'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="rounded-full border border-border/70 bg-card px-2.5 py-1 font-medium tabular-nums text-foreground">
            {syncSelection.files.length} files ready
          </span>
        </div>
      </div>

      {/* SECTION 1: CLOUD DRIVE */}
      <SectionCard
        id="sync-cloud-drive"
        title="1. Cloud Drive"
        icon={<Cloud size={16} />}
        iconClass={ADMIN_TONE_STYLES.sky.iconBg}
        infoLabel="About Cloud Drive section"
        info={
          <>
            <p>
              Live folder tree fetched directly from Google Drive (zero static catalog). Expand folders to load them,
              or click <strong>Scan all</strong> to discover every subfolder.
            </p>
            <p className="mt-1.5">
              Checking an unloaded folder automatically scans and selects its subfolders. Uses your configured OAuth
              refresh token when available.
            </p>
          </>
        }
        badge={
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
            {syncSelection.files.length} ready · {allFiles.length} loaded
          </span>
        }
        actions={
          <>
            {driveRoot && !driveRoot.fullyLoaded && !scanningTree && (
              <Button
                type="button"
                size="sm"
                disabled={isBusy || driveLoading}
                title="Recursively scan every subfolder in Google Drive"
                onClick={() => void crawlSubtreeLive(driveRoot.folderId, driveRoot.name)}
              >
                <RefreshCw size={13} />
                Scan all
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={manifestPreviewObj.summary.totalFiles === 0 || isBusy}
              title={`Update ${SYNC_MANIFEST_FILENAME} and dated snapshot in ${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}/ from loaded Drive files (no download needed)`}
              onClick={() => void handleWriteManifestNow()}
            >
              <FileJson size={13} />
              Update Drive MD5
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              title="Re-fetch the live Google Drive root folder"
              onClick={() => void loadDriveRoot()}
              disabled={driveLoading || isBusy}
            >
              {driveLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Refresh
            </Button>
            {rootFolderUrl && (
              <a
                href={rootFolderUrl}
                target="_blank"
                rel="noreferrer"
                title="Open root folder in Google Drive"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <ExternalLink size={13} />
                Open
              </a>
            )}
          </>
        }
      >
        <div className="space-y-3">
          {manifestNotice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              {manifestNotice}
            </div>
          )}

          {driveError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {driveError}
            </div>
          )}

          {scanningTree && scanStats && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/8 px-3 py-2 text-xs">
              <span className="flex items-center gap-2 font-medium text-foreground">
                <Loader2 size={13} className="animate-spin text-primary" />
                Scanning <strong>{scanStats.label}</strong> · {scanStats.scanned} done · {scanStats.queued} queued ·{' '}
                {liveDriveFiles.length} files
              </span>
              <Button type="button" size="sm" variant="outline" onClick={stopTreeScan} className="h-7 px-2.5 text-xs">
                <Square size={11} />
                Stop
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[190px] flex-1">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                data-admin-search="true"
                value={treeQuery}
                onChange={(e) => setTreeQuery(e.target.value)}
                placeholder="Filter folders & files… (/)"
                aria-label="Filter Cloud Drive folders"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant={showSelectedOnly ? 'default' : 'outline'}
              className="h-8 px-2.5 text-xs"
              title="Toggle showing only selected folders"
              aria-pressed={showSelectedOnly}
              onClick={() => setShowSelectedOnly((prev) => !prev)}
              disabled={allFolderPaths.length === 0}
            >
              <Filter size={12} />
              Selected{selectedPaths.size > 0 ? ` (${selectedPaths.size})` : ''}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-xs"
              title="Select all Drive folders (scans unloaded subfolders automatically)"
              onClick={handleSelectAllFolders}
              disabled={allFolderPaths.length === 0 || isBusy}
            >
              Select all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-2.5 text-xs"
              title="Clear all selected folders"
              onClick={() => {
                if (scanningTree && autoSelectTargetIdRef.current) {
                  stopTreeScan();
                } else {
                  autoSelectTargetIdRef.current = null;
                }
                setSelectedPaths(new Set());
                setShowSelectedOnly(false);
              }}
              disabled={selectedPaths.size === 0 || isBusy}
            >
              Clear
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 px-2.5 text-xs"
              title="Expand all loaded folders"
              disabled={allFolderPaths.length === 0}
              onClick={() => setExpandedPaths(new Set(allFolderPaths))}
            >
              Expand
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 px-2.5 text-xs"
              title="Collapse all folders"
              disabled={allFolderPaths.length === 0}
              onClick={() => setExpandedPaths(new Set())}
            >
              Collapse
            </Button>
            {lastFetchedAt && (
              <span className="hidden text-[11px] tabular-nums text-muted-foreground md:inline">
                {new Date(lastFetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>

          <div className="max-h-[380px] overflow-y-auto rounded-xl border border-border/70 bg-card p-2">
            {driveLoading && !driveLoaded ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 size={15} className="animate-spin" />
                Loading Google Drive…
              </div>
            ) : !visibleLiveTree && visibleExtraTree.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                {treeQuery.trim()
                  ? 'No matching folders or files.'
                  : driveError
                    ? 'Drive unavailable. Check settings and click Refresh.'
                    : 'No folders found.'}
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
                    onRefreshFolder={(n) => void fetchSingleDriveFolder(n.folderId)}
                    onScanSubtree={(n) => void crawlSubtreeLive(n.folderId, n.name)}
                    scanning={scanningTree}
                    selectionDisabled={isBusy}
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
                    selectionDisabled={isBusy}
                  />
                ))}
              </>
            )}
          </div>

          {/* Secondary tools neatly tucked inside Cloud Drive */}
          <div className="grid gap-2 sm:grid-cols-2">
            <SubDrawer
              id="drive-extra"
              title="Extra Drive links"
              icon={<Link2 size={13} />}
              badge={
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                  {extraSources.length}
                </span>
              }
              infoLabel="About Extra Drive links"
              info="Link shared folders or shortcuts outside the main Drive root. Files are scanned recursively and deduplicated by Drive ID and MD5."
              open={openExtra}
              onToggle={() => setOpenExtra((v) => !v)}
            >
              <div className="space-y-3">
                <form onSubmit={(e) => void handleAddExtraSource(e)} className="grid gap-2">
                  <Input
                    value={extraUrl}
                    onChange={(e) => setExtraUrl(e.target.value)}
                    placeholder="Drive folder URL or ID"
                    disabled={extraScanning || isBusy}
                    className="h-8 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={extraLabel}
                      onChange={(e) => setExtraLabel(e.target.value)}
                      placeholder="Label"
                      disabled={extraScanning || isBusy}
                      className="h-8 text-xs"
                    />
                    <Input
                      value={extraTargetPath}
                      onChange={(e) => setExtraTargetPath(e.target.value)}
                      placeholder="Target path (optional)"
                      disabled={extraScanning || isBusy}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button type="submit" size="sm" disabled={extraScanning || isBusy} className="h-8 text-xs">
                    {extraScanning ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                    Add folder
                  </Button>
                </form>
                {extraError && <p className="text-xs text-rose-600 dark:text-rose-400">{extraError}</p>}
                {extraNotice && <p className="text-xs text-emerald-700 dark:text-emerald-300">{extraNotice}</p>}
                {extraSources.length > 0 && (
                  <div className="space-y-1.5">
                    {extraSources.map((src) => (
                      <div key={src.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-2.5 py-1.5 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {src.label} <span className="font-normal text-muted-foreground">({src.files.length})</span>
                          </p>
                          <p className="truncate font-mono text-[10px] text-muted-foreground">{src.targetSubfolderPath}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            disabled={rescanningId === src.id || isBusy}
                            title={`Rescan ${src.label} from Google Drive`}
                            onClick={() => void handleRescanExtra(src)}
                            aria-label={`Rescan ${src.label}`}
                          >
                            {rescanningId === src.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            disabled={isBusy}
                            title={`Remove ${src.label}`}
                            onClick={() => handleRemoveExtra(src.id)}
                            aria-label={`Remove ${src.label}`}
                          >
                            <Trash2 size={12} />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </SubDrawer>

            <SubDrawer
              id="drive-audit"
              title="MD5 audit & duplicates"
              icon={
                md5Audit.missingMd5 > 0 || md5Audit.duplicateGroups.length > 0 ? (
                  <ShieldAlert size={13} className="text-amber-600 dark:text-amber-400" />
                ) : (
                  <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" />
                )
              }
              badge={
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                  {md5Audit.coveragePct}%
                </span>
              }
              infoLabel="About MD5 audit"
              info="Inspect loaded Google Drive files for duplicate MD5 checksums, missing hashes, or preview/write the md5-index.json manifest."
              open={openAudit}
              onToggle={() => setOpenAudit((v) => !v)}
            >
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                  <div className="rounded-lg border border-border/60 bg-background px-2 py-1.5">
                    <p className="text-muted-foreground">With MD5</p>
                    <p className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{md5Audit.withMd5}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background px-2 py-1.5">
                    <p className="text-muted-foreground">Missing</p>
                    <p className="font-mono font-semibold text-amber-700 dark:text-amber-300">{md5Audit.missingMd5}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-background px-2 py-1.5">
                    <p className="text-muted-foreground">Duplicates</p>
                    <p className="font-mono font-semibold text-rose-600 dark:text-rose-400">{md5Audit.duplicateGroups.length}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      ['duplicates', 'Duplicates'],
                      ['missing', 'Missing'],
                      ['manifest', 'Manifest'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setAuditTab(k)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        auditTab === k
                          ? 'border-primary/40 bg-primary/12 text-primary'
                          : 'border-border bg-background text-muted-foreground'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {auditTab !== 'manifest' && (
                  <Input
                    value={auditQuery}
                    onChange={(e) => setAuditQuery(e.target.value)}
                    placeholder="Filter…"
                    className="h-7 text-xs"
                  />
                )}

                {auditTab === 'duplicates' && (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto text-[11px]">
                    {filteredDuplicates.length === 0 ? (
                      <p className="py-2 text-muted-foreground">No duplicates.</p>
                    ) : (
                      filteredDuplicates.slice(0, 60).map((g) => (
                        <div key={g.md5} className="rounded-lg border border-border/60 bg-background p-2">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopyMd5(g.md5)}
                              className="inline-flex items-center gap-1 font-mono text-[10px] hover:text-primary"
                            >
                              {copiedMd5 === g.md5 ? <Check size={10} /> : <Copy size={10} />}
                              {g.md5.slice(0, 14)}…
                            </button>
                            <span className="text-muted-foreground">{g.files.length}×</span>
                          </div>
                          {g.files.map((f) => (
                            <p key={f.relativePath} className="truncate font-mono text-[10px] text-muted-foreground">
                              {f.relativePath}
                            </p>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {auditTab === 'missing' && (
                  <div className="max-h-44 space-y-1 overflow-y-auto text-[11px]">
                    {filteredMissing.length === 0 ? (
                      <p className="py-2 text-muted-foreground">All binary files have MD5.</p>
                    ) : (
                      <>
                        {filteredMissing.slice(0, missingLimit).map((f) => (
                          <div key={`${f.id}-${f.relativePath}`} className="flex items-center justify-between gap-2 rounded bg-background px-2 py-1">
                            <span className="flex min-w-0 items-center gap-1 truncate">
                              <AlertTriangle size={10} className="shrink-0 text-amber-500" />
                              <span className="truncate">{f.name}</span>
                            </span>
                            <a href={f.driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-primary hover:underline">
                              Drive
                            </a>
                          </div>
                        ))}
                        {filteredMissing.length > missingLimit && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 w-full text-xs"
                            onClick={() => setMissingLimit((n) => n + 50)}
                          >
                            Show more
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )}

                {auditTab === 'manifest' && (
                  <div className="space-y-2">
                    <p className="text-[11px] text-muted-foreground">
                      Includes <strong className="text-foreground">{manifestPreviewObj.summary.totalFiles}</strong> files
                      from {syncSelection.files.length > 0 ? 'selected folders' : 'loaded Drive tree'}.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={manifestPreviewObj.summary.totalFiles === 0}
                        title={`Download ${SYNC_MANIFEST_FILENAME} to your browser`}
                        onClick={() => downloadManifestJson(manifestPreviewObj)}
                      >
                        <Download size={11} />
                        Download {SYNC_MANIFEST_FILENAME}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 text-xs"
                        disabled={manifestPreviewObj.summary.totalFiles === 0 || isBusy}
                        title={`Write ${SYNC_MANIFEST_FILENAME} and dated snapshot directly inside ${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}`}
                        onClick={() => void handleWriteManifestNow()}
                      >
                        Save to {SYNC_ARTIFACT_DIRNAME}/
                      </Button>
                    </div>
                    {manifestNotice && <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{manifestNotice}</p>}
                  </div>
                )}
              </div>
            </SubDrawer>
          </div>
        </div>
      </SectionCard>

      {/* SECTION 2: LOCAL FOLDER */}
      <SectionCard
        id="sync-local-folder"
        title="2. Local Folder"
        icon={<HardDrive size={16} />}
        iconClass={ADMIN_TONE_STYLES.teal.iconBg}
        infoLabel="About Local Folder section"
        info={
          <>
            <p>
              Select either your <strong>Lambda Prep</strong> folder (with <strong>ICSE</strong> and{' '}
              <strong>ISC</strong> inside) or a parent folder above it.
            </p>
            <p className="mt-1.5">
              During sync, MD5 indexes and sync logs auto-save periodically (and keep dated history snapshots) inside{' '}
              <code className="font-mono">{lambdaPrepBase.displayLabel}/{SYNC_ARTIFACT_DIRNAME}/</code> so nothing is
              missed if paused or interrupted.
            </p>
          </>
        }
        badge={
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              rootHandle && dirPermission === 'granted'
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'bg-muted text-muted-foreground'
            }`}
          >
            {rootHandle
              ? dirPermission === 'granted'
                ? 'Ready'
                : 'Permission needed'
              : 'Not chosen'}
          </span>
        }
        actions={
          <>
            {rootHandle && dirPermission !== 'granted' && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isBusy}
                title="Re-authorize read/write access to your selected local folder"
                onClick={() => void handleGrantPermission()}
              >
                Grant access
              </Button>
            )}
            {localMd5Scanning ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                title="Cancel local MD5 update"
                onClick={() => localMd5AbortRef.current?.abort()}
              >
                <Square size={13} />
                Stop MD5
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!pickerSupported || isBusy}
                title={`Hash local files and update ${LOCAL_MD5_FILENAME} (and dated snapshot) inside ${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}/ without syncing`}
                onClick={() => void handleUpdateLocalMd5Only()}
              >
                <FileCheck2 size={14} />
                Update Local MD5
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!pickerSupported || isBusy}
              title="Pick your Lambda Prep folder (or a parent folder containing it)"
              onClick={() => void handleChooseFolder()}
            >
              <FolderOpen size={14} />
              {rootHandle ? 'Change folder' : 'Choose folder'}
            </Button>
            {rootHandle && !isBusy && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                title="Forget saved local folder handle (does not delete files)"
                onClick={() => void handleClearFolder()}
                aria-label="Clear local folder"
              >
                <Trash2 size={14} />
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3.5">
          {!pickerSupported && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              Use desktop Chrome, Edge, or Brave for direct local folder access.
            </div>
          )}

          {localMd5Notice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              {localMd5Notice}
            </div>
          )}

          {localMd5Scanning && localMd5Progress && (
            <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <Loader2 size={13} className="animate-spin text-primary" />
                  {localMd5Progress.phase === 'discovering'
                    ? `Scanning local files… ${localMd5Progress.scanned} found`
                    : `Updating ${LOCAL_MD5_FILENAME}… ${localMd5Progress.scanned} / ${localMd5Progress.total}`}
                </span>
                {localMd5Progress.phase === 'hashing' && localMd5Progress.total > 0 && (
                  <span className="tabular-nums text-muted-foreground">
                    {Math.round((localMd5Progress.scanned / localMd5Progress.total) * 100)}%
                  </span>
                )}
              </div>
              {localMd5Progress.phase === 'hashing' && localMd5Progress.total > 0 && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-150"
                    style={{
                      width: `${Math.min(100, Math.round((localMd5Progress.scanned / localMd5Progress.total) * 100))}%`,
                    }}
                  />
                </div>
              )}
              <p className="truncate font-mono text-[11px] text-muted-foreground">
                {localMd5Progress.currentFile}
              </p>
            </div>
          )}

          {/* Selected folder & options row */}
          <div className="grid gap-3 md:grid-cols-12">
            <div className="rounded-xl border border-border/70 bg-card px-3.5 py-2.5 md:col-span-5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Target path
                <InfoHint label="About target path">
                  Resource folders sync here. Dated MD5 manifests (<code className="font-mono">{SYNC_MANIFEST_FILENAME}</code>,{' '}
                  <code className="font-mono">{LOCAL_MD5_FILENAME}</code>) and{' '}
                  <code className="font-mono">{SYNC_LOG_FILENAME}</code> are stored in{' '}
                  <code className="font-mono">{SYNC_ARTIFACT_DIRNAME}/</code> right beside ICSE &amp; ISC.
                </InfoHint>
              </div>
              <p className="mt-1 truncate text-sm font-semibold text-foreground">
                {rootHandle ? lambdaPrepBase.displayLabel : 'No folder selected'}
              </p>
              {rootHandle && (
                <div className="mt-0.5 flex items-center gap-1.5">
                  <p className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
                    Artifacts: {lambdaPrepBase.displayLabel}/{SYNC_ARTIFACT_DIRNAME}/
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyArtifactPath()}
                    title="Copy artifacts folder path"
                    aria-label="Copy artifacts folder path"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {copiedArtifactPath ? (
                      <Check size={11} className="text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy size={11} />
                    )}
                  </button>
                </div>
              )}
              {dirError && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{dirError}</p>}
            </div>

            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border/70 bg-card px-3.5 py-2.5 md:col-span-3">
              <div>
                <label htmlFor="sync-workers-select" className="text-[11px] font-medium text-muted-foreground">
                  Workers
                </label>
                <select
                  id="sync-workers-select"
                  value={workerCount}
                  disabled={isBusy}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setWorkerCount(next);
                    persistSettings({ workers: next });
                  }}
                  className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground disabled:opacity-50"
                >
                  {[1, 2, 3, 4, 5, 6, 8].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="sync-speed-cap" className="text-[11px] font-medium text-muted-foreground">
                  Speed cap
                </label>
                <select
                  id="sync-speed-cap"
                  value={customSpeedMode || !speedPresetMatch ? 'custom' : String(speedCapBps)}
                  onChange={(e) => {
                    if (e.target.value === 'custom') {
                      setCustomSpeedMode(true);
                      if (!customSpeedKbps && speedCapBps > 0) {
                        setCustomSpeedKbps(String(Math.round(speedCapBps / 1024)));
                      }
                      return;
                    }
                    const next = Number(e.target.value);
                    setCustomSpeedMode(false);
                    setSpeedCapBps(next);
                    setCustomSpeedKbps('');
                    persistSettings({ cap: next });
                  }}
                  className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-1.5 text-xs text-foreground"
                >
                  {SPEED_CAP_PRESETS.map((p) => (
                    <option key={p.bps} value={String(p.bps)}>{p.label}</option>
                  ))}
                  <option value="custom">Custom…</option>
                </select>
              </div>
              {(customSpeedMode || !speedPresetMatch) && (
                <Input
                  type="number"
                  min={0}
                  step={64}
                  placeholder="KB/s (0 = unlimited)"
                  aria-label="Custom speed cap in KB/s"
                  value={customSpeedKbps}
                  onChange={(e) => {
                    setCustomSpeedKbps(e.target.value);
                    const kbps = Number(e.target.value);
                    if (e.target.value.trim() !== '' && Number.isFinite(kbps) && kbps >= 0) {
                      const next = Math.trunc(kbps * 1024);
                      setSpeedCapBps(next);
                      persistSettings({ cap: next });
                    }
                  }}
                  className="col-span-2 h-7 text-xs"
                />
              )}
            </div>

            <div className="flex flex-col justify-center gap-1.5 rounded-xl border border-border/70 bg-card px-3.5 py-2.5 text-xs md:col-span-4">
              <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={verifyLocalMd5First}
                  disabled={isBusy}
                  onChange={(e) => {
                    setVerifyLocalMd5First(e.target.checked);
                    persistSettings({ verifyMd5: e.target.checked });
                  }}
                  className="h-3.5 w-3.5 rounded border-border accent-primary disabled:opacity-50"
                />
                Verify local MD5s first
                <InfoHint label="About Verify local MD5s">
                  Computes real MD5 checksums for existing local files, saves{' '}
                  <code className="font-mono">{LOCAL_MD5_FILENAME}</code>, and replaces only files whose MD5 changed.
                </InfoHint>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={removeExtraLocalFiles}
                  disabled={isBusy}
                  onChange={(e) => {
                    setRemoveExtraLocalFiles(e.target.checked);
                    persistSettings({ removeExtra: e.target.checked });
                  }}
                  className="h-3.5 w-3.5 rounded border-border accent-primary disabled:opacity-50"
                />
                Remove extra files at end
                <InfoHint label="About Remove extra files">
                  Deletes local files inside fully loaded &amp; selected folders that are absent from Drive — only
                  after all downloads succeed cleanly. System files (<code className="font-mono">{SYNC_MANIFEST_FILENAME}</code>,{' '}
                  <code className="font-mono">{LOCAL_MD5_FILENAME}</code>,{' '}
                  <code className="font-mono">{SYNC_LOG_FILENAME}</code>) are never deleted.
                </InfoHint>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={dedupeByMd5}
                  disabled={isBusy}
                  onChange={(e) => {
                    setDedupeByMd5(e.target.checked);
                    persistSettings({ dedupe: e.target.checked });
                  }}
                  className="h-3.5 w-3.5 rounded border-border accent-primary disabled:opacity-50"
                />
                Skip duplicate MD5s
                <InfoHint label="About Skip duplicate MD5s">
                  Syncs only the first copy of files sharing an identical Drive MD5 checksum. Keep this off if you want
                  duplicate copies kept in separate subject folders.
                </InfoHint>
              </label>
            </div>
          </div>

          {/* Primary Sync Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-2.5">
            <div className="text-xs text-muted-foreground">
              <strong className="text-foreground">{syncSelection.files.length}</strong> files ·{' '}
              {formatBytes(selectedBytes)}
              {lastSavedAt && (
                <span className="ml-2 hidden sm:inline">
                  · Saved {new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
              {saveNotice && (
                <span className="ml-2 font-medium text-emerald-700 dark:text-emerald-300">{saveNotice}</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusy}
                title="Save selected folders and sync options to this browser"
                onClick={handleSaveOnly}
              >
                Save settings
              </Button>
              {!isActiveRun ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={!pickerSupported || isBusy || isTreeBusy || syncSelection.files.length === 0}
                  title={
                    syncSelection.files.length === 0
                      ? 'Select at least one Drive folder with files first'
                      : 'Verify local files, download new/changed PDFs, and clean extras if enabled'
                  }
                  onClick={() => void handleSaveAndStartSync()}
                >
                  <Play size={14} />
                  Start Sync
                </Button>
              ) : (
                <>
                  {isRunning ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      title="Pause active sync and flush manifest + log"
                      onClick={() => controllerRef.current?.pause()}
                    >
                      <Pause size={14} />
                      Pause
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      title="Resume paused sync"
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
                    title="Stop sync immediately and save sync-log.txt"
                    onClick={() => controllerRef.current?.cancel()}
                  >
                    <Square size={14} />
                    Stop
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Live Sync Progress & Exportable Logs */}
          {progress && (
            <div className="space-y-3 rounded-xl border border-border/70 bg-card p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  {progress.status === 'running' ? (
                    <Loader2 size={14} className="animate-spin text-primary" />
                  ) : progress.status === 'paused' ? (
                    <Pause size={14} className="text-amber-600 dark:text-amber-400" />
                  ) : progress.status === 'cancelled' ? (
                    <Square size={13} className="text-muted-foreground" />
                  ) : progress.status === 'error' || progress.failedFiles > 0 ? (
                    <AlertTriangle size={14} className="text-rose-600 dark:text-rose-400" />
                  ) : (
                    <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span className="font-semibold capitalize text-foreground">
                    {progress.status === 'running'
                      ? progress.phase
                      : progress.status === 'completed' && progress.failedFiles > 0
                        ? 'Completed with errors'
                        : progress.status}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {overallPct}% · {progress.processedFiles}/{progress.totalFiles}
                  </span>
                </div>
                <span className="flex items-center gap-2 tabular-nums text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock size={11} />
                    {formatElapsedMmSs(elapsedSeconds)}
                  </span>
                  <span>·</span>
                  <span>{formatSpeed(progress.aggregateSpeedBps)} · ETA {formatEta(progress.etaSeconds)}</span>
                </span>
              </div>

              {progress.error && (
                <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300">
                  {progress.error}
                </p>
              )}

              {progress.phase === 'verifying' && progress.verifyProgress && (
                <p className="truncate font-mono text-[11px] text-primary">
                  {progress.verifyProgress.phase === 'discovering'
                    ? `Scanning… ${progress.verifyProgress.scanned} files`
                    : `Hashing ${progress.verifyProgress.scanned}/${progress.verifyProgress.total} · ${progress.verifyProgress.currentFile}`}
                </p>
              )}

              {progress.phase === 'cleaning' && progress.extraTotal > 0 && (
                <p className="truncate font-mono text-[11px] text-rose-600 dark:text-rose-400">
                  Removing extra files… {progress.extraProcessed}/{progress.extraTotal}
                </p>
              )}

              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-200"
                  style={{ width: `${overallPct}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs sm:grid-cols-5">
                <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                  <p className="text-[10px] text-muted-foreground">New</p>
                  <p className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{progress.downloadedFiles}</p>
                </div>
                <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                  <p className="text-[10px] text-muted-foreground">Replaced</p>
                  <p className="font-mono font-semibold text-amber-700 dark:text-amber-300">{progress.replacedFiles}</p>
                </div>
                <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                  <p className="text-[10px] text-muted-foreground">Unchanged</p>
                  <p className="font-mono font-semibold text-foreground">{progress.skippedFiles}</p>
                </div>
                <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                  <p className="text-[10px] text-muted-foreground">Removed</p>
                  <p className="font-mono font-semibold text-rose-600 dark:text-rose-400">{progress.removedExtraFiles}</p>
                </div>
                <div className="rounded-lg bg-muted/40 px-2 py-1.5">
                  <p className="text-[10px] text-muted-foreground">Failed</p>
                  <p className="font-mono font-semibold text-rose-600 dark:text-rose-400">{progress.failedFiles}</p>
                </div>
              </div>

              {isActiveRun && (
                <div className="grid gap-2 sm:grid-cols-3">
                  {progress.workers.map((w) => {
                    const pct = w.bytesTotal ? Math.min(100, Math.round((w.bytesDone / w.bytesTotal) * 100)) : 0;
                    return (
                      <div key={w.id} className="rounded-lg border border-border/60 bg-background p-2 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">W{w.id}</span>
                          <span className="text-muted-foreground">{w.speedBps > 0 ? formatSpeed(w.speedBps) : w.status}</span>
                        </div>
                        <p className="mt-0.5 truncate text-muted-foreground">{w.fileName ?? 'Idle'}</p>
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <ScrollText size={12} />
                  {progress.fullLog.length} entries
                  {progress.logWrittenAt && ` · auto-saved to ${SYNC_ARTIFACT_DIRNAME}/`}
                  {logNotice && <span className="font-medium text-emerald-700 dark:text-emerald-300">· {logNotice}</span>}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={progress.fullLog.length === 0}
                    title="Copy full sync log to clipboard"
                    onClick={() => void handleCopySyncLog()}
                  >
                    {copiedLog ? <Check size={11} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={11} />}
                    {copiedLog ? 'Copied' : 'Copy log'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={autoScrollLog ? 'secondary' : 'outline'}
                    className="h-7 px-2 text-xs"
                    aria-pressed={autoScrollLog}
                    title="Keep the latest log entries pinned in view"
                    onClick={() => setAutoScrollLog((prev) => !prev)}
                  >
                    Auto-scroll
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={progress.fullLog.length === 0}
                    title={`Download chronological ${SYNC_LOG_FILENAME}`}
                    onClick={handleExportSyncLogTxt}
                  >
                    <Download size={11} />
                    Export .txt
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={progress.fullLog.length === 0}
                    title="Download structured sync-log.json"
                    onClick={handleExportSyncLogJson}
                  >
                    <FileJson size={11} />
                    Export .json
                  </Button>
                  {rootHandle && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={progress.fullLog.length === 0}
                      title={`Write ${SYNC_LOG_FILENAME} and dated snapshot into ${lambdaPrepBase.displayLabel}/${SYNC_ARTIFACT_DIRNAME}`}
                      onClick={() => void handleSaveLogToFolder()}
                    >
                      Save to {SYNC_ARTIFACT_DIRNAME}/
                    </Button>
                  )}
                  {!isActiveRun && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      title="Dismiss finished sync summary"
                      onClick={handleClearProgress}
                    >
                      <X size={11} />
                      Clear
                    </Button>
                  )}
                </div>
              </div>

              {progress.recentLog.length > 0 && (
                <div
                  ref={recentLogRef}
                  className="max-h-40 overflow-y-auto rounded-lg border border-border/60 bg-muted/20 p-2 font-mono text-[11px]"
                >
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
                      <span className="mr-2 opacity-60">{item.ts}</span>
                      {item.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SectionCard>

      {/* SECTION 3: CROSS-SYNC */}
      <SectionCard
        id="sync-cross-verify"
        title="3. Cross-Sync"
        icon={<FileDiff size={16} />}
        iconClass={ADMIN_TONE_STYLES.violet.iconBg}
        infoLabel="About Cross-Sync section"
        info={
          <>
            <p>
              Dry-run comparison between your PC folder and the selected Google Drive folders. Nothing is modified or
              deleted until you click <strong>Apply changes</strong>.
            </p>
            <p className="mt-1.5">
              Saves <code className="font-mono">{LOCAL_MD5_FILENAME}</code> (and a dated snapshot) inside{' '}
              <strong className="font-mono">{lambdaPrepBase.displayLabel}/{SYNC_ARTIFACT_DIRNAME}/</strong> first,
              then flags changed MD5s, missing files, extra local files, and unchanged matches.
            </p>
          </>
        }
        badge={
          crossDiff && (
            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-primary">
              {crossDiff.stats.replaceCount + crossDiff.stats.downloadCount + (removeExtraLocalFiles ? crossDiff.stats.extraCount : 0)} pending
            </span>
          )
        }
        actions={
          <>
            {crossScanning ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                title="Cancel local MD5 comparison scan"
                onClick={() => crossAbortRef.current?.abort()}
              >
                <Square size={13} />
                Stop scan
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!pickerSupported || isBusy || isTreeBusy || syncSelection.files.length === 0}
                title={
                  syncSelection.files.length === 0
                    ? 'Select at least one Drive folder with files first'
                    : 'Hash local files and compare MD5s against selected Google Drive folders'
                }
                onClick={() => void handleRunCrossSyncVerify()}
              >
                <FileCheck2 size={14} />
                Compare Drive vs Local
              </Button>
            )}
            {crossDiff && !crossScanning && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  title="Download cross-sync-diff.json report"
                  onClick={() => downloadJsonFile('cross-sync-diff.json', crossDiff)}
                >
                  <Download size={13} />
                  Diff JSON
                </Button>
                {localInventory && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    title={`Download hashed ${LOCAL_MD5_FILENAME} inventory`}
                    onClick={() => downloadJsonFile(LOCAL_MD5_FILENAME, localInventory)}
                  >
                    <FileJson size={13} />
                    Local MD5
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    isBusy ||
                    isCrossDiffStale ||
                    (crossDiff.stats.downloadCount === 0 &&
                      crossDiff.stats.replaceCount === 0 &&
                      (!removeExtraLocalFiles || crossDiff.stats.extraCount === 0))
                  }
                  title={
                    isCrossDiffStale
                      ? 'Selection changed since last compare — click Compare Drive vs Local again'
                      : 'Download new/changed files and remove extras (if enabled) using this diff'
                  }
                  onClick={() => void handleSaveAndStartSync(crossDiff)}
                >
                  <Play size={13} />
                  Apply changes
                </Button>
              </>
            )}
          </>
        }
      >
        <div className="space-y-3">
          {isCrossDiffStale && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
              <span>Selected folders or options changed since this comparison. Re-compare before applying.</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={isBusy || isTreeBusy || syncSelection.files.length === 0}
                onClick={() => void handleRunCrossSyncVerify()}
              >
                Re-compare
              </Button>
            </div>
          )}

          {crossError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
              {crossError}
            </div>
          )}

          {crossScanning && crossScanProgress && (
            <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <Loader2 size={13} className="animate-spin text-primary" />
                  {crossScanProgress.phase === 'discovering'
                    ? `Scanning… ${crossScanProgress.scanned} files`
                    : `Hashing ${crossScanProgress.scanned} / ${crossScanProgress.total}`}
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
              <p className="truncate font-mono text-[11px] text-muted-foreground">{crossScanProgress.currentFile}</p>
            </div>
          )}

          {!crossDiff && !crossScanning && (
            <p className="rounded-xl border border-dashed border-border bg-card/40 px-4 py-6 text-center text-xs text-muted-foreground">
              Click <strong>Compare Drive vs Local</strong> to see changed, missing, and extra files before syncing.
            </p>
          )}

          {crossDiff && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Replace</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {crossDiff.stats.replaceCount}
                  </p>
                  <p className="text-[10px] text-muted-foreground">{formatBytes(crossDiff.stats.replaceBytes)}</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Download</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-primary">
                    {crossDiff.stats.downloadCount}
                  </p>
                  <p className="text-[10px] text-muted-foreground">{formatBytes(crossDiff.stats.downloadBytes)}</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">
                    Extra {removeExtraLocalFiles ? '(remove)' : '(keep)'}
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                    {crossDiff.stats.extraCount}
                  </p>
                  <p className="text-[10px] text-muted-foreground">{formatBytes(crossDiff.stats.extraBytes)}</p>
                </div>
                <div className="rounded-xl border border-border/70 bg-card px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Unchanged</p>
                  <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {crossDiff.stats.unchangedCount}
                  </p>
                  <p className="text-[10px] text-muted-foreground">{crossDiff.stats.totalLocalFiles} local</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Cross-sync diff tabs">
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
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        crossTab === tabKey
                          ? 'border-primary/40 bg-primary/12 text-primary'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative min-w-[160px] flex-1 sm:max-w-[220px]">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={crossQuery}
                    onChange={(e) => setCrossQuery(e.target.value)}
                    placeholder="Filter…"
                    className="h-7 pl-8 text-xs"
                  />
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto divide-y divide-border/60 rounded-xl border border-border/70 bg-card text-xs">
                {(() => {
                  const q = crossQuery.trim().toLowerCase();
                  if (crossTab === 'changed') {
                    const rows = crossDiff.toReplace.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                    if (rows.length === 0) return <p className="p-3 text-muted-foreground">No changed files.</p>;
                    return (
                      <>
                        {rows.slice(0, 150).map((r) => (
                          <div key={r.relativePath} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{r.relativePath}</span>
                            <span className="shrink-0 font-mono text-[10px] text-amber-700 dark:text-amber-300">
                              {r.localMd5.slice(0, 8)} → {r.driveMd5 ? r.driveMd5.slice(0, 8) : `${r.driveSize ?? '?'} B`}
                            </span>
                          </div>
                        ))}
                        {rows.length > 150 && (
                          <p className="px-3 py-2 text-[11px] text-muted-foreground">
                            Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                          </p>
                        )}
                      </>
                    );
                  }
                  if (crossTab === 'missing') {
                    const rows = crossDiff.toDownload.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                    if (rows.length === 0) return <p className="p-3 text-muted-foreground">No missing files.</p>;
                    return (
                      <>
                        {rows.slice(0, 150).map((r) => (
                          <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-1.5">
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{r.relativePath}</span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {r.driveSize ? formatBytes(r.driveSize) : '—'}
                            </span>
                          </div>
                        ))}
                        {rows.length > 150 && (
                          <p className="px-3 py-2 text-[11px] text-muted-foreground">
                            Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                          </p>
                        )}
                      </>
                    );
                  }
                  if (crossTab === 'extra') {
                    const rows = crossDiff.extraLocal.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                    if (rows.length === 0) return <p className="p-3 text-muted-foreground">No extra local files.</p>;
                    return (
                      <>
                        {rows.slice(0, 150).map((r) => (
                          <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-1.5">
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-rose-700 dark:text-rose-300">{r.relativePath}</span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {r.md5.slice(0, 8)} · {formatBytes(r.size)}
                            </span>
                          </div>
                        ))}
                        {rows.length > 150 && (
                          <p className="px-3 py-2 text-[11px] text-muted-foreground">
                            Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                          </p>
                        )}
                      </>
                    );
                  }
                  const rows = crossDiff.unchanged.filter((r) => !q || r.relativePath.toLowerCase().includes(q));
                  if (rows.length === 0) return <p className="p-3 text-muted-foreground">No unchanged matches.</p>;
                  return (
                    <>
                      {rows.slice(0, 150).map((r) => (
                        <div key={r.relativePath} className="flex items-center justify-between gap-2 px-3 py-1.5">
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/80">{r.relativePath}</span>
                          <span className="shrink-0 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                            {r.localMd5.slice(0, 8)} · {formatBytes(r.localSize)}
                          </span>
                        </div>
                      ))}
                      {rows.length > 150 && (
                        <p className="px-3 py-2 text-[11px] text-muted-foreground">
                          Showing first 150 of {rows.length} items — export Diff JSON for the full list.
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </SectionCard>
    </div>
  );
}

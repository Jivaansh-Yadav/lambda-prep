import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Info,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  buildDriveFolderUrl,
  getFolderSelectionState,
  liveDriveNodeToSyncFolderNode,
  type LiveDriveFolderNode,
  type SyncFolderNode,
} from '@/lib/resource-sync';
import { formatSyncBytes } from './sync-panel-helpers';

/** Hover/focus/tap info icon rendered in a viewport-clamped portal so it never clips off-screen. */
export function InfoHint({ label, children }: { label: string; children: React.ReactNode }) {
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
export function SectionCard({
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
export function SubDrawer({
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

export function FolderTreeCheckbox({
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

export function LiveDriveTreeBranch({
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
            {node.loaded || node.totalBytes > 0 ? formatSyncBytes(node.totalBytes) : '—'}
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
                {file.size ? formatSyncBytes(file.size) : '—'}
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

export function ExtraFolderTreeBranch({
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
          <span className="hidden min-w-[56px] text-right sm:inline">{formatSyncBytes(node.totalBytes)}</span>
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

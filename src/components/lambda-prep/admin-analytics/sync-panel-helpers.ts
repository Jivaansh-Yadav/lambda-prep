import type { LiveDriveFolderNode, SyncFolderNode } from '@/lib/resource-sync';
import { formatCompactBytes } from '@/lib/pdf-range-transport';

export function formatSyncBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  return formatCompactBytes(bytes);
}

export const SPEED_CAP_PRESETS: Array<{ label: string; bps: number }> = [
  { label: 'Unlimited', bps: 0 },
  { label: '256 KB/s', bps: 256 * 1024 },
  { label: '512 KB/s', bps: 512 * 1024 },
  { label: '1 MB/s', bps: 1024 * 1024 },
  { label: '2 MB/s', bps: 2 * 1024 * 1024 },
  { label: '5 MB/s', bps: 5 * 1024 * 1024 },
  { label: '10 MB/s', bps: 10 * 1024 * 1024 },
];

export function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatElapsedMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function filterLiveTreeByQuery(node: LiveDriveFolderNode, query: string): LiveDriveFolderNode | null {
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

export function filterTreeByQuery(nodes: readonly SyncFolderNode[], query: string): SyncFolderNode[] {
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

export function filterLiveTreeBySelected(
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

export function filterTreeBySelected(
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

export function collectLiveFolderPaths(node: LiveDriveFolderNode | null): string[] {
  if (!node) return [];
  const out: string[] = [];
  const walk = (n: LiveDriveFolderNode) => {
    out.push(n.path);
    for (const c of n.children) walk(c);
  };
  walk(node);
  return out;
}

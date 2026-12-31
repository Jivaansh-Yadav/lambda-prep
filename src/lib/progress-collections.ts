import type { PaperChecklistStatus } from './study-companion';
import type { UniqueBookmarkEntry } from './study-storage';
import type { ResourceSearchHit } from './resources-data';

export interface ProgressCollectionItem {
  key: string;
  fileId: string;
  fileName: string;
  classLabel: string | null;
  href: string;
  status: PaperChecklistStatus;
  isBookmarked: boolean;
  sizeBytes?: number | null;
}

export interface ProgressCollectionsGrouped {
  will_do: ProgressCollectionItem[];
  in_progress: ProgressCollectionItem[];
  done: ProgressCollectionItem[];
  total: number;
}

export const PROGRESS_SECTION_ORDER: readonly PaperChecklistStatus[] = [
  'will_do',
  'in_progress',
  'done',
];

function extractMd5FromHref(href: string): string | null {
  try {
    const url = new URL(href, 'https://lambdaprep.local');
    const md5 = url.searchParams.get('md5');
    return md5 ? md5.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export function buildLibraryItemHref(hit: ResourceSearchHit): string {
  const path = hit.source === 'cisce' ? '/resources/cisce' : '/resources/community';
  const params = new URLSearchParams();
  params.set('class', hit.classSlug);
  params.set('subject', hit.subject);
  if (hit.item.md5Checksum) {
    params.set('md5', hit.item.md5Checksum);
  }
  params.set('file', hit.item.id);
  return `${path}?${params.toString()}`;
}

/**
 * Groups all items with a study checklist status (`will_do`, `in_progress`, `done`)
 * into three ordered collections. Prefers bookmark metadata when present, falls back
 * to the global resource index for non-bookmarked files, and omits stale unknown IDs
 * until the library index finishes loading (unless `includeUnresolved` is true).
 */
export function groupProgressCollections(options: {
  checklist: Readonly<Record<string, PaperChecklistStatus>>;
  bookmarks: readonly UniqueBookmarkEntry[];
  libraryHits?: readonly ResourceSearchHit[];
  classLabelBySlug?: ReadonlyMap<string, string>;
  query?: string;
}): ProgressCollectionsGrouped {
  const {
    checklist,
    bookmarks,
    libraryHits = [],
    classLabelBySlug,
    query = '',
  } = options;

  const needle = query.trim().toLowerCase();

  const bookmarkByKey = new Map<string, UniqueBookmarkEntry>();
  for (const b of bookmarks) {
    bookmarkByKey.set(b.fileId, b);
    const md5 = extractMd5FromHref(b.href);
    if (md5) bookmarkByKey.set(md5, b);
  }

  const libraryByKey = new Map<string, ResourceSearchHit>();
  for (const hit of libraryHits) {
    if (!libraryByKey.has(hit.item.id)) libraryByKey.set(hit.item.id, hit);
    if (hit.item.md5Checksum) {
      const lower = hit.item.md5Checksum.toLowerCase();
      if (!libraryByKey.has(lower)) libraryByKey.set(lower, hit);
    }
  }

  const grouped: ProgressCollectionsGrouped = {
    will_do: [],
    in_progress: [],
    done: [],
    total: 0,
  };

  const seenFileIds = new Set<string>();

  for (const [rawKey, status] of Object.entries(checklist)) {
    if (status !== 'will_do' && status !== 'in_progress' && status !== 'done') continue;
    const bm = bookmarkByKey.get(rawKey) ?? bookmarkByKey.get(rawKey.toLowerCase());
    const hit = !bm
      ? libraryByKey.get(rawKey) ?? libraryByKey.get(rawKey.toLowerCase())
      : undefined;

    let item: ProgressCollectionItem | null = null;
    if (bm) {
      item = {
        key: rawKey,
        fileId: bm.fileId,
        fileName: bm.fileName,
        classLabel: bm.classLabel ?? null,
        href: bm.href,
        status,
        isBookmarked: true,
      };
    } else if (hit) {
      const boardLabel = classLabelBySlug?.get(hit.classSlug) ?? hit.classSlug;
      item = {
        key: rawKey,
        fileId: hit.item.id,
        fileName: hit.item.name,
        classLabel: [boardLabel, hit.subject].filter(Boolean).join(' · '),
        href: buildLibraryItemHref(hit),
        status,
        isBookmarked: false,
        sizeBytes: hit.item.size != null ? Number(hit.item.size) : null,
      };
    }

    if (!item || seenFileIds.has(item.fileId)) continue;
    seenFileIds.add(item.fileId);

    if (needle) {
      const haystack = `${item.fileName} ${item.classLabel ?? ''}`.toLowerCase();
      if (!haystack.includes(needle)) continue;
    }

    grouped[status].push(item);
    grouped.total += 1;
  }

  for (const s of PROGRESS_SECTION_ORDER) {
    grouped[s].sort((a, b) => a.fileName.localeCompare(b.fileName));
  }

  return grouped;
}

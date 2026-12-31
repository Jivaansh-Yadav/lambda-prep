// resource-lookup-server.ts
//
// Server-only helper that resolves a Drive file id (as stored in
// resource_ratings/resource_comments/resource_views/resource_shares) back
// to a human-readable file name + class label, for the admin "Resource
// stats" panel. Those tables only ever stored the bare Drive file id —
// fine for the app's own per-file lookups (always scoped to one file at a
// time) but not admin-friendly on its own: an id tells a reviewer nothing
// about which file or class it is without manually resolving the Drive
// link.
//
// Builds one in-memory index (file id -> { name, classLabel }) by walking
// every indexed resources dataset (both sources, every class) — the same data
// sources the public Resources pages themselves read from — and caches
// it in module scope, since the dataset only changes when the app is
// redeployed (e.g. after an "Update resource datasets" run), not between
// requests within the same server instance.
import { classes } from "./lambda-prep";
import {
  flattenFolderFiles,
  hasResourceDataset,
  loadResourceManifest,
  loadResourceMisc,
  loadResourceSubject,
  type ResourceFolderNode,
  type ResourceItem,
} from "./resources-data";
import {
  buildDriveFileUrl,
  sanitizePathSegment,
  sanitizeRelativeFolderPath,
  type SyncFileEntry,
} from "./resource-sync";

export type FileKeySource = "md5" | "alt_fingerprint" | "file_id";

export type FileLocation = {
  name: string;
  classLabel: string;
  /** Slug of the class the file was indexed under ("icse-10"), or null when
   * the id is not in any dataset (an orphaned counter row). */
  classSlug: string | null;
  /** Display name of the subject, or null when the folder carries none. */
  subject: string | null;
  /** Which collection the file came from; null when the id is unknown. */
  source: "cisce" | "community" | null;
  /** File byte length (when present in the crawl JSON) for O(1) 2 MB block slicing. */
  size?: number | null | undefined;
  /** Drive content hash (when present in the crawl JSON) for immutable edge caching. */
  md5Checksum?: string | null | undefined;
  /** Drive MIME type so native Google Workspace docs aren't flagged as missing binary MD5s. */
  mimeType?: string | null | undefined;
};

export type IndexedFileLocation = FileLocation & {
  fileId: string;
  keySource: FileKeySource;
  altKey: string | null;
};

export interface DuplicateFileInfo {
  fileId: string;
  name: string;
  classLabel: string;
  classSlug: string | null;
  subject: string | null;
  source: "cisce" | "community" | null;
  size?: number | null | undefined;
  md5Checksum?: string | null | undefined;
  href: string;
  driveUrl: string;
}

export interface FileDuplicateReport {
  fileId: string;
  md5Checksum: string | null;
  keySource: FileKeySource;
  altKey: string | null;
  /** Total copies in this content group including the file itself (>= 1). */
  duplicateCount: number;
  /** Other indexed files sharing the exact same MD5 checksum. */
  duplicates: DuplicateFileInfo[];
}

export interface CatalogDuplicateSummary {
  duplicateGroups: number;
  duplicateExtraFiles: number;
  nonMd5Count: number;
  altKeyCount: number;
}

function parsePositiveByteSize(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

function normalizeMd5(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return /^[a-f0-9]{32}$/.test(trimmed) ? trimmed : null;
}

function isGoogleAppsMimeType(mimeType: string | null | undefined): boolean {
  return typeof mimeType === "string" && mimeType.toLowerCase().startsWith("application/vnd.google-apps.");
}

function normalizeNameKey(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Deterministic alternate key for files without a Drive MD5 checksum
 * (e.g. native Google Docs/Sheets/Slides or missing checksums).
 */
export function buildAltFingerprint(loc: {
  source?: "cisce" | "community" | null | undefined;
  classSlug?: string | null | undefined;
  name?: string | null | undefined;
  mimeType?: string | null | undefined;
  size?: number | null | undefined;
}): string | null {
  const nameKey = normalizeNameKey(loc.name);
  const classSlug = (loc.classSlug ?? "").trim().toLowerCase();
  if (!nameKey || !classSlug) return null;
  const source = (loc.source ?? "").trim().toLowerCase();
  const mime = (loc.mimeType ?? "").trim().toLowerCase();
  const size = loc.size && loc.size > 0 ? String(Math.trunc(loc.size)) : "";
  return `alt:${source}:${classSlug}:${nameKey}:${mime}:${size}`;
}

/** Builds an exact per-file route href using `?file=` so clicking a duplicate opens THAT copy. */
function buildExactDuplicateHref(loc: IndexedFileLocation): string {
  const sourcePath = loc.source === "cisce" ? "/resources/cisce" : "/resources/community";
  const q = new URLSearchParams();
  if (loc.classSlug) q.set("class", loc.classSlug);
  if (loc.subject) q.set("subject", loc.subject);
  q.set("file", loc.fileId);
  return `${sourcePath}?${q.toString()}`;
}

interface CatalogIndices {
  byId: Map<string, FileLocation>;
  byIdIndexed: Map<string, IndexedFileLocation>;
  byMd5: Map<string, IndexedFileLocation>;
  byMd5All: Map<string, IndexedFileLocation[]>;
  byAltAll: Map<string, IndexedFileLocation[]>;
  byClassAndName: Map<string, IndexedFileLocation>;
}

let indexPromise: Promise<CatalogIndices> | null = null;

function classLabel(board: string, grade: string): string {
  return `${board} Class ${grade}`;
}

async function buildIndices(): Promise<CatalogIndices> {
  const byId = new Map<string, FileLocation>();
  const byIdIndexed = new Map<string, IndexedFileLocation>();
  const byMd5 = new Map<string, IndexedFileLocation>();
  const byMd5All = new Map<string, IndexedFileLocation[]>();
  const byAltAll = new Map<string, IndexedFileLocation[]>();
  const byClassAndName = new Map<string, IndexedFileLocation>();

  const register = (id: string, loc: FileLocation) => {
    // Deduplicate identical fileId entries if a shortcut/folder mirrors the same ID.
    if (byIdIndexed.has(id)) return;
    byId.set(id, loc);

    const md5 = normalizeMd5(loc.md5Checksum);
    const altKey = buildAltFingerprint(loc);
    const keySource: FileKeySource = md5 ? "md5" : altKey ? "alt_fingerprint" : "file_id";
    const indexed: IndexedFileLocation = { ...loc, fileId: id, keySource, altKey };
    byIdIndexed.set(id, indexed);

    if (md5) {
      if (!byMd5.has(md5)) byMd5.set(md5, indexed);
      const bucket = byMd5All.get(md5);
      if (bucket) bucket.push(indexed);
      else byMd5All.set(md5, [indexed]);
    }
    if (altKey) {
      const altBucket = byAltAll.get(altKey);
      if (altBucket) altBucket.push(indexed);
      else byAltAll.set(altKey, [indexed]);
    }
    const nameKey = normalizeNameKey(loc.name);
    if (nameKey && loc.classSlug) {
      const composite = `${loc.source ?? ""}|${loc.classSlug}|${nameKey}`;
      if (!byClassAndName.has(composite)) {
        byClassAndName.set(composite, indexed);
      }
      const loose = `|${loc.classSlug}|${nameKey}`;
      if (!byClassAndName.has(loose)) {
        byClassAndName.set(loose, indexed);
      }
    }
  };

  for (const source of ["cisce", "community"] as const) {
    for (const cls of classes) {
      if (!hasResourceDataset(source, cls.slug)) continue;
      const label = classLabel(cls.board, cls.grade);
      const manifest = await loadResourceManifest(source, cls.slug);
      if (!manifest) continue;

      for (const { subject } of manifest.subjects) {
        const entry = await loadResourceSubject(source, cls.slug, subject);
        if (!entry) continue;
        const location = { classLabel: label, classSlug: cls.slug, subject, source };
        for (const item of entry.items) {
          register(item.id, {
            name: item.name,
            size: parsePositiveByteSize(item.size),
            md5Checksum: normalizeMd5(item.md5Checksum),
            mimeType: item.mimeType ?? null,
            ...location,
          });
        }
        for (const folder of entry.editorFolders ?? []) {
          for (const item of flattenFolderFiles(folder)) {
            register(item.id, {
              name: item.name,
              size: parsePositiveByteSize(item.size),
              md5Checksum: normalizeMd5(item.md5Checksum),
              mimeType: item.mimeType ?? null,
              ...location,
            });
          }
        }
      }
      if (manifest.miscCount > 0) {
        const misc = await loadResourceMisc(source, cls.slug);
        for (const item of misc) {
          register(item.id, {
            name: item.name,
            size: parsePositiveByteSize(item.size),
            md5Checksum: normalizeMd5(item.md5Checksum),
            mimeType: item.mimeType ?? null,
            classLabel: label,
            classSlug: cls.slug,
            subject: null,
            source,
          });
        }
      }
    }
  }

  return { byId, byIdIndexed, byMd5, byMd5All, byAltAll, byClassAndName };
}

function getIndices(): Promise<CatalogIndices> {
  if (!indexPromise) indexPromise = buildIndices();
  return indexPromise;
}

/** Returns the cached file-id -> {name, classLabel} index, building it on
 * first use. */
async function getIndex(): Promise<Map<string, FileLocation>> {
  return (await getIndices()).byId;
}

/** Resolves a single Drive file id to its display name + class label, if
 * it's found in any indexed dataset. Returns a clearly-labeled fallback
 * (rather than throwing or returning undefined) when the id predates the
 * dataset, or was removed from Drive since the last crawl — a stats row
 * should always render something, even for an orphaned id. */
export async function resolveFileLocation(fileId: string): Promise<FileLocation> {
  const index = await getIndex();
  return (
    index.get(fileId) ?? {
      name: "Unknown file",
      classLabel: "Unknown class",
      classSlug: null,
      subject: null,
      source: null,
      md5Checksum: null,
      mimeType: null,
    }
  );
}

/** Resolves a resource from its 32-char hex MD5 checksum, disambiguating duplicates
 * with optional `(source, classSlug, fileName)` hints instead of blindly taking first match. */
export async function resolveFileByMd5(
  md5: string,
  hint?: {
    fileName?: string | null | undefined;
    classSlug?: string | null | undefined;
    source?: string | null | undefined;
  },
): Promise<IndexedFileLocation | null> {
  const normalized = normalizeMd5(md5);
  if (!normalized) return null;
  const { byMd5All } = await getIndices();
  const candidates = byMd5All.get(normalized);
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1 || !hint) return candidates[0] ?? null;

  const nameKey = normalizeNameKey(hint.fileName);
  const classSlug = hint.classSlug?.trim() || "";
  const source = hint.source?.trim() || "";

  if (source && classSlug && nameKey) {
    const exact = candidates.find(
      (c) => c.source === source && c.classSlug === classSlug && normalizeNameKey(c.name) === nameKey,
    );
    if (exact) return exact;
  }
  if (classSlug && nameKey) {
    const sameClass = candidates.find(
      (c) => c.classSlug === classSlug && normalizeNameKey(c.name) === nameKey,
    );
    if (sameClass) return sameClass;
  }
  if (nameKey) {
    const sameName = candidates.find((c) => normalizeNameKey(c.name) === nameKey);
    if (sameName) return sameName;
  }
  return candidates[0] ?? null;
}

/** Resolves duplicate MD5 siblings and key provenance (`md5` | `alt_fingerprint` | `file_id`)
 * for a given file ID directly from the in-memory catalog index (zero D1 cost). */
export async function resolveDuplicateFiles(fileId: string): Promise<FileDuplicateReport> {
  const { byIdIndexed, byMd5All } = await getIndices();
  const current = byIdIndexed.get(fileId);
  if (!current) {
    return {
      fileId,
      md5Checksum: null,
      keySource: "file_id",
      altKey: null,
      duplicateCount: 1,
      duplicates: [],
    };
  }

  const md5 = normalizeMd5(current.md5Checksum);
  const group = md5 ? byMd5All.get(md5) ?? [current] : [current];
  const others = group
    .filter((entry) => entry.fileId !== fileId)
    .map((entry): DuplicateFileInfo => ({
      fileId: entry.fileId,
      name: entry.name,
      classLabel: entry.classLabel,
      classSlug: entry.classSlug,
      subject: entry.subject,
      source: entry.source,
      size: entry.size ?? null,
      md5Checksum: entry.md5Checksum ?? null,
      href: buildExactDuplicateHref(entry),
      driveUrl: buildDriveFileUrl(entry.fileId),
    }))
    .sort((a, b) => a.classLabel.localeCompare(b.classLabel) || a.name.localeCompare(b.name));

  return {
    fileId,
    md5Checksum: md5,
    keySource: current.keySource,
    altKey: current.altKey,
    duplicateCount: others.length + 1,
    duplicates: others,
  };
}

/** Read-time metadata enrichment for admin analytics rows (zero D1 schema/write cost). */
export async function resolveFileKeyMeta(fileId: string): Promise<{
  keySource: FileKeySource;
  altKey: string | null;
  duplicateCount: number;
}> {
  const { byIdIndexed, byMd5All } = await getIndices();
  const current = byIdIndexed.get(fileId);
  if (!current) return { keySource: "file_id", altKey: null, duplicateCount: 1 };
  const md5 = normalizeMd5(current.md5Checksum);
  const count = md5 ? byMd5All.get(md5)?.length ?? 1 : 1;
  return { keySource: current.keySource, altKey: current.altKey, duplicateCount: count };
}

/** Summarizes duplicate MD5 groups and non-MD5 alternate-key coverage across the catalog. */
export async function getCatalogDuplicateSummary(): Promise<CatalogDuplicateSummary> {
  const { byIdIndexed, byMd5All } = await getIndices();
  let duplicateGroups = 0;
  let duplicateExtraFiles = 0;
  for (const group of byMd5All.values()) {
    if (group.length > 1) {
      duplicateGroups += 1;
      duplicateExtraFiles += group.length - 1;
    }
  }
  let nonMd5Count = 0;
  let altKeyCount = 0;
  for (const item of byIdIndexed.values()) {
    if (item.keySource !== "md5") {
      nonMd5Count += 1;
      if (item.keySource === "alt_fingerprint") altKeyCount += 1;
    }
  }
  return { duplicateGroups, duplicateExtraFiles, nonMd5Count, altKeyCount };
}

/** Resolves a moved/re-uploaded file by saved analytics metadata (source/class/name)
 * or alternate fingerprint when MD5 is unavailable. */
export async function resolveFileByMetadataHint(hint: {
  fileName?: string | null | undefined;
  classSlug?: string | null | undefined;
  source?: string | null | undefined;
  mimeType?: string | null | undefined;
  size?: number | null | undefined;
}): Promise<IndexedFileLocation | null> {
  const altKey = buildAltFingerprint(hint);
  const { byAltAll, byClassAndName } = await getIndices();
  if (altKey) {
    const altMatches = byAltAll.get(altKey);
    if (altMatches && altMatches.length === 1) return altMatches[0] ?? null;
  }
  const nameKey = normalizeNameKey(hint.fileName);
  const classSlug = hint.classSlug?.trim() || "";
  if (!nameKey || !classSlug) return null;
  const source = hint.source?.trim() || "";
  if (source) {
    const exact = byClassAndName.get(`${source}|${classSlug}|${nameKey}`);
    if (exact) return exact;
  }
  return byClassAndName.get(`|${classSlug}|${nameKey}`) ?? null;
}

/** Canonical provenance for a file id, or null when the id is not in any
 * indexed dataset. Write endpoints use this instead of trusting the
 * client's class/subject/name — those columns are rendered publicly in the
 * Trending list, so they must come from the catalogue (GH issue #1). */
export async function resolveFileMetadata(fileId: string): Promise<FileLocation | null> {
  const index = await getIndex();
  return index.get(fileId) ?? null;
}

/** Batch form of resolveFileLocation — builds the index once and resolves
 * every id against it, instead of one index build per id. */
export async function resolveFileLocations(fileIds: readonly string[]): Promise<Map<string, FileLocation>> {
  const index = await getIndex();
  const out = new Map<string, FileLocation>();
  for (const id of fileIds) {
    out.set(
      id,
      index.get(id) ?? {
        name: "Unknown file",
        classLabel: "Unknown class",
        classSlug: null,
        subject: null,
        source: null,
      }
    );
  }
  return out;
}

/** Whether `fileId` corresponds to a real, indexed resource file (a
 * crawled Drive file) — i.e. something that actually appears somewhere on
 * the public Resources pages. Used to reject ratings/comments for made-up
 * ids before they're ever written to the database (GH issue #6). */
export async function isKnownFileId(fileId: string): Promise<boolean> {
  const index = await getIndex();
  return index.has(fileId);
}

export interface CatalogMd5DatasetRow {
  source: "cisce" | "community";
  classSlug: string;
  classLabel: string;
  total: number;
  withMd5: number;
  missingMd5: number;
  skippedGoogleApps: number;
}

export interface CatalogMd5Coverage {
  total: number;
  withMd5: number;
  missingMd5: number;
  skippedGoogleApps: number;
  percent: number;
  datasets: CatalogMd5DatasetRow[];
}

let md5CoveragePromise: Promise<CatalogMd5Coverage> | null = null;

/** Computes MD5 checksum coverage across every eligible binary file in the catalog
 * (native Google Workspace Docs/Sheets/Slides have no binary MD5 in Drive API). */
export function getCatalogMd5Coverage(): Promise<CatalogMd5Coverage> {
  if (!md5CoveragePromise) {
    md5CoveragePromise = (async () => {
      const index = await getIndex();
      const byDataset = new Map<string, CatalogMd5DatasetRow>();
      let total = 0;
      let withMd5 = 0;
      let skippedGoogleApps = 0;

      for (const loc of index.values()) {
        if (!loc.source || !loc.classSlug) continue;
        const key = `${loc.source}:${loc.classSlug}`;
        let row = byDataset.get(key);
        if (!row) {
          row = {
            source: loc.source,
            classSlug: loc.classSlug,
            classLabel: loc.classLabel,
            total: 0,
            withMd5: 0,
            missingMd5: 0,
            skippedGoogleApps: 0,
          };
          byDataset.set(key, row);
        }
        if (isGoogleAppsMimeType(loc.mimeType)) {
          row.skippedGoogleApps += 1;
          skippedGoogleApps += 1;
          continue;
        }
        const hasMd5 = normalizeMd5(loc.md5Checksum) !== null;
        row.total += 1;
        total += 1;
        if (hasMd5) {
          row.withMd5 += 1;
          withMd5 += 1;
        } else {
          row.missingMd5 += 1;
        }
      }

      const datasets = Array.from(byDataset.values()).sort((a, b) => {
        if (b.missingMd5 !== a.missingMd5) return b.missingMd5 - a.missingMd5;
        if (a.source !== b.source) return a.source.localeCompare(b.source);
        return a.classLabel.localeCompare(b.classLabel);
      });

      const missingMd5 = total - withMd5;
      const percent = total > 0 ? Math.round((withMd5 / total) * 1000) / 10 : 100;
      return { total, withMd5, missingMd5, skippedGoogleApps, percent, datasets };
    })();
  }
  return md5CoveragePromise;
}

let fullSyncCatalogPromise: Promise<SyncFileEntry[]> | null = null;

/**
 * Returns every indexed resource file across Official CISCE and Community
 * datasets with full nested folder paths, MD5 checksums, byte sizes, MIME
 * types, created/modified timestamps, and Drive URLs for Admin → Sync resources.
 */
export function getFullSyncCatalogFiles(): Promise<SyncFileEntry[]> {
  if (!fullSyncCatalogPromise) {
    fullSyncCatalogPromise = (async () => {
      const files: SyncFileEntry[] = [];
      const seenPathKeys = new Set<string>();

      const pushEntry = (
        item: ResourceItem,
        source: "cisce" | "community",
        clsLabel: string,
        subject: string | null,
        rawFolderPath: string,
      ) => {
        if (!item.id || !item.name) return;
        const folderPath = sanitizeRelativeFolderPath(rawFolderPath) || "Unsorted";
        const safeName = sanitizePathSegment(item.name, item.id);
        const relativePath = `${folderPath}/${safeName}`;
        const key = `${item.id}|${relativePath}`;
        if (seenPathKeys.has(key)) return;
        seenPathKeys.add(key);

        files.push({
          id: item.id,
          name: item.name,
          folderPath,
          relativePath,
          source,
          classLabel: clsLabel,
          subject,
          md5Checksum: normalizeMd5(item.md5Checksum),
          size: parsePositiveByteSize(item.size),
          mimeType: item.mimeType ?? null,
          createdTime: item.createdTime ?? null,
          modifiedTime: item.modifiedTime ?? null,
          driveUrl: buildDriveFileUrl(item.id),
        });
      };

      const walkFolder = (
        folder: ResourceFolderNode,
        parentPath: string,
        source: "cisce" | "community",
        clsLabel: string,
        subject: string,
      ) => {
        const currentPath = `${parentPath}/${sanitizePathSegment(folder.name, "Folder")}`;
        for (const child of folder.children) {
          if (child.type === "folder") {
            walkFolder(child, currentPath, source, clsLabel, subject);
          } else {
            pushEntry(child, source, clsLabel, subject, currentPath);
          }
        }
      };

      for (const source of ["cisce", "community"] as const) {
        const sourceRoot = source === "cisce" ? "CISCE Resources" : "Community Resources";
        for (const cls of classes) {
          if (!hasResourceDataset(source, cls.slug)) continue;
          const label = classLabel(cls.board, cls.grade);
          const manifest = await loadResourceManifest(source, cls.slug);
          if (!manifest) continue;

          for (const { subject } of manifest.subjects) {
            const entry = await loadResourceSubject(source, cls.slug, subject);
            if (!entry) continue;
            const subjectBase = `${sourceRoot}/${sanitizePathSegment(label)}/${sanitizePathSegment(subject)}`;
            for (const item of entry.items) {
              const groupSeg = sanitizePathSegment(item.group || "General", "General");
              pushEntry(item, source, label, subject, `${subjectBase}/${groupSeg}`);
            }
            const folderGroupSeg = sanitizePathSegment(
              entry.editorFoldersGroup || "General",
              "General",
            );
            for (const folder of entry.editorFolders ?? []) {
              walkFolder(folder, `${subjectBase}/${folderGroupSeg}`, source, label, subject);
            }
          }

          if (manifest.miscCount > 0) {
            const misc = await loadResourceMisc(source, cls.slug);
            const miscBase = `${sourceRoot}/${sanitizePathSegment(label)}/Miscellaneous`;
            for (const item of misc) {
              pushEntry(item, source, label, null, miscBase);
            }
          }
        }
      }

      return files;
    })();
  }
  return fullSyncCatalogPromise;
}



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
} from "./resources-data";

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
};

function parsePositiveByteSize(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

let indexPromise: Promise<Map<string, FileLocation>> | null = null;

function classLabel(board: string, grade: string): string {
  return `${board} Class ${grade}`;
}

async function buildIndex(): Promise<Map<string, FileLocation>> {
  const index = new Map<string, FileLocation>();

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
          index.set(item.id, {
            name: item.name,
            size: parsePositiveByteSize(item.size),
            md5Checksum: item.md5Checksum ?? null,
            ...location,
          });
        }
        for (const folder of entry.editorFolders ?? []) {
          for (const item of flattenFolderFiles(folder)) {
            index.set(item.id, {
              name: item.name,
              size: parsePositiveByteSize(item.size),
              md5Checksum: item.md5Checksum ?? null,
              ...location,
            });
          }
        }
      }
      if (manifest.miscCount > 0) {
        const misc = await loadResourceMisc(source, cls.slug);
        for (const item of misc) {
          index.set(item.id, {
            name: item.name,
            size: parsePositiveByteSize(item.size),
            md5Checksum: item.md5Checksum ?? null,
            classLabel: label,
            classSlug: cls.slug,
            subject: null,
            source,
          });
        }
      }
    }
  }

  return index;
}

/** Returns the cached file-id -> {name, classLabel} index, building it on
 * first use. */
function getIndex(): Promise<Map<string, FileLocation>> {
  if (!indexPromise) indexPromise = buildIndex();
  return indexPromise;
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
    }
  );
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
}

export interface CatalogMd5Coverage {
  total: number;
  withMd5: number;
  missingMd5: number;
  percent: number;
  datasets: CatalogMd5DatasetRow[];
}

let md5CoveragePromise: Promise<CatalogMd5Coverage> | null = null;

/** Computes MD5 checksum coverage across every indexed catalog dataset (cached in module scope). */
export function getCatalogMd5Coverage(): Promise<CatalogMd5Coverage> {
  if (!md5CoveragePromise) {
    md5CoveragePromise = (async () => {
      const index = await getIndex();
      const byDataset = new Map<string, CatalogMd5DatasetRow>();
      let total = 0;
      let withMd5 = 0;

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
          };
          byDataset.set(key, row);
        }
        const hasMd5 =
          typeof loc.md5Checksum === "string" && /^[a-f0-9]{32}$/i.test(loc.md5Checksum.trim());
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
      return { total, withMd5, missingMd5, percent, datasets };
    })();
  }
  return md5CoveragePromise;
}


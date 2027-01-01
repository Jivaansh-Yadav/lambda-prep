import { formatFileSize } from '@/lib/format';
import { classes, SITE_URL, sortBySubjectOrder } from '@/lib/lambda-prep';
import {
  buildResourceShareUrl,
  flattenFolderFilesWithPath,
  getFileKind,
  getGroupLabel,
  groupItems,
  hasResourceDataset,
  loadResourceManifest,
  loadResourceSubject,
  type FileKind,
  type ResourceItem,
} from '@/lib/resources-data';

export type HubSource = 'cisce' | 'community';

export interface HubResource {
  id: string;
  title: string;
  fileName: string;
  kind: FileKind;
  source: HubSource;
  group: string;
  sizeLabel: string | null;
  modifiedTime: string | null;
  /** Relative in-app Lambda Prep resource URL (`/resources/cisce?...` or `/resources/community?...`). */
  path: string;
  /** Canonical full Lambda Prep URL (`https://lambda-prep.pages.dev/resources/...`) for SEO JSON-LD. */
  url: string;
}

export interface SubjectHubData {
  classSlug: string;
  subjectSlug: string;
  subject: string;
  board: 'ICSE' | 'ISC';
  grade: string;
  resources: HubResource[];
  total: number;
  counts: { cisce: number; community: number };
  indexable: boolean;
  description: string;
}

export interface SubjectHubPath {
  path: string;
  lastmod: string;
}

export interface ClassSubjectLink {
  subject: string;
  slug: string;
}

export interface HubResourceSection {
  key: string;
  group: string;
  source: HubSource;
  items: HubResource[];
}

export function groupHubResources(resources: readonly HubResource[]): HubResourceSection[] {
  const sections: HubResourceSection[] = [];
  const byKey = new Map<string, HubResourceSection>();
  for (const resource of resources) {
    const key = `${resource.source}::${resource.group}`;
    let section = byKey.get(key);
    if (!section) {
      section = { key, group: resource.group, source: resource.source, items: [] };
      byKey.set(key, section);
      sections.push(section);
    }
    section.items.push(resource);
  }
  return sections;
}

export const FOLDER_PREVIEW_LIMIT = 20;

export function getFolderPreviewState(
  totalCount: number,
  showAll: boolean,
  limit = FOLDER_PREVIEW_LIMIT,
): { hasOverflow: boolean; visibleCount: number } {
  const hasOverflow = totalCount > limit;
  const visibleCount = !hasOverflow || showAll ? totalCount : limit;
  return { hasOverflow, visibleCount };
}

const THIN_CONTENT_MIN_RESOURCES = 5;
const JSON_LD_MAX_ITEMS = 100;
const PATHS_CACHE_TTL_MS = 60 * 60 * 1000;
const SOURCES: readonly HubSource[] = ['cisce', 'community'];

const FILE_EXTENSION_RE = /(?:\.(?:pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|svg|txt|csv|zip|rtf))+$/i;
const YEAR_RE = /\b(20\d{2})\b/g;

const KIND_DETECTORS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'prelims papers', pattern: /\bprelims?\b/i },
  { label: 'specimen papers', pattern: /\b(?:specimen|sqp)\b/i },
  { label: 'past year papers', pattern: /\b(?:past\s*years?|pyqs?|pyqp)\b/i },
  { label: 'revision notes', pattern: /\bnotes?\b/i },
  { label: 'worksheets', pattern: /\bworksheets?\b/i },
  { label: 'syllabus documents', pattern: /\bsyllabus(?:es)?\b/i },
  { label: 'question banks', pattern: /\bquestion\s*banks?\b/i },
];

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function stripExtension(fileName: string): string {
  return fileName.replace(FILE_EXTENSION_RE, '');
}

function toSizeLabel(size: ResourceItem['size']): string | null {
  if (size === null || size === undefined || size === '') return null;
  const numeric = typeof size === 'number' ? size : Number(size);
  if (!Number.isFinite(numeric)) return null;
  return formatFileSize(numeric);
}

function buildLambdaPrepLinks(
  item: ResourceItem,
  source: HubSource,
  classSlug: string,
  subject: string,
): { path: string; url: string } {
  const sourcePath = source === 'cisce' ? '/resources/cisce' : '/resources/community';
  const url = buildResourceShareUrl({
    origin: SITE_URL,
    sourcePath,
    classSlug,
    subject,
    item,
  });
  const path = url.startsWith(SITE_URL) ? url.slice(SITE_URL.length) : url;
  return { path, url };
}

function toHubResource(
  item: ResourceItem,
  source: HubSource,
  group: string,
  classSlug: string,
  subject: string,
): HubResource {
  const links = buildLambdaPrepLinks(item, source, classSlug, subject);
  return {
    id: item.id,
    title: stripExtension(item.name),
    fileName: item.name,
    kind: getFileKind(item.name),
    source,
    group,
    sizeLabel: toSizeLabel(item.size),
    modifiedTime: item.modifiedTime ?? null,
    path: links.path,
    url: links.url,
  };
}

function detectKinds(resources: readonly HubResource[]): string[] {
  const found: string[] = [];
  for (const detector of KIND_DETECTORS) {
    if (resources.some(r => detector.pattern.test(r.fileName) || detector.pattern.test(r.group))) {
      found.push(detector.label);
    }
  }
  return found;
}

function detectYears(resources: readonly HubResource[]): string[] {
  const years = new Set<string>();
  for (const resource of resources) {
    for (const text of [resource.group, resource.fileName]) {
      for (const match of text.matchAll(YEAR_RE)) {
        const yearStr = match[1];
        if (!yearStr) continue;
        const numeric = Number(yearStr);
        if (numeric >= 2000 && numeric <= 2035) {
          years.add(yearStr);
        }
      }
    }
  }
  return [...years].sort();
}

function joinList(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function extractLatestYear(years: readonly string[]): string | null {
  let maxYear: number | null = null;
  for (const raw of years) {
    for (const match of raw.matchAll(YEAR_RE)) {
      const yr = Number(match[1]);
      if (yr >= 2000 && yr <= 2035 && (maxYear === null || yr > maxYear)) {
        maxYear = yr;
      }
    }
  }
  return maxYear === null ? null : String(maxYear);
}

function countPhraseVariants(counts: { cisce: number; community: number }): string[] {
  const total = counts.cisce + counts.community;
  const fileWord = (n: number) => (n === 1 ? 'file' : 'files');
  const paperWord = (n: number) => (n === 1 ? 'paper' : 'papers');

  if (counts.community > 0 && counts.cisce > 0) {
    return [
      `${total} study files (${counts.community} community ${paperWord(counts.community)} and ${counts.cisce} official CISCE ${fileWord(counts.cisce)})`,
      `${counts.community} community ${paperWord(counts.community)} and ${counts.cisce} official CISCE ${fileWord(counts.cisce)} (${total} total)`,
      `${total} files (${counts.community} community and ${counts.cisce} official CISCE)`,
      `${total} files (${counts.community} community, ${counts.cisce} CISCE)`,
    ];
  }
  if (counts.cisce > 0) {
    return [
      `${counts.cisce} official CISCE study ${fileWord(counts.cisce)}`,
      `${counts.cisce} official CISCE ${fileWord(counts.cisce)}`,
    ];
  }
  if (counts.community > 0) {
    return [
      `${counts.community} community study ${fileWord(counts.community)}`,
      `${counts.community} community ${paperWord(counts.community)}`,
    ];
  }
  return ['0 study files'];
}

function distanceFromTargetRange(length: number, min = 140, max = 160): number {
  if (length >= min && length <= max) {
    // Prefer closer to the middle of the window when multiple candidates fit.
    return Math.abs(length - 150) * 0.01;
  }
  return length < min ? min - length : length - max;
}

export function describeSubjectHub(input: {
  board: string;
  grade: string;
  subject: string;
  counts: { cisce: number; community: number };
  years: string[];
  kinds: string[];
}): string {
  const prefix = `${input.board} Class ${input.grade} ${input.subject}`;
  const cleanedKinds = [...new Set(input.kinds.map(k => k.trim()).filter(Boolean))].slice(0, 3);
  const latestYear = extractLatestYear(input.years);
  const countVariants = countPhraseVariants(input.counts);

  const kindSlices: string[][] = [];
  if (cleanedKinds.length > 0) {
    kindSlices.push(cleanedKinds);
    if (cleanedKinds.length === 3) kindSlices.push(cleanedKinds.slice(0, 2));
    if (cleanedKinds.length >= 2) kindSlices.push(cleanedKinds.slice(0, 1));
  } else {
    kindSlices.push([]);
  }

  const prefixes = [`${prefix} study material:`, `${prefix} resources:`, `${prefix}:`];
  const tailTemplates = (kindsText: string, year: string | null): string[] => {
    if (kindsText && year) {
      return [
        `, including ${kindsText} up to ${year}.`,
        `, with ${kindsText} up to ${year}.`,
        `, including ${kindsText} up to ${year} for exam prep.`,
        `, including ${kindsText} up to ${year} for board exam revision.`,
      ];
    }
    if (kindsText) {
      return [
        `, including ${kindsText}.`,
        `, including ${kindsText} for revision.`,
        `, including ${kindsText} for exam preparation.`,
        `, including ${kindsText} organized for board exam revision.`,
      ];
    }
    if (year) {
      return [
        ` up to ${year}.`,
        `, organized by topic up to ${year}.`,
        `, organized for board exam revision up to ${year}.`,
        `, organized by section for ${input.board} exam revision up to ${year}.`,
      ];
    }
    return [
      '.',
      ' for exam revision.',
      ', organized for board exam revision.',
      `, organized by section for ${input.board} Class ${input.grade} exam revision.`,
    ];
  };

  let best = '';
  let bestScore = Number.POSITIVE_INFINITY;

  for (const kindSlice of kindSlices) {
    const kindsText = joinList(kindSlice);
    // Slightly penalise dropping available kinds so we keep up to 3 whenever possible.
    const droppedKindPenalty = (cleanedKinds.length - kindSlice.length) * 3;
    const tails = tailTemplates(kindsText, latestYear);

    for (const head of prefixes) {
      for (const countPhrase of countVariants) {
        for (const tail of tails) {
          const candidate = `${head} ${countPhrase}${tail}`;
          const score = distanceFromTargetRange(candidate.length) + droppedKindPenalty;
          if (score < bestScore) {
            bestScore = score;
            best = candidate;
          }
        }
      }
    }
  }

  return best;
}

export async function loadSubjectHub(
  classSlug: string,
  subjectSlug: string,
): Promise<SubjectHubData | undefined> {
  const classMeta = classes.find(c => c.slug === classSlug);
  if (!classMeta) return undefined;

  const seenIds = new Set<string>();
  const resources: HubResource[] = [];
  let canonicalSubject: string | undefined;
  let cisceCount = 0;
  let communityCount = 0;

  for (const source of SOURCES) {
    if (!hasResourceDataset(source, classSlug)) continue;
    const manifest = await loadResourceManifest(source, classSlug);
    if (!manifest) continue;

    const match =
      manifest.subjects.find(entry => entry.slug === subjectSlug) ??
      manifest.subjects.find(entry => slugify(entry.subject) === subjectSlug);
    if (!match) continue;

    const subjectData = await loadResourceSubject(source, classSlug, match.subject);
    if (!subjectData) continue;

    if (!canonicalSubject) canonicalSubject = subjectData.subject || match.subject;

    const groupedLoose = groupItems(subjectData.items);
    const generalGroups = groupedLoose.filter(g => g.group.toLowerCase() === 'general');
    const otherGroups = groupedLoose.filter(g => g.group.toLowerCase() !== 'general');

    const resolvedSubject = subjectData.subject || match.subject;
    const pushResource = (item: ResourceItem, groupLabel: string) => {
      if (seenIds.has(item.id)) return;
      seenIds.add(item.id);
      resources.push(toHubResource(item, source, groupLabel, classMeta.slug, resolvedSubject));
      if (source === 'cisce') cisceCount += 1;
      else communityCount += 1;
    };

    for (const group of generalGroups) {
      const label = getGroupLabel(group.group);
      for (const item of group.items) pushResource(item, label);
    }

    for (const folder of subjectData.editorFolders ?? []) {
      for (const { item, folderPath } of flattenFolderFilesWithPath(folder)) {
        pushResource(item, folderPath.join(' · '));
      }
    }

    for (const group of otherGroups) {
      const label = getGroupLabel(group.group);
      for (const item of group.items) pushResource(item, label);
    }
  }

  if (!canonicalSubject) return undefined;

  const total = resources.length;
  const counts = { cisce: cisceCount, community: communityCount };
  const years = detectYears(resources);
  const kinds = detectKinds(resources);
  const description = describeSubjectHub({
    board: classMeta.board,
    grade: classMeta.grade,
    subject: canonicalSubject,
    counts,
    years,
    kinds,
  });

  return {
    classSlug: classMeta.slug,
    subjectSlug,
    subject: canonicalSubject,
    board: classMeta.board,
    grade: classMeta.grade,
    resources,
    total,
    counts,
    indexable: total >= THIN_CONTENT_MIN_RESOURCES,
    description,
  };
}

export function subjectHubJsonLd(hub: SubjectHubData): Record<string, unknown> {
  const classUrl = `${SITE_URL}/classes/${hub.classSlug}`;
  const hubUrl = `${SITE_URL}/classes/${hub.classSlug}/${hub.subjectSlug}`;
  const className = `${hub.board} Class ${hub.grade}`;
  const pageName = `${hub.subject} — ${className} Notes, Papers & PDFs`;

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: pageName,
        url: hubUrl,
        description: hub.description,
        isPartOf: {
          '@type': 'WebSite',
          name: 'Lambda Prep',
          url: SITE_URL,
        },
        about: {
          '@type': 'Thing',
          name: hub.subject,
        },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: hub.total,
          itemListElement: hub.resources.slice(0, JSON_LD_MAX_ITEMS).map((resource, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: resource.title,
            url: resource.url,
          })),
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Lambda Prep',
            item: SITE_URL,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: className,
            item: classUrl,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: hub.subject,
            item: hubUrl,
          },
        ],
      },
    ],
  };
}

export async function listClassSubjectLinks(classSlug: string): Promise<ClassSubjectLink[]> {
  const manifests = await Promise.all(
    SOURCES.map(source =>
      hasResourceDataset(source, classSlug) ? loadResourceManifest(source, classSlug) : Promise.resolve(undefined),
    ),
  );
  const bySlug = new Map<string, string>();
  for (const manifest of manifests) {
    if (!manifest) continue;
    for (const entry of manifest.subjects) {
      if (!bySlug.has(entry.slug)) {
        bySlug.set(entry.slug, entry.subject);
      }
    }
  }
  const ordered = sortBySubjectOrder(
    [...bySlug.entries()].map(([slug, subject]) => ({ name: subject, slug })),
  );
  return ordered.map(({ name, slug }) => ({ subject: name, slug }));
}

function latestLastmod(resources: readonly HubResource[]): string {
  let latestMs = Number.NEGATIVE_INFINITY;
  let latestDate: string | null = null;
  for (const resource of resources) {
    if (!resource.modifiedTime) continue;
    const ms = Date.parse(resource.modifiedTime);
    if (!Number.isFinite(ms)) continue;
    if (ms > latestMs) {
      latestMs = ms;
      latestDate = new Date(ms).toISOString().slice(0, 10);
    }
  }
  return latestDate ?? new Date().toISOString().slice(0, 10);
}

let hubPathsCache: { at: number; value: SubjectHubPath[] } | null = null;

export async function listSubjectHubPaths(): Promise<SubjectHubPath[]> {
  const now = Date.now();
  if (hubPathsCache && now - hubPathsCache.at < PATHS_CACHE_TTL_MS) {
    return hubPathsCache.value;
  }

  const perClass = await Promise.all(
    classes.map(async cls => {
      const manifests = await Promise.all(
        SOURCES.map(source =>
          hasResourceDataset(source, cls.slug) ? loadResourceManifest(source, cls.slug) : Promise.resolve(undefined),
        ),
      );

      const bySlug = new Map<string, string>();
      for (const manifest of manifests) {
        if (!manifest) continue;
        for (const entry of manifest.subjects) {
          if (!bySlug.has(entry.slug)) {
            bySlug.set(entry.slug, entry.subject);
          }
        }
      }

      const sortedSubjects = [...bySlug.entries()].sort((a, b) => a[1].localeCompare(b[1]));
      const hubs = await Promise.all(
        sortedSubjects.map(async ([slug]) => {
          const hub = await loadSubjectHub(cls.slug, slug);
          if (!hub || !hub.indexable) return null;
          return {
            path: `/classes/${cls.slug}/${slug}`,
            lastmod: latestLastmod(hub.resources),
          };
        }),
      );

      return hubs.filter((entry): entry is SubjectHubPath => entry !== null);
    }),
  );

  const value = perClass.flat();
  hubPathsCache = { at: now, value };
  return value;
}

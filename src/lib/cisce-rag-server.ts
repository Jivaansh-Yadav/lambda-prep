import cisceIcse9 from '@/data/resources-cisce-icse-9.json';
import cisceIcse10 from '@/data/resources-cisce-icse-10.json';
import cisceIsc11 from '@/data/resources-cisce-isc-11.json';
import cisceIsc12 from '@/data/resources-cisce-isc-12.json';
import type { AiSourceItem } from './ai-types';
import { buildDriveDownloadUpstreamUrl, isValidDriveFileId } from './download-url';
import { getDriveIntegrationConfig, streamDriveFileReadOnly } from './drive-integration-server';
import {
  flattenFolderFiles,
  loadResourceManifest,
  loadResourceSubject,
  type ResourceItem,
} from './resources-data';

interface RawCatalogFile {
  name?: string;
  id?: string;
  group?: string;
  mimeType?: string;
  size?: number;
  md5Checksum?: string;
}

interface RawCatalogNode {
  type?: string;
  name?: string;
  children?: RawCatalogNode[];
  id?: string;
  group?: string;
  mimeType?: string;
  size?: number;
  md5Checksum?: string;
}

interface RawCatalogSubject {
  subject?: string;
  items?: RawCatalogFile[];
  editorFolders?: RawCatalogNode[];
}

interface RawCatalogData {
  subjects?: RawCatalogSubject[];
}

export interface CiscePdfEntry {
  id: string;
  name: string;
  classSlug: 'icse-9' | 'icse-10' | 'isc-11' | 'isc-12';
  classLabel: string;
  subject: string;
  category: string;
  size: number;
  md5Checksum?: string | undefined;
  year: number;
  url: string;
}

export interface CisceRagResult {
  matches: CiscePdfEntry[];
  sources: AiSourceItem[];
  contextText: string;
  extractedCount: number;
}

const MAX_PDF_FETCH_BYTES = 2_400_000;
const PDF_FETCH_TIMEOUT_MS = 4_200;
const MAX_EXCERPT_CHARS_PER_PDF = 2_600;
const EXTRACT_CACHE_TTL_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 24;

const extractedTextCache = new Map<string, { expiresAt: number; text: string }>();

let cachedEntries: CiscePdfEntry[] | null = null;

function flattenNodes(
  nodes: readonly RawCatalogNode[] | undefined,
  folderPath: string[],
  out: Array<{ file: RawCatalogFile; folder: string }>,
): void {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'folder') {
      flattenNodes(node.children, [...folderPath, String(node.name ?? '').trim()], out);
    } else if (typeof node.id === 'string' && typeof node.name === 'string') {
      out.push({
        file: node,
        folder: folderPath.filter(Boolean).join(' / ') || String(node.group ?? ''),
      });
    }
  }
}

function buildResourcePageUrl(entry: {
  source?: 'cisce' | 'community';
  classSlug: string;
  subject: string;
  id: string;
  md5Checksum?: string;
}): string {
  const params = new URLSearchParams();
  params.set('class', entry.classSlug);
  params.set('subject', entry.subject);
  if (entry.md5Checksum) params.set('md5', entry.md5Checksum);
  params.set('file', entry.id);
  const basePath = entry.source === 'community' ? '/resources/community' : '/resources/cisce';
  return `${basePath}?${params.toString()}`;
}

export interface LibraryPdfLinkEntry {
  id: string;
  name: string;
  source: 'cisce' | 'community';
  classSlug: 'icse-9' | 'icse-10' | 'isc-11' | 'isc-12';
  classLabel: string;
  subject: string;
  category: string;
  year: number;
  url: string;
}

const COMMUNITY_CLASS_LABELS: Record<'icse-9' | 'icse-10' | 'isc-11' | 'isc-12', string> = {
  'icse-9': 'ICSE 9',
  'icse-10': 'ICSE 10',
  'isc-11': 'ISC 11',
  'isc-12': 'ISC 12',
};

const COMMUNITY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'what', 'when', 'where', 'which',
  'how', 'why', 'can', 'open', 'give', 'show', 'find', 'get', 'send', 'link', 'me', 'my',
  'please', 'pdf', 'icse', 'isc', 'class', 'std', 'grade', 'board', 'file', 'resource',
  'resources', 'notes', 'paper', 'papers', 'study', 'read',
]);

function tokenizeResourceQuery(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !COMMUNITY_STOP_WORDS.has(t)),
    ),
  ).slice(0, 10);
}

/**
 * Lazily searches the Community PDF catalogue (only loads the matched class + subject shard!)
 * so Fliky can return exact internal `/resources/community?...` deep links with zero D1 reads.
 */
export async function searchCommunityPdfLinks(params: {
  query: string;
  activeClassSlug?: string | null;
  activeSubject?: string | null;
  limit?: number;
}): Promise<LibraryPdfLinkEntry[]> {
  const lower = params.query.toLowerCase();
  const matchedSubjectKeys = new Set<string>();
  for (const s of SUBJECT_SYNONYMS) {
    if (s.re.test(params.query)) matchedSubjectKeys.add(s.subjectKey);
  }
  if (matchedSubjectKeys.size === 0 && params.activeSubject) {
    const first = params.activeSubject.toLowerCase().split(/\s+/)[0];
    if (first) matchedSubjectKeys.add(first);
  }
  if (matchedSubjectKeys.size === 0) return [];

  const targetClass = detectClassFromQuery(params.query, params.activeClassSlug) ?? 'icse-10';
  const manifest = await loadResourceManifest('community', targetClass).catch(() => undefined);
  if (!manifest) return [];

  const matchingSubjects = manifest.subjects
    .filter((subj) => {
      const subjLower = subj.subject.toLowerCase();
      return Array.from(matchedSubjectKeys).some((k) => subjLower.includes(k));
    })
    .slice(0, 2);

  if (matchingSubjects.length === 0) return [];

  const tokens = tokenizeResourceQuery(params.query);
  const yearMatch = /\b(20\d{2})\b/.exec(lower);
  const requestedYear = yearMatch ? Number(yearMatch[1]) : 0;
  const wantNotes = /\b(notes?|summary|revision|mind ?map|formula|cheat ?sheet|short notes)\b/i.test(lower);
  const wantWorkbook = /\b(workbook|textbook|guide|selina|ml aggarwal|morning star|evergreen|concise|frank|oswaal)\b/i.test(lower);
  const wantPyq = /\b(pyq|prelim|pre[- ]?board|past paper|sample|specimen|question paper|solved)\b/i.test(lower);

  const scored: Array<{ score: number; entry: LibraryPdfLinkEntry }> = [];
  const seenIds = new Set<string>();

  for (const subjMeta of matchingSubjects) {
    const subjData = await loadResourceSubject('community', targetClass, subjMeta.slug).catch(
      () => undefined,
    );
    if (!subjData) continue;

    const collected: Array<{ item: ResourceItem; folder: string }> = [];
    for (const it of subjData.items ?? []) {
      collected.push({ item: it, folder: String(it.group ?? '') });
    }
    if (Array.isArray(subjData.editorFolders)) {
      for (const it of flattenFolderFiles(subjData.editorFolders)) {
        collected.push({ item: it, folder: String(it.group ?? 'Curated') });
      }
    }

    for (const { item, folder } of collected) {
      if (!item?.id || !item?.name || seenIds.has(item.id)) continue;
      if (!item.name.toLowerCase().endsWith('.pdf') && item.mimeType !== 'application/pdf') continue;
      seenIds.add(item.id);

      const hay = `${item.name} ${folder} ${subjMeta.subject}`.toLowerCase();
      let score = 4;

      for (const tok of tokens) {
        if (hay.includes(tok)) score += 6;
      }

      const year = parseYear(item.name, folder);
      if (requestedYear && year === requestedYear) score += 16;
      else if (year >= 2022) score += Math.min(6, year - 2020);

      if (wantNotes && /\b(notes?|revision|mind ?map|formula|short)\b/.test(hay)) score += 10;
      if (wantWorkbook && /\b(workbook|textbook|guide|selina|morning star|evergreen|concise|frank|oswaal|aggarwal)\b/.test(hay)) score += 12;
      if (wantPyq && /\b(pyq|prelim|pre[- ]?board|specimen|paper|solved)\b/.test(hay)) score += 10;

      if (score < 10) continue;

      const md5 =
        typeof item.md5Checksum === 'string' && item.md5Checksum.trim()
          ? item.md5Checksum.trim()
          : undefined;
      scored.push({
        score,
        entry: {
          id: item.id,
          name: item.name,
          source: 'community',
          classSlug: targetClass,
          classLabel: COMMUNITY_CLASS_LABELS[targetClass],
          subject: subjMeta.subject,
          category: folder,
          year,
          url: buildResourcePageUrl({
            source: 'community',
            classSlug: targetClass,
            subject: subjMeta.subject,
            id: item.id,
            md5Checksum: md5,
          }),
        },
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.entry.year - a.entry.year || a.entry.name.length - b.entry.name.length);
  return scored.slice(0, Math.max(1, params.limit ?? 3)).map((s) => s.entry);
}

function parseYear(name: string, category: string): number {
  const m = /\b(20\d{2})\b/.exec(`${name} ${category}`);
  return m ? Number(m[1]) : 0;
}

export function getCisceCatalogEntries(): CiscePdfEntry[] {
  if (cachedEntries) return cachedEntries;
  const datasets: Array<{
    classSlug: CiscePdfEntry['classSlug'];
    classLabel: string;
    data: RawCatalogData;
  }> = [
    { classSlug: 'icse-9', classLabel: 'ICSE 9', data: cisceIcse9 as RawCatalogData },
    { classSlug: 'icse-10', classLabel: 'ICSE 10', data: cisceIcse10 as RawCatalogData },
    { classSlug: 'isc-11', classLabel: 'ISC 11', data: cisceIsc11 as RawCatalogData },
    { classSlug: 'isc-12', classLabel: 'ISC 12', data: cisceIsc12 as RawCatalogData },
  ];

  const entries: CiscePdfEntry[] = [];
  const seenIds = new Set<string>();

  for (const ds of datasets) {
    for (const subj of ds.data.subjects ?? []) {
      const subjectName = String(subj.subject ?? '').trim();
      if (!subjectName) continue;
      const collected: Array<{ file: RawCatalogFile; folder: string }> = [];
      for (const it of subj.items ?? []) {
        if (it?.id && it?.name) {
          collected.push({ file: it, folder: String(it.group ?? '') });
        }
      }
      flattenNodes(subj.editorFolders, [], collected);

      for (const { file, folder } of collected) {
        const id = String(file.id ?? '').trim();
        const name = String(file.name ?? '').trim();
        if (!id || !name || seenIds.has(id)) continue;
        if (!name.toLowerCase().endsWith('.pdf') && file.mimeType !== 'application/pdf') continue;
        seenIds.add(id);
        const md5Checksum =
          typeof file.md5Checksum === 'string' && file.md5Checksum.trim()
            ? file.md5Checksum.trim()
            : undefined;
        entries.push({
          id,
          name,
          classSlug: ds.classSlug,
          classLabel: ds.classLabel,
          subject: subjectName,
          category: folder || String(file.group ?? ''),
          size: typeof file.size === 'number' && Number.isFinite(file.size) ? file.size : 0,
          md5Checksum,
          year: parseYear(name, folder),
          url: buildResourcePageUrl({ classSlug: ds.classSlug, subject: subjectName, id, md5Checksum }),
        });
      }
    }
  }

  cachedEntries = entries;
  return entries;
}

const SUBJECT_SYNONYMS: Array<{ re: RegExp; subjectKey: string }> = [
  { re: /\b(physics|ohm|lens|circuit|prism|refraction|current|force|work|energy|magnet|wave|optics|calorimetry|radioactivity|sound)\b/i, subjectKey: 'physics' },
  { re: /\b(chemistry|chem|acid|base|salt|mole|periodic|organic|alkane|titration|equation|reaction|electrolysis|metallurgy)\b/i, subjectKey: 'chemistry' },
  { re: /\b(biology|bio|cell|mitosis|photosynthesis|heart|dna|genetics|enzyme|neuron|transpiration|endocrine|excretory)\b/i, subjectKey: 'biology' },
  { re: /\b(math|maths|mathematics|algebra|geometry|trigonometry|calculus|matrix|matrices|probability|quadratic|integral|derivative|gst|banking)\b/i, subjectKey: 'mathematics' },
  { re: /\b(history|civics|parliament|mughal|gandhi|world war|revolution|constitution|president|supreme court)\b/i, subjectKey: 'history' },
  { re: /\b(geography|climate|monsoon|soil|river|topography|map|mineral|agriculture)\b/i, subjectKey: 'geography' },
  { re: /\b(english|grammar|essay|letter|poem|literature|merchant|tempest|macbeth|julius caesar)\b/i, subjectKey: 'english' },
  { re: /\b(computer|java|python|array|loop|recursion|sql|boolean|k-map|string|constructor)\b/i, subjectKey: 'computer' },
  { re: /\b(economics|economic|gdp|demand|supply|inflation|market|elasticity)\b/i, subjectKey: 'economics' },
  { re: /\b(accounts|accountancy|balance sheet|journal|ledger|depreciation|partnership)\b/i, subjectKey: 'accounts' },
  { re: /\b(commerce|commercial)\b/i, subjectKey: 'commercial' },
];

function detectClassFromQuery(query: string, fallback?: string | null): CiscePdfEntry['classSlug'] | null {
  if (/\b(?:class|std|grade|icse)?\s*10(?:th)?\b|\bicse\s*x\b/i.test(query)) return 'icse-10';
  if (/\b(?:class|std|grade|icse)?\s*9(?:th)?\b|\bicse\s*ix\b/i.test(query)) return 'icse-9';
  if (/\b(?:class|std|grade|isc|icse)?\s*12(?:th)?\b|\bisc\s*xii\b/i.test(query)) return 'isc-12';
  if (/\b(?:class|std|grade|isc|icse)?\s*11(?:th)?\b|\bisc\s*xi\b/i.test(query)) return 'isc-11';
  if (
    fallback === 'icse-9' ||
    fallback === 'icse-10' ||
    fallback === 'isc-11' ||
    fallback === 'isc-12'
  ) {
    return fallback;
  }
  return null;
}

/**
 * Finds the best matching official CISCE PDFs (text-only official PYQs, SQPs, CFQs,
 * Syllabus) from Lambda Prep's static catalogue with zero D1 reads.
 */
export function matchCiscePdfs(
  query: string,
  activeClassSlug?: string | null,
  activeSubject?: string | null,
  limit = 2,
): CiscePdfEntry[] {
  const lower = query.toLowerCase();
  const matchedSubjectKeys = new Set<string>();
  for (const s of SUBJECT_SYNONYMS) {
    if (s.re.test(query)) matchedSubjectKeys.add(s.subjectKey);
  }
  if (matchedSubjectKeys.size === 0 && activeSubject) {
    matchedSubjectKeys.add(activeSubject.toLowerCase().split(/\s+/)[0] ?? '');
  }
  if (matchedSubjectKeys.size === 0) return [];

  const targetClass = detectClassFromQuery(query, activeClassSlug);
  const wantSq = /\b(specimen|sqp|sample)\b/i.test(lower);
  const wantCfq = /\b(cfq|competency)\b/i.test(lower);
  const wantSyl = /\b(syllabus|scope|portion|chapter list)\b/i.test(lower);
  const wantApf = /\b(apf|pupil performance|marking scheme|examiner|analysis)\b/i.test(lower);
  const wantPyq = /\b(pyq|pyqp|previous year|past paper|question paper|top \d+|important questions|50 q|pdf)\b/i.test(lower);
  const yearMatch = /\b(20\d{2})\b/.exec(lower);
  const requestedYear = yearMatch ? Number(yearMatch[1]) : 0;

  const scored: Array<{ score: number; entry: CiscePdfEntry }> = [];
  for (const entry of getCisceCatalogEntries()) {
    const subjLower = entry.subject.toLowerCase();
    const subjHit = Array.from(matchedSubjectKeys).some((k) => k && subjLower.includes(k));
    if (!subjHit) continue;

    let score = 10;
    if (targetClass) {
      if (entry.classSlug === targetClass) score += 20;
      else score -= 6;
    } else if (entry.classSlug === 'icse-10') {
      score += 4;
    }

    const catLower = `${entry.category} ${entry.name}`.toLowerCase();
    if (wantSq && /specimen|sqp/.test(catLower)) score += 20;
    if (wantCfq && /cfq/.test(catLower)) score += 22;
    if (wantSyl && /syllabus/.test(catLower)) score += 22;
    if (wantApf && /pupil performance|apf/.test(catLower)) score += 22;
    if (wantPyq && /pyq|pyqp/.test(catLower)) score += 16;

    // When no specific category requested, prefer compact official PYQs / SQPs / CFQs over huge APFs.
    if (!wantSq && !wantCfq && !wantSyl && !wantApf && !wantPyq) {
      if (/pyqp|pyq/.test(catLower)) score += 8;
      else if (/sqp|specimen/.test(catLower)) score += 6;
      else if (/cfq/.test(catLower)) score += 5;
    }

    if (requestedYear && entry.year === requestedYear) {
      score += 18;
    } else {
      // Gently favor recent years (2024–2027)
      score += Math.max(0, Math.min(8, entry.year - 2019));
    }

    // Prefer smaller text-only PDFs that fit comfortably in Worker download budget.
    if (entry.size > 0 && entry.size <= MAX_PDF_FETCH_BYTES) score += 5;
    else if (entry.size > MAX_PDF_FETCH_BYTES * 2) score -= 4;

    scored.push({ score, entry });
  }

  scored.sort((a, b) => b.score - a.score || b.entry.year - a.entry.year || a.entry.size - b.entry.size);
  return scored.slice(0, Math.max(1, limit)).map((s) => s.entry);
}

/** Decodes a PDF literal string `(...)` escaping sequence cleanly. */
function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

function extractTextTokensFromContentStream(streamText: string): string {
  const chunks: string[] = [];
  // Match Tj strings `(text) Tj` and TJ arrays `[(a) -20 (b)] TJ`
  const tokenRe = /\((?:\\.|[^\\()])*\)\s*Tj|\[(?:\\.|[^\]])*\]\s*TJ/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(streamText)) !== null) {
    const token = match[0];
    const litRe = /\(((?:\\.|[^\\()])*)\)/g;
    let lit: RegExpExecArray | null;
    const parts: string[] = [];
    while ((lit = litRe.exec(token)) !== null) {
      parts.push(decodePdfLiteralString(lit[1]!));
    }
    const joined = parts.join('').replace(/[^\x20-\x7E\n]+/g, ' ').trim();
    if (joined) chunks.push(joined);
    if (chunks.length > 1800) break;
  }
  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

async function inflateZlibBytes(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    void writer.write(copy).then(() => writer.close()).catch(() => {});
    const reader = ds.readable.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      total += value.byteLength;
      if (total > 200_000) break;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of parts) {
      out.set(p, offset);
      offset += p.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Cloudflare-Workers-safe pure-JS PDF text extractor (supports both plain and
 * FlateDecode streams via standard Web `DecompressionStream`).
 */
export async function extractPdfTextSafe(
  pdfBytes: Uint8Array,
  maxChars = MAX_EXCERPT_CHARS_PER_PDF,
): Promise<string> {
  const latin1 = new TextDecoder('latin1');
  const raw = latin1.decode(pdfBytes);
  if (!raw.startsWith('%PDF-')) return '';

  const collected: string[] = [];
  let totalChars = 0;
  let searchPos = 0;
  let streamsInspected = 0;

  while (searchPos < raw.length && totalChars < maxChars && streamsInspected < 20) {
    const sIdx = raw.indexOf('stream', searchPos);
    if (sIdx === -1) break;
    // Skip `endstream` occurrences
    if (sIdx >= 3 && raw.slice(sIdx - 3, sIdx) === 'end') {
      searchPos = sIdx + 6;
      continue;
    }
    const dictSlice = raw.slice(Math.max(0, sIdx - 260), sIdx);
    const isImage = /\/Subtype\s*\/Image\b/i.test(dictSlice);
    let dataStart = sIdx + 6;
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2;
    else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') dataStart += 1;

    const eIdx = raw.indexOf('endstream', dataStart);
    if (eIdx === -1) break;
    searchPos = eIdx + 9;
    if (isImage) continue;

    let dataEnd = eIdx;
    while (dataEnd > dataStart && (raw[dataEnd - 1] === '\n' || raw[dataEnd - 1] === '\r')) {
      dataEnd -= 1;
    }
    const len = dataEnd - dataStart;
    if (len <= 0 || len > 450_000) continue;

    streamsInspected += 1;
    let textStream = '';
    if (/\/FlateDecode\b/i.test(dictSlice)) {
      const inflated = await inflateZlibBytes(pdfBytes.subarray(dataStart, dataEnd));
      if (!inflated) continue;
      textStream = latin1.decode(inflated);
    } else {
      textStream = raw.slice(dataStart, dataEnd);
    }

    if (!textStream.includes('Tj') && !textStream.includes('TJ')) continue;
    const extracted = extractTextTokensFromContentStream(textStream);
    if (extracted.length > 16) {
      collected.push(extracted);
      totalChars += extracted.length;
    }
  }

  return collected.join('\n').replace(/\s{2,}/g, ' ').trim().slice(0, maxChars);
}

async function fetchCiscePdfExcerpt(
  entry: CiscePdfEntry,
  externalSignal?: AbortSignal,
): Promise<string> {
  if (!isValidDriveFileId(entry.id)) return '';
  if (entry.size > MAX_PDF_FETCH_BYTES) return '';

  const nowMs = Date.now();
  const cached = extractedTextCache.get(entry.id);
  if (cached && cached.expiresAt > nowMs) return cached.text;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PDF_FETCH_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    let response: Response | null = null;
    const config = await getDriveIntegrationConfig().catch(() => null);
    if (config) {
      const authed = await streamDriveFileReadOnly(config, entry.id, 'GET').catch(() => null);
      if (authed && authed.ok) response = authed;
    }
    if (!response) {
      const pub = await fetch(buildDriveDownloadUpstreamUrl(entry.id), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      }).catch(() => null);
      if (pub && pub.ok) response = pub;
    }
    if (!response || !response.body) return '';

    const ct = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (ct.includes('text/html')) return '';

    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_PDF_FETCH_BYTES) return '';

    const text = await extractPdfTextSafe(buf, MAX_EXCERPT_CHARS_PER_PDF);
    if (text) {
      if (extractedTextCache.size >= MAX_CACHE_ENTRIES && !extractedTextCache.has(entry.id)) {
        const oldest = extractedTextCache.keys().next().value;
        if (typeof oldest === 'string') extractedTextCache.delete(oldest);
      }
      extractedTextCache.set(entry.id, {
        expiresAt: nowMs + EXTRACT_CACHE_TTL_MS,
        text,
      });
    }
    return text;
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

/**
 * Searches official CISCE PDFs in Lambda Prep's library, downloads & extracts
 * bounded readable text snippets when available, and returns Sources pills + prompt context.
 */
export async function searchAndReadCisceLibrary(params: {
  query: string;
  activeClassSlug?: string | null;
  activeSubject?: string | null;
  onStatus?: (message: string) => void;
  signal?: AbortSignal;
}): Promise<CisceRagResult> {
  // Skip library/PDF RAG completely for greetings, small talk, or direct site controls (theme, timer, etc.).
  const isSimpleUiOrGreeting =
    /^(?:hi+|hello+|hey+|yo+|hola|namaste|thanks?|thank\s+you|ok+|okay+|bye+|good\s+(?:morning|afternoon|evening|night)|dark\s*mode|light\s*mode|toggle\s*theme|switch\s*theme|shut\s*up|be\s*quiet)[!.?\s]*$/i.test(
      params.query.trim(),
    ) ||
    (params.query.trim().length <= 90 &&
      /\b(?:dark(?:\s+mode|\s+theme)?|light(?:\s+mode|\s+theme)?|system\s+theme|toggle\s+theme|switch\s+theme|doodles?|pomodoro|focus\s+timer|invert\s+pdf)\b/i.test(
        params.query,
      ) &&
      !/\b(?:pdf|notes?|paper|pyq|explain|chapter|formula)\b/i.test(params.query));
  if (isSimpleUiOrGreeting) {
    return { matches: [], sources: [], contextText: '', extractedCount: 0 };
  }

  const matches = matchCiscePdfs(params.query, params.activeClassSlug, params.activeSubject, 2);
  const shouldSearchCommunity = /\b(pdf|notes?|paper|papers|pyq|prelim|workbook|textbook|guide|specimen|revision|mind ?map|formula|selina|morning star|evergreen|concise|oswaal)\b/i.test(
    params.query,
  );
  if (matches.length === 0 && !shouldSearchCommunity) {
    return { matches: [], sources: [], contextText: '', extractedCount: 0 };
  }

  const sources: AiSourceItem[] = matches.map((m) => ({
    title: `CISCE · ${m.name.replace(/\.pdf$/i, '')}`,
    url: m.url,
    domain: 'lambda-prep.pages.dev',
    kind: 'library',
  }));

  const excerpts: string[] = [];
  let extractedCount = 0;

  for (const m of matches) {
    if (params.signal?.aborted) break;
    params.onStatus?.(`Reading official CISCE PDF: ${m.name.replace(/\.pdf$/i, '')}…`);
    const text = await fetchCiscePdfExcerpt(m, params.signal);
    if (text) {
      extractedCount += 1;
      excerpts.push(`### ${m.name} (${m.classLabel} · ${m.subject})\nOpen in Lambda Prep: ${m.url}\n${text}`);
    } else {
      excerpts.push(`### ${m.name} (${m.classLabel} · ${m.subject})\nOpen in Lambda Prep: ${m.url}\n(Official PDF matched in Lambda Prep library — share this Lambda Prep link or emit a navigate action if the student asked to open it.)`);
    }
  }

  const communityMatches = shouldSearchCommunity
    ? await searchCommunityPdfLinks({
        query: params.query,
        activeClassSlug: params.activeClassSlug ?? null,
        activeSubject: params.activeSubject ?? null,
        limit: 3,
      }).catch(() => [])
    : [];

  for (const cm of communityMatches) {
    sources.push({
      title: `PDF · ${cm.name.replace(/\.pdf$/i, '')}`,
      url: cm.url,
      domain: 'lambda-prep.pages.dev',
      kind: 'library',
    });
  }

  const communityBlock =
    communityMatches.length > 0
      ? `\n\nMatched Lambda Prep Community PDF Resources (use exact internal URLs — NEVER link to drive.google.com):\n${communityMatches
          .map(
            (cm) =>
              `- [${cm.name.replace(/\.pdf$/i, '')}](${cm.url}) — ${cm.classLabel} · ${cm.subject}${cm.category ? ` · ${cm.category}` : ''}`,
          )
          .join('\n')}`
      : '';

  const contextText =
    `${
      excerpts.length > 0
        ? `\n\nOfficial CISCE Library Reference (Lambda Prep — cite exact internal URLs, NEVER drive.google.com):\n${excerpts.join('\n\n')}`
        : ''
    }${communityBlock}`;

  return { matches, sources, contextText, extractedCount };
}

import topicsRaw from '@/data/doxxmarks-topics.json';
import type { AiSourceItem } from './ai-types';

/** Compact tuple: [slug, subject, chapterIndex, topicIndex, topicTitle, chapterTitle] */
type DoxxmarksTopicTuple = [string, string, number, number, string, string];

export interface DoxxmarksTopicEntry {
  slug: string;
  subject: string;
  chapter: number;
  topic: number;
  title: string;
  chapterTitle: string;
  url: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where', 'which',
  'how', 'why', 'who', 'can', 'does', 'did', 'are', 'was', 'were', 'have', 'has', 'had',
  'there', 'here', 'hi', 'hello', 'hey', 'thanks', 'thank', 'okay', 'ok', 'bye', 'yes',
  'just', 'some', 'more', 'also', 'want', 'need', 'will', 'would', 'could', 'should',
  'been', 'being', 'into', 'like', 'very', 'much', 'really', 'know', 'good', 'well',
  'your', 'mine', 'they', 'them', 'then', 'than', 'me', 'my', 'you', 'our', 'open', 'find',
  'explain', 'define', 'give', 'tell', 'about', 'notes', 'icse', 'isc', 'class', 'board',
  'pdf', 'question', 'questions', 'answer', 'answers', 'chapter', 'topic', 'help', 'please',
  'formula', 'formulas', 'list', 'top', 'solve', 'solved', 'create', 'make', 'write', 'show',
]);

const CLASS_LABEL_MAP: Record<string, string> = {
  'icse-9': 'ICSE 9',
  'icse-10': 'ICSE 10',
  'icse-11': 'ISC 11',
  'icse-12': 'ISC 12',
};

const SUBJECT_TOKEN_SYNONYMS: Record<string, string> = {
  phy: 'physics',
  phys: 'physics',
  chem: 'chemistry',
  bio: 'biology',
  math: 'mathematics',
  maths: 'mathematics',
  geo: 'geography',
  hist: 'history',
  eco: 'economics',
  econ: 'economics',
  comp: 'computer',
  cs: 'computer',
  eng: 'english',
  lit: 'literature',
  comm: 'commerce',
  acct: 'accounts',
  accts: 'accounts',
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeQuery(query: string): string[] {
  const norm = normalizeText(query).replace(/'/g, '');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawPart of norm.split(' ')) {
    const part = SUBJECT_TOKEN_SYNONYMS[rawPart] ?? rawPart;
    if (part.length < 2 || STOP_WORDS.has(part) || seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out.slice(0, 14);
}

function matchesTokenBoundary(haystack: string, tokenSet: Set<string>, token: string): 'exact' | 'prefix' | 'sub' | null {
  if (tokenSet.has(token)) return 'exact';
  if (token.length >= 4) {
    for (const w of tokenSet) {
      if (w.startsWith(token) || (w.length >= 4 && token.startsWith(w))) return 'prefix';
    }
    if (haystack.includes(token)) return 'sub';
  }
  return null;
}

/**
 * Normalizes Lambda Prep class slugs (`isc-11`/`isc-12`) to Doxxmarks slugs
 * (`icse-11`/`icse-12`).
 */
export function normalizeDoxxmarksClassSlug(classSlug?: string | null): string | null {
  if (!classSlug) return null;
  const s = classSlug.trim().toLowerCase();
  if (s === 'isc-11' || s === 'icse-11' || s === '11') return 'icse-11';
  if (s === 'isc-12' || s === 'icse-12' || s === '12') return 'icse-12';
  if (s === 'icse-10' || s === '10') return 'icse-10';
  if (s === 'icse-9' || s === '9') return 'icse-9';
  return null;
}

/**
 * Builds the canonical Doxxmarks topic URL:
 * `https://doxxmarks.pages.dev/?class=icse-10&subject=Physics&chapter=7&topic=3`
 */
export function buildDoxxmarksTopicUrl(entry: {
  slug: string;
  subject: string;
  chapter: number;
  topic: number;
}): string {
  const params = new URLSearchParams();
  params.set('class', entry.slug);
  params.set('subject', entry.subject);
  params.set('chapter', String(entry.chapter));
  params.set('topic', String(entry.topic));
  return `https://doxxmarks.pages.dev/?${params.toString()}`;
}

interface IndexedTopic {
  entry: DoxxmarksTopicEntry;
  normTitle: string;
  normChapter: string;
  normSubject: string;
  titleTokens: Set<string>;
  chapterTokens: Set<string>;
  subjectTokens: Set<string>;
}

let cachedIndex: IndexedTopic[] | null = null;

function getIndex(): IndexedTopic[] {
  if (cachedIndex) return cachedIndex;
  const tuples = topicsRaw as unknown as DoxxmarksTopicTuple[];
  cachedIndex = tuples.map(([slug, subject, chapter, topic, title, chapterTitle]) => {
    const entry: DoxxmarksTopicEntry = {
      slug,
      subject,
      chapter,
      topic,
      title,
      chapterTitle,
      url: buildDoxxmarksTopicUrl({ slug, subject, chapter, topic }),
    };
    const normTitle = normalizeText(title).replace(/'/g, '');
    const normChapter = normalizeText(chapterTitle).replace(/'/g, '');
    const normSubject = normalizeText(subject);
    return {
      entry,
      normTitle,
      normChapter,
      normSubject,
      titleTokens: new Set(normTitle.split(' ').filter(Boolean)),
      chapterTokens: new Set(normChapter.split(' ').filter(Boolean)),
      subjectTokens: new Set(normSubject.split(' ').filter(Boolean)),
    };
  });
  return cachedIndex;
}

function detectQueryClassSlug(query: string): string | null {
  if (/\b(?:class|std|grade|icse)?\s*10(?:th)?\b|\bicse\s*x\b/i.test(query)) return 'icse-10';
  if (/\b(?:class|std|grade|icse)?\s*9(?:th)?\b|\bicse\s*ix\b/i.test(query)) return 'icse-9';
  if (/\b(?:class|std|grade|isc|icse)?\s*12(?:th)?\b|\bisc\s*xii\b/i.test(query)) return 'icse-12';
  if (/\b(?:class|std|grade|isc|icse)?\s*11(?:th)?\b|\bisc\s*xi\b/i.test(query)) return 'icse-11';
  return null;
}

/**
 * Matches a student query against the full ICSE/ISC Classes 9–12 Doxxmarks
 * topic catalogue (2,345 topics) and returns top-scoring exact topic deep links.
 */
export function matchDoxxmarksTopics(
  query: string,
  preferredClassSlug?: string | null,
  limit = 4,
  activeSubject?: string | null,
): DoxxmarksTopicEntry[] {
  const normQuery = normalizeText(query).replace(/'/g, '');
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return [];

  const targetSlug =
    detectQueryClassSlug(query) ?? normalizeDoxxmarksClassSlug(preferredClassSlug);
  const normActiveSubject = activeSubject ? normalizeText(activeSubject) : '';

  const scored: Array<{ score: number; entry: DoxxmarksTopicEntry }> = [];
  const index = getIndex();

  for (const item of index) {
    let score = 0;

    // Strong boost for exact phrase match on topic title inside query
    if (item.normTitle.length >= 4 && normQuery.includes(item.normTitle)) {
      score += 40 + Math.min(20, item.normTitle.length);
      // Prefer exact topic match over super-broad chapter-echo titles
      if (item.normTitle === item.normChapter) score -= 4;
    } else if (item.normChapter.length >= 5 && normQuery.includes(item.normChapter)) {
      score += 18 + Math.min(12, item.normChapter.length);
    }

    // Word-boundary-aware token overlap against title, chapter, and subject
    let titleHits = 0;
    let chapterHits = 0;
    for (const tok of tokens) {
      const titleHit = matchesTokenBoundary(item.normTitle, item.titleTokens, tok);
      if (titleHit === 'exact') {
        score += 12;
        titleHits += 1;
      } else if (titleHit === 'prefix') {
        score += 8;
        titleHits += 1;
      } else if (titleHit === 'sub') {
        score += 4;
      } else {
        const chapHit = matchesTokenBoundary(item.normChapter, item.chapterTokens, tok);
        if (chapHit === 'exact') {
          score += 6;
          chapterHits += 1;
        } else if (chapHit === 'prefix') {
          score += 4;
          chapterHits += 1;
        } else {
          const subjHit = matchesTokenBoundary(item.normSubject, item.subjectTokens, tok);
          if (subjHit === 'exact' || subjHit === 'prefix') {
            score += 4;
          }
        }
      }
    }

    if (score < 12 || (titleHits === 0 && chapterHits === 0)) continue;

    // Prefer exact class match, or slightly prefer ICSE 10 when unspecified
    if (targetSlug) {
      if (item.entry.slug === targetSlug) score += 16;
      else score -= 4;
    } else if (item.entry.slug === 'icse-10') {
      score += 3;
    }

    // Prefer matching active subject when student is reading a PDF
    if (normActiveSubject && (item.normSubject.includes(normActiveSubject) || normActiveSubject.includes(item.normSubject))) {
      score += 8;
    }

    // Slight boost for concise exact topic titles (e.g. "Ohm's Law" over "Resistance and Ohm's Law")
    if (item.normTitle.length <= 24) score += 2;

    scored.push({ score, entry: item.entry });
  }

  scored.sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length);

  const seenUrls = new Set<string>();
  const results: DoxxmarksTopicEntry[] = [];
  for (const { entry } of scored) {
    if (seenUrls.has(entry.url)) continue;
    seenUrls.add(entry.url);
    results.push(entry);
    if (results.length >= Math.max(1, limit)) break;
  }
  return results;
}

export function doxxmarksMatchesToSources(matches: readonly DoxxmarksTopicEntry[]): AiSourceItem[] {
  return matches.map((m) => ({
    title: `Doxxmarks · ${m.title} (${CLASS_LABEL_MAP[m.slug] ?? m.slug} ${m.subject})`,
    url: m.url,
    domain: 'doxxmarks.pages.dev',
    kind: 'library',
  }));
}

export function formatDoxxmarksContext(matches: readonly DoxxmarksTopicEntry[]): string {
  if (matches.length === 0) return '';
  const lines = matches.map(
    (m) =>
      `- [${m.title}](${m.url}) — ${CLASS_LABEL_MAP[m.slug] ?? m.slug} · ${m.subject} · Ch. ${m.chapter}: ${m.chapterTitle}`,
  );
  return `\n\nMatched Doxxmarks Revision Topics (use ONLY these exact verified URLs as Markdown links — never invent chapter/topic numbers):\n${lines.join('\n')}`;
}

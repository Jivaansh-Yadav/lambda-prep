import { getEnvVar } from './db';
import {
  doxxmarksMatchesToSources,
  formatDoxxmarksContext,
  matchDoxxmarksTopics,
} from './doxxmarks-topics';
import type { AiSourceItem, AiStatusEventPayload } from './ai-types';

/**
 * Curated priority-ordered public SearXNG instances (sourced from https://searx.space/).
 * Tried sequentially with per-instance cooldown on 403/429/5xx, HTML challenges, or timeouts.
 * Override/prepend via optional `SEARXNG_INSTANCES` (comma-separated HTTPS URLs).
 */
export const DEFAULT_SEARXNG_INSTANCES: readonly string[] = [
  'https://shrt.win',
  'https://search.ononoki.org',
  'https://searx.tiekoetter.com',
  'https://priv.au',
  'https://search.inetol.net',
  'https://paulgo.io',
  'https://opnxng.com',
  'https://search.mdosch.de',
  'https://searx.perennialte.ch',
  'https://search.rhscz.eu',
];

const INSTANCE_TIMEOUT_MS = 3_200;
const TOTAL_SEARCH_BUDGET_MS = 7_500;
const MAX_INSTANCES_PER_QUERY = 4;
const INSTANCE_COOLDOWN_MS = 3 * 60_000;
const MAX_COOLDOWN_ENTRIES = 64;

const instanceCooldownUntil = new Map<string, number>();

export interface WebSearchSnippet {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|\[::1\]|::1)$/i;

/** Validates external search URLs strictly (http/https only, blocks loopback & private IPs). */
export function sanitizeWebSourceUrl(rawUrl: string): { url: string; domain: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (PRIVATE_HOST_RE.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    return {
      url: parsed.toString(),
      domain: host.replace(/^www\./, ''),
    };
  } catch {
    return null;
  }
}

/** Validates a SearXNG instance origin strictly (HTTPS only, public non-private host, no credentials). */
export function sanitizeSearxngBaseUrl(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (PRIVATE_HOST_RE.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Returns ordered SearXNG instance origins (optional `SEARXNG_INSTANCES` prepended to defaults). */
export function getSearxngInstances(envOverride?: string): string[] {
  const raw = envOverride ?? getEnvVar('SEARXNG_INSTANCES') ?? '';
  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const part of raw.split(',')) {
    const clean = sanitizeSearxngBaseUrl(part);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  for (const def of DEFAULT_SEARXNG_INSTANCES) {
    const clean = sanitizeSearxngBaseUrl(def);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      ordered.push(clean);
    }
  }
  return ordered;
}

function markInstanceCooldown(origin: string, nowMs = Date.now()): void {
  if (instanceCooldownUntil.size >= MAX_COOLDOWN_ENTRIES && !instanceCooldownUntil.has(origin)) {
    const firstKey = instanceCooldownUntil.keys().next().value;
    if (typeof firstKey === 'string') instanceCooldownUntil.delete(firstKey);
  }
  instanceCooldownUntil.set(origin, nowMs + INSTANCE_COOLDOWN_MS);
}

function pickCandidateInstances(instances: readonly string[], nowMs = Date.now()): string[] {
  const healthy = instances.filter((origin) => {
    const until = instanceCooldownUntil.get(origin) ?? 0;
    return until <= nowMs;
  });
  const pool = healthy.length > 0 ? healthy : instances.slice(0, 2);
  return pool.slice(0, MAX_INSTANCES_PER_QUERY);
}

const SUBJECT_MATCHERS: Array<{ re: RegExp; label: string; route: string }> = [
  { re: /\b(physics|ohm|lens|circuit|prism|refraction|current|force|work|energy|magnet|em|wave|optics)\b/i, label: 'Physics', route: '/resources?q=physics' },
  { re: /\b(chemistry|chem|acid|base|salt|mole|periodic|organic|alkane|titration|equation|reaction)\b/i, label: 'Chemistry', route: '/resources?q=chemistry' },
  { re: /\b(biology|bio|cell|mitosis|photosynthesis|calvin|heart|dna|genetics|enzyme|neuron)\b/i, label: 'Biology', route: '/resources?q=biology' },
  { re: /\b(math|maths|algebra|geometry|trigonometry|calculus|matrix|probability|quadratic|integral|derivative)\b/i, label: 'Mathematics', route: '/resources?q=mathematics' },
  { re: /\b(history|civics|parliament|mughal|gandhi|world war|revolution|constitution)\b/i, label: 'History & Civics', route: '/resources?q=history' },
  { re: /\b(geography|climate|monsoon|soil|river|topography|map)\b/i, label: 'Geography', route: '/resources?q=geography' },
  { re: /\b(english|grammar|essay|letter|poem|merchant|tempest|macbeth|julius caesar)\b/i, label: 'English', route: '/resources?q=english' },
  { re: /\b(computer|java|python|array|loop|recursion|sql|boolean|k-map)\b/i, label: 'Computer Applications', route: '/resources?q=computer' },
  { re: /\b(economics|accounts|commerce|gdp|balance sheet|journal|demand|supply)\b/i, label: 'Commerce & Accounts', route: '/resources?q=economics' },
];

export function detectStudySubject(query: string): { label: string; route: string } | null {
  for (const m of SUBJECT_MATCHERS) {
    if (m.re.test(query)) return { label: m.label, route: m.route };
  }
  return null;
}

const LIVE_WEB_SEARCH_RE =
  /\b(search (?:the )?web|look up|google|latest|recent|news|update|updates|circular|announcement|official notice|date ?sheet|results?|current affairs|today|yesterday|tomorrow|this week|this year|who won|when is|cutoff|changed in 202[6-9]|202[7-9] exam)\b/i;

const GREETING_RE =
  /^(?:hi+|hello+|hey+|hii+|heyy+|yo+|sup|hola|namaste|greetings|howdy|gm|gn|good\s+(?:morning|afternoon|evening|night)|thanks?|thank\s+you|thx|ty|ok+|okay+|cool|nice|great|awesome|bye+|see\s+ya|how\s+are\s+you|who\s+are\s+you|what\s+can\s+you\s+do|what'?s\s+up|help(?:\s+me)?)[!.?\s]*$/i;

const SITE_CONTROL_RE =
  /\b(?:turn|switch|toggle|set|change|enable|disable|mute|unmute|pause|resume|start|stop|reset|make|go\s+to|take\s+me\s+to|navigate\s+to|open|show)\b[\s\S]{0,45}\b(?:dark(?:\s+mode|\s+theme)?|light(?:\s+mode|\s+theme)?|system\s+theme|auto\s+theme|theme|doodles?|timer|focus\s+timer|pomodoro|invert(?:ed)?\s+pdf|pdf\s+dark|quiet|shut\s+up|fliky\s+off|bookmarks?|offline(?:\s+library)?|timetables?|personalized\s+timetable|exam\s+countdown|countdown\s+tab|updates?\s+tab|notifications?\s+tab|contribute|upload|fliky\s+pdfs?|saved\s+pdfs?)\b/i;

const STANDALONE_SHORT_CONTROL_RE =
  /^(?:dark\s*mode|light\s*mode|dark\s*theme|light\s*theme|toggle\s*theme|switch\s*theme|shut\s*up|be\s*quiet|quiet|mute\s*doodles?|doodles?\s*(?:on|off)|start\s*timer|pause\s*timer|reset\s*timer|my\s*bookmarks?|open\s*bookmarks?|my\s*timetable|open\s*timetable|offline\s*library)[!.?\s]*$/i;

/**
 * True for casual greetings, small talk, or direct Lambda Prep UI/navigation controls
 * (theme toggle, doodles, focus timer, bookmarks, offline, timetable). These never need
 * library PDF lookups, Doxxmarks matching, or web search steps.
 */
export function isCasualOrSiteControlQuery(query: string): boolean {
  const clean = query.trim();
  if (!clean) return true;
  if (GREETING_RE.test(clean)) return true;
  if (STANDALONE_SHORT_CONTROL_RE.test(clean)) return true;
  // Don't classify a PDF-generation prompt or academic explanation as a simple UI control.
  if (/\b(?:generate|create|make|build|export|explain|derive|solve|define|compare|difference|what\s+is|why\s+is|how\s+does|pdf-py|notes|numerical|formula|equation|chapter|quiz|flashcard)\b/i.test(clean)) {
    return false;
  }
  return clean.length <= 90 && SITE_CONTROL_RE.test(clean);
}

/**
 * True ONLY when a student question genuinely needs live web search (current news,
 * circulars, date sheets, explicit web lookup). Avoids firing slow unnecessary web
 * searches on textbook doubts, math, jokes, or Lambda Prep UI commands.
 */
export function shouldOfferWebSearch(query: string): boolean {
  const clean = query.trim();
  if (clean.length < 12) return false;
  if (isCasualOrSiteControlQuery(clean)) return false;
  return LIVE_WEB_SEARCH_RE.test(clean);
}

/**
 * Generates authentic, lightweight Fliky library status steps & optional internal
 * Lambda Prep / Doxxmarks reference pills with zero D1 reads.
 * Never emits unnecessary "Going to the library…" steps for greetings or UI controls.
 */
export function buildFlikyLibrarySteps(
  query: string,
  activePdfName?: string | null,
  activeClassSlug?: string | null,
  activeSubject?: string | null,
): { steps: AiStatusEventPayload[]; internalSources: AiSourceItem[]; doxxmarksContext: string } {
  const cleanQuery = query.trim();
  const isCasualOrUi = isCasualOrSiteControlQuery(cleanQuery);

  // Casual greetings and direct site controls (theme, timer, timetable, bookmarks) need zero library lookups.
  if (isCasualOrUi) {
    return {
      steps: [],
      internalSources: [],
      doxxmarksContext: '',
    };
  }

  const subject = detectStudySubject(cleanQuery);
  const doxxMatches = matchDoxxmarksTopics(cleanQuery, activeClassSlug, 4, activeSubject);
  const mentionsPdfOrResource =
    Boolean(activePdfName) ||
    /\b(pdf|notes?|paper|papers|pyq|prelim|specimen|textbook|workbook|syllabus|resources?|library|cisce)\b/i.test(
      cleanQuery,
    );
  const steps: AiStatusEventPayload[] = [];
  const internalSources: AiSourceItem[] = [];

  if (mentionsPdfOrResource || subject) {
    steps.push({ step: 'library', message: 'Going to the library…' });
  }

  if (activePdfName) {
    const shortName = activePdfName.length > 42 ? `${activePdfName.slice(0, 39)}…` : activePdfName;
    steps.push({ step: 'chapter', message: `Opening "${shortName}"…` });
  } else if (subject) {
    steps.push({ step: 'searching_book', message: `Checking ${subject.label} notes & papers…` });
    internalSources.push({
      title: `${subject.label} Notes & Papers`,
      url: subject.route,
      domain: 'lambda-prep.pages.dev',
      kind: 'library',
    });
  }

  if (doxxMatches.length > 0) {
    steps.push({
      step: 'doxxmarks',
      message: `Found ${doxxMatches.length} Doxxmarks revision link${doxxMatches.length === 1 ? '' : 's'}…`,
    });
    internalSources.push(...doxxmarksMatchesToSources(doxxMatches));
  }

  if (/\b(timetable|exam date|schedule|2027|date sheet)\b/i.test(cleanQuery)) {
    internalSources.push({
      title: 'CISCE 2027 Timetables',
      url: '/timetables',
      domain: 'lambda-prep.pages.dev',
      kind: 'library',
    });
  }

  if (steps.length > 0) {
    steps.push({ step: 'understanding', message: 'Understanding your question…' });
  }
  return { steps, internalSources, doxxmarksContext: formatDoxxmarksContext(doxxMatches) };
}

interface SearxngJsonResponse {
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
    snippet?: string;
  }>;
}

/**
 * Queries public SearXNG instances in priority order (`shrt.win` first) with automatic
 * fallback on 403/429/5xx, HTML challenges, or timeouts. Returns sanitized snippets & sources.
 */
export async function searchWebSearxng(
  query: string,
  maxResults = 4,
  externalSignal?: AbortSignal,
): Promise<{ snippets: WebSearchSnippet[]; sources: AiSourceItem[]; instanceUsed?: string }> {
  const cleanQuery = query.trim().slice(0, 260);
  if (!cleanQuery) return { snippets: [], sources: [] };

  const limit = Math.min(5, Math.max(1, maxResults));
  const candidates = pickCandidateInstances(getSearxngInstances());
  const deadline = Date.now() + TOTAL_SEARCH_BUDGET_MS;

  for (const origin of candidates) {
    if (externalSignal?.aborted) break;
    const remainingMs = deadline - Date.now();
    if (remainingMs < 400) break;

    const searchUrl = new URL('/search', origin);
    searchUrl.searchParams.set('q', cleanQuery);
    searchUrl.searchParams.set('format', 'json');
    searchUrl.searchParams.set('language', 'en');
    searchUrl.searchParams.set('safesearch', '1');

    const controller = new AbortController();
    const timeoutMs = Math.min(INSTANCE_TIMEOUT_MS, remainingMs);
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const res = await fetch(searchUrl.toString(), {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'LambdaPrep-Fliky/1.0 (+https://lambda-prep.pages.dev)',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        console.warn(`[searxng] ${origin} returned HTTP ${res.status}; falling back.`);
        markInstanceCooldown(origin);
        continue;
      }

      const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
      const rawText = await res.text();
      if (
        !contentType.includes('application/json') &&
        !rawText.trimStart().startsWith('{')
      ) {
        console.warn(`[searxng] ${origin} returned non-JSON body; falling back.`);
        markInstanceCooldown(origin);
        continue;
      }

      let data: SearxngJsonResponse;
      try {
        data = JSON.parse(rawText) as SearxngJsonResponse;
      } catch {
        console.warn(`[searxng] ${origin} returned invalid JSON; falling back.`);
        markInstanceCooldown(origin);
        continue;
      }

      if (!Array.isArray(data.results)) {
        markInstanceCooldown(origin);
        continue;
      }

      const snippets: WebSearchSnippet[] = [];
      const sources: AiSourceItem[] = [];
      const seenUrls = new Set<string>();

      for (const r of data.results) {
        if (snippets.length >= limit) break;
        const safe = sanitizeWebSourceUrl(r.url ?? '');
        if (!safe || seenUrls.has(safe.url)) continue;
        seenUrls.add(safe.url);
        const title = (
          typeof r.title === 'string' && r.title.trim() ? r.title.trim() : safe.domain
        ).slice(0, 120);
        const rawSnippet = typeof r.content === 'string' ? r.content : typeof r.snippet === 'string' ? r.snippet : '';
        const snippet = rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 650);
        snippets.push({ title, url: safe.url, domain: safe.domain, snippet });
        sources.push({ title, url: safe.url, domain: safe.domain, kind: 'web' });
      }

      if (snippets.length > 0) {
        instanceCooldownUntil.delete(origin);
        return { snippets, sources, instanceUsed: origin };
      }
      // Valid empty results list — don't hammer fallback instances unnecessarily.
      return { snippets: [], sources: [], instanceUsed: origin };
    } catch (err) {
      const isExternal = Boolean(externalSignal?.aborted);
      if (!isExternal) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[searxng] ${origin} failed (${msg}); falling back.`);
        markInstanceCooldown(origin);
      }
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    }
  }

  return { snippets: [], sources: [] };
}

/** Clears cached instance cooldowns (used by unit tests). */
export function __resetSearxngCooldownsForTests(): void {
  instanceCooldownUntil.clear();
}

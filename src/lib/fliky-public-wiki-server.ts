import docFrontendRaw from '../../wiki/Frontend.md?raw';
import docSearchRaw from '../../wiki/Resource-Search.md?raw';
import docBookmarksRaw from '../../wiki/Bookmarks-and-Student-QoL.md?raw';
import docPdfViewerRaw from '../../wiki/PDF-Viewer-and-Offline-Cache.md?raw';
import docTimetablesFlikyRaw from '../../wiki/Timetables-and-Fliky.md?raw';
import docDoxxmarksRaw from '../../wiki/Doxxmarks-and-Revision-Notes.md?raw';

const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com/Jivaansh-Yadav/lambda-prep/main';
const GITHUB_FETCH_TIMEOUT_MS = 7_500;
const GITHUB_FILE_CACHE_TTL_MS = 5 * 60_000;
const MAX_PUBLIC_GITHUB_FILE_CHARS = 8_000;

interface PublicWikiDoc {
  slug: string;
  title: string;
  keywords: string[];
  raw: string;
}

const PUBLIC_WIKI_DOCS: readonly PublicWikiDoc[] = [
  {
    slug: 'Timetables-and-Fliky.md',
    title: 'Timetables & Fliky Assistant',
    keywords: [
      'fliky',
      'doodle',
      'doodles',
      'grr',
      'laser',
      'lone wanderer',
      'family man',
      'shut up',
      'quiet',
      'mute',
      'island',
      'timer',
      'pomodoro',
      'focus',
      'countdown',
      'timetable',
      'ics',
      'calendar',
      'subject',
      'talkie',
    ],
    raw: docTimetablesFlikyRaw,
  },
  {
    slug: 'Frontend.md',
    title: 'Public UI, Theme & Navigation',
    keywords: [
      'theme',
      'dark mode',
      'light mode',
      'ui',
      'route',
      'page',
      'shortcut',
      'streak',
      'header',
      'footer',
      'onboarding',
      'tour',
      'i18n',
      'language',
    ],
    raw: docFrontendRaw,
  },
  {
    slug: 'PDF-Viewer-and-Offline-Cache.md',
    title: 'PDF Viewer, Ink, Snip & Offline Library',
    keywords: [
      'pdf',
      'viewer',
      'invert',
      'dark reading',
      'ink',
      'draw',
      'highlight',
      'snip',
      'scratchpad',
      'pip',
      'offline',
      'download',
      'cache',
      'fullscreen',
      'search',
    ],
    raw: docPdfViewerRaw,
  },
  {
    slug: 'Bookmarks-and-Student-QoL.md',
    title: 'Bookmarks, Folders & Study Habits',
    keywords: ['bookmark', 'bookmarks', 'folder', 'star', 'save', 'qol', 'recent'],
    raw: docBookmarksRaw,
  },
  {
    slug: 'Resource-Search.md',
    title: 'Library Search & Class Browse',
    keywords: [
      'resource',
      'resources',
      'search',
      'filter',
      'cisce',
      'community',
      'icse',
      'isc',
      'class',
      'subject',
      'paper',
    ],
    raw: docSearchRaw,
  },
  {
    slug: 'Doxxmarks-and-Revision-Notes.md',
    title: 'Doxxmarks Interactive Revision Links',
    keywords: ['doxxmarks', 'revision', 'chapter', 'notes', 'topic'],
    raw: docDoxxmarksRaw,
  },
];

const BLOCKED_PATH_FRAGMENTS = [
  'admin',
  'server.ts',
  '-server',
  '/server',
  'db',
  'schema',
  'token',
  'secret',
  'auth',
  'rate-limit',
  'cloudflare',
  'wrangler',
  'd1',
  'drive',
  'sync',
  'outbound',
  'analytics',
  'rum',
  'changelog',
  'operations-runbook',
  'deployment',
  'backend',
  'architecture',
  'integrations',
  'pipeline',
  'package.json',
  'repomix',
  'sitemap',
  '.env',
] as const;

const ALLOWED_PUBLIC_PATH_PREFIXES = [
  'src/components/lambda-prep/',
  'src/routes/',
  'src/hooks/',
  'src/lib/',
  'wiki/',
] as const;

const githubFileCache = new Map<string, { expiresAt: number; content: string }>();

/** Strips any sensitive or backend-only lines from public wiki excerpts. */
export function sanitizePublicWikiText(raw: string): string {
  return raw
    .split('\n')
    .filter((line) => {
      const lower = line.toLowerCase();
      return !(
        lower.includes('admin_passcode') ||
        lower.includes('admin_session') ||
        lower.includes('api_key') ||
        lower.includes('/api/admin') ||
        lower.includes('wrangler') ||
        lower.includes('schema.sql')
      );
    })
    .join('\n')
    .trim();
}

/** Strict guard so public Fliky can only read public frontend UI files or student-safe wiki pages. */
export function isPublicGithubPathAllowed(filePath: string): boolean {
  const normalized = filePath.trim().replace(/^\/+/, '');
  if (!normalized || normalized.length > 160) return false;
  if (normalized.includes('..') || normalized.includes('\\')) return false;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    if (code <= 31 || code === 127) return false;
  }

  const lower = normalized.toLowerCase();
  if (BLOCKED_PATH_FRAGMENTS.some((frag) => lower.includes(frag))) {
    return false;
  }

  if (lower.startsWith('wiki/')) {
    return PUBLIC_WIKI_DOCS.some((doc) => `wiki/${doc.slug.toLowerCase()}` === lower);
  }

  return ALLOWED_PUBLIC_PATH_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

const SITE_BEHAVIOR_TRIGGER =
  /\b(fliky|doodle|doodles|grr|laser|lone wanderer|family man|shut up|quiet|mute|theme|dark mode|light mode|invert|pomodoro|focus timer|countdown|timetable|bookmark|bookmarks|offline|snip|scratchpad|pip|resource|settings|toggle|feature|how does lambda|what can you do|turn yourself off|turn on|turn off)\b/i;

/** Returns true when offering GitHub raw UI file lookup helps answer a site-feature or UI question. */
export function shouldOfferGithubFileTool(query: string): boolean {
  return SITE_BEHAVIOR_TRIGGER.test(query);
}

/**
 * Selects up to 2 compact public-safe wiki excerpts relevant to the user's question
 * plus actionable feature mappings (no admin, DB, backend, or secret details).
 */
export function selectPublicWikiContext(query: string, pathname?: string): string {
  const q = `${query} ${pathname ?? ''}`.toLowerCase();
  if (!SITE_BEHAVIOR_TRIGGER.test(q) && q.trim().length > 0) {
    return '';
  }

  const scored = PUBLIC_WIKI_DOCS.map((doc) => {
    let score = 0;
    for (const kw of doc.keywords) {
      if (q.includes(kw)) score += kw.includes(' ') ? 3 : 2;
    }
    return { doc, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  const chosen = scored.length > 0 ? scored.map((s) => s.doc) : [PUBLIC_WIKI_DOCS[0]!];
  const sections: string[] = [
    '\nPublic Site Wiki & Live Controls Guide (public UI only):',
    '- Doodles toggle (`lp:doodles-enabled:v1`): ON = "Family Man" (doodles active + Fliky reacts to header doodles); OFF = "Lone Wanderer :(" (doodles paused/muted + Fliky stops grring). If asked to shut up / stop grring / turn off doodles, emit ```action {"action":"toggle_doodles","value":false}```.',
    '- Theme: emit ```action {"action":"set_theme","value":"dark"|"light"|"system"}``` or `toggle_theme`. PDF dark mode: `toggle_pdf_invert`. Focus timer: `control_focus_timer` (`start`|"pause"|"reset"). Island tabs: `open_fliky_tab` (`chat`|"countdown"|"pomodoro"|"updates").',
    '- Key public UI files you may inspect via `fetch_github_file`: `src/components/lambda-prep/footer-doodles.tsx`, `src/components/lambda-prep/dynamic-island.tsx`, `src/components/lambda-prep/pdf-reader.tsx`, `src/hooks/use-persisted-flag.ts`, `wiki/Timetables-and-Fliky.md`, `wiki/PDF-Viewer-and-Offline-Cache.md`.',
  ];

  let remainingChars = 2_000;
  for (const doc of chosen) {
    if (remainingChars <= 160) break;
    const clean = sanitizePublicWikiText(doc.raw).slice(0, Math.min(950, remainingChars));
    if (clean) {
      sections.push(`\n[Wiki: ${doc.title} (${doc.slug})]\n${clean}`);
      remainingChars -= clean.length;
    }
  }

  return sections.join('\n');
}

/**
 * Fetches an allowlisted public frontend/wiki file from GitHub raw CDN
 * with 5-minute in-isolate caching. Blocks all admin, server, DB, and secret paths.
 */
export async function fetchPublicGithubRawFile(
  filePath: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; path: string; content: string; error?: string }> {
  const cleanPath = filePath.trim().replace(/^\/+/, '');
  if (!isPublicGithubPathAllowed(cleanPath)) {
    return {
      ok: false,
      path: cleanPath,
      content: '',
      error: 'Blocked: path is outside the public frontend UI & student wiki allowlist.',
    };
  }

  const now = Date.now();
  const cached = githubFileCache.get(cleanPath);
  if (cached && cached.expiresAt > now) {
    return { ok: true, path: cleanPath, content: cached.content };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GITHUB_FETCH_TIMEOUT_MS);
  const forwardAbort = () => ctrl.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    const res = await fetch(`${GITHUB_RAW_BASE}/${cleanPath}`, {
      headers: { accept: 'text/plain; charset=utf-8' },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        path: cleanPath,
        content: '',
        error: `GitHub raw returned HTTP ${res.status}`,
      };
    }
    const rawText = await res.text();
    const content = rawText.slice(0, MAX_PUBLIC_GITHUB_FILE_CHARS);
    if (githubFileCache.size >= 32) {
      const oldest = githubFileCache.keys().next().value;
      if (typeof oldest === 'string') githubFileCache.delete(oldest);
    }
    githubFileCache.set(cleanPath, {
      expiresAt: now + GITHUB_FILE_CACHE_TTL_MS,
      content,
    });
    return { ok: true, path: cleanPath, content };
  } catch (err) {
    return {
      ok: false,
      path: cleanPath,
      content: '',
      error: err instanceof Error ? err.message : 'Fetch failed',
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

import type { AiSourceItem } from './ai-types';

export const GITHUB_REPO_OWNER = 'Jivaansh-Yadav';
export const GITHUB_REPO_NAME = 'lambda-prep';
export const GITHUB_REPO_BRANCH = 'main';
export const GITHUB_REPO_WEB_BASE = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`;
export const GITHUB_RAW_BASE = `https://raw.githubusercontent.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/${GITHUB_REPO_BRANCH}`;

const GITHUB_FETCH_TIMEOUT_MS = 8_000;
const GITHUB_CACHE_TTL_MS = 3 * 60_000;
const GITHUB_CACHE_MAX_ENTRIES = 64;
const MAX_RAW_RESPONSE_BYTES = 240_000;

export interface FetchedGitHubFile {
  ok: true;
  path: string;
  content: string;
  truncated: boolean;
  totalChars: number;
  rawUrl: string;
  blobUrl: string;
}

export interface FailedGitHubFile {
  ok: false;
  path: string;
  status?: number;
  error: string;
}

export type GitHubFileResult = FetchedGitHubFile | FailedGitHubFile;

const BLOCKED_SEGMENT_RE = /^(?:\.{1,2}|node_modules|dist|\.git|\.wrangler|\.output|\.cache)$/i;
const BLOCKED_SECRET_RE = /(?:^|\/)(?:\.env(?:\.[^/]*)?|.*\.(?:pem|key|p12|pfx|der|crt)|.*(?:secret|credential|password|private[-_]?key).*)$/i;
const BLOCKED_BINARY_OR_BULK_RE =
  /(?:\.(?:png|jpe?g|webp|gif|svg|ico|pdf|woff2?|ttf|otf|eot|mp4|webm|mp3|zip|gz|br|map|wasm|sqlite|db|lock)|^src\/data\/.*\.(?:json|xml)|^package-lock\.json)$/i;
const SAFE_PATH_CHAR_RE = /^[a-zA-Z0-9._/\-[\]$]+$/;

const rawFileCache = new Map<string, { expiresAt: number; content: string }>();

export function __clearGitHubRawCacheForTests(): void {
  rawFileCache.clear();
}

/**
 * Validates and normalizes a repository-relative POSIX path for raw GitHub fetching.
 * Rejects path traversal, URLs, secret files, binary assets, and bulk generated data files.
 */
export function sanitizeGitHubRepoPath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  let cleaned = rawPath.trim().replace(/\\/g, '/');
  if (!cleaned || cleaned.length > 200) return null;
  if (/^[a-zA-Z]+:\/\//.test(cleaned) || cleaned.startsWith('/') || cleaned.includes('?') || cleaned.includes('#')) {
    return null;
  }
  while (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2);
  }
  cleaned = cleaned.replace(/\/+$/g, '');
  if (!cleaned || !SAFE_PATH_CHAR_RE.test(cleaned)) return null;

  const segments = cleaned.split('/');
  if (segments.length > 10) return null;
  for (const seg of segments) {
    if (!seg || BLOCKED_SEGMENT_RE.test(seg)) return null;
  }

  if (BLOCKED_SECRET_RE.test(cleaned) || BLOCKED_BINARY_OR_BULK_RE.test(cleaned)) {
    return null;
  }

  return segments.join('/');
}

function encodeRepoSegments(repoPath: string): string {
  return repoPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function buildGitHubRawUrl(rawPath: string, branch = GITHUB_REPO_BRANCH): string | null {
  const clean = sanitizeGitHubRepoPath(rawPath);
  if (!clean) return null;
  const cleanBranch = /^[a-zA-Z0-9._/-]+$/.test(branch) ? branch : GITHUB_REPO_BRANCH;
  return `https://raw.githubusercontent.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/${cleanBranch}/${encodeRepoSegments(clean)}`;
}

export function buildGitHubBlobUrl(rawPath: string, branch = GITHUB_REPO_BRANCH): string | null {
  const clean = sanitizeGitHubRepoPath(rawPath);
  if (!clean) return null;
  const cleanBranch = /^[a-zA-Z0-9._/-]+$/.test(branch) ? branch : GITHUB_REPO_BRANCH;
  return `${GITHUB_REPO_WEB_BASE}/blob/${cleanBranch}/${encodeRepoSegments(clean)}`;
}

/**
 * Parses an indented Repomix `<directory_structure>` block into flat sorted POSIX paths.
 * Directory lines end with `/` and update the active ancestor stack; leaf lines emit full paths.
 */
export function parseDirectoryStructurePaths(directoryTree: string): string[] {
  if (!directoryTree || !directoryTree.trim()) return [];
  const lines = directoryTree.split(/\r?\n/);
  const stack: string[] = [];
  const files = new Set<string>();

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const indentMatch = /^( *)/.exec(rawLine);
    const spaces = indentMatch?.[1]?.length ?? 0;
    const depth = Math.floor(spaces / 2);
    const token = rawLine.trim();
    if (!token) continue;

    stack.length = depth;
    if (token.endsWith('/')) {
      const dirName = token.slice(0, -1).trim();
      if (dirName) stack[depth] = dirName;
    } else {
      const fullPath = [...stack.slice(0, depth).filter(Boolean), token].join('/');
      if (sanitizeGitHubRepoPath(fullPath)) {
        files.add(fullPath);
      }
    }
  }

  return Array.from(files).sort((a, b) => a.localeCompare(b));
}

/**
 * Fetches a single raw source/config file from `raw.githubusercontent.com/Jivaansh-Yadav/lambda-prep/main`.
 * Uses a short-lived in-memory cache and truncates oversized files cleanly.
 */
export async function fetchGitHubRawFile(
  rawPath: string,
  options?: { maxChars?: number; signal?: AbortSignal },
): Promise<GitHubFileResult> {
  const cleanPath = sanitizeGitHubRepoPath(rawPath);
  if (!cleanPath) {
    return {
      ok: false,
      path: String(rawPath ?? ''),
      error: 'Invalid or blocked repository path.',
    };
  }

  const rawUrl = buildGitHubRawUrl(cleanPath)!;
  const blobUrl = buildGitHubBlobUrl(cleanPath)!;
  const maxChars = Math.max(1_000, Math.min(32_000, options?.maxChars ?? 14_000));
  const nowMs = Date.now();

  const cached = rawFileCache.get(cleanPath);
  if (cached && cached.expiresAt > nowMs) {
    const truncated = cached.content.length > maxChars;
    return {
      ok: true,
      path: cleanPath,
      content: truncated
        ? `${cached.content.slice(0, maxChars)}\n// ...[truncated at ${maxChars} of ${cached.content.length} chars]`
        : cached.content,
      truncated,
      totalChars: cached.content.length,
      rawUrl,
      blobUrl,
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GITHUB_FETCH_TIMEOUT_MS);
  const forwardAbort = () => ctrl.abort();
  if (options?.signal) {
    if (options.signal.aborted) ctrl.abort();
    else options.signal.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    const res = await fetch(rawUrl, {
      method: 'GET',
      headers: {
        Accept: 'text/plain; charset=utf-8',
        'User-Agent': 'lambda-prep-admin-ai',
      },
      signal: ctrl.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        path: cleanPath,
        status: res.status,
        error:
          res.status === 404
            ? `File not found on main branch (${cleanPath}). Check the directory tree for the exact path.`
            : `GitHub returned HTTP ${res.status} for ${cleanPath}.`,
      };
    }

    const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentType.includes('text/html')) {
      return {
        ok: false,
        path: cleanPath,
        status: 502,
        error: `Unexpected HTML response while fetching raw file ${cleanPath}.`,
      };
    }

    const text = await res.text();
    if (text.length > MAX_RAW_RESPONSE_BYTES) {
      const sliced = text.slice(0, MAX_RAW_RESPONSE_BYTES);
      return {
        ok: true,
        path: cleanPath,
        content: `${sliced.slice(0, maxChars)}\n// ...[truncated large file: ${text.length} chars]`,
        truncated: true,
        totalChars: text.length,
        rawUrl,
        blobUrl,
      };
    }

    if (/^\s*<!doctype html/i.test(text)) {
      return {
        ok: false,
        path: cleanPath,
        status: 502,
        error: `Unexpected HTML payload for ${cleanPath}.`,
      };
    }

    if (rawFileCache.size >= GITHUB_CACHE_MAX_ENTRIES && !rawFileCache.has(cleanPath)) {
      const oldestKey = rawFileCache.keys().next().value;
      if (typeof oldestKey === 'string') rawFileCache.delete(oldestKey);
    }
    rawFileCache.set(cleanPath, {
      expiresAt: nowMs + GITHUB_CACHE_TTL_MS,
      content: text,
    });

    const truncated = text.length > maxChars;
    return {
      ok: true,
      path: cleanPath,
      content: truncated
        ? `${text.slice(0, maxChars)}\n// ...[truncated at ${maxChars} of ${text.length} chars]`
        : text,
      truncated,
      totalChars: text.length,
      rawUrl,
      blobUrl,
    };
  } catch (err) {
    return {
      ok: false,
      path: cleanPath,
      error: err instanceof Error ? err.message : 'Network error fetching raw file from GitHub.',
    };
  } finally {
    clearTimeout(timer);
    if (options?.signal) {
      options.signal.removeEventListener('abort', forwardAbort);
    }
  }
}

/**
 * Fetches multiple validated raw repository files concurrently within a shared character budget.
 */
export async function fetchGitHubRawFiles(
  paths: readonly string[],
  options?: {
    maxFiles?: number;
    maxTotalChars?: number;
    maxPerFileChars?: number;
    signal?: AbortSignal;
  },
): Promise<{
  fetched: FetchedGitHubFile[];
  failed: FailedGitHubFile[];
  sources: AiSourceItem[];
  formattedXml: string;
}> {
  const maxFiles = Math.max(1, Math.min(8, options?.maxFiles ?? 4));
  const maxTotalChars = Math.max(4_000, options?.maxTotalChars ?? 24_000);
  const maxPerFileChars = Math.max(2_000, options?.maxPerFileChars ?? 12_000);

  const uniquePaths: string[] = [];
  const invalidPaths: FailedGitHubFile[] = [];
  const seen = new Set<string>();

  for (const raw of paths) {
    if (uniquePaths.length >= maxFiles) break;
    const clean = sanitizeGitHubRepoPath(raw);
    if (!clean) {
      if (typeof raw === 'string' && raw.trim()) {
        invalidPaths.push({
          ok: false,
          path: raw.trim(),
          error: 'Invalid or blocked repository path.',
        });
      }
      continue;
    }
    if (seen.has(clean)) continue;
    seen.add(clean);
    uniquePaths.push(clean);
  }

  const results = await Promise.all(
    uniquePaths.map((p) => fetchGitHubRawFile(p, { maxChars: maxPerFileChars, signal: options?.signal })),
  );

  const fetched: FetchedGitHubFile[] = [];
  const failed: FailedGitHubFile[] = [...invalidPaths];
  const xmlParts: string[] = [];
  const sources: AiSourceItem[] = [];
  let usedChars = 0;

  for (const res of results) {
    if (!res.ok) {
      failed.push(res);
      continue;
    }
    const remaining = maxTotalChars - usedChars;
    if (remaining <= 400) break;
    const contentSlice =
      res.content.length > remaining
        ? `${res.content.slice(0, remaining)}\n// ...[trimmed to fit context budget]`
        : res.content;
    const clamped: FetchedGitHubFile = {
      ...res,
      content: contentSlice,
      truncated: res.truncated || res.content.length > remaining,
    };
    fetched.push(clamped);
    usedChars += contentSlice.length;
    xmlParts.push(
      `<github_file path="${clamped.path}" url="${clamped.blobUrl}">\n${clamped.content}\n</github_file>`,
    );
    sources.push({
      title: clamped.path,
      url: clamped.blobUrl,
      domain: 'github.com',
      kind: 'repo',
    });
  }

  return {
    fetched,
    failed,
    sources,
    formattedXml: xmlParts.join('\n\n'),
  };
}

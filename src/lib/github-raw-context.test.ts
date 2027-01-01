import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __clearGitHubRawCacheForTests,
  buildGitHubBlobUrl,
  buildGitHubRawUrl,
  fetchGitHubRawFile,
  fetchGitHubRawFiles,
  parseDirectoryStructurePaths,
  sanitizeGitHubRepoPath,
} from './github-raw-context';

describe('github-raw-context helpers', () => {
  afterEach(() => {
    __clearGitHubRawCacheForTests();
    vi.restoreAllMocks();
  });

  it('validates safe repository paths and rejects traversal, URLs, secrets, and binaries', () => {
    expect(sanitizeGitHubRepoPath('src/lib/admin-export.ts')).toBe('src/lib/admin-export.ts');
    expect(sanitizeGitHubRepoPath('./scripts/d1-migrate-v6.mjs')).toBe('scripts/d1-migrate-v6.mjs');
    expect(sanitizeGitHubRepoPath('src/routes/classes.$classId.$subjectSlug.tsx')).toBe(
      'src/routes/classes.$classId.$subjectSlug.tsx',
    );
    expect(sanitizeGitHubRepoPath('src/routes/sitemap[.]xml.ts')).toBe('src/routes/sitemap[.]xml.ts');

    expect(sanitizeGitHubRepoPath('../.env')).toBeNull();
    expect(sanitizeGitHubRepoPath('/etc/passwd')).toBeNull();
    expect(sanitizeGitHubRepoPath('.env.local')).toBeNull();
    expect(sanitizeGitHubRepoPath('certs/private.pem')).toBeNull();
    expect(sanitizeGitHubRepoPath('https://evil.com/file.ts')).toBeNull();
    expect(sanitizeGitHubRepoPath('public/lambda-prep-logo.png')).toBeNull();
    expect(sanitizeGitHubRepoPath('src/data/admin-repomix-context.xml')).toBeNull();
    expect(sanitizeGitHubRepoPath('node_modules/pkg/index.js')).toBeNull();
  });

  it('builds encoded GitHub raw and blob URLs on Jivaansh-Yadav/lambda-prep main branch', () => {
    expect(buildGitHubRawUrl('src/routes/sitemap[.]xml.ts')).toBe(
      'https://raw.githubusercontent.com/Jivaansh-Yadav/lambda-prep/main/src/routes/sitemap%5B.%5Dxml.ts',
    );
    expect(buildGitHubBlobUrl('src/lib/admin-export.ts')).toBe(
      'https://github.com/Jivaansh-Yadav/lambda-prep/blob/main/src/lib/admin-export.ts',
    );
    expect(buildGitHubRawUrl('.env')).toBeNull();
  });

  it('parses Repomix indented directory_structure lines into sorted repo-relative paths', () => {
    const tree = [
      'scripts/',
      '  d1-migrate-v6.mjs',
      'src/',
      '  lib/',
      '    admin-export.ts',
      '  routes/',
      '    classes.$classId.tsx',
      'schema.sql',
    ].join('\n');
    expect(parseDirectoryStructurePaths(tree)).toEqual([
      'schema.sql',
      'scripts/d1-migrate-v6.mjs',
      'src/lib/admin-export.ts',
      'src/routes/classes.$classId.tsx',
    ]);
  });

  it('fetches raw GitHub files cleanly, caches repeated reads, and returns repo source citations', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('export const EXPECTED_SCHEMA_VERSION = 6;\n', {
          status: 200,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
      );

    const first = await fetchGitHubRawFile('src/lib/schema-version.ts');
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.content).toContain('EXPECTED_SCHEMA_VERSION = 6');
      expect(first.blobUrl).toBe(
        'https://github.com/Jivaansh-Yadav/lambda-prep/blob/main/src/lib/schema-version.ts',
      );
    }

    // Second fetch hits in-memory cache without another HTTP call.
    const multi = await fetchGitHubRawFiles(['src/lib/schema-version.ts', '.env']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(multi.fetched).toHaveLength(1);
    expect(multi.failed).toHaveLength(1);
    expect(multi.sources).toEqual([
      {
        title: 'src/lib/schema-version.ts',
        url: 'https://github.com/Jivaansh-Yadav/lambda-prep/blob/main/src/lib/schema-version.ts',
        domain: 'github.com',
        kind: 'repo',
      },
    ]);
    expect(multi.formattedXml).toContain('<github_file path="src/lib/schema-version.ts"');
  });
});

import { describe, expect, it } from 'vitest';
import {
  isPublicGithubPathAllowed,
  sanitizePublicWikiText,
  selectPublicWikiContext,
  shouldOfferGithubFileTool,
} from './fliky-public-wiki-server';

describe('fliky public wiki & GitHub raw allowlist', () => {
  it('allows public UI components, student hooks, and public-safe wiki files', () => {
    expect(isPublicGithubPathAllowed('src/components/lambda-prep/footer-doodles.tsx')).toBe(true);
    expect(isPublicGithubPathAllowed('src/components/lambda-prep/dynamic-island.tsx')).toBe(true);
    expect(isPublicGithubPathAllowed('src/hooks/use-persisted-flag.ts')).toBe(true);
    expect(isPublicGithubPathAllowed('wiki/Timetables-and-Fliky.md')).toBe(true);
  });

  it('blocks admin, database, server, token, auth, and traversal paths strictly', () => {
    expect(isPublicGithubPathAllowed('src/routes/admin.tsx')).toBe(false);
    expect(isPublicGithubPathAllowed('src/lib/ai-admin-context-server.ts')).toBe(false);
    expect(isPublicGithubPathAllowed('src/lib/db.ts')).toBe(false);
    expect(isPublicGithubPathAllowed('src/server.ts')).toBe(false);
    expect(isPublicGithubPathAllowed('schema.sql')).toBe(false);
    expect(isPublicGithubPathAllowed('wiki/Admin-and-Analytics.md')).toBe(false);
    expect(isPublicGithubPathAllowed('wiki/Database.md')).toBe(false);
    expect(isPublicGithubPathAllowed('../wrangler.toml')).toBe(false);
    expect(isPublicGithubPathAllowed('package.json')).toBe(false);
  });

  it('strips sensitive strings and injects public wiki context only on site-feature queries', () => {
    const sanitized = sanitizePublicWikiText(
      'Use doodles toggle.\nADMIN_PASSCODE=secret\nLine about /api/admin/sync\nFliky Focus timer works.',
    );
    expect(sanitized).toContain('Use doodles toggle.');
    expect(sanitized).toContain('Fliky Focus timer works.');
    expect(sanitized).not.toContain('ADMIN_PASSCODE');
    expect(sanitized).not.toContain('/api/admin');

    expect(shouldOfferGithubFileTool('how do i stop doodles from grring?')).toBe(true);
    expect(shouldOfferGithubFileTool('state ohm law')).toBe(false);

    const ctx = selectPublicWikiContext('turn off doodles and stop grring', '/');
    expect(ctx).toContain('Lone Wanderer');
    expect(ctx).toContain('toggle_doodles');
    expect(ctx).not.toContain('ADMIN_PASSCODE');
    expect(selectPublicWikiContext('derive snell law', '/classes/icse-10')).toBe('');
  });
});

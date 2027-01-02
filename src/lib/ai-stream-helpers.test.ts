import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SEARXNG_INSTANCES,
  __resetSearxngCooldownsForTests,
  buildFlikyLibrarySteps,
  getSearxngInstances,
  sanitizeSearxngBaseUrl,
  sanitizeWebSourceUrl,
  searchWebSearxng,
  shouldOfferWebSearch,
} from './ai-web-search-server';
import { isTechnicalCodeQuery } from './ai-admin-context-server';

describe('live AI search (SearXNG fallback), Fliky library steps & hybrid Repomix routing', () => {
  afterEach(() => {
    __resetSearxngCooldownsForTests();
    vi.restoreAllMocks();
  });

  it('validates external web source URLs and blocks loopback/private/unsafe schemes', () => {
    expect(sanitizeWebSourceUrl('https://www.cisce.org/syllabus')).toEqual({
      url: 'https://www.cisce.org/syllabus',
      domain: 'cisce.org',
    });
    expect(sanitizeWebSourceUrl('http://localhost:3000/secret')).toBeNull();
    expect(sanitizeWebSourceUrl('http://127.0.0.1/api')).toBeNull();
    expect(sanitizeWebSourceUrl('http://169.254.169.254/latest/meta-data')).toBeNull();
    expect(sanitizeWebSourceUrl('http://10.0.0.5/internal')).toBeNull();
    expect(sanitizeWebSourceUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeWebSourceUrl('https://user:pass@example.com/a')).toBeNull();
  });

  it('orders shrt.win first and strictly validates SearXNG instance overrides', () => {
    expect(DEFAULT_SEARXNG_INSTANCES[0]).toBe('https://shrt.win');
    expect(sanitizeSearxngBaseUrl('https://shrt.win/search?foo=1')).toBe('https://shrt.win');
    expect(sanitizeSearxngBaseUrl('http://shrt.win')).toBeNull();
    expect(sanitizeSearxngBaseUrl('https://localhost:8080')).toBeNull();
    expect(sanitizeSearxngBaseUrl('https://user:pass@shrt.win')).toBeNull();

    const merged = getSearxngInstances('https://my-searx.example.org, http://bad.example, https://shrt.win');
    expect(merged[0]).toBe('https://my-searx.example.org');
    expect(merged[1]).toBe('https://shrt.win');
    expect(merged.filter((x) => x === 'https://shrt.win')).toHaveLength(1);
  });

  it('falls back to the next SearXNG instance when the top instance returns 403 or HTML', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Forbidden', { status: 403 }))
      .mockResolvedValueOnce(
        new Response('<!doctype html><html><body>Challenge</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              { title: 'Blocked Private', url: 'http://127.0.0.1/secret', content: 'bad' },
              { title: 'CISCE Syllabus', url: 'https://www.cisce.org/syllabus', content: 'Official ICSE syllabus.' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const res = await searchWebSearxng('ICSE Physics syllabus', 3);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(res.instanceUsed).toBe(DEFAULT_SEARXNG_INSTANCES[2]);
    expect(res.sources).toEqual([
      { title: 'CISCE Syllabus', url: 'https://www.cisce.org/syllabus', domain: 'cisce.org', kind: 'web' },
    ]);
    expect(res.snippets[0]?.snippet).toBe('Official ICSE syllabus.');
  });

  it('builds playful subject-aware Fliky library status steps and internal source pills', () => {
    const physics = buildFlikyLibrarySteps('Explain Ohm law for ICSE Class 10 Physics');
    expect(physics.steps.some((s) => s.message.includes('Going to the library'))).toBe(true);
    expect(physics.steps.some((s) => s.message.includes('Physics'))).toBe(true);
    expect(physics.internalSources[0]?.url).toBe('/resources?q=physics');

    const pdf = buildFlikyLibrarySteps('Explain Q4', 'ICSE_2025_Physics.pdf');
    expect(pdf.steps.some((s) => s.message.includes('ICSE_2025_Physics.pdf'))).toBe(true);
  });

  it('skips web search for greetings, UI commands, and standard textbook doubts; enables it for live/recent queries', () => {
    expect(shouldOfferWebSearch('hi')).toBe(false);
    expect(shouldOfferWebSearch('switch to dark mode')).toBe(false);
    expect(shouldOfferWebSearch('Explain the steps of the Calvin cycle in photosynthesis')).toBe(false);
    expect(shouldOfferWebSearch('Latest CISCE 2027 board exam circular updates')).toBe(true);
    expect(shouldOfferWebSearch('Search the web for official ICSE 2027 date sheet news')).toBe(true);
  });

  it('routes Repomix code context strictly on technical/code questions', () => {
    expect(isTechnicalCodeQuery('Summarize traffic trends and bounce rate')).toBe(false);
    expect(isTechnicalCodeQuery('How many students visited yesterday?')).toBe(false);
    expect(isTechnicalCodeQuery('Where is D1 rate limiting handled in server.ts?')).toBe(true);
    expect(isTechnicalCodeQuery('Show the schema.sql indexes for flicky_student_prompts')).toBe(true);
    expect(isTechnicalCodeQuery('Debug pdf-reader.tsx zoom bug')).toBe(true);
    expect(isTechnicalCodeQuery('How does searxng fallback work?')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildDoxxmarksTopicUrl,
  matchDoxxmarksTopics,
  normalizeDoxxmarksClassSlug,
} from './doxxmarks-topics';

describe('doxxmarks-topics', () => {
  it('resolves Ohm’s Law to the exact expected Doxxmarks topic URL', () => {
    const matches = matchDoxxmarksTopics("Explain Ohm's Law for ICSE 10 Physics", 'icse-10', 3);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.url).toBe(
      'https://doxxmarks.pages.dev/?class=icse-10&subject=Physics&chapter=7&topic=3',
    );
  });

  it('normalizes isc-11 and isc-12 slugs to Doxxmarks icse-11 and icse-12', () => {
    expect(normalizeDoxxmarksClassSlug('isc-11')).toBe('icse-11');
    expect(normalizeDoxxmarksClassSlug('isc-12')).toBe('icse-12');
    expect(normalizeDoxxmarksClassSlug('icse-10')).toBe('icse-10');
    expect(
      buildDoxxmarksTopicUrl({ slug: 'icse-10', subject: 'Physics', chapter: 7, topic: 3 }),
    ).toBe('https://doxxmarks.pages.dev/?class=icse-10&subject=Physics&chapter=7&topic=3');
  });

  it('returns empty array for unrelated short filler', () => {
    expect(matchDoxxmarksTopics('hi there')).toEqual([]);
  });

  it('supports subject synonyms and respects activeSubject hint', () => {
    const matches = matchDoxxmarksTopics('icse 10 phy refraction prism', 'icse-10', 3, 'Physics');
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.subject).toBe('Physics');
    expect(matches[0]?.url).toContain('https://doxxmarks.pages.dev/?class=icse-10');
  });
});

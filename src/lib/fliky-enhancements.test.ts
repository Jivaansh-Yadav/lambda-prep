import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeConsoleText } from './dev-console';
import { isDoodleAudioMuted, isTabUnfocused } from './doodle-prefs';
import { FLIKY_PROMPT_STARTERS, pickRandomStarters } from './fliky-starters';
import {
  __resetFlikyStatusCacheForTests,
  readCachedFlikyStatus,
  writeCachedFlikyStatus,
} from './fliky-status-cache';
import { loadConversations, upsertConversation } from './chat-storage';
import { PDF_STUDY_TIPS } from './pdf-study-tips';
import { buildFlikyLibrarySteps, isCasualOrSiteControlQuery } from './ai-web-search-server';

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mock = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('window', {
    localStorage: mock,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { pathname: '/fliky-talkie' },
  });
  return { store, mock };
}

afterEach(() => {
  vi.unstubAllGlobals();
  __resetFlikyStatusCacheForTests();
});

describe('FLIKY_PROMPT_STARTERS & pickRandomStarters', () => {
  it('contains 28 unique prompts spanning required categories', () => {
    expect(FLIKY_PROMPT_STARTERS.length).toBe(28);
    const labels = new Set(FLIKY_PROMPT_STARTERS.map((s) => s.label));
    expect(labels.size).toBe(28);

    const categories = new Set(FLIKY_PROMPT_STARTERS.map((s) => s.category));
    for (const required of ['pdf', 'diagram', 'definitions', 'site', 'resources', 'doxxmarks', 'practice']) {
      expect(categories.has(required as (typeof FLIKY_PROMPT_STARTERS)[number]['category'])).toBe(true);
    }
  });

  it('picks 4 unique prompts and avoids previous batch when excluded', () => {
    let seed = 0.13;
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const first = pickRandomStarters(FLIKY_PROMPT_STARTERS, 4, undefined, rng);
    expect(first).toHaveLength(4);
    expect(new Set(first.map((s) => s.label)).size).toBe(4);

    const exclude = new Set(first.map((s) => s.label));
    const second = pickRandomStarters(FLIKY_PROMPT_STARTERS, 4, exclude, rng);
    expect(second).toHaveLength(4);
    for (const item of second) {
      expect(exclude.has(item.label)).toBe(false);
    }
  });
});

describe('sanitizeConsoleText', () => {
  it('redacts tokens, API keys, passwords, cookies, and emails without losing HTTP context', () => {
    const raw =
      'HTTP 429 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def api_key=nvapi-1234567890abcdef token=sk-abcdefghijklmno gh=ghp_123456789012345 user=student@example.com passcode=secret123';
    const cleaned = sanitizeConsoleText(raw, 400);
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(cleaned).not.toContain('nvapi-1234567890abcdef');
    expect(cleaned).not.toContain('sk-abcdefghijklmno');
    expect(cleaned).not.toContain('ghp_123456789012345');
    expect(cleaned).not.toContain('student@example.com');
    expect(cleaned).not.toContain('secret123');
    expect(cleaned).toContain('HTTP 429');
    expect(cleaned).toContain('[redacted]');
    expect(cleaned).toContain('[redacted-email]');
  });
});

describe('fliky-status-cache', () => {
  it('caches configured status and expires cleanly after TTL', () => {
    installMockLocalStorage();
    expect(readCachedFlikyStatus(1000)).toBeNull();
    writeCachedFlikyStatus(true, 1000);
    expect(readCachedFlikyStatus(2000)).toBe(true);

    // Force fresh localStorage read after resetting memory cache
    __resetFlikyStatusCacheForTests();
    expect(readCachedFlikyStatus(5000)).toBe(true);

    // Expired after 15 minutes
    expect(readCachedFlikyStatus(1000 + 15 * 60 * 1000 + 1)).toBeNull();
  });
});

describe('chat-storage persistence of Fliky status & sources', () => {
  it('preserves sources, statusLog, and responseMeta across reloads', () => {
    installMockLocalStorage();
    upsertConversation('flicky', {
      id: 'conv-1',
      title: 'Ohm Law',
      createdAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:01:00.000Z',
      messages: [
        {
          id: 'u-1',
          role: 'user',
          content: 'Explain Ohm Law',
          createdAt: '2027-01-01T00:00:00.000Z',
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: 'V = IR',
          createdAt: '2027-01-01T00:01:00.000Z',
          sources: [
            {
              title: 'CISCE Physics Specimen',
              url: '/resources',
              domain: 'lambda-prep.pages.dev',
              kind: 'library',
            },
          ],
          statusLog: [
            { step: 'library', message: 'Searching official CISCE PDFs…' },
            { step: 'writing', message: 'Drafting answer…' },
          ],
          responseMeta: {
            httpStatus: 200,
            cached: true,
            elapsedMs: 142,
          },
        },
      ],
    });

    const loaded = loadConversations('flicky');
    expect(loaded).toHaveLength(1);
    const reply = loaded[0]!.messages[1]!;
    expect(reply.sources).toHaveLength(1);
    expect(reply.sources![0]!.title).toBe('CISCE Physics Specimen');
    expect(reply.statusLog).toHaveLength(2);
    expect(reply.statusLog![0]!.step).toBe('library');
    expect(reply.responseMeta).toEqual({
      httpStatus: 200,
      cached: true,
      elapsedMs: 142,
    });
  });
});

describe('doodle focus mute helpers', () => {
  it('mutes when document is hidden or window loses focus', () => {
    installMockLocalStorage();
    vi.stubGlobal('document', {
      hidden: false,
      hasFocus: () => false,
      fullscreenElement: null,
      body: { classList: { contains: () => false } },
      querySelector: () => null,
    });
    expect(isTabUnfocused()).toBe(true);
    expect(isDoodleAudioMuted()).toBe(true);

    vi.stubGlobal('document', {
      hidden: false,
      hasFocus: () => true,
      fullscreenElement: null,
      body: { classList: { contains: () => false } },
      querySelector: () => null,
    });
    expect(isTabUnfocused()).toBe(false);
    expect(isDoodleAudioMuted()).toBe(false);
  });
});

describe('pdf-study-tips Fliky Talkie coverage', () => {
  it('includes Fliky Talkie suggestion tips', () => {
    const flikyTips = PDF_STUDY_TIPS.filter((t) => t.category === 'fliky');
    expect(flikyTips.length).toBeGreaterThanOrEqual(10);
  });
});

describe('isCasualOrSiteControlQuery & buildFlikyLibrarySteps', () => {
  it('skips library steps for greetings and direct site controls even with an active PDF', () => {
    for (const msg of ['hi', 'hey!', 'hello', 'thanks', 'switch to dark mode', 'open my personalized timetable', 'open bookmarks']) {
      expect(isCasualOrSiteControlQuery(msg)).toBe(true);
      const result = buildFlikyLibrarySteps(msg, 'Physics_Specimen.pdf', 'icse-10', 'Physics');
      expect(result.steps).toEqual([]);
      expect(result.internalSources).toEqual([]);
    }

    expect(isCasualOrSiteControlQuery('Explain Ohm law for ICSE Class 10 Physics')).toBe(false);
    const studyResult = buildFlikyLibrarySteps('Explain Ohm law for ICSE Class 10 Physics');
    expect(studyResult.steps.some((s) => s.step === 'library')).toBe(true);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import {
  DOODLES_ENABLED_KEY,
  isDoodleQuietEnvironment,
  isReaderMaximized,
  isSmallScreenDoodleViewport,
  loadDoodlesEnabled,
  saveDoodlesEnabled,
} from '@/lib/doodle-prefs';

describe('doodle-prefs', () => {
  beforeEach(() => {
    window.localStorage.removeItem(DOODLES_ENABLED_KEY);
    document.body.classList.remove('pseudo-fullscreen-open');
    document.body.innerHTML = '';
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });

  it('defaults to enabled and persists toggle updates', () => {
    expect(loadDoodlesEnabled()).toBe(true);
    saveDoodlesEnabled(false);
    expect(loadDoodlesEnabled()).toBe(false);
    expect(isDoodleQuietEnvironment()).toBe(true);
    saveDoodlesEnabled(true);
    expect(loadDoodlesEnabled()).toBe(true);
    expect(isDoodleQuietEnvironment()).toBe(false);
  });

  it('goes quiet when tab is hidden or switched away', () => {
    expect(isDoodleQuietEnvironment()).toBe(false);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    expect(isDoodleQuietEnvironment()).toBe(true);
  });

  it('goes quiet when PDF or document reader is maximized', () => {
    expect(isReaderMaximized()).toBe(false);
    document.body.classList.add('pseudo-fullscreen-open');
    expect(isReaderMaximized()).toBe(true);
    expect(isDoodleQuietEnvironment()).toBe(true);

    document.body.classList.remove('pseudo-fullscreen-open');
    const el = document.createElement('div');
    el.className = 'pdf-reader-shell is-fullscreen';
    document.body.appendChild(el);
    expect(isReaderMaximized()).toBe(true);
    expect(isDoodleQuietEnvironment()).toBe(true);
  });

  it('allows success-banner doodles on small screens while keeping header-only viewport detection and quiet admin routes', () => {
    const origMatchMedia = window.matchMedia;
    const origPathname = window.location.pathname;
    try {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches: query.includes('767px'),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      });
      expect(isSmallScreenDoodleViewport()).toBe(true);
      expect(isDoodleQuietEnvironment()).toBe(false);

      window.history.pushState({}, '', '/admin');
      expect(isDoodleQuietEnvironment()).toBe(true);
    } finally {
      window.history.pushState({}, '', origPathname);
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });
});

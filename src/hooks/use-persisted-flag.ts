import { useCallback, useEffect, useState } from 'react';

export const PERSISTED_FLAG_SYNC_EVENT = 'lp:persisted-flag-sync';

/** Updates a persisted boolean flag cleanly and broadcasts to mounted hook consumers. */
export function setPersistedFlagValue(storageKey: string, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, value ? '1' : '0');
  } catch {
    // Ignore private/disabled storage errors.
  }
  window.dispatchEvent(
    new CustomEvent<{ key: string; value: boolean }>(PERSISTED_FLAG_SYNC_EVENT, {
      detail: { key: storageKey, value },
    }),
  );
}

/**
 * A boolean that survives reloads, backed by `localStorage`.
 *
 * The stored value is read in an effect rather than in the `useState`
 * initialiser on purpose: these pages are server-rendered, and reading
 * `localStorage` during the first render would make the client's first
 * markup disagree with the server's (a hydration mismatch) for every reader
 * who has the flag on. Applying it one tick later costs a single frame of the
 * default state and keeps SSR and hydration identical.
 *
 * Returns `[value, toggle]` — synchronized across same-tab callers via event.
 */
export function usePersistedFlag(storageKey: string, fallback = false) {
  const [value, setValue] = useState(fallback);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored === '1') setValue(true);
      else if (stored === '0') setValue(false);
      else setValue(fallback);
    } catch {
      // Safari in private mode (and any browser with site data disabled)
      // throws on access. The toggle still works for this session.
    }
    setLoaded(true);

    const onSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ key?: string; value?: boolean }>).detail;
      if (detail?.key === storageKey && typeof detail.value === 'boolean') {
        setValue(detail.value);
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== storageKey) return;
      if (ev.newValue === '1') setValue(true);
      else if (ev.newValue === '0') setValue(false);
    };
    window.addEventListener(PERSISTED_FLAG_SYNC_EVENT, onSync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PERSISTED_FLAG_SYNC_EVENT, onSync);
      window.removeEventListener('storage', onStorage);
    };
  }, [storageKey, fallback]);

  useEffect(() => {
    // Skipped until the read above has run, otherwise the fallback would
    // overwrite a stored `true` before it ever gets a chance to load.
    if (!loaded) return;
    try {
      window.localStorage.setItem(storageKey, value ? '1' : '0');
    } catch {
      // Storage full or unavailable — nothing to recover, the flag is
      // still correct in memory.
    }
  }, [storageKey, value, loaded]);

  const toggle = useCallback(() => setValue(current => !current), []);

  return [value, toggle] as const;
}

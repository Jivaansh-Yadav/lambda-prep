export const DOODLES_ENABLED_KEY = 'lp:doodles-enabled:v1';
export const DOODLES_ENABLED_EVENT = 'lp:doodles-enabled-change';

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
};

/** Returns whether Fliky's doodle family is enabled (defaults to true). */
export function loadDoodlesEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(DOODLES_ENABLED_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

/** Persists the doodle toggle preference and notifies active listeners immediately. */
export function saveDoodlesEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DOODLES_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(
    new CustomEvent<{ enabled: boolean }>(DOODLES_ENABLED_EVENT, {
      detail: { enabled },
    }),
  );
}

/** Subscribes to same-tab and cross-tab changes to Fliky's doodle family toggle. */
export function subscribeDoodlesEnabled(listener: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<{ enabled?: boolean }> | undefined)?.detail;
    listener(typeof detail?.enabled === 'boolean' ? detail.enabled : loadDoodlesEnabled());
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === DOODLES_ENABLED_KEY) listener(loadDoodlesEnabled());
  };
  window.addEventListener(DOODLES_ENABLED_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DOODLES_ENABLED_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export const DOODLE_SMALL_SCREEN_MEDIA = '(max-width: 767px)';

/** True on small screens (< 768px) where playful header doodle peek/laser play stays off. */
export function isSmallScreenDoodleViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(DOODLE_SMALL_SCREEN_MEDIA).matches;
  } catch {
    return false;
  }
}

/** True when the current route is inside the Admin panel. */
export function isAdminDoodleRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location?.pathname ?? '';
  return p === '/admin' || p.startsWith('/admin/');
}

/** True when any PDF/document reader is currently maximized or fullscreen. */
export function isReaderMaximized(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  if (doc.fullscreenElement || doc.webkitFullscreenElement) return true;
  if (doc.body?.classList.contains('pseudo-fullscreen-open')) return true;
  if (doc.querySelector('.pdf-reader-shell.is-fullscreen')) return true;
  return false;
}

/** True when the browser tab is hidden or the window has lost focus. */
export function isTabUnfocused(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.hidden) return true;
  if (typeof document.hasFocus === 'function' && !document.hasFocus()) return true;
  return false;
}

/**
 * True when doodles must stay completely quiet and inactive (no play, animations, sound, or Fliky GRR):
 * - User toggled Fliky's doodle family OFF
 * - Browser tab is hidden / switched away
 * - PDF or document reader is maximized / fullscreen
 * - Admin panel route (/admin)
 */
export function isDoodleQuietEnvironment(): boolean {
  if (typeof document === 'undefined') return false;
  if (!loadDoodlesEnabled()) return true;
  if (document.hidden) return true;
  if (isReaderMaximized()) return true;
  if (isAdminDoodleRoute()) return true;
  return false;
}

/**
 * True when doodle audio must be muted (covers everything in `isDoodleQuietEnvironment`
 * plus window/tab focus loss via `document.hasFocus()`).
 */
export function isDoodleAudioMuted(): boolean {
  return isDoodleQuietEnvironment() || isTabUnfocused();
}

/** Subscribes to any change affecting whether doodles should stay quiet. */
export function subscribeDoodleQuietEnvironment(listener: (quiet: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  let last = isDoodleQuietEnvironment();
  const emitIfChanged = () => {
    const next = isDoodleQuietEnvironment();
    if (next !== last) {
      last = next;
      listener(next);
    }
  };
  const onVisibility = () => emitIfChanged();
  const onFullscreen = () => emitIfChanged();
  const onResizeOrNav = () => emitIfChanged();
  const unsubEnabled = subscribeDoodlesEnabled(() => emitIfChanged());

  const mq = typeof window.matchMedia === 'function' ? window.matchMedia(DOODLE_SMALL_SCREEN_MEDIA) : null;
  const onMediaChange = () => emitIfChanged();
  mq?.addEventListener?.('change', onMediaChange);

  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onFullscreen);
  document.addEventListener('webkitfullscreenchange', onFullscreen);
  window.addEventListener('resize', onResizeOrNav, { passive: true });
  window.addEventListener('popstate', onResizeOrNav);

  let mo: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined' && document.body) {
    mo = new MutationObserver(() => emitIfChanged());
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  return () => {
    unsubEnabled();
    mq?.removeEventListener?.('change', onMediaChange);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('webkitfullscreenchange', onFullscreen);
    window.removeEventListener('resize', onResizeOrNav);
    window.removeEventListener('popstate', onResizeOrNav);
    mo?.disconnect();
  };
}

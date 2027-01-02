import { useRouterState } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

const MIN_VISIBLE_MS = 180;
const SAFETY_TIMEOUT_MS = 4500;

/**
 * Full-viewport blurred, slightly darkened transition overlay featuring the
 * Lambda (λ) watermark with a ghost-shine sweep while navigating to another
 * route — prevents the brief flash/refresh feel of the outgoing page.
 */
export function RouteLoadingOverlay() {
  const isRouterPending = useRouterState({
    select: (s) => s.status === 'pending' || s.isLoading,
  });
  const locationKey = useRouterState({
    select: (s) => `${s.location.pathname}${s.location.searchStr}`,
  });

  const [clickPending, setClickPending] = useState(false);
  const [visible, setVisible] = useState(false);
  const shownAtRef = useRef<number>(0);
  const hideTimerRef = useRef<number | null>(null);
  const safetyTimerRef = useRef<number | null>(null);
  const prevLocationRef = useRef<string>(locationKey);

  // Trigger immediately on internal anchor clicks so the outgoing page never
  // visibly flashes or pauses before TanStack Router begins loading the target.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const rawHref = anchor.getAttribute('href') ?? '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
        return;
      }

      let dest: URL;
      try {
        dest = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (dest.origin !== window.location.origin) return;
      // Same document path + query (hash-only or exact current page) — no overlay.
      if (dest.pathname === window.location.pathname && dest.search === window.location.search) {
        return;
      }
      // Download endpoints aren't route navigations.
      if (dest.pathname.startsWith('/api/')) return;

      setClickPending(true);
      if (safetyTimerRef.current !== null) window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = window.setTimeout(() => {
        setClickPending(false);
        safetyTimerRef.current = null;
      }, SAFETY_TIMEOUT_MS);
    };

    document.addEventListener('click', handleClick, { capture: true });
    return () => {
      document.removeEventListener('click', handleClick, { capture: true });
      if (safetyTimerRef.current !== null) window.clearTimeout(safetyTimerRef.current);
    };
  }, []);

  // Once the destination route key updates, release the click-pending latch.
  useEffect(() => {
    if (locationKey !== prevLocationRef.current) {
      prevLocationRef.current = locationKey;
      setClickPending(false);
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
      }
    }
  }, [locationKey]);

  const active = isRouterPending || clickPending;

  useEffect(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }

    if (active) {
      if (!visible) {
        shownAtRef.current = Date.now();
        setVisible(true);
      }
      return;
    }

    if (!visible) return;
    const elapsed = Date.now() - shownAtRef.current;
    const remaining = Math.max(0, MIN_VISIBLE_MS - elapsed);
    hideTimerRef.current = window.setTimeout(() => {
      setVisible(false);
      hideTimerRef.current = null;
    }, remaining);

    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [active, visible]);

  if (!visible) return null;

  return (
    <div
      className={`lp-route-loader${active ? ' is-active' : ' is-leaving'}`}
      role="status"
      aria-live="polite"
      aria-label="Loading page"
    >
      <div className="lp-route-loader-mark" aria-hidden="true">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 512 512"
          className="lp-route-loader-svg"
        >
          <defs>
            <linearGradient id="lpLoaderGhostGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.2)" />
              <stop offset="38%" stopColor="rgba(255,255,255,0.28)" />
              <stop offset="50%" stopColor="rgba(255,255,255,0.96)" />
              <stop offset="62%" stopColor="rgba(125,211,252,0.55)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.18)" />
              <animateTransform
                attributeName="gradientTransform"
                type="translate"
                from="-1.2 0"
                to="1.2 0"
                dur="1.15s"
                repeatCount="indefinite"
              />
            </linearGradient>
            <linearGradient id="lpLoaderRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(56,189,248,0.85)" />
              <stop offset="50%" stopColor="rgba(37,99,235,0.45)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.15)" />
            </linearGradient>
            <filter id="lpLoaderGlow" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle ambient ring */}
          <circle
            cx="256"
            cy="256"
            r="224"
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="12"
          />
          <circle
            cx="256"
            cy="256"
            r="224"
            fill="none"
            stroke="url(#lpLoaderRingGrad)"
            strokeWidth="14"
            strokeLinecap="round"
            strokeDasharray="340 1070"
            className="lp-route-loader-ring"
          />

          {/* Ghost-shine Lambda (λ) mark */}
          <g
            filter="url(#lpLoaderGlow)"
            transform="translate(256, 256) scale(1.62) translate(-88.26, -96.5)"
          >
            <path
              d="M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z"
              fill="rgba(255,255,255,0.16)"
            />
            <path
              d="M47.243238 12.929372v25.907582h21.335657l8.762858 27.050564-65.14995 100.963372h32.003485l46.48125-68.578894 30.479512 76.960764 48.00522-15.23976-7.61987-23.62162-22.09765 6.85789L87.628587 12.929372H47.243238z"
              fill="url(#lpLoaderGhostGrad)"
            />
          </g>
        </svg>
      </div>
    </div>
  );
}

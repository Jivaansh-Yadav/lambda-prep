import { useEffect } from 'react';

const SPOTLIGHT_SELECTOR = [
  '.resource-file-card',
  '.resource-folder-card',
  '.class-card',
  '.subject-card',
  '.source-card',
  '.content-card',
  '.offline-card',
  '.lp-bookmark-card',
  '.quick-search-link',
  '.timetable-index-card',
  '.timetable-popup-card',
  '.timetable-instruction-card',
  '.ny27-gift-item',
  '.pdf-card-hover-popout',
  '.admin-card',
  '.admin-kpi-card',
  '.admin-category-card',
  '.share-file-card',
  '.share-link-card',
  '.share-message-card',
].join(', ');

/**
 * Lightweight site-wide mouse-trackable spotlight shine for resource cards and
 * interactive surfaces. Writes `--spot-x` / `--spot-y` directly to the hovered
 * element via rAF with zero React re-renders.
 */
export function CardSpotlightLayer() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    let rafId = 0;
    let activeCard: HTMLElement | null = null;
    let nextX = 0;
    let nextY = 0;

    const clearActive = () => {
      if (activeCard) {
        activeCard.classList.remove('is-spot-active');
        activeCard = null;
      }
    };

    const flush = () => {
      rafId = 0;
      if (!activeCard || !activeCard.isConnected) return;
      const r = activeCard.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      activeCard.style.setProperty('--spot-x', `${Math.round(nextX - r.left)}px`);
      activeCard.style.setProperty('--spot-y', `${Math.round(nextY - r.top)}px`);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const target = e.target instanceof Element ? e.target : null;
      const card = target?.closest<HTMLElement>(SPOTLIGHT_SELECTOR) ?? null;
      if (!card) {
        clearActive();
        return;
      }
      if (card !== activeCard) {
        clearActive();
        activeCard = card;
        activeCard.classList.add('is-spot-active');
      }
      nextX = e.clientX;
      nextY = e.clientY;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onPointerLeaveWindow = () => clearActive();

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeaveWindow, { passive: true });
    window.addEventListener('blur', onPointerLeaveWindow);
    window.addEventListener('scroll', onPointerLeaveWindow, { capture: true, passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      clearActive();
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeaveWindow);
      window.removeEventListener('blur', onPointerLeaveWindow);
      window.removeEventListener('scroll', onPointerLeaveWindow, { capture: true });
    };
  }, []);

  return null;
}

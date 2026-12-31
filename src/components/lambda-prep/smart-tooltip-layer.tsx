import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { computeSmartTooltipPosition, type BoxRect } from '@/lib/resource-display';

interface ActiveTooltip {
  text: string;
  anchor: BoxRect;
  el: HTMLElement;
}

const SHOW_DELAY_MS = 280;
const STASH_ATTR = 'data-lp-stashed-title';

function isFinePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function getTooltipTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const candidate = node.closest<HTMLElement>(
    '[data-tooltip], [title], button[aria-label], a[aria-label], [role="button"][aria-label]',
  );
  if (!candidate) return null;
  // Skip elements that opt out or are disabled / hidden
  if (candidate.getAttribute('data-tooltip') === 'off') return null;
  return candidate;
}

function readTooltipText(el: HTMLElement): string | null {
  const explicit = el.getAttribute('data-tooltip')?.trim();
  if (explicit && explicit !== 'off') return explicit;
  const stashed = el.getAttribute(STASH_ATTR)?.trim();
  if (stashed) return stashed;
  const titleAttr = el.getAttribute('title')?.trim();
  if (titleAttr) return titleAttr;
  // For icon-only buttons/links without visible text, use aria-label as helpful description.
  if (
    el.tagName === 'BUTTON' ||
    el.tagName === 'A' ||
    el.getAttribute('role') === 'button'
  ) {
    const visibleText = el.textContent?.trim() ?? '';
    const aria = el.getAttribute('aria-label')?.trim();
    if (aria && visibleText.length <= 2) return aria;
  }
  return null;
}

function restoreTitle(el: HTMLElement | null) {
  if (!el) return;
  const stashed = el.getAttribute(STASH_ATTR);
  if (stashed !== null) {
    el.setAttribute('title', stashed);
    el.removeAttribute(STASH_ATTR);
  }
}

/**
 * Global rounded cloud tooltip layer with a triangular arrow pointing directly
 * at the hovered button/control. Clamps cleanly inside viewport bounds and flips
 * top/bottom automatically near screen edges.
 */
export function SmartTooltipLayer() {
  const [tip, setTip] = useState<ActiveTooltip | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isFinePointer()) return;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hideNow = () => {
      clearTimer();
      restoreTitle(activeElRef.current);
      activeElRef.current = null;
      setTip(null);
    };

    const handlePointerOver = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const target = getTooltipTarget(e.target);
      if (!target) {
        hideNow();
        return;
      }
      if (target === activeElRef.current) return;

      hideNow();
      const text = readTooltipText(target);
      if (!text) return;

      // Temporarily stash native title so the slow OS tooltip never overlaps ours.
      if (target.hasAttribute('title')) {
        target.setAttribute(STASH_ATTR, target.getAttribute('title') ?? '');
        target.removeAttribute('title');
      }
      activeElRef.current = target;

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (activeElRef.current !== target || !target.isConnected) return;
        const freshText = readTooltipText(target);
        if (!freshText) return;
        const r = target.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        setTip({
          text: freshText,
          anchor: { left: r.left, top: r.top, width: r.width, height: r.height },
          el: target,
        });
      }, SHOW_DELAY_MS);
    };

    const handlePointerOut = (e: PointerEvent) => {
      const current = activeElRef.current;
      if (!current) return;
      const related = e.relatedTarget instanceof Node ? e.relatedTarget : null;
      if (related && current.contains(related)) return;
      hideNow();
    };

    document.addEventListener('pointerover', handlePointerOver, { passive: true });
    document.addEventListener('pointerout', handlePointerOut, { passive: true });
    window.addEventListener('pointerdown', hideNow, { passive: true });
    window.addEventListener('scroll', hideNow, { capture: true, passive: true });
    window.addEventListener('resize', hideNow, { passive: true });
    window.addEventListener('keydown', hideNow, { passive: true });

    return () => {
      hideNow();
      document.removeEventListener('pointerover', handlePointerOver);
      document.removeEventListener('pointerout', handlePointerOut);
      window.removeEventListener('pointerdown', hideNow);
      window.removeEventListener('scroll', hideNow, { capture: true });
      window.removeEventListener('resize', hideNow);
      window.removeEventListener('keydown', hideNow);
    };
  }, []);

  useLayoutEffect(() => {
    const bubble = tipRef.current;
    if (!bubble || !tip) return;
    const rect = bubble.getBoundingClientRect();
    const pos = computeSmartTooltipPosition(
      tip.anchor,
      { width: Math.max(40, rect.width), height: Math.max(24, rect.height) },
      { width: window.innerWidth, height: window.innerHeight },
      { gap: 10, margin: 8, arrowPadding: 14 },
    );
    bubble.style.left = `${pos.left}px`;
    bubble.style.top = `${pos.top}px`;
    bubble.style.setProperty('--tip-arrow-left', `${pos.arrowLeft}px`);
    bubble.dataset['placement'] = pos.placement;
    bubble.classList.add('is-visible');
  }, [tip]);

  if (!tip || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      className="lp-smart-tooltip"
      data-placement="top"
    >
      <span className="lp-smart-tooltip-text">{tip.text}</span>
      <span className="lp-smart-tooltip-arrow" aria-hidden="true" />
    </div>,
    document.body,
  );
}

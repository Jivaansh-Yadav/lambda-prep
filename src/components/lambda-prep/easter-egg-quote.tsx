import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { BRAND_MARK } from '@/lib/brand';
import { pickRandomMotivationQuote } from '@/lib/pdf-study-tips';

export const EASTER_EGG_EVENT = 'lambda-prep:motivation-quote';

export function triggerMotivationQuotePopup() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EASTER_EGG_EVENT));
  }
}

/**
 * 10-second dismissible popup opened when the user rapidly clicks the λ logo 3 times.
 */
export function EasterEggQuotePopup() {
  const [quote, setQuote] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onTrigger = () => {
      const picked = pickRandomMotivationQuote(quote);
      setQuote(picked.text);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setQuote(null), 10_000);
    };
    window.addEventListener(EASTER_EGG_EVENT, onTrigger);
    return () => {
      window.removeEventListener(EASTER_EGG_EVENT, onTrigger);
      if (timer) clearTimeout(timer);
    };
  }, [quote]);

  if (!quote) return null;

  return (
    <aside className="lp-quote-toast" role="status" aria-live="polite">
      <img src={BRAND_MARK} alt="" width={34} height={34} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-primary">
          <Sparkles size={11} />
          You found the λ spark!
        </p>
        <p className="mt-1 text-xs leading-relaxed text-foreground">{quote}</p>
      </div>
      <button
        type="button"
        className="lp-island-close"
        onClick={() => setQuote(null)}
        aria-label="Dismiss quote"
      >
        <X size={14} />
      </button>
    </aside>
  );
}

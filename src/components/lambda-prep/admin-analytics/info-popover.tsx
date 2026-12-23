import { Info, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Accessible `(i)` info dialog button placed cleanly in card headers. */
export function AdminCardInfo({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        aria-label={`About ${title}`}
        aria-haspopup="dialog"
        title={`About ${title}`}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent text-muted-foreground/80 transition-all hover:border-indigo-500/25 hover:bg-indigo-500/10 hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 dark:hover:text-indigo-300"
      >
        <Info size={16} />
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
            onClick={close}
            role="presentation"
          >
            <div
              className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-indigo-500/25 bg-background shadow-2xl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label={`About ${title}`}
            >
              <div className="flex items-start justify-between gap-4 border-b border-border/70 bg-gradient-to-r from-indigo-500/[0.09] via-violet-500/[0.06] to-transparent px-6 py-5">
                <h3 className="flex items-center gap-3 text-lg font-semibold text-foreground">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-600 dark:bg-indigo-400/20 dark:text-indigo-300">
                    <Info size={18} />
                  </span>
                  {title}
                </h3>
                <button
                  type="button"
                  autoFocus
                  onClick={close}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="space-y-4 overflow-auto px-6 py-5 text-[15px] leading-relaxed text-muted-foreground">
                {children}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Standard lead + body paragraph used inside AdminCardInfo dialogs. */
export function AdminInfoNote({ lead, children }: { lead: string; children?: ReactNode }) {
  return (
    <p>
      <strong className="font-semibold text-foreground">{lead}</strong>
      {children ? <> {children}</> : null}
    </p>
  );
}

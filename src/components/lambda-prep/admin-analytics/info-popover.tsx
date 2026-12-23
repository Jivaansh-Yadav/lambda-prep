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
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info size={14} />
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[1px]"
            onClick={close}
            role="presentation"
          >
            <div
              className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-border bg-background p-6 shadow-xl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label={`About ${title}`}
            >
              <div className="mb-3 flex items-start justify-between gap-4">
                <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <Info size={16} className="shrink-0 text-indigo-500 dark:text-indigo-400" />
                  {title}
                </h3>
                <button
                  type="button"
                  autoFocus
                  onClick={close}
                  className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label="Close"
                >
                  <X size={17} />
                </button>
              </div>
              <div className="space-y-3 overflow-auto text-sm leading-relaxed text-muted-foreground">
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
      <strong className="font-medium text-foreground">{lead}</strong>
      {children ? <> {children}</> : null}
    </p>
  );
}

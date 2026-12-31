import { Link } from '@tanstack/react-router';
import { ArrowRight, Bookmark, Check, Plus, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { trackBookmarkAnalytics } from '@/lib/bookmarks-server';
import { clampOffsetToViewport } from '@/lib/resource-display';
import { playPopSound } from '@/lib/ui-sounds';
import {
  createStudyList,
  hydrateStudyStorage,
  loadStudyLists,
  subscribeStudyStorage,
  toggleItemInList,
  type StudyList,
} from '@/lib/study-storage';

/**
 * Inline anchored bookmark label popover (replaces modal window dialog).
 * Closes cleanly on outside click or Escape.
 */
export function BookmarksPanel({
  open,
  onOpenChange,
  activeItem,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  activeItem: { fileId: string; fileName: string; classLabel?: string; href: string };
}) {
  const [lists, setLists] = useState<StudyList[]>([]);
  const [newLabelName, setNewLabelName] = useState('');
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => setLists(loadStudyLists());
    sync();
    void hydrateStudyStorage();
    return subscribeStudyStorage(sync);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('.resource-watch-action-btn.is-bookmark')) return;
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!open || !el) return;
    el.style.transform = '';
    const rect = el.getBoundingClientRect();
    const { dx, dy } = clampOffsetToViewport(
      rect,
      { width: window.innerWidth, height: window.innerHeight },
      12,
    );
    if (dx !== 0 || dy !== 0) {
      el.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }, [open, lists.length]);

  const handleToggle = (listId: string) => {
    const added = toggleItemInList(listId, activeItem);
    playPopSound(added ? 'bright' : 'unmark');
    trackBookmarkAnalytics(added ? 'save' : 'unsave', activeItem.fileId);
  };

  const handleCreateLabel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabelName.trim();
    if (!trimmed) return;
    const alreadyExists = lists.some((l) => l.name.toLowerCase() === trimmed.toLowerCase());
    const created = createStudyList(trimmed);
    if (!created) return;
    setNewLabelName('');
    if (!alreadyExists) {
      trackBookmarkAnalytics('label_create');
    }
    const alreadySaved = created.items.some((i) => i.fileId === activeItem.fileId);
    if (!alreadySaved) {
      toggleItemInList(created.id, activeItem);
      playPopSound('bright');
      trackBookmarkAnalytics('save', activeItem.fileId);
    }
  };

  if (!open) return null;

  return (
    <div
      ref={popoverRef}
      className="lp-bookmarks-inline-popover"
      role="dialog"
      aria-label="Save to bookmarks"
    >
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[14px] font-bold text-foreground">
            <Bookmark size={14} className="shrink-0 text-primary" />
            Save to bookmarks
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground" title={activeItem.fileName}>
            {activeItem.fileName}
          </p>
        </div>
        <button
          type="button"
          className="lp-island-close"
          onClick={() => onOpenChange(false)}
          aria-label="Close bookmarks popup"
        >
          <X size={13} />
        </button>
      </div>

      <div className="min-w-0 space-y-2.5 p-3">
        <div
          className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5"
          role="group"
          aria-label="Bookmark labels"
        >
          {lists.map((list) => {
            const checked = list.items.some((i) => i.fileId === activeItem.fileId);
            return (
              <button
                key={list.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => handleToggle(list.id)}
                className={`flex w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                  checked
                    ? 'border-primary/50 bg-[var(--blue-soft)] text-primary'
                    : 'border-border bg-background text-foreground hover:border-primary/40 hover:bg-muted/50'
                }`}
              >
                <span className="truncate">{list.name}</span>
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                    checked
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-transparent'
                  }`}
                  aria-hidden="true"
                >
                  <Check size={11} strokeWidth={3} />
                </span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleCreateLabel} className="flex min-w-0 gap-1.5 border-t border-border pt-2.5">
          <Input
            value={newLabelName}
            onChange={(e) => setNewLabelName(e.target.value)}
            placeholder="New label…"
            maxLength={60}
            aria-label="New bookmark label name"
            className="h-8 min-w-0 flex-1 rounded-full px-3 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            disabled={!newLabelName.trim()}
            className="h-8 shrink-0 gap-1 rounded-full px-3 text-xs"
          >
            <Plus size={13} /> Add
          </Button>
        </form>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">Synced automagically</span>
          <Link
            to="/bookmarks"
            onClick={() => onOpenChange(false)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-primary"
          >
            Manage bookmarks <ArrowRight size={11} />
          </Link>
        </div>
      </div>
    </div>
  );
}

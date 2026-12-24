import { Link } from '@tanstack/react-router';
import { ArrowRight, Bookmark, Check, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { trackBookmarkAnalytics } from '@/lib/bookmarks-server';
import {
  createStudyList,
  hydrateStudyStorage,
  loadStudyLists,
  subscribeStudyStorage,
  toggleItemInList,
  type StudyList,
} from '@/lib/study-storage';

/**
 * Focused bookmark label picker shown when clicking the bookmark button on a
 * resource. Displays only the labels with multi-select checkmarks, plus an
 * inline input below to create a new label (and immediately save into it).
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

  useEffect(() => {
    const sync = () => setLists(loadStudyLists());
    sync();
    void hydrateStudyStorage();
    return subscribeStudyStorage(sync);
  }, []);

  const handleToggle = (listId: string) => {
    const added = toggleItemInList(listId, activeItem);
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
      trackBookmarkAnalytics('save', activeItem.fileId);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-sm grid-cols-[minmax(0,1fr)] overflow-hidden rounded-2xl border border-border bg-card p-0">
        <DialogHeader className="min-w-0 border-b border-border px-5 py-4 pr-10 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Bookmark size={16} className="shrink-0 text-primary" />
            Save to bookmarks
          </DialogTitle>
          <DialogDescription className="truncate text-xs" title={activeItem.fileName}>
            {activeItem.fileName}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3 p-4">
          {/* Multi-select label checklist */}
          <div
            className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5"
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
                  className={`flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                    checked
                      ? 'border-primary/50 bg-[var(--blue-soft)] text-primary'
                      : 'border-border bg-background text-foreground hover:border-primary/40 hover:bg-muted/40'
                  }`}
                >
                  <span className="truncate">{list.name}</span>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card text-transparent'
                    }`}
                    aria-hidden="true"
                  >
                    <Check size={13} strokeWidth={2.75} />
                  </span>
                </button>
              );
            })}
          </div>

          {/* Add new label */}
          <form onSubmit={handleCreateLabel} className="flex min-w-0 gap-2 border-t border-border pt-3">
            <Input
              value={newLabelName}
              onChange={(e) => setNewLabelName(e.target.value)}
              placeholder="New label…"
              maxLength={60}
              aria-label="New bookmark label name"
              className="h-9 min-w-0 flex-1 rounded-xl text-sm"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!newLabelName.trim()}
              className="h-9 shrink-0 gap-1 rounded-xl px-3"
            >
              <Plus size={14} /> Add
            </Button>
          </form>

          <div className="flex justify-end pt-0.5">
            <Link
              to="/bookmarks"
              onClick={() => onOpenChange(false)}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
            >
              Manage bookmarks <ArrowRight size={12} />
            </Link>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

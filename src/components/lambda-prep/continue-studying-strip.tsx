import { Link, useNavigate } from '@tanstack/react-router';
import { Bookmark, Clock, FileText, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { trackBookmarkAnalytics } from '@/lib/bookmarks-server';
import {
  clearRecentlyViewed,
  getUniqueBookmarkCount,
  hasBookmarkShareHash,
  hydrateStudyStorage,
  importSharedStudyList,
  loadRecentlyViewed,
  loadStudyLists,
  removeRecentlyViewed,
  subscribeStudyStorage,
  type RecentStudyItem,
} from '@/lib/study-storage';

/**
 * Zero-account "Continue studying" strip shown on Home and Class Hub pages.
 * Links "My bookmarks" directly to the dedicated /bookmarks page, and detects
 * legacy `#study-list=...` or `#bookmarks=...` share links in the URL hash.
 */
export function ContinueStudyingStrip({ classFilter }: { classFilter?: string }) {
  const navigate = useNavigate();
  const [recent, setRecent] = useState<RecentStudyItem[]>([]);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [sharedHashBanner, setSharedHashBanner] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const items = loadRecentlyViewed();
      setRecent(
        classFilter
          ? items.filter((i) => !i.classLabel || i.classLabel.toLowerCase().includes(classFilter.toLowerCase()))
          : items,
      );
      setBookmarkCount(getUniqueBookmarkCount(loadStudyLists()));
    };
    sync();
    void hydrateStudyStorage();

    if (typeof window !== 'undefined' && hasBookmarkShareHash(window.location.hash)) {
      setSharedHashBanner(window.location.hash);
    }

    return subscribeStudyStorage(sync);
  }, [classFilter]);

  const handleAcceptSharedList = () => {
    if (!sharedHashBanner) return;
    const summary = importSharedStudyList(sharedHashBanner);
    setSharedHashBanner(null);
    if (summary) {
      trackBookmarkAnalytics('share_import');
    }
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    void navigate({ to: '/bookmarks' });
  };

  if (recent.length === 0 && bookmarkCount === 0 && !sharedHashBanner) {
    return null;
  }

  return (
    <section className="container my-6 space-y-3" aria-label="Continue studying">
      {sharedHashBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/35 bg-[var(--blue-soft)] px-4 py-3 text-sm text-foreground">
          <span>Someone shared a bookmarks link with you. Add it to your saved bookmarks?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAcceptSharedList}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Import bookmarks
            </button>
            <button
              type="button"
              onClick={() => setSharedHashBanner(null)}
              className="rounded-lg px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground sm:text-base">
            <Clock size={16} className="text-primary" aria-hidden="true" />
            Continue studying
          </h2>
          <div className="flex items-center gap-2">
            <Link
              to="/bookmarks"
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Bookmark size={13} />
              My bookmarks{bookmarkCount > 0 ? ` (${bookmarkCount})` : ''}
            </Link>
            {recent.length > 0 && (
              <button
                type="button"
                onClick={clearRecentlyViewed}
                className="text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {recent.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Open any note or paper to pick up right where you left off.
          </p>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1">
            {recent.slice(0, 6).map((item) => (
              <div
                key={item.fileId}
                className="group relative flex min-w-[210px] max-w-[260px] shrink-0 items-center gap-2.5 rounded-xl border border-border bg-background px-3 py-2.5 transition-colors hover:border-primary/45"
              >
                <a href={item.href} className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--blue-soft)] text-primary">
                    <FileText size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-foreground" title={item.fileName}>
                      {item.fileName}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {item.classLabel || 'Resource'}
                      {item.lastPage ? ` · Page ${item.lastPage}` : ''}
                    </span>
                  </span>
                </a>
                <button
                  type="button"
                  onClick={() => removeRecentlyViewed(item.fileId)}
                  aria-label={`Remove ${item.fileName} from recently viewed`}
                  className="shrink-0 rounded p-1 text-muted-foreground/60 opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

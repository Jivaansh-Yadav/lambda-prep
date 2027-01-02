import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowUpRight, Bookmark, Clock, FileText, X } from 'lucide-react';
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
    <section className="container my-10 space-y-4 sm:my-12" aria-label="Continue studying">
      {sharedHashBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/35 bg-[var(--blue-soft)] px-5 py-4 text-sm text-foreground">
          <span>Someone shared a bookmarks link with you. Add it to your saved bookmarks?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAcceptSharedList}
              className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Import bookmarks
            </button>
            <button
              type="button"
              onClick={() => setSharedHashBanner(null)}
              className="rounded-xl px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--blue-soft)] text-primary">
              <Clock size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
                Continue studying
              </h2>
              <p className="text-xs text-muted-foreground sm:text-sm">
                Pick up right where you left off.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <Link
              to="/bookmarks"
              className="inline-flex items-center gap-2 rounded-xl border border-border bg-secondary px-4 py-2.5 text-sm font-semibold text-foreground transition-colors hover:border-primary/45 hover:text-primary"
            >
              <Bookmark size={15} />
              My bookmarks{bookmarkCount > 0 ? ` (${bookmarkCount})` : ''}
            </Link>
            {recent.length > 0 && (
              <button
                type="button"
                onClick={clearRecentlyViewed}
                className="rounded-xl px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {recent.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-background/50 px-5 py-6 text-sm text-muted-foreground">
            Open any note or paper to pick up right where you left off.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recent.slice(0, 6).map((item) => (
              <div
                key={item.fileId}
                className="group relative flex min-h-[88px] items-center gap-3 rounded-xl border border-border bg-background p-4 transition-[border-color,background-color,transform] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary/45 hover:bg-accent/35"
                data-pdf-preview-id={item.fileId}
                data-pdf-preview-name={item.fileName}
                data-pdf-preview-kind="pdf"
                data-pdf-preview-meta={item.lastPage ? `Last read · Page ${item.lastPage}` : 'Recently opened'}
                data-pdf-preview-context={item.classLabel || 'Resource'}
                data-pdf-preview-tone="blue"
              >
                <a href={item.href} className="flex min-w-0 flex-1 items-center gap-3.5">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--blue-soft)] text-primary">
                    <FileText size={22} strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className="line-clamp-2 text-sm font-semibold leading-snug text-foreground sm:text-[15px]"
                      title={item.fileName}
                    >
                      {item.fileName}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground sm:text-[13px]">
                      <span className="truncate">{item.classLabel || 'Resource'}</span>
                      {item.lastPage ? <span className="shrink-0">· Page {item.lastPage}</span> : null}
                    </span>
                  </span>
                  <ArrowUpRight
                    size={16}
                    className="shrink-0 text-primary opacity-0 transition-all duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100 group-focus-within:opacity-100"
                    aria-hidden="true"
                  />
                </a>
                <button
                  type="button"
                  onClick={() => removeRecentlyViewed(item.fileId)}
                  aria-label={`Remove ${item.fileName} from recently viewed`}
                  className="absolute right-2 top-2 shrink-0 rounded-lg p-1.5 text-muted-foreground/60 opacity-0 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

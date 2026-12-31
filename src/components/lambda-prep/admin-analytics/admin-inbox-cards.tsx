import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  Flag,
  Link2,
  Mail,
  RefreshCw,
  Search,
  UploadCloud,
  X,
} from 'lucide-react';
import { AdminTriageNoteBox } from '@/components/lambda-prep/admin-analytics/admin-triage-notes';
import { Button } from '@/components/ui/button';
import {
  RESOURCE_ISSUE_TYPE_LABELS,
  listAdminResourceIssues,
  updateAdminResourceIssueStatus,
  type AdminResourceIssuesResult,
  type ResourceIssueRow,
  type ResourceIssueStatus,
} from '@/lib/resource-issues-server';
import {
  ADMIN_TONE_STYLES,
  AdminPanel,
  ExportCsvButton,
  downloadCsv,
} from '@/components/lambda-prep/admin-analytics/admin-ui';
import {
  AdminCardInfo,
  AdminInfoNote,
} from '@/components/lambda-prep/admin-analytics/info-popover';
import { formatMomentLabel } from '@/lib/time-labels';
import {
  getAdminContributions,
  updateContributionStatus,
  type AdminContributionRow,
  type AdminContributionsResult,
  type ContributionStatus,
} from '@/lib/contribute-server';
import {
  getAdminContactMessages,
  replyToContactMessage,
  updateContactMessageStatus,
  type AdminContactMessageRow,
  type AdminContactMessagesResult,
  type ContactMessageStatus,
} from '@/lib/contact-server';

const CONTRIBUTION_STATUS_META: Record<ContributionStatus, { label: string; className: string; rowBorder: string }> = {
  pending: {
    label: 'Pending',
    className: 'border-amber-500/30 bg-amber-500/12 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300',
    rowBorder: 'border-amber-500/20',
  },
  approved: {
    label: 'Approved',
    className: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
    rowBorder: 'border-emerald-500/20',
  },
  rejected: {
    label: 'Rejected',
    className: 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300',
    rowBorder: 'border-rose-500/20',
  },
};

export function ContributedResourcesCard({
  onPendingCountChange,
}: {
  onPendingCountChange?: (count: number) => void;
}) {
  const [state, setState] = useState<AdminContributionsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContributionStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminContributions({ data: {} });
      setState(data);
      if (data.configured && onPendingCountChange) {
        onPendingCountChange(data.contributions.filter((c) => c.status === 'pending').length);
      }
    } catch {
      setError('Could not load contributions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function setStatus(row: AdminContributionRow, status: ContributionStatus) {
    setUpdatingId(row.id);
    const reviewNote = (noteDrafts[row.id] ?? row.reviewNote ?? '').trim() || undefined;
    try {
      const res = await updateContributionStatus({ data: { id: row.id, status, reviewNote } });
      if (res.ok) {
        setState((prev) => {
          if (!prev || !prev.configured) return prev;
          const next = prev.contributions.map((c) =>
            c.id === row.id ? { ...c, status, reviewNote: reviewNote ?? c.reviewNote } : c,
          );
          onPendingCountChange?.(next.filter((c) => c.status === 'pending').length);
          return { ...prev, contributions: next };
        });
      } else {
        setError(res.reason);
      }
    } catch {
      setError('Could not update this contribution. Try again.');
    } finally {
      setUpdatingId(null);
    }
  }

  const rows = state?.configured ? state.contributions : [];
  const q = search.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (!q) return true;
    return (
      r.fileName.toLowerCase().includes(q) ||
      r.classLabel.toLowerCase().includes(q) ||
      r.subject.toLowerCase().includes(q) ||
      (r.contributorAlias ?? '').toLowerCase().includes(q)
    );
  });
  const counts = {
    all: rows.length,
    pending: rows.filter((r) => r.status === 'pending').length,
    approved: rows.filter((r) => r.status === 'approved').length,
    rejected: rows.filter((r) => r.status === 'rejected').length,
  };

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'j' && e.key !== 'J' && e.key !== 'k' && e.key !== 'K') return;
      e.preventDefault();
      const idx = visibleRows.findIndex((r) => r.id === expandedId);
      const nextIdx =
        e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J'
          ? (idx + 1) % visibleRows.length
          : idx <= 0
            ? visibleRows.length - 1
            : idx - 1;
      setExpandedId(visibleRows[nextIdx]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleRows, expandedId]);

  return (
    <AdminPanel tone="rose" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
                  active
                    ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:border-rose-400/40 dark:bg-rose-400/15 dark:text-rose-300'
                    : 'border-border/70 bg-muted/35 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                {key === 'all' ? 'All' : CONTRIBUTION_STATUS_META[key].label}
                <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'lambda-prep-contributions',
                ['File', 'Class', 'Subject', 'Status', 'From', 'Contact', 'Link', 'Submitted'],
                visibleRows.map((r) => [
                  r.fileName,
                  r.classLabel,
                  r.subject,
                  r.status,
                  r.contributorAlias ?? '',
                  r.contactMethod,
                  r.driveFileLink ?? r.sharedDriveLink ?? '',
                  r.createdAt,
                ]),
              )
            }
            disabled={visibleRows.length === 0}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-2xl"
            onClick={() => void load()}
            disabled={loading}
            title="Refresh contributions"
            aria-label="Refresh contributions"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          </Button>
          <AdminCardInfo title="Contributed resources">
            <AdminInfoNote lead="Every submission from the public /contribute form.">
              Open a row to review the file or link it points at, then approve or reject it; the tab counts update straight away.
            </AdminInfoNote>
            <AdminInfoNote lead="Approving does not publish it.">
              The file still has to be folded into the real resource folders via Manage resources, and the workflow re-run, before students can find it.
            </AdminInfoNote>
            <AdminInfoNote lead="Rejecting keeps the row.">
              Nothing is deleted, so a submission that is only the wrong format can be revisited instead of lost.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            data-admin-search="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by file, class, subject, or author… (/)"
            className="h-10 w-full rounded-2xl border border-border/80 bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-rose-500/50 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear filter"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {state && !state.configured && (
        <div className="rounded-2xl border border-border/80 bg-muted/30 p-4">
          <p className="text-sm font-medium text-foreground">{state.reason}</p>
        </div>
      )}

      {state?.configured && visibleRows.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {q ? `No contributions match “${search.trim()}”.` : `No contributions ${filter === 'all' ? 'yet' : `with status "${filter}"`}.`}
        </p>
      )}

      {state?.configured && visibleRows.length > 0 && (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const badge = CONTRIBUTION_STATUS_META[row.status];
            const expanded = expandedId === row.id;
            return (
              <div
                key={row.id}
                className={`overflow-hidden rounded-2xl border bg-background/70 transition-all hover:shadow-xs ${badge.rowBorder}`}
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/30"
                  onClick={() => setExpandedId(expanded ? null : row.id)}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.rose.iconBg}`}>
                    {row.submissionType === 'upload' ? <UploadCloud size={17} /> : <Link2 size={17} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground sm:text-[15px]" title={row.fileName}>
                      {row.fileName}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {row.classLabel} · {row.subject} · {formatMomentLabel(row.createdAt)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.className}`}>
                    {badge.label}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border/60 bg-muted/20 px-5 py-4 text-sm">
                    {row.description && (
                      <p className="text-foreground/90">
                        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Description</span>
                        {row.description}
                      </p>
                    )}
                    {row.contributorAlias && (
                      <p className="text-foreground/90">
                        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">From</span>
                        {row.contributorAlias}
                      </p>
                    )}
                    <p className="text-foreground/90">
                      <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Contact</span>
                      {row.contactMethod}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-foreground/90">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">File</span>
                      {row.driveFileLink ? (
                        <a href={row.driveFileLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                          Uploaded file <ExternalLink size={13} />
                        </a>
                      ) : row.sharedDriveLink ? (
                        <a href={row.sharedDriveLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                          {row.sharedDriveLink} <ExternalLink size={13} />
                        </a>
                      ) : (
                        '—'
                      )}
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <label htmlFor={`contrib-note-${row.id}`} className="block text-xs font-semibold text-muted-foreground">
                        Note for contributor (optional — shown in Fliky notifications)
                      </label>
                      <input
                        id={`contrib-note-${row.id}`}
                        type="text"
                        maxLength={600}
                        value={noteDrafts[row.id] ?? row.reviewNote ?? ''}
                        onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                        placeholder="e.g. Thanks! Added to Physics 2026 folder, or duplicate of existing file…"
                        className="h-9 w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2">
                      <Button
                        size="sm"
                        className="rounded-2xl"
                        variant={row.status === 'approved' ? 'secondary' : 'default'}
                        disabled={updatingId === row.id}
                        onClick={() => void setStatus(row, 'approved')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        className="rounded-2xl"
                        variant={row.status === 'rejected' ? 'secondary' : 'outline'}
                        disabled={updatingId === row.id}
                        onClick={() => void setStatus(row, 'rejected')}
                      >
                        Reject
                      </Button>
                      {row.status !== 'pending' && (
                        <Button
                          size="sm"
                          className="rounded-2xl"
                          variant="ghost"
                          disabled={updatingId === row.id}
                          onClick={() => void setStatus(row, 'pending')}
                        >
                          Reset to pending
                        </Button>
                      )}
                    </div>
                    <AdminTriageNoteBox itemKey={`contrib:${row.id}`} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPanel>
  );
}

const CONTACT_MESSAGE_STATUS_META: Record<ContactMessageStatus, { label: string; className: string; rowBorder: string }> = {
  unread: {
    label: 'Unread',
    className: 'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300',
    rowBorder: 'border-sky-500/25',
  },
  read: {
    label: 'Read',
    className: 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300',
    rowBorder: 'border-border/80',
  },
  archived: {
    label: 'Archived',
    className: 'border-border bg-muted/70 text-muted-foreground',
    rowBorder: 'border-border/70',
  },
};

export function ContactMessagesCard({
  onUnreadCountChange,
}: {
  onUnreadCountChange?: (count: number) => void;
}) {
  const [state, setState] = useState<AdminContactMessagesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContactMessageStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [replySavingId, setReplySavingId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await getAdminContactMessages({ data: {} });
      setState(data);
      if (data.configured && onUnreadCountChange) {
        onUnreadCountChange(data.messages.filter((m) => m.status === 'unread').length);
      }
    } catch {
      setError('Could not load messages.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function setStatus(row: AdminContactMessageRow, status: ContactMessageStatus) {
    setUpdatingId(row.id);
    try {
      const res = await updateContactMessageStatus({ data: { id: row.id, status } });
      if (res.ok) {
        setState((prev) => {
          if (!prev || !prev.configured) return prev;
          const next = prev.messages.map((m) => (m.id === row.id ? { ...m, status } : m));
          onUnreadCountChange?.(next.filter((m) => m.status === 'unread').length);
          return { ...prev, messages: next };
        });
      } else {
        setError(res.reason);
      }
    } catch {
      setError('Could not update this message. Try again.');
    } finally {
      setUpdatingId(null);
    }
  }

  async function saveReply(row: AdminContactMessageRow) {
    const reply = (replyDrafts[row.id] ?? row.adminReply ?? '').trim();
    if (!reply) return;
    setReplySavingId(row.id);
    setError(null);
    try {
      const res = await replyToContactMessage({ data: { id: row.id, reply } });
      if (res.ok) {
        setState((prev) => {
          if (!prev || !prev.configured) return prev;
          const next = prev.messages.map((m) =>
            m.id === row.id
              ? {
                  ...m,
                  adminReply: reply,
                  repliedAt: res.repliedAt,
                  status: m.status === 'unread' ? 'read' : m.status,
                }
              : m,
          );
          onUnreadCountChange?.(next.filter((m) => m.status === 'unread').length);
          return { ...prev, messages: next };
        });
      } else {
        setError(res.reason);
      }
    } catch {
      setError('Could not save your reply. Try again.');
    } finally {
      setReplySavingId(null);
    }
  }

  async function openRow(row: AdminContactMessageRow) {
    const expanding = expandedId !== row.id;
    setExpandedId(expanding ? row.id : null);
    if (expanding && row.status === 'unread') void setStatus(row, 'read');
  }

  const rows = state?.configured ? state.messages : [];
  const q = search.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (!q) return true;
    return (
      r.subject.toLowerCase().includes(q) ||
      r.name.toLowerCase().includes(q) ||
      r.email.toLowerCase().includes(q) ||
      r.message.toLowerCase().includes(q)
    );
  });
  const counts = {
    all: rows.length,
    unread: rows.filter((r) => r.status === 'unread').length,
    read: rows.filter((r) => r.status === 'read').length,
    archived: rows.filter((r) => r.status === 'archived').length,
  };

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'j' && e.key !== 'J' && e.key !== 'k' && e.key !== 'K') return;
      e.preventDefault();
      const idx = visibleRows.findIndex((r) => r.id === expandedId);
      const nextIdx =
        e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J'
          ? (idx + 1) % visibleRows.length
          : idx <= 0
            ? visibleRows.length - 1
            : idx - 1;
      void openRow(visibleRows[nextIdx]!);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleRows, expandedId]);

  return (
    <AdminPanel tone="sky" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(['all', 'unread', 'read', 'archived'] as const).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
                  active
                    ? 'border-sky-500/40 bg-sky-500/12 text-sky-700 dark:border-sky-400/40 dark:bg-sky-400/15 dark:text-sky-300'
                    : 'border-border/70 bg-muted/35 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                {key === 'all' ? 'All' : CONTACT_MESSAGE_STATUS_META[key].label}
                <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'lambda-prep-contact-messages',
                ['Subject', 'Name', 'Email', 'Social', 'Status', 'Message', 'Received'],
                visibleRows.map((m) => [m.subject, m.name, m.email, m.socialHandle ?? '', m.status, m.message, m.createdAt]),
              )
            }
            disabled={visibleRows.length === 0}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-2xl"
            onClick={() => void load()}
            disabled={loading}
            title="Refresh messages"
            aria-label="Refresh messages"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          </Button>
          <AdminCardInfo title="Contact messages">
            <AdminInfoNote lead="Every message sent through the footer's “Send us a message” popup.">
              The tabs split them by unread, read and archived, and the counts move as you work through the list.
            </AdminInfoNote>
            <AdminInfoNote lead="Opening a message marks it read.">
              Archiving keeps it out of the unread queue without deleting it, so a follow-up can always be found again.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            data-admin-search="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject, name, email, or message… (/)"
            className="h-10 w-full rounded-2xl border border-border/80 bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-sky-500/50 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {state && !state.configured && (
        <div className="rounded-2xl border border-border/80 bg-muted/30 p-4">
          <p className="text-sm font-medium text-foreground">{state.reason}</p>
        </div>
      )}

      {state?.configured && visibleRows.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {q ? `No messages match “${search.trim()}”.` : `No messages ${filter === 'all' ? 'yet' : `with status "${filter}"`}.`}
        </p>
      )}

      {state?.configured && visibleRows.length > 0 && (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const badge = CONTACT_MESSAGE_STATUS_META[row.status];
            const expanded = expandedId === row.id;
            return (
              <div
                key={row.id}
                className={`overflow-hidden rounded-2xl border bg-background/70 transition-all hover:shadow-xs ${badge.rowBorder}`}
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/30"
                  onClick={() => void openRow(row)}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${ADMIN_TONE_STYLES.sky.iconBg}`}>
                    <Mail size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground sm:text-[15px]" title={row.subject}>
                      {row.subject}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {row.name} · {row.email} · {formatMomentLabel(row.createdAt)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {row.adminReply && (
                      <span className="rounded-full border border-primary/30 bg-[var(--blue-soft)] px-2 py-0.5 text-[11px] font-semibold text-primary">
                        Replied
                      </span>
                    )}
                    <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.className}`}>
                      {badge.label}
                    </span>
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border/60 bg-muted/20 px-5 py-4 text-sm">
                    <p className="whitespace-pre-wrap leading-relaxed text-foreground/95">{row.message}</p>
                    {row.socialHandle && (
                      <p className="text-foreground/90">
                        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Discord/Reddit</span>
                        {row.socialHandle}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Reply to</span>
                      <a href={`mailto:${row.email}`} className="font-medium text-sky-600 hover:underline dark:text-sky-400">
                        {row.email}
                      </a>
                    </div>

                    <div className="space-y-2 rounded-xl border border-border/70 bg-background/80 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor={`msg-reply-${row.id}`} className="text-xs font-semibold text-foreground">
                          Reply in Fliky notifications
                        </label>
                        {row.repliedAt && (
                          <span className="text-[11px] text-muted-foreground">
                            Sent {formatMomentLabel(row.repliedAt)}
                          </span>
                        )}
                      </div>
                      <textarea
                        id={`msg-reply-${row.id}`}
                        rows={2}
                        maxLength={2000}
                        value={replyDrafts[row.id] ?? row.adminReply ?? ''}
                        onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                        placeholder="Write a reply that appears in the sender's Fliky notification tab…"
                        className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                      <div className="flex justify-end">
                        <Button
                          size="sm"
                          className="rounded-xl"
                          disabled={
                            replySavingId === row.id ||
                            !(replyDrafts[row.id] ?? row.adminReply ?? '').trim()
                          }
                          onClick={() => void saveReply(row)}
                        >
                          {replySavingId === row.id ? 'Saving…' : row.adminReply ? 'Update reply' : 'Send reply notification'}
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2">
                      {row.status !== 'archived' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-2xl"
                          disabled={updatingId === row.id}
                          onClick={() => void setStatus(row, 'archived')}
                        >
                          Archive
                        </Button>
                      )}
                      {row.status !== 'unread' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="rounded-2xl"
                          disabled={updatingId === row.id}
                          onClick={() => void setStatus(row, 'unread')}
                        >
                          Mark as unread
                        </Button>
                      )}
                    </div>
                    <AdminTriageNoteBox itemKey={`msg:${row.id}`} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPanel>
  );
}

const RESOURCE_ISSUE_STATUS_META: Record<
  ResourceIssueStatus,
  { label: string; badge: string }
> = {
  open: {
    label: 'Open',
    badge: 'border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] text-[var(--amber-ink)]',
  },
  reviewing: {
    label: 'Reviewing',
    badge: 'border-primary/35 bg-[var(--blue-soft)] text-primary',
  },
  resolved: {
    label: 'Resolved',
    badge: 'border-[var(--green-ink)]/35 bg-[var(--green-soft)] text-[var(--green-ink)]',
  },
  dismissed: {
    label: 'Dismissed',
    badge: 'border-border bg-muted text-muted-foreground',
  },
};

export function ResourceIssuesCard({ onOpenCountChange }: { onOpenCountChange: (count: number) => void }) {
  const [state, setState] = useState<AdminResourceIssuesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResourceIssueStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [issueReplyDrafts, setIssueReplyDrafts] = useState<Record<number, string>>({});

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await listAdminResourceIssues({ data: { status: 'all' } });
      setState(res);
      if (res.configured) onOpenCountChange(res.openCount);
    } catch {
      setError('Could not load student issue reports.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function setStatus(row: ResourceIssueRow, nextStatus: ResourceIssueStatus) {
    setUpdatingId(row.id);
    const adminReply = (issueReplyDrafts[row.id] ?? row.adminReply ?? '').trim() || undefined;
    try {
      await updateAdminResourceIssueStatus({ data: { id: row.id, status: nextStatus, adminReply } });
      setState((prev) => {
        if (!prev || !prev.configured) return prev;
        const rows = prev.rows.map((r) =>
          r.id === row.id ? { ...r, status: nextStatus, adminReply: adminReply ?? r.adminReply } : r,
        );
        const openCount = rows.filter((r) => r.status === 'open').length;
        onOpenCountChange(openCount);
        return { ...prev, rows, openCount };
      });
    } catch {
      setError('Could not update issue status.');
    } finally {
      setUpdatingId(null);
    }
  }

  const rows = state?.configured ? state.rows : [];
  const q = search.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (!q) return true;
    return (
      r.fileName.toLowerCase().includes(q) ||
      r.fileId.toLowerCase().includes(q) ||
      r.details.toLowerCase().includes(q) ||
      (r.classLabel ?? '').toLowerCase().includes(q) ||
      RESOURCE_ISSUE_TYPE_LABELS[r.issueType].toLowerCase().includes(q)
    );
  });

  const counts = {
    all: rows.length,
    open: rows.filter((r) => r.status === 'open').length,
    reviewing: rows.filter((r) => r.status === 'reviewing').length,
    resolved: rows.filter((r) => r.status === 'resolved').length,
    dismissed: rows.filter((r) => r.status === 'dismissed').length,
  };

  useEffect(() => {
    if (visibleRows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'j' && e.key !== 'J' && e.key !== 'k' && e.key !== 'K') return;
      e.preventDefault();
      const idx = visibleRows.findIndex((r) => r.id === expandedId);
      const nextIdx =
        e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J'
          ? (idx + 1) % visibleRows.length
          : idx <= 0
            ? visibleRows.length - 1
            : idx - 1;
      setExpandedId(visibleRows[nextIdx]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleRows, expandedId]);

  return (
    <AdminPanel tone="amber" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'open', 'reviewing', 'resolved', 'dismissed'] as const).map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                  active
                    ? 'border-[var(--amber-ink)]/40 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                    : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                {key === 'all' ? 'All' : RESOURCE_ISSUE_STATUS_META[key].label}
                <span className="rounded-full bg-background/80 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <ExportCsvButton
            onClick={() =>
              downloadCsv(
                'lambda-prep-issue-reports',
                ['ID', 'File Name', 'File ID', 'Class', 'Type', 'Status', 'Details', 'Reporter', 'Reported At'],
                visibleRows.map((r) => [
                  r.id,
                  r.fileName,
                  r.fileId,
                  r.classLabel ?? '',
                  RESOURCE_ISSUE_TYPE_LABELS[r.issueType],
                  r.status,
                  r.details,
                  r.reporterEmail ?? '',
                  r.createdAt,
                ]),
              )
            }
            disabled={visibleRows.length === 0}
          />
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9 rounded-xl"
            onClick={() => void load()}
            disabled={loading}
            title="Refresh issue reports"
            aria-label="Refresh issue reports"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
          </Button>
          <AdminCardInfo title="Student issue reports">
            <AdminInfoNote lead="Submitted inline from resource previews with the file ID pre-attached.">
              Use ↑ / ↓ arrow keys to step through reports and triage them as Reviewing, Resolved, or Dismissed.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="relative max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            data-admin-search="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by file, ID, type, or details… (/)"
            className="h-10 w-full rounded-xl border border-border bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear filter"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {state && !state.configured && (
        <div className="rounded-xl border border-[var(--amber-ink)]/30 bg-[var(--amber-soft)]/50 p-4 text-sm text-foreground">
          {state.reason}
        </div>
      )}

      {state?.configured && visibleRows.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {q ? `No reports match “${search.trim()}”.` : `No issue reports ${filter === 'all' ? 'yet' : `with status "${filter}"`}.`}
        </p>
      )}

      {state?.configured && visibleRows.length > 0 && (
        <div className="space-y-3">
          {visibleRows.map((row) => {
            const expanded = expandedId === row.id;
            const meta = RESOURCE_ISSUE_STATUS_META[row.status];
            return (
              <div key={row.id} className="overflow-hidden rounded-2xl border border-border bg-background">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : row.id)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40"
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.amber.iconBg}`}>
                    <Flag size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{row.fileName}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {RESOURCE_ISSUE_TYPE_LABELS[row.issueType]}
                      {row.classLabel ? ` · ${row.classLabel}` : ''} · {formatMomentLabel(row.createdAt)}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badge}`}>
                    {meta.label}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                  />
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-border bg-muted/20 px-5 py-4 text-sm">
                    <p className="whitespace-pre-wrap leading-relaxed text-foreground">{row.details}</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
                      <span>
                        <strong className="text-foreground">File ID:</strong>{' '}
                        <span className="font-mono">{row.fileId}</span>
                      </span>
                      {row.reporterEmail && (
                        <span>
                          <strong className="text-foreground">Reporter:</strong> {row.reporterEmail}
                        </span>
                      )}
                      {row.pageUrl && (
                        <a href={row.pageUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                          Open on site <ExternalLink size={12} />
                        </a>
                      )}
                      {row.fileId && (
                        <a
                          href={`https://drive.google.com/file/d/${encodeURIComponent(row.fileId)}/view`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          Open in Drive <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    <div className="space-y-1.5 pt-1">
                      <label htmlFor={`issue-reply-${row.id}`} className="block text-xs font-semibold text-muted-foreground">
                        Status note for reporter (optional — shown in Fliky notifications)
                      </label>
                      <input
                        id={`issue-reply-${row.id}`}
                        type="text"
                        maxLength={600}
                        value={issueReplyDrafts[row.id] ?? row.adminReply ?? ''}
                        onChange={(e) => setIssueReplyDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
                        placeholder="e.g. Fixed link & re-uploaded clean scan…"
                        className="h-9 w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(['reviewing', 'resolved', 'dismissed', 'open'] as const)
                        .filter((s) => s !== row.status)
                        .map((next) => (
                          <Button
                            key={next}
                            size="sm"
                            variant={next === 'resolved' ? 'default' : 'outline'}
                            className="rounded-xl"
                            disabled={updatingId === row.id}
                            onClick={() => void setStatus(row, next)}
                          >
                            {next === 'open' ? 'Reopen' : `Mark ${RESOURCE_ISSUE_STATUS_META[next].label}`}
                          </Button>
                        ))}
                    </div>
                    <AdminTriageNoteBox itemKey={`issue:${row.id}`} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPanel>
  );
}

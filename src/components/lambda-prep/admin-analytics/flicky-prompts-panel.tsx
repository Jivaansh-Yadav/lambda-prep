import {
  Check,
  Copy,
  MessageSquareText,
  Paperclip,
  Search as SearchIcon,
  Users,
  X,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { AdminFlickyPromptsResult } from '@/lib/admin-flicky-prompts-server';
import { formatMomentLabel, SITE_TIMEZONE_LABEL } from '@/lib/time-labels';
import {
  AdminPanel,
  ExportCsvButton,
  downloadCsv,
} from './admin-ui';
import { MiniStatTile } from './deep-analytics-panels';
import { AdminCardInfo, AdminInfoNote } from './info-popover';

function CopyUserIdButton({ userId }: { userId: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy() {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(userId);
        ok = true;
      }
    } catch {
      // fall through
    }
    if (!ok) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = userId;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        ok = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1800);
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors ${
        copied
          ? 'border-[var(--green-ink)]/35 bg-[var(--green-soft)] text-[var(--green-ink)]'
          : 'border-border/70 bg-muted/60 text-muted-foreground hover:border-primary/40 hover:bg-[var(--blue-soft)] hover:text-primary'
      }`}
      title={copied ? 'Copied user ID' : `Copy user ID: ${userId}`}
      aria-label={copied ? `Copied ${userId}` : `Copy user ID ${userId}`}
    >
      {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
    </button>
  );
}

export const FlickyPromptsPanel = memo(function FlickyPromptsPanel({
  result,
  loading,
  rangeLabel,
  compact = false,
}: {
  result: AdminFlickyPromptsResult | null;
  loading: boolean;
  rangeLabel: string;
  compact?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [attachmentsOnly, setAttachmentsOnly] = useState(false);

  // Reset user filter if that user is no longer present in the newly loaded window.
  useEffect(() => {
    if (!selectedUserId || !result?.configured) return;
    const stillPresent = result.users.some((u) => u.userId === selectedUserId);
    if (!stillPresent) {
      setSelectedUserId(null);
    }
  }, [result, selectedUserId]);

  const filteredPrompts = useMemo(() => {
    if (!result?.configured) return [];
    const q = search.trim().toLowerCase();
    return result.prompts.filter((row) => {
      if (selectedUserId && row.userId !== selectedUserId) return false;
      if (attachmentsOnly && !row.hasAttachment) return false;
      if (!q) return true;
      return (
        row.userId.toLowerCase().includes(q) ||
        row.prompt.toLowerCase().includes(q) ||
        (row.attachmentSignal?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [result, search, selectedUserId, attachmentsOnly]);

  const visibleRows = compact ? filteredPrompts.slice(0, 12) : filteredPrompts;
  const displayedUsers = result?.configured ? result.users.slice(0, compact ? 12 : 30) : [];

  function exportCsv() {
    if (!result?.configured) return;
    downloadCsv(
      'flicky-student-prompts',
      [
        'User ID',
        'Prompt',
        'Has Attachment',
        'Attachment Signaller',
        `Day (${SITE_TIMEZONE_LABEL})`,
        `Date & Time (${SITE_TIMEZONE_LABEL})`,
      ],
      filteredPrompts.map((row) => [
        row.userId,
        row.prompt || '[Attachment only — no text prompt]',
        row.hasAttachment ? 'Yes' : 'No',
        row.attachmentSignal ?? 'Text only',
        row.day,
        formatMomentLabel(row.createdAt),
      ]),
      { rangeLabel },
    );
  }

  return (
    <AdminPanel tone="indigo">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <MessageSquareText size={18} className="text-primary" aria-hidden="true" />
            <span>Flicky-Talkie student prompts — {rangeLabel}</span>
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Student prompts mapped to persistent user IDs with file-attached text signallers (never files themselves).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExportCsvButton
            onClick={exportCsv}
            disabled={!result?.configured || filteredPrompts.length === 0}
          />
          <AdminCardInfo title="Student prompt logs">
            <AdminInfoNote lead="Per-student prompt log in D1.">
              Each browser receives a distinct persistent ID (<code>stu_...</code>). Only student messages are logged (admin tests are excluded).
            </AdminInfoNote>
            <AdminInfoNote lead="Privacy-safe attachment signaller:">
              Uploaded files, filenames, bytes, and extracted document text are never stored—only a signaller such as{' '}
              <code>File attached (PDF)</code> is recorded alongside the prompt.
            </AdminInfoNote>
          </AdminCardInfo>
        </div>
      </div>

      {loading && !result ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading student Flicky prompt logs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
          </div>
          <div className="h-44 animate-pulse rounded-xl bg-muted" />
        </div>
      ) : result && !result.configured ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/40 px-4 py-4 text-sm text-muted-foreground">
          {result.reason}
        </div>
      ) : !result ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Waiting for student prompt analytics…
        </p>
      ) : (
        <div className="space-y-4">
          {/* 3 KPI tiles */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MiniStatTile
              label="Student prompts"
              value={result.totalPrompts.toLocaleString()}
              hint={
                result.prompts.length < result.totalPrompts
                  ? `Showing latest ${result.prompts.length.toLocaleString()} rows`
                  : `All prompts in ${rangeLabel}`
              }
              tone="indigo"
            />
            <MiniStatTile
              label="Distinct students"
              value={result.uniqueUsers.toLocaleString()}
              hint="Mapped by persistent user ID"
              tone="violet"
            />
            <MiniStatTile
              label="With file attached"
              value={result.withAttachmentCount.toLocaleString()}
              hint={
                result.totalPrompts > 0
                  ? `${Math.round((result.withAttachmentCount / result.totalPrompts) * 100)}% used PDF / image / file`
                  : 'Text signaller only'
              }
              tone="amber"
            />
          </div>

          {result.prompts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
              No student prompts recorded in this timeframe yet.
            </p>
          ) : (
            <>
              {/* Controls: search + attachments toggle + active user clear */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative w-full sm:w-72">
                  <SearchIcon
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter prompts or user ID…"
                    aria-label="Filter student Flicky prompts or user ID"
                    data-admin-search="true"
                    className="h-9 pl-9 pr-8 text-sm"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear prompt search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAttachmentsOnly((prev) => !prev)}
                    aria-pressed={attachmentsOnly}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                      attachmentsOnly
                        ? 'border-[var(--amber-ink)]/40 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                        : 'border-border bg-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Paperclip size={13} aria-hidden="true" />
                    File attached only
                  </button>

                  {selectedUserId && (
                    <button
                      type="button"
                      onClick={() => setSelectedUserId(null)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/30 bg-[var(--blue-soft)] px-3 font-mono text-xs font-semibold text-primary hover:opacity-90"
                    >
                      <span>User: {selectedUserId}</span>
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {/* Per-user clickable selector strip */}
              {displayedUsers.length > 0 && (
                <div className="rounded-xl border border-border bg-muted/35 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5 uppercase tracking-wide">
                      <Users size={13} aria-hidden="true" />
                      Students by prompt volume ({result.users.length})
                    </span>
                    {selectedUserId && (
                      <button
                        type="button"
                        onClick={() => setSelectedUserId(null)}
                        className="text-xs font-semibold text-primary hover:underline"
                      >
                        Show all students
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {displayedUsers.map((user) => {
                      const active = selectedUserId === user.userId;
                      return (
                        <button
                          key={user.userId}
                          type="button"
                          onClick={() =>
                            setSelectedUserId((prev) => (prev === user.userId ? null : user.userId))
                          }
                          aria-pressed={active}
                          title={`${user.userId} · ${user.promptCount} prompt(s), ${user.attachmentCount} file-attached · Last: ${formatMomentLabel(user.lastPromptAt)}`}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs transition-colors ${
                            active
                              ? 'border-primary/40 bg-[var(--blue-soft)] font-semibold text-primary'
                              : 'border-border bg-card text-foreground hover:border-primary/35 hover:bg-muted'
                          }`}
                        >
                          <span className="max-w-[140px] truncate">{user.userId}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
                            {user.promptCount}
                          </span>
                          {user.attachmentCount > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--amber-ink)]"
                              title={`${user.attachmentCount} prompt(s) had files attached`}
                            >
                              <Paperclip size={10} aria-hidden="true" />
                              {user.attachmentCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Prompt log table */}
              {visibleRows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
                  No prompts match the current filter.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted hover:bg-muted">
                        <TableHead className="px-3 py-2 text-xs">Student User ID</TableHead>
                        <TableHead className="px-3 py-2 text-xs">Prompt</TableHead>
                        <TableHead className="px-3 py-2 text-xs">File Signal</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">
                          Date &amp; Time ({SITE_TIMEZONE_LABEL})
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleRows.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="whitespace-nowrap px-3 py-2.5 align-top">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedUserId((prev) =>
                                    prev === row.userId ? null : row.userId,
                                  )
                                }
                                title={`Filter prompts by ${row.userId}`}
                                className={`rounded-md border px-2 py-0.5 font-mono text-xs transition-colors ${
                                  selectedUserId === row.userId
                                    ? 'border-primary/40 bg-[var(--blue-soft)] font-semibold text-primary'
                                    : 'border-border bg-muted/60 text-foreground hover:border-primary/35 hover:text-primary'
                                }`}
                              >
                                {row.userId}
                              </button>
                              <CopyUserIdButton userId={row.userId} />
                            </div>
                          </TableCell>
                          <TableCell className="min-w-[260px] max-w-[540px] whitespace-normal px-3 py-2.5 align-top text-sm leading-relaxed text-foreground">
                            {row.prompt ? (
                              <p className="break-words">{row.prompt}</p>
                            ) : (
                              <span className="italic text-muted-foreground">
                                [Attachment only — no text prompt]
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 py-2.5 align-top">
                            {row.hasAttachment ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--amber-ink)]/30 bg-[var(--amber-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--amber-ink)]">
                                <Paperclip size={11} aria-hidden="true" />
                                {row.attachmentSignal || 'File attached'}
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">Text only</span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 py-2.5 text-right align-top font-mono text-xs tabular-nums text-muted-foreground">
                            {formatMomentLabel(row.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {compact && filteredPrompts.length > visibleRows.length && (
                <p className="text-xs text-muted-foreground">
                  Showing {visibleRows.length} of {filteredPrompts.length} logged prompts — switch to{' '}
                  <strong className="font-semibold text-foreground">Full Detailed</strong> above to inspect up to 300 rows.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </AdminPanel>
  );
});

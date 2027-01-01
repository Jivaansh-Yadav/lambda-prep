import {
  Check,
  Copy,
  FileText,
  Film,
  Image as ImageIcon,
  MessageSquareText,
  Paperclip,
  Search as SearchIcon,
  Users,
  X,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { AdminFlickyPromptsResult, FlickyPromptLogRow } from '@/lib/admin-flicky-prompts-server';
import { formatMomentLabel, SITE_TIMEZONE_LABEL } from '@/lib/time-labels';
import { SortableHead, useSortState } from './admin-table-sort';
import {
  ADMIN_TONE_STYLES,
  AdminPanel,
  ExportCsvButton,
  downloadCsv,
} from './admin-ui';
import { MiniStatTile } from './deep-analytics-panels';

type PromptSortKey = 'userId' | 'prompt' | 'status' | 'createdAt';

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
      title={copied ? 'Copied' : `Copy ${userId}`}
      aria-label={copied ? `Copied ${userId}` : `Copy ${userId}`}
    >
      {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
    </button>
  );
}

function compactFileBadge(signal: string | null): { label: string; kind: 'pdf' | 'img' | 'vid' | 'txt' | 'file' } {
  const s = (signal ?? '').toLowerCase();
  if (s.includes('pdf')) return { label: 'PDF', kind: 'pdf' };
  if (s.includes('image') || s.includes('img') || s.includes('photo')) return { label: 'IMG', kind: 'img' };
  if (s.includes('video') || s.includes('vid')) return { label: 'VID', kind: 'vid' };
  if (s.includes('text') || s.includes('code') || s.includes('csv') || s.includes('json')) {
    return { label: 'TXT', kind: 'txt' };
  }
  return { label: 'FILE', kind: 'file' };
}

function FileSignalBadge({ signal }: { signal: string | null }) {
  const info = compactFileBadge(signal);
  const Icon =
    info.kind === 'img'
      ? ImageIcon
      : info.kind === 'vid'
        ? Film
        : info.kind === 'pdf' || info.kind === 'txt'
          ? FileText
          : Paperclip;
  return (
    <span
      title={signal || 'File attached'}
      className="ml-1.5 inline-flex items-center gap-0.5 rounded border border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] px-1.5 py-0.5 align-middle font-mono text-[10px] font-semibold leading-none text-[var(--amber-ink)]"
    >
      <Icon size={9} aria-hidden="true" />
      {info.label}
    </span>
  );
}

function ResponseStatusBadge({ row }: { row: FlickyPromptLogRow }) {
  const isHttpError = row.httpStatus !== null && (row.httpStatus < 200 || row.httpStatus >= 400);
  const ok = row.responded && !isHttpError;
  const isPartial = ok && row.httpStatus === 206;
  const label = row.httpStatus !== null ? String(row.httpStatus) : ok ? 'OK' : 'ERR';
  const toneClass = !ok
    ? 'border-[var(--rose-ink)]/35 bg-[var(--rose-soft)] text-[var(--rose-ink)]'
    : isPartial
      ? 'border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
      : 'border-[var(--green-ink)]/35 bg-[var(--green-soft)] text-[var(--green-ink)]';
  const title = !ok
    ? `Failed (${label})`
    : isPartial
      ? `Partial response (${label})`
      : `Responded (${label})`;
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${toneClass}`}
      title={title}
    >
      {label}
    </span>
  );
}

export const FlickyPromptsPanel = memo(function FlickyPromptsPanel({
  result,
  loading,
  rangeLabel,
}: {
  result: AdminFlickyPromptsResult | null;
  loading: boolean;
  rangeLabel: string;
  compact?: boolean;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [attachmentsOnly, setAttachmentsOnly] = useState(false);
  const [failedOnly, setFailedOnly] = useState(false);
  const [sort, onSort] = useSortState<PromptSortKey>('createdAt', {
    textKeys: ['userId', 'prompt'],
    initialDir: 'desc',
  });

  useEffect(() => {
    if (!selectedUserId || !result?.configured) return;
    if (!result.users.some((u) => u.userId === selectedUserId)) {
      setSelectedUserId(null);
    }
  }, [result, selectedUserId]);

  const filteredPrompts = useMemo(() => {
    if (!result?.configured) return [];
    const q = search.trim().toLowerCase();
    const list = result.prompts.filter((row) => {
      if (selectedUserId && row.userId !== selectedUserId) return false;
      if (attachmentsOnly && !row.hasAttachment) return false;
      if (failedOnly && row.responded) return false;
      if (!q) return true;
      return (
        row.userId.toLowerCase().includes(q) ||
        row.prompt.toLowerCase().includes(q) ||
        (row.attachmentSignal?.toLowerCase().includes(q) ?? false) ||
        (row.httpStatus !== null && String(row.httpStatus).includes(q))
      );
    });

    const mult = sort.dir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sort.key === 'userId') return a.userId.localeCompare(b.userId) * mult;
      if (sort.key === 'prompt') return a.prompt.localeCompare(b.prompt) * mult;
      if (sort.key === 'status') {
        const av = a.httpStatus ?? (a.responded ? 200 : 599);
        const bv = b.httpStatus ?? (b.responded ? 200 : 599);
        return (av - bv) * mult;
      }
      return (a.createdAt.localeCompare(b.createdAt) || a.id - b.id) * mult;
    });
  }, [result, search, selectedUserId, attachmentsOnly, failedOnly, sort]);

  function exportCsv() {
    if (!result?.configured) return;
    downloadCsv(
      'fliky-student-prompts',
      [
        'User ID',
        'Prompt',
        'File',
        'Responded',
        'HTTP Status',
        `Day (${SITE_TIMEZONE_LABEL})`,
        `Date & Time (${SITE_TIMEZONE_LABEL})`,
      ],
      filteredPrompts.map((row) => [
        row.userId,
        row.prompt || '[File only]',
        row.hasAttachment ? compactFileBadge(row.attachmentSignal).label : '',
        row.responded ? 'Yes' : 'No',
        row.httpStatus !== null ? String(row.httpStatus) : '',
        row.day,
        formatMomentLabel(row.createdAt),
      ]),
      { rangeLabel },
    );
  }

  const ratioTone =
    !result?.configured || result.totalPrompts === 0
      ? 'indigo'
      : result.successRatePct >= 90
        ? 'emerald'
        : result.successRatePct >= 70
          ? 'amber'
          : 'rose';

  return (
    <>
      <AdminPanel tone="indigo">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${ADMIN_TONE_STYLES.indigo.iconBg}`}>
              <MessageSquareText size={17} aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-foreground">
                Fliky prompts — {rangeLabel}
              </h3>
              <p className="text-xs text-muted-foreground">
                Click to inspect prompts, file badges, and HTTP status codes.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!result?.configured}
            onClick={() => setModalOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/35 bg-[var(--blue-soft)] px-3 text-xs font-semibold text-primary transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            View table
          </button>
        </div>

        {loading && !result ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-busy="true">
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
            <div className="h-20 animate-pulse rounded-xl bg-muted" />
          </div>
        ) : result && !result.configured ? (
          <div className="mt-4 rounded-xl border border-dashed border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
            {result.reason}
          </div>
        ) : !result ? (
          <p className="mt-4 py-4 text-center text-xs text-muted-foreground">
            Waiting for prompt logs…
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="mt-4 block w-full rounded-xl text-left transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label={`Open Fliky prompts table (${result.totalPrompts} prompts, ${result.successRatePct}% success)`}
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MiniStatTile
                label="Prompts"
                value={result.totalPrompts.toLocaleString()}
                hint="Click to open log"
                tone="indigo"
              />
              <MiniStatTile
                label="Success ratio"
                value={result.totalPrompts > 0 ? `${result.successRatePct.toFixed(1)}%` : '—'}
                hint={`${result.respondedCount} ok · ${result.failedCount} failed`}
                tone={ratioTone}
              />
              <MiniStatTile
                label="Students"
                value={result.uniqueUsers.toLocaleString()}
                hint="Unique IDs"
                tone="violet"
              />
              <MiniStatTile
                label="With files"
                value={result.withAttachmentCount.toLocaleString()}
                hint={
                  result.totalPrompts > 0
                    ? `${Math.round((result.withAttachmentCount / result.totalPrompts) * 100)}% of prompts`
                    : '0%'
                }
                tone="amber"
              />
            </div>
          </button>
        )}
      </AdminPanel>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="flex max-h-[88dvh] max-w-5xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
          <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pr-7 text-left">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <MessageSquareText size={16} className="text-primary" aria-hidden="true" />
                Fliky prompts — {rangeLabel}
              </DialogTitle>
              {result?.configured && (
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {result.totalPrompts.toLocaleString()} prompts · {result.successRatePct.toFixed(1)}% success ({result.respondedCount} ok / {result.failedCount} failed) · {result.uniqueUsers} students
                </p>
              )}
            </div>
            <ExportCsvButton
              onClick={exportCsv}
              disabled={!result?.configured || filteredPrompts.length === 0}
            />
          </DialogHeader>

          {result?.configured && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative w-full sm:w-64">
                  <SearchIcon
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter prompt, ID, or status…"
                    aria-label="Filter Fliky prompts"
                    className="h-8 pl-8 pr-7 text-xs"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAttachmentsOnly((prev) => !prev)}
                    aria-pressed={attachmentsOnly}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      attachmentsOnly
                        ? 'border-[var(--amber-ink)]/40 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                        : 'border-border bg-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Paperclip size={12} aria-hidden="true" />
                    Files
                  </button>
                  <button
                    type="button"
                    onClick={() => setFailedOnly((prev) => !prev)}
                    aria-pressed={failedOnly}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      failedOnly
                        ? 'border-[var(--rose-ink)]/40 bg-[var(--rose-soft)] text-[var(--rose-ink)]'
                        : 'border-border bg-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Errors ({result.failedCount})
                  </button>
                  {selectedUserId && (
                    <button
                      type="button"
                      onClick={() => setSelectedUserId(null)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-primary/30 bg-[var(--blue-soft)] px-2.5 font-mono text-xs font-semibold text-primary"
                    >
                      <Users size={11} aria-hidden="true" />
                      {selectedUserId}
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border">
                {filteredPrompts.length === 0 ? (
                  <p className="py-10 text-center text-xs text-muted-foreground">
                    No prompts match the current filter.
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted hover:bg-muted">
                        <SortableHead
                          label="User"
                          column="userId"
                          sort={sort}
                          onSort={onSort}
                          className="px-3 py-2 text-xs"
                        />
                        <SortableHead
                          label="Prompt"
                          column="prompt"
                          sort={sort}
                          onSort={onSort}
                          className="px-3 py-2 text-xs"
                        />
                        <SortableHead
                          label="Status"
                          column="status"
                          sort={sort}
                          onSort={onSort}
                          className="px-3 py-2 text-right text-xs"
                        />
                        <SortableHead
                          label={`Time (${SITE_TIMEZONE_LABEL})`}
                          column="createdAt"
                          sort={sort}
                          onSort={onSort}
                          className="px-3 py-2 text-right text-xs"
                        />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredPrompts.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="whitespace-nowrap px-3 py-2 align-top">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedUserId((prev) => (prev === row.userId ? null : row.userId))
                                }
                                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors ${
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
                          <TableCell className="min-w-[220px] max-w-[540px] whitespace-normal px-3 py-2 align-top text-xs leading-relaxed text-foreground">
                            {row.prompt ? (
                              <span className="break-words">{row.prompt}</span>
                            ) : (
                              <span className="italic text-muted-foreground">[File only]</span>
                            )}
                            {row.hasAttachment && <FileSignalBadge signal={row.attachmentSignal} />}
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 py-2 text-right align-top">
                            <ResponseStatusBadge row={row} />
                          </TableCell>
                          <TableCell className="whitespace-nowrap px-3 py-2 text-right align-top font-mono text-[11px] tabular-nums text-muted-foreground">
                            {formatMomentLabel(row.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
});

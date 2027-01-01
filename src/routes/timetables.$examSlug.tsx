import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BackLink } from '@/components/lambda-prep/back-link';
import { SubjectQuickLinksModal } from '@/components/lambda-prep/subject-quick-links-modal';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { pageHead } from '@/lib/lambda-prep';
import { downloadTimetablePdf } from '@/lib/timetable-pdf-export';
import {
  buildTimetableIcs,
  computeExamGapPlan,
  loadSelectedTimetableSubjects,
  saveSelectedTimetableSubjects,
} from '@/lib/study-companion';
import {
  TIMETABLES,
  filterTimetableEntries,
  getTimetableBySlug,
  parseExamDurationMinutes,
  parseExamStartEpochMs,
  parseTimetableStartTime,
  type ExamTimetable,
  type InstructionSection,
  type TimetableSubjectItem,
  type UpcomingExamInfo,
} from '@/lib/timetables';

export const Route = createFileRoute('/timetables/$examSlug')({
  loader: ({ params }) => {
    const timetable = getTimetableBySlug(params.examSlug);
    if (!timetable) throw notFound();
    return { slug: timetable.slug };
  },
  head: ({ params }) => {
    const timetable = getTimetableBySlug(params.examSlug);
    if (!timetable) {
      return pageHead('Timetable not found', 'Examination timetable not found.', `/timetables/${params.examSlug}`);
    }
    return pageHead(timetable.title, timetable.seoDescription, `/timetables/${timetable.slug}`);
  },
  component: TimetableDetailRoute,
});

function TimetableDetailRoute() {
  const { slug } = Route.useLoaderData();
  const timetable = getTimetableBySlug(slug);
  if (!timetable) throw notFound();
  return <TimetableDetailView key={timetable.slug} timetable={timetable} />;
}

function formatCountdown(upcoming: UpcomingExamInfo, t: (key: string) => string): string {
  if (upcoming.isToday) return t('timetable.popup.today');
  if (upcoming.daysUntil === 1) return t('timetable.popup.inOneDay');
  return t('timetable.popup.inDays').replace('{n}', String(upcoming.daysUntil));
}

function SubjectChipOrText({
  item,
  onSelectSubject,
}: {
  item: TimetableSubjectItem;
  onSelectSubject: (subjectName: string) => void;
}) {
  if (!item.catalogueSubject) {
    return <span className="timetable-subject-plain">{item.label}</span>;
  }

  const target = item.catalogueSubject;
  return (
    <button
      type="button"
      className="timetable-subject-link"
      onClick={() => onSelectSubject(target)}
      aria-label={`Open ${target} study resources`}
    >
      <span>{item.label}</span>
      <ArrowUpRight size={14} className="timetable-subject-arrow" aria-hidden="true" />
    </button>
  );
}

function InstructionAccordionSection({
  section,
  isOpen,
  onToggle,
}: {
  section: InstructionSection;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const panelId = `instructions-panel-${section.id}`;
  return (
    <section className={`timetable-instruction-card ${isOpen ? 'is-open' : ''}`}>
      <h3 className="timetable-instruction-heading">
        <button
          type="button"
          className="timetable-instruction-trigger"
          aria-expanded={isOpen}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className="timetable-instruction-title">{section.title}</span>
          <span className="timetable-instruction-count">
            {section.items.length} {section.items.length === 1 ? 'item' : 'items'}
          </span>
          <ChevronDown size={18} className="timetable-instruction-chevron" aria-hidden="true" />
        </button>
      </h3>
      <div id={panelId} className="timetable-instruction-panel" aria-hidden={!isOpen}>
        <div className="timetable-instruction-inner">
          <div className="timetable-instruction-body">
            {section.intro && <p className="timetable-instruction-intro">{section.intro}</p>}
            <ol className="timetable-instruction-list">
              {section.items.map((item, idx) => (
                <li key={`${section.id}-${idx}`} className="timetable-instruction-item">
                  <span className="timetable-instruction-num">{item.number ?? String(idx + 1)}.</span>
                  <div className="timetable-instruction-copy">
                    <p>{item.text}</p>
                    {item.subItems && item.subItems.length > 0 && (
                      <ul className="timetable-instruction-sublist">
                        {item.subItems.map((sub, subIdx) => (
                          <li key={`${section.id}-${idx}-sub-${subIdx}`}>{sub}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

function TimetableDetailView({ timetable }: { timetable: ExamTimetable }) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [tableScope, setTableScope] = useState<'yours' | 'all'>('yours');
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(timetable.instructionSections.map((s) => [s.id, Boolean(s.defaultOpen)])),
  );
  const [mySubjects, setMySubjects] = useState<string[] | null>(null);
  const [editingSubjects, setEditingSubjects] = useState(false);
  const [subjectQuery, setSubjectQuery] = useState('');
  const [draftSubjects, setDraftSubjects] = useState<Set<string>>(() => new Set());
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const allSubjectLabels = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of timetable.entries) {
      for (const slot of entry.slots) {
        for (const sub of slot.subjects) {
          if (!seen.has(sub.label)) {
            seen.add(sub.label);
            out.push(sub.label);
          }
        }
      }
    }
    return out.sort((a, b) => a.localeCompare(b));
  }, [timetable.entries]);

  const filteredSubjectLabels = useMemo(() => {
    const q = subjectQuery.trim().toLowerCase();
    if (!q) return allSubjectLabels;
    return allSubjectLabels.filter((label) => label.toLowerCase().includes(q));
  }, [allSubjectLabels, subjectQuery]);

  useEffect(() => {
    setNow(new Date());
    const saved = loadSelectedTimetableSubjects(timetable.slug);
    setMySubjects(saved ?? []);
    if (saved && saved.length > 0) {
      setDraftSubjects(new Set(saved));
      setTableScope('yours');
      setEditingSubjects(false);
    } else {
      setDraftSubjects(new Set());
      setTableScope('all');
      setEditingSubjects(true);
    }
  }, [timetable.slug]);

  const activeSubjectSet = useMemo(
    () => (mySubjects && mySubjects.length > 0 ? new Set(mySubjects) : null),
    [mySubjects],
  );
  const mustSelectSubjects = mySubjects !== null && mySubjects.length === 0;

  const personalizedEntries = useMemo(() => {
    if (!activeSubjectSet) return timetable.entries;
    return timetable.entries.filter((entry) =>
      entry.slots.some((slot) => slot.subjects.some((s) => activeSubjectSet.has(s.label))),
    );
  }, [timetable.entries, activeSubjectSet]);

  const gapPlan = useMemo(() => {
    const items = personalizedEntries.map((entry) => {
      const slotSubjects = entry.slots.flatMap((s) => s.subjects);
      const matched = activeSubjectSet
        ? slotSubjects.filter((s) => activeSubjectSet.has(s.label))
        : slotSubjects;
      const primary = matched.find((s) => s.catalogueSubject) ?? matched[0] ?? slotSubjects[0];
      return {
        id: entry.id,
        isoDate: entry.isoDate,
        dateLabel: entry.dateLabel,
        dayLabel: entry.dayLabel,
        subjectLabel: matched.length > 0 ? matched.map((m) => m.label).join(', ') : (primary?.label ?? 'Exam'),
        catalogueSubject: primary?.catalogueSubject ?? null,
      };
    });
    return computeExamGapPlan(items);
  }, [personalizedEntries, activeSubjectSet]);

  const upcoming = useMemo<UpcomingExamInfo | null>(() => {
    if (!now) return null;
    const nowMs = now.getTime();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    for (const entry of personalizedEntries) {
      const allSlotSubjects = entry.slots.flatMap((s) => s.subjects);
      const matched = activeSubjectSet
        ? allSlotSubjects.filter((s) => activeSubjectSet.has(s.label))
        : allSlotSubjects;
      if (matched.length === 0) continue;
      const firstSlot =
        entry.slots.find((slot) =>
          activeSubjectSet ? slot.subjects.some((s) => activeSubjectSet.has(s.label)) : true,
        ) ?? entry.slots[0]!;
      const examStartMs = parseExamStartEpochMs(entry.isoDate, firstSlot.startTime);
      if (examStartMs < nowMs) continue;
      const examDayMs = Date.parse(`${entry.isoDate}T00:00:00+05:30`);
      const daysUntil = Math.max(0, Math.ceil((examDayMs - todayMs) / 86_400_000));
      return {
        entry,
        daysUntil,
        isToday: daysUntil === 0,
        startTime: firstSlot.startTime,
        readingTime: firstSlot.readingTime,
        reportingTime: firstSlot.reportingTime,
        duration: firstSlot.duration,
        subjectSummary: matched.map((s) => s.label).join(', '),
        primarySubjects: matched.slice(0, 3),
        catalogueSubjects: matched.filter((s) => Boolean(s.catalogueSubject)),
        totalSubjectsCount: matched.length,
      };
    }
    return null;
  }, [personalizedEntries, activeSubjectSet, now]);

  const tableBaseEntries = tableScope === 'yours' && activeSubjectSet ? personalizedEntries : timetable.entries;
  const filteredEntries = useMemo(
    () => filterTimetableEntries(tableBaseEntries, search, false),
    [tableBaseEntries, search],
  );

  const allInstructionsOpen = timetable.instructionSections.every((s) => Boolean(openSections[s.id]));

  function toggleSection(id: string) {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function setAllSections(next: boolean) {
    setOpenSections(Object.fromEntries(timetable.instructionSections.map((s) => [s.id, next])));
  }

  function toggleDraftSubject(label: string) {
    setDraftSubjects((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  function saveSubjects() {
    const chosen = [...draftSubjects];
    if (chosen.length === 0) return;
    setMySubjects(chosen);
    saveSelectedTimetableSubjects(timetable.slug, chosen);
    setTableScope('yours');
    setEditingSubjects(false);
  }

  async function handleDownloadPdf() {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadTimetablePdf({
        timetable,
        gapPlan,
      });
    } finally {
      setDownloadingPdf(false);
    }
  }

  function handleExportIcs() {
    const events = personalizedEntries.flatMap((entry) =>
      entry.slots.map((slot, idx) => {
        const matched = activeSubjectSet
          ? slot.subjects.filter((s) => activeSubjectSet.has(s.label))
          : slot.subjects;
        if (matched.length === 0) return null;
        const parsedTime = parseTimetableStartTime(slot.startTime);
        const startHour = parsedTime?.hour ?? 10;
        const startMinute = parsedTime?.minute ?? 0;
        const durationMinutes = parseExamDurationMinutes(slot.duration);
        return {
          uid: `${timetable.slug}-${entry.id}-${idx}`,
          summary: `${timetable.board}: ${matched.map((s) => s.label).join(', ')}`,
          description: `Starts: ${slot.startTime}. Reading time: ${slot.readingTime}. Duration: ${slot.duration}. Powered by Lambda Prep.`,
          isoDate: entry.isoDate,
          startHour,
          startMinute,
          durationMinutes: Math.max(60, durationMinutes),
        };
      }).filter((x): x is NonNullable<typeof x> => x !== null),
    );
    const ics = buildTimetableIcs(`${timetable.shortTitle} Exam Timetable`, events);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${timetable.board} Boards 2027 - Personalized Timetable.ics`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="hub-page timetable-page container">
      <BackLink to="/timetables" label={t('timetable.page.allTimetables')} />

      <header className="timetable-head">
        <div className="timetable-head-copy">
          <p className="eyebrow">{t('timetable.page.eyebrow')}</p>
          <h1>
            {timetable.board} 2027 Timetable<span className="text-primary">.</span>
          </h1>
          <p className="timetable-official-sub">{timetable.officialHeading}</p>
          <p className="timetable-meta-line">
            <span>{timetable.examWindow} · {timetable.entries.length} exam days</span>
            <span className="timetable-meta-sep" aria-hidden="true">·</span>
            <span>Issued {timetable.issuedDate} · Results {timetable.resultsWindow}</span>
          </p>
        </div>

        <div className="timetable-head-actions">
          <nav className="timetable-board-switch" aria-label="Switch examination board">
            {TIMETABLES.map((item) => {
              const isActive = item.slug === timetable.slug;
              return (
                <Link
                  key={item.slug}
                  to="/timetables/$examSlug"
                  params={{ examSlug: item.slug }}
                  className={`timetable-board-tab ${isActive ? 'is-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {item.shortTitle} (Class {item.grade})
                </Link>
              );
            })}
          </nav>

          <TooltipProvider delayDuration={150}>
            <div className="timetable-expand-actions lp-no-print" role="group" aria-label="Timetable actions">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="tt-expand-btn is-primary"
                    aria-label={mySubjects && mySubjects.length > 0 ? `Edit subjects (${mySubjects.length})` : 'Select my subjects'}
                    onClick={() => {
                      setSubjectQuery('');
                      setDraftSubjects(new Set(mySubjects ?? []));
                      setEditingSubjects(true);
                    }}
                  >
                    <Edit3 size={16} aria-hidden="true" />
                    <span className="tt-mobile-label">
                      {mySubjects && mySubjects.length > 0 ? `Edit subjects (${mySubjects.length})` : 'Select my subjects'}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {mySubjects && mySubjects.length > 0 ? `Edit subjects (${mySubjects.length})` : 'Select my subjects'}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="tt-expand-btn"
                    aria-label="Export .ics"
                    onClick={handleExportIcs}
                  >
                    <CalendarPlus size={16} aria-hidden="true" />
                    <span className="tt-mobile-label">Export .ics</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Export .ics</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    className="tt-expand-btn is-accent"
                    aria-label={downloadingPdf ? 'Creating poster...' : 'Download Personalized Timetable'}
                    onClick={handleDownloadPdf}
                  >
                    <Download size={16} aria-hidden="true" />
                    <span className="tt-mobile-label">
                      {downloadingPdf ? 'Creating poster...' : 'Download Personalized Timetable'}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {downloadingPdf ? 'Creating poster...' : 'Download Personalized Timetable'}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <a
                    href={timetable.officialPdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tt-expand-btn"
                    aria-label={t('timetable.page.viewPdf')}
                  >
                    <FileText size={16} aria-hidden="true" />
                    <span className="tt-mobile-label">
                      {t('timetable.page.viewPdf')}
                      <ExternalLink size={13} className="ml-1 inline align-[-1px]" aria-hidden="true" />
                    </span>
                  </a>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('timetable.page.viewPdf')}</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>
        </div>
      </header>

      {/* Subject Selector Popup Modal — always opens and stays open until subjects are chosen */}
      <Dialog
        open={editingSubjects || mustSelectSubjects}
        onOpenChange={(next) => {
          if (!next && mustSelectSubjects) return;
          setEditingSubjects(next);
        }}
      >
        <DialogContent
          className={`max-h-[88vh] max-w-2xl overflow-hidden rounded-3xl p-0${mustSelectSubjects ? ' [&>button]:hidden' : ''}`}
          onEscapeKeyDown={(e) => {
            if (mustSelectSubjects) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (mustSelectSubjects) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (mustSelectSubjects) e.preventDefault();
          }}
        >
          <DialogHeader className="border-b border-border px-6 pt-6 pb-4">
            <DialogTitle className="flex items-center gap-2 text-xl font-extrabold">
              <Sparkles size={20} className="text-primary" />
              Select your {timetable.board} subjects
            </DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
              {mustSelectSubjects
                ? 'Choose the papers you are writing to unlock your personalized countdown, gap-day planner, calendar export, and downloadable PDF.'
                : 'Check the papers you’re writing so we can personalize your countdown, gap-day planner, calendar export, and downloadable PDF.'}
            </DialogDescription>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[200px] flex-1">
                <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search subjects…"
                  value={subjectQuery}
                  onChange={(e) => setSubjectQuery(e.target.value)}
                  className="h-10 rounded-full pl-9 text-sm"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 rounded-full px-3.5 text-sm font-semibold"
                onClick={() => setDraftSubjects(new Set(allSubjectLabels))}
              >
                Select all
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9 rounded-full px-3.5 text-sm font-semibold"
                onClick={() => setDraftSubjects(new Set())}
              >
                Clear
              </Button>
            </div>
          </DialogHeader>

          <div className="grid max-h-[48vh] grid-cols-1 gap-2 overflow-y-auto px-6 py-4 sm:grid-cols-2">
            {filteredSubjectLabels.map((label) => {
              const checked = draftSubjects.has(label);
              return (
                <button
                  key={label}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => toggleDraftSubject(label)}
                  className={`flex items-center gap-3 rounded-2xl border-2 px-3.5 py-3 text-left text-sm font-semibold transition-all ${
                    checked
                      ? 'border-primary bg-[var(--blue-soft)] text-foreground shadow-sm'
                      : 'border-border bg-card text-foreground hover:border-primary/45 hover:bg-muted/60'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors ${
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground/45 bg-background'
                    }`}
                  >
                    {checked && <Check size={13} strokeWidth={3} />}
                  </span>
                  <span className="leading-snug">{label}</span>
                </button>
              );
            })}
            {filteredSubjectLabels.length === 0 && (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                No subjects matched &ldquo;{subjectQuery}&rdquo;.
              </p>
            )}
          </div>

          <DialogFooter className="flex-row items-center justify-between border-t border-border bg-muted/40 px-6 py-4 sm:justify-between">
            <span className="text-sm font-semibold text-muted-foreground">
              {draftSubjects.size === 0 && mustSelectSubjects
                ? 'Pick at least 1 subject to continue'
                : `${draftSubjects.size} selected`}
            </span>
            <div className="flex items-center gap-2">
              {!mustSelectSubjects && (
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-full px-4 font-semibold"
                  onClick={() => setEditingSubjects(false)}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="button"
                className="rounded-full px-5 font-semibold"
                disabled={draftSubjects.size === 0}
                onClick={saveSubjects}
              >
                <Check size={15} />
                {mustSelectSubjects ? 'Save & continue' : 'Save subjects'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>



      {/* Gap-Day Planner (Vivid Color-Coded Cards) */}
      {gapPlan.length > 0 && (
        <section className="my-6 rounded-3xl border border-border bg-card p-6 lp-no-print" aria-label="Gap-day planner">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-foreground">Gap-day planner</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Calendar days between each exam — tight gaps (2 days or less) are flagged loudly so you can prep early.
              </p>
            </div>
            {gapPlan.some((item) => item.isTight) && (
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--rose-ink)]/45 bg-[var(--rose-soft)] px-3 py-1 text-xs font-bold text-[var(--rose-ink)]">
                <AlertTriangle size={14} />
                {gapPlan.filter((item) => item.isTight).length} tight turnaround{gapPlan.filter((item) => item.isTight).length === 1 ? '' : 's'}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {gapPlan.slice(0, 12).map((item) => {
              const isCaution = !item.isTight && item.gapDaysFromPrev !== null && item.gapDaysFromPrev <= 3;
              const cardStyle = item.isTight
                ? 'border-2 border-[var(--rose-ink)]/55 bg-[var(--rose-soft)]/80'
                : isCaution
                  ? 'border-2 border-[var(--amber-ink)]/50 bg-[var(--amber-soft)]/75'
                  : 'border border-primary/25 bg-[var(--blue-soft)]/45';
              const badgeStyle = item.isTight
                ? 'timetable-gap-badge is-tight'
                : isCaution
                  ? 'timetable-gap-badge is-caution'
                  : item.gapDaysFromPrev === null
                    ? 'timetable-gap-badge is-first'
                    : 'timetable-gap-badge is-normal';
              return (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-3 rounded-2xl px-4 py-3.5 transition-transform hover:-translate-y-0.5 ${cardStyle}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className={`flex items-center gap-1.5 text-xs font-bold ${
                      item.isTight
                        ? 'text-[var(--rose-ink)]'
                        : isCaution
                          ? 'text-[var(--amber-ink)]'
                          : 'text-primary'
                    }`}>
                      {item.isTight && <AlertTriangle size={13} className="shrink-0" />}
                      <span>{item.dayLabel}, {item.dateLabel}</span>
                    </p>
                    {item.catalogueSubject ? (
                      <button
                        type="button"
                        onClick={() => setSelectedSubject(item.catalogueSubject!)}
                        className="mt-1 inline-flex max-w-full items-start gap-1 text-left text-sm font-bold leading-snug text-foreground hover:text-primary"
                      >
                        <span className="break-words">{item.subjectLabel}</span>
                        <ArrowUpRight size={14} className="mt-0.5 shrink-0 text-primary" />
                      </button>
                    ) : (
                      <p className="mt-1 break-words text-sm font-bold leading-snug text-foreground">
                        {item.subjectLabel}
                      </p>
                    )}
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold whitespace-nowrap ${badgeStyle}`}>
                    {item.gapDaysFromPrev === null
                      ? 'First'
                      : item.gapDaysFromPrev === 0
                        ? 'Same day!'
                        : item.gapDaysFromPrev === 1
                          ? '1 day gap'
                          : `${item.gapDaysFromPrev} days gap`}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {upcoming && (
        <section className="timetable-upcoming-strip" aria-label={t('timetable.page.nextUp')}>
          <div className="timetable-upcoming-strip-main">
            <div className="timetable-popup-upcoming-meta">
              <span>{t('timetable.page.nextUp')}</span>
              <span aria-hidden="true">·</span>
              <span className="timetable-popup-countdown">{formatCountdown(upcoming, t)}</span>
            </div>
            <div className="timetable-upcoming-subjects">
              {upcoming.primarySubjects.map((item, idx) => (
                <span key={`${item.label}-${idx}`} className="timetable-upcoming-subject-item">
                  {idx > 0 && <span className="timetable-inline-sep" aria-hidden="true">·</span>}
                  <SubjectChipOrText item={item} onSelectSubject={setSelectedSubject} />
                </span>
              ))}
              {upcoming.totalSubjectsCount > upcoming.primarySubjects.length && (
                <span className="timetable-upcoming-more">
                  +{upcoming.totalSubjectsCount - upcoming.primarySubjects.length} more
                </span>
              )}
            </div>
          </div>
          <div className="timetable-upcoming-strip-meta">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CalendarDays size={15} className="shrink-0 text-primary" aria-hidden="true" />
              <span>{upcoming.entry.dayLabel}, {upcoming.entry.dateLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Clock size={15} className="shrink-0 text-primary" aria-hidden="true" />
              <span>{upcoming.startTime} · {upcoming.duration}</span>
            </span>
            <span className="timetable-upcoming-reading">
              {t('timetable.popup.readingNote')
                .replace('{reporting}', upcoming.reportingTime)
                .replace('{reading}', upcoming.readingTime)}
            </span>
          </div>
        </section>
      )}

      {now && (
        <section className="my-6 rounded-3xl border border-border bg-card p-6" aria-label="Exam countdown and study planner">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-foreground">Exam countdown &amp; study planner</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Days remaining per upcoming subject — tap any linked subject for top-rated past papers &amp; notes.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {personalizedEntries
              .map((entry) => {
                const slot =
                  entry.slots.find((s) =>
                    activeSubjectSet ? s.subjects.some((sub) => activeSubjectSet.has(sub.label)) : true,
                  ) ?? entry.slots[0];
                const examStartMs = slot
                  ? parseExamStartEpochMs(entry.isoDate, slot.startTime)
                  : Date.parse(`${entry.isoDate}T10:00:00+05:30`);
                const examDayMs = Date.parse(`${entry.isoDate}T00:00:00+05:30`);
                const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                const daysLeft = Math.ceil((examDayMs - todayMs) / 86_400_000);
                return { entry, slot, examStartMs, daysLeft };
              })
              .filter((x) => x.examStartMs >= now.getTime())
              .slice(0, 6)
              .map(({ entry, daysLeft }) => {
                const allSubjects = entry.slots.flatMap((slot) => slot.subjects);
                const matched = activeSubjectSet
                  ? allSubjects.filter((s) => activeSubjectSet.has(s.label))
                  : allSubjects;
                const primaryLinked = matched.find((s) => Boolean(s.catalogueSubject)) ?? matched[0] ?? allSubjects[0];
                const isUrgent = daysLeft <= 3;
                const isSoon = daysLeft > 3 && daysLeft <= 14;
                const cardClass = isUrgent
                  ? 'border-2 border-[var(--rose-ink)]/55 bg-[var(--rose-soft)]/80'
                  : isSoon
                    ? 'border-2 border-[var(--amber-ink)]/50 bg-[var(--amber-soft)]/75'
                    : 'border border-primary/25 bg-[var(--blue-soft)]/50';
                const badgeClass = isUrgent
                  ? 'bg-[var(--rose-ink)] text-white dark:text-[var(--background)]'
                  : isSoon
                    ? 'bg-[var(--amber-ink)] text-white dark:text-[var(--background)]'
                    : 'bg-primary text-primary-foreground';
                return (
                  <div
                    key={entry.id}
                    className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 ${cardClass}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className={`flex items-center gap-1.5 text-xs font-bold ${
                        isUrgent ? 'text-[var(--rose-ink)]' : isSoon ? 'text-[var(--amber-ink)]' : 'text-primary'
                      }`}>
                        {isUrgent && <AlertTriangle size={13} className="shrink-0" />}
                        <span>{entry.dayLabel}, {entry.dateLabel}</span>
                      </p>
                      {primaryLinked?.catalogueSubject ? (
                        <button
                          type="button"
                          onClick={() => setSelectedSubject(primaryLinked.catalogueSubject!)}
                          className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-left text-sm font-bold text-foreground hover:text-primary"
                        >
                          <span className="truncate">{primaryLinked.label}</span>
                          <ArrowUpRight size={14} className="shrink-0 text-primary" />
                        </button>
                      ) : (
                        <p className="mt-1 truncate text-sm font-bold text-foreground">
                          {primaryLinked?.label ?? 'Exam'}
                        </p>
                      )}
                    </div>
                    <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold tabular-nums ${badgeClass}`}>
                      {daysLeft === 0 ? 'Today!' : daysLeft === 1 ? '1 day' : `${daysLeft}d`}
                    </span>
                  </div>
                );
              })}
          </div>
        </section>
      )}

      <section className="timetable-schedule-section" aria-label="Examination schedule">
        <div className="timetable-toolbar">
          <div className="timetable-filter-tabs" role="group" aria-label="Filter schedule">
            <button
              type="button"
              className={`timetable-filter-btn ${tableScope === 'yours' ? 'is-active' : ''}`}
              aria-pressed={tableScope === 'yours'}
              onClick={() => setTableScope('yours')}
            >
              Your Subjects ({activeSubjectSet ? personalizedEntries.length : 0})
            </button>
            <button
              type="button"
              className={`timetable-filter-btn ${tableScope === 'all' ? 'is-active' : ''}`}
              aria-pressed={tableScope === 'all'}
              onClick={() => setTableScope('all')}
            >
              All Subjects ({timetable.entries.length})
            </button>
          </div>

          <label className="search-field timetable-search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              aria-label={t('timetable.page.searchLabel')}
              placeholder={t('timetable.page.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>

        <p className="timetable-subject-hint">{t('timetable.page.subjectHint')}</p>

        {filteredEntries.length > 0 ? (
          <div className="timetable-table-wrap">
            <table className="timetable-table">
              <thead>
                <tr>
                  <th scope="col">{t('timetable.page.colDate')}</th>
                  <th scope="col">{t('timetable.page.colTime')}</th>
                  <th scope="col">{t('timetable.page.colSubject')}</th>
                  <th scope="col">{t('timetable.page.colDuration')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredEntries.map((entry) => {
                  const isNext = upcoming?.entry.isoDate === entry.isoDate;
                  return entry.slots.map((slot, slotIdx) => {
                    const isFirstSlot = slotIdx === 0;
                    const isMultiSubjectList = slot.subjects.length >= 4;
                    return (
                      <tr
                        key={`${entry.id}-slot-${slotIdx}`}
                        className={[
                          isNext ? 'is-upcoming-row' : '',
                          !isFirstSlot ? 'is-continuation-row' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <td className="timetable-col-date" data-label={t('timetable.page.colDate')}>
                          {isFirstSlot ? (
                            <div className="timetable-date-cell">
                              <span className="timetable-date-primary">{entry.dateLabel}</span>
                              <span className="timetable-date-day">
                                {entry.dayLabel}
                                {isNext && (
                                  <>
                                    {' · '}
                                    <strong className="timetable-next-text">
                                      {upcoming.isToday ? 'Today' : 'Next'}
                                    </strong>
                                  </>
                                )}
                              </span>
                            </div>
                          ) : (
                            <span className="sr-only">
                              {entry.dayLabel}, {entry.dateLabel}
                            </span>
                          )}
                        </td>

                        <td className="timetable-col-time" data-label={t('timetable.page.colTime')}>
                          <span className="timetable-time-primary">{slot.startTime}</span>
                          <span className="timetable-time-sub">Read {slot.readingTime}</span>
                        </td>

                        <td className="timetable-col-subject" data-label={t('timetable.page.colSubject')}>
                          {slot.groupHeading && (
                            <p className="timetable-group-heading">{slot.groupHeading}</p>
                          )}
                          {isMultiSubjectList ? (
                            <div className="timetable-subject-flow">
                              {slot.subjects.map((subject, subIdx) => (
                                <span key={`${entry.id}-${slotIdx}-${subIdx}`} className="timetable-subject-flow-item">
                                  <SubjectChipOrText
                                    item={subject}
                                    onSelectSubject={setSelectedSubject}
                                  />
                                  {subIdx < slot.subjects.length - 1 && (
                                    <span className="timetable-flow-comma" aria-hidden="true">
                                      ,{' '}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <ul className="timetable-subject-stack">
                              {slot.subjects.map((subject, subIdx) => (
                                <li key={`${entry.id}-${slotIdx}-${subIdx}`}>
                                  <SubjectChipOrText
                                    item={subject}
                                    onSelectSubject={setSelectedSubject}
                                  />
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>

                        <td className="timetable-col-duration" data-label={t('timetable.page.colDuration')}>
                          {slot.duration}
                        </td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <Search />
            <h3>{t('timetable.page.emptyTitle')}</h3>
            <p>{t('timetable.page.emptyText')}</p>
            <Button
              variant="outline"
              onClick={() => {
                setSearch('');
                setTableScope('all');
              }}
            >
              {t('timetable.page.clearFilters')}
            </Button>
          </div>
        )}
      </section>

      <section className="my-6 rounded-3xl border-2 border-[var(--amber-ink)]/50 bg-[var(--amber-soft)]/70 p-6" aria-labelledby="timetable-important-heading">
        <h2 id="timetable-important-heading" className="flex items-center gap-2 text-lg font-extrabold text-[var(--amber-ink)]">
          <AlertTriangle size={20} className="shrink-0" aria-hidden="true" />
          <span>{t('timetable.page.importantTitle')}</span>
        </h2>
        <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-foreground">
          {timetable.importantTimetableNotes.map((note, idx) => (
            <li key={idx} className="flex items-start gap-2.5">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--amber-ink)] text-xs font-bold text-white dark:text-[var(--background)]">
                {idx + 1}
              </span>
              <span>{note}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="timetable-instructions" aria-labelledby="timetable-instructions-heading">
        <div className="timetable-instructions-head">
          <div>
            <h2 id="timetable-instructions-heading">{t('timetable.page.instructionsTitle')}</h2>
            <p className="timetable-instructions-sub">{t('timetable.page.instructionsSubtitle')}</p>
          </div>
          <button
            type="button"
            className="hub-folders-toggle-all"
            onClick={() => setAllSections(!allInstructionsOpen)}
          >
            {allInstructionsOpen ? t('subjectHub.collapseAll') : t('subjectHub.expandAll')}
          </button>
        </div>

        <div className="timetable-instructions-stack">
          {timetable.instructionSections.map((section) => (
            <InstructionAccordionSection
              key={section.id}
              section={section}
              isOpen={Boolean(openSections[section.id])}
              onToggle={() => toggleSection(section.id)}
            />
          ))}
        </div>

        <div className="timetable-instructions-footer">
          <p>
            Issued by the Council for the Indian School Certificate Examinations (CISCE) on{' '}
            {timetable.issuedDate}. Always verify any late circulars directly on{' '}
            <a href="https://cisce.org/" target="_blank" rel="noopener noreferrer">
              cisce.org
            </a>
            .
          </p>
          <a
            href={timetable.officialPdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="timetable-pdf-link"
          >
            <FileText size={15} aria-hidden="true" />
            <span>{t('timetable.page.viewPdf')}</span>
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      </section>

      {selectedSubject && (
        <SubjectQuickLinksModal
          board={timetable.board}
          grade={timetable.grade}
          classSlug={timetable.classSlug}
          subject={selectedSubject}
          onClose={() => setSelectedSubject(null)}
        />
      )}
    </main>
  );
}

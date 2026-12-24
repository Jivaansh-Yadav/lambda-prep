import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  Clock,
  ExternalLink,
  FileText,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BackLink } from '@/components/lambda-prep/back-link';
import { SubjectQuickLinksModal } from '@/components/lambda-prep/subject-quick-links-modal';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { pageHead } from '@/lib/lambda-prep';
import {
  TIMETABLES,
  countLinkedCatalogueSubjects,
  filterTimetableEntries,
  getTimetableBySlug,
  getUpcomingExam,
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
  const [onlyCatalogue, setOnlyCatalogue] = useState(false);
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(timetable.instructionSections.map((s) => [s.id, Boolean(s.defaultOpen)])),
  );

  useEffect(() => {
    setNow(new Date());
  }, []);

  const upcoming = useMemo(() => (now ? getUpcomingExam(timetable, now) : null), [timetable, now]);
  const filteredEntries = useMemo(
    () => filterTimetableEntries(timetable.entries, search, onlyCatalogue),
    [timetable.entries, search, onlyCatalogue],
  );
  const linkedSubjectCount = useMemo(() => countLinkedCatalogueSubjects(timetable), [timetable]);

  const allInstructionsOpen = timetable.instructionSections.every((s) => Boolean(openSections[s.id]));

  function toggleSection(id: string) {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function setAllSections(next: boolean) {
    setOpenSections(Object.fromEntries(timetable.instructionSections.map((s) => [s.id, next])));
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

          <a
            href={timetable.officialPdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="timetable-pdf-btn"
          >
            <FileText size={16} aria-hidden="true" />
            <span>{t('timetable.page.viewPdf')}</span>
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      </header>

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
            <span>
              <CalendarDays size={15} aria-hidden="true" /> {upcoming.entry.dayLabel},{' '}
              {upcoming.entry.dateLabel}
            </span>
            <span>
              <Clock size={15} aria-hidden="true" /> {upcoming.startTime} · {upcoming.duration}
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
        <section className="my-5 rounded-2xl border border-border bg-card p-5" aria-label="Exam countdown and study planner">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-foreground">Exam countdown &amp; study planner</h2>
              <p className="text-xs text-muted-foreground">
                Days remaining per upcoming subject — tap any linked subject to open top-rated past papers &amp; notes.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {timetable.entries
              .map((entry) => {
                const examMs = Date.parse(`${entry.isoDate}T00:00:00+05:30`);
                const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                const daysLeft = Math.ceil((examMs - todayMs) / 86_400_000);
                return { entry, daysLeft };
              })
              .filter((x) => x.daysLeft >= 0)
              .slice(0, 6)
              .map(({ entry, daysLeft }) => {
                const allSubjects = entry.slots.flatMap((slot) => slot.subjects);
                const primaryLinked = allSubjects.find((s) => Boolean(s.catalogueSubject)) ?? allSubjects[0];
                const urgency =
                  daysLeft <= 3
                    ? 'border-[var(--rose-ink)]/35 bg-[var(--rose-soft)] text-[var(--rose-ink)]'
                    : daysLeft <= 14
                      ? 'border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                      : 'border-primary/25 bg-[var(--blue-soft)] text-primary';
                return (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {entry.dayLabel}, {entry.dateLabel}
                      </p>
                      {primaryLinked?.catalogueSubject ? (
                        <button
                          type="button"
                          onClick={() => setSelectedSubject(primaryLinked.catalogueSubject!)}
                          className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-left text-sm font-semibold text-foreground hover:text-primary"
                        >
                          <span className="truncate">{primaryLinked.label}</span>
                          <ArrowUpRight size={13} className="shrink-0 text-primary" />
                        </button>
                      ) : (
                        <p className="mt-0.5 truncate text-sm font-semibold text-foreground">
                          {primaryLinked?.label ?? 'Exam'}
                        </p>
                      )}
                    </div>
                    <span className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${urgency}`}>
                      {daysLeft === 0 ? 'Today' : daysLeft === 1 ? '1 day' : `${daysLeft}d`}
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
              className={`timetable-filter-btn ${!onlyCatalogue ? 'is-active' : ''}`}
              aria-pressed={!onlyCatalogue}
              onClick={() => setOnlyCatalogue(false)}
            >
              {t('timetable.page.filterAll')} ({timetable.entries.length})
            </button>
            <button
              type="button"
              className={`timetable-filter-btn ${onlyCatalogue ? 'is-active' : ''}`}
              aria-pressed={onlyCatalogue}
              onClick={() => setOnlyCatalogue(true)}
            >
              {t('timetable.page.filterCatalogue')} ({linkedSubjectCount})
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
                setOnlyCatalogue(false);
              }}
            >
              {t('timetable.page.clearFilters')}
            </Button>
          </div>
        )}
      </section>

      <section className="timetable-important-notes" aria-labelledby="timetable-important-heading">
        <h2 id="timetable-important-heading">{t('timetable.page.importantTitle')}</h2>
        <ol className="timetable-important-list">
          {timetable.importantTimetableNotes.map((note, idx) => (
            <li key={idx}>
              <span className="timetable-instruction-num">{idx + 1}.</span>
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
          backLabel={t('timetable.page.backToTimetable')}
          onClose={() => setSelectedSubject(null)}
        />
      )}
    </main>
  );
}

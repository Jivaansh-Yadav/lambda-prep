import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import { ArrowUpRight, List, MonitorPlay, Search } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { classes, getSubjects, pageHead, classSeoDescriptions } from '@/lib/lambda-prep';
import { slugify } from '@/lib/subject-hub';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { useI18n } from '@/lib/i18n';
import { StreamTabs } from '@/components/lambda-prep/stream-tabs';
import { BackLink } from '@/components/lambda-prep/back-link';
import { SubjectQuickLinksModal } from '@/components/lambda-prep/subject-quick-links-modal';
import { TimetableHubBadge } from '@/components/lambda-prep/timetable-hub-badge';
import { ContinueStudyingStrip } from '@/components/lambda-prep/continue-studying-strip';

export const Route = createFileRoute('/classes/$classId/')({
  loader: ({ params }) => {
    const current = classes.find(c => c.slug === params.classId);
    if (!current) throw notFound();
    return {
      current: {
        slug: current.slug,
        grade: current.grade,
        roman: current.roman,
        board: current.board,
        label: current.label,
      },
    };
  },
  head: ({ loaderData, params }) => pageHead(
    loaderData ? `${loaderData.current.board} Class ${loaderData.current.grade} — ${loaderData.current.label}` : 'Class not found',
    classSeoDescriptions[params.classId] ?? 'Explore subject-wise study resources, revision notes and practice papers for your class.',
    `/classes/${params.classId}`,
  ),
  component: ClassHub,
});

function ClassHub() {
  const { current } = Route.useLoaderData();
  return <ClassHubView key={current.slug} current={current} />;
}

type CurrentClass = ReturnType<typeof Route.useLoaderData>['current'];

function ClassHubView({ current }: { current: CurrentClass }) {
  const { t } = useI18n();
  const [stream, setStream] = useState('All');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const available = getSubjects(current.board, stream).filter(s => s.name.toLowerCase().includes(search.toLowerCase()));
  // Threaded into the Community/CISCE Resources links below so picking a
  // stream here and then jumping to a resource source lands pre-filtered
  // to that same stream, instead of resetting back to "All".
  const streamSearchParam = current.board === 'ISC' && stream !== 'All' ? stream : undefined;

  return <main className="hub-page container">
    <BackLink to="/" label={t('hub.allClasses')} />
    <TimetableHubBadge board={current.board} />
    <div className="hub-heading">
      <div><p className="eyebrow">{current.board}</p><h1>Class {current.grade}<span className="text-primary">.</span></h1><p>{current.label}</p></div>
      <div className="hub-heading-actions">
        {/* Doxxmarks is a separate site: the class page it opens is chosen by
            board + class, and utm_medium=class-hub tells its analytics (and
            ours) that the visitor came from here rather than the landing page. */}
        <DoxxmarksLink entry="class-hub" board={current.board} classSlug={current.slug} className="hub-content-link">
          <MonitorPlay size={17} /> {t('hub.openDoxxmarks')}
        </DoxxmarksLink>
      </div>
    </div>
    <ContinueStudyingStrip />
    <div className="hub-toolbar">
      {current.board === 'ISC' ? <StreamTabs stream={stream} onChange={setStream} /> : <h2>{t('hub.yourSubjects')} <span>{available.length}</span></h2>}
      <label className="search-field"><Search size={18} /><input aria-label={t('hub.searchLabel')} placeholder={t('hub.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)} /></label>
    </div>
    <div className="subject-grid">
      {available.map(subject => {
        const listLabel = t('hub.allResourcesList').replace('{subject}', subject.name);
        return (
          <div key={subject.name} className="subject-card-wrap">
            <button
              type="button"
              className={`subject-card tone-${subject.tone}`}
              onClick={() => setSelected(subject.name)}
            >
              <span className="subject-icon"><subject.icon size={28} strokeWidth={1.6} /></span>
              <span className="subject-name">{subject.name}</span>
              <span className="subject-link">{t('hub.exploreSubject')} <ArrowUpRight size={14} /></span>
            </button>
            <Link
              to="/classes/$classId/$subjectSlug"
              params={{ classId: current.slug, subjectSlug: slugify(subject.name) }}
              className="subject-card-more"
              aria-label={listLabel}
              title={listLabel}
            >
              <List size={17} strokeWidth={1.6} aria-hidden="true" />
              <span className="sr-only">{listLabel}</span>
            </Link>
          </div>
        );
      })}
    </div>
    {!available.length && <div className="empty-state"><Search /><h3>{t('hub.empty.title')}</h3><p>{t('hub.empty.text')}</p><Button variant="outline" onClick={() => { setSearch(''); setStream('All'); }}>{t('hub.clearFilters')}</Button></div>}
    <div className="hub-note"></div>
    {selected && (
      <SubjectQuickLinksModal
        board={current.board}
        grade={current.grade}
        classSlug={current.slug}
        subject={selected}
        stream={streamSearchParam}
        onClose={() => setSelected(null)}
      />
    )}
  </main>;
}

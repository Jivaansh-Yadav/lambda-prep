import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, ArrowUpRight, FolderOpen, List, MonitorPlay, Search, ShieldCheck, UsersRound, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { classes, getSubjects, pageHead, classSeoDescriptions } from '@/lib/lambda-prep';
import { slugify } from '@/lib/subject-hub';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { useI18n } from '@/lib/i18n';
import { StreamTabs } from '@/components/lambda-prep/stream-tabs';
import { BackLink } from '@/components/lambda-prep/back-link';
import { ModalClose, ModalRoot, ModalSurface, ModalTitle } from '@/components/lambda-prep/modal';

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
      // Radix Dialog supplies the focus trap, Escape dismissal, focus
      // restoration and scroll lock the hand-rolled backdrop never had
      // (GH #13). The visible styling is still .modal-backdrop/.subject-dialog.
      <ModalRoot open onOpenChange={open => { if (!open) setSelected(null); }}>
        <ModalSurface overlayClassName="modal-backdrop" className="subject-dialog">
          <ModalClose asChild>
            <Button size="icon" variant="ghost" className="dialog-close" aria-label={t('hub.closeSubject')}><X /></Button>
          </ModalClose>
          <p className="eyebrow">{current.board} · Class {current.grade}</p>
          <ModalTitle asChild><h2>{selected}</h2></ModalTitle>

          <div className="dialog-path-group">
            <p className="dialog-path-label">{t('hub.detail.classesLabel')}</p>
            <DoxxmarksLink
              entry="class-hub"
              board={current.board}
              classSlug={current.slug}
              subject={selected}
              className="dialog-path-card tone-orange"
              onClick={() => setSelected(null)}
            >
              <span className="subject-icon"><MonitorPlay size={22} /></span>
              <span className="dialog-path-copy"><strong>{t('hub.detail.classesTitle')}</strong><span>{t('hub.detail.classesText')}</span></span>
              <ArrowRight size={18} />
            </DoxxmarksLink>
          </div>

          <div className="dialog-path-group">
            <p className="dialog-path-label">{t('hub.detail.resourcesLabel')}</p>
            <Link to="/resources/community" search={{ class: current.slug, subject: selected, stream: streamSearchParam }} className="dialog-path-card tone-green" onClick={() => setSelected(null)}>
              <span className="subject-icon"><UsersRound size={22} /></span>
              <span className="dialog-path-copy"><strong>{t('hub.detail.communityTitle')}</strong><span>{t('hub.detail.communityText')}</span></span>
              <ArrowRight size={18} />
            </Link>
            <Link to="/resources/cisce" search={{ class: current.slug, subject: selected, stream: streamSearchParam }} className="dialog-path-card tone-blue" onClick={() => setSelected(null)}>
              <span className="subject-icon"><ShieldCheck size={22} /></span>
              <span className="dialog-path-copy"><strong>{t('hub.detail.cisceTitle')}</strong><span>{t('hub.detail.cisceText')}</span></span>
              <ArrowRight size={18} />
            </Link>
          </div>

          <div className="dialog-path-group dialog-path-group-subtle">
            <Link
              to="/classes/$classId/$subjectSlug"
              params={{ classId: current.slug, subjectSlug: slugify(selected) }}
              className="dialog-path-card dialog-path-card-subtle"
              onClick={() => setSelected(null)}
            >
              <span className="subject-icon"><FolderOpen size={20} strokeWidth={1.6} /></span>
              <span className="dialog-path-copy"><strong>{t('hub.detail.hubTitle')}</strong><span>{t('hub.detail.hubText')}</span></span>
              <ArrowRight size={17} strokeWidth={1.6} />
            </Link>
          </div>

          <Button variant="outline" className="dialog-back-btn" onClick={() => setSelected(null)}><ArrowLeft /> {t('hub.backToSubjects')}</Button>
        </ModalSurface>
      </ModalRoot>
    )}
  </main>;
}

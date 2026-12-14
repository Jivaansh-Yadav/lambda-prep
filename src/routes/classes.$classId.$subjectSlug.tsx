import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import {
  ArrowRight,
  MonitorPlay,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { BackLink } from '@/components/lambda-prep/back-link';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { SubjectHubFolders } from '@/components/lambda-prep/subject-hub-folders';
import { TimetableHubBadge } from '@/components/lambda-prep/timetable-hub-badge';
import { useI18n } from '@/lib/i18n';
import { findSubjectMeta, pageHead } from '@/lib/lambda-prep';
import {
  groupHubResources,
  listClassSubjectLinks,
  loadSubjectHub,
  subjectHubJsonLd,
} from '@/lib/subject-hub';

export const Route = createFileRoute('/classes/$classId/$subjectSlug')({
  loader: async ({ params }) => {
    const [hub, allSubjects] = await Promise.all([
      loadSubjectHub(params.classId, params.subjectSlug),
      listClassSubjectLinks(params.classId),
    ]);
    if (!hub) throw notFound();
    const siblingSubjects = allSubjects.filter(entry => entry.slug !== hub.subjectSlug);
    return { hub, siblingSubjects };
  },
  head: ({ loaderData, params }) => {
    const path = `/classes/${params.classId}/${params.subjectSlug}`;
    if (!loaderData) {
      return pageHead('Subject not found', 'This subject page could not be found.', path);
    }
    const { hub } = loaderData;
    const title = `${hub.subject} — ${hub.board} Class ${hub.grade} Notes, Papers & PDFs`;
    const base = pageHead(title, hub.description, path);
    const meta = hub.indexable
      ? base.meta
      : [...base.meta, { name: 'robots', content: 'noindex, follow' }];
    return {
      ...base,
      meta,
      scripts: [
        {
          type: 'application/ld+json',
          children: JSON.stringify(subjectHubJsonLd(hub)),
        },
      ],
    };
  },
  component: SubjectHubPage,
});

function SubjectHubPage() {
  const { t } = useI18n();
  const { hub, siblingSubjects } = Route.useLoaderData();
  const sections = groupHubResources(hub.resources);

  const classLabel = `${hub.board} Class ${hub.grade}`;
  const subjectMeta = findSubjectMeta(hub.subject);

  return (
    <main className="hub-page container">
      <BackLink to="/classes/$classId" params={{ classId: hub.classSlug }} label={classLabel} />
      <TimetableHubBadge board={hub.board} subject={hub.subject} />

      <header className="hub-head">
        <h1>{hub.subject}<span className="text-primary">.</span></h1>
        <p className="hub-head-desc">{hub.description}</p>
        <div className="hub-stats">
          <span className={`hub-stat-item${subjectMeta ? ` tone-${subjectMeta.tone}` : ''}`}>
            <strong>{hub.total}</strong> {t('subjectHub.totalFiles')}
          </span>
          <span className="hub-stat-item">
            <strong>{hub.counts.community}</strong> {t('subjectHub.communityFiles')}
          </span>
          <span className="hub-stat-item">
            <strong>{hub.counts.cisce}</strong> {t('subjectHub.cisceFiles')}
          </span>
        </div>
      </header>

      <section className="hub-more" aria-labelledby="hub-more-heading">
        <h2 id="hub-more-heading">{t('subjectHub.moreForSubject')}</h2>
        <div className="hub-more-grid">
          <DoxxmarksLink
            entry="class-hub"
            board={hub.board}
            classSlug={hub.classSlug}
            subject={hub.subject}
            className="dialog-path-card tone-orange"
          >
            <span className="subject-icon"><MonitorPlay size={22} /></span>
            <span className="dialog-path-copy">
              <strong>{t('hub.detail.classesTitle')}</strong>
              <span>{t('hub.detail.classesText')}</span>
            </span>
            <ArrowRight size={18} />
          </DoxxmarksLink>

          <Link
            to="/resources/community"
            search={{ class: hub.classSlug, subject: hub.subject }}
            className="dialog-path-card tone-green"
          >
            <span className="subject-icon"><UsersRound size={22} /></span>
            <span className="dialog-path-copy">
              <strong>{t('hub.detail.communityTitle')}</strong>
              <span>{t('hub.detail.communityText')}</span>
            </span>
            <ArrowRight size={18} />
          </Link>

          <Link
            to="/resources/cisce"
            search={{ class: hub.classSlug, subject: hub.subject }}
            className="dialog-path-card tone-blue"
          >
            <span className="subject-icon"><ShieldCheck size={22} /></span>
            <span className="dialog-path-copy">
              <strong>{t('hub.detail.cisceTitle')}</strong>
              <span>{t('hub.detail.cisceText')}</span>
            </span>
            <ArrowRight size={18} />
          </Link>
        </div>
      </section>

      {siblingSubjects.length > 0 && (
        <section className="hub-siblings" aria-labelledby="hub-siblings-heading">
          <h2 id="hub-siblings-heading">{t('subjectHub.otherSubjects')}</h2>
          <div className="hub-siblings-list">
            {siblingSubjects.map(sibling => (
              <Link
                key={sibling.slug}
                to="/classes/$classId/$subjectSlug"
                params={{ classId: hub.classSlug, subjectSlug: sibling.slug }}
                className="hub-sibling-link"
              >
                {sibling.subject}
              </Link>
            ))}
          </div>
        </section>
      )}

      <SubjectHubFolders
        key={`${hub.classSlug}/${hub.subjectSlug}`}
        sections={sections}
      />
    </main>
  );
}

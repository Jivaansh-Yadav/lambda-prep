import { Link } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, FolderOpen, MonitorPlay, ShieldCheck, UsersRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DoxxmarksLink } from '@/components/lambda-prep/doxxmarks-link';
import { ModalClose, ModalRoot, ModalSurface, ModalTitle } from '@/components/lambda-prep/modal';
import { useI18n } from '@/lib/i18n';
import { slugify } from '@/lib/subject-hub';

export interface SubjectQuickLinksModalProps {
  board: 'ICSE' | 'ISC';
  grade: string;
  classSlug: string;
  subject: string;
  stream?: string | undefined;
  backLabel?: string;
  onClose: () => void;
}

/**
 * Shared subject quick-links popup used on class hub pages (`/classes/$classId`)
 * and on the 2027 examination timetable pages (`/timetables/$examSlug`) so every
 * catalogue subject opens the exact same resource switcher.
 */
export function SubjectQuickLinksModal({
  board,
  grade,
  classSlug,
  subject,
  stream,
  backLabel,
  onClose,
}: SubjectQuickLinksModalProps) {
  const { t } = useI18n();

  return (
    <ModalRoot open onOpenChange={(open) => { if (!open) onClose(); }}>
      <ModalSurface overlayClassName="modal-backdrop" className="subject-dialog">
        <ModalClose asChild>
          <Button size="icon" variant="ghost" className="dialog-close" aria-label={t('hub.closeSubject')}>
            <X />
          </Button>
        </ModalClose>
        <p className="eyebrow">{board} · Class {grade}</p>
        <ModalTitle asChild><h2>{subject}</h2></ModalTitle>

        <div className="dialog-panes">
          <div className="dialog-path-group">
            <p className="dialog-path-label">{t('hub.detail.classesLabel')}</p>
            <DoxxmarksLink
              entry="class-hub"
              board={board}
              classSlug={classSlug}
              subject={subject}
              className="dialog-path-card tone-orange"
              onClick={onClose}
            >
              <span className="subject-icon"><MonitorPlay size={22} /></span>
              <span className="dialog-path-copy">
                <strong>{t('hub.detail.classesTitle')}</strong>
                <span>{t('hub.detail.classesText')}</span>
              </span>
              <ArrowRight size={18} />
            </DoxxmarksLink>
          </div>

          <div className="dialog-path-group">
            <p className="dialog-path-label">{t('hub.detail.resourcesLabel')}</p>
            <Link
              to="/resources/community"
              search={{ class: classSlug, subject, stream }}
              className="dialog-path-card tone-green"
              onClick={onClose}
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
              search={{ class: classSlug, subject, stream }}
              className="dialog-path-card tone-blue"
              onClick={onClose}
            >
              <span className="subject-icon"><ShieldCheck size={22} /></span>
              <span className="dialog-path-copy">
                <strong>{t('hub.detail.cisceTitle')}</strong>
                <span>{t('hub.detail.cisceText')}</span>
              </span>
              <ArrowRight size={18} />
            </Link>
          </div>
        </div>

        <div className="dialog-path-group dialog-path-group-subtle dialog-footer-row">
          <Link
            to="/classes/$classId/$subjectSlug"
            params={{ classId: classSlug, subjectSlug: slugify(subject) }}
            className="dialog-path-card dialog-path-card-subtle"
            onClick={onClose}
          >
            <span className="subject-icon"><FolderOpen size={20} strokeWidth={1.6} /></span>
            <span className="dialog-path-copy">
              <strong>{t('hub.detail.hubTitle')}</strong>
              <span>{t('hub.detail.hubText')}</span>
            </span>
            <ArrowRight size={17} strokeWidth={1.6} />
          </Link>

          <Button variant="outline" className="dialog-back-btn" onClick={onClose}>
            <ArrowLeft /> {backLabel ?? t('hub.backToSubjects')}
          </Button>
        </div>
      </ModalSurface>
    </ModalRoot>
  );
}

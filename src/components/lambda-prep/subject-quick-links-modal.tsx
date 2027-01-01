import { Link } from '@tanstack/react-router';
import { ArrowRight, FolderOpen, MonitorPlay, ShieldCheck, UsersRound, X } from 'lucide-react';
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
  onClose: () => void;
}

/**
 * Shared subject quick-links popup used on class hub pages (`/classes/$classId`)
 * and on the 2027 examination timetable pages (`/timetables/$examSlug`) so every
 * catalogue subject opens the exact same balanced resource switcher.
 */
export function SubjectQuickLinksModal({
  board,
  grade,
  classSlug,
  subject,
  stream,
  onClose,
}: SubjectQuickLinksModalProps) {
  const { t } = useI18n();

  return (
    <ModalRoot open onOpenChange={(open) => { if (!open) onClose(); }}>
      <ModalSurface overlayClassName="modal-backdrop" className="subject-dialog">
        <div className="subject-dialog-head">
          <div className="subject-dialog-titles">
            <p className="eyebrow">{board} · Class {grade}</p>
            <ModalTitle asChild><h2>{subject}</h2></ModalTitle>
          </div>
          <ModalClose asChild>
            <Button size="icon" variant="ghost" className="dialog-close" aria-label={t('hub.closeSubject')}>
              <X />
            </Button>
          </ModalClose>
        </div>

        <div className="dialog-panes">
          <div className="dialog-path-group">
            <p className="dialog-path-label">{t('hub.detail.classesLabel')}</p>
            <DoxxmarksLink
              entry="class-hub"
              board={board}
              classSlug={classSlug}
              subject={subject}
              className="dialog-path-card dialog-path-card-featured tone-orange"
              onClick={onClose}
            >
              <div className="dialog-featured-top">
                <span className="subject-icon"><MonitorPlay size={22} /></span>
              </div>
              <div className="dialog-path-copy">
                <strong>{t('hub.detail.classesTitle')}</strong>
                <span>{t('hub.detail.classesText')}</span>
              </div>
              <span className="dialog-featured-cta">
                {board} · {subject}
                <ArrowRight size={15} aria-hidden="true" />
              </span>
            </DoxxmarksLink>
          </div>

          <div className="dialog-path-group">
            <p className="dialog-path-label">{t('hub.detail.resourcesLabel')}</p>
            <div className="dialog-path-stack">
              <Link
                to="/resources/community"
                search={{ class: classSlug, subject, stream }}
                className="dialog-path-card tone-green"
                onClick={onClose}
              >
                <span className="subject-icon"><UsersRound size={21} /></span>
                <span className="dialog-path-copy">
                  <strong>{t('hub.detail.communityTitle')}</strong>
                  <span>{t('hub.detail.communityText')}</span>
                </span>
                <ArrowRight size={18} className="dialog-card-arrow" aria-hidden="true" />
              </Link>
              <Link
                to="/resources/cisce"
                search={{ class: classSlug, subject, stream }}
                className="dialog-path-card tone-blue"
                onClick={onClose}
              >
                <span className="subject-icon"><ShieldCheck size={21} /></span>
                <span className="dialog-path-copy">
                  <strong>{t('hub.detail.cisceTitle')}</strong>
                  <span>{t('hub.detail.cisceText')}</span>
                </span>
                <ArrowRight size={18} className="dialog-card-arrow" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>

        <div className="dialog-footer-divider">
          <Link
            to="/classes/$classId/$subjectSlug"
            params={{ classId: classSlug, subjectSlug: slugify(subject) }}
            className="dialog-path-card dialog-path-card-subtle"
            onClick={onClose}
          >
            <span className="subject-icon"><FolderOpen size={19} strokeWidth={1.7} /></span>
            <span className="dialog-path-copy">
              <strong>{t('hub.detail.hubTitle')}</strong>
              <span>{t('hub.detail.hubText')}</span>
            </span>
            <ArrowRight size={17} strokeWidth={1.7} className="dialog-card-arrow" aria-hidden="true" />
          </Link>
        </div>
      </ModalSurface>
    </ModalRoot>
  );
}

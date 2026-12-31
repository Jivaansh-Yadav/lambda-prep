import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { FILE_KIND_LABEL, type FileKind } from '@/lib/resources-data';
import {
  FOLDER_PREVIEW_LIMIT,
  getFolderPreviewState,
  type HubResourceSection,
} from '@/lib/subject-hub';
import {
  PAPER_CHECKLIST_META,
  isRecentlyUpdated,
  loadStudyCompanion,
  subscribeStudyCompanion,
  togglePaperChecklist,
  type PaperChecklistStatus,
} from '@/lib/study-companion';

const FILE_KIND_META: Record<FileKind, { icon: typeof FileText; tone: string }> = {
  pdf: { icon: FileText, tone: 'rose' },
  docx: { icon: File, tone: 'blue' },
  xlsx: { icon: FileSpreadsheet, tone: 'green' },
  pptx: { icon: File, tone: 'amber' },
  image: { icon: FileImage, tone: 'purple' },
  other: { icon: FileText, tone: 'teal' },
};

interface SubjectHubFoldersProps {
  sections: readonly HubResourceSection[];
}

export function SubjectHubFolders({ sections }: SubjectHubFoldersProps) {
  const { t } = useI18n();
  const baseId = useId();
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [showAllKeys, setShowAllKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [checklist, setChecklist] = useState<Record<string, PaperChecklistStatus>>({});

  useEffect(() => {
    setChecklist(loadStudyCompanion().checklist);
    return subscribeStudyCompanion(() => setChecklist(loadStudyCompanion().checklist));
  }, []);

  if (sections.length === 0) return null;

  const allExpanded = openKeys.size === sections.length;

  const toggleSection = (key: string) => {
    setOpenKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
        setShowAllKeys(prevAll => {
          if (!prevAll.has(key)) return prevAll;
          const nextAll = new Set(prevAll);
          nextAll.delete(key);
          return nextAll;
        });
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const setSectionShowAll = (key: string, showAll: boolean) => {
    setShowAllKeys(prev => {
      const next = new Set(prev);
      if (showAll) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (allExpanded) {
      setOpenKeys(new Set());
      setShowAllKeys(new Set());
    } else {
      setOpenKeys(new Set(sections.map(section => section.key)));
    }
  };

  const folderCountLabel = (sections.length === 1
    ? t('subjectHub.folderCountOne')
    : t('subjectHub.folderCountMany')
  ).replace('{n}', String(sections.length));

  return (
    <section className="hub-folders" aria-labelledby="hub-folders-heading">
      <div className="hub-folders-bar">
        <div className="hub-folders-title-row">
          <h2 id="hub-folders-heading">{t('subjectHub.foldersHeading')}</h2>
          <span className="hub-folders-count">{folderCountLabel}</span>
        </div>
        {sections.length > 1 && (
          <button
            type="button"
            className="hub-folders-toggle-all"
            onClick={toggleAll}
          >
            {allExpanded ? t('subjectHub.collapseAll') : t('subjectHub.expandAll')}
          </button>
        )}
      </div>

      <div className="hub-folder-list">
        {sections.map((section, index) => {
          const isOpen = openKeys.has(section.key);
          const isShowingAll = showAllKeys.has(section.key);
          const { hasOverflow, visibleCount } = getFolderPreviewState(
            section.items.length,
            isShowingAll,
            FOLDER_PREVIEW_LIMIT,
          );
          const isCapped = hasOverflow && !isShowingAll;
          const headingId = `${baseId}-folder-head-${index}`;
          const panelId = `${baseId}-folder-panel-${index}`;
          const fileCountText = (section.items.length === 1
            ? t('subjectHub.fileCountOne')
            : t('subjectHub.fileCountMany')
          ).replace('{n}', String(section.items.length));
          const sourceLabel =
            section.source === 'cisce'
              ? t('subjectHub.sourceCisce')
              : t('subjectHub.sourceCommunity');
          const FolderIcon = isOpen ? FolderOpen : Folder;

          return (
            <article
              key={section.key}
              className={`hub-folder${isOpen ? ' is-open' : ''}`}
            >
              <h3 className="hub-folder-heading">
                <button
                  id={headingId}
                  type="button"
                  className="hub-folder-trigger"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => toggleSection(section.key)}
                >
                  <span
                    className={`hub-folder-icon${section.source === 'cisce' ? ' is-cisce' : ''}`}
                    aria-hidden="true"
                  >
                    <FolderIcon size={18} strokeWidth={1.7} />
                  </span>
                  <span className="hub-folder-title-wrap">
                    <span className="hub-folder-name">{section.group}</span>
                    <span className="hub-folder-meta">
                      <span className={`hub-folder-source is-${section.source}`}>
                        {sourceLabel}
                      </span>
                      <span className="hub-folder-dot" aria-hidden="true">·</span>
                      <span className="hub-folder-count">{fileCountText}</span>
                    </span>
                  </span>
                  <span className="hub-folder-chevron" aria-hidden="true">
                    <ChevronDown size={18} strokeWidth={1.8} />
                  </span>
                </button>
              </h3>

              <div
                id={panelId}
                role="region"
                aria-labelledby={headingId}
                className="hub-folder-panel"
              >
                <div className="hub-folder-panel-inner">
                  <div className="hub-folder-body">
                    <div className={`hub-folder-grid-wrap${isCapped ? ' is-capped' : ''}`}>
                      <div className="resource-file-grid">
                        {section.items.map((resource, itemIndex) => {
                          const kindMeta = FILE_KIND_META[resource.kind];
                          const Icon = kindMeta.icon;
                          const provenance = resource.source === 'cisce' ? 'CISCE' : 'Community';
                          const metaParts = [
                            FILE_KIND_LABEL[resource.kind],
                            resource.sizeLabel,
                            provenance,
                          ].filter(Boolean);
                          const renderLimit = isCapped ? Math.max(visibleCount, 28) : section.items.length;
                          const isHiddenOverflow = itemIndex >= renderLimit;
                          const isNew = isRecentlyUpdated(resource.modifiedTime);
                          const status = checklist[resource.id] ?? null;
                          const StatusIcon = status === 'done' ? CheckCircle2 : status === 'in_progress' ? Clock : Circle;
                          return (
                            <div
                              key={resource.id}
                              className={`resource-file-card-wrap${isHiddenOverflow ? ' is-overflow-hidden' : ''}`}
                            >
                              <a
                                href={resource.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`resource-file-card tone-${kindMeta.tone}`}
                                aria-label={`${resource.title} — ${t('subjectHub.openResource')}`}
                                data-pdf-preview-id={resource.id}
                                data-pdf-preview-name={resource.title}
                                data-pdf-preview-kind={resource.kind}
                                data-pdf-preview-size={resource.sizeLabel ?? ''}
                                data-pdf-preview-meta={[FILE_KIND_LABEL[resource.kind], provenance].filter(Boolean).join(' · ')}
                                data-pdf-preview-context={section.group}
                                data-pdf-preview-tone={kindMeta.tone}
                              >
                                {isNew && (
                                  <span className="lp-card-new-badge" title="Added or updated in the last 7 days">
                                    New
                                  </span>
                                )}
                                <span className="resource-file-icon" aria-hidden="true">
                                  <Icon size={26} strokeWidth={1.6} />
                                </span>
                                <span className="resource-file-name">{resource.title}</span>
                                <span className="resource-file-type">{metaParts.join(' · ')}</span>
                              </a>
                              <button
                                type="button"
                                className={`lp-card-status-btn${status ? ` is-${status}` : ''}`}
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const next = togglePaperChecklist(resource.id);
                                  setChecklist((prev) => {
                                    const updated = { ...prev };
                                    if (next) updated[resource.id] = next;
                                    else delete updated[resource.id];
                                    return updated;
                                  });
                                }}
                                aria-label={`Status for ${resource.title}: ${status ? PAPER_CHECKLIST_META[status].label : 'Mark Will Do'}`}
                                title="Click to cycle: Will Do → In Progress → Done → Clear"
                              >
                                <StatusIcon size={12} />
                                <span>{status ? PAPER_CHECKLIST_META[status].shortLabel : 'Mark'}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      {isCapped && (
                        <div className="resource-group-fade hub-folder-fade">
                          <button
                            type="button"
                            className="resource-group-viewall"
                            onClick={() => setSectionShowAll(section.key, true)}
                          >
                            {t('resources.viewAll')}{' '}
                            <span className="resource-count-badge">({section.items.length})</span>{' '}
                            <ChevronDown size={16} />
                          </button>
                        </div>
                      )}
                    </div>
                    {hasOverflow && isShowingAll && (
                      <button
                        type="button"
                        className="resource-group-collapse"
                        onClick={() => setSectionShowAll(section.key, false)}
                      >
                        {t('resources.showLess')} <ChevronUp size={16} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

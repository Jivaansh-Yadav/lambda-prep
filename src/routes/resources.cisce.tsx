import { createFileRoute } from '@tanstack/react-router';
import { pageHead } from '@/lib/lambda-prep';
import { useI18n } from '@/lib/i18n';
import { SourceClassPicker } from '@/components/lambda-prep/source-class-picker';

interface ResourcesSearch {
  class?: string | undefined;
  subject?: string | undefined;
  md5?: string | undefined;
  file?: string | undefined;
  stream?: string | undefined;
}

export const Route = createFileRoute('/resources/cisce')({
  validateSearch: (search: Record<string, unknown>): ResourcesSearch => ({
    class: typeof search['class'] === 'string' ? search['class'] : undefined,
    subject: typeof search['subject'] === 'string' ? search['subject'] : undefined,
    md5: typeof search['md5'] === 'string' ? search['md5'] : undefined,
    file: typeof search['file'] === 'string' ? search['file'] : undefined,
    stream: typeof search['stream'] === 'string' ? search['stream'] : undefined,
  }),
  head: () => pageHead('Official CISCE Resources', 'Reference material sourced from CISCE\u2019s official syllabus, circulars and publications, organized by class and subject.', '/resources/cisce'),
  component: CisceResources,
});

function CisceResources() {
  const { t } = useI18n();
  const { class: classSlug, subject, md5, file, stream } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SourceClassPicker
      source="cisce"
      classSlug={classSlug}
      subject={subject}
      md5={md5}
      file={file}
      stream={stream}
      onStreamChange={next => navigate({ search: prev => ({ ...prev, stream: next === 'All' ? undefined : next }), replace: true })}
      // Opening a file pushes a new history entry (no `replace`) so the
      // browser's own Back can close it later — closing it directly (the
      // in-viewer Back button) goes through `useGoBack` instead of calling
      // this, and only falls back to clearing the param here when there's
      // no history entry to go back to. Clearing the param never pushes a
      // new entry, so Back can't land on the file URL and reopen it.
      onFileChange={(fileId, opts) =>
        navigate({
          search: prev => {
            if (!fileId) return { ...prev, md5: undefined, file: undefined };
            if (opts?.md5) return { ...prev, md5: opts.md5, file: undefined };
            return { ...prev, md5: undefined, file: fileId };
          },
          replace: opts?.replace ?? false,
        })
      }
      title={t('resources.cisce.title')}
      desc={<>{t('resources.cisce.descPrefix')} <a href="https://cisce.org" target="_blank" rel="noreferrer">cisce.org</a> {t('resources.cisce.descSuffix')}</>}
    />
  );
}

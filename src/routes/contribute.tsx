import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  CloudUpload,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MessageCircle,
  UploadCloud,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { classes, getSubjects, pageHead } from '@/lib/lambda-prep';
import {
  checkDuplicateResourceMd5,
  createContributionUploadSession,
  submitContributionLink,
  submitContributionUploaded,
  type DuplicateMd5CheckResult,
} from '@/lib/contribute-server';
import { computeBlobMd5Hex } from '@/lib/md5-hash';
import {
  loadLocalContributionReceipts,
  saveLocalContributionReceipt,
  type LocalContributionReceipt,
} from '@/lib/study-companion';
import { getOrCreateFlickyUserId, markHasStudentInboxActivity } from '@/lib/flicky-prompt-log';
import { uploadFileToDriveSession, type UploadProgress } from '@/lib/contribute-upload-client';
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_LABEL,
  UPLOAD_ACCEPT,
  allowedExtensionList,
  resolveUploadType,
} from '@/lib/upload-policy';
import {
  CONTRIBUTION_FIELD_LABELS,
  missingFields,
  validateContribution,
  type ContributionErrors,
  type ContributionField,
} from '@/lib/contribute-form';
import { DISCORD_ICSE_LABEL, DISCORD_ISC_LABEL, communityLinks } from '@/lib/lambda-prep';

export const Route = createFileRoute('/contribute')({
  head: () =>
    pageHead(
      'Contribute a resource',
      'Share a note, practice paper or study material with the Lambda Prep community — upload it or share a Drive link for review.',
      '/contribute',
    ),
  component: ContributePage,
});

const OTHER_SUBJECT_VALUE = '__other__';

/** DOM id of the control that owns each validated field. */
const FIELD_CONTROL_IDS: Record<ContributionField, string> = {
  fileName: 'contribute-filename',
  classSlug: 'contribute-class',
  subject: 'contribute-subject',
  file: 'contribute-dropzone',
  driveLink: 'contribute-drive-link',
  contactMethod: 'contribute-contact',
};

type Method = 'upload' | 'link';
/** `uploading` and `verifying` split the wait the old single `submitting`
 * state hid: the first is bytes leaving the browser (measurable), the
 * second is the server checking the finished upload with Google. */
type SubmitState = 'idle' | 'submitting' | 'uploading' | 'verifying' | 'done' | 'error';

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Throughput for the progress line — "8.4 MB/s". */
function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
  return `${formatBytes(Math.round(bytesPerSecond))}/s`;
}

/** The asterisk on a required label. `aria-required` on the control carries
 * the same information for screen readers, so the glyph is decorative. */
function RequiredMark() {
  return <span className="contribute-required" aria-hidden="true">*</span>;
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p className="contribute-hint is-error" id={id}>
      {message}
    </p>
  );
}

function ContributePage() {
  // --- Details (shared by both submission paths) ---
  const [classSlug, setClassSlug] = useState('');
  const [subject, setSubject] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [fileName, setFileName] = useState('');
  const [description, setDescription] = useState('');
  const [alias, setAlias] = useState('');
  const [contactMethod, setContactMethod] = useState('');

  // --- Method: upload vs. share-link ---
  const [method, setMethod] = useState<Method>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [driveLink, setDriveLink] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Bytes-sent telemetry for the browser -> Drive transfer. Null whenever
  // nothing is in flight, so the panel mounts only when it has something
  // true to say.
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const isBusy = submitState === 'submitting' || submitState === 'uploading' || submitState === 'verifying';
  // Errors only appear once the contributor has tried to submit, so an
  // untouched form is not pre-scolded — but every field re-validates on
  // each keystroke after that, so a message disappears as soon as it is fixed.
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [md5Checking, setMd5Checking] = useState(false);
  const [computedMd5, setComputedMd5] = useState<string | null>(null);
  const [duplicateHit, setDuplicateHit] = useState<Extract<DuplicateMd5CheckResult, { found: true }> | null>(null);
  const [lastReceipt, setLastReceipt] = useState<LocalContributionReceipt | null>(null);
  const [receipts, setReceipts] = useState<LocalContributionReceipt[]>([]);

  useEffect(() => {
    setReceipts(loadLocalContributionReceipts());
  }, []);

  const selectedClass = classes.find((c) => c.slug === classSlug);
  const subjectOptions = selectedClass ? getSubjects(selectedClass.board) : [];
  const isOtherSubject = subject === OTHER_SUBJECT_VALUE;
  const resolvedSubject = isOtherSubject ? customSubject.trim() : subject;

  function pickFile(next: File | null) {
    // Swapping files mid-upload would leave the in-flight transfer
    // describing a file the form no longer shows.
    if (isBusy) return;
    if (!next) {
      setFile(null);
      return;
    }
    if (next.size > MAX_UPLOAD_BYTES) {
      setErrorMessage(`That file is over ${MAX_UPLOAD_LABEL} — share your own Drive link instead.`);
      return;
    }
    if (next.size === 0) {
      setErrorMessage('That file is empty — check the file and try again.');
      return;
    }
    // Mirrors the server allowlist so the rejection happens before a long
    // upload attempt (GH #2). The server checks again — this is the friendly
    // half of the same rule.
    if (!resolveUploadType(next.name)) {
      setErrorMessage(`That file type isn't accepted. Use ${allowedExtensionList()}, or share a Drive link instead.`);
      return;
    }
    setErrorMessage(null);
    setFile(next);
    setDuplicateHit(null);
    setComputedMd5(null);
    if (!fileName) setFileName(next.name);
    // Compute MD5 locally and check whether this exact file is already live.
    setMd5Checking(true);
    void computeBlobMd5Hex(next)
      .then(async (hex) => {
        setComputedMd5(hex);
        const res = await checkDuplicateResourceMd5({ data: { md5: hex } }).catch(() => null);
        if (res && res.found) {
          setDuplicateHit(res);
        }
      })
      .catch(() => {
        // Non-fatal: continue without blocking upload
      })
      .finally(() => setMd5Checking(false));
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) pickFile(dropped);
  }

  const draft = {
    fileName,
    classSlug,
    subject: resolvedSubject,
    method,
    hasFile: !!file,
    driveLink,
    contactMethod,
  };
  const errors: ContributionErrors = submitAttempted ? validateContribution(draft) : {};
  const missing = missingFields(errors);
  // The button is never disabled for missing input: a disabled button with no
  // explanation was the bug (GH #15). Submitting runs validation, shows the
  // messages and moves focus to the first field that needs attention.
  const canSubmit = !isBusy;
  const isVerifying = submitState === 'verifying';
  // A 200 MB transfer takes minutes on a school connection. Closing the tab
  // mid-upload abandons a session the server then has to sweep, so ask first.
  useEffect(() => {
    if (!isBusy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isBusy]);
  const uploadedPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0;

  function focusFirstInvalid(next: ContributionErrors) {
    const [first] = missingFields(next);
    if (!first) return;
    // "Other" hides the real input behind a select that already has a value,
    // so point at the text field the contributor still has to fill in.
    const id = first === 'subject' && isOtherSubject ? 'contribute-subject-other' : FIELD_CONTROL_IDS[first];
    // Wait a frame so the error text is in the DOM (and announced) before focus
    // lands on the control it belongs to.
    requestAnimationFrame(() => {
      document.getElementById(id)?.focus();
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isBusy) return;

    setSubmitAttempted(true);
    const nextErrors = validateContribution(draft);
    if (missingFields(nextErrors).length > 0) {
      focusFirstInvalid(nextErrors);
      return;
    }

    setSubmitState('submitting');
    setErrorMessage(null);

    const classLabel = selectedClass ? `${selectedClass.board} Class ${selectedClass.grade}` : classSlug;

    try {
      if (method === 'upload') {
        if (!file) return;
        const details = {
          fileName: fileName.trim(),
          classSlug,
          classLabel,
          subject: resolvedSubject,
          description: description.trim(),
          contributorAlias: alias.trim(),
          contactMethod: contactMethod.trim(),
          userId: getOrCreateFlickyUserId(),
        };

        // Step 1 — the server validates the submission and opens a Drive
        // upload session. No file bytes have moved yet; everything that can
        // be rejected (type, size, details, rate limit) is rejected here,
        // before the contributor waits through a transfer.
        setProgress({ loaded: 0, total: file.size, bytesPerSecond: 0 });
        const session = await createContributionUploadSession({
          data: { ...details, size: file.size, uploadName: file.name },
        });
        if (!session.ok) {
          setProgress(null);
          setSubmitState('error');
          setErrorMessage(session.reason);
          return;
        }

        // Step 2 — the browser sends the file straight to Google; step 3
        // asks the server to confirm with Drive what actually landed. A
        // connection that drops partway resumes from the offset Drive
        // reports rather than restarting the whole file.
        let resumeFrom = 0;
        let resumedOnce = false;
        for (;;) {
          setSubmitState('uploading');
          let transferError: string | null = null;
          try {
            await uploadFileToDriveSession({
              uploadUrl: session.uploadUrl,
              file,
              resumeFrom,
              onProgress: setProgress,
            });
          } catch (error) {
            transferError = error instanceof Error ? error.message : 'The upload failed.';
          }

          setSubmitState('verifying');
          const result = await submitContributionUploaded({
            data: {
              uploadUrl: session.uploadUrl,
              token: session.token,
              driveFileName: session.driveFileName,
              size: file.size,
              ...details,
            },
          });
          if (result.ok) {
            const receipt: LocalContributionReceipt = {
              id: `LP-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
              fileName: details.fileName,
              classLabel: details.classLabel,
              subject: details.subject,
              method: 'upload',
              submittedAt: new Date().toISOString(),
              status: 'received',
              md5: computedMd5,
            };
            setLastReceipt(receipt);
            setReceipts(saveLocalContributionReceipt(receipt));
            markHasStudentInboxActivity();
            setSubmitState('done');
            return;
          }
          if (
            !resumedOnce &&
            typeof result.uploadedBytes === 'number' &&
            result.uploadedBytes > 0 &&
            result.uploadedBytes < file.size
          ) {
            resumedOnce = true;
            resumeFrom = result.uploadedBytes;
            setProgress({ loaded: resumeFrom, total: file.size, bytesPerSecond: 0 });
            continue;
          }
          setSubmitState('error');
          setErrorMessage(transferError ?? result.reason);
          return;
        }
      } else {
        const res = await submitContributionLink({
          data: {
            driveLink: driveLink.trim(),
            fileName: fileName.trim(),
            classSlug,
            classLabel,
            subject: resolvedSubject,
            description: description.trim(),
            contributorAlias: alias.trim(),
            contactMethod: contactMethod.trim(),
            userId: getOrCreateFlickyUserId(),
          },
        });
        if (res.ok) {
          const receipt: LocalContributionReceipt = {
            id: `LP-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
            fileName: fileName.trim(),
            classLabel,
            subject: resolvedSubject,
            method: 'link',
            submittedAt: new Date().toISOString(),
            status: 'received',
          };
          setLastReceipt(receipt);
          setReceipts(saveLocalContributionReceipt(receipt));
          markHasStudentInboxActivity();
          setSubmitState('done');
        } else {
          setSubmitState('error');
          setErrorMessage(res.reason);
        }
      }
    } catch (error) {
      console.error('[contribute] submission failed', error);
      setSubmitState('error');
      setErrorMessage('Something went wrong. Please try again.');
    }
  }

  function resetForm() {
    setClassSlug('');
    setSubject('');
    setCustomSubject('');
    setFileName('');
    setDescription('');
    setAlias('');
    setContactMethod('');
    setMethod('upload');
    setFile(null);
    setDriveLink('');
    setSubmitState('idle');
    setProgress(null);
    setErrorMessage(null);
    setSubmitAttempted(false);
  }

  if (submitState === 'done') {
    return (
      <main className="container content-page contribute-page">
        <div className="contribute-success">
          <span className="contribute-success-icon">
            <CheckCircle2 size={40} strokeWidth={1.6} />
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-[var(--blue-soft)] px-3 py-1 text-xs font-bold text-primary">
            <Award size={13} />
            You&apos;re one in a melon!
          </span>
          <h1>Thanks for contributing<span className="text-primary">.</span></h1>
          <p>
            Berry sweet! Your submission is in the review queue. We&apos;ll check it for syllabus relevance and clarity,
            and lettuce stay in touch if we need anything else.
          </p>
          {lastReceipt && (
            <div className="my-4 inline-flex flex-col items-center gap-1 rounded-xl border border-border bg-card px-4 py-3 text-xs">
              <span className="font-mono text-sm font-bold text-foreground">Receipt: {lastReceipt.id}</span>
              <span className="text-muted-foreground">{lastReceipt.fileName} · Saved locally on this device</span>
            </div>
          )}
          <Button onClick={resetForm}>Contribute another resource</Button>
        </div>
      </main>
    );
  }

  return (
    <main className="container content-page contribute-page">
      <p className="eyebrow">Community</p>
      <h1>Contribute a resource<span className="text-primary">.</span></h1>
      <p className="page-intro">
        Share a note, revision sheet, practice paper or any other study material. Every contribution is
        reviewed before it&apos;s added to the library — nothing goes live automatically.
      </p>

      {receipts.length > 0 && (
        <section className="mb-6 rounded-2xl border border-border bg-card p-4" aria-label="Your recent submissions">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              <Clock size={14} className="text-primary" />
              Your recent submissions
            </h2>
            <span className="text-[11px] text-muted-foreground">Saved on this device</span>
          </div>
          <div className="space-y-1.5">
            {receipts.slice(0, 5).map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="mr-2 font-mono font-semibold text-primary">{r.id}</span>
                  <span className="font-medium text-foreground">{r.fileName}</span>
                  <span className="ml-2 text-muted-foreground">({r.classLabel} · {r.subject})</span>
                </div>
                <span className="rounded-full bg-[var(--blue-soft)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
                  {r.status === 'received' ? 'Received' : r.status === 'in_review' ? 'In review' : 'Published'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <form className="contribute-form" onSubmit={handleSubmit} noValidate>
        {/* Step 1 — details */}
        <section className="contribute-section">
          <h2 className="contribute-section-title">
            <span className="contribute-step">1</span> Resource details
          </h2>

          <div className="contribute-grid">
            <div className="contribute-field">
              <Label htmlFor="contribute-filename">File name<RequiredMark /></Label>
              <Input
                id="contribute-filename"
                placeholder="e.g. Chemical Bonding — Revision Notes.pdf"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                maxLength={200}
                aria-required="true"
                aria-invalid={errors.fileName ? true : undefined}
                aria-describedby={errors.fileName ? 'contribute-filename-error' : undefined}
              />
              <FieldError id="contribute-filename-error" message={errors.fileName} />
            </div>

            <div className="contribute-field">
              <Label htmlFor="contribute-class">Class<RequiredMark /></Label>
              <Select
                value={classSlug}
                onValueChange={(next) => {
                  setClassSlug(next);
                  setSubject('');
                  setCustomSubject('');
                }}
              >
                <SelectTrigger
                  id="contribute-class"
                  aria-required="true"
                  aria-invalid={errors.classSlug ? true : undefined}
                  aria-describedby={errors.classSlug ? 'contribute-class-error' : undefined}
                >
                  <SelectValue placeholder="Select your class" />
                </SelectTrigger>
                <SelectContent>
                  {classes.map((c) => (
                    <SelectItem key={c.slug} value={c.slug}>
                      {c.board} Class {c.grade}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError id="contribute-class-error" message={errors.classSlug} />
            </div>

            <div className="contribute-field">
              <Label htmlFor="contribute-subject">Subject<RequiredMark /></Label>
              <Select value={subject} onValueChange={setSubject} disabled={!selectedClass}>
                <SelectTrigger
                  id="contribute-subject"
                  aria-required="true"
                  aria-invalid={errors.subject ? true : undefined}
                  aria-describedby={errors.subject ? 'contribute-subject-error' : undefined}
                >
                  <SelectValue placeholder={selectedClass ? 'Select a subject' : 'Choose a class first'} />
                </SelectTrigger>
                <SelectContent>
                  {subjectOptions.map((s) => (
                    <SelectItem key={s.name} value={s.name}>
                      {s.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={OTHER_SUBJECT_VALUE}>Other</SelectItem>
                </SelectContent>
              </Select>
              {isOtherSubject && (
                <Input
                  id="contribute-subject-other"
                  className="contribute-subject-other-input"
                  placeholder="Type the subject name"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  maxLength={100}
                  aria-required="true"
                  aria-invalid={errors.subject ? true : undefined}
                  aria-describedby={errors.subject ? 'contribute-subject-error' : undefined}
                />
              )}
              <FieldError id="contribute-subject-error" message={errors.subject} />
            </div>

            <div className="contribute-field contribute-field-wide">
              <Label htmlFor="contribute-description">Description (optional)</Label>
              <Textarea
                id="contribute-description"
                placeholder="What is this resource, and what makes it useful? e.g. chapter-wise summary with solved examples."
                value={description}
                onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
                rows={3}
              />
            </div>

            <div className="contribute-field">
              <Label htmlFor="contribute-alias">Your name or alias (optional)</Label>
              <Input
                id="contribute-alias"
                placeholder="Reddit / Discord username, or any name"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                maxLength={200}
              />
            </div>
          </div>
        </section>

        {/* Step 2 — method */}
        <section className="contribute-section">
          <h2 className="contribute-section-title">
            <span className="contribute-step">2</span> Share the file
          </h2>

          <div className="contribute-method-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={method === 'upload'}
              className={`contribute-method-tab ${method === 'upload' ? 'is-active' : ''}`}
              disabled={isBusy}
              onClick={() => setMethod('upload')}
            >
              <UploadCloud size={16} /> Upload the file
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={method === 'link'}
              className={`contribute-method-tab ${method === 'link' ? 'is-active' : ''}`}
              disabled={isBusy}
              onClick={() => setMethod('link')}
            >
              <Link2 size={16} /> Share a Drive link
            </button>
          </div>

          {method === 'upload' ? (
            <>
            <div
              id="contribute-dropzone"
              className={`contribute-dropzone ${dragOver ? 'is-dragover' : ''} ${file ? 'has-file' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => {
                if (!isBusy) fileInputRef.current?.click();
              }}
              aria-disabled={isBusy || undefined}
              role="button"
              tabIndex={0}
              aria-required="true"
              aria-invalid={errors.file ? true : undefined}
              aria-describedby={errors.file ? 'contribute-file-error' : undefined}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                // Without this, Space both opens the picker and scrolls the
                // page — role="button" only changes the ARIA semantics, it does
                // not suppress the browser's default scroll-on-Space (GH #11).
                e.preventDefault();
                fileInputRef.current?.click();
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept={UPLOAD_ACCEPT}
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              />
              {file ? (
                <div className="contribute-dropzone-file">
                  <FileText size={28} strokeWidth={1.6} />
                  <div className="contribute-dropzone-file-meta">
                    <span className="contribute-dropzone-file-name">{file.name}</span>
                    <span className="contribute-dropzone-file-size">{formatBytes(file.size)}</span>
                  </div>
                  <button
                    type="button"
                    className="contribute-dropzone-remove"
                    aria-label="Remove file"
                    onClick={(e) => {
                      e.stopPropagation();
                      pickFile(null);
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <>
                  <CloudUpload size={32} strokeWidth={1.5} />
                  <p className="contribute-dropzone-title">Drag and drop your file here</p>
                  <p className="contribute-dropzone-subtitle" id="contribute-file-hint">
                    or click to browse — PDF, DOCX, PPTX, images (max {MAX_UPLOAD_LABEL})
                  </p>
                </>
              )}
            </div>
            {md5Checking && (
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 size={13} className="animate-spin text-primary" />
                Checking if this exact file is already in Lambda Prep (MD5)…
              </p>
            )}
            {duplicateHit && (
              <div
                className="mt-2.5 flex items-start gap-2.5 rounded-xl border border-[var(--amber-ink)]/35 bg-[var(--amber-soft)] px-3.5 py-3 text-xs"
                role="alert"
              >
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--amber-ink)]" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-foreground">This exact file is already in the library!</p>
                  <p className="mt-0.5 text-muted-foreground">
                    Matched by MD5 checksum under {duplicateHit.classLabel}
                    {duplicateHit.subject ? ` · ${duplicateHit.subject}` : ''}.
                  </p>
                  <a
                    href={duplicateHit.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline"
                  >
                    <span>{duplicateHit.fileName}</span>
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            )}
            <FieldError id="contribute-file-error" message={errors.file} />
            <p className="contribute-size-note">
              Over {MAX_UPLOAD_LABEL}?{' '}
              <button
                type="button"
                className="contribute-size-note-link"
                disabled={isBusy}
                onClick={() => {
                  setErrorMessage(null);
                  setMethod('link');
                }}
              >
                Share your own Drive link
              </button>{' '}
              instead.
            </p>
            </>
          ) : (
            <div className="contribute-link-field">
              <Label htmlFor="contribute-drive-link">Shareable Google Drive link<RequiredMark /></Label>
              <Input
                id="contribute-drive-link"
                type="url"
                placeholder="https://drive.google.com/file/d/..."
                value={driveLink}
                onChange={(e) => setDriveLink(e.target.value)}
                aria-required="true"
                aria-invalid={errors.driveLink ? true : undefined}
                aria-describedby={
                  errors.driveLink
                    ? 'contribute-drive-link-hint contribute-drive-link-error'
                    : 'contribute-drive-link-hint'
                }
              />
              <FieldError id="contribute-drive-link-error" message={errors.driveLink} />
              <p className="contribute-hint" id="contribute-drive-link-hint">
                Make sure link sharing is turned on ("Anyone with the link can view") so we can open it.
              </p>
            </div>
          )}
        </section>

        {/* Step 3 — contact */}
        <section className="contribute-section">
          <h2 className="contribute-section-title">
            <span className="contribute-step">3</span> How can we reach you?
          </h2>
          <div className="contribute-field contribute-field-wide">
            <Label htmlFor="contribute-contact">Contact method<RequiredMark /></Label>
            <Input
              id="contribute-contact"
              placeholder="Discord, Reddit DM, email — whatever's easiest for you"
              value={contactMethod}
              onChange={(e) => setContactMethod(e.target.value)}
              maxLength={300}
              aria-required="true"
              aria-invalid={errors.contactMethod ? true : undefined}
              aria-describedby={
                errors.contactMethod
                  ? 'contribute-contact-hint contribute-contact-error'
                  : 'contribute-contact-hint'
              }
            />
            <FieldError id="contribute-contact-error" message={errors.contactMethod} />
            <p className="contribute-hint" id="contribute-contact-hint">
              <MessageCircle size={13} /> Used only if we have a question about your submission, or to let
              you know once it's reviewed.
            </p>
          </div>
        </section>

        {errorMessage && <p className="contribute-error" role="alert">{errorMessage}</p>}

        {submitAttempted && missing.length > 0 && (
          <p className="contribute-error" role="status">
            Still needed: {missing.map((field) => CONTRIBUTION_FIELD_LABELS[field]).join(', ')}.
          </p>
        )}

        {(submitState === 'uploading' || submitState === 'verifying') && progress && (
          <div className="contribute-progress" aria-live="polite">
            <div className="contribute-progress-head">
              <span className="contribute-progress-title">
                {isVerifying ? 'Checking the upload' : 'Uploading to Google Drive'}
              </span>
              <span className="contribute-progress-pct">{isVerifying ? '' : `${uploadedPct}%`}</span>
            </div>
            <div
              className={`contribute-progress-track${isVerifying ? ' is-indeterminate' : ''}`}
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isVerifying ? undefined : uploadedPct}
            >
              <span
                className="contribute-progress-fill"
                style={{ width: `${isVerifying ? 100 : uploadedPct}%` }}
              />
            </div>
            <p className="contribute-progress-meta">
              {isVerifying
                ? 'Confirming with Drive that the whole file arrived.'
                : `${formatBytes(progress.loaded)} of ${formatBytes(progress.total)}${
                    formatSpeed(progress.bytesPerSecond) ? ` · ${formatSpeed(progress.bytesPerSecond)}` : ''
                  }`}
            </p>
            <p className="contribute-progress-note">Keep this tab open until it finishes.</p>
          </div>
        )}

        <div className="contribute-submit-row">
          <p className="contribute-submit-note">
            Want to contribute without any of this? Post directly on{' '}
            <a href={communityLinks.redditIcse} target="_blank" rel="noreferrer">
              r/ICSE
            </a>{' '}
            and{' '}
            <a href={communityLinks.redditIscnerds} target="_blank" rel="noreferrer">
              r/ISCNERDS
            </a>{' '}
            or the{' '}
            <a href={communityLinks.discordIcse} target="_blank" rel="noreferrer">
              {DISCORD_ICSE_LABEL}
            </a>{' '}
            and{' '}
            <a href={communityLinks.discordIsc} target="_blank" rel="noreferrer">
              {DISCORD_ISC_LABEL}
            </a>{' '}
            Discord servers.
          </p>
          <Button type="submit" size="lg" disabled={!canSubmit}>
            {isBusy ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                {submitState === 'uploading' ? 'Uploading…' : submitState === 'verifying' ? 'Finishing…' : 'Submitting…'}
              </>
            ) : (
              'Submit for review'
            )}
          </Button>
        </div>
      </form>
    </main>
  );
}

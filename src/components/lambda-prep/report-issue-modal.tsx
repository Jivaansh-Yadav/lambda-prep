import { CheckCircle2, Flag, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  RESOURCE_ISSUE_TYPES,
  RESOURCE_ISSUE_TYPE_LABELS,
  submitResourceIssue,
  type ResourceIssueType,
} from '@/lib/resource-issues-server';
import { getOrCreateFlickyUserId, markHasStudentInboxActivity } from '@/lib/flicky-prompt-log';

export function ReportIssueModal({
  open,
  onOpenChange,
  fileId,
  fileName,
  classLabel,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  fileId: string;
  fileName: string;
  classLabel?: string;
}) {
  const [issueType, setIssueType] = useState<ResourceIssueType>('broken_link');
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'sent' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reset = () => {
    setIssueType('broken_link');
    setDetails('');
    setEmail('');
    setStatus('idle');
    setErrorMsg(null);
  };

  const handleClose = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'submitting') return;
    setStatus('submitting');
    setErrorMsg(null);
    try {
      const pageUrl = typeof window !== 'undefined' ? window.location.pathname + window.location.search : undefined;
      const res = await submitResourceIssue({
        data: {
          fileId,
          fileName,
          classLabel: classLabel ?? '',
          pageUrl,
          issueType,
          details: details.trim(),
          reporterEmail: email.trim(),
          userId: getOrCreateFlickyUserId(),
        },
      });
      if (res.ok) {
        markHasStudentInboxActivity();
        setStatus('sent');
      } else {
        setStatus('error');
        setErrorMsg(res.error);
      }
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : 'Could not send your report right now.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md grid-cols-[minmax(0,1fr)] overflow-hidden rounded-2xl border border-border bg-card">
        {status === 'sent' ? (
          <div className="space-y-4 py-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--green-soft)] text-[var(--green-ink)]">
              <CheckCircle2 size={26} />
            </div>
            <div>
              <DialogTitle>Thanks for flagging this</DialogTitle>
              <DialogDescription className="mt-1">
                Your report has been sent directly to the admin inbox with the file ID attached.
              </DialogDescription>
            </div>
            <Button type="button" onClick={() => handleClose(false)} className="w-full rounded-xl">
              Done
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader className="min-w-0 pr-6">
              <DialogTitle className="flex items-center gap-2">
                <Flag size={17} className="shrink-0 text-[var(--amber-ink)]" />
                Report an issue
              </DialogTitle>
              <DialogDescription>
                Flag a broken link, wrong paper, typo, or blurry scan. The file ID is attached automatically.
              </DialogDescription>
            </DialogHeader>

            <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
              <p className="truncate font-semibold text-foreground" title={fileName}>
                {fileName}
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={fileId}>
                ID: {fileId}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="min-w-0 space-y-3.5">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="issue-type">What&apos;s wrong?</Label>
                <Select
                  value={issueType}
                  onValueChange={(next) => setIssueType(next as ResourceIssueType)}
                >
                  <SelectTrigger
                    id="issue-type"
                    className="h-10 w-full min-w-0 rounded-xl border-border bg-background px-3 text-sm text-foreground shadow-none"
                  >
                    <SelectValue placeholder="Choose an issue type" />
                  </SelectTrigger>
                  <SelectContent className="z-[60] rounded-xl border-border bg-popover text-popover-foreground">
                    {RESOURCE_ISSUE_TYPES.map((type) => (
                      <SelectItem key={type} value={type} className="cursor-pointer rounded-lg">
                        {RESOURCE_ISSUE_TYPE_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="issue-details">Details</Label>
                <Textarea
                  id="issue-details"
                  value={details}
                  onChange={(e) => setDetails(e.target.value.slice(0, 1500))}
                  rows={3}
                  required
                  minLength={5}
                  placeholder="Briefly describe what needs fixing (e.g., page 4 is missing, 2023 paper uploaded under 2024)…"
                  className="w-full min-w-0 resize-y rounded-xl"
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="issue-email">
                  Email <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="issue-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="h-10 w-full min-w-0 rounded-xl"
                />
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {errorMsg}
                </p>
              )}

              <Button
                type="submit"
                disabled={status === 'submitting' || details.trim().length < 5}
                className="h-10 w-full rounded-xl"
              >
                {status === 'submitting' ? (
                  <>
                    <Loader2 size={15} className="animate-spin" /> Sending report…
                  </>
                ) : (
                  'Send issue report'
                )}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

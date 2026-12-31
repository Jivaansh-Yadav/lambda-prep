import { useEffect, useState } from 'react';
import { Check, Copy, StickyNote } from 'lucide-react';
import { loadAdminTriageNotes, saveAdminTriageNote } from '@/lib/study-companion';

const QUICK_REPLIES = [
  { id: 'thanks', label: 'Thanks', text: 'Berry sweet! Thanks for letting us know — we have reviewed and updated it on Lambda Prep.' },
  { id: 'added', label: 'Added', text: 'Awesome news — your resource is now live on Lambda Prep! You are one in a melon.' },
  { id: 'dup', label: 'Duplicate', text: 'Thanks for sharing! This exact file is already available in our library, so we kept the existing copy.' },
  { id: 'need', label: 'Need info', text: 'Thanks for reaching out! Could you share the class, subject, or a working Drive link so we can fix this quickly?' },
] as const;

export function AdminTriageNoteBox({
  itemKey,
  placeholder = 'Private admin note (saved locally on this browser)…',
}: {
  itemKey: string;
  placeholder?: string;
}) {
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setNote(loadAdminTriageNotes()[itemKey] ?? '');
  }, [itemKey]);

  function commit(next: string) {
    setNote(next);
    saveAdminTriageNote(itemKey, next);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1200);
  }

  async function copyReply(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  }

  return (
    <div className="mt-2.5 rounded-lg border border-border/70 bg-muted/25 p-2.5 text-xs">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
          <StickyNote size={11} />
          Admin note
          {saved && <span className="ml-1 font-medium text-emerald-600 dark:text-emerald-400">· Saved</span>}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {QUICK_REPLIES.map((qr) => (
            <button
              key={qr.id}
              type="button"
              onClick={() => void copyReply(qr.id, qr.text)}
              title={`Copy reply: ${qr.text}`}
              className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {copiedId === qr.id ? <Check size={9} className="text-emerald-600" /> : <Copy size={9} />}
              {qr.label}
            </button>
          ))}
        </div>
      </div>
      <textarea
        rows={2}
        value={note}
        onChange={(e) => commit(e.target.value)}
        placeholder={placeholder}
        className="w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-primary"
      />
    </div>
  );
}

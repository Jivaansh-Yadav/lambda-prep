import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, Share2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  buildStreakShareText,
  buildStreakSocialShareLinks,
  copyStreakShareToClipboard,
  generateStreakShareApng,
  type StreakShareCardPayload,
} from '@/lib/streak-share-card';

export function StreakShareModal({
  open,
  onOpenChange,
  payload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payload: StreakShareCardPayload;
}) {
  const [apngBlob, setApngBlob] = useState<Blob | null>(null);
  const [apngUrl, setApngUrl] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'both' | 'text' | 'failed'>('idle');

  const shareText = useMemo(() => buildStreakShareText(payload), [payload]);
  const socialLinks = useMemo(
    () => buildStreakSocialShareLinks(shareText, payload.origin),
    [shareText, payload.origin],
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    let objectUrl: string | null = null;
    setGenerating(true);
    setCopyState('idle');

    generateStreakShareApng(payload)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setApngBlob(blob);
        setApngUrl(objectUrl);
      })
      .catch(() => {
        if (!active) return;
        setApngBlob(null);
        setApngUrl(null);
      })
      .finally(() => {
        if (active) setGenerating(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    open,
    payload.displayName,
    payload.streak,
    payload.bestStreak,
    payload.activeDays,
    payload.leaderboardRank,
    payload.totalRanked,
    payload.rank.id,
    payload.fire.tempC,
    payload.unlockedBadges,
    payload.totalBadges,
    payload.origin,
  ]);

  async function handleCopyBoth() {
    const res = await copyStreakShareToClipboard(apngBlob, shareText);
    setCopyState(res);
    window.setTimeout(() => setCopyState('idle'), 2400);
  }

  function handleDownloadApng() {
    if (!apngUrl) return;
    const link = document.createElement('a');
    link.href = apngUrl;
    link.download = `lambda-streak-${payload.displayName.toLowerCase().replace(/\s+/g, '-')}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  async function handleNativeShare() {
    if (typeof navigator === 'undefined' || !navigator.share) return;
    try {
      const files =
        apngBlob && typeof File !== 'undefined'
          ? [new File([apngBlob], 'lambda-streak.png', { type: 'image/png' })]
          : undefined;
      if (files && navigator.canShare?.({ files })) {
        await navigator.share({
          title: 'My Lambda Prep Study Streak',
          text: shareText,
          files,
        });
      } else {
        await navigator.share({
          title: 'My Lambda Prep Study Streak',
          text: shareText,
          url: payload.origin,
        });
      }
    } catch {
      // Cancelled
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] max-w-lg flex-col gap-4 overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="pr-7 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Share2 size={17} aria-hidden="true" />
            </span>
            Share Your Streak Card
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            Animated PNG card showing {payload.displayName}, live streak flame, and leaderboard rank.
          </p>
        </DialogHeader>

        {/* Live Animated PNG preview */}
        <div className="relative overflow-hidden rounded-2xl border border-border bg-slate-950/95 shadow-md">
          {generating || !apngUrl ? (
            <div className="flex aspect-[620/350] w-full flex-col items-center justify-center gap-2 text-xs text-slate-300">
              <Loader2 size={22} className="animate-spin text-indigo-400" />
              <span>Rendering animated card…</span>
            </div>
          ) : (
            <img
              src={apngUrl}
              alt={`${payload.displayName} animated ${payload.streak}-day study streak card`}
              className="block aspect-[620/350] w-full object-contain"
            />
          )}
        </div>

        {/* Share caption preview */}
        <pre className="whitespace-pre-wrap rounded-xl border border-border bg-muted/50 p-3 font-sans text-xs leading-relaxed text-foreground">
          {shareText}
        </pre>

        {/* Primary copy (image + text) & Save animated PNG actions */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void handleCopyBoth()}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            {copyState === 'both' || copyState === 'text' ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            <span>
              {copyState === 'both'
                ? 'Copied PNG & Text!'
                : copyState === 'text'
                  ? 'Copied Share Text!'
                  : 'Copy Image & Text'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleDownloadApng}
            disabled={!apngUrl}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            <Download size={15} aria-hidden="true" />
            <span>Save Animated PNG</span>
          </button>
        </div>

        {/* Platform share actions */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Share to platform
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <a
              href={socialLinks.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <span>WhatsApp</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
            <a
              href={socialLinks.twitter}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
            >
              <span>X / Twitter</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
            <a
              href={socialLinks.telegram}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-500/20 dark:text-indigo-300"
            >
              <span>Telegram</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
            <a
              href={socialLinks.reddit}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 text-xs font-semibold text-orange-700 transition-colors hover:bg-orange-500/20 dark:text-orange-300"
            >
              <span>Reddit</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="mt-1 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-muted/50 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Share2 size={13} aria-hidden="true" />
              <span>More share options…</span>
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

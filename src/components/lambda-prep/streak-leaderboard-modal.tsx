import { Crown, Flame, Loader2, RefreshCw, Share2, Trophy } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { StreakLeaderboardResult } from '@/lib/streak-leaderboard';

export function StreakLeaderboardModal({
  open,
  onOpenChange,
  data,
  loading,
  fallbackDisplayName,
  fallbackStreak,
  fallbackBestStreak,
  fallbackActiveDays,
  onRefresh,
  onOpenShare,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: StreakLeaderboardResult | null;
  loading: boolean;
  fallbackDisplayName: string;
  fallbackStreak: number;
  fallbackBestStreak: number;
  fallbackActiveDays: number;
  onRefresh: () => void;
  onOpenShare: () => void;
}) {
  const you = data?.you ?? null;
  const displayName = you?.displayName ?? fallbackDisplayName;
  const currentStreak = you?.currentStreak ?? fallbackStreak;
  const bestStreak = you?.bestStreak ?? fallbackBestStreak;
  const activeDays = you?.activeDays ?? fallbackActiveDays;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86dvh] max-w-xl flex-col gap-4 overflow-hidden p-4 sm:p-6">
        <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pr-7 text-left">
          <div>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300">
                <Trophy size={17} aria-hidden="true" />
              </span>
              Study Streak Leaderboard
            </DialogTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Anonymous student rankings across Lambda Prep · {data?.totalRanked ? `${data.totalRanked.toLocaleString()} active learners` : 'Synced live'}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            aria-label="Refresh leaderboard"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </DialogHeader>

        {/* Highlighted "You" position section */}
        <div className="rounded-2xl border-2 border-primary/45 bg-gradient-to-br from-primary/10 via-card to-amber-500/10 p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 min-w-11 items-center justify-center rounded-xl bg-primary px-2.5 font-mono text-sm font-extrabold text-primary-foreground shadow-xs">
                {you ? `#${you.rank}` : '—'}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">{displayName}</span>
                  <span className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-primary-foreground">
                    You
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {you
                    ? `Ranked #${you.rank} of ${Math.max(1, data?.totalRanked ?? 1)} · ${you.rankLabel}`
                    : currentStreak > 0
                      ? 'Syncing your position...'
                      : 'Read a PDF for 10 min today to enter the rankings'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenShare}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-foreground px-3.5 text-xs font-semibold text-background transition-opacity hover:opacity-90"
            >
              <Share2 size={13} aria-hidden="true" />
              <span>Share card</span>
            </button>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-border/70 bg-background/70 px-2.5 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Current</p>
              <p className="mt-0.5 font-mono text-base font-bold text-foreground">{currentStreak}d</p>
            </div>
            <div className="rounded-xl border border-border/70 bg-background/70 px-2.5 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Best</p>
              <p className="mt-0.5 font-mono text-base font-bold text-foreground">{bestStreak}d</p>
            </div>
            <div className="rounded-xl border border-border/70 bg-background/70 px-2.5 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Active Days</p>
              <p className="mt-0.5 font-mono text-base font-bold text-foreground">{activeDays}</p>
            </div>
          </div>
        </div>

        {/* Scrollable top learners table */}
        <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-background/60">

          {loading && !data ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 size={20} className="animate-spin text-primary" />
              <span>Loading rankings…</span>
            </div>
          ) : !data || data.entries.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              No ranked streaks recorded yet. Read a paper for 10+ minutes to take Rank #1!
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {data.entries.map((entry) => {
                const podiumRowClass =
                  entry.rank === 1
                    ? 'bg-gradient-to-r from-amber-400/18 via-yellow-300/10 to-transparent shadow-[inset_0_0_22px_rgba(245,158,11,0.14)] hover:from-amber-400/24 hover:via-yellow-300/14 dark:from-amber-400/20 dark:via-yellow-500/10 dark:shadow-[inset_0_0_24px_rgba(251,191,36,0.16)]'
                    : entry.rank === 2
                      ? 'bg-gradient-to-r from-slate-300/24 via-slate-200/10 to-transparent shadow-[inset_0_0_18px_rgba(148,163,184,0.14)] hover:from-slate-300/30 dark:from-slate-300/14 dark:via-slate-400/6 dark:shadow-[inset_0_0_20px_rgba(203,213,225,0.12)]'
                      : entry.rank === 3
                        ? 'bg-gradient-to-r from-orange-400/18 via-amber-700/8 to-transparent shadow-[inset_0_0_18px_rgba(234,88,12,0.11)] hover:from-orange-400/24 dark:from-orange-500/18 dark:via-amber-700/8 dark:shadow-[inset_0_0_20px_rgba(251,146,60,0.13)]'
                        : 'hover:bg-muted/50';
                const badgeClass =
                  entry.rank === 1
                    ? 'border border-amber-500/45 bg-gradient-to-br from-amber-300/40 to-amber-500/20 text-amber-800 shadow-[0_0_12px_rgba(245,158,11,0.3)] dark:border-amber-400/45 dark:from-amber-400/30 dark:to-amber-600/20 dark:text-amber-200'
                    : entry.rank === 2
                      ? 'border border-slate-400/45 bg-gradient-to-br from-slate-200/60 to-slate-400/20 text-slate-800 shadow-[0_0_10px_rgba(148,163,184,0.28)] dark:border-slate-300/35 dark:from-slate-300/22 dark:to-slate-500/16 dark:text-slate-100'
                      : entry.rank === 3
                        ? 'border border-orange-500/40 bg-gradient-to-br from-orange-300/35 to-amber-700/18 text-orange-900 shadow-[0_0_10px_rgba(234,88,12,0.24)] dark:border-orange-400/40 dark:from-orange-400/25 dark:to-amber-800/20 dark:text-orange-200'
                        : 'bg-muted text-muted-foreground';
                return (
                <div
                  key={`${entry.rank}-${entry.displayName}`}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${podiumRowClass} ${
                    entry.isYou
                      ? 'ring-1 ring-inset ring-primary/45'
                      : ''
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-7 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${badgeClass}`}
                    >
                      {entry.rank === 1 ? <Crown size={14} aria-hidden="true" /> : `#${entry.rank}`}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {entry.displayName}
                        </span>
                        {entry.isYou && (
                          <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-foreground">
                            You
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        Best {entry.bestStreak}d · {entry.activeDays} active {entry.activeDays === 1 ? 'day' : 'days'}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-card px-2.5 py-1 font-mono text-xs font-bold text-foreground"
                      style={{ borderColor: entry.fireColorHex }}
                      title={`${entry.tempC}°C · ${entry.fireLabel}`}
                    >
                      <Flame size={12} style={{ color: entry.fireColorHex }} fill="currentColor" aria-hidden="true" />
                      {entry.currentStreak}d
                    </span>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
